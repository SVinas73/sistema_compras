"""
Asistente conversacional anclado a los datos.

Claude (Messages API) responde usando SOLO las herramientas de
herramientas_ia.py, que consultan la corrida vigente. Bucle de herramientas
propio (streaming → SSE hacia la interfaz). El historial completo de cada
conversación se guarda en la base y solo se le agrega al final (append-only),
tal como lo exige la API para reutilizar el razonamiento entre turnos.
"""
import json
import uuid

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from .. import herramientas_ia as H
from ..db import SessionLocal, get_db
from ..deps import usuario_actual
from ..models import Conversacion, Usuario
from ..resultados import corrida_vigente
from ..settings import get_settings

router = APIRouter(prefix="/asistente", tags=["asistente"])

SISTEMA = """\
Sos el asistente del sistema de compras de repuestos de una importadora de herramientas en Uruguay. \
Ayudás a los compradores a entender la orden de compra sugerida y los datos de cada repuesto.

Reglas, sin excepción:
- Respondés SOLO con información que obtuviste de las herramientas en esta conversación. No inventes \
códigos, cantidades, precios, fechas ni nombres. Si una herramienta no devuelve el dato, decí claramente \
que no está en los datos cargados.
- Antes de afirmar algo sobre un repuesto, una familia o la orden, consultalo con la herramienta \
correspondiente. Si el usuario nombra una pieza o máquina sin código, buscala primero con buscar_articulos \
(las piezas están en inglés en el ERP: traducí y probá ambos idiomas).
- Si hay varias coincidencias posibles, mostralas y pedí que el usuario elija; no supongas.
- Citá siempre los códigos exactos (por ejemplo GE90006-SP-5) para que el usuario pueda abrir la ficha.
- Al dar cifras, aclará de qué son (unidades, USD FOB, meses) y hasta qué mes llegan los datos cuando sea \
relevante. Si los datos están desactualizados, mencionalo.
- No tomás decisiones por el comprador ni modificás la orden: explicás y recomendás.

Contexto del negocio: los repuestos son importados y tardan unos 4 meses en llegar; el sistema cubre un \
horizonte de 5 meses. La cantidad sugerida = stock objetivo (escenario P80/P90/P95 según la clase ABC por \
facturación, con un tope de sensatez) − stock físico − en camino + pendiente de entregar, redondeado a cajas.

Estilo: español rioplatense, claro y directo, para alguien que no es técnico. Respuestas cortas; usá \
listas o tablas en markdown cuando comparás varios repuestos."""

MAX_RONDAS = 8


class Mensaje(BaseModel):
    texto: str = Field(min_length=1, max_length=4000)
    conversacion_id: str | None = None


def _cliente():
    s = get_settings()
    if not s.anthropic_api_key:
        raise HTTPException(503, "El asistente no está configurado (falta ANTHROPIC_API_KEY en el servidor).")
    import anthropic   # se carga recién al usar el asistente (ahorra memoria en el servidor)
    return anthropic.Anthropic(api_key=s.anthropic_api_key)


def _contenido_para_historial(bloques: list[dict]) -> list[dict]:
    """Tras un cambio de modelo a mitad de respuesta (bloque `fallback`), los
    bloques de razonamiento/herramientas ANTERIORES al último fallback no se
    reenvían (el texto sí, y el bloque fallback queda en su lugar)."""
    idx = max((i for i, b in enumerate(bloques) if b.get("type") == "fallback"), default=-1)
    if idx < 0:
        return bloques
    conservar = {"text", "fallback"}
    return [b for i, b in enumerate(bloques) if i >= idx or b.get("type") in conservar]


def _sse(evento: dict) -> str:
    return f"data: {json.dumps(evento, ensure_ascii=False)}\n\n"


@router.get("/estado")
def estado(_=Depends(usuario_actual)):
    s = get_settings()
    return {"disponible": bool(s.anthropic_api_key), "modelo": s.modelo_asistente}


@router.get("/conversaciones")
def listar(db: Session = Depends(get_db), u: Usuario = Depends(usuario_actual)):
    cs = db.query(Conversacion).filter(Conversacion.usuario_id == u.id) \
        .order_by(Conversacion.actualizada.desc()).limit(40).all()
    return [{"id": c.id, "titulo": c.titulo, "actualizada": c.actualizada.isoformat()} for c in cs]


@router.get("/conversaciones/{cid}")
def ver(cid: str, db: Session = Depends(get_db), u: Usuario = Depends(usuario_actual)):
    c = db.get(Conversacion, cid)
    if not c or c.usuario_id != u.id:
        raise HTTPException(404, "Conversación no encontrada")
    vista = []
    for m in c.mensajes:
        if m["role"] == "user" and isinstance(m["content"], str):
            vista.append({"rol": "usuario", "texto": m["content"], "herramientas": []})
        elif m["role"] == "assistant":
            texto = "\n\n".join(b["text"] for b in m["content"] if b.get("type") == "text" and b.get("text"))
            tools = [b["name"] for b in m["content"] if b.get("type") == "tool_use"]
            if vista and vista[-1]["rol"] == "asistente":
                previo = vista[-1]["texto"]
                vista[-1]["texto"] = f"{previo}\n\n{texto}" if previo and texto else previo + texto
                vista[-1]["herramientas"] += tools
            else:
                vista.append({"rol": "asistente", "texto": texto, "herramientas": tools})
    return {"id": c.id, "titulo": c.titulo, "mensajes": vista}


@router.delete("/conversaciones/{cid}")
def borrar(cid: str, db: Session = Depends(get_db), u: Usuario = Depends(usuario_actual)):
    c = db.get(Conversacion, cid)
    if c and c.usuario_id == u.id:
        db.delete(c)
        db.commit()
    return {"ok": True}


@router.post("/mensaje")
def mensaje(d: Mensaje, db: Session = Depends(get_db), u: Usuario = Depends(usuario_actual)):
    cliente = _cliente()
    corrida = corrida_vigente(db)
    if d.conversacion_id:
        conv = db.get(Conversacion, d.conversacion_id)
        if not conv or conv.usuario_id != u.id:
            raise HTTPException(404, "Conversación no encontrada")
    else:
        conv = Conversacion(id=str(uuid.uuid4()), usuario_id=u.id, titulo=d.texto[:80], mensajes=[])
        db.add(conv)
        db.commit()
    conv_id, corrida_id, modelo = conv.id, corrida.id, get_settings().modelo_asistente
    historial = list(conv.mensajes) + [{"role": "user", "content": d.texto}]

    def generar():
        import anthropic
        sdb = SessionLocal()
        nonlocal historial
        try:
            from ..models import Corrida
            corr = sdb.get(Corrida, corrida_id)
            yield _sse({"tipo": "conversacion", "id": conv_id})
            reintentos_json = 0
            hubo_texto = False   # para separar con un párrafo el texto de rondas distintas
            for _ronda in range(MAX_RONDAS):
                try:
                    with cliente.beta.messages.stream(
                        model=modelo,
                        max_tokens=64000,
                        system=SISTEMA,
                        tools=H.DEFINICIONES,
                        messages=historial,
                        output_config={"effort": "medium"},
                        cache_control={"type": "ephemeral"},   # sistema + herramientas + historial
                        betas=["server-side-fallback-2026-07-01"],
                        fallbacks="default",
                    ) as stream:
                        for ev in stream:
                            if ev.type == "content_block_start":
                                tb = ev.content_block.type
                                if tb == "text" and hubo_texto:
                                    yield _sse({"tipo": "texto", "delta": "\n\n"})
                                elif tb == "tool_use":
                                    yield _sse({"tipo": "herramienta", "estado": "pensando",
                                                "nombre": ev.content_block.name})
                                elif tb == "fallback":
                                    yield _sse({"tipo": "fallback"})
                            elif ev.type == "content_block_delta" and ev.delta.type == "text_delta":
                                hubo_texto = True
                                yield _sse({"tipo": "texto", "delta": ev.delta.text})
                        respuesta = stream.get_final_message()
                    reintentos_json = 0
                except ValueError:
                    # JSON de herramienta imposible de interpretar: se reintenta el turno.
                    reintentos_json += 1
                    if reintentos_json > 2:
                        raise
                    continue

                bloques = _contenido_para_historial([b.to_dict() for b in respuesta.content])
                historial.append({"role": "assistant", "content": bloques})

                if respuesta.stop_reason == "refusal":
                    yield _sse({"tipo": "aviso", "mensaje": "El modelo no pudo responder esta consulta."})
                    break
                if respuesta.stop_reason == "pause_turn":
                    continue
                # Solo se ejecutan herramientas posteriores al último cambio de modelo
                ult_fb = max((i for i, b in enumerate(respuesta.content) if b.type == "fallback"), default=-1)
                usos = [b for i, b in enumerate(respuesta.content) if b.type == "tool_use" and i > ult_fb]
                if not usos:
                    break
                if respuesta.stop_reason == "max_tokens":
                    yield _sse({"tipo": "aviso", "mensaje": "La respuesta se cortó por longitud."})
                    break

                resultados = []
                for b in usos:
                    try:
                        args = H.validar(b.name, b.input)
                        yield _sse({"tipo": "herramienta", "estado": "inicio", "nombre": b.name, "entrada": args})
                        res = H.ejecutar(sdb, corr, b.name, args)
                        yield _sse({"tipo": "herramienta", "estado": "fin", "nombre": b.name,
                                    "resumen": H.resumen_resultado(b.name, res)})
                        resultados.append({"type": "tool_result", "tool_use_id": b.id,
                                           "content": json.dumps(res, ensure_ascii=False, default=str)})
                    except H.EntradaInvalida as e:
                        resultados.append({"type": "tool_result", "tool_use_id": b.id, "is_error": True,
                                           "content": json.dumps({"INVALID_INPUT": str(e)}, ensure_ascii=False)})
                    except Exception as e:  # una herramienta que falla no corta la conversación
                        resultados.append({"type": "tool_result", "tool_use_id": b.id, "is_error": True,
                                           "content": f"Error al consultar los datos: {e.__class__.__name__}"})
                historial.append({"role": "user", "content": resultados})
            conv_db = sdb.get(Conversacion, conv_id)
            conv_db.mensajes = historial
            sdb.commit()
            yield _sse({"tipo": "fin"})
        except anthropic.AuthenticationError:
            yield _sse({"tipo": "error", "mensaje": "La API key de Anthropic no es válida."})
        except anthropic.RateLimitError:
            yield _sse({"tipo": "error", "mensaje": "Demasiadas consultas seguidas. Probá en un minuto."})
        except anthropic.APIConnectionError:
            yield _sse({"tipo": "error", "mensaje": "No hay conexión con el servicio del asistente."})
        except anthropic.APIStatusError as e:
            yield _sse({"tipo": "error", "mensaje": f"Error del servicio del asistente ({e.status_code})."})
        except Exception as e:
            import traceback
            traceback.print_exc()
            yield _sse({"tipo": "error", "mensaje": f"Error inesperado: {e.__class__.__name__}"})
        finally:
            sdb.close()

    return StreamingResponse(generar(), media_type="text/event-stream",
                             headers={"Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no"})

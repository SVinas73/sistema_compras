"""
Asistente conversacional anclado a los datos.

Usa Groq (API compatible con OpenAI, con plan gratis) y responde SOLO con lo
que devuelven las herramientas de herramientas_ia.py, que consultan la corrida
vigente. Bucle de herramientas propio con streaming → SSE hacia la interfaz.
El historial de cada conversación se guarda en la base.
"""
import json
import uuid

import httpx
from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from .. import herramientas_ia as H
from ..db import SessionLocal, get_db
from ..deps import usuario_actual
from ..models import Conversacion, Corrida, Usuario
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
# El plan gratis de Groq limita los tokens por minuto: se recorta lo que se envía.
MAX_HISTORIAL = 14000      # caracteres de conversación previa que se reenvían
MAX_RESULTADO = 6000       # caracteres por resultado de herramienta
MAX_SALIDA = 2048          # tokens de respuesta por ronda

HERRAMIENTAS = [{"type": "function", "function": {"name": d["name"], "description": d["description"],
                                                  "parameters": d["input_schema"]}} for d in H.DEFINICIONES]


class Mensaje(BaseModel):
    texto: str = Field(min_length=1, max_length=4000)
    conversacion_id: str | None = None


class ErrorGroq(Exception):
    def __init__(self, status: int, codigo: str, mensaje: str, espera: str | None = None):
        super().__init__(mensaje)
        self.status, self.codigo, self.espera = status, codigo, espera


def _sse(evento: dict) -> str:
    return f"data: {json.dumps(evento, ensure_ascii=False)}\n\n"


def normalizar(mensajes: list) -> list[dict]:
    """Historial en formato OpenAI. Las conversaciones guardadas con el asistente
    anterior (bloques de Anthropic) se reducen a su texto."""
    out = []
    for m in mensajes:
        c = m.get("content")
        if m["role"] == "user" and isinstance(c, list):
            continue                                    # resultados de herramientas viejos
        if m["role"] == "assistant" and isinstance(c, list):
            texto = "\n\n".join(b.get("text", "") for b in c if b.get("type") == "text" and b.get("text"))
            if texto:
                out.append({"role": "assistant", "content": texto})
            continue
        out.append(m)
    return out


def recortar(historial: list[dict], limite: int = MAX_HISTORIAL) -> list[dict]:
    """Últimos mensajes que entran en el límite, empezando siempre por una
    pregunta del usuario (nunca por un resultado de herramienta suelto)."""
    total, desde = 0, len(historial)
    for i in range(len(historial) - 1, -1, -1):
        total += len(json.dumps(historial[i], ensure_ascii=False))
        if total > limite and i < len(historial) - 1:
            break
        desde = i
    while desde < len(historial) and not (historial[desde]["role"] == "user"):
        desde += 1
    # La última pregunta siempre va, aunque el turno actual sea largo
    if desde >= len(historial):
        desde = max(i for i, m in enumerate(historial) if m["role"] == "user")
    return historial[desde:]


def _error_de(r: httpx.Response) -> ErrorGroq:
    try:
        e = r.json().get("error", {})
    except Exception:
        e = {}
    return ErrorGroq(r.status_code, e.get("code") or e.get("type") or "", e.get("message") or r.text[:200],
                     r.headers.get("retry-after"))


def _ronda(modelo: str, mensajes: list[dict]):
    """Una llamada con streaming. Devuelve eventos ("texto", delta) y al final
    ("fin", {"content", "tool_calls", "finish_reason"})."""
    s = get_settings()
    cuerpo = {"model": modelo, "messages": [{"role": "system", "content": SISTEMA}] + mensajes,
              "tools": HERRAMIENTAS, "tool_choice": "auto", "temperature": 0.2,
              "max_completion_tokens": MAX_SALIDA, "stream": True}
    texto, llamadas, fin = [], {}, None
    with httpx.stream("POST", f"{s.groq_api}/chat/completions", json=cuerpo,
                      headers={"Authorization": f"Bearer {s.groq_api_key}"},
                      timeout=httpx.Timeout(90, connect=15)) as r:
        if r.status_code >= 400:
            r.read()
            raise _error_de(r)
        for linea in r.iter_lines():
            if not linea.startswith("data:"):
                continue
            dato = linea[5:].strip()
            if dato == "[DONE]":
                break
            ev = json.loads(dato)
            if ev.get("error"):
                e = ev["error"]
                raise ErrorGroq(500, e.get("code") or "", e.get("message") or "error")
            for ch in ev.get("choices", []):
                d = ch.get("delta") or {}
                if d.get("content"):          # el razonamiento (si lo hay) viene aparte y no se muestra
                    texto.append(d["content"])
                    yield "texto", d["content"]
                for tc in d.get("tool_calls") or []:
                    t = llamadas.setdefault(tc.get("index", 0), {"id": "", "nombre": "", "args": ""})
                    t["id"] = tc.get("id") or t["id"]
                    f = tc.get("function") or {}
                    if f.get("name"):
                        t["nombre"] = f["name"]
                        yield "herramienta", f["name"]
                    t["args"] += f.get("arguments") or ""
                fin = ch.get("finish_reason") or fin
    tool_calls = [{"id": t["id"] or f"llamada_{i}", "type": "function",
                   "function": {"name": t["nombre"], "arguments": t["args"] or "{}"}}
                  for i, t in sorted(llamadas.items())]
    yield "fin", {"content": "".join(texto), "tool_calls": tool_calls, "finish_reason": fin}


@router.get("/estado")
def estado(_=Depends(usuario_actual)):
    s = get_settings()
    return {"disponible": bool(s.groq_api_key), "modelo": s.modelo_asistente, "proveedor": "Groq"}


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
        cont = m.get("content")
        if m["role"] == "user" and isinstance(cont, str):
            vista.append({"rol": "usuario", "texto": cont, "herramientas": []})
        elif m["role"] == "assistant":
            if isinstance(cont, list):                  # formato anterior
                texto = "\n\n".join(b["text"] for b in cont if b.get("type") == "text" and b.get("text"))
                tools = [b["name"] for b in cont if b.get("type") == "tool_use"]
            else:
                texto = cont or ""
                tools = [t["function"]["name"] for t in m.get("tool_calls") or []]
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


def _mensaje_error(e: ErrorGroq) -> str:
    if e.status == 401:
        return "La clave de Groq (GROQ_API_KEY) no es válida."
    if e.status == 429:
        espera = f" Probá de nuevo en {e.espera} s." if e.espera and e.espera.isdigit() else " Probá en un rato."
        return "Se llegó al límite gratis de Groq por ahora." + espera
    if e.codigo == "tool_use_failed":
        return "El modelo no pudo armar la consulta a los datos. Probá reformular la pregunta."
    if e.status in (404, 400) and "model" in e.codigo:
        return f"Groq no reconoce el modelo configurado ({e}). Revisá SC_MODELO_ASISTENTE."
    return f"Error del servicio del asistente ({e.status})."


@router.post("/mensaje")
def mensaje(d: Mensaje, db: Session = Depends(get_db), u: Usuario = Depends(usuario_actual)):
    s = get_settings()
    if not s.groq_api_key:
        raise HTTPException(503, "El asistente no está configurado (falta GROQ_API_KEY en el servidor).")
    corrida = corrida_vigente(db)
    if d.conversacion_id:
        conv = db.get(Conversacion, d.conversacion_id)
        if not conv or conv.usuario_id != u.id:
            raise HTTPException(404, "Conversación no encontrada")
    else:
        conv = Conversacion(id=str(uuid.uuid4()), usuario_id=u.id, titulo=d.texto[:80], mensajes=[])
        db.add(conv)
        db.commit()
    conv_id, corrida_id = conv.id, corrida.id
    historial = normalizar(list(conv.mensajes)) + [{"role": "user", "content": d.texto}]

    def generar():
        sdb = SessionLocal()
        modelos = [s.modelo_asistente] + ([s.modelo_respaldo] if s.modelo_respaldo != s.modelo_asistente else [])
        try:
            corr = sdb.get(Corrida, corrida_id)
            yield _sse({"tipo": "conversacion", "id": conv_id})
            hubo_texto, fallos = False, 0
            rondas = 0
            while rondas < MAX_RONDAS:
                rondas += 1
                final, separado = None, False
                try:
                    for tipo, dato in _ronda(modelos[0], recortar(historial)):
                        if tipo == "texto":
                            if hubo_texto and not separado:
                                yield _sse({"tipo": "texto", "delta": "\n\n"})
                            separado = True
                            yield _sse({"tipo": "texto", "delta": dato})
                        elif tipo == "herramienta":
                            yield _sse({"tipo": "herramienta", "estado": "pensando", "nombre": dato})
                        else:
                            final = dato
                except ErrorGroq as e:
                    retirado = e.status in (400, 404) and "model" in e.codigo
                    if retirado and len(modelos) > 1:
                        modelos.pop(0)                 # modelo retirado: se sigue con el de respaldo
                        rondas -= 1
                        continue
                    if e.codigo == "tool_use_failed" and fallos < 2:
                        fallos += 1                    # llamada mal armada por el modelo: se reintenta
                        rondas -= 1
                        continue
                    raise
                hubo_texto = hubo_texto or separado
                llamadas = final["tool_calls"]
                asistente = {"role": "assistant", "content": final["content"] or None}
                if llamadas:
                    asistente["tool_calls"] = llamadas
                historial.append(asistente)
                if not llamadas:
                    if final["finish_reason"] == "length":
                        yield _sse({"tipo": "aviso", "mensaje": "La respuesta se cortó por longitud."})
                    break
                for t in llamadas:
                    nombre = t["function"]["name"]
                    try:
                        try:
                            args = json.loads(t["function"]["arguments"] or "{}")
                        except json.JSONDecodeError:
                            raise H.EntradaInvalida("Los argumentos no son JSON válido")
                        args = H.validar(nombre, args)
                        yield _sse({"tipo": "herramienta", "estado": "inicio", "nombre": nombre, "entrada": args})
                        res = H.ejecutar(sdb, corr, nombre, args)
                        yield _sse({"tipo": "herramienta", "estado": "fin", "nombre": nombre,
                                    "resumen": H.resumen_resultado(nombre, res)})
                        contenido = json.dumps(res, ensure_ascii=False, default=str)
                    except H.EntradaInvalida as e:
                        contenido = json.dumps({"error": f"Entrada inválida: {e}"}, ensure_ascii=False)
                    except Exception as e:  # una herramienta que falla no corta la conversación
                        contenido = json.dumps({"error": f"Error al consultar los datos: {e.__class__.__name__}"})
                    if len(contenido) > MAX_RESULTADO:
                        contenido = contenido[:MAX_RESULTADO] + " …(recortado)"
                    historial.append({"role": "tool", "tool_call_id": t["id"], "content": contenido})
            else:
                yield _sse({"tipo": "aviso", "mensaje": "La consulta necesitó demasiados pasos; probá algo más concreto."})
            conv_db = sdb.get(Conversacion, conv_id)
            conv_db.mensajes = historial
            sdb.commit()
            yield _sse({"tipo": "fin"})
        except ErrorGroq as e:
            yield _sse({"tipo": "error", "mensaje": _mensaje_error(e)})
        except httpx.HTTPError:
            yield _sse({"tipo": "error", "mensaje": "No hay conexión con el servicio del asistente (Groq)."})
        except Exception as e:
            import traceback
            traceback.print_exc()
            yield _sse({"tipo": "error", "mensaje": f"Error inesperado: {e.__class__.__name__}"})
        finally:
            sdb.close()

    return StreamingResponse(generar(), media_type="text/event-stream",
                             headers={"Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no"})

"""
Avisos: todo lo que el comprador tiene que saber, en un solo lugar.

Se arman en el momento a partir de los archivos, las corridas y la orden
vigente (no se guardan). Cada aviso tiene un nivel:
  critico   algo impide o invalida la orden (falta ventas, la corrida falló…)
  atencion  conviene actuar (datos viejos, cambios sin procesar, archivos con problemas…)
  info      para saber (archivos opcionales que faltan, límite aplicado…)
"""
from datetime import date, datetime, timezone

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from .. import archivos as arch, compras as CH, resultados as R
from ..accesos import accesos_de, tiene_permiso
from ..archivos import ETIQUETAS
from ..db import get_db
from ..deps import usuario_actual
from ..models import Archivo, Corrida, Usuario
from ..settings import get_settings
from .tablero import frescura

router = APIRouter(tags=["avisos"])
ORDEN_NIVEL = {"critico": 0, "atencion": 1, "info": 2}
OPCIONALES = {
    "maestro": "Sin el maestro de artículos las máquinas se muestran sin nombre.",
    "historico": "Sin el histórico EDINTOR el pronóstico usa solo la historia de la planilla de ventas.",
    "taller": "Sin la planilla de taller no se ve la demanda temprana de reparaciones.",
    "compras_herramientas": "Sin las loading lists de los contenedores, la compra de repuestos no sabe qué máquinas están llegando.",
    "pedidos": "Sin las planillas semanales (REPINGCO…), el sistema no sabe lo que pediste y el ERP todavía no muestra.",
}


def _aviso(id_: str, nivel: str, titulo: str, texto: str = "", href: str | None = None,
           accion: str | None = None) -> dict:
    return {"id": id_, "nivel": nivel, "titulo": titulo, "texto": texto,
            "accion": {"href": href, "label": accion or "Ver"} if href else None}


def _hace(dt: datetime) -> float:
    dt = dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
    return (datetime.now(timezone.utc) - dt).total_seconds() / 86400


def _mes(ym: str) -> str:
    meses = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre",
             "octubre", "noviembre", "diciembre"]
    a, m = ym.split("-")[:2]
    return f"{meses[int(m) - 1]} {a}"


def _n(k: int, singular: str, plural: str) -> str:
    """«1 repuesto crítico» / «3 repuestos críticos»."""
    return f"{k:,} {singular if k == 1 else plural}".replace(",", ".")


def armar(db: Session, u: Usuario | None = None) -> list[dict]:
    out: list[dict] = []
    archivos = db.query(Archivo).order_by(Archivo.subido.desc()).all()
    activos = [a for a in archivos if a.activo]
    por_tipo = {t: [a for a in activos if a.tipo == t] for t in ETIQUETAS}
    vigente = db.query(Corrida).filter(Corrida.estado == "ok").order_by(Corrida.id.desc()).first()
    ultima = db.query(Corrida).order_by(Corrida.id.desc()).first()
    en_curso = db.query(Corrida).filter(Corrida.estado.in_(["pendiente", "corriendo"])).first()

    # --- Lo que impide tener una orden
    if not por_tipo["ventas"]:
        out.append(_aviso("sin-ventas", "critico", "Falta la planilla de ventas y stock",
                          "Es la única obligatoria: sin ella no se puede calcular la orden.", "/datos", "Cargar"))
    if ultima and ultima.estado == "error" and (not vigente or ultima.id > vigente.id):
        out.append(_aviso(f"corrida-error-{ultima.id}", "critico", f"La corrida #{ultima.id} falló",
                          (ultima.error or "Terminó con un error.")[:300] +
                          (" La orden que ves es la de la corrida anterior." if vigente else ""), "/datos", "Ver detalle"))
    if en_curso:
        out.append(_aviso(f"corrida-curso-{en_curso.id}", "info", f"Procesando la corrida #{en_curso.id}",
                          f"{en_curso.mensaje or 'En cola'} · {round((en_curso.progreso or 0) * 100)}%", "/datos", "Ver"))
    if not vigente and por_tipo["ventas"] and not en_curso:
        out.append(_aviso("sin-corrida", "atencion", "Los datos están cargados pero falta procesarlos",
                          "Tocá «Procesar» en Datos para generar la primera orden.", "/datos", "Procesar"))

    # --- Frescura de los datos
    if vigente:
        f = frescura(vigente.datos_hasta)
        if f["nivel"] in ("vieja", "atencion"):
            out.append(_aviso("datos-viejos", "critico" if f["meses"] >= 4 else "atencion",
                              f"Las ventas llegan hasta {_mes(vigente.datos_hasta)}",
                              f"Hace {f['meses']} meses. La orden está calculada a esa fecha: cargá la planilla de "
                              "ventas nueva y procesá.", "/datos", "Cargar ventas"))
        foto = (vigente.resumen or {}).get("fecha_foto")
        if foto:
            dias = (date.today() - date.fromisoformat(foto[:10])).days
            if dias > 21:
                out.append(_aviso("stock-viejo", "atencion", f"El stock es del {foto[8:10]}/{foto[5:7]}/{foto[:4]}",
                                  f"La planilla de ventas se subió hace {dias} días: el stock real hoy puede ser otro.",
                                  "/datos", "Actualizar"))

    # --- Cambios sin procesar
    if vigente and not en_curso:
        nuevos, quitados = arch.sin_procesar(vigente, activos)
        if nuevos or quitados:
            partes = []
            if nuevos:
                partes.append(f"{len(nuevos)} archivo{'s' if len(nuevos) > 1 else ''} nuevo{'s' if len(nuevos) > 1 else ''}"
                              f" ({', '.join(a.nombre for a in nuevos[:3])}{'…' if len(nuevos) > 3 else ''})")
            if quitados:
                partes.append(f"{len(quitados)} desactivado{'s' if len(quitados) > 1 else ''} o borrado{'s' if len(quitados) > 1 else ''}")
            out.append(_aviso("sin-procesar", "atencion", "Hay cambios que la orden todavía no incluye",
                              " y ".join(partes).capitalize() + ". Procesá para actualizar la orden.", "/datos", "Procesar"))

    # --- Avisos de cada archivo activo
    for a in activos:
        for i, txt in enumerate((a.resumen or {}).get("avisos") or []):
            out.append(_aviso(f"archivo-{a.id}-{i}", "atencion", f"«{a.nombre}»", txt, "/datos", "Ver archivo"))

    # --- Opcionales que faltan
    for t, txt in OPCIONALES.items():
        if not por_tipo[t]:
            out.append(_aviso(f"falta-{t}", "info", f"No hay {ETIQUETAS[t].lower()} cargado{'s' if t in ('compras_herramientas', 'pedidos') else ''}",
                              txt, "/datos", "Cargar"))

    # --- Planillas semanales: ¿la última es reciente?
    if por_tipo["pedidos"]:
        fechas = sorted(str((a.resumen or {}).get("fecha") or "") for a in por_tipo["pedidos"])
        ult = fechas[-1]
        if ult and (date.today() - date.fromisoformat(ult)).days > 14:
            out.append(_aviso("pedidos-viejos", "info", f"La última planilla semanal es del {ult[8:10]}/{ult[5:7]}/{ult[:4]}",
                              "Si hiciste pedidos después, subilas para no volver a pedir lo mismo.", "/datos", "Cargar"))

    # --- Contenedores
    t = CH.tabla(db)
    if vigente and not t.empty:
        p = R.panel(vigente.id)
        if not p.empty:
            from ..archivos import familia_de
            fams = set(p["cod_articulo"].map(familia_de))
            sin = t[~t["familia"].isin(fams)]
            if len(sin):
                out.append(_aviso("contenedor-sin-repuestos", "info",
                                  _n(sin["cod_herramienta"].nunique(), "herramienta de los contenedores no tiene", "herramientas de los contenedores no tienen") + " repuestos en el sistema",
                                  "Vienen en las loading lists pero ningún repuesto de la planilla de ventas lleva su código "
                                  "(por ejemplo " + ", ".join(sin["cod_herramienta"].drop_duplicates().head(4)) + ").",
                                  "/herramientas", "Ver"))
            sin_fecha = [a for a in por_tipo["compras_herramientas"] if not (a.resumen or {}).get("contenedor")]
            if sin_fecha:
                out.append(_aviso("compras-formato-viejo", "info",
                                  f"{len(sin_fecha)} archivo{'s' if len(sin_fecha) > 1 else ''} de compras sin contenedor",
                                  "Se usan por mes. Para que queden con contenedor y fecha, subí las loading lists originales.",
                                  "/datos", "Ver"))

    # --- La orden vigente
    if vigente:
        p = R.panel(vigente.id)
        if not p.empty:
            from .orden import filas_orden, info_limite
            o = filas_orden(db, vigente.id)
            lim = info_limite(db, vigente.id, o)
            vivos = o[(o["cantidad"] > 0) & (o["estado"] != "descartado")]
            crit = vivos[vivos["urg"] == "critico"]
            if len(crit):
                out.append(_aviso("criticos", "atencion", _n(len(crit), "repuesto crítico", "repuestos críticos") + " en la orden",
                                  "Sin stock y con pedidos de clientes esperando: conviene aprobarlos primero.",
                                  "/orden?urgencia=critico", "Ver en la orden"))
            alerta = int((p["alerta"].fillna("") != "").sum())
            if alerta:
                out.append(_aviso("venta-perdida", "atencion", _n(alerta, "repuesto", "repuestos") + " sin stock ni pedidos en camino",
                                  "Los meses sin venta pueden ser venta perdida: el modelo puede quedarse corto. Revisalos a mano.",
                                  "/orden", "Revisar"))
            pend = int(((o["estado"] == "pendiente") & (o["cantidad"] > 0)).sum())
            if pend:
                out.append(_aviso("pendientes", "info", _n(pend, "línea", "líneas") + " de la orden sin decidir",
                                  "Aprobá o descartá para cerrar la orden.", "/orden?estado=pendiente", "Revisar"))
            if lim["limite"] is not None and lim["fuera"]:
                out.append(_aviso("limite", "info", f"La orden está limitada a {lim['limite']} artículos",
                                  f"El modelo sugiere {lim['sugeridas']}: quedan {lim['fuera']} afuera "
                                  f"(US$ {lim['usd_fuera']:,.0f}).".replace(",", "."), "/orden", "Cambiar"))
            sin_fob = int(((vivos["Fob"].isna()) | (vivos["Fob"] <= 0)).sum())
            if sin_fob:
                out.append(_aviso("sin-fob", "atencion", _n(sin_fob, "línea", "líneas") + " sin precio FOB",
                                  "No suman a la inversión estimada: revisá el precio en la planilla de ventas.", "/orden", "Ver"))
        met = (vigente.metricas or {}).get("backtest_promedio", {})
        w, wb = met.get("wape"), met.get("wape_baseline")
        if w is not None and wb and w > wb:
            out.append(_aviso("precision", "atencion", "El pronóstico no le gana al promedio simple en esta corrida",
                              "Puede pasar con pocos meses de historia o un cambio fuerte de demanda. Mirá Precisión.",
                              "/modelo", "Ver precisión"))

    # --- Configuración del servidor
    s = get_settings()
    if not s.groq_api_key:
        out.append(_aviso("asistente", "info", "El asistente no está configurado",
                          "Falta la clave GROQ_API_KEY en el servidor (Render → Environment)." if u and u.rol == "admin"
                          else "Pedile al administrador que lo active.", "/asistente", "Ver"))

    out.sort(key=lambda a: ORDEN_NIVEL[a["nivel"]])
    return out


SEVERIDAD_NIVEL = {"error": "critico", "warning": "atencion", "info": "info"}


def avisos_stock(db: Session) -> list[dict]:
    from ..models_inv import Producto
    criticos = (db.query(Producto).filter(Producto.deleted_at.is_(None), Producto.stock <= Producto.stock_minimo)
                .count())
    if not criticos:
        return []
    return [_aviso("stock-criticos", "atencion", _n(criticos, "producto", "productos") + " en stock crítico",
                   "Tienen el stock en el mínimo o por debajo: conviene reponer.", "/stock?criticos=1", "Ver en Stock")]


def avisos_insumos(db: Session, u: Usuario) -> list[dict]:
    from ..models_inv import Notificacion, SolicitudInsumo
    from ..inv import notificaciones as N
    out = []
    if tiene_permiso(db, u, "insumos.gestionar"):
        pend = db.query(SolicitudInsumo).filter(SolicitudInsumo.estado == "pendiente").count()
        if pend:
            out.append(_aviso("insumos-pendientes", "atencion",
                              _n(pend, "solicitud de insumos pendiente", "solicitudes de insumos pendientes") + " de aprobación",
                              "Esperan que alguien las apruebe o cancele.", "/insumos?tab=pendientes", "Revisar"))
    for n in N.de_usuario(db, u.email):
        a = _aviso(f"notif-{n.id}", SEVERIDAD_NIVEL.get(n.severidad, "info"), n.titulo, n.mensaje,
                   f"/insumos?solicitud={n.entidad_id}" if n.entidad_tipo == "solicitudes_insumos" and n.entidad_id
                   else "/insumos", "Ver solicitud" if n.entidad_id else "Ver")
        a.update({"notificacion": n.id, "fecha": n.created_at.isoformat() if n.created_at else None,
                  "leida": u.email in (n.leida_por or [])})
        out.append(a)
    return out


def armar_para(db: Session, u: Usuario) -> list[dict]:
    """Avisos según lo que el usuario puede ver: cada módulo avisa solo a quien lo tiene."""
    mods = accesos_de(db, u)["modulos"]
    lista: list[dict] = []
    if "compras" in mods:
        lista += [{**a, "modulo": "compras"} for a in armar(db, u)]
    if "stock" in mods:
        lista += [{**a, "modulo": "stock"} for a in avisos_stock(db)]
    if "insumos" in mods:
        lista += [{**a, "modulo": "insumos"} for a in avisos_insumos(db, u)]
    lista.sort(key=lambda a: ORDEN_NIVEL[a["nivel"]])
    return lista


@router.get("/avisos")
def avisos(db: Session = Depends(get_db), u: Usuario = Depends(usuario_actual)):
    lista = armar_para(db, u)
    cuenta = {n: sum(1 for a in lista if a["nivel"] == n) for n in ORDEN_NIVEL}
    return {"avisos": lista, "cuenta": cuenta}


def _notif_propia(db: Session, nid: str, u: Usuario):
    from ..models_inv import Notificacion
    n = db.get(Notificacion, nid)
    if not n or (n.usuario_email and n.usuario_email != u.email):
        raise HTTPException(404, "Notificación no encontrada")
    return n


@router.post("/avisos/notificaciones/{nid}/leida")
def marcar_leida(nid: str, db: Session = Depends(get_db), u: Usuario = Depends(usuario_actual)):
    from ..auditoria import marcar_auditado
    n = _notif_propia(db, nid, u)
    if u.email not in (n.leida_por or []):
        n.leida_por = [*(n.leida_por or []), u.email]
        if n.usuario_email:
            n.leida = True
    marcar_auditado()          # leer una notificación no es un cambio del sistema
    db.commit()
    return {"ok": True}


@router.post("/avisos/notificaciones/leidas")
def marcar_todas(db: Session = Depends(get_db), u: Usuario = Depends(usuario_actual)):
    from ..auditoria import marcar_auditado
    from ..inv import notificaciones as N
    if "insumos" in accesos_de(db, u)["modulos"]:
        for n in N.de_usuario(db, u.email):
            if u.email not in (n.leida_por or []):
                n.leida_por = [*(n.leida_por or []), u.email]
                if n.usuario_email:
                    n.leida = True
    marcar_auditado()
    db.commit()
    return {"ok": True}


@router.post("/avisos/notificaciones/{nid}/descartar")
def descartar(nid: str, db: Session = Depends(get_db), u: Usuario = Depends(usuario_actual)):
    from ..auditoria import registrar_auditoria
    from ..models import ahora
    n = _notif_propia(db, nid, u)
    if n.usuario_email:
        n.descartada, n.resuelta_at = True, ahora()
    elif u.email not in (n.descartada_por or []):
        n.descartada_por = [*(n.descartada_por or []), u.email]
    registrar_auditoria(db, u, "notificaciones", "DESCARTAR", n.entidad_codigo, None, {"titulo": n.titulo})
    db.commit()
    return {"ok": True}

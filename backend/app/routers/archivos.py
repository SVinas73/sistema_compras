import hashlib
import shutil
import tempfile
from pathlib import Path

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel
from sqlalchemy.orm import Session

from .. import archivos as arch
from ..almacen import AlmacenError, almacen, clave_archivo
from ..db import get_db
from ..deps import auditar, puede_editar, usuario_actual
from ..models import TIPOS_ARCHIVO, Archivo, CompraHerramienta, Corrida, PedidoLinea, Usuario
from ..settings import get_settings

router = APIRouter(prefix="/archivos", tags=["archivos"])
EXT = {".xls", ".xlsx", ".csv"}


def archivo_out(a: Archivo, nombres: dict) -> dict:
    return {"id": a.id, "tipo": a.tipo, "etiqueta": arch.ETIQUETAS.get(a.tipo, a.tipo),
            "nombre": a.nombre, "bytes": a.bytes, "activo": a.activo, "resumen": a.resumen or {},
            "subido": a.subido.isoformat(), "subido_por": nombres.get(a.subido_por_id)}


def _nombres(db):
    return {u.id: u.nombre for u in db.query(Usuario).all()}


@router.get("")
def listar(db: Session = Depends(get_db), _=Depends(usuario_actual)):
    nombres = _nombres(db)
    archivos = db.query(Archivo).order_by(Archivo.subido.desc()).all()
    ultima = db.query(Corrida).filter(Corrida.estado == "ok").order_by(Corrida.id.desc()).first()
    # Todo lo activo entra en «Procesar» (los contenedores de herramientas también:
    # suben el objetivo de sus repuestos)
    nuevos, quitados = arch.sin_procesar(ultima, [a for a in archivos if a.activo])
    return {
        "archivos": [archivo_out(a, nombres) for a in archivos],
        "tipos": [{"tipo": t, "etiqueta": arch.ETIQUETAS[t], "multiple": t in arch.MULTIPLES,
                   "obligatorio": t == "ventas",
                   "activos": sum(1 for a in archivos if a.tipo == t and a.activo),
                   "total": sum(1 for a in archivos if a.tipo == t)} for t in TIPOS_ARCHIVO],
        # Hay cambios en los datos que la última corrida no incluye
        "cambios_sin_procesar": bool(nuevos or quitados),
        # Dónde corre «Procesar»: en este servidor o en GitHub Actions
        "ejecutor": get_settings().ejecutor,
    }


@router.post("")
async def subir(file: UploadFile = File(...), tipo: str | None = Form(default=None),
                db: Session = Depends(get_db), u: Usuario = Depends(puede_editar)):
    s = get_settings()
    nombre = Path(file.filename or "archivo").name
    ext = Path(nombre).suffix.lower()
    if ext not in EXT:
        raise HTTPException(415, "Formato no soportado. Subí .xls, .xlsx o .csv")
    if tipo and tipo not in TIPOS_ARCHIVO:
        raise HTTPException(422, "Tipo inválido")
    h = hashlib.sha256()
    with tempfile.NamedTemporaryFile(delete=False, suffix=ext, dir=s.uploads) as tmp:
        total = 0
        while chunk := await file.read(1 << 20):
            total += len(chunk)
            if total > s.max_upload_mb * 1024 * 1024:
                Path(tmp.name).unlink(missing_ok=True)
                raise HTTPException(413, f"El archivo supera {s.max_upload_mb} MB")
            h.update(chunk)
            tmp.write(chunk)
    tmp_path = Path(tmp.name)
    try:
        detectado, resumen = arch.analizar(tmp_path, tipo, nombre=nombre)
    except arch.ArchivoInvalido as e:
        tmp_path.unlink(missing_ok=True)
        raise HTTPException(422, str(e))
    except Exception as e:
        tmp_path.unlink(missing_ok=True)
        raise HTTPException(422, f"No se pudo leer el archivo: {e.__class__.__name__}")

    digest = h.hexdigest()
    repetido = db.query(Archivo).filter(Archivo.sha256 == digest, Archivo.activo.is_(True)).first()
    if repetido:
        tmp_path.unlink(missing_ok=True)
        raise HTTPException(409, f"Este archivo ya está cargado y activo («{repetido.nombre}»).")

    a = Archivo(tipo=detectado, nombre=nombre, ruta="", bytes=total, sha256=digest,
                subido_por_id=u.id, resumen=resumen, activo=True)
    db.add(a)
    db.flush()
    clave = clave_archivo(a)
    destino = almacen().ruta(clave)
    destino.parent.mkdir(parents=True, exist_ok=True)
    shutil.move(tmp_path, destino)
    a.ruta = clave
    try:
        almacen().subir(clave)
    except AlmacenError as e:
        db.rollback()
        destino.unlink(missing_ok=True)
        raise HTTPException(502, str(e))
    if detectado not in arch.MULTIPLES:   # reemplaza al anterior del mismo tipo
        for viejo in db.query(Archivo).filter(Archivo.tipo == detectado, Archivo.id != a.id,
                                              Archivo.activo.is_(True)):
            viejo.activo = False
    # La misma planilla semanal (tipo, marca y fecha) o el mismo contenedor subido de
    # nuevo reemplaza al anterior; los demás quedan siempre como historial.
    if resumen.get("clave") and detectado in ("pedidos", "compras_herramientas"):
        _desactivar_misma_clave(db, a, detectado, resumen["clave"])
    if detectado == "pedidos":
        filas = arch.leer_pedido(destino)
        db.add_all([PedidoLinea(archivo_id=a.id, fecha=resumen["fecha"], clase=resumen["clase"],
                                marca=resumen["marca"], cod=r["cod_articulo"][:80],
                                descripcion=str(r["descripcion"])[:300], cantidad=float(r["cantidad"]),
                                observaciones=str(r["observaciones"])[:500])
                    for r in filas.to_dict(orient="records")])
    if detectado == "compras_herramientas":
        filas = arch.leer_compras(destino, nombre)
        db.add_all([CompraHerramienta(archivo_id=a.id, **r) for r in filas.to_dict(orient="records")])
    auditar(db, u, "archivo_subido", id=a.id, tipo=detectado, nombre=nombre)
    db.commit()
    return archivo_out(a, _nombres(db))


def _desactivar_misma_clave(db, a: Archivo, tipo: str, clave: str) -> None:
    for otro in db.query(Archivo).filter(Archivo.tipo == tipo, Archivo.id != a.id, Archivo.activo.is_(True)):
        if (otro.resumen or {}).get("clave") == clave:
            otro.activo = False


class Cambio(BaseModel):
    activo: bool


@router.patch("/{aid}")
def cambiar(aid: int, d: Cambio, db: Session = Depends(get_db), u: Usuario = Depends(puede_editar)):
    a = db.get(Archivo, aid)
    if not a:
        raise HTTPException(404, "Archivo no encontrado")
    if d.activo and a.tipo not in arch.MULTIPLES:
        for otro in db.query(Archivo).filter(Archivo.tipo == a.tipo, Archivo.id != a.id):
            otro.activo = False
    if d.activo and a.tipo in ("pedidos", "compras_herramientas") and (a.resumen or {}).get("clave"):
        _desactivar_misma_clave(db, a, a.tipo, a.resumen["clave"])
    a.activo = d.activo
    auditar(db, u, "archivo_activado" if d.activo else "archivo_desactivado", id=aid)
    db.commit()
    return archivo_out(a, _nombres(db))


@router.delete("/{aid}")
def borrar(aid: int, db: Session = Depends(get_db), u: Usuario = Depends(puede_editar)):
    a = db.get(Archivo, aid)
    if not a:
        raise HTTPException(404, "Archivo no encontrado")
    db.query(CompraHerramienta).filter(CompraHerramienta.archivo_id == aid).delete()
    db.query(PedidoLinea).filter(PedidoLinea.archivo_id == aid).delete()
    try:
        almacen().borrar(clave_archivo(a))
    except AlmacenError as e:
        raise HTTPException(502, str(e))
    auditar(db, u, "archivo_borrado", id=aid, nombre=a.nombre)
    db.delete(a)
    db.commit()
    return {"ok": True}


@router.get("/{aid}/descargar")
def descargar(aid: int, db: Session = Depends(get_db), _=Depends(usuario_actual)):
    """La planilla tal cual se subió, con su nombre original."""
    a = db.get(Archivo, aid)
    if not a:
        raise HTTPException(404, "Archivo no encontrado")
    try:
        ruta = almacen().asegurar(clave_archivo(a))
    except FileNotFoundError:
        raise HTTPException(404, "El archivo ya no está guardado. Volvé a subirlo.")
    except AlmacenError as e:
        raise HTTPException(502, str(e))
    return FileResponse(ruta, filename=a.nombre)


@router.get("/plantilla/compras_herramientas")
def plantilla(_=Depends(usuario_actual)):
    destino = get_settings().data_dir / "plantilla_compras_herramientas.xlsx"
    arch.plantilla_compras(destino)
    return FileResponse(destino, filename="plantilla_compras_herramientas.xlsx")

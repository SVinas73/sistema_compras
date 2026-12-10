"""
Comandos de administración:

  python -m backend.cli crear-admin --email vos@empresa.com --nombre "Tu Nombre"
  python -m backend.cli importar-repo     # carga los Excel de data/ y corre el sistema
"""
import argparse
import getpass
import hashlib
import shutil
import sys
import time

from .app import archivos as arch
from .app.almacen import almacen, clave_archivo
from .app.db import SessionLocal, crear_tablas
from .app.models import Archivo, CompraHerramienta, Corrida, Usuario
from .app.security import hash_password
from .app.settings import RAIZ_REPO, get_settings


def crear_admin(email, nombre, password=None):
    crear_tablas()
    password = password or getpass.getpass("Contraseña (mín. 8): ")
    if len(password) < 8:
        sys.exit("La contraseña debe tener al menos 8 caracteres")
    with SessionLocal() as db:
        u = db.query(Usuario).filter(Usuario.email == email.lower()).first()
        if u:
            u.rol, u.activo, u.password_hash = "admin", True, hash_password(password)
        else:
            db.add(Usuario(email=email.lower(), nombre=nombre, rol="admin", password_hash=hash_password(password)))
        db.commit()
    print(f"✔ Administrador listo: {email}")


def importar_repo(correr=True):
    crear_tablas()
    s = get_settings()
    candidatos = [p for d in ("raw", "historico", "taller") for p in sorted((RAIZ_REPO / "data" / d).glob("*.xls*"))]
    with SessionLocal() as db:
        for p in candidatos:
            digest = hashlib.sha256(p.read_bytes()).hexdigest()
            if db.query(Archivo).filter(Archivo.sha256 == digest).first():
                print(f"  = {p.name} (ya cargado)")
                continue
            tipo, resumen = arch.analizar(p)
            a = Archivo(tipo=tipo, nombre=p.name, ruta="", bytes=p.stat().st_size, sha256=digest,
                        resumen=resumen, activo=True)
            db.add(a)
            db.flush()
            clave = clave_archivo(a)
            destino = almacen().ruta(clave)
            destino.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(p, destino)
            almacen().subir(clave)
            a.ruta = clave
            if tipo == "compras_herramientas":
                db.add_all([CompraHerramienta(archivo_id=a.id, **r)
                            for r in arch.leer_compras(destino).to_dict(orient="records")])
            print(f"  + {p.name} → {arch.ETIQUETAS[tipo]}")
        db.commit()
        hist = RAIZ_REPO / "data" / "processed" / "historial"
        if hist.exists() and not almacen().listar("historial"):
            shutil.copytree(hist, s.historial, dirs_exist_ok=True)
            almacen().subir_carpeta("historial")
        if correr:
            from .app.routers.corridas import lanzar
            c = lanzar(db, None)
            print(f"  ▶ Corrida #{c.id} lanzada. Esperando…")
            while True:
                time.sleep(3)
                db.expire_all()
                c = db.get(Corrida, c.id)
                print(f"    {int(c.progreso * 100):3d}% {c.mensaje}", flush=True)
                if c.estado in ("ok", "error"):
                    break
            print("✔ Listo" if c.estado == "ok" else f"✖ Error: {c.error}")


def main():
    ap = argparse.ArgumentParser(prog="backend.cli")
    sub = ap.add_subparsers(dest="cmd", required=True)
    a = sub.add_parser("crear-admin")
    a.add_argument("--email", required=True)
    a.add_argument("--nombre", default="Administrador")
    a.add_argument("--password")
    b = sub.add_parser("importar-repo")
    b.add_argument("--sin-correr", action="store_true")
    args = ap.parse_args()
    if args.cmd == "crear-admin":
        crear_admin(args.email, args.nombre, args.password)
    else:
        importar_repo(correr=not args.sin_correr)


if __name__ == "__main__":
    main()

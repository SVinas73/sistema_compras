"""Modo nube: botón Procesar → GitHub Actions, vigilancia de corridas y Supabase Storage.
No sale a internet: GitHub y Supabase se reemplazan por dobles en memoria."""
from datetime import datetime, timedelta, timezone

import httpx
import pytest
from fastapi.testclient import TestClient

from backend.app import almacen as almacen_mod
from backend.app.db import SessionLocal
from backend.app.main import app
from backend.app.models import Archivo, Corrida
from backend.app.routers import corridas as corridas_mod
from backend.app.settings import get_settings


@pytest.fixture
def github(monkeypatch):
    s = get_settings()
    monkeypatch.setattr(s, "github_token", "token-prueba")
    monkeypatch.setattr(s, "github_repo", "dueño/repo")
    pedidos, respuesta = [], {"status": 204}

    def post(url, **kw):
        pedidos.append((url, kw))
        return httpx.Response(respuesta["status"], text="")

    monkeypatch.setattr(corridas_mod.httpx, "post", post)
    with SessionLocal() as db:  # «Procesar» exige una planilla de ventas activa
        ventas = Archivo(tipo="ventas", nombre="ventas.xlsx", ruta="uploads/x.xlsx", bytes=1, sha256="0" * 64)
        db.add(ventas)
        db.commit()
        vid = ventas.id
    yield pedidos, respuesta
    with SessionLocal() as db:  # no dejar nada abierto para otros tests
        for c in db.query(Corrida).filter(Corrida.estado.in_(["pendiente", "corriendo"])):
            c.estado = "error"
        db.delete(db.get(Archivo, vid))
        db.commit()


def _admin():
    c = TestClient(app)
    assert c.post("/api/auth/login", json={"email": "admin@t.uy", "password": "clave1234"}).status_code == 200
    return c


def test_procesar_dispara_github(cliente, github):
    pedidos, _ = github
    c = _admin()
    assert c.get("/api/archivos").json()["ejecutor"] == "github"
    r = c.post("/api/corridas")
    assert r.status_code == 200, r.text
    assert r.json()["estado"] == "pendiente"
    assert "GitHub" in r.json()["mensaje"]
    url, kw = pedidos[0]
    assert url.endswith("/repos/dueño/repo/actions/workflows/procesar.yml/dispatches")
    assert kw["json"] == {"ref": "main", "inputs": {"corrida_id": str(r.json()["id"])}}
    assert kw["headers"]["Authorization"] == "Bearer token-prueba"
    # una segunda no se puede mientras la primera espera
    assert c.post("/api/corridas").status_code == 409


@pytest.mark.parametrize("status,texto", [(401, "token"), (403, "Actions: Read and write"), (404, "procesar.yml")])
def test_procesar_error_de_github_se_explica(cliente, github, status, texto):
    github[1]["status"] = status
    c = _admin()
    r = c.post("/api/corridas")
    assert r.status_code == 502
    assert texto in r.json()["detail"]
    with SessionLocal() as db:
        ultima = db.query(Corrida).order_by(Corrida.id.desc()).first()
        assert ultima.estado == "error" and texto in ultima.error


def test_corrida_sin_senales_se_marca_como_fallida(cliente, github):
    hace = datetime.now(timezone.utc) - timedelta(minutes=40)
    with SessionLocal() as db:
        nunca = Corrida(estado="pendiente", creada=hace)
        colgada = Corrida(estado="corriendo", creada=hace, inicio=hace, actualizada=hace)
        db.add_all([nunca, colgada])
        db.commit()
        ids = nunca.id, colgada.id
    c = _admin()
    for cid in ids:
        d = c.get(f"/api/corridas/{cid}").json()
        assert d["estado"] == "error" and d["error"]


class _BucketFalso:
    def __init__(self):
        self.objetos: dict[str, bytes] = {}

    def __call__(self, metodo, url, headers=None, content=None, json=None, **kw):
        assert headers["apikey"] == "sb_secret_x" and "Authorization" not in headers
        base = "https://x.supabase.co/storage/v1/object/"
        ruta = httpx.URL(url).path.split("/storage/v1/object/", 1)[1]
        if metodo == "POST" and ruta.startswith("list/datos"):
            pref = json["prefix"]
            nombres = sorted({k[len(pref):].split("/")[0] for k in self.objetos if k.startswith(pref)})
            return httpx.Response(200, json=[{"name": n, "id": "1"} for n in nombres])
        assert url.startswith(base + "datos")
        clave = ruta[len("datos/"):]
        if metodo == "POST":
            self.objetos[clave] = content
            return httpx.Response(200, json={})
        if metodo == "GET":
            return httpx.Response(200, content=self.objetos[clave]) if clave in self.objetos else httpx.Response(400)
        if metodo == "DELETE":
            for k in json["prefixes"]:
                self.objetos.pop(k, None)
            return httpx.Response(200, json=[])
        raise AssertionError(metodo)


def test_almacen_supabase(tmp_path, monkeypatch):
    s = get_settings()
    monkeypatch.setattr(s, "supabase_url", "https://x.supabase.co")
    monkeypatch.setattr(s, "supabase_key", "sb_secret_x")
    monkeypatch.setattr(s, "data_dir", tmp_path / "a")
    bucket = _BucketFalso()
    monkeypatch.setattr(almacen_mod.httpx, "request", bucket)
    a = almacen_mod.Almacen()

    a.ruta("runs/7/panel.parquet").parent.mkdir(parents=True)
    a.ruta("runs/7/panel.parquet").write_bytes(b"panel")
    a.ruta("runs/7/indice.joblib").write_bytes(b"indice")
    a.subir_carpeta("runs/7")
    assert set(bucket.objetos) == {"runs/7/panel.parquet", "runs/7/indice.joblib"}

    # otra máquina con el disco vacío (Render después de dormir)
    monkeypatch.setattr(s, "data_dir", tmp_path / "b")
    b = almacen_mod.Almacen()
    assert b.asegurar("runs/7/panel.parquet").read_bytes() == b"panel"
    with pytest.raises(FileNotFoundError):
        b.asegurar("runs/7/no-existe.parquet")
    assert b.listar("runs/7") == ["runs/7/indice.joblib", "runs/7/panel.parquet"]

    b.borrar_carpeta("runs/7")
    assert bucket.objetos == {} and not b.ruta("runs/7").exists()

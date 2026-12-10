"""Asistente con Groq: se simula la API (formato OpenAI con streaming)."""
import json
from contextlib import contextmanager

import pytest
from fastapi.testclient import TestClient

from backend.app.main import app
from backend.app.routers import asistente as A
from backend.app.settings import get_settings


def _chunk(delta, fin=None):
    return "data: " + json.dumps({"choices": [{"index": 0, "delta": delta, "finish_reason": fin}]})


class _Resp:
    def __init__(self, status, lineas, cuerpo=None, headers=None):
        self.status_code, self._lineas, self.headers = status, lineas, headers or {}
        self._cuerpo = cuerpo or {}
        self.text = json.dumps(self._cuerpo)

    def read(self):
        return self.text

    def json(self):
        return self._cuerpo

    def iter_lines(self):
        yield from self._lineas


@pytest.fixture
def groq(monkeypatch):
    s = get_settings()
    monkeypatch.setattr(s, "groq_api_key", "gsk_prueba")
    pedidos, respuestas = [], []

    @contextmanager
    def stream(metodo, url, json=None, headers=None, timeout=None):
        pedidos.append(json)
        yield respuestas.pop(0)

    monkeypatch.setattr(A.httpx, "stream", stream)
    return pedidos, respuestas


def _eventos(r):
    return [json.loads(l[6:]) for l in r.text.split("\n") if l.startswith("data: ")]


def _admin():
    c = TestClient(app)
    assert c.post("/api/auth/login", json={"email": "admin@t.uy", "password": "clave1234"}).status_code == 200
    return c


def test_pregunta_consulta_los_datos_y_responde(cliente, groq):
    pedidos, respuestas = groq
    respuestas.append(_Resp(200, [
        _chunk({"tool_calls": [{"index": 0, "id": "call_1", "function": {"name": "detalle_articulo", "arguments": ""}}]}),
        _chunk({"tool_calls": [{"index": 0, "function": {"arguments": '{"codigo": "GE5-SP-1"}'}}]}, "tool_calls"),
        "data: [DONE]"]))
    respuestas.append(_Resp(200, [_chunk({"content": "Hay que pedir "}), _chunk({"content": "10 unidades."}, "stop"),
                                  "data: [DONE]"]))
    c = _admin()
    assert c.get("/api/asistente/estado").json()["disponible"] is True
    r = c.post("/api/asistente/mensaje", json={"texto": "¿cuánto pido del GE5-SP-1?"})
    ev = _eventos(r)
    assert [e["tipo"] for e in ev if e["tipo"] != "herramienta"] == ["conversacion", "texto", "texto", "fin"]
    assert any(e["tipo"] == "herramienta" and e["estado"] == "fin" for e in ev)
    # la segunda llamada lleva el resultado real de la herramienta
    tool = [m for m in pedidos[1]["messages"] if m["role"] == "tool"][0]
    assert tool["tool_call_id"] == "call_1" and "GE5-SP-1" in tool["content"]
    assert pedidos[0]["messages"][0]["role"] == "system" and pedidos[0]["tools"]
    # la conversación queda guardada y se puede ver
    cid = ev[0]["id"]
    vista = c.get(f"/api/asistente/conversaciones/{cid}").json()["mensajes"]
    assert vista[-1]["texto"] == "Hay que pedir 10 unidades." and vista[-1]["herramientas"] == ["detalle_articulo"]


def test_modelo_retirado_usa_el_de_respaldo(cliente, groq):
    pedidos, respuestas = groq
    respuestas.append(_Resp(404, [], {"error": {"code": "model_not_found", "message": "no existe"}}))
    respuestas.append(_Resp(200, [_chunk({"content": "Hola"}, "stop"), "data: [DONE]"]))
    r = _admin().post("/api/asistente/mensaje", json={"texto": "hola"})
    assert [e["tipo"] for e in _eventos(r)] == ["conversacion", "texto", "fin"]
    assert pedidos[1]["model"] == get_settings().modelo_respaldo


def test_limite_gratis_se_explica(cliente, groq):
    _, respuestas = groq
    respuestas.append(_Resp(429, [], {"error": {"code": "rate_limit_exceeded", "message": "límite"}},
                            {"retry-after": "12"}))
    ev = _eventos(_admin().post("/api/asistente/mensaje", json={"texto": "hola"}))
    assert ev[-1]["tipo"] == "error" and "12 s" in ev[-1]["mensaje"]


def test_historial_viejo_de_anthropic_se_convierte_y_recorta():
    viejo = [{"role": "user", "content": "hola"},
             {"role": "assistant", "content": [{"type": "text", "text": "¡Hola!"}, {"type": "tool_use", "name": "x"}]},
             {"role": "user", "content": [{"type": "tool_result", "tool_use_id": "a", "content": "{}"}]}]
    assert A.normalizar(viejo) == [{"role": "user", "content": "hola"}, {"role": "assistant", "content": "¡Hola!"}]
    largo = [{"role": "user", "content": "x" * 500}, {"role": "assistant", "content": "y" * 500}] * 40
    corto = A.recortar(largo, 3000)
    assert corto[0]["role"] == "user" and len(json.dumps(corto)) < 4000 and corto[-1] == largo[-1]

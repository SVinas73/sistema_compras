"""«Hay cambios sin procesar»: por id y por fecha (SQLite reutiliza ids borrados)."""
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace as NS

from backend.app.archivos import sin_procesar

T0 = datetime(2026, 12, 10, 12, 0, tzinfo=timezone.utc)


def _arch(i, minutos):
    return NS(id=i, subido=T0 + timedelta(minutes=minutos))


def test_sin_corrida_todo_es_nuevo():
    nuevos, quitados = sin_procesar(None, [_arch(1, -5)])
    assert [a.id for a in nuevos] == [1] and quitados == set()


def test_mismos_archivos_no_hay_cambios():
    c = NS(archivos=[{"id": 1}, {"id": 2}], inicio=T0, creada=T0)
    assert sin_procesar(c, [_arch(1, -60), _arch(2, -30)]) == ([], set())


def test_id_reutilizado_despues_de_la_corrida_cuenta_como_nuevo():
    c = NS(archivos=[{"id": 1}, {"id": 2}], inicio=T0, creada=T0 - timedelta(minutes=1))
    nuevos, quitados = sin_procesar(c, [_arch(1, -60), _arch(2, 15)])
    assert [a.id for a in nuevos] == [2] and quitados == set()


def test_desactivado_o_borrado():
    c = NS(archivos=[{"id": 1}, {"id": 2}], inicio=None, creada=T0)
    nuevos, quitados = sin_procesar(c, [_arch(1, -60)])
    assert nuevos == [] and quitados == {2}


def test_fechas_sin_zona_horaria_tambien_se_comparan():
    c = NS(archivos=[{"id": 1}], inicio=T0.replace(tzinfo=None), creada=None)
    nuevos, _ = sin_procesar(c, [NS(id=1, subido=(T0 + timedelta(minutes=2)).replace(tzinfo=None))])
    assert [a.id for a in nuevos] == [1]

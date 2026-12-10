"""Un workflow con YAML inválido no se registra en GitHub y falla recién al usarlo."""
from pathlib import Path

import pytest
import yaml

RAIZ = Path(__file__).resolve().parents[2]
ARCHIVOS = sorted((RAIZ / ".github" / "workflows").glob("*.yml"))


@pytest.mark.parametrize("ruta", ARCHIVOS, ids=lambda p: p.name)
def test_workflow_es_yaml_valido(ruta):
    d = yaml.safe_load(ruta.read_text())
    assert d.get(True) or d.get("on"), "falta el bloque `on`"  # PyYAML lee `on` como True


def test_procesar_se_puede_disparar_desde_la_app():
    d = yaml.safe_load((RAIZ / ".github" / "workflows" / "procesar.yml").read_text())
    assert "corrida_id" in (d.get(True) or d["on"])["workflow_dispatch"]["inputs"]

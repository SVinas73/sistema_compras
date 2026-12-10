import os
import tempfile

# La configuración se lee al importar la app: definir el entorno ANTES.
_TMP = tempfile.mkdtemp(prefix="sc_test_")
os.environ["SC_DATA_DIR"] = _TMP
os.environ.pop("SC_DATABASE_URL", None)

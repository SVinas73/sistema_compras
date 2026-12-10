"""Configuración por variables de entorno (con valores por defecto sensatos)."""
import os
import secrets
from functools import lru_cache
from pathlib import Path

RAIZ_REPO = Path(__file__).resolve().parents[2]


class Settings:
    def __init__(self) -> None:
        self.data_dir = Path(os.getenv("SC_DATA_DIR", RAIZ_REPO / "storage")).resolve()
        self.data_dir.mkdir(parents=True, exist_ok=True)
        self.database_url = os.getenv("SC_DATABASE_URL") or f"sqlite:///{self.data_dir / 'app.db'}"
        self.cookie_secure = os.getenv("SC_COOKIE_SECURE", "false").lower() == "true"
        self.sesion_horas = int(os.getenv("SC_SESION_HORAS", "168"))
        self.anthropic_api_key = os.getenv("ANTHROPIC_API_KEY", "")
        self.modelo_asistente = os.getenv("SC_MODELO_ASISTENTE", "claude-opus-5-5")
        self.max_upload_mb = int(os.getenv("SC_MAX_UPLOAD_MB", "80"))
        self.secret_key = os.getenv("SC_SECRET_KEY") or self._secreto_persistido()

    def _secreto_persistido(self) -> str:
        """Sin SC_SECRET_KEY se genera una vez y se guarda (las sesiones
        sobreviven reinicios). En producción conviene definirla."""
        f = self.data_dir / "secret.key"
        if not f.exists():
            f.write_text(secrets.token_urlsafe(48))
            f.chmod(0o600)
        return f.read_text().strip()

    @property
    def uploads(self) -> Path:
        p = self.data_dir / "uploads"
        p.mkdir(exist_ok=True)
        return p

    @property
    def runs(self) -> Path:
        p = self.data_dir / "runs"
        p.mkdir(exist_ok=True)
        return p

    @property
    def historial(self) -> Path:
        """Memoria del boletín de aprendizaje (persistente entre corridas)."""
        p = self.data_dir / "historial"
        p.mkdir(exist_ok=True)
        return p


@lru_cache
def get_settings() -> Settings:
    return Settings()

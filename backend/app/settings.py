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
        self.database_url = normalizar_url_db(os.getenv("SC_DATABASE_URL") or f"sqlite:///{self.data_dir / 'app.db'}")
        self.cookie_secure = os.getenv("SC_COOKIE_SECURE", "false").lower() == "true"
        self.sesion_horas = int(os.getenv("SC_SESION_HORAS", "168"))
        # Asistente: Groq (API compatible con OpenAI, plan gratis)
        self.groq_api_key = os.getenv("GROQ_API_KEY", "")
        self.modelo_asistente = os.getenv("SC_MODELO_ASISTENTE", "openai/gpt-oss-120b")
        # Si Groq retira el modelo elegido, se prueba con este
        self.modelo_respaldo = os.getenv("SC_MODELO_RESPALDO", "llama-3.3-70b-versatile")
        self.groq_api = os.getenv("SC_GROQ_API", "https://api.groq.com/openai/v1")
        self.max_upload_mb = int(os.getenv("SC_MAX_UPLOAD_MB", "80"))
        self.secret_key = os.getenv("SC_SECRET_KEY") or self._secreto_persistido()
        # Primer administrador (se crea al arrancar si todavía no hay usuarios)
        self.admin_email = os.getenv("SC_ADMIN_EMAIL", "").strip().lower()
        self.admin_password = os.getenv("SC_ADMIN_PASSWORD", "")
        # Supabase Storage: si está configurado, archivos y resultados viven ahí y
        # SC_DATA_DIR es solo una caché local (en Render el disco se borra).
        self.supabase_url = os.getenv("SUPABASE_URL", "").strip().rstrip("/")
        self.supabase_key = os.getenv("SUPABASE_SERVICE_KEY", "").strip()
        self.bucket = os.getenv("SC_BUCKET", "datos").strip()
        self.corridas_a_guardar = max(1, int(os.getenv("SC_CORRIDAS_A_GUARDAR", "4")))
        # GitHub Actions: si está configurado, «Procesar» corre el modelo allá.
        self.github_token = os.getenv("SC_GITHUB_TOKEN", "").strip()
        self.github_repo = os.getenv("SC_GITHUB_REPO", "").strip()
        self.github_workflow = os.getenv("SC_GITHUB_WORKFLOW", "procesar.yml").strip()
        self.github_ref = os.getenv("SC_GITHUB_REF", "main").strip()
        self.github_api = os.getenv("SC_GITHUB_API", "https://api.github.com").rstrip("/")
        # Emails de Insumos (Resend). Sin clave, los emails quedan "pendientes" en la bandeja.
        self.resend_api_key = os.getenv("RESEND_API_KEY", "").strip()
        self.email_from = os.getenv("EMAIL_FROM", "").strip()
        self.email_reply_to = os.getenv("EMAIL_REPLY_TO", "").strip()
        self.resend_api = os.getenv("SC_RESEND_API", "https://api.resend.com").rstrip("/")
        # URL pública del sistema (links en los emails) y secreto del aviso diario.
        self.app_url = os.getenv("SC_APP_URL", "").strip().rstrip("/")
        self.cron_secret = os.getenv("SC_CRON_SECRET", "").strip()

    @property
    def remoto(self) -> bool:
        return bool(self.supabase_url and self.supabase_key)

    @property
    def ejecutor(self) -> str:
        return "github" if self.github_token and self.github_repo else "local"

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


def normalizar_url_db(url: str) -> str:
    """Supabase y otros dan `postgresql://...`; SQLAlchemy necesita saber el driver (psycopg 3)."""
    url = url.strip()
    for prefijo in ("postgres://", "postgresql://"):
        if url.startswith(prefijo):
            return "postgresql+psycopg://" + url[len(prefijo):]
    return url


@lru_cache
def get_settings() -> Settings:
    return Settings()

"""Contraseñas (scrypt, stdlib) y sesiones (JWT en cookie httpOnly)."""
import base64
import hashlib
import hmac
import os
import time
from collections import defaultdict, deque
from datetime import datetime, timedelta, timezone

import jwt

from .settings import get_settings

COOKIE = "sc_sesion"
_N, _R, _P = 2**14, 8, 1


def hash_password(pw: str) -> str:
    salt = os.urandom(16)
    dk = hashlib.scrypt(pw.encode(), salt=salt, n=_N, r=_R, p=_P, dklen=32)
    return f"scrypt${_N}${_R}${_P}${base64.b64encode(salt).decode()}${base64.b64encode(dk).decode()}"


def verificar_password(pw: str, guardado: str) -> bool:
    """scrypt (propio) o bcrypt (usuarios que vienen de Vanguard: se valida el
    hash tal cual, sin pedirles que cambien la contraseña)."""
    if guardado.startswith(("$2a$", "$2b$", "$2y$")):
        return _bcrypt_ok(pw, guardado)
    try:
        _, n, r, p, salt, dk = guardado.split("$")
        calc = hashlib.scrypt(pw.encode(), salt=base64.b64decode(salt), n=int(n), r=int(r),
                              p=int(p), dklen=32)
        return hmac.compare_digest(calc, base64.b64decode(dk))
    except Exception:
        return False


def _bcrypt_ok(pw: str, guardado: str) -> bool:
    try:
        import bcrypt
        # bcryptjs (Vanguard) usa solo los primeros 72 bytes; bcrypt 5 rechaza más.
        return bcrypt.checkpw(pw.encode()[:72], guardado.replace("$2y$", "$2b$", 1).encode())
    except Exception:
        return False


def crear_token(user_id: int) -> str:
    s = get_settings()
    exp = datetime.now(timezone.utc) + timedelta(hours=s.sesion_horas)
    return jwt.encode({"sub": str(user_id), "exp": exp}, s.secret_key, algorithm="HS256")


def leer_token(token: str) -> int | None:
    try:
        data = jwt.decode(token, get_settings().secret_key, algorithms=["HS256"])
        return int(data["sub"])
    except Exception:
        return None


class LimitadorIntentos:
    """Frena fuerza bruta en el login: N intentos fallidos por ventana."""

    def __init__(self, maximo=8, ventana_s=300):
        self.maximo, self.ventana = maximo, ventana_s
        self._fallos: dict[str, deque] = defaultdict(deque)

    def bloqueado(self, clave: str) -> bool:
        q = self._fallos[clave]
        while q and time.time() - q[0] > self.ventana:
            q.popleft()
        return len(q) >= self.maximo

    def fallo(self, clave: str):
        self._fallos[clave].append(time.time())

    def limpiar(self, clave: str):
        self._fallos.pop(clave, None)


limitador = LimitadorIntentos()

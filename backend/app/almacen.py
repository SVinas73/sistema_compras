"""
Dónde viven los archivos persistentes: planillas subidas, resultados de cada
corrida y la memoria del boletín.

Todo se nombra con una «clave» relativa a SC_DATA_DIR, por ejemplo
`uploads/00003.xlsx` o `runs/12/panel.parquet`.

- Sin Supabase: la clave es directamente un archivo en el disco.
- Con Supabase (SUPABASE_URL + SUPABASE_SERVICE_KEY): el original vive en el
  bucket y el disco local es una caché que se rellena sola. Así el servidor
  puede reiniciarse con el disco vacío (Render) y la corrida puede ejecutarse
  en otra máquina (GitHub Actions).
"""
from __future__ import annotations

import shutil
import time
from functools import lru_cache
from pathlib import Path
from urllib.parse import quote

import httpx

from .settings import get_settings


class AlmacenError(RuntimeError):
    pass


class Almacen:
    def __init__(self) -> None:
        s = get_settings()
        self.base = s.data_dir
        self.remoto = s.remoto
        self._url = f"{s.supabase_url}/storage/v1"
        self._bucket = s.bucket
        self._key = s.supabase_key

    # ---------- utilidades ----------
    def ruta(self, clave: str) -> Path:
        return self.base / clave

    def _headers(self) -> dict:
        h = {"apikey": self._key}
        # Las claves viejas (service_role) son JWT y van también como Bearer.
        # Las nuevas (sb_secret_...) van solo en `apikey`.
        if self._key.startswith("eyJ"):
            h["Authorization"] = f"Bearer {self._key}"
        return h

    def _obj(self, clave: str) -> str:
        return f"{self._url}/object/{self._bucket}/{quote(clave)}"

    def _pedir(self, metodo: str, url: str, **kw) -> httpx.Response:
        ultimo = None
        for intento in range(3):
            try:
                r = httpx.request(metodo, url, headers=self._headers() | kw.pop("headers", {}),
                                  timeout=httpx.Timeout(120, connect=15), **kw)
            except httpx.TransportError as e:
                ultimo = e
                time.sleep(1.5 * (intento + 1))
                continue
            if r.status_code >= 500:
                ultimo = AlmacenError(f"Supabase respondió {r.status_code}")
                time.sleep(1.5 * (intento + 1))
                continue
            if r.status_code in (401, 403):
                raise AlmacenError("Supabase rechazó la clave (SUPABASE_SERVICE_KEY). Revisá que sea la "
                                   "clave secreta del proyecto y que el bucket exista.")
            return r
        raise AlmacenError(f"No se pudo hablar con Supabase Storage: {ultimo}")

    # ---------- operaciones ----------
    def subir(self, clave: str) -> None:
        """Copia al bucket el archivo local de esa clave (sin Supabase no hace nada)."""
        if not self.remoto:
            return
        datos = self.ruta(clave).read_bytes()
        r = self._pedir("POST", self._obj(clave), content=datos,
                        headers={"x-upsert": "true", "content-type": "application/octet-stream"})
        if r.status_code >= 300:
            raise AlmacenError(f"No se pudo guardar «{clave}» en Supabase ({r.status_code}): {r.text[:200]}")

    def asegurar(self, clave: str) -> Path:
        """Devuelve la ruta local de la clave, bajándola del bucket si hace falta.
        Lanza FileNotFoundError si no existe en ningún lado."""
        p = self.ruta(clave)
        if p.exists():
            return p
        if not self.remoto:
            raise FileNotFoundError(clave)
        r = self._pedir("GET", self._obj(clave))
        if r.status_code in (400, 404):
            raise FileNotFoundError(clave)
        if r.status_code >= 300:
            raise AlmacenError(f"No se pudo leer «{clave}» de Supabase ({r.status_code})")
        p.parent.mkdir(parents=True, exist_ok=True)
        tmp = p.with_suffix(p.suffix + ".parcial")
        tmp.write_bytes(r.content)
        tmp.replace(p)
        return p

    def borrar(self, *claves: str) -> None:
        for c in claves:
            self.ruta(c).unlink(missing_ok=True)
        if self.remoto and claves:
            self._pedir("DELETE", f"{self._url}/object/{self._bucket}", json={"prefixes": list(claves)})

    def listar(self, prefijo: str) -> list[str]:
        """Claves de archivos directamente dentro de `prefijo` (una carpeta)."""
        prefijo = prefijo.strip("/")
        if not self.remoto:
            d = self.ruta(prefijo)
            return sorted(f"{prefijo}/{f.name}" for f in d.iterdir() if f.is_file()) if d.exists() else []
        r = self._pedir("POST", f"{self._url}/object/list/{self._bucket}",
                        json={"prefix": prefijo + "/", "limit": 1000, "offset": 0,
                              "sortBy": {"column": "name", "order": "asc"}})
        if r.status_code >= 300:
            raise AlmacenError(f"No se pudo listar «{prefijo}» en Supabase ({r.status_code})")
        # Las «carpetas» vienen con id nulo
        return [f"{prefijo}/{o['name']}" for o in r.json() if o.get("id")]

    def borrar_carpeta(self, prefijo: str) -> None:
        claves = self.listar(prefijo) if self.remoto else []
        if claves:
            self.borrar(*claves)
        shutil.rmtree(self.ruta(prefijo), ignore_errors=True)

    def subir_carpeta(self, prefijo: str) -> None:
        d = self.ruta(prefijo)
        if self.remoto and d.exists():
            for f in sorted(d.iterdir()):
                if f.is_file():
                    self.subir(f"{prefijo}/{f.name}")

    def bajar_carpeta(self, prefijo: str) -> Path:
        d = self.ruta(prefijo)
        d.mkdir(parents=True, exist_ok=True)
        if self.remoto:
            for clave in self.listar(prefijo):
                self.asegurar(clave)
        return d


@lru_cache
def almacen() -> Almacen:
    return Almacen()


def clave_archivo(archivo) -> str:
    """Clave de una planilla subida: uploads/00003.xlsx"""
    return f"uploads/{archivo.id:05d}{Path(archivo.nombre).suffix.lower()}"


def clave_corrida(corrida_id: int, nombre: str) -> str:
    return f"runs/{corrida_id}/{nombre}"

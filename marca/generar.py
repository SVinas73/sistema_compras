"""Genera todas las versiones del símbolo que usa la app a partir del original.

    python marca/generar.py                  # usa marca/simboloingco3.png
    python marca/generar.py otro_logo.png

El original tiene que tener fondo transparente. Se detecta solo dónde está el
engranaje (la figura de arriba) y dónde el texto (las líneas de abajo). Todo
sale con fondo transparente; las versiones «oscuro» aclaran el texto negro y
el gris del engranaje para que se lean sobre fondo oscuro.
"""
import sys
from pathlib import Path

import numpy as np
from PIL import Image

RAIZ = Path(__file__).resolve().parent.parent
ORIGINAL = RAIZ / "marca" / "simboloingco3.png"
WEB = RAIZ / "web" / "public" / "marca"
APP = RAIZ / "web" / "app"
PDF = RAIZ / "backend" / "app" / "recursos"


def _limpiar(im: Image.Image) -> Image.Image:
    """RGBA con el color de los píxeles 100 % transparentes en cero (evita halos al achicar)."""
    a = np.array(im.convert("RGBA"))
    a[a[..., 3] == 0, :3] = 0
    return Image.fromarray(a, "RGBA")


def _bandas(alfa: np.ndarray) -> list[tuple[int, int]]:
    """Franjas horizontales con contenido: [engranaje, texto, texto...]."""
    filas = (alfa > 40).sum(1) > 0
    out, ini = [], None
    for y, hay in enumerate(filas):
        if hay and ini is None:
            ini = y
        elif not hay and ini is not None:
            out.append((ini, y - 1))
            ini = None
    if ini is not None:
        out.append((ini, len(filas) - 1))
    return [b for b in out if b[1] - b[0] > 8]


def _caja(alfa: np.ndarray, y0: int, y1: int) -> tuple[int, int, int, int]:
    cols = np.where((alfa[y0:y1 + 1] > 40).any(0))[0]
    return int(cols.min()), y0, int(cols.max()), y1


def _recortar(im: Image.Image, caja, margen: float, cuadrado=False) -> Image.Image:
    x0, y0, x1, y1 = caja
    w, h = x1 - x0 + 1, y1 - y0 + 1
    if cuadrado:
        lado = max(w, h)
        x0, y0 = x0 - (lado - w) // 2, y0 - (lado - h) // 2
        w = h = lado
    m = int(round(max(w, h) * margen))
    lienzo = Image.new("RGBA", (w + 2 * m, h + 2 * m), (0, 0, 0, 0))
    lienzo.paste(im.crop((x0, y0, x0 + w, y0 + h)), (m, m))
    return lienzo


def _achicar(im: Image.Image, ancho: int) -> Image.Image:
    alto = round(im.height * ancho / im.width)
    # premultiplicado: el borde no toma el color de lo transparente
    return im.convert("RGBa").resize((ancho, alto), Image.LANCZOS).convert("RGBA")


def _oscuro(im: Image.Image, desde_y_texto: int | None) -> Image.Image:
    """Versión para fondo oscuro: el gris del engranaje más claro y el texto negro casi blanco."""
    a = np.array(im).astype(int)
    rgb, al = a[..., :3], a[..., 3]
    mx, mn = rgb.max(-1), rgb.min(-1)
    neutro = (al > 0) & ((mx - mn) < 28)
    gris = neutro & (mx >= 36) & (mx <= 95)
    rgb[gris] = np.clip(rgb[gris] + 38, 0, 255)
    if desde_y_texto is not None:
        texto = neutro & (mx < 36)
        texto[:desde_y_texto] = False   # el «ingco» del carrito queda negro sobre naranja
        rgb[texto] = (240, 240, 242)
    a[..., :3] = rgb
    return Image.fromarray(a.astype("uint8"), "RGBA")


def _png_liviano(im: Image.Image, ruta: Path):
    im.quantize(colors=256, method=Image.Quantize.FASTOCTREE).save(ruta, optimize=True)


def generar(original: Path = ORIGINAL):
    im = _limpiar(Image.open(original))
    alfa = np.array(im)[..., 3]
    if (alfa == 255).all():
        raise SystemExit("El símbolo no tiene fondo transparente.")
    bandas = _bandas(alfa)
    gear = _caja(alfa, *bandas[0])
    todo = (min(_caja(alfa, *b)[0] for b in bandas), bandas[0][0],
            max(_caja(alfa, *b)[2] for b in bandas), bandas[-1][1])

    engranaje = _recortar(im, gear, 0.02, cuadrado=True)
    completo = _recortar(im, todo, 0.025)
    # fila (en el recorte completo) entre el engranaje y el texto
    m = int(round(max(todo[2] - todo[0] + 1, todo[3] - todo[1] + 1) * 0.025))
    corte_texto = (bandas[0][1] + bandas[1][0]) // 2 - todo[1] + m if len(bandas) > 1 else None

    WEB.mkdir(parents=True, exist_ok=True)
    for lado in (512, 192):
        _achicar(engranaje, lado).save(WEB / f"simbolo-{lado}.webp", "WEBP", quality=92, method=6)
    _oscuro(_achicar(engranaje, 192), None).save(WEB / "simbolo-192-oscuro.webp", "WEBP", quality=92, method=6)
    _achicar(engranaje, 64).save(WEB / "simbolo-64.png", optimize=True)
    claro = _achicar(completo, 900)
    claro.save(WEB / "simbolo-completo.webp", "WEBP", quality=90, method=6)
    corte = round(corte_texto * 900 / completo.width) if corte_texto is not None else None
    _oscuro(claro, corte).save(WEB / "simbolo-completo-oscuro.webp", "WEBP", quality=90, method=6)
    _achicar(engranaje, 256).save(APP / "icon.png", optimize=True)
    _achicar(engranaje, 180).save(APP / "apple-icon.png", optimize=True)
    _png_liviano(_achicar(engranaje, 600), PDF / "simbolo.png")
    _png_liviano(claro, PDF / "simbolo-completo.png")
    print(f"Listo: engranaje {gear}, completo {todo} -> {completo.size} (proporción {completo.width}/{completo.height})")


if __name__ == "__main__":
    generar(Path(sys.argv[1]) if len(sys.argv) > 1 else ORIGINAL)

# Marca

Originales del símbolo (`simboloingco3.png`, con fondo transparente) y del video de
portada. La app usa versiones optimizadas generadas a partir de estos archivos:

- `web/public/marca/` — símbolo (engranaje y completo, claro/oscuro) y video de portada (`portada2.mp4`, a partir de `marca/portada2.mp4`): el MP4 original sin recomprimir (solo reordenado para que arranque antes) y un WebM de alta calidad para navegadores sin H.264.
- `web/app/icon.png`, `web/app/apple-icon.png` — ícono de la pestaña.
- `backend/app/recursos/` — símbolo para los reportes PDF y Excel.

Para cambiar el símbolo: poné el PNG nuevo (con fondo transparente) en esta carpeta y
corré

```bash
python marca/generar.py marca/<archivo>.png
```

Eso regenera todas las versiones de arriba. El video se reemplaza a mano:

```bash
ffmpeg -i marca/portada2.mp4 -map 0 -c copy -movflags +faststart web/public/marca/portada2.mp4
ffmpeg -i marca/portada2.mp4 -c:v libvpx-vp9 -crf 18 -b:v 0 -row-mt 1 -pix_fmt yuv420p -c:a libopus -b:a 128k web/public/marca/portada2.webm
```

Si cambia el video, conviene cambiarle también el nombre (y el de `web/lib/intro.ts`):
así los navegadores no siguen mostrando el viejo guardado en caché.

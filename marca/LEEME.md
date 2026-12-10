# Marca

Originales del símbolo (`simboloingco3.png`, con fondo transparente) y del video de
portada. La app usa versiones optimizadas generadas a partir de estos archivos:

- `web/public/marca/` — símbolo (engranaje y completo, claro/oscuro) y video de portada: el MP4 original sin recomprimir (solo reordenado para que arranque antes) y un WebM de alta calidad para navegadores sin H.264.
- `web/app/icon.png`, `web/app/apple-icon.png` — ícono de la pestaña.
- `backend/app/recursos/` — símbolo para los reportes PDF y Excel.

Para cambiar el símbolo: poné el PNG nuevo (con fondo transparente) en esta carpeta y
corré

```bash
python marca/generar.py marca/<archivo>.png
```

Eso regenera todas las versiones de arriba. El video se reemplaza a mano.

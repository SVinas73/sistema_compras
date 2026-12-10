"""
Almacén vectorial + búsqueda híbrida sobre los datos PROPIOS.

Cada repuesto y cada familia (máquina) es un documento con su embedding
guardado en la tabla `vectores`. La búsqueda combina:
  1. léxica (TF-IDF de palabras + n-gramas de caracteres): exacta para códigos
     y nombres de piezas, tolera errores de tipeo;
  2. densa (LSA: embeddings de 192 dimensiones aprendidos de nuestro propio
     catálogo, sin servicios externos): acerca términos que aparecen juntos;
  3. glosario español -> inglés: las piezas están en inglés en el ERP
     ("tapa del tanque" encuentra "Fuel Tank Cap").
Las listas se fusionan con Reciprocal Rank Fusion. Solo devuelve documentos
que existen en la base: el asistente usa esto para no inventar.

Para catálogos de millones de ítems, la tabla `vectores` se reemplaza por
pgvector sin tocar la interfaz de este módulo.
"""
import re
import unicodedata
from functools import lru_cache
from pathlib import Path

import joblib
import numpy as np
import pandas as pd
from scipy.sparse import hstack
from sklearn.decomposition import TruncatedSVD
from sklearn.feature_extraction.text import TfidfVectorizer
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from .models import Vector

GLOSARIO = {
    "tapa": "cap cover lid", "tanque": "tank", "deposito": "tank", "motor": "motor engine",
    "rodamiento": "bearing", "ruleman": "bearing", "carbon": "carbon brush", "carbones": "carbon brush",
    "escobilla": "carbon brush", "interruptor": "switch", "llave": "switch key", "reten": "oil seal",
    "junta": "gasket seal", "empaque": "gasket", "cable": "cable wire", "manguera": "hose pipe",
    "filtro": "filter", "bomba": "pump", "carburador": "carburetor", "piston": "piston",
    "cilindro": "cylinder", "cabezal": "head", "culata": "cylinder head", "eje": "shaft axle",
    "engranaje": "gear", "piñon": "pinion gear", "pinon": "pinion gear", "rueda": "wheel",
    "tornillo": "screw bolt", "bulon": "bolt pin", "tuerca": "nut", "arandela": "washer",
    "resorte": "spring", "arranque": "starter recoil", "arrancador": "recoil starter",
    "bujia": "spark plug", "cadena": "chain", "espada": "guide bar", "disco": "disc",
    "hoja": "blade", "cuchilla": "blade", "mango": "handle", "manija": "handle", "gatillo": "trigger",
    "carcasa": "housing case", "caja": "box case", "valvula": "valve", "sello": "seal",
    "inducido": "armature rotor", "rotor": "rotor armature", "estator": "stator", "bobina": "coil",
    "condensador": "capacitor", "capacitor": "capacitor", "ventilador": "fan", "correa": "belt",
    "polea": "pulley", "embrague": "clutch", "manometro": "pressure gauge gage",
    "presostato": "pressure switch", "regulador": "regulator", "pistola": "gun",
    "boquilla": "nozzle", "lanza": "lance wand", "bateria": "battery", "cargador": "charger",
    "tapon": "plug cap", "anillo": "ring", "aro": "ring", "biela": "connecting rod",
    "cigueñal": "crankshaft", "ciguenal": "crankshaft", "volante": "flywheel",
    "silenciador": "muffler", "escape": "exhaust muffler", "aceite": "oil", "nafta": "fuel",
    "combustible": "fuel", "aire": "air", "agua": "water", "base": "base", "soporte": "bracket support",
    "protector": "guard cover", "guarda": "guard", "porta": "holder", "mandril": "chuck",
    "broca": "drill bit", "sensor": "sensor", "placa": "board plate pcb", "plaqueta": "pcb board",
    "enchufe": "plug", "toma": "socket", "rueda dentada": "gear", "tubo": "tube pipe",
    "codo": "elbow", "acople": "coupling", "acoplamiento": "coupling", "palanca": "lever",
    "perilla": "knob", "pedal": "pedal", "freno": "brake", "cuerda": "rope", "goma": "rubber",
    "abrazadera": "clamp", "clip": "clip", "pasador": "pin", "chaveta": "key pin",
}


def _norm(s) -> str:
    s = unicodedata.normalize("NFKD", str(s)).encode("ascii", "ignore").decode().lower()
    # Partir palabras pegadas del ERP: "EngineSwitch" -> "engine switch"
    return re.sub(r"\s+", " ", s)


def _partir_camel(s: str) -> str:
    return re.sub(r"(?<=[a-z])(?=[A-Z])", " ", str(s))


def expandir_consulta(q: str) -> str:
    toks = _norm(q).split()
    extra = [GLOSARIO[t] for t in toks if t in GLOSARIO]
    return " ".join(toks + extra)


def _texto_doc(cod, nom, maquina, familia) -> str:
    return f"{cod} {_partir_camel(nom)} {maquina or ''} {familia}"


class Indice:
    def __init__(self, palabras, chars, svd, docs: pd.DataFrame, sparse, densos):
        self.palabras, self.chars, self.svd = palabras, chars, svd
        self.docs, self.sparse, self.densos = docs, sparse, densos

    def _vec(self, textos):
        return hstack([self.palabras.transform(textos), self.chars.transform(textos)]).tocsr()

    def buscar(self, q: str, k: int = 20, coleccion: str | None = None) -> pd.DataFrame:
        q = (q or "").strip()
        if not q:
            return self.docs.head(0)
        qx = self._vec([_norm(expandir_consulta(q))])
        lex = (self.sparse @ qx.T).toarray().ravel()
        qd = self.svd.transform(qx)
        qd /= max(np.linalg.norm(qd), 1e-9)
        den = self.densos @ qd.ravel()
        mask = np.ones(len(self.docs), bool)
        if coleccion:
            mask = (self.docs["coleccion"] == coleccion).to_numpy()
        # Reciprocal Rank Fusion (k=60): robusto a escalas distintas de score
        rr = np.zeros(len(self.docs))
        for s in (lex, den):
            s = np.where(mask, s, -np.inf)
            orden = np.argsort(-s)
            rank = np.empty_like(orden)
            rank[orden] = np.arange(len(orden))
            rr += 1.0 / (60 + rank)
        rr[lex <= 0.02] *= 0.35          # sin coincidencia léxica: baja prioridad
        # Código exacto o prefijo: siempre arriba
        qu = q.strip().upper()
        refs = self.docs["ref"].str.upper()
        rr[(refs == qu).to_numpy()] += 1.0
        rr[refs.str.startswith(qu).to_numpy() & (len(qu) >= 3)] += 0.2
        rr = np.where(mask, rr, -np.inf)
        top = np.argsort(-rr)[:k]
        out = self.docs.iloc[top].copy()
        out["score"] = rr[top]
        out["score_lexico"] = lex[top]
        return out[np.isfinite(out["score"])]


def construir(db: Session, corrida_id: int, panel: pd.DataFrame, destino: Path) -> int:
    """Indexa repuestos y familias de una corrida. Guarda los embeddings en la
    tabla `vectores` y el modelo de embedding en `destino`."""
    rep = pd.DataFrame({
        "coleccion": "repuesto", "ref": panel["cod_articulo"].astype(str),
        "texto": [_texto_doc(c, n, m, f) for c, n, m, f in zip(
            panel["cod_articulo"], panel["nom_articulo"], panel.get("maquina", ""), panel["familia"])],
    })
    fam = (panel.groupby("familia")
           .agg(maquina=("maquina", "first"), piezas=("nom_articulo", lambda s: " ".join(map(str, s.head(40)))))
           .reset_index())
    fam_docs = pd.DataFrame({"coleccion": "familia", "ref": fam["familia"],
                             "texto": [f"{f} {m or ''} {_partir_camel(p)}" for f, m, p in
                                       zip(fam["familia"], fam["maquina"], fam["piezas"])]})
    docs = pd.concat([rep, fam_docs], ignore_index=True)
    textos = docs["texto"].map(_norm).tolist()

    palabras = TfidfVectorizer(token_pattern=r"(?u)\b\w+\b", sublinear_tf=True, min_df=1).fit(textos)
    chars = TfidfVectorizer(analyzer="char_wb", ngram_range=(3, 5), sublinear_tf=True, min_df=2,
                            max_features=60000).fit(textos)
    sparse = hstack([palabras.transform(textos), chars.transform(textos)]).tocsr()
    from sklearn.preprocessing import normalize
    sparse = normalize(sparse)
    svd = TruncatedSVD(n_components=min(192, sparse.shape[1] - 1), random_state=0).fit(sparse)
    # Precisión simple: la mitad de memoria y de disco, mismos resultados de búsqueda.
    svd.components_ = svd.components_.astype(np.float32)
    densos = svd.transform(sparse)
    densos /= np.maximum(np.linalg.norm(densos, axis=1, keepdims=True), 1e-9)

    db.execute(delete(Vector).where(Vector.corrida_id == corrida_id))
    meta = panel.set_index("cod_articulo")
    filas = []
    for i, d in docs.iterrows():
        m = {}
        if d["coleccion"] == "repuesto" and d["ref"] in meta.index:
            r = meta.loc[d["ref"]]
            m = {"nom": str(r["nom_articulo"]), "familia": str(r["familia"]),
                 "maquina": str(r.get("maquina") or ""), "comprar": int(r["comprar"]),
                 "urgencia": str(r["urgencia"])}
        filas.append(Vector(corrida_id=corrida_id, coleccion=d["coleccion"], ref=d["ref"],
                            texto=d["texto"], meta=m, emb=densos[i].astype(np.float32).tobytes()))
    db.add_all(filas)
    db.commit()
    joblib.dump({"palabras": palabras, "chars": chars, "svd": svd}, destino, compress=3)
    return len(filas)


@lru_cache(maxsize=4)
def _cargar(corrida_id: int, ruta: str) -> Indice:
    from .db import SessionLocal
    from sklearn.preprocessing import normalize
    m = joblib.load(ruta)
    with SessionLocal() as db:
        vs = db.execute(select(Vector).where(Vector.corrida_id == corrida_id).order_by(Vector.id)).scalars().all()
    docs = pd.DataFrame([{"coleccion": v.coleccion, "ref": v.ref, "texto": v.texto, "meta": v.meta}
                         for v in vs])
    densos = np.vstack([np.frombuffer(v.emb, dtype=np.float32) for v in vs])
    textos = docs["texto"].map(_norm).tolist()
    sparse = normalize(hstack([m["palabras"].transform(textos), m["chars"].transform(textos)]).tocsr())
    return Indice(m["palabras"], m["chars"], m["svd"], docs, sparse, densos)


def indice_de(corrida_id: int) -> Indice | None:
    from .almacen import almacen, clave_corrida
    try:
        ruta = almacen().asegurar(clave_corrida(corrida_id, "indice.joblib"))
    except FileNotFoundError:
        return None
    return _cargar(corrida_id, str(ruta))

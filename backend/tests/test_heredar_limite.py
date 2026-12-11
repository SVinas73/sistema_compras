"""La corrida nueva sigue con el límite de artículos de la anterior."""
from backend.app.db import SessionLocal
from backend.app.models import Corrida, OrdenConfig
from backend.app.worker import _heredar_limite


def test_corrida_nueva_hereda_el_limite(cliente):
    with SessionLocal() as db:
        a, b, c = (Corrida(estado="ok") for _ in range(3))
        db.add_all([a, b, c])
        db.commit()
        db.add(OrdenConfig(corrida_id=a.id, limite=150, criterio="ventas"))
        db.commit()
        assert _heredar_limite(db, b.id) == 150
        db.commit()
        cfg = db.get(OrdenConfig, b.id)
        assert (cfg.limite, cfg.criterio) == (150, "ventas")
        # si en la última se volvió a «todo lo sugerido», la nueva tampoco tiene límite
        cfg.limite = None
        db.commit()
        assert _heredar_limite(db, c.id) is None and db.get(OrdenConfig, c.id) is None
        # una corrida que ya tiene su propia configuración no se toca
        assert _heredar_limite(db, b.id) is None
        db.query(OrdenConfig).filter(OrdenConfig.corrida_id.in_([a.id, b.id, c.id])).delete()
        for x in (c, b, a):
            db.delete(x)
        db.commit()

"use client";
// Relieve del consumo en 3D (WebGL con React Three Fiber).
// Cada columna es una categoría en un intervalo del período: la altura y el tono son
// el consumo valuado a costo FIFO. Se mueve solo si el usuario no pidió reducir el
// movimiento, se detiene fuera de pantalla y, sin WebGL, cae a una grilla 2D.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Canvas, useFrame, useThree, type ThreeEvent } from "@react-three/fiber";
import * as THREE from "three";
import gsap from "gsap";
import { usd } from "@/lib/format";
import { TablaOculta, Tooltip, useToken } from "@/components/charts/kit";

export interface MatrizRelieve {
  filas: string[]; // categorías (de adelante hacia atrás)
  columnas: string[]; // intervalos ya formateados
  valores: number[][]; // [fila][columna]
}

const ALTO_MAX = 2.8;
const ANCHO_MAX = 11;
const GIRO = -0.32;

function webglDisponible() {
  try {
    const c = document.createElement("canvas");
    return !!(c.getContext("webgl2") || c.getContext("webgl"));
  } catch {
    return false;
  }
}

function useMovimientoReducido() {
  const [r, setR] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setR(mq.matches);
    const f = () => setR(mq.matches);
    mq.addEventListener("change", f);
    return () => mq.removeEventListener("change", f);
  }, []);
  return r;
}

function rampa(stops: string[]) {
  const cs = stops.map((s) => new THREE.Color(s));
  return (t: number, out: THREE.Color) => {
    const x = Math.min(1, Math.max(0, t)) * (cs.length - 1);
    const i = Math.min(cs.length - 2, Math.floor(x));
    return out.lerpColors(cs[i], cs[i + 1], x - i);
  };
}

function textoSprite(texto: string, color: string, alineacion: "der" | "centro", alto = 0.34) {
  const px = 64;
  const lienzo = document.createElement("canvas");
  const ctx = lienzo.getContext("2d")!;
  const fuente = `500 ${px}px ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif`;
  ctx.font = fuente;
  const w = Math.ceil(ctx.measureText(texto).width) + 16;
  lienzo.width = w;
  lienzo.height = px + 20;
  ctx.font = fuente;
  ctx.fillStyle = color;
  ctx.textBaseline = "middle";
  ctx.textAlign = alineacion === "der" ? "right" : "center";
  ctx.fillText(texto, alineacion === "der" ? w - 8 : w / 2, lienzo.height / 2);
  const tex = new THREE.CanvasTexture(lienzo);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, depthTest: false });
  const s = new THREE.Sprite(mat);
  s.renderOrder = 10;
  s.scale.set((alto * w) / lienzo.height, alto, 1);
  s.center.set(alineacion === "der" ? 1 : 0.5, 0.5);
  return s;
}

/** Aleja o acerca la cámara para que todo el relieve (con sus etiquetas) entre en el lienzo. */
function Encuadre({ ancho, fondo }: { ancho: number; fondo: number }) {
  const { camera, size, invalidate } = useThree();
  useLayoutEffect(() => {
    const cam = camera as THREE.PerspectiveCamera;
    const aspecto = size.width / Math.max(1, size.height);
    const v = THREE.MathUtils.degToRad(cam.fov / 2);
    const h = Math.atan(Math.tan(v) * aspecto);
    const distH = ((ancho / 2) * 1.2) / Math.tan(h);
    const distV = (((fondo * 0.7 + ALTO_MAX * 0.7) / 2) * 1.25) / Math.tan(v);
    const d = Math.max(distH, distV, 6);
    const elev = THREE.MathUtils.degToRad(31);
    cam.position.set(0, Math.sin(elev) * d, Math.cos(elev) * d);
    cam.lookAt(0, 0.1, 0.6);
    cam.updateProjectionMatrix();
    invalidate();
  }, [camera, size.width, size.height, ancho, fondo, invalidate]);
  return null;
}

interface Colores {
  seq: string[];
  vacio: string;
  piso: string;
  tinta: string;
  acento: string;
}

function Escena({
  m,
  colores,
  hover,
  setHover,
  animar,
  reducido,
  arrastre,
}: {
  m: MatrizRelieve;
  colores: Colores;
  hover: number | null;
  setHover: (i: number | null, e?: ThreeEvent<PointerEvent>) => void;
  animar: boolean;
  reducido: boolean;
  arrastre: React.RefObject<{ rot: number; inclinacion: number }>;
}) {
  const malla = useRef<THREE.InstancedMesh>(null);
  const grupo = useRef<THREE.Group>(null);
  const etiquetas = useRef<THREE.Group>(null);
  const progreso = useRef({ p: reducido ? 1 : 0 });
  const { invalidate } = useThree();

  const filas = m.filas.length;
  const cols = m.columnas.length;
  const n = filas * cols;
  const pasoX = Math.min(1, ANCHO_MAX / Math.max(1, cols));
  const pasoZ = 1;
  const lado = pasoX * 0.72;
  const max = Math.max(1e-9, ...m.valores.flat());

  const geo = useMemo(() => {
    const g = new THREE.BoxGeometry(1, 1, 1);
    g.translate(0, 0.5, 0);
    return g;
  }, []);
  const color = useMemo(() => rampa(colores.seq), [colores.seq]);
  const tmp = useMemo(() => new THREE.Object3D(), []);
  const c = useMemo(() => new THREE.Color(), []);

  const pos = (i: number, j: number) => [(j - (cols - 1) / 2) * pasoX, (i - (filas - 1) / 2) * pasoZ] as const;

  // Colores por instancia (y el resaltado)
  useLayoutEffect(() => {
    const mesh = malla.current;
    if (!mesh) return;
    for (let i = 0; i < filas; i++)
      for (let j = 0; j < cols; j++) {
        const k = i * cols + j;
        const v = m.valores[i][j];
        if (k === hover) c.set(colores.acento);
        else if (v <= 0) c.set(colores.vacio);
        else color(0.12 + 0.88 * (v / max), c);
        mesh.setColorAt(k, c);
      }
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    invalidate();
  }, [m, hover, colores, color, c, cols, filas, max, invalidate]);

  // Subida de las columnas (GSAP), de izquierda a derecha
  useEffect(() => {
    if (reducido) {
      progreso.current.p = 1;
      invalidate();
      return;
    }
    progreso.current.p = 0;
    const tw = gsap.to(progreso.current, { p: 1, duration: 1.6, ease: "expo.out", onUpdate: () => invalidate() });
    return () => {
      tw.kill();
    };
  }, [m, reducido, invalidate]);

  // Etiquetas (sprites de texto): categorías a la izquierda, fechas al frente
  useEffect(() => {
    const g = etiquetas.current;
    if (!g) return;
    const creados: THREE.Sprite[] = [];
    m.filas.forEach((f, i) => {
      const s = textoSprite(f.length > 22 ? `${f.slice(0, 21)}…` : f, colores.tinta, "der", 0.4);
      const [, z] = pos(i, 0);
      s.position.set(-((cols - 1) / 2) * pasoX - pasoX * 0.5 - 0.35, 0.12, z);
      g.add(s);
      creados.push(s);
    });
    const marcas = cols <= 1 ? [0] : [0, Math.round((cols - 1) / 2), cols - 1];
    [...new Set(marcas)].forEach((j) => {
      const s = textoSprite(m.columnas[j], colores.tinta, "centro", 0.34);
      const [x] = pos(0, j);
      s.position.set(x, 0.05, ((filas - 1) / 2) * pasoZ + 0.95);
      g.add(s);
      creados.push(s);
    });
    invalidate();
    return () => {
      creados.forEach((s) => {
        g.remove(s);
        s.material.map?.dispose();
        s.material.dispose();
      });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [m, colores.tinta, cols, filas, pasoX]);

  const dibujado = useRef<{ p: number; m: MatrizRelieve | null }>({ p: -1, m: null });
  useFrame((estado) => {
    const mesh = malla.current;
    if (!mesh) return;
    const p = progreso.current.p;
    const ya = dibujado.current;
    if (ya.p !== p || ya.m !== m) {
      ya.p = p;
      ya.m = m;
      for (let i = 0; i < filas; i++)
      for (let j = 0; j < cols; j++) {
        const k = i * cols + j;
        const v = m.valores[i][j];
        const retraso = cols > 1 ? (j / (cols - 1)) * 0.35 : 0;
        const t = Math.min(1, Math.max(0, (p - retraso) / (1 - retraso)));
        const h = v <= 0 ? 0.025 : 0.05 + (v / max) * ALTO_MAX * t;
        const [x, z] = pos(i, j);
        tmp.position.set(x, 0, z);
        tmp.scale.set(lado, Math.max(0.025, h), pasoZ * 0.72);
        tmp.updateMatrix();
        mesh.setMatrixAt(k, tmp.matrix);
      }
      mesh.instanceMatrix.needsUpdate = true;
      mesh.computeBoundingSphere();
    }
    const g = grupo.current;
    if (g) {
      const vaiven = reducido || !animar ? 0 : Math.sin(estado.clock.elapsedTime * 0.22) * 0.08;
      const objetivo = GIRO + vaiven + arrastre.current.rot;
      g.rotation.y += (objetivo - g.rotation.y) * 0.08;
      g.rotation.x += (arrastre.current.inclinacion - g.rotation.x) * 0.08;
    }
  });

  const anchoTotal = cols * pasoX + 2.6;
  const fondoTotal = filas * pasoZ + 1.6;
  // Las etiquetas de categoría ocupan ~2 unidades a la izquierda: se corre todo para centrar.
  const corrimiento = 1.0;
  return (
    <>
    <Encuadre ancho={anchoTotal + 2.2} fondo={fondoTotal} />
    <group ref={grupo} rotation={[0, GIRO, 0]}>
    <group position={[corrimiento, 0, 0]}>
      <mesh position={[-0.6, -0.03, 0.15]} receiveShadow>
        <boxGeometry args={[anchoTotal, 0.06, fondoTotal]} />
        <meshStandardMaterial color={colores.piso} roughness={0.95} metalness={0} />
      </mesh>
      <instancedMesh
        ref={malla}
        args={[geo, undefined, n]}
        onPointerMove={(e) => {
          e.stopPropagation();
          if (e.instanceId != null) setHover(e.instanceId, e);
        }}
        onPointerOut={() => setHover(null)}
      >
        <meshStandardMaterial roughness={0.55} metalness={0.05} />
      </instancedMesh>
      <group ref={etiquetas} />
    </group>
    </group>
    </>
  );
}

function Grilla2D({ m, colores }: { m: MatrizRelieve; colores: Colores }) {
  const max = Math.max(1e-9, ...m.valores.flat());
  const color = rampa(colores.seq);
  const tmp = new THREE.Color();
  return (
    <div className="overflow-x-auto">
      <div className="grid gap-[2px]" style={{ gridTemplateColumns: `120px repeat(${m.columnas.length}, minmax(6px, 1fr))` }}>
        {m.filas.map((f, i) => (
          <div key={f} className="contents">
            <div className="truncate pr-2 text-right text-[11px] text-ink-3">{f}</div>
            {m.valores[i].map((v, j) => (
              <div
                key={j}
                title={`${f} · ${m.columnas[j]}: ${usd(v)}`}
                className="h-5 rounded-[3px]"
                style={{ background: v <= 0 ? colores.vacio : `#${color(0.12 + 0.88 * (v / max), tmp).getHexString()}` }}
              />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

export default function Relieve({ m, alto = 300, titulo }: { m: MatrizRelieve; alto?: number; titulo: string }) {
  const caja = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(true);
  const [hover, setHoverI] = useState<number | null>(null);
  const [pos, setPos] = useState({ x: 0, y: 0 });
  const [ancho, setAncho] = useState(0);
  const [gl, setGl] = useState<boolean | null>(null);
  const reducido = useMovimientoReducido();
  const arrastre = useRef({ rot: 0, inclinacion: 0 });
  const tocando = useRef<{ x: number; y: number; rot: number; inc: number } | null>(null);

  const seq1 = useToken("--seq-1");
  const seq2 = useToken("--seq-2");
  const seq3 = useToken("--seq-3");
  const seq4 = useToken("--seq-4");
  const seq5 = useToken("--seq-5");
  const vacio = useToken("--muted-mark");
  const piso = useToken("--surface-3");
  const tinta = useToken("--ink-2");
  const acento = useToken("--accent");
  const colores = useMemo<Colores>(() => ({ seq: [seq1, seq2, seq3, seq4, seq5], vacio, piso, tinta, acento }), [seq1, seq2, seq3, seq4, seq5, vacio, piso, tinta, acento]);

  useEffect(() => setGl(webglDisponible()), []);
  useEffect(() => {
    const el = caja.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setVisible(e.isIntersecting), { threshold: 0.05 });
    io.observe(el);
    const ro = new ResizeObserver(([e]) => setAncho(e.contentRect.width));
    ro.observe(el);
    return () => {
      io.disconnect();
      ro.disconnect();
    };
  }, []);

  const cols = m.columnas.length;
  const fila = hover != null ? Math.floor(hover / cols) : null;
  const col = hover != null ? hover % cols : null;
  // Tabla para lectores de pantalla; el contenedor recorta su ancho (tiene una columna por intervalo).
  const tabla = (
    <div className="relative h-px overflow-hidden">
      <TablaOculta titulo={titulo} columnas={["Categoría", ...m.columnas]} filas={m.filas.map((f, i) => [f, ...m.valores[i].map((v) => Math.round(v * 100) / 100)])} />
    </div>
  );

  if (gl === false)
    return (
      <div>
        <Grilla2D m={m} colores={colores} />
        {tabla}
      </div>
    );

  return (
    <div>
      <div
        ref={caja}
        className="relative cursor-grab touch-pan-y select-none active:cursor-grabbing"
        style={{ height: alto }}
        role="img"
        aria-label={`${titulo}. Arrastrá para girar.`}
        onPointerDown={(e) => {
          tocando.current = { x: e.clientX, y: e.clientY, rot: arrastre.current.rot, inc: arrastre.current.inclinacion };
        }}
        onPointerMove={(e) => {
          const r = caja.current?.getBoundingClientRect();
          if (r) setPos({ x: e.clientX - r.left, y: e.clientY - r.top });
          const t = tocando.current;
          if (t && e.buttons) {
            arrastre.current.rot = Math.max(-1.1, Math.min(1.1, t.rot + (e.clientX - t.x) * 0.006));
            arrastre.current.inclinacion = Math.max(-0.18, Math.min(0.22, t.inc + (e.clientY - t.y) * 0.002));
          }
        }}
        onPointerUp={() => (tocando.current = null)}
        onPointerLeave={() => {
          tocando.current = null;
          setHoverI(null);
        }}
        onDoubleClick={() => (arrastre.current = { rot: 0, inclinacion: 0 })}
      >
        {gl && (
          <Canvas
            frameloop={visible ? "always" : "demand"}
            dpr={[1, 2]}
            camera={{ position: [0, 7, 12], fov: 32, near: 0.1, far: 200 }}
            gl={{ antialias: true, alpha: true, powerPreference: "low-power" }}
            style={{ background: "transparent" }}
          >
            <ambientLight intensity={1.05} />
            <directionalLight position={[5, 9, 6]} intensity={1.6} />
            <directionalLight position={[-6, 4, -4]} intensity={0.45} />
            <Escena
              m={m}
              colores={colores}
              hover={hover}
              setHover={(i) => setHoverI(i)}
              animar={visible}
              reducido={reducido}
              arrastre={arrastre}
            />
          </Canvas>
        )}
        {hover != null && fila != null && col != null && (
          <Tooltip
            visible
            ancho={ancho}
            x={pos.x}
            y={Math.max(0, pos.y - 70)}
            titulo={m.columnas[col]}
            filas={[{ color: acento, tipo: "rect", valor: usd(m.valores[fila][col]), label: m.filas[fila] }]}
          />
        )}
      </div>
      {tabla}
    </div>
  );
}

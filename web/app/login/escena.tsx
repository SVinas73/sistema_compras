"use client";
// Escena WebGL del login: un depósito visto en isométrica. Cada caja es un repuesto;
// la altura ondula como una superficie de demanda y las azules son las que hay que reponer.
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";

const COLS = 34;
const FILAS = 22;
const PASO = 1.08;

function rand(i: number) {
  const x = Math.sin(i * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}

function Cajas({ oscuro, quieto }: { oscuro: boolean; quieto: boolean }) {
  const ref = useRef<THREE.InstancedMesh>(null);
  const n = COLS * FILAS;
  const tmp = useMemo(() => new THREE.Object3D(), []);
  const color = useMemo(() => new THREE.Color(), []);
  const marcadas = useMemo(() => Array.from({ length: n }, (_, i) => rand(i) < 0.075), [n]);
  const fases = useMemo(() => Array.from({ length: n }, (_, i) => rand(i + 999) * Math.PI * 2), [n]);
  const { invalidate } = useThree();

  const base = oscuro ? new THREE.Color("#2a2a2e") : new THREE.Color("#d9d9de");
  const alto = oscuro ? new THREE.Color("#4a4a52") : new THREE.Color("#f4f4f6");
  const acento = new THREE.Color(oscuro ? "#338ced" : "#257de0");

  const altura = (c: number, f: number, t: number) => {
    const x = c - COLS / 2;
    const z = f - FILAS / 2;
    const ola = Math.sin(x * 0.32 + t * 0.55) * Math.cos(z * 0.36 - t * 0.38);
    const b1 = Math.exp(-((x - 6 * Math.sin(t * 0.17)) ** 2 + (z - 3 * Math.cos(t * 0.13)) ** 2) / 26);
    const b2 = Math.exp(-((x + 8 * Math.cos(t * 0.11)) ** 2 + (z + 4 * Math.sin(t * 0.15)) ** 2) / 34);
    return 0.16 + 0.75 * (0.5 + 0.5 * ola) + 2.8 * b1 + 2.1 * b2;
  };

  const actualizar = (t: number) => {
    const m = ref.current;
    if (!m) return;
    let i = 0;
    for (let f = 0; f < FILAS; f++) {
      for (let c = 0; c < COLS; c++) {
        const h = altura(c, f, t) + (marcadas[i] ? 0.25 : 0);
        tmp.position.set((c - COLS / 2) * PASO, h / 2, (f - FILAS / 2) * PASO);
        tmp.scale.set(0.86, h, 0.86);
        tmp.updateMatrix();
        m.setMatrixAt(i, tmp.matrix);
        if (marcadas[i]) {
          const p = 0.75 + 0.25 * Math.sin(t * 1.6 + fases[i]);
          color.copy(acento).multiplyScalar(quieto ? 1 : p + 0.1);
        } else {
          color.copy(base).lerp(alto, Math.min(1, h / 2.4));
        }
        m.setColorAt(i, color);
        i++;
      }
    }
    m.instanceMatrix.needsUpdate = true;
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
  };

  useEffect(() => {
    actualizar(4.2);
    invalidate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [oscuro]);

  useFrame(({ clock }) => {
    if (quieto) return;
    actualizar(4.2 + clock.getElapsedTime());
  });

  return (
    <instancedMesh ref={ref} args={[undefined, undefined, n]} frustumCulled={false}>
      <boxGeometry args={[1, 1, 1]} />
      <meshStandardMaterial roughness={0.62} metalness={0.05} />
    </instancedMesh>
  );
}

function Camara() {
  const { camera, size } = useThree();
  useEffect(() => {
    const cam = camera as THREE.OrthographicCamera;
    cam.position.set(22, 20, 22);
    cam.lookAt(0, 0, 0);
    cam.zoom = Math.max(18, Math.min(size.width / 25, size.height / 15));
    cam.updateProjectionMatrix();
  }, [camera, size]);
  return null;
}

export default function Escena({ oscuro, quieto }: { oscuro: boolean; quieto: boolean }) {
  return (
    <Canvas
      orthographic
      dpr={[1, 2]}
      frameloop={quieto ? "demand" : "always"}
      gl={{ antialias: true, alpha: true, powerPreference: "low-power" }}
      camera={{ near: -100, far: 200 }}
    >
      <Camara />
      <hemisphereLight args={[oscuro ? "#d8e6ff" : "#ffffff", oscuro ? "#0b0b0c" : "#c9c9d1", oscuro ? 0.9 : 1.25]} />
      <directionalLight position={[10, 18, 6]} intensity={oscuro ? 1.6 : 1.4} />
      <directionalLight position={[-12, 6, -8]} intensity={0.35} />
      <Cajas oscuro={oscuro} quieto={quieto} />
    </Canvas>
  );
}

"use client";
// Fondo vivo de la presentación: un shader WebGL chico (sin librerías) con una
// luz naranja que respira, una luz fría del lado opuesto y chispas que suben,
// como las del video de portada. Sigue al tema, se pausa cuando la pestaña no
// se ve o el panel queda fuera de pantalla, y con «movimiento reducido» dibuja
// un solo cuadro. Si el navegador no tiene WebGL queda un degradé en CSS.
import { useEffect, useRef, useState } from "react";
import { useTema } from "@/lib/tema";

const VERT = `attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}`;

const FRAG = `precision mediump float;
uniform vec2 uRes;uniform float uT;uniform vec3 uBg;uniform vec3 uGlow;uniform vec3 uCool;uniform float uDark;uniform vec2 uMouse;
float hash(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float noise(vec2 p){vec2 i=floor(p),f=fract(p);vec2 u=f*f*(3.-2.*f);
return mix(mix(hash(i),hash(i+vec2(1.,0.)),u.x),mix(hash(i+vec2(0.,1.)),hash(i+vec2(1.,1.)),u.x),u.y);}
float fbm(vec2 p){float v=0.,a=.5;for(int i=0;i<4;i++){v+=a*noise(p);p*=2.03;a*=.5;}return v;}
void main(){
vec2 uv=gl_FragCoord.xy/uRes;
vec2 p=(gl_FragCoord.xy-.5*uRes)/uRes.y;
float t=uT*.045;
vec2 q=vec2(fbm(p*1.3+t),fbm(p*1.3-t+3.1));
float n=fbm(p*1.05+q*1.7+vec2(t*.7,-t*.5));
vec2 c1=vec2(.62,.46)+.07*vec2(sin(uT*.13),cos(uT*.11))+uMouse*.05;
vec2 c2=vec2(-.7,-.55)+.06*vec2(cos(uT*.09),sin(uT*.12))-uMouse*.03;
float g1=smoothstep(1.15,0.,length((p-c1)*vec2(.85,1.)));
float g2=smoothstep(1.2,0.,length(p-c2));
vec3 col=uBg;
col=mix(col,uCool,clamp(g2*(.35+.75*n)*mix(.7,.55,uDark),0.,1.));
col=mix(col,uGlow,clamp(g1*g1*(.45+.9*n)*mix(.42,.36,uDark),0.,1.));
vec2 sp=p*8.;sp.y-=uT*.32;sp.x+=sin(sp.y*.35+uT*.2)*.35;
vec2 cell=floor(sp);vec2 f=fract(sp)-.5;
float h=hash(cell);
vec2 off=vec2(hash(cell+7.1)-.5,hash(cell+3.7)-.5)*.6;
float d=length(f-off);
float tw=.5+.5*sin(uT*(1.3+h*2.4)+h*40.);
float spark=step(.86,h)*(smoothstep(.07,0.,d)+.35*smoothstep(.22,0.,d))*tw;
spark*=smoothstep(.0,.9,uv.x*.55+uv.y*.65);
col=mix(col,uGlow,clamp(spark*mix(.3,.85,uDark),0.,1.));
col+=(hash(gl_FragCoord.xy+fract(uT))-.5)*(2./255.);
gl_FragColor=vec4(col,1.);}`;

type Paleta = { bg: number[]; glow: number[]; cool: number[]; dark: number };
const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
const PALETAS: Record<"claro" | "oscuro", Paleta> = {
  claro: { bg: rgb("#f6f4ef"), glow: rgb("#f7a53a"), cool: rgb("#d4dae2"), dark: 0 },
  oscuro: { bg: rgb("#0c0d0f"), glow: rgb("#f59b13"), cool: rgb("#353b42"), dark: 1 },
};

function compilar(gl: WebGLRenderingContext, tipo: number, src: string) {
  const s = gl.createShader(tipo);
  if (!s) return null;
  gl.shaderSource(s, src);
  gl.compileShader(s);
  return gl.getShaderParameter(s, gl.COMPILE_STATUS) ? s : null;
}

export function FondoVivo({ quieto }: { quieto: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const tema = useTema();
  const temaRef = useRef(tema);
  const dibujar = useRef<(() => void) | null>(null);
  const [sinGL, setSinGL] = useState(false);

  useEffect(() => {
    temaRef.current = tema;
    dibujar.current?.();
  }, [tema]);

  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    const gl = cv.getContext("webgl", { antialias: false, alpha: false, powerPreference: "low-power", preserveDrawingBuffer: false });
    const vs = gl && compilar(gl, gl.VERTEX_SHADER, VERT);
    const fs = gl && compilar(gl, gl.FRAGMENT_SHADER, FRAG);
    const prog = gl && vs && fs ? gl.createProgram() : null;
    if (!gl || !prog || !vs || !fs) {
      setSinGL(true);
      return;
    }
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      setSinGL(true);
      return;
    }
    gl.useProgram(prog);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, "p");
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    const u = (n: string) => gl.getUniformLocation(prog, n);
    const uRes = u("uRes"), uT = u("uT"), uBg = u("uBg"), uGlow = u("uGlow"), uCool = u("uCool"), uDark = u("uDark"), uMouse = u("uMouse");

    // el fondo es suave: no hace falta resolución completa (ahorra placa de video)
    const escala = Math.min(window.devicePixelRatio || 1, 1.5) * 0.7;
    const medir = () => {
      const w = Math.max(1, Math.round(cv.clientWidth * escala));
      const h = Math.max(1, Math.round(cv.clientHeight * escala));
      if (cv.width !== w || cv.height !== h) {
        cv.width = w;
        cv.height = h;
        gl.viewport(0, 0, w, h);
      }
    };

    const mouse = { x: 0, y: 0, tx: 0, ty: 0 };
    const mover = (e: PointerEvent) => {
      const r = cv.getBoundingClientRect();
      mouse.tx = ((e.clientX - r.left) / r.width - 0.5) * 2;
      mouse.ty = -((e.clientY - r.top) / r.height - 0.5) * 2;
    };

    const t0 = performance.now() - 8000; // arranca con las chispas ya repartidas
    const pintar = (ahora = performance.now()) => {
      medir();
      const pal = PALETAS[temaRef.current];
      mouse.x += (mouse.tx - mouse.x) * 0.04;
      mouse.y += (mouse.ty - mouse.y) * 0.04;
      gl.uniform2f(uRes, cv.width, cv.height);
      gl.uniform1f(uT, quieto ? 12 : (ahora - t0) / 1000);
      gl.uniform3fv(uBg, pal.bg);
      gl.uniform3fv(uGlow, pal.glow);
      gl.uniform3fv(uCool, pal.cool);
      gl.uniform1f(uDark, pal.dark);
      gl.uniform2f(uMouse, mouse.x, mouse.y);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };
    dibujar.current = () => pintar();

    let raf = 0;
    let visible = true;
    const bucle = (t: number) => {
      raf = 0;
      if (!visible || document.hidden) return;
      pintar(t);
      raf = requestAnimationFrame(bucle);
    };
    const arrancar = () => {
      if (!quieto && !raf && visible && !document.hidden) raf = requestAnimationFrame(bucle);
    };
    const io = new IntersectionObserver(([e]) => {
      visible = e.isIntersecting;
      arrancar();
    });
    io.observe(cv);
    const ro = new ResizeObserver(() => pintar());
    ro.observe(cv);
    document.addEventListener("visibilitychange", arrancar);
    window.addEventListener("pointermove", mover, { passive: true });
    pintar();
    arrancar();

    return () => {
      cancelAnimationFrame(raf);
      io.disconnect();
      ro.disconnect();
      document.removeEventListener("visibilitychange", arrancar);
      window.removeEventListener("pointermove", mover);
      dibujar.current = null;
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    };
  }, [quieto]);

  return (
    <>
      {sinGL && (
        <>
          <div className="pointer-events-none absolute -right-40 -top-40 size-[620px] rounded-full opacity-[0.2] blur-3xl" style={{ background: "radial-gradient(circle, #f59b13, transparent 65%)" }} />
          <div className="pointer-events-none absolute -bottom-56 -left-40 size-[560px] rounded-full opacity-40 blur-3xl" style={{ background: "radial-gradient(circle, var(--p-frio), transparent 65%)" }} />
        </>
      )}
      <canvas ref={ref} aria-hidden className={sinGL ? "hidden" : "pointer-events-none absolute inset-0 size-full"} />
    </>
  );
}

const LOC = "es-UY";

const nf0 = new Intl.NumberFormat(LOC, { maximumFractionDigits: 0 });
const nf1 = new Intl.NumberFormat(LOC, { maximumFractionDigits: 1 });
const usd0 = new Intl.NumberFormat(LOC, { style: "currency", currency: "USD", maximumFractionDigits: 0 });
const usd2 = new Intl.NumberFormat(LOC, { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });
const compacto = new Intl.NumberFormat(LOC, { notation: "compact", maximumFractionDigits: 1 });

const nfs = new Map<number, Intl.NumberFormat>([
  [0, nf0],
  [1, nf1],
]);
const nfDec = (dec: number) => {
  let f = nfs.get(dec);
  if (!f) nfs.set(dec, (f = new Intl.NumberFormat(LOC, { maximumFractionDigits: dec })));
  return f;
};

/** Número con separadores locales (es-UY: 1.234,5) y hasta `dec` decimales. */
export const num = (v: number | null | undefined, dec = 0) => (v == null || Number.isNaN(v) ? "—" : nfDec(dec).format(v));

/** Dólares sin centavos; con centavos si se pide o si el monto es chico (< 10). */
export const usd = (v: number | null | undefined, centavos = false) =>
  v == null || Number.isNaN(v)
    ? "—"
    : (centavos || (Math.abs(v) < 10 && v !== 0) ? usd2 : usd0).format(v).replace("US$", "US$ ").replace(/\s+/, " ");

export const compact = (v: number) => (Math.abs(v) < 10000 ? nf0.format(v) : compacto.format(v));

export const pct = (v: number | null | undefined, dec = 0) =>
  v == null || Number.isNaN(v) ? "—" : `${(v * 100).toFixed(dec).replace(".", ",")}%`;

const MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const MESES_LARGOS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

/** "2026-05" → "may 26" */
export const mesCorto = (ym: string, conAnio = true) => {
  const [a, m] = ym.split("-").map(Number);
  return conAnio ? `${MESES[m - 1]} ${String(a).slice(2)}` : MESES[m - 1];
};
/** "2026-05" → "mayo 2026" */
export const mesLargo = (ym: string) => {
  const [a, m] = ym.split("-").map(Number);
  return `${MESES_LARGOS[m - 1]} ${a}`;
};

/** "2026-11-29" → "29/11/2026" */
export const fechaCorta = (ymd: string | null | undefined) =>
  !ymd ? "" : ymd.length >= 10 ? `${ymd.slice(8, 10)}/${ymd.slice(5, 7)}/${ymd.slice(0, 4)}` : ymd;

export const bytes = (b: number) =>
  b < 1024 ? `${b} B` : b < 1024 ** 2 ? `${(b / 1024).toFixed(0)} KB` : `${(b / 1024 ** 2).toFixed(1)} MB`;

const rtf = new Intl.RelativeTimeFormat(LOC, { numeric: "auto" });
export function haceCuanto(iso: string | null | undefined): string {
  if (!iso) return "—";
  const t = new Date(iso.endsWith("Z") || iso.includes("+") ? iso : iso + "Z").getTime();
  const s = (t - Date.now()) / 1000;
  const abs = Math.abs(s);
  if (abs < 45) return "recién";
  if (abs < 3600) return rtf.format(Math.round(s / 60), "minute");
  if (abs < 86400) return rtf.format(Math.round(s / 3600), "hour");
  if (abs < 86400 * 30) return rtf.format(Math.round(s / 86400), "day");
  return rtf.format(Math.round(s / (86400 * 30)), "month");
}

export const fechaHora = (iso: string | null | undefined) => {
  if (!iso) return "—";
  const d = new Date(iso.endsWith("Z") || iso.includes("+") ? iso : iso + "Z");
  return d.toLocaleString(LOC, { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
};

export const duracion = (a: string | null, b: string | null) => {
  if (!a || !b) return "—";
  const s = Math.max(0, (new Date(b).getTime() - new Date(a).getTime()) / 1000);
  return s < 60 ? `${Math.round(s)} s` : `${Math.floor(s / 60)} min ${Math.round(s % 60)} s`;
};

/** "1 repuesto" / "3 repuestos" (plural regular en -s salvo que se indique). */
export const cuenta = (n: number, singular: string, plural = `${singular}s`) => `${num(n)} ${Math.round(n) === 1 ? singular : plural}`;

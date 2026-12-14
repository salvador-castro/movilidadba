/**
 * Frecuencias por franja horaria. La espera esperada en la parada es la mitad
 * del intervalo de la franja actual (hora de Buenos Aires).
 *
 * Datasets:
 *  - colectivos: frecuencia por recorrido en colectivos/recorridos.json
 *    (scripts/build-colectivos.py, GTFS de la API Transporte)
 *  - trenes: frecuencia por ramal en trenes/recorridos.json (scripts/build-trenes.py):
 *    horarios oficiales de data/frecuencias-trenes.json y, donde no hay, GTFS 2020 de BA Data
 *  - subte: promedio mensual por línea en subte/frecuencia_subte.csv (último mes con datos)
 */
import fs from "fs";
import path from "path";
import feriadosData from "../../data/feriados.json";

/** Mismas franjas que scripts/franjas.py */
export type Franja = "pico" | "valle" | "noche" | "finde";
export type Frecuencia = Partial<Record<Franja, number>>;

const FRANJAS: Franja[] = ["pico", "valle", "noche", "finde"];

export const esFranja = (v: unknown): v is Franja => FRANJAS.includes(v as Franja);

const reloj = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Argentina/Buenos_Aires",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  weekday: "short",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

/**
 * Feriados nacionales y días no laborables ("puente") de data/feriados.json
 * (scripts/build-feriados.py): el transporte corre con horario de domingo.
 */
const FERIADOS = new Set(feriadosData.feriados.map((f) => f.fecha));

export const esFeriado = (fecha: string): boolean => FERIADOS.has(fecha);

/** Franja de un instante en Buenos Aires. Los feriados cuentan como domingo. */
export function franjaDe(now: Date = new Date()): Franja {
  const parts = Object.fromEntries(reloj.formatToParts(now).map((p) => [p.type, p.value]));
  const min = Number(parts.hour) * 60 + Number(parts.minute);
  if (min >= 22 * 60 || min < 6 * 60) return "noche";
  const fecha = `${parts.year}-${parts.month}-${parts.day}`;
  if (parts.weekday === "Sat" || parts.weekday === "Sun" || esFeriado(fecha)) return "finde";
  if ((min >= 7 * 60 && min < 10 * 60) || (min >= 17 * 60 && min < 20 * 60)) return "pico";
  return "valle";
}

/** ?franja=pico fuerza una franja (para probar); si no, la actual. */
export function franjaPedida(sp: URLSearchParams): Franja {
  const f = sp.get("franja");
  return esFranja(f) ? f : franjaDe();
}

/**
 * Intervalo en minutos para la franja. Si el recorrido no tiene servicio en esa
 * franja (p. ej. de noche), usa el intervalo más largo que tenga: mejor
 * sobreestimar la espera que inventar un servicio frecuente.
 */
export function intervaloEn(f: Frecuencia | undefined, franja: Franja): number | null {
  if (!f) return null;
  const v = f[franja];
  if (v) return v;
  const otros = FRANJAS.map((k) => f[k]).filter((x): x is number => !!x);
  return otros.length ? Math.max(...otros) : null;
}

/** Espera esperada: la mitad del intervalo, o el valor fijo si no hay datos. */
export function esperaDe(intervalo: number | null, fija: number): number {
  return intervalo ? Math.max(1, Math.round(intervalo / 2)) : fija;
}

/** Minutos enteros para mostrar "cada X min". */
export const cadaMin = (intervalo: number | null): number | null =>
  intervalo ? Math.max(1, Math.round(intervalo)) : null;

/** " · cada 8 min"; aprox marca datos viejos o promedios ("cada ~8 min"). */
export const textoCada = (intervalo: number | null, aprox = false): string => {
  const c = cadaMin(intervalo);
  return c ? ` · cada ${aprox ? "~" : ""}${c} min` : "";
};

let subteCache: { mes: string; porLinea: Record<string, number> } | null = null;

/**
 * Intervalo medio por línea de subte ("A".."H", "P" = Premetro) del último mes
 * con datos de frecuencia_subte.csv. Es un promedio mensual: vale para todas las franjas.
 */
export function frecuenciaSubte(): { mes: string; porLinea: Record<string, number> } {
  if (subteCache) return subteCache;
  const file = path.join(process.cwd(), "public", "datasets", "subte", "frecuencia_subte.csv");
  const lines = fs.readFileSync(file, "utf8").replace(/^﻿/, "").trim().split(/\r?\n/);
  const header = lines[0].split(";");
  const linea = header.map((h) => {
    const m = h.match(/servicio_frecuencia_(\w+)$/);
    if (!m) return null;
    return m[1] === "premetro" ? "P" : m[1].toUpperCase();
  });
  const mmss = (v: string) => {
    const m = v.trim().match(/^(\d+):(\d{2})$/);
    return m ? Number(m[1]) + Number(m[2]) / 60 : null;
  };
  let res = { mes: "", porLinea: {} as Record<string, number> };
  for (const row of lines.slice(1)) {
    const cols = row.split(";");
    const porLinea: Record<string, number> = {};
    cols.forEach((v, i) => {
      const l = linea[i];
      const min = l ? mmss(v) : null;
      if (l && min) porLinea[l] = min;
    });
    // Rows are chronological; later months may be empty
    if (Object.keys(porLinea).length) res = { mes: cols[0], porLinea };
  }
  subteCache = res;
  return res;
}

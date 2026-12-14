/**
 * Helpers server-side compartidos por las rutas de transporte público
 * (subte, tren, colectivo): distancias, caminatas y recorte de trazas.
 */
import fs from "fs";
import { rutaUsig } from "./usigRuteo";

export type LngLat = [number, number];

export function haversineKm(a: LngLat, b: LngLat): number {
  const R = 6371;
  const dLat = ((b[1] - a[1]) * Math.PI) / 180;
  const dLng = ((b[0] - a[0]) * Math.PI) / 180;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((a[1] * Math.PI) / 180) * Math.cos((b[1] * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

export function pathKm(coords: LngLat[]): number {
  let km = 0;
  for (let i = 1; i < coords.length; i++) km += haversineKm(coords[i - 1], coords[i]);
  return km;
}

/** Straight-line distance × 1.25 street detour, at ~5 km/h */
export function walkMinEstimate(km: number): number {
  return Math.max(1, Math.round(km * 1.25 * 12));
}

/** Longest walk (straight line) we accept to reach or leave a station or stop */
export const MAX_ACCESO_KM = 1.5;

/** Estimated minutes to walk the whole trip: a transit option slower than this is pointless */
export const caminarTodoMin = (origin: LngLat, dest: LngLat): number => walkMinEstimate(haversineKm(origin, dest));

const jsonCache = new Map<string, unknown>();
export function loadJson<T>(file: string): T {
  let data = jsonCache.get(file);
  if (!data) {
    data = JSON.parse(fs.readFileSync(file, "utf8"));
    jsonCache.set(file, data);
  }
  return data as T;
}

export interface Projection {
  /** Fractional position along the polyline: segment index + t */
  pos: number;
  pt: LngLat;
  km: number;
}

/** Closest point to `p` on the polyline, optionally only within segments [from, to). */
export function project(coords: LngLat[], p: LngLat, from = 0, to = coords.length - 1): Projection {
  // Local equirectangular frame: accurate enough for a few km
  const kx = Math.cos((p[1] * Math.PI) / 180);
  let best: Projection = { pos: 0, pt: coords[0], km: Infinity };
  for (let i = Math.max(0, from); i < Math.min(to, coords.length - 1); i++) {
    const a = coords[i];
    const b = coords[i + 1];
    const dx = (b[0] - a[0]) * kx;
    const dy = b[1] - a[1];
    const len2 = dx * dx + dy * dy;
    const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, (((p[0] - a[0]) * kx) * dx + (p[1] - a[1]) * dy) / len2));
    const pt: LngLat = [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])];
    const km = haversineKm(p, pt);
    if (km < best.km) best = { pos: i + t, pt, km };
  }
  return best;
}

/** Stretch of the polyline between two projections, in travel order (a → b). */
export function sliceBetween(coords: LngLat[], a: Projection, b: Projection): LngLat[] {
  const forward = a.pos <= b.pos;
  const [lo, hi] = forward ? [a, b] : [b, a];
  const inner = coords.slice(Math.floor(lo.pos) + 1, Math.floor(hi.pos) + 1);
  // Drop a vertex that coincides with the projected end (t === 0)
  if (inner.length && hi.pos === Math.floor(hi.pos)) inner.pop();
  const out: LngLat[] = [lo.pt, ...inner, hi.pt];
  return forward ? out : out.reverse();
}

const FOOT_ROUTER = "https://routing.openstreetmap.de/routed-foot/route/v1/driving";

/** Walking path along streets; null if the router is unavailable. */
export async function footRoute(
  from: LngLat,
  to: LngLat,
): Promise<{ coords: LngLat[]; min: number } | null> {
  // USIG primero: mismos tiempos (5 km/h) y trazado que la caminata directa
  const usig = await rutaUsig("pie", from, to, 5000);
  if (usig) {
    return {
      coords: usig.geometry.coordinates,
      min: Math.max(1, Math.round(usig.duration / 60)),
    };
  }
  try {
    const res = await fetch(
      `${FOOT_ROUTER}/${from[0]},${from[1]};${to[0]},${to[1]}?overview=full&geometries=geojson`,
      { signal: AbortSignal.timeout(6000) },
    );
    const data = (await res.json()) as {
      code?: string;
      routes?: { geometry: { coordinates: LngLat[] }; duration: number }[];
    };
    const r = data.routes?.[0];
    if (data.code !== "Ok" || !r) return null;
    // Snap ends to the exact points so walk and ride segments touch
    return {
      coords: [from, ...r.geometry.coordinates, to],
      min: Math.max(1, Math.round(r.duration / 60)),
    };
  } catch {
    return null;
  }
}

export type TipoPaso = "caminar" | "subir" | "bajar" | "combinar";
export type Medio = "subte" | "premetro" | "tren" | "colectivo";

export interface Paso {
  /** Emoji heredado; la UI usa tipo y medio para elegir un ícono SVG */
  icono: string;
  texto: string;
  duracion: number;
  tipo?: TipoPaso;
  medio?: Medio;
  /** Estación o parada donde se sube, baja o combina */
  parada?: string;
  /** Line label shown as a colored badge (subte letter or bus number) */
  linea?: string;
  color?: string;
}

export type StopRole = "board" | "transfer" | "alight";

export type RutaFeature =
  | {
      type: "Feature";
      geometry: { type: "LineString"; coordinates: LngLat[] };
      properties: Record<string, unknown>;
    }
  | {
      type: "Feature";
      geometry: { type: "Point"; coordinates: LngLat };
      properties: { stop: StopRole; name: string; lineColor: string };
    };

export function lineFeature(coords: LngLat[], props: Record<string, unknown>): RutaFeature {
  return { type: "Feature", geometry: { type: "LineString", coordinates: coords }, properties: props };
}

export function walkFeature(coords: LngLat[]): RutaFeature {
  return lineFeature(coords, { isWalk: true });
}

export function stopFeature(at: LngLat, stop: StopRole, name: string, lineColor: string): RutaFeature {
  return { type: "Feature", geometry: { type: "Point", coordinates: at }, properties: { stop, name, lineColor } };
}

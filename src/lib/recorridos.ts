/**
 * Ruteo sobre recorridos con paradas ordenadas (colectivos y trenes): cada
 * recorrido es un ramal en un sentido, con su traza y sus paradas en orden.
 */
import {
  caminarTodoMin,
  footRoute,
  MAX_ACCESO_KM,
  haversineKm,
  lineFeature,
  pathKm,
  project,
  sliceBetween,
  stopFeature,
  walkFeature,
  walkMinEstimate,
  type LngLat,
  type Paso,
} from "@/lib/ruteo";
import { cadaMin, esperaDe, intervaloEn, textoCada, type Franja, type Frecuencia } from "@/lib/frecuencias";

/** Built by scripts/build-colectivos.py and scripts/build-trenes.py */
export interface Recorrido {
  id: string;
  linea: string;
  ramal: string;
  destino: string;
  /** Line color (trains); buses use one color for all */
  color?: string;
  coords: LngLat[];
  /** [lng, lat, name, nearest shape vertex index], in travel order */
  paradas: [number, number, string, number][];
  /** Headway in minutes per time band; missing when the GTFS has no data */
  frecuencia?: Frecuencia;
  /** Headways from the operator's current timetable; otherwise from an old GTFS (approximate) */
  frecuenciaOficial?: boolean;
}

export interface RecorridoCfg {
  /** Max walking distance to/from a stop */
  radiusKm: number;
  rideMinPerKm: number;
  /** Fixed wait for routes without headway data */
  waitMin: number;
  /** Time band used to pick the headway */
  franja: Franja;
}

export interface Plan {
  r: Recorrido;
  board: number;
  alight: number;
  walkA: number;
  walkB: number;
  rideMin: number;
  /** Headway in the current band (null = no data, fixed wait) */
  intervalo: number | null;
  waitMin: number;
  total: number;
}

const stopAt = (r: Recorrido, i: number): LngLat => [r.paradas[i][0], r.paradas[i][1]];

// Project a stop onto the route shape near its precomputed vertex
function projectStop(r: Recorrido, i: number) {
  const v = r.paradas[i][3];
  return project(r.coords, stopAt(r, i), v - 3, v + 3);
}

/** Headway shown as approximate ("cada ~X min") unless it comes from a current official timetable */
export const cadaAprox = (p: Plan): boolean => !p.r.frecuenciaOficial;

/**
 * Fastest boarding/alighting pair on a route-direction, if both ends are walkable
 * (at most MAX_ACCESO_KM) and riding beats walking the whole way.
 */
export function bestOn(r: Recorrido, origin: LngLat, dest: LngLat, cfg: RecorridoCfg): Plan | null {
  const radio = Math.min(cfg.radiusKm, MAX_ACCESO_KM);
  const near = (p: LngLat) =>
    r.paradas
      .map((s, i) => ({ i, km: haversineKm(p, [s[0], s[1]]) }))
      .filter((x) => x.km <= radio);
  const boards = near(origin);
  if (!boards.length) return null;
  const alights = near(dest);
  const intervalo = intervaloEn(r.frecuencia, cfg.franja);
  const waitMin = esperaDe(intervalo, cfg.waitMin);
  let best: Plan | null = null;
  for (const b of boards) {
    for (const a of alights) {
      // Must ride forward along the route
      if (a.i <= b.i || r.paradas[a.i][3] < r.paradas[b.i][3]) continue;
      const rideKm = pathKm(r.coords.slice(r.paradas[b.i][3], r.paradas[a.i][3] + 1));
      const walkA = walkMinEstimate(b.km);
      const walkB = walkMinEstimate(a.km);
      const rideMin = Math.max(2, Math.round(rideKm * cfg.rideMinPerKm));
      const total = walkA + waitMin + rideMin + walkB;
      if (!best || total < best.total) {
        best = { r, board: b.i, alight: a.i, walkA, walkB, rideMin, intervalo, waitMin, total };
      }
    }
  }
  return best && best.total <= caminarTodoMin(origin, dest) ? best : null;
}

/** Best plan per line across all its ramales and directions, fastest first. */
export function bestPerLine(
  recorridos: Recorrido[],
  origin: LngLat,
  dest: LngLat,
  cfg: RecorridoCfg,
): Plan[] {
  const porLinea = new Map<string, Plan>();
  for (const r of recorridos) {
    const p = bestOn(r, origin, dest, cfg);
    if (!p) continue;
    const prev = porLinea.get(r.linea);
    if (!prev || p.total < prev.total) porLinea.set(r.linea, p);
  }
  return [...porLinea.values()].sort((a, b) => a.total - b.total);
}

/** Steps + map geometry for a plan, with real street walks at both ends. */
export async function detalle(
  p: Plan,
  origin: LngLat,
  dest: LngLat,
  text: {
    icono: string;
    medio: "tren" | "colectivo";
    color: string;
    /** "la parada de" / "la estación" */
    lugar: string;
    subida: string;
    bajada: string;
    tomar: string;
    linea?: string;
  },
) {
  const ride = sliceBetween(p.r.coords, projectStop(p.r, p.board), projectStop(p.r, p.alight));
  const boardAt = ride[0];
  const alightAt = ride[ride.length - 1];
  const [walkIn, walkOut] = await Promise.all([footRoute(origin, boardAt), footRoute(alightAt, dest)]);
  const walkA = walkIn?.min ?? p.walkA;
  const walkB = walkOut?.min ?? p.walkB;

  const steps: Paso[] = [
    { icono: "🚶", tipo: "caminar", texto: `Caminá ${walkA} min hasta ${text.lugar} ${text.subida}`, duracion: walkA },
    {
      icono: text.icono,
      tipo: "subir",
      medio: text.medio,
      parada: text.subida,
      texto: text.tomar + textoCada(p.intervalo, cadaAprox(p)),
      duracion: p.rideMin + p.waitMin,
      linea: text.linea,
      color: text.color,
    },
    {
      icono: "⬇️",
      tipo: "bajar",
      medio: text.medio,
      parada: text.bajada,
      linea: text.linea,
      texto: `Bajá en ${text.bajada}`,
      duracion: 0,
      color: text.color,
    },
    { icono: "🚶", tipo: "caminar", texto: `Caminá ${walkB} min hasta el destino`, duracion: walkB },
  ];

  return {
    steps,
    totalMin: p.total - p.walkA - p.walkB + walkA + walkB,
    cadaMin: cadaMin(p.intervalo),
    cadaAprox: cadaAprox(p),
    transitGeo: {
      type: "FeatureCollection",
      features: [
        walkFeature(walkIn?.coords ?? [origin, boardAt]),
        lineFeature(ride, { lineColor: text.color }),
        walkFeature(walkOut?.coords ?? [alightAt, dest]),
        stopFeature(boardAt, "board", text.subida, text.color),
        stopFeature(alightAt, "alight", text.bajada, text.color),
      ],
    },
  };
}

/** Parses and validates ?olng=&olat=&dlng=&dlat= */
export function parseEnds(sp: URLSearchParams): { origin: LngLat; dest: LngLat } | null {
  const v = ["olng", "olat", "dlng", "dlat"].map((k) => parseFloat(sp.get(k) ?? ""));
  if (!v.every(isFinite)) return null;
  return { origin: [v[0], v[1]], dest: [v[2], v[3]] };
}

/**
 * Ruteo de USIG (OSRM v4 del GCBA): el mismo motor que usa "Cómo llego".
 * Perfiles: pie (5 km/h, por la grilla de calles), bici y auto (velocidades
 * urbanas realistas, ~16–20 km/h). Devuelve el formato de /api/ruta.
 */
import { parseUsig } from "./usig";

const USIG_RUTEO = "https://ruteo.usig.buenosaires.gob.ar";

export type PerfilUsig = "pie" | "bici" | "auto";
type LngLat = [number, number];

export interface PasoRuta {
  name: string;
  maneuver: string;
  modifier?: string;
  bearing?: number;
  distance: number;
  duration: number;
}

export interface RutaCalle {
  geometry: { type: "LineString"; coordinates: LngLat[] };
  distance: number;
  duration: number;
  steps: PasoRuta[];
}

// Instrucción v4: [código, calle, metros, índice, segundos, largo, rumbo, azimut, ...]
type V4Instruction = [string | number, string, number, number, number, string, string, number, ...unknown[]];

interface V4Response {
  status: number;
  route_geometry?: string;
  route_summary?: { total_distance: number; total_time: number };
  route_instructions?: V4Instruction[];
}

/** Polyline de OSRM v4 (precisión 1e-6) → [lng, lat]. */
export function decodePolyline(encoded: string): LngLat[] {
  const coords: LngLat[] = [];
  let index = 0;
  let lat = 0;
  let lng = 0;
  while (index < encoded.length) {
    let b;
    let shift = 0;
    let result = 0;
    do {
      b = encoded.charCodeAt(index++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20);
    lat += result & 1 ? ~(result >> 1) : result >> 1;
    shift = 0;
    result = 0;
    do {
      b = encoded.charCodeAt(index++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20);
    lng += result & 1 ? ~(result >> 1) : result >> 1;
    coords.push([lng / 1e6, lat / 1e6]);
  }
  return coords;
}

// Códigos de giro v4 → maniobra/modificador estilo v5 (lo que entiende el planificador)
const TURN_MAP: Record<number, { maneuver: string; modifier?: string }> = {
  0: { maneuver: "continue", modifier: "straight" },
  1: { maneuver: "continue", modifier: "straight" },
  2: { maneuver: "turn", modifier: "slight right" },
  3: { maneuver: "turn", modifier: "right" },
  4: { maneuver: "turn", modifier: "sharp right" },
  5: { maneuver: "turn", modifier: "uturn" },
  6: { maneuver: "turn", modifier: "sharp left" },
  7: { maneuver: "turn", modifier: "left" },
  8: { maneuver: "turn", modifier: "slight left" },
  9: { maneuver: "via" },
  10: { maneuver: "depart" },
  11: { maneuver: "roundabout" },
  12: { maneuver: "exit roundabout" },
  15: { maneuver: "arrive" },
};

/**
 * Ruta por calles con USIG; null si el servicio no responde o no hay ruta.
 * La geometría arranca y termina en los puntos pedidos (el motor engancha en
 * la calle más cercana y, si no, la línea no toca los marcadores).
 */
export async function rutaUsig(
  perfil: PerfilUsig,
  from: LngLat,
  to: LngLat,
  timeoutMs = 8000,
): Promise<RutaCalle | null> {
  // USIG espera lat,lng
  const url =
    `${USIG_RUTEO}/${perfil}/viaroute?output=json&instructions=true` +
    `&loc=${from[1]},${from[0]}&loc=${to[1]},${to[0]}`;
  try {
    const res = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) return null;
    const data = parseUsig<V4Response>(await res.text());
    if (data.status !== 0 || !data.route_geometry || !data.route_summary) return null;

    const coords = decodePolyline(data.route_geometry);
    if (coords.length < 2) return null;

    const steps = (data.route_instructions ?? []).map((inst): PasoRuta => {
      const code = Number(inst[0]);
      const tm = TURN_MAP[code] ?? { maneuver: "turn" };
      return {
        name: inst[1] ?? "",
        maneuver: tm.maneuver,
        modifier: tm.modifier,
        bearing: code === 10 ? inst[7] : undefined,
        distance: Math.round(inst[2]),
        duration: Math.round(inst[4]),
      };
    });

    return {
      geometry: { type: "LineString", coordinates: unirExtremos(from, coords, to) },
      distance: Math.round(data.route_summary.total_distance),
      duration: Math.round(data.route_summary.total_time),
      steps,
    };
  } catch {
    return null;
  }
}

/** Agrega los puntos pedidos a los extremos si la ruta no los toca (> ~3 m). */
export function unirExtremos(from: LngLat, coords: LngLat[], to: LngLat): LngLat[] {
  const lejos = (a: LngLat, b: LngLat) => Math.abs(a[0] - b[0]) > 3e-5 || Math.abs(a[1] - b[1]) > 3e-5;
  const out = [...coords];
  if (lejos(from, out[0])) out.unshift(from);
  if (lejos(to, out[out.length - 1])) out.push(to);
  return out;
}

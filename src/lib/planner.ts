/**
 * Tipos y helpers del planificador de viajes (cliente).
 */

export interface LngLat {
  lng: number;
  lat: number;
}

/** Origen o destino: lo que se ve en el campo y, si ya se resolvió, dónde queda. */
export interface Endpoint {
  text: string;
  coords: LngLat | null;
}

export const ENDPOINT_VACIO: Endpoint = { text: "", coords: null };

export const MODOS = ["pie", "bici", "transporte", "auto"] as const;
export type Modo = (typeof MODOS)[number];
export type ModoCalle = Exclude<Modo, "transporte">;

export const MODO_LABEL: Record<Modo, string> = {
  pie: "A pie",
  bici: "Bici",
  transporte: "Transporte",
  auto: "Auto",
};

/** Color de la traza en el mapa para los modos por calle. */
export const MODO_COLOR: Record<ModoCalle, string> = {
  pie: "#e91e63",
  bici: "#22c55e",
  auto: "#a78bfa",
};

export function esModo(v: string | null | undefined): v is Modo {
  return !!v && (MODOS as readonly string[]).includes(v);
}

export type RouteGeometry = { type: "LineString"; coordinates: [number, number][] };

export type TransitGeo = {
  type: "FeatureCollection";
  features: {
    type: "Feature";
    geometry:
      | { type: "LineString"; coordinates: [number, number][] }
      | { type: "Point"; coordinates: [number, number] };
    properties: Record<string, unknown>;
  }[];
};

/** Paso de OSRM (pie, bici, auto) tal como lo devuelve /api/ruta. */
export interface WalkStep {
  name: string;
  maneuver: string;
  modifier?: string;
  bearing?: number;
  /** Salida de la rotonda (OSRM) */
  exit?: number;
  distance: number;
  duration: number;
}

/** Ruta por calle (pie, bici, auto). */
export interface RutaCalle {
  geometry: RouteGeometry;
  /** metros */
  distance: number;
  /** segundos */
  duration: number;
  steps: WalkStep[];
}

/** Paso de transporte público tal como lo devuelven /api/ruta/{estaciones,tren,colectivo}. */
export interface PasoTransporte {
  icono: string;
  texto: string;
  duracion: number;
  linea?: string;
  color?: string;
  tipo?: "caminar" | "subir" | "bajar" | "combinar";
  medio?: "subte" | "premetro" | "tren" | "colectivo";
  parada?: string;
}

export type TipoTransporte = "subte" | "tren" | "colectivo";

/** Una opción de la pestaña Transporte. */
export interface OpcionTransporte {
  id: string;
  tipo: TipoTransporte;
  minutos: number;
  /** Chips de línea, en orden de viaje */
  lineas: { label: string; color: string }[];
  titulo: string;
  detalle: string;
  /** Intervalo entre pasadas en la franja actual, para "cada X min" */
  cadaMin?: number | null;
  /** Frecuencia aproximada (datos viejos): se muestra "cada ~X min" */
  cadaAprox?: boolean;
  /** Pasos y geometría; los colectivos los piden recién al elegirlos. */
  plan?: { steps: PasoTransporte[]; geo: TransitGeo | null };
  recorrido?: string;
}

/** Estado de un pedido: sin entrada = cargando. */
export type Resultado<T> = { ok: true; data: T } | { ok: false; error: string };

/** "1,8 km" / "350 m" */
export function formatDistancia(m: number): string {
  if (m < 1000) return `${Math.max(10, Math.round(m / 10) * 10)} m`;
  return `${(m / 1000).toFixed(1).replace(".", ",")} km`;
}

/** "45 min" / "1 h 10 min" */
export function formatMinutos(min: number): string {
  const m = Math.max(1, Math.round(min));
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  const r = m % 60;
  return r ? `${h} h ${r} min` : `${h} h`;
}

export function mismoPunto(a: LngLat | null, b: LngLat | null): boolean {
  if (!a || !b) return a === b;
  return a.lng === b.lng && a.lat === b.lat;
}

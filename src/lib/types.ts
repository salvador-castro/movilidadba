/** Modos de transporte que maneja la app. */
export type LayerKey =
  | "subte"
  | "ecobici"
  | "colectivos"
  | "taxis"
  | "trenes"
  | "ciclovias"
  | "premetro";

/** Estado de visibilidad de cada capa del mapa. */
export type LayerVisibility = Record<LayerKey, boolean>;

/** Domicilio favorito guardado por un usuario. */
export interface Favorito {
  id: string;
  user_id: string;
  label: string;
  address: string | null;
  lat: number;
  lng: number;
  created_at: string;
}

/** Feature seleccionada en el mapa, normalizada para el panel de detalle. */
export interface SeleccionMapa {
  kind: LayerKey | "favorito" | "punto";
  title: string;
  subtitle?: string;
  lng: number;
  lat: number;
  /** Pares etiqueta/valor a mostrar en el panel. */
  rows: { label: string; value: string }[];
  /** Color de acento del panel. */
  color: string;
}

/** Resultado del geocodificador (ya convertido a WGS84). */
export interface GeocodeResult {
  label: string;
  lng: number;
  lat: number;
}

/** Ficha de un punto (/api/info): datos útiles de USIG y transporte cercano. */
export interface InfoPunto {
  direccion: string | null;
  barrio: string | null;
  comuna: string | null;
  codigoPostal: string | null;
  cpa: string | null;
  colectivos: string[];
  subte: string[];
  tren: string[];
  /** Alguna fuente falló: la ficha está incompleta */
  parcial: boolean;
}

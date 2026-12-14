/**
 * Estado del viaje y del mapa en la query string, para compartir el link:
 *   ?desde=Corrientes 1800&desde_ll=-34.60443,-58.39229
 *   &hasta=Cabildo 2000&hasta_ll=-34.56,-58.45&modo=transporte
 *   &lat=-34.6&lng=-58.42&zoom=13.5
 * Solo se escribe con history.replaceState: no agrega entradas al historial.
 */
import { esModo, type Endpoint, type LngLat, type Modo } from "./planner";

export interface Vista {
  lng: number;
  lat: number;
  zoom: number;
}

export interface EstadoUrl {
  origen: Endpoint | null;
  destino: Endpoint | null;
  modo: Modo | null;
  vista: Vista | null;
}

function parseLL(v: string | null): LngLat | null {
  if (!v) return null;
  const [lat, lng] = v.split(",").map(Number);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  return { lat, lng };
}

const fmtLL = (c: LngLat) => `${c.lat.toFixed(6)},${c.lng.toFixed(6)}`;

function leerEndpoint(sp: URLSearchParams, k: "desde" | "hasta"): Endpoint | null {
  const text = sp.get(k)?.trim() ?? "";
  const coords = parseLL(sp.get(`${k}_ll`));
  if (!text && !coords) return null;
  return {
    text: text || (coords ? `${coords.lat.toFixed(5)}, ${coords.lng.toFixed(5)}` : ""),
    coords,
  };
}

export function leerUrl(search: string): EstadoUrl {
  const sp = new URLSearchParams(search);
  const lat = Number(sp.get("lat"));
  const lng = Number(sp.get("lng"));
  const zoom = Number(sp.get("zoom"));
  const vistaOk =
    sp.has("lat") && sp.has("lng") && Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
  const modo = sp.get("modo");
  return {
    origen: leerEndpoint(sp, "desde"),
    destino: leerEndpoint(sp, "hasta"),
    modo: esModo(modo) ? modo : null,
    vista: vistaOk
      ? { lat, lng, zoom: Number.isFinite(zoom) && sp.has("zoom") ? Math.min(20, Math.max(3, zoom)) : 13 }
      : null,
  };
}

/** Query string para el estado dado. Solo se guardan los extremos ya resueltos. */
export function armarQuery(origen: Endpoint, destino: Endpoint, modo: Modo, vista: Vista | null): string {
  const sp = new URLSearchParams(window.location.search);
  for (const k of ["desde", "desde_ll", "hasta", "hasta_ll", "modo", "lat", "lng", "zoom"]) sp.delete(k);
  const poner = (k: "desde" | "hasta", e: Endpoint) => {
    if (!e.coords) return;
    if (e.text.trim()) sp.set(k, e.text.trim());
    sp.set(`${k}_ll`, fmtLL(e.coords));
  };
  poner("desde", origen);
  poner("hasta", destino);
  if (origen.coords || destino.coords) sp.set("modo", modo);
  if (vista) {
    sp.set("lat", vista.lat.toFixed(5));
    sp.set("lng", vista.lng.toFixed(5));
    sp.set("zoom", vista.zoom.toFixed(2));
  }
  const q = sp.toString();
  return q ? `?${q}` : "";
}

/** Reemplaza la URL actual (sin historial) si cambió. */
export function escribirUrl(query: string) {
  const url = `${window.location.pathname}${query}${window.location.hash}`;
  if (url !== `${window.location.pathname}${window.location.search}${window.location.hash}`) {
    window.history.replaceState(null, "", url);
  }
}

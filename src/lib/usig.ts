/**
 * Clientes server-side de servicios USIG / EPOK del GCBA: conversión de
 * coordenadas, búsqueda de lugares y caché en memoria con TTL.
 * Todos los pedidos tienen timeout; quien llama decide el fallback.
 */

const WS_USIG = "https://ws.usig.buenosaires.gob.ar/rest";
const EPOK = "https://epok.buenosaires.gob.ar";

/** Caché en memoria con TTL y tope de entradas (se descarta la más vieja). */
export class TtlCache<V> {
  private map = new Map<string, { v: V; exp: number }>();
  constructor(
    private ttlMs: number,
    private max = 500,
  ) {}
  get(k: string): V | undefined {
    const e = this.map.get(k);
    if (!e) return undefined;
    if (e.exp < Date.now()) {
      this.map.delete(k);
      return undefined;
    }
    return e.v;
  }
  set(k: string, v: V) {
    if (this.map.size >= this.max) {
      const first = this.map.keys().next().value;
      if (first !== undefined) this.map.delete(first);
    }
    this.map.set(k, { v, exp: Date.now() + this.ttlMs });
  }
}

/** Algunos servicios USIG envuelven el JSON entre paréntesis: ({...}). */
export function parseUsig<T>(text: string): T {
  let t = text.trim();
  if (t.startsWith("(") && t.endsWith(")")) t = t.slice(1, -1);
  return JSON.parse(t) as T;
}

export async function fetchText(url: string, timeoutMs: number): Promise<string> {
  const res = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`${url.split("?")[0]} → ${res.status}`);
  return res.text();
}

const convCache = new TtlCache<{ x: number; y: number }>(24 * 60 * 60 * 1000, 2000);

/** Convierte con el servicio convertir_coordenadas: output "lonlat" (desde GKBA) o "gkba" (desde WGS84). */
async function convertir(x: number, y: number, output: "lonlat" | "gkba"): Promise<{ x: number; y: number }> {
  const k = `${output}:${x.toFixed(6)},${y.toFixed(6)}`;
  const hit = convCache.get(k);
  if (hit) return hit;
  const data = parseUsig<{ tipo_resultado?: string; resultado?: { x: string; y: string } }>(
    await fetchText(`${WS_USIG}/convertir_coordenadas?x=${x}&y=${y}&output=${output}`, 5000),
  );
  if (data.tipo_resultado !== "Ok" || !data.resultado) throw new Error("convertir_coordenadas sin resultado");
  const out = { x: Number(data.resultado.x), y: Number(data.resultado.y) };
  if (!Number.isFinite(out.x) || !Number.isFinite(out.y)) throw new Error("convertir_coordenadas inválido");
  convCache.set(k, out);
  return out;
}

/** Gauss-Krüger Buenos Aires → WGS84 */
export async function gkbaAWgs84(x: number, y: number): Promise<{ lng: number; lat: number }> {
  const r = await convertir(x, y, "lonlat");
  return { lng: r.x, lat: r.y };
}

/** WGS84 → Gauss-Krüger Buenos Aires */
export async function wgs84AGkba(lng: number, lat: number): Promise<{ x: number; y: number }> {
  return convertir(lng, lat, "gkba");
}

/* ---------------- EPOK (lugares) ---------------- */

export interface LugarEpok {
  id: string;
  nombre: string;
  clase: string;
}

/** Respuesta real de /buscar/?tipo=ranking (probada el 2026-12-13). */
interface EpokBuscar {
  instancias?: { id?: string; nombre?: string; clase?: string }[];
}

/** Respuesta real de /getObjectContent/ (solo los campos que se usan). */
interface EpokObjeto {
  ubicacion?: { centroide?: string; tipo?: string };
  direccionNormalizada?: string;
  contenido?: { nombreId?: string; valor?: string }[];
}

const ID_EPOK = /^[a-z0-9_]+\|\d+$/i;
export const esIdEpok = (id: string) => ID_EPOK.test(id);

/** Lugares por texto. Ojo: el firewall de EPOK corta algunos user-agents (curl); fetch de Node pasa. */
export async function buscarLugares(texto: string, limit = 5, timeoutMs = 2500): Promise<LugarEpok[]> {
  const data = JSON.parse(
    await fetchText(
      `${EPOK}/buscar/?texto=${encodeURIComponent(texto)}&tipo=ranking&limit=${limit}`,
      timeoutMs,
    ),
  ) as EpokBuscar;
  return (data.instancias ?? [])
    .filter((i): i is LugarEpok => !!i.id && !!i.nombre && esIdEpok(i.id))
    .map((i) => ({ id: i.id, nombre: i.nombre.trim(), clase: i.clase ?? "Lugar" }));
}

const lugarCache = new TtlCache<{ label: string; lng: number; lat: number; direccion?: string } | null>(
  6 * 60 * 60 * 1000,
);

/** Nombre y coordenadas WGS84 de un objeto EPOK (el centroide viene en GKBA). */
export async function resolverLugar(
  id: string,
): Promise<{ label: string; lng: number; lat: number; direccion?: string } | null> {
  if (!esIdEpok(id)) return null;
  const hit = lugarCache.get(id);
  if (hit !== undefined) return hit;
  const obj = JSON.parse(
    await fetchText(`${EPOK}/getObjectContent/?id=${encodeURIComponent(id)}`, 5000),
  ) as EpokObjeto;
  const m = obj.ubicacion?.centroide?.match(/POINT\s*\(\s*([-\d.]+)\s+([-\d.]+)\s*\)/i);
  let out: { label: string; lng: number; lat: number; direccion?: string } | null = null;
  if (m) {
    const { lng, lat } = await gkbaAWgs84(Number(m[1]), Number(m[2]));
    const nombre = obj.contenido?.find((c) => c.nombreId === "nombre")?.valor?.trim();
    out = { label: nombre || id, lng, lat, direccion: obj.direccionNormalizada || undefined };
  }
  lugarCache.set(id, out);
  return out;
}

/** "ESTACION TERMINAL RETIRO" → "Estación Terminal Retiro"-ish: solo baja mayúsculas sostenidas. */
export function prolijo(s: string): string {
  if (s !== s.toUpperCase()) return s;
  return s
    .toLowerCase()
    .replace(/(^|[\s(./-])(\p{L})/gu, (_, sep: string, c: string) => sep + c.toUpperCase())
    .replace(/\b(De|Del|La|Las|Los|Y|E|El)\b/g, (w) => w.toLowerCase())
    .replace(/^(\p{L})/u, (c) => c.toUpperCase());
}

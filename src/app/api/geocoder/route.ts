import { NextResponse, type NextRequest } from "next/server";
import { estaEnCaba } from "@/lib/geo";
import { TtlCache, buscarLugares, esIdEpok, parseUsig, prolijo, resolverLugar, type LugarEpok } from "@/lib/usig";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NORMALIZADOR = "https://servicios.usig.buenosaires.gob.ar/normalizar";
const REVERSE =
  "https://datosabiertos-usig-apis.buenosaires.gob.ar/geocoder/2.2/reversegeocoding";

interface DireccionNormalizada {
  cod_partido?: string;
  direccion?: string;
  /** "calle" | "calle_altura" | "calle_y_calle" (respuesta real del normalizador) */
  tipo?: string;
  coordenadas?: { x: string | number; y: string | number };
}

interface SugerenciaApi {
  /** Texto a geocodificar (o el nombre del lugar) */
  label: string;
  display: string;
  desc: string;
  /** calle = sin altura: hay que completarla antes de geocodificar */
  tipo: "direccion" | "esquina" | "calle" | "lugar";
  /** id de EPOK: se resuelve con ?lugar= */
  lugarId?: string;
}

const sugCache = new TtlCache<SugerenciaApi[]>(10 * 60 * 1000);

/** "CORRIENTES AV. 1800, CABA" → "CORRIENTES AV. 1800" */
const sinLocalidad = (dir: string) => {
  const i = dir.lastIndexOf(",");
  return i > 0 ? dir.slice(0, i).trim() : dir;
};

/** Direcciones y esquinas con el normalizador; si cuelga, el host REST viejo (solo calle + altura). */
async function sugerirDirecciones(texto: string): Promise<SugerenciaApi[]> {
  try {
    const res = await fetch(
      `${NORMALIZADOR}/?direccion=${encodeURIComponent(texto)}&maxOptions=6`,
      { cache: "no-store", signal: AbortSignal.timeout(2500) },
    );
    const data = (await res.json()) as { direccionesNormalizadas?: DireccionNormalizada[] };
    return (data.direccionesNormalizadas ?? [])
      .filter((d) => d.cod_partido === "caba" && d.direccion)
      .slice(0, 5)
      .map((d) => {
        const tipo = d.tipo === "calle_y_calle" ? "esquina" : d.tipo === "calle" ? "calle" : "direccion";
        return {
          label: d.direccion as string,
          display: sinLocalidad(d.direccion as string),
          desc: { esquina: "Esquina · CABA", calle: "Calle · sumá la altura o una esquina", direccion: "Dirección · CABA" }[tipo],
          tipo,
        } satisfies SugerenciaApi;
      });
  } catch {
    const data = await wsNormalizar(texto).catch(() => null);
    return (data?.Normalizacion?.DireccionesCalleAltura?.direcciones ?? []).slice(0, 5).map((d) => ({
      label: `${d.Calle} ${d.Altura}, CABA`,
      display: `${d.Calle} ${d.Altura}`,
      desc: "Dirección · CABA",
      tipo: "direccion",
    }));
  }
}

// Clases de EPOK que no son un destino (hay un punto WiFi por cada estación)
const CLASES_EXCLUIDAS = /^puntos_wifi\|/;

const normal = (s: string) =>
  s
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();

/**
 * EPOK's ranking puts partial matches ("Plaza Primero de Mayo", "Plaza 25 de
 * Mayo") before the exact name ("Plaza de Mayo"): reorder by how well the name
 * matches what was typed (exact, starts with, contains), keeping EPOK's order
 * within each group.
 */
function porParecido(ls: LugarEpok[], texto: string): LugarEpok[] {
  const q = normal(texto);
  const grado = (l: LugarEpok) => {
    const n = normal(l.nombre);
    return n === q ? 0 : n.startsWith(q) ? 1 : n.includes(q) ? 2 : 3;
  };
  return ls
    .map((l, i) => ({ l, i, g: grado(l) }))
    .sort((a, b) => a.g - b.g || a.i - b.i)
    .map((x) => x.l);
}

/** Sin duplicados (mismo nombre y clase) ni clases que no sirven como destino; hasta 5. */
function lugaresUtiles(ls: LugarEpok[], texto: string): SugerenciaApi[] {
  const vistos = new Set<string>();
  const out: SugerenciaApi[] = [];
  for (const l of porParecido(ls, texto)) {
    if (CLASES_EXCLUIDAS.test(l.id)) continue;
    const s = sugerenciaLugar(l);
    const k = `${s.display.toLowerCase()}|${s.desc}`;
    if (vistos.has(k)) continue;
    vistos.add(k);
    out.push(s);
  }
  return out.slice(0, 5);
}

function sugerenciaLugar(l: LugarEpok): SugerenciaApi {
  const nombre = prolijo(l.nombre);
  return { label: nombre, display: nombre, desc: l.clase, tipo: "lugar", lugarId: l.id };
}
type UsigReverse = {
  puerta?: string;
  calle_alturas?: string;
  esquina?: string;
};

// Legacy USIG REST host: needs calle/altura split and returns Gauss-Krüger BA
// coordinates, but it stays up when the newer normalizador is down.
const WS_USIG = "https://ws.usig.buenosaires.gob.ar/rest";

interface WsNormalizacion {
  Normalizacion?: {
    TipoResultado?: string;
    DireccionesCalleAltura?: { direcciones?: { Calle: string; Altura: string }[] };
  };
  GeoCodificacion?: { x?: string; y?: string };
}

/** "CASEROS AV. 2714, CABA" -> { calle: "CASEROS AV.", altura: "2714" } */
function separarDireccion(texto: string): { calle: string; altura: string } | null {
  const m = texto.split(",")[0].trim().match(/^(.*\D)\s+(\d{1,5})$/);
  return m ? { calle: m[1].trim(), altura: m[2] } : null;
}

/** Always disambiguates (the host rejects requests without it): one best match. */
async function wsNormalizar(texto: string): Promise<WsNormalizacion | null> {
  const partes = separarDireccion(texto);
  if (!partes) return null;
  const res = await fetch(
    `${WS_USIG}/normalizar_y_geocodificar_direcciones?calle=${encodeURIComponent(partes.calle)}` +
      `&altura=${partes.altura}&desambiguar=1`,
    { cache: "no-store", signal: AbortSignal.timeout(5000) },
  );
  const data = (await res.json()) as WsNormalizacion | string;
  return typeof data === "string" ? null : data;
}

/** Geocode via the legacy host and convert GKBA -> WGS84. */
async function wsGeocodificar(texto: string): Promise<{ label: string; lat: number; lng: number } | null> {
  const data = await wsNormalizar(texto);
  const dir = data?.Normalizacion?.DireccionesCalleAltura?.direcciones?.[0];
  const gk = data?.GeoCodificacion;
  if (!dir || !gk?.x || !gk?.y) return null;
  const res = await fetch(
    `${WS_USIG}/convertir_coordenadas?x=${gk.x}&y=${gk.y}&output=lonlat`,
    { cache: "no-store", signal: AbortSignal.timeout(5000) },
  );
  const conv = (await res.json()) as { tipo_resultado?: string; resultado?: { x: string; y: string } };
  if (conv.tipo_resultado !== "Ok" || !conv.resultado) return null;
  return {
    label: `${dir.Calle} ${dir.Altura}, CABA`,
    lng: Number(conv.resultado.x),
    lat: Number(conv.resultado.y),
  };
}

async function normalizadorGeocodificar(
  direccion: string,
): Promise<{ label: string; lat: number; lng: number } | null> {
  const res = await fetch(
    `${NORMALIZADOR}/?direccion=${encodeURIComponent(direccion)}&geocodificar=true`,
    { cache: "no-store", signal: AbortSignal.timeout(6000) },
  );
  const data = (await res.json()) as { direccionesNormalizadas?: DireccionNormalizada[] };
  const enCaba = (data.direccionesNormalizadas ?? []).find(
    (d) => d.cod_partido === "caba" && d.coordenadas,
  );
  if (!enCaba?.coordenadas) return null;
  return {
    label: enCaba.direccion ?? direccion,
    lng: Number(enCaba.coordenadas.x),
    lat: Number(enCaba.coordenadas.y),
  };
}

/**
 * Not an address ("Plaza de Mayo", a link built by hand): the EPOK place whose
 * name best matches, if it is in CABA and matches at least partially.
 */
async function lugarPorNombre(texto: string): Promise<{ label: string; lat: number; lng: number } | null> {
  const q = normal(texto);
  const [mejor] = porParecido(await buscarLugares(texto, 10, 2500), texto).filter(
    (l) => !CLASES_EXCLUIDAS.test(l.id) && normal(l.nombre).includes(q),
  );
  if (!mejor) return null;
  const hit = await resolverLugar(mejor.id);
  return hit && estaEnCaba(hit.lng, hit.lat) ? { label: prolijo(hit.label), lat: hit.lat, lng: hit.lng } : null;
}

const geocodeCache = new Map<string, { label: string; lat: number; lng: number } | null>();

/**
 * Geocodificador (proxy del servicio USIG del GCBA).
 *  - Directo:  ?direccion=Av. Cabildo 1234   -> { label, lat, lng }
 *  - Inverso:  ?lat=-34.6&lng=-58.4          -> { label, lat, lng }
 *  - Sugerencias: ?sugerencias=texto         -> { resultados: [{ label, display, desc, tipo, lugarId? }] }
 *  - Lugar EPOK:  ?lugar=<id>                -> { label, lat, lng }
 */
export async function GET(request: NextRequest) {
  const sp = request.nextUrl.searchParams;
  const direccion = sp.get("direccion")?.trim();
  const lat = sp.get("lat");
  const lng = sp.get("lng");
  const sugerencias = sp.get("sugerencias")?.trim();

  try {
    // --- Lugar de EPOK elegido en el autocompletado ---
    const lugar = sp.get("lugar")?.trim();
    if (lugar) {
      if (!esIdEpok(lugar)) {
        return NextResponse.json({ error: "Lugar inválido" }, { status: 400 });
      }
      const hit = await resolverLugar(lugar);
      if (!hit || !estaEnCaba(hit.lng, hit.lat)) {
        return NextResponse.json({ error: "No se encontró ese lugar en CABA" }, { status: 404 });
      }
      return NextResponse.json({ label: prolijo(hit.label), lat: hit.lat, lng: hit.lng });
    }

    // --- Sugerencias: direcciones, esquinas ("X y Y") y lugares ---
    if (sugerencias) {
      if (sugerencias.length < 3) return NextResponse.json({ resultados: [] });
      const key = sugerencias.toUpperCase();
      const cached = sugCache.get(key);
      if (cached) return NextResponse.json({ resultados: cached });
      // En paralelo y con timeout corto: si un servicio cuelga, el otro alcanza
      const [dirs, lugares] = await Promise.all([
        sugerirDirecciones(sugerencias).catch(() => [] as SugerenciaApi[]),
        buscarLugares(sugerencias, 10, 2500)
          .then((ls) => lugaresUtiles(ls, sugerencias))
          .catch(() => [] as SugerenciaApi[]),
      ]);
      // Con número o "y" se busca una dirección o esquina: van primero
      const pareceDireccion = /\d|\s(y|e)\s/i.test(sugerencias);
      const resultados = (pareceDireccion ? [...dirs, ...lugares] : [...lugares, ...dirs]).slice(0, 7);
      if (dirs.length || lugares.length) sugCache.set(key, resultados);
      return NextResponse.json({ resultados });
    }

    // --- Inverso: coordenadas -> direccion legible ---
    if (lat && lng) {
      const res = await fetch(
        `${REVERSE}?x=${encodeURIComponent(lng)}&y=${encodeURIComponent(lat)}`,
        { cache: "no-store", signal: AbortSignal.timeout(8000) },
      );
      const raw = parseUsig<UsigReverse | UsigReverse[]>(await res.text());
      const item = Array.isArray(raw) ? raw[0] : raw;
      const label =
        item?.puerta ||
        item?.calle_alturas ||
        item?.esquina ||
        "Ubicacion sin direccion";
      return NextResponse.json({
        label,
        lat: Number(lat),
        lng: Number(lng),
      });
    }

    // --- Directo: el normalizador acepta texto libre y devuelve WGS84 ---
    if (direccion) {
      const key = direccion.toUpperCase();
      let hit = geocodeCache.get(key);
      if (hit === undefined) {
        hit =
          (await wsGeocodificar(direccion).catch(() => null)) ??
          (await normalizadorGeocodificar(direccion).catch(() => null)) ??
          (await lugarPorNombre(direccion).catch(() => null));
        if (hit) geocodeCache.set(key, hit);
      }
      if (!hit) {
        return NextResponse.json(
          { error: "No se encontro esa direccion en CABA" },
          { status: 404 },
        );
      }

      const { label, lat: wlat, lng: wlng } = hit;
      if (!estaEnCaba(wlng, wlat)) {
        return NextResponse.json(
          { error: "La direccion quedo fuera de CABA" },
          { status: 404 },
        );
      }
      return NextResponse.json({ label, lat: wlat, lng: wlng });
    }

    return NextResponse.json(
      { error: "Falta el parametro 'direccion' o 'lat'+'lng'" },
      { status: 400 },
    );
  } catch (err) {
    console.error("/api/geocoder", err);
    return NextResponse.json(
      { error: "Error en el geocodificador" },
      { status: 502 },
    );
  }
}

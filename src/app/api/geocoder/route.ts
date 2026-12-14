import { NextResponse, type NextRequest } from "next/server";
import { estaEnCaba } from "@/lib/geo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NORMALIZADOR = "https://servicios.usig.buenosaires.gob.ar/normalizar";
const REVERSE =
  "https://datosabiertos-usig-apis.buenosaires.gob.ar/geocoder/2.2/reversegeocoding";

interface DireccionNormalizada {
  cod_partido?: string;
  direccion?: string;
  coordenadas?: { x: string | number; y: string | number };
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

const geocodeCache = new Map<string, { label: string; lat: number; lng: number } | null>();

/** El geocoder USIG a veces envuelve la respuesta en parentesis: ({...}). */
function parseUsig<T>(text: string): T {
  let t = text.trim();
  if (t.startsWith("(") && t.endsWith(")")) t = t.slice(1, -1);
  return JSON.parse(t) as T;
}

/**
 * Geocodificador (proxy del servicio USIG del GCBA).
 *  - Directo:  ?direccion=Av. Cabildo 1234   -> { label, lat, lng }
 *  - Inverso:  ?lat=-34.6&lng=-58.4          -> { label, lat, lng }
 */
export async function GET(request: NextRequest) {
  const sp = request.nextUrl.searchParams;
  const direccion = sp.get("direccion")?.trim();
  const lat = sp.get("lat");
  const lng = sp.get("lng");
  const sugerencias = sp.get("sugerencias")?.trim();

  try {
    // --- Sugerencias rápidas (sin geocodificar) ---
    if (sugerencias) {
      if (sugerencias.length < 3) return NextResponse.json({ resultados: [] });
      let dirs: string[] = [];
      try {
        // Short timeout: when the normalizador is down it hangs instead of failing
        const res = await fetch(
          `${NORMALIZADOR}/?direccion=${encodeURIComponent(sugerencias)}&maxOptions=6`,
          { cache: "no-store", signal: AbortSignal.timeout(2500) },
        );
        const data = (await res.json()) as {
          direccionesNormalizadas?: DireccionNormalizada[];
        };
        dirs = (data.direccionesNormalizadas ?? [])
          .filter((d) => d.cod_partido === "caba" && d.direccion)
          .map((d) => d.direccion as string);
      } catch {
        const data = await wsNormalizar(sugerencias).catch(() => null);
        dirs = (data?.Normalizacion?.DireccionesCalleAltura?.direcciones ?? []).map(
          (d) => `${d.Calle} ${d.Altura}, CABA`,
        );
      }
      const resultados = dirs
        .map((dir) => {
          // "CASEROS AV. 2714, CABA" → label: full string, display: address part, desc: "Ciudad Autónoma de Buenos Aires"
          const lastComma = dir.lastIndexOf(",");
          const display = lastComma > 0 ? dir.slice(0, lastComma).trim() : dir;
          return { label: dir, display, desc: "Ciudad Autónoma de Buenos Aires" };
        })
        .slice(0, 5);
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
          (await normalizadorGeocodificar(direccion).catch(() => null));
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

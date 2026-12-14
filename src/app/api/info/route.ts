import { NextResponse, type NextRequest } from "next/server";
import { estaEnCaba } from "@/lib/geo";
import type { InfoPunto } from "@/lib/types";
import { TtlCache, fetchText, parseUsig, wgs84AGkba } from "@/lib/usig";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const REVERSE = "https://datosabiertos-usig-apis.buenosaires.gob.ar/geocoder/2.2/reversegeocoding";
const DATOS_UTILES = "https://datosabiertos-usig-apis.buenosaires.gob.ar/datos_utiles";
const INFO_TRANSPORTE = "https://recorridos.usig.buenosaires.gob.ar/2.0/info_transporte/";

/** Respuestas reales (probadas el 2026-12-13); solo los campos que se usan. */
interface UsigReverse {
  puerta?: string;
  esquina?: string;
}
interface DatosUtiles {
  barrio?: string;
  comuna?: string;
  /** Solo si se consulta por calle + altura, no por x,y */
  codigo_postal?: string;
  codigo_postal_argentino?: string;
}
interface InfoTransporte {
  info?: { bus?: string[]; subway?: string[]; train?: string[] };
}


// Cada ~11 m comparte entrada (4 decimales); los datos cambian poco
const cache = new TtlCache<InfoPunto>(30 * 60 * 1000, 1000);

/** "CORRIENTES AV. 1802" → { calle: "CORRIENTES AV.", altura: "1802" } */
function calleAltura(puerta: string): { calle: string; altura: string } | null {
  const m = puerta.trim().match(/^(.*\D)\s+(\d{1,5})$/);
  return m ? { calle: m[1].trim(), altura: m[2] } : null;
}

const vacioANull = (s?: string) => (s && s.trim() ? s.trim().replace(/\s+/g, " ") : null);

async function datosUtiles(query: string): Promise<DatosUtiles> {
  return parseUsig<DatosUtiles>(await fetchText(`${DATOS_UTILES}?${query}`, 5000));
}

/**
 * Ficha de un punto: dirección, barrio, comuna, código postal y transporte cercano.
 * ?lat=&lng= -> InfoPunto
 */
export async function GET(request: NextRequest) {
  const sp = request.nextUrl.searchParams;
  const lat = Number(sp.get("lat"));
  const lng = Number(sp.get("lng"));
  if (!sp.get("lat") || !sp.get("lng") || !Number.isFinite(lat) || !Number.isFinite(lng)) {
    return NextResponse.json({ error: "Faltan lat y lng" }, { status: 400 });
  }
  if (!estaEnCaba(lng, lat)) {
    return NextResponse.json({ error: "El punto está fuera de CABA" }, { status: 404 });
  }

  const key = `${lat.toFixed(4)},${lng.toFixed(4)}`;
  const hit = cache.get(key);
  if (hit) return NextResponse.json(hit);

  let parcial = false;
  const fallo = <T,>(fallback: T) => (err: unknown) => {
    console.error("/api/info", err);
    parcial = true;
    return fallback;
  };

  // Dirección y transporte en paralelo; el CP sale de datos_utiles por calle + altura
  const [direccionYDatos, transporte] = await Promise.all([
    (async () => {
      const rev = await fetchText(`${REVERSE}?x=${lng}&y=${lat}`, 6000)
        .then((t) => {
          const r = parseUsig<UsigReverse | UsigReverse[]>(t);
          return Array.isArray(r) ? r[0] : r;
        })
        .catch(fallo<UsigReverse | undefined>(undefined));
      const direccion = vacioANull(rev?.puerta) ?? vacioANull(rev?.esquina);
      const ca = rev?.puerta ? calleAltura(rev.puerta) : null;
      const datos = await (ca
        ? datosUtiles(`calle=${encodeURIComponent(ca.calle)}&altura=${ca.altura}`).catch(() =>
            datosUtiles(`x=${lng}&y=${lat}`),
          )
        : datosUtiles(`x=${lng}&y=${lat}`)
      ).catch(fallo<DatosUtiles>({}));
      return { direccion, datos };
    })(),
    wgs84AGkba(lng, lat)
      .then(({ x, y }) => fetchText(`${INFO_TRANSPORTE}?x=${x}&y=${y}`, 6000))
      .then((t) => parseUsig<InfoTransporte>(t).info ?? {})
      .catch(fallo<NonNullable<InfoTransporte["info"]>>({})),
  ]);

  const { direccion, datos } = direccionYDatos;
  const porNumero = (a: string, b: string) =>
    (parseInt(a, 10) || Infinity) - (parseInt(b, 10) || Infinity) || a.localeCompare(b);
  const info: InfoPunto = {
    direccion,
    barrio: vacioANull(datos.barrio),
    comuna: vacioANull(datos.comuna),
    codigoPostal: vacioANull(datos.codigo_postal),
    cpa: vacioANull(datos.codigo_postal_argentino),
    colectivos: [...new Set(transporte.bus ?? [])].sort(porNumero),
    subte: transporte.subway ?? [],
    tren: transporte.train ?? [],
    parcial,
  };

  // Una ficha incompleta no se guarda: el próximo pedido reintenta
  if (!parcial) cache.set(key, info);
  return NextResponse.json(info);
}

import { NextResponse } from "next/server";
import { fetchText, parseUsig, prolijo } from "@/lib/usig";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Anillo = [number, number][];
type Geom = { type: "Polygon"; coordinates: Anillo[] } | { type: "MultiPolygon"; coordinates: Anillo[][] };
interface Feature {
  type: "Feature";
  geometry: Geom;
  properties: Record<string, unknown>;
}

const DIA = 24 * 60 * 60 * 1000;
let cache: { exp: number; data: unknown } | null = null;

/** Centroide por área del anillo exterior más grande (para la etiqueta). */
function centroide(g: Geom): [number, number] {
  const anillos = g.type === "Polygon" ? [g.coordinates[0]] : g.coordinates.map((p) => p[0]);
  let mejor = { a: 0, x: 0, y: 0 };
  for (const r of anillos) {
    let a = 0;
    let cx = 0;
    let cy = 0;
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      const f = r[j][0] * r[i][1] - r[i][0] * r[j][1];
      a += f;
      cx += (r[j][0] + r[i][0]) * f;
      cy += (r[j][1] + r[i][1]) * f;
    }
    if (Math.abs(a) > Math.abs(mejor.a)) mejor = { a, x: cx / (3 * a), y: cy / (3 * a) };
  }
  return [mejor.x, mejor.y];
}

/**
 * Límites de los 48 barrios de CABA (EPOK, el mismo origen que usa "Cómo
 * llego") más un punto por barrio para la etiqueta. Cacheado 1 día.
 */
export async function GET() {
  try {
    if (!cache || cache.exp < Date.now()) {
      const raw = parseUsig<{ features?: Feature[] }>(
        await fetchText(
          "https://epok.buenosaires.gob.ar/getGeoLayer/?categoria=barrios&formato=geojson&srid=4326",
          10000,
        ),
      );
      const features = (raw.features ?? []).filter((f) => f.geometry);
      if (!features.length) throw new Error("EPOK sin barrios");
      const limites = features.map((f) => ({
        type: "Feature" as const,
        geometry: f.geometry,
        properties: { nombre: prolijo(String(f.properties.Nombre ?? "")) },
      }));
      const etiquetas = limites.map((f) => ({
        type: "Feature" as const,
        geometry: { type: "Point" as const, coordinates: centroide(f.geometry) },
        properties: f.properties,
      }));
      cache = {
        exp: Date.now() + DIA,
        data: {
          limites: { type: "FeatureCollection", features: limites },
          etiquetas: { type: "FeatureCollection", features: etiquetas },
        },
      };
    }
    return NextResponse.json(cache.data, {
      headers: { "Cache-Control": "public, s-maxage=86400, stale-while-revalidate=604800" },
    });
  } catch (err) {
    console.error("/api/barrios", err);
    return NextResponse.json({ error: "No se pudieron cargar los barrios" }, { status: 502 });
  }
}

import { NextResponse, type NextRequest } from "next/server";
import { rutaUsig, unirExtremos, type PerfilUsig } from "@/lib/usigRuteo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// router.project-osrm.org only ships the car profile: asking it for "foot"
// silently returns driving times. FOSSGIS hosts real foot/bike/car profiles.
const ROUTERS: Record<string, string> = {
  foot: "https://routing.openstreetmap.de/routed-foot/route/v1/driving",
  bike: "https://routing.openstreetmap.de/routed-bike/route/v1/driving",
  driving: "https://routing.openstreetmap.de/routed-car/route/v1/driving",
};

// A pie y en auto se usa primero USIG, el motor de "Cómo llego": camina a
// 5 km/h por la grilla de calles (FOSSGIS va por sendas y cruces de OSM y
// dibuja escalones) y usa velocidades urbanas para el auto (FOSSGIS calcula
// sin tránsito, ~35 km/h). FOSSGIS queda como respaldo.
const PERFIL_USIG: Record<string, PerfilUsig | undefined> = {
  foot: "pie",
  driving: "auto",
};

/**
 * Ruta entre dos puntos: USIG (pie/auto) con respaldo OSRM de FOSSGIS.
 * ?olng=&olat=&dlng=&dlat=&mode=foot|bike|driving
 * Devuelve: { geometry: LineString, distance: metros, duration: segundos }
 */
export async function GET(request: NextRequest) {
  const sp = request.nextUrl.searchParams;
  const olng = sp.get("olng");
  const olat = sp.get("olat");
  const dlng = sp.get("dlng");
  const dlat = sp.get("dlat");

  if (!olng || !olat || !dlng || !dlat) {
    return NextResponse.json({ error: "Faltan parámetros" }, { status: 400 });
  }

  const mode = ROUTERS[sp.get("mode") ?? ""] ? (sp.get("mode") as string) : "foot";
  const from: [number, number] = [Number(olng), Number(olat)];
  const to: [number, number] = [Number(dlng), Number(dlat)];

  const perfil = PERFIL_USIG[mode];
  if (perfil) {
    const usig = await rutaUsig(perfil, from, to);
    if (usig) return NextResponse.json({ ...usig, fuente: "usig" });
  }

  const base = ROUTERS[mode];
  const url =
    `${base}/${olng},${olat};${dlng},${dlat}?overview=full&geometries=geojson&steps=true`;

  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 10000);
    const res = await fetch(url, { signal: ctrl.signal });
    clearTimeout(timer);

    const data = (await res.json()) as {
      code?: string;
      routes?: Array<{
        geometry: { type: "LineString"; coordinates: [number, number][] };
        distance: number;
        duration: number;
        legs: Array<{
          steps: Array<{
            name: string;
            distance: number;
            duration: number;
            maneuver: { type: string; modifier?: string; bearing_after?: number; exit?: number };
          }>;
        }>;
      }>;
    };

    if (data.code !== "Ok" || !data.routes?.length) {
      return NextResponse.json({ error: "No se encontró ruta" }, { status: 404 });
    }

    const route = data.routes[0];
    const steps = (route.legs[0]?.steps ?? []).map((s) => ({
      name: s.name,
      maneuver: s.maneuver.type,
      modifier: s.maneuver.modifier,
      bearing: s.maneuver.bearing_after,
      exit: s.maneuver.exit,
      distance: Math.round(s.distance),
      duration: Math.round(s.duration),
    }));

    return NextResponse.json({
      fuente: "osrm",
      geometry: {
        type: "LineString",
        coordinates: unirExtremos(from, route.geometry.coordinates, to),
      },
      distance: Math.round(route.distance),
      duration: Math.round(route.duration),
      steps,
    });
  } catch (err) {
    console.error("/api/ruta", err);
    return NextResponse.json(
      { error: "Error al calcular la ruta" },
      { status: 502 },
    );
  }
}

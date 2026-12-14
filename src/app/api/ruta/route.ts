import { NextResponse, type NextRequest } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// router.project-osrm.org only ships the car profile: asking it for "foot"
// silently returns driving times. FOSSGIS hosts real foot/bike/car profiles.
const ROUTERS: Record<string, string> = {
  foot: "https://routing.openstreetmap.de/routed-foot/route/v1/driving",
  bike: "https://routing.openstreetmap.de/routed-bike/route/v1/driving",
  driving: "https://routing.openstreetmap.de/routed-car/route/v1/driving",
};

/**
 * Proxy para calcular una ruta entre dos puntos usando OSRM.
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

  const base = ROUTERS[sp.get("mode") ?? "foot"] ?? ROUTERS.foot;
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
      geometry: route.geometry,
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

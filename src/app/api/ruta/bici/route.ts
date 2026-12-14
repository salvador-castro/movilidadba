import { NextResponse, type NextRequest } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const USIG_BICI = "https://ruteo.usig.buenosaires.gob.ar/bici/viaroute";

// OSRM v4 instruction: [turnCode, streetName, distMeters, posIdx, timeSecs, lengthStr, cardinalDir, azimuth, ...]
// Note: USIG returns turnCode as a string (e.g. "10"), not a number.
type V4Instruction = [string | number, string, number, number, number, string, string, number, ...unknown[]];

interface V4Response {
  status: number;
  route_geometry: string;
  route_summary: { total_distance: number; total_time: number };
  route_instructions: V4Instruction[];
}

function decodePolyline(encoded: string): [number, number][] {
  const coords: [number, number][] = [];
  let index = 0, lat = 0, lng = 0;
  while (index < encoded.length) {
    let b, shift = 0, result = 0;
    do { b = encoded.charCodeAt(index++) - 63; result |= (b & 0x1f) << shift; shift += 5; } while (b >= 0x20);
    lat += result & 1 ? ~(result >> 1) : result >> 1;
    shift = 0; result = 0;
    do { b = encoded.charCodeAt(index++) - 63; result |= (b & 0x1f) << shift; shift += 5; } while (b >= 0x20);
    lng += result & 1 ? ~(result >> 1) : result >> 1;
    coords.push([lng / 1e6, lat / 1e6]);
  }
  return coords;
}

// Maps OSRM v4 turn codes to OSRM v5-style maneuver + modifier strings
// so ControlPanel's existing textoStep() function works without changes.
const TURN_MAP: Record<number, { maneuver: string; modifier?: string }> = {
  0:  { maneuver: "continue",    modifier: "straight" },
  1:  { maneuver: "continue",    modifier: "straight" },
  2:  { maneuver: "turn",        modifier: "slight right" },
  3:  { maneuver: "turn",        modifier: "right" },
  4:  { maneuver: "turn",        modifier: "sharp right" },
  5:  { maneuver: "turn",        modifier: "uturn" },
  6:  { maneuver: "turn",        modifier: "sharp left" },
  7:  { maneuver: "turn",        modifier: "left" },
  8:  { maneuver: "turn",        modifier: "slight left" },
  9:  { maneuver: "via" },
  10: { maneuver: "depart" },
  11: { maneuver: "roundabout" },
  12: { maneuver: "exit roundabout" },
  15: { maneuver: "arrive" },
};

export async function GET(request: NextRequest) {
  const sp = request.nextUrl.searchParams;
  const olng = sp.get("olng");
  const olat = sp.get("olat");
  const dlng = sp.get("dlng");
  const dlat = sp.get("dlat");

  if (!olng || !olat || !dlng || !dlat) {
    return NextResponse.json({ error: "Faltan parámetros" }, { status: 400 });
  }

  // USIG expects lat,lng order (not GeoJSON lng,lat)
  const url = `${USIG_BICI}?output=json&loc=${olat},${olng}&loc=${dlat},${dlng}&instructions=true`;

  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 10000);
    const res = await fetch(url, { signal: ctrl.signal, cache: "no-store" });
    clearTimeout(timer);

    const text = await res.text();
    // USIG sometimes wraps the response in parentheses like JSONP
    const clean = text.trim().replace(/^\(|\)$/g, "");
    const data = JSON.parse(clean) as V4Response;

    if (data.status !== 0 || !data.route_geometry) {
      return NextResponse.json({ error: "No se encontró ruta" }, { status: 404 });
    }

    const coordinates = decodePolyline(data.route_geometry);

    const steps = (data.route_instructions ?? []).map((inst) => {
      const code = Number(inst[0]);
      const tm = TURN_MAP[code] ?? { maneuver: "turn" };
      return {
        name: inst[1] ?? "",
        maneuver: tm.maneuver,
        modifier: tm.modifier,
        bearing: code === 10 ? inst[7] : undefined,
        distance: Math.round(inst[2]),
        duration: Math.round(inst[4]),
      };
    });

    return NextResponse.json({
      geometry: { type: "LineString", coordinates },
      distance: Math.round(data.route_summary.total_distance),
      duration: Math.round(data.route_summary.total_time),
      steps,
    });
  } catch (err) {
    console.error("/api/ruta/bici", err);
    return NextResponse.json(
      { error: "Error al calcular la ruta en bicicleta" },
      { status: 502 },
    );
  }
}

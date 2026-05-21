import { NextResponse, type NextRequest } from "next/server";
import { fetchTransporte } from "@/lib/transporte";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

interface Vehiculo {
  latitude: number;
  longitude: number;
  route_short_name: string;
  trip_headsign: string;
}

function haversineDist(lng1: number, lat1: number, lng2: number, lat2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/**
 * Sugiere líneas de colectivo que tengan vehículos cerca del origen Y del destino.
 * ?olng=&olat=&dlng=&dlat=
 */
export async function GET(request: NextRequest) {
  const sp = request.nextUrl.searchParams;
  const olng = parseFloat(sp.get("olng") ?? "");
  const olat = parseFloat(sp.get("olat") ?? "");
  const dlng = parseFloat(sp.get("dlng") ?? "");
  const dlat = parseFloat(sp.get("dlat") ?? "");

  if (!isFinite(olng) || !isFinite(olat) || !isFinite(dlng) || !isFinite(dlat)) {
    return NextResponse.json({ error: "Faltan parámetros" }, { status: 400 });
  }

  try {
    const data = await fetchTransporte<Vehiculo[]>(
      "colectivos/vehiclePositionsSimple",
      {},
      { retries: 2, timeoutMs: 14000 },
    );

    const vehiculos = Array.isArray(data) ? data : [];
    const RADIUS_KM = 1.2;

    const nearOrigin = new Map<string, number>();
    const nearDest = new Map<string, number>();

    for (const v of vehiculos) {
      if (!Number.isFinite(v.latitude) || !Number.isFinite(v.longitude)) continue;
      const linea = v.route_short_name?.trim();
      if (!linea) continue;

      if (haversineDist(olng, olat, v.longitude, v.latitude) <= RADIUS_KM) {
        nearOrigin.set(linea, (nearOrigin.get(linea) ?? 0) + 1);
      }
      if (haversineDist(dlng, dlat, v.longitude, v.latitude) <= RADIUS_KM) {
        nearDest.set(linea, (nearDest.get(linea) ?? 0) + 1);
      }
    }

    // Keep only lines present near both origin and destination
    const suggestions: { linea: string; score: number }[] = [];
    for (const [linea, countO] of nearOrigin.entries()) {
      const countD = nearDest.get(linea) ?? 0;
      if (countD > 0) {
        suggestions.push({ linea, score: countO + countD });
      }
    }
    suggestions.sort((a, b) => b.score - a.score);

    return NextResponse.json({ suggestions: suggestions.slice(0, 5) });
  } catch (err) {
    return NextResponse.json(
      { error: "No se pudo obtener colectivos", detail: String(err) },
      { status: 502 },
    );
  }
}

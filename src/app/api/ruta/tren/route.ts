import { NextResponse, type NextRequest } from "next/server";
import path from "path";
import { loadJson } from "@/lib/ruteo";
import { bestPerLine, detalle, parseEnds, type Recorrido } from "@/lib/recorridos";
import { franjaPedida } from "@/lib/frecuencias";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// ~30 km/h commercial speed with stops. waitMin only applies to ramales
// without GTFS headways (Belgrano Norte, Urquiza and a few short services).
const CFG = { radiusKm: 1.5, rideMinPerKm: 2, waitMin: 10 };

/**
 * Mejor viaje en tren entre origen y destino (un solo ramal, sin combinaciones).
 * Recorridos de scripts/build-trenes.py (OpenStreetMap): cada ramal en cada sentido,
 * así no se proponen viajes entre ramales distintos de una misma línea.
 * La espera es la mitad del intervalo del ramal en la franja actual (?franja= la fuerza).
 * ?olng=&olat=&dlng=&dlat= -> { steps, totalMin, cadaMin, franja, transitGeo }
 */
export async function GET(request: NextRequest) {
  const ends = parseEnds(request.nextUrl.searchParams);
  if (!ends) {
    return NextResponse.json({ error: "Faltan parámetros" }, { status: 400 });
  }
  const { origin, dest } = ends;
  const franja = franjaPedida(request.nextUrl.searchParams);
  const cfg = { ...CFG, franja };

  try {
    const recorridos = loadJson<{ recorridos: Recorrido[] }>(
      path.join(process.cwd(), "public", "datasets", "trenes", "recorridos.json"),
    ).recorridos;
    const [best] = bestPerLine(recorridos, origin, dest, cfg);
    if (!best) {
      return NextResponse.json(
        { error: "No hay un tren directo entre origen y destino" },
        { status: 404 },
      );
    }
    const color = best.r.color ?? "#2dd4bf";
    const subida = best.r.paradas[best.board][2];
    const bajada = best.r.paradas[best.alight][2];
    return NextResponse.json({
      ...(await detalle(best, origin, dest, {
        icono: "🚆",
        medio: "tren",
        color,
        linea: best.r.linea,
        lugar: "la estación",
        subida,
        bajada,
        tomar: `Tomá el tren ${best.r.linea} en ${subida}, dirección ${best.r.destino.split("→").pop()?.trim() || best.r.destino}`,
      })),
      linea: best.r.linea,
      color,
      subida,
      bajada,
      franja,
    });
  } catch (err) {
    console.error("/api/ruta/tren", err);
    return NextResponse.json(
      { error: "Error al buscar trenes" },
      { status: 500 },
    );
  }
}

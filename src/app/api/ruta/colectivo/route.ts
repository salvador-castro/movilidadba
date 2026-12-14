import { NextResponse, type NextRequest } from "next/server";
import path from "path";
import { loadJson } from "@/lib/ruteo";
import { bestOn, bestPerLine, cadaAprox, detalle, parseEnds, type Plan, type Recorrido } from "@/lib/recorridos";
import { cadaMin, franjaPedida } from "@/lib/frecuencias";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const BUS_COLOR = "#ff7a00";
// ~15 km/h average in city traffic. waitMin only applies to routes without
// GTFS headways; the rest wait half the headway of the current band.
const CFG = { radiusKm: 0.7, rideMinPerKm: 4, waitMin: 8 };
const MAX_OPCIONES = 6;

function recorridos(): Recorrido[] {
  return loadJson<{ recorridos: Recorrido[] }>(
    path.join(process.cwd(), "public", "datasets", "colectivos", "recorridos.json"),
  ).recorridos;
}

const titleCase = (s: string) =>
  s.toLowerCase().replace(/(^|[\s(./-])(\p{L})/gu, (_, sep: string, c: string) => sep + c.toUpperCase());

/** "2787 CASEROS AV." -> "Av. Caseros 2787"; other names just title-cased */
function nombreParada(raw: string): string {
  const m = raw.match(/^(\d+)\s+(.+)$/);
  if (!m) return titleCase(raw);
  let calle = m[2].trim();
  const esAv = /\sAV\.?$/i.test(calle);
  if (esAv) calle = calle.replace(/\sAV\.?$/i, "");
  return `${esAv ? "Av. " : ""}${titleCase(calle)} ${m[1]}`;
}

// "a Barracas - VUELTA" -> "a Barracas"
const destino = (r: Recorrido) => r.destino.replace(/\s*-?\s*\b(IDA|VUELTA)$/i, "").trim();

function ramalCorto(r: Recorrido): string {
  // "Ramal 1 - Est. BsAs x Est. La Lucila A ..." -> "Ramal 1"
  const m = r.ramal.match(/^(Ramal\s*\S+|Expreso)/i);
  return m ? m[1] : "";
}

/**
 * Colectivos que conectan origen y destino según los recorridos del GTFS.
 * La espera es la mitad del intervalo del recorrido en la franja actual (?franja= la fuerza).
 * ?olng=&olat=&dlng=&dlat=            -> { opciones: [...], franja } (mejor ramal por línea)
 * ...&recorrido=<id>                 -> { steps, totalMin, transitGeo } con caminatas reales
 */
export async function GET(request: NextRequest) {
  const sp = request.nextUrl.searchParams;
  const ends = parseEnds(sp);
  if (!ends) {
    return NextResponse.json({ error: "Faltan parámetros" }, { status: 400 });
  }
  const { origin, dest } = ends;
  const cfg = { ...CFG, franja: franjaPedida(sp) };

  try {
    const recorridoId = sp.get("recorrido");
    if (recorridoId) {
      const r = recorridos().find((x) => x.id === recorridoId);
      const plan: Plan | null = r ? bestOn(r, origin, dest, cfg) : null;
      if (!plan) {
        return NextResponse.json({ error: "Ese colectivo no conecta origen y destino" }, { status: 404 });
      }
      const ramal = ramalCorto(plan.r);
      return NextResponse.json(
        await detalle(plan, origin, dest, {
          icono: "🚌",
          medio: "colectivo",
          color: BUS_COLOR,
          lugar: "la parada de",
          subida: nombreParada(plan.r.paradas[plan.board][2]),
          bajada: nombreParada(plan.r.paradas[plan.alight][2]),
          tomar: `Tomá el ${plan.r.linea}${ramal ? ` (${ramal})` : ""} ${destino(plan.r)}`,
          linea: plan.r.linea,
        }),
      );
    }

    const opciones = bestPerLine(recorridos(), origin, dest, cfg)
      .slice(0, MAX_OPCIONES)
      .map((p) => ({
        recorrido: p.r.id,
        linea: p.r.linea,
        ramal: ramalCorto(p.r),
        destino: destino(p.r),
        subida: nombreParada(p.r.paradas[p.board][2]),
        bajada: nombreParada(p.r.paradas[p.alight][2]),
        totalMin: p.total,
        cadaMin: cadaMin(p.intervalo),
        cadaAprox: cadaAprox(p),
      }));

    return NextResponse.json({ opciones, franja: cfg.franja });
  } catch (err) {
    console.error("/api/ruta/colectivo", err);
    return NextResponse.json(
      { error: "No se pudieron calcular los colectivos" },
      { status: 500 },
    );
  }
}

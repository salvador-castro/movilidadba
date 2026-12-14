import { NextResponse, type NextRequest } from "next/server";
import path from "path";
import {
  caminarTodoMin,
  footRoute,
  MAX_ACCESO_KM,
  haversineKm,
  lineFeature,
  loadJson,
  pathKm,
  project,
  sliceBetween,
  stopFeature,
  walkFeature,
  walkMinEstimate,
  type LngLat,
  type Paso,
  type RutaFeature,
} from "@/lib/ruteo";
import { cadaMin, esperaDe, frecuenciaSubte, textoCada } from "@/lib/frecuencias";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SUBTE_NET_COLORS: Record<string, string> = {
  "Linea A": "#18b5e6",
  "Linea B": "#e2231a",
  "Linea C": "#1455a0",
  "Linea D": "#00845a",
  "Linea E": "#642d8b",
  "Linea H": "#f4c500",
  "Linea P": "#F38733",
};

interface NetLineFeature {
  type: "Feature";
  geometry: { type: "LineString"; coordinates: LngLat[] };
  properties: Record<string, unknown>;
}

interface StationFeature {
  type: "Feature";
  geometry: { type: "Point"; coordinates: LngLat };
  properties: Record<string, unknown>;
}

// waitMin only applies to a line missing from frecuencia_subte.csv; the rest
// wait half the line's average headway of the latest month in that file
const CFG = { rideMinPerKm: 2.2, waitMin: 4, transferMin: 3, minRide: 2 };

// How many nearby stations to consider at each end
const CANDIDATES = 5;

function kNearest(
  stations: StationFeature[],
  p: LngLat,
  k: number,
): { st: StationFeature; km: number }[] {
  return stations
    .map((st) => ({ st, km: haversineKm(p, st.geometry.coordinates) }))
    .sort((a, b) => a.km - b.km)
    .slice(0, k);
}

function stationName(st: StationFeature): string {
  const p = st.properties;
  return String(p.estacion ?? p.nombre ?? "parada");
}

function lineLabel(st: StationFeature): string {
  return String(st.properties.linea ?? "");
}

// For subte: find the closest pair of stations from two different lines (transfer point).
function findTransfer(
  stations: StationFeature[],
  lineA: string,
  lineB: string,
): { ta: StationFeature; tb: StationFeature } | null {
  const stA = stations.filter((s) => lineLabel(s) === lineA);
  const stB = stations.filter((s) => lineLabel(s) === lineB);
  let bestDist = Infinity;
  let ta = stA[0];
  let tb = stB[0];
  for (const a of stA) {
    for (const b of stB) {
      const d = haversineKm(a.geometry.coordinates, b.geometry.coordinates);
      if (d < bestDist) {
        bestDist = d;
        ta = a;
        tb = b;
      }
    }
  }
  // Consider it a real transfer only if stations are within 450m
  return bestDist <= 0.45 ? { ta, tb } : null;
}

/** Pick the single feature that passes closest to both stations (lines can have
 *  several branches/directions, and concatenating them would zigzag) and cut it
 *  at the stations' projections onto the track, so the drawn ride starts and
 *  ends exactly at the platforms with no hooks. */
function rideGeometry(
  features: NetLineFeature[],
  a: LngLat,
  b: LngLat,
): { coords: LngLat[]; km: number; lineEnd: LngLat | null } {
  let best: { coords: LngLat[]; pa: ReturnType<typeof project>; pb: ReturnType<typeof project> } | null = null;
  for (const f of features) {
    const coords = f.geometry.coordinates;
    if (coords.length < 2) continue;
    const pa = project(coords, a);
    const pb = project(coords, b);
    if (!best || Math.max(pa.km, pb.km) < Math.max(best.pa.km, best.pb.km)) best = { coords, pa, pb };
  }
  // Missing or unrelated geometry: draw a straight segment instead of a wrong path
  if (!best || Math.max(best.pa.km, best.pb.km) > 0.6 || best.pa.pos === best.pb.pos) {
    return { coords: [a, b], km: haversineKm(a, b) * 1.2, lineEnd: null };
  }
  const coords = sliceBetween(best.coords, best.pa, best.pb);
  // End of the line in the direction of travel, used to name the "dirección"
  const lineEnd = best.pa.pos < best.pb.pos ? best.coords[best.coords.length - 1] : best.coords[0];
  return { coords, km: pathKm(coords), lineEnd };
}

interface Leg {
  line: string;
  from: StationFeature;
  to: StationFeature;
  coords: LngLat[];
  min: number;
  /** Average headway of the line (null = not in the dataset) */
  intervalo: number | null;
  wait: number;
  lineEnd: LngLat | null;
}

interface Plan {
  stA: StationFeature;
  stB: StationFeature;
  walkA: number;
  walkB: number;
  legs: Leg[];
  total: number;
}

export async function GET(request: NextRequest) {
  const sp = request.nextUrl.searchParams;
  const olng = parseFloat(sp.get("olng") ?? "");
  const olat = parseFloat(sp.get("olat") ?? "");
  const dlng = parseFloat(sp.get("dlng") ?? "");
  const dlat = parseFloat(sp.get("dlat") ?? "");

  if (!isFinite(olng) || !isFinite(olat) || !isFinite(dlng) || !isFinite(dlat)) {
    return NextResponse.json({ error: "Faltan parámetros" }, { status: 400 });
  }

  const ds = path.join(process.cwd(), "public", "datasets");
  const cfg = CFG;
  const origin: LngLat = [olng, olat];
  const dest: LngLat = [dlng, dlat];

  try {
    // Premetro ships in the subte format as line "P" (scripts/build-trenes.py),
    // so E <-> Premetro transfers come out of the same search
    const stations = [
      ...loadJson<{ features: StationFeature[] }>(path.join(ds, "subte", "estaciones_de_subte.geojson")).features,
      ...loadJson<{ features: StationFeature[] }>(path.join(ds, "premetro", "estaciones.geojson")).features,
    ].filter((f) => f.geometry?.type === "Point");
    const net = [
      ...loadJson<{ features: NetLineFeature[] }>(path.join(ds, "subte", "red_subte.geojson")).features,
      ...loadJson<{ features: NetLineFeature[] }>(path.join(ds, "premetro", "red.geojson")).features,
    ].filter((f) => f.geometry?.type === "LineString");

    const frec = frecuenciaSubte().porLinea;
    const lineFeatures = (line: string) => net.filter((f) => f.properties.nombre === `Linea ${line}`);
    const ride = (line: string, from: StationFeature, to: StationFeature): Leg => {
      const { coords, km, lineEnd } = rideGeometry(
        lineFeatures(line),
        from.geometry.coordinates,
        to.geometry.coordinates,
      );
      const intervalo = frec[line] ?? null;
      return {
        line,
        from,
        to,
        coords,
        lineEnd,
        min: Math.max(cfg.minRide, Math.round(km * cfg.rideMinPerKm)),
        intervalo,
        wait: esperaDe(intervalo, cfg.waitMin),
      };
    };

    // Try every combination of nearby boarding/alighting stations and keep the fastest
    let best: Plan | null = null;
    // Stations further than MAX_ACCESO_KM are not an option: better to walk or take something else
    const cerca = (p: LngLat) => kNearest(stations, p, CANDIDATES).filter((x) => x.km <= MAX_ACCESO_KM);
    for (const o of cerca(origin)) {
      for (const d of cerca(dest)) {
        if (o.st === d.st) continue;
        let legs: Leg[];
        const lA = lineLabel(o.st);
        const lB = lineLabel(d.st);
        if (lA === lB) {
          legs = [ride(lA, o.st, d.st)];
        } else {
          const t = findTransfer(stations, lA, lB);
          if (!t) continue;
          legs = [ride(lA, o.st, t.ta), ride(lB, t.tb, d.st)];
        }
        const walkA = walkMinEstimate(o.km);
        const walkB = walkMinEstimate(d.km);
        const total =
          walkA +
          walkB +
          legs.reduce((sum, l) => sum + l.min + l.wait, 0) +
          (legs.length - 1) * cfg.transferMin;
        if (!best || total < best.total) {
          best = { stA: o.st, stB: d.st, walkA, walkB, legs, total };
        }
      }
    }

    if (!best) {
      return NextResponse.json(
        { error: "No hay estaciones conectadas cerca del origen y destino" },
        { status: 404 },
      );
    }

    const { stA, stB, legs } = best;
    const icon = "🚇";
    const lineName = (line: string) => (line === "P" ? "el Premetro" : `la Línea ${line}`);
    const medioDe = (line: string) => (line === "P" ? "premetro" : "subte") as "premetro" | "subte";
    const colorOf = (line: string) => SUBTE_NET_COLORS[`Linea ${line}`] ?? "#00aeef";
    const onLine = (line: string) => stations.filter((st) => lineLabel(st) === line);
    const terminal = (leg: Leg): string | null => {
      if (!leg.lineEnd) return null;
      const t = kNearest(onLine(leg.line), leg.lineEnd, 1)[0];
      return t && t.km < 1 && t.st !== leg.from ? stationName(t.st) : null;
    };

    // Board/alight points are where the ride geometry starts/ends (on the track)
    const boardAt = legs[0].coords[0];
    const lastLeg = legs[legs.length - 1];
    const alightAt = lastLeg.coords[lastLeg.coords.length - 1];

    // Real street walks for the access, transfer and egress legs
    const [walkIn, walkOut, ...walkTransfers] = await Promise.all([
      footRoute(origin, boardAt),
      footRoute(alightAt, dest),
      ...legs.slice(1).map((leg, i) =>
        legs[i].to === leg.from
          ? Promise.resolve(null)
          : footRoute(legs[i].coords[legs[i].coords.length - 1], leg.coords[0]),
      ),
    ]);
    const walkA = walkIn?.min ?? best.walkA;
    const walkB = walkOut?.min ?? best.walkB;
    const total = best.total - best.walkA - best.walkB + walkA + walkB;
    if (total > caminarTodoMin(origin, dest)) {
      return NextResponse.json({ error: "Caminando se llega antes que en subte" }, { status: 404 });
    }

    const steps: Paso[] = [
      {
        icono: "🚶",
        tipo: "caminar",
        texto: `Caminá ${walkA} min hasta la estación ${stationName(stA)}`,
        duracion: walkA,
      },
    ];
    const features: RutaFeature[] = [walkFeature(walkIn?.coords ?? [origin, boardAt])];
    const stops: RutaFeature[] = [stopFeature(boardAt, "board", stationName(stA), colorOf(legs[0].line))];

    legs.forEach((leg, i) => {
      if (i > 0) {
        const prev = legs[i - 1];
        const prevEnd = prev.coords[prev.coords.length - 1];
        // Same physical station across lines/datasets, even if spelled differently
        const sameStation =
          prev.to === leg.from || stationName(prev.to).toLowerCase() === stationName(leg.from).toLowerCase();
        steps.push({
          icono: "🔄",
          tipo: "combinar",
          medio: medioDe(leg.line),
          parada: stationName(leg.from),
          linea: leg.line,
          color: colorOf(leg.line),
          texto: sameStation
            ? `Combiná con ${lineName(leg.line)} en ${stationName(leg.from)}`
            : `Caminá hasta la estación ${stationName(leg.from)} y combiná con ${lineName(leg.line)}`,
          duracion: cfg.transferMin,
        });
        if (!sameStation) {
          features.push(walkFeature(walkTransfers[i - 1]?.coords ?? [prevEnd, leg.coords[0]]));
        }
        // One marker per transfer: the two platforms are a few meters apart
        stops.push(
          stopFeature(
            prevEnd,
            "transfer",
            sameStation ? stationName(leg.from) : `${stationName(prev.to)} → ${stationName(leg.from)}`,
            colorOf(leg.line),
          ),
        );
      }
      const dir = terminal(leg);
      steps.push({
        icono: icon,
        tipo: "subir",
        medio: medioDe(leg.line),
        parada: stationName(leg.from),
        texto: `Tomá ${lineName(leg.line)} en ${stationName(leg.from)}${dir ? `, dirección ${dir}` : ""}${textoCada(leg.intervalo)}`,
        duracion: leg.min + leg.wait,
        linea: leg.line,
        color: colorOf(leg.line),
      });
      steps.push({
        icono: "⬇️",
        tipo: "bajar",
        medio: medioDe(leg.line),
        parada: stationName(leg.to),
        linea: leg.line,
        texto: `Bajá en ${stationName(leg.to)}`,
        duracion: 0,
        color: colorOf(leg.line),
      });
      features.push(lineFeature(leg.coords, { lineColor: colorOf(leg.line) }));
    });

    steps.push({ icono: "🚶", tipo: "caminar", texto: `Caminá ${walkB} min hasta el destino`, duracion: walkB });
    features.push(walkFeature(walkOut?.coords ?? [alightAt, dest]));
    stops.push(stopFeature(alightAt, "alight", stationName(stB), colorOf(lastLeg.line)));

    return NextResponse.json({
      steps,
      totalMin: total,
      stationA: stationName(stA),
      stationB: stationName(stB),
      lineA: legs[0].line,
      lineB: lastLeg.line,
      cadaMin: cadaMin(legs[0].intervalo),
      // Stops go last so they paint above the lines
      transitGeo: { type: "FeatureCollection", features: [...features, ...stops] },
    });
  } catch (err) {
    console.error("/api/ruta/estaciones", err);
    return NextResponse.json(
      { error: "Error al buscar estaciones" },
      { status: 500 },
    );
  }
}

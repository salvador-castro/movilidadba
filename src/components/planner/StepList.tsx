import type { PasoTransporte, WalkStep } from "@/lib/planner";

interface Fila {
  icono: string;
  texto: string;
  duracion: number;
  distancia?: string;
  linea?: string;
  color?: string;
}

function dirFromBearing(bearing: number): string {
  const dirs = ["norte", "noreste", "este", "sudeste", "sur", "suroeste", "oeste", "noroeste"];
  return dirs[Math.round(bearing / 45) % 8];
}

function maneuverIcon(type: string, modifier?: string): string {
  if (type === "depart") return "▶";
  if (type === "arrive") return "📍";
  if (modifier === "left" || modifier === "sharp left") return "↰";
  if (modifier === "slight left") return "↖";
  if (modifier === "right" || modifier === "sharp right") return "↱";
  if (modifier === "slight right") return "↗";
  return "↑";
}

function textoStep(maneuver: string, modifier?: string, name?: string, bearing?: number): string {
  const calle = name || "";
  switch (maneuver) {
    case "depart": {
      const dir = bearing !== undefined ? ` hacia el ${dirFromBearing(bearing)}` : "";
      return `Diríjase${dir}${calle ? ` por ${calle}` : ""}`;
    }
    case "arrive":
      return "Llegar al destino";
    case "roundabout":
    case "rotary":
      return `Ingresar a la rotonda${calle ? ` — ${calle}` : ""}`;
  }
  const mod = modifier ?? "";
  if (mod === "sharp left" || mod === "left") return `Gire a la izquierda${calle ? ` hacia ${calle}` : ""}`;
  if (mod === "slight left") return `Gire levemente a la izquierda${calle ? ` hacia ${calle}` : ""}`;
  if (mod === "sharp right" || mod === "right") return `Gire a la derecha${calle ? ` hacia ${calle}` : ""}`;
  if (mod === "slight right") return `Gire levemente a la derecha${calle ? ` hacia ${calle}` : ""}`;
  if (mod === "uturn") return "Dar vuelta";
  return calle ? `Continúe por ${calle}` : "Continuar";
}

function distStr(m: number): string {
  if (m < 50) return "";
  if (m < 1000) return `${Math.round(m)} m`;
  return `${(m / 1000).toFixed(2).replace(/\.?0+$/, "")} km`;
}

function filasCalle(steps: WalkStep[]): Fila[] {
  return steps
    .filter((s) => s.distance > 1 || s.maneuver === "arrive")
    .map((s) => ({
      icono: maneuverIcon(s.maneuver, s.modifier),
      texto: textoStep(s.maneuver, s.modifier, s.name, s.bearing),
      duracion: Math.round(s.duration / 60),
      distancia: distStr(s.distance),
    }));
}

export default function StepList({
  calle,
  transporte,
}: {
  calle?: WalkStep[];
  transporte?: PasoTransporte[];
}) {
  const filas: Fila[] = calle ? filasCalle(calle) : (transporte ?? []);
  if (!filas.length) {
    return <p className="text-xs text-muted">No hay indicaciones para este recorrido.</p>;
  }
  return (
    <ol className="flex flex-col gap-2">
      {filas.map((p, i) => (
        <li key={i} className="flex items-start gap-2">
          {p.linea && p.color ? (
            <span
              className="flex h-4 min-w-4 shrink-0 items-center justify-center rounded px-0.5 text-[10px] font-bold text-black"
              style={{ background: p.color }}
            >
              {p.linea}
            </span>
          ) : p.color ? (
            <span
              className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded text-[10px] leading-none"
              style={{ background: `${p.color}55` }}
            >
              {p.icono}
            </span>
          ) : (
            <span className="mt-0.5 shrink-0 text-sm leading-none text-muted">{p.icono}</span>
          )}
          <span className="flex-1 text-xs leading-snug text-ink">{p.texto}</span>
          {p.distancia ? (
            <span className="shrink-0 text-[10px] font-semibold text-muted">{p.distancia}</span>
          ) : p.duracion > 0 ? (
            <span className="shrink-0 text-[10px] font-semibold text-muted">{p.duracion} min</span>
          ) : null}
        </li>
      ))}
    </ol>
  );
}

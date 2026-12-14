/**
 * Paso a paso por calle (pie, bici, auto) a partir de los pasos de OSRM:
 * "En 300 m, girá a la derecha por Av. Corrientes".
 *
 * En OSRM la maniobra de un paso ocurre al EMPEZAR ese paso y su `distance`
 * es lo que se recorre DESPUÉS. Por eso la distancia del "En X m" es la
 * acumulada desde la maniobra anterior que se mostró.
 */
import type { WalkStep } from "./planner";

export type Maniobra =
  | "salida"
  | "llegada"
  | "recto"
  | "derecha"
  | "izquierda"
  | "leve-derecha"
  | "leve-izquierda"
  | "vuelta"
  | "rotonda";

export interface Instruccion {
  maniobra: Maniobra;
  texto: string;
}

const DIRS = ["norte", "noreste", "este", "sudeste", "sur", "sudoeste", "oeste", "noroeste"];
const ORDINALES = ["primera", "segunda", "tercera", "cuarta", "quinta", "sexta", "séptima", "octava"];

/** "300 m" (redondeado a 10 m) / "1,2 km" */
export function distanciaCorta(m: number): string {
  if (m < 1000) return `${Math.max(10, Math.round(m / 10) * 10)} m`;
  return `${(m / 1000).toFixed(1).replace(".", ",")} km`;
}

const mayuscula = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function maniobraDe(s: WalkStep): Maniobra {
  if (s.maneuver === "depart") return "salida";
  if (s.maneuver === "arrive") return "llegada";
  if (s.maneuver === "roundabout" || s.maneuver === "rotary") return "rotonda";
  switch (s.modifier) {
    case "right":
    case "sharp right":
      return "derecha";
    case "left":
    case "sharp left":
      return "izquierda";
    case "slight right":
      return "leve-derecha";
    case "slight left":
      return "leve-izquierda";
    case "uturn":
      return "vuelta";
    default:
      return "recto";
  }
}

function accion(s: WalkStep, m: Maniobra, calle: string): string {
  const por = calle ? ` por ${calle}` : "";
  const hacia = calle ? ` hacia ${calle}` : "";
  const bifurcacion = s.maneuver === "fork";
  switch (m) {
    case "salida": {
      const dir = s.bearing !== undefined ? ` hacia el ${DIRS[Math.round(s.bearing / 45) % 8]}` : "";
      return `salí${dir}${por}`;
    }
    case "llegada":
      return "llegás a destino";
    case "rotonda": {
      const ord = s.exit && s.exit <= ORDINALES.length ? ORDINALES[s.exit - 1] : null;
      return ord ? `en la rotonda, tomá la ${ord} salida${hacia}` : `entrá en la rotonda${hacia}`;
    }
    case "derecha":
      return `${s.modifier === "sharp right" ? "girá cerrado" : "girá"} a la derecha${por}`;
    case "izquierda":
      return `${s.modifier === "sharp left" ? "girá cerrado" : "girá"} a la izquierda${por}`;
    case "leve-derecha":
      return bifurcacion ? `mantenete a la derecha${por}` : `doblá levemente a la derecha${por}`;
    case "leve-izquierda":
      return bifurcacion ? `mantenete a la izquierda${por}` : `doblá levemente a la izquierda${por}`;
    case "vuelta":
      return `pegá la vuelta${por}`;
    case "recto":
      return calle ? `seguí por ${calle}` : "seguí derecho";
  }
}

export function instrucciones(steps: WalkStep[]): Instruccion[] {
  const out: Instruccion[] = [];
  let acumulado = 0;
  let calleActual = "";
  steps.forEach((s, i) => {
    const m = maniobraDe(s);
    const calle = s.name?.trim() ?? "";
    // Tramos ínfimos y "seguí por la misma calle" no aportan: su distancia se suma a la siguiente
    const redundante =
      i > 0 && m !== "llegada" && ((s.distance <= 1 && m !== "rotonda") || (m === "recto" && calle === calleActual));
    if (redundante || s.maneuver === "exit roundabout" || s.maneuver === "via") {
      acumulado += s.distance;
      return;
    }
    const en = i > 0 && acumulado >= 20 ? `En ${distanciaCorta(acumulado)}, ` : "";
    const texto = accion(s, m, calle);
    out.push({ maniobra: m, texto: en ? en + texto : mayuscula(texto) });
    acumulado = s.distance;
    if (calle) calleActual = calle;
  });
  return out;
}

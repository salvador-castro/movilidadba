"use client";

/**
 * Estado de los trenes del AMBA.
 *
 * No hay una fuente oficial abierta: la API Transporte del GCBA no expone
 * alertas de trenes (/trenes/serviceAlerts responde 404) y Trenes Argentinos
 * publica el estado solo en su app y su web. En vez de mostrar "Sin datos"
 * en cada línea, se lo dice una vez y se enlaza a la fuente oficial.
 */

const LINEAS: { label: string; color: string; operador: string }[] = [
  // Misma paleta que el mapa (scripts/build-trenes.py)
  { label: "Mitre", color: "#006eb6", operador: "Trenes Argentinos" },
  { label: "Sarmiento", color: "#00a651", operador: "Trenes Argentinos" },
  { label: "Roca", color: "#00aeef", operador: "Trenes Argentinos" },
  { label: "San Martín", color: "#e85d9a", operador: "Trenes Argentinos" },
  { label: "Belgrano Sur", color: "#8b6a3e", operador: "Trenes Argentinos" },
  { label: "Tren de la Costa", color: "#0d9488", operador: "Trenes Argentinos" },
  { label: "Belgrano Norte", color: "#c62828", operador: "Ferrovías" },
  { label: "Urquiza", color: "#6a1b9a", operador: "Metrovías" },
];

const ESTADO_OFICIAL = "https://www.argentina.gob.ar/transporte/trenes-argentinos";

export default function TrenStatus() {
  return (
    <div className="flex flex-col gap-2">
      <p className="text-[11px] leading-snug text-muted">
        Los operadores no publican el estado de los trenes en datos abiertos. Consultá demoras y
        cancelaciones en la fuente oficial:
      </p>
      <a
        href={ESTADO_OFICIAL}
        target="_blank"
        rel="noopener noreferrer"
        className="rounded-lg border border-accent/30 bg-accent/10 px-3 py-2 text-center text-xs font-medium text-ink transition hover:bg-accent/20"
      >
        Estado del servicio en Trenes Argentinos ↗
      </a>
      <div className="flex flex-wrap gap-1.5">
        {LINEAS.map((l) => (
          <span
            key={l.label}
            title={`Operada por ${l.operador}`}
            className="flex items-center gap-1.5 rounded-full border border-line bg-panel-soft px-2 py-0.5 text-[10px] text-ink"
          >
            <span className="h-2 w-2 rounded-full" style={{ background: l.color }} />
            {l.label}
          </span>
        ))}
      </div>
      <p className="text-[10px] text-muted">
        Belgrano Norte (Ferrovías) y Urquiza (Metrovías) informan en sus propios canales.
      </p>
    </div>
  );
}

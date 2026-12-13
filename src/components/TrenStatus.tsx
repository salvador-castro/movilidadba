"use client";

import { useEffect, useState } from "react";

interface Alerta {
  linea: string;
  titulo: string;
  detalle: string;
}

const LINEAS: { id: string; label: string; color: string }[] = [
  // Same palette as the map (scripts/build-trenes.py)
  { id: "Mitre", label: "Mitre", color: "#006eb6" },
  { id: "Sarmiento", label: "Sarmiento", color: "#00a651" },
  { id: "SanMartin", label: "San Martín", color: "#e85d9a" },
  { id: "BelgranoN", label: "Belgrano Norte", color: "#c62828" },
  { id: "BelgranoS", label: "Belgrano Sur", color: "#8b6a3e" },
  { id: "Roca", label: "Roca", color: "#00aeef" },
  { id: "Urquiza", label: "Urquiza", color: "#6a1b9a" },
  { id: "TrenDeLaCosta", label: "Tren de la Costa", color: "#0d9488" },
];

export default function TrenStatus() {
  const [alertas, setAlertas] = useState<Alerta[] | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    let activo = true;
    async function cargar() {
      try {
        const res = await fetch("/api/transporte/trenes");
        if (!res.ok) throw new Error();
        const data = await res.json();
        if (data.disponible === false) throw new Error();
        if (activo) setAlertas(data.lineas ?? []);
      } catch {
        if (activo) setError(true);
      }
    }
    cargar();
    const t = setInterval(cargar, 90000);
    return () => {
      activo = false;
      clearInterval(t);
    };
  }, []);

  const datos = error ? [] : alertas;

  if (!datos) {
    return <p className="text-xs text-muted">Cargando…</p>;
  }

  return (
    <div className="flex flex-col gap-1.5">
      {LINEAS.map((l) => {
        const alerta = datos.find(
          (a) =>
            a.linea === l.id ||
            a.linea.toLowerCase().replace(/\s/g, "") ===
              l.id.toLowerCase().replace(/\s/g, ""),
        );
        return (
          <div
            key={l.id}
            className="flex items-center gap-2 rounded-lg border border-line bg-panel-soft px-2 py-1.5"
            title={alerta?.titulo ?? "Servicio normal"}
          >
            <span
              className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-[9px] font-bold text-white"
              style={{ background: l.color }}
            >
              🚂
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[10px] font-semibold text-ink">
                {l.label}
              </span>
              <span
                className={`block text-[10px] ${
                  error ? "text-muted" : alerta ? "text-amber-400" : "text-emerald-400"
                }`}
              >
                {error ? "Sin datos" : alerta ? alerta.titulo : "Normal"}
              </span>
            </span>
          </div>
        );
      })}
    </div>
  );
}

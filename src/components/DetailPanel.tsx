"use client";

import { useEffect, useState } from "react";
import { SUBTE_COLORS } from "@/lib/layers";
import type { InfoPunto, SeleccionMapa } from "@/lib/types";

type EstadoInfo = { key: string; info: InfoPunto | null; error: boolean };

/** Ficha del punto (/api/info). Un vehículo en movimiento no tiene "lugar" fijo. */
function useInfoPunto(sel: SeleccionMapa) {
  const key = sel.kind === "colectivos" ? null : `${sel.lat.toFixed(5)},${sel.lng.toFixed(5)}`;
  const [estado, setEstado] = useState<EstadoInfo | null>(null);
  useEffect(() => {
    if (!key) return;
    const ctrl = new AbortController();
    const [lat, lng] = key.split(",");
    fetch(`/api/info?lat=${lat}&lng=${lng}`, { signal: ctrl.signal })
      .then(async (r) => {
        const body = (await r.json()) as InfoPunto & { error?: string };
        setEstado({ key, info: r.ok ? body : null, error: !r.ok });
      })
      .catch(() => {
        if (!ctrl.signal.aborted) setEstado({ key, info: null, error: true });
      });
    return () => ctrl.abort();
  }, [key]);
  if (!key) return null;
  return estado?.key === key ? estado : { key, info: null, error: false };
}

/** "CALLAO (Línea B)" → { nombre: "Callao", linea: "B" } */
function estacionSubte(s: string): { nombre: string; linea: string | null } {
  const m = s.match(/^(.*?)\s*\(L[ií]nea\s+(\w+)\)\s*$/i);
  const nombre = (m ? m[1] : s).toLowerCase().replace(/(^|[\s.-])(\p{L})/gu, (_, a: string, c: string) => a + c.toUpperCase());
  return { nombre, linea: m ? m[2].toUpperCase() : null };
}

function Dato({ label, value }: { label: string; value: string | null }) {
  if (!value) return null;
  return (
    <div className="rounded-xl border border-line bg-panel-soft px-3 py-2">
      <div className="text-[11px] uppercase tracking-wide text-muted">{label}</div>
      <div className="text-sm font-semibold text-ink">{value}</div>
    </div>
  );
}

function FichaPunto({ estado, titulo }: { estado: EstadoInfo; titulo: string }) {
  const { info, error } = estado;
  if (error) return <p className="mt-3 pl-2 text-xs text-muted">No pudimos cargar los datos de este lugar.</p>;
  if (!info)
    return (
      <div className="mt-3 flex items-center gap-2 pl-2 text-xs text-muted">
        <span className="block h-3 w-3 animate-spin-slow rounded-full border-2 border-line border-t-accent" />
        Buscando datos del lugar…
      </div>
    );
  const cp = info.cpa ?? info.codigoPostal;
  return (
    <div className="mt-3 flex flex-col gap-2.5 pl-2">
      <div className="grid grid-cols-2 gap-2">
        <Dato label="Barrio" value={info.barrio} />
        <Dato label="Comuna" value={info.comuna?.replace(/^Comuna\s+/i, "") ?? null} />
        <Dato label="Código postal" value={cp} />
        <Dato label="Dirección" value={info.direccion === titulo ? null : info.direccion} />
      </div>
      {info.subte.length > 0 && (
        <div>
          <div className="mb-1 text-[11px] uppercase tracking-wide text-muted">Subte cerca</div>
          <ul className="flex flex-col gap-1">
            {info.subte.map((s) => {
              const e = estacionSubte(s);
              return (
                <li key={s} className="flex items-center gap-2 text-xs text-ink">
                  {e.linea && (
                    <span
                      className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-[11px] font-bold text-black"
                      style={{ background: SUBTE_COLORS[e.linea] ?? "#8b91a3" }}
                    >
                      {e.linea}
                    </span>
                  )}
                  {e.nombre}
                </li>
              );
            })}
          </ul>
        </div>
      )}
      {info.tren.length > 0 && (
        <div>
          <div className="mb-1 text-[11px] uppercase tracking-wide text-muted">Tren cerca</div>
          <p className="text-xs text-ink">{info.tren.join(" · ")}</p>
        </div>
      )}
      {info.colectivos.length > 0 && (
        <div>
          <div className="mb-1 text-[11px] uppercase tracking-wide text-muted">
            Colectivos cerca ({info.colectivos.length})
          </div>
          <div className="flex flex-wrap gap-1">
            {info.colectivos.map((c) => (
              <span
                key={c}
                className="flex h-5 min-w-7 items-center justify-center rounded bg-[#ff7a00] px-1 text-[11px] font-bold text-black"
              >
                {c}
              </span>
            ))}
          </div>
        </div>
      )}
      {info.parcial && <p className="text-[11px] text-muted">Algunos datos no están disponibles ahora.</p>}
    </div>
  );
}

interface Props {
  sel: SeleccionMapa;
  canSave: boolean;
  onClose: () => void;
  onSave: (lng: number, lat: number, label: string) => void;
  /** Usa el punto como origen o destino del planificador. */
  onRuta: (accion: "desde" | "hasta") => void;
}

export default function DetailPanel({ sel, canSave, onClose, onSave, onRuta }: Props) {
  const ficha = useInfoPunto(sel);

  return (
    <div className="glass animate-fade-up pointer-events-auto scroll-thin absolute left-1/2 top-3 z-40 max-h-[55dvh] w-[min(94vw,380px)] -translate-x-1/2 overflow-y-auto rounded-2xl p-4 shadow-2xl md:bottom-5 md:top-auto md:z-20 md:max-h-[70vh] md:left-[392px] md:translate-x-0">
      <div
        className="absolute left-0 top-0 h-full w-1 rounded-l-2xl"
        style={{ background: sel.color }}
      />
      <div className="flex items-start justify-between gap-3 pl-2">
        <div className="min-w-0">
          <h3 className="truncate text-base font-semibold text-ink">
            {sel.title}
          </h3>
          {sel.subtitle && (
            <p className="mt-0.5 truncate text-sm text-muted">{sel.subtitle}</p>
          )}
        </div>
        <button
          onClick={onClose}
          aria-label="Cerrar"
          className="shrink-0 rounded-lg px-2 py-1 text-muted transition hover:bg-panel-soft hover:text-ink"
        >
          ✕
        </button>
      </div>

      {sel.rows.length > 0 && (
        <div className="mt-3 grid grid-cols-2 gap-2 pl-2">
          {sel.rows.map((r) => (
            <div
              key={r.label}
              className="rounded-xl border border-line bg-panel-soft px-3 py-2"
            >
              <div className="text-[11px] uppercase tracking-wide text-muted">
                {r.label}
              </div>
              <div className="text-sm font-semibold text-ink">{r.value}</div>
            </div>
          ))}
        </div>
      )}

      {ficha && <FichaPunto estado={ficha} titulo={sel.title} />}

      <div className="mt-3 flex gap-2 pl-2">
        <button
          type="button"
          onClick={() => onRuta("desde")}
          className="flex-1 rounded-xl border border-line bg-panel-soft py-2 text-center text-sm font-semibold text-ink transition hover:border-accent/40"
        >
          Desde aquí
        </button>
        <button
          type="button"
          onClick={() => onRuta("hasta")}
          className="flex-1 rounded-xl bg-accent/15 py-2 text-center text-sm font-semibold text-accent transition hover:bg-accent/25"
        >
          Hasta aquí
        </button>
        {canSave && sel.kind !== "favorito" && (
          <button
            onClick={() => onSave(sel.lng, sel.lat, sel.title)}
            className="rounded-xl border border-line bg-panel-soft px-3 py-2 text-sm font-semibold text-ink transition hover:border-accent/40"
            title="Guardar como favorito"
          >
            ⭐
          </button>
        )}
      </div>
    </div>
  );
}

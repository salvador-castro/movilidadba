"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Endpoint, LngLat } from "@/lib/planner";

export interface Sugerencia {
  label: string;
  display: string;
  desc: string;
}

async function fetchSugs(text: string): Promise<Sugerencia[]> {
  try {
    const res = await fetch(`/api/geocoder?sugerencias=${encodeURIComponent(text)}`);
    const data = (await res.json()) as { resultados?: Sugerencia[] };
    return data.resultados ?? [];
  } catch {
    return [];
  }
}

export async function geocodeAddr(addr: string): Promise<LngLat | null> {
  try {
    const res = await fetch(`/api/geocoder?direccion=${encodeURIComponent(addr)}`);
    const data = (await res.json()) as { lat?: number; lng?: number };
    if (!res.ok || typeof data.lat !== "number" || typeof data.lng !== "number") return null;
    return { lat: data.lat, lng: data.lng };
  } catch {
    return null;
  }
}

/**
 * Autocompletado con debounce. Solo busca cuando el usuario escribe (query),
 * así un cambio externo del texto (invertir A/B, link compartido) no abre la lista.
 */
export function useSugerencias() {
  const [items, setItems] = useState<Sugerencia[]>([]);
  const [show, setShow] = useState(false);
  const [active, setActive] = useState(-1);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const seq = useRef(0);

  const query = useCallback((text: string) => {
    if (timer.current) clearTimeout(timer.current);
    const id = ++seq.current;
    setActive(-1);
    if (text.trim().length < 3) {
      setItems([]);
      setShow(false);
      return;
    }
    timer.current = setTimeout(async () => {
      const r = await fetchSugs(text.trim());
      // Se cerró o se siguió escribiendo mientras viajaba el pedido
      if (id !== seq.current) return;
      setItems(r);
      setShow(r.length > 0);
    }, 300);
  }, []);

  const close = useCallback(() => {
    seq.current++;
    if (timer.current) clearTimeout(timer.current);
    setShow(false);
    setActive(-1);
  }, []);

  const reopen = useCallback(() => setShow(true), []);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  return { items, show: show && items.length > 0, active, setActive, query, close, reopen };
}

export type SugerenciasState = ReturnType<typeof useSugerencias>;

/** Flechas, Enter y Escape sobre la lista. Devuelve true si consumió la tecla. */
export function teclaSugerencias(
  e: React.KeyboardEvent,
  sug: SugerenciasState,
  onSelect: (s: Sugerencia) => void,
): boolean {
  if (!sug.show) return false;
  const n = sug.items.length;
  if (e.key === "ArrowDown") {
    sug.setActive((sug.active + 1) % n);
  } else if (e.key === "ArrowUp") {
    sug.setActive((sug.active - 1 + n) % n);
  } else if (e.key === "Enter" && sug.active >= 0) {
    onSelect(sug.items[sug.active]);
  } else if (e.key === "Escape") {
    sug.close();
  } else {
    return false;
  }
  e.preventDefault();
  return true;
}

export function SugDropdown({
  items,
  active = -1,
  onSelect,
}: {
  items: Sugerencia[];
  active?: number;
  onSelect: (s: Sugerencia) => void;
}) {
  if (!items.length) return null;
  return (
    <ul
      role="listbox"
      className="absolute left-0 right-0 top-full z-50 mt-1 overflow-hidden rounded-xl border border-line bg-panel-soft shadow-xl"
    >
      {items.map((s, i) => (
        <li key={`${s.label}-${i}`} role="option" aria-selected={i === active}>
          <button
            type="button"
            onMouseDown={(e) => {
              e.preventDefault();
              onSelect(s);
            }}
            className={`w-full px-3 py-2 text-left transition hover:bg-accent/10 ${
              i === active ? "bg-accent/10" : ""
            }`}
          >
            <span className="block text-sm font-medium text-ink">{s.display}</span>
            <span className="block text-xs text-muted">{s.desc}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

function Spinner() {
  return (
    <span className="block h-4 w-4 animate-spin-slow rounded-full border-2 border-line border-t-accent" />
  );
}

interface Props {
  value: Endpoint;
  onChange: (e: Endpoint) => void;
  marker: "A" | "B";
  placeholder: string;
  notFoundMsg: string;
  onError: (msg: string | null) => void;
  /** Se llama cuando el texto se resolvió a coordenadas. */
  onResolved?: (c: LngLat) => void;
}

/** Campo de origen o destino con autocompletado y geocodificación. */
export default function AddressInput({
  value,
  onChange,
  marker,
  placeholder,
  notFoundMsg,
  onError,
  onResolved,
}: Props) {
  const sug = useSugerencias();
  const [geocoding, setGeocoding] = useState(false);
  // Una respuesta vieja del geocoder no pisa una búsqueda nueva
  const seq = useRef(0);

  async function geocodear(text: string) {
    const id = ++seq.current;
    setGeocoding(true);
    onError(null);
    const coords = await geocodeAddr(text);
    if (id !== seq.current) return;
    setGeocoding(false);
    if (coords) {
      onChange({ text, coords });
      onResolved?.(coords);
    } else {
      onError(notFoundMsg);
    }
  }

  function seleccionar(s: Sugerencia) {
    sug.close();
    onChange({ text: s.label, coords: null });
    geocodear(s.label);
  }

  return (
    <div className="relative">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!value.text.trim() || geocoding) return;
          sug.close();
          geocodear(value.text.trim());
        }}
      >
        <span
          aria-hidden="true"
          className={`absolute left-2.5 top-1/2 flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded-full text-[10px] font-bold ${
            marker === "A" ? "bg-emerald-400 text-black" : "bg-rose-400 text-black"
          }`}
        >
          {marker}
        </span>
        <input
          value={value.text}
          onChange={(e) => {
            seq.current++;
            setGeocoding(false);
            onChange({ text: e.target.value, coords: null });
            sug.query(e.target.value);
          }}
          onKeyDown={(e) => teclaSugerencias(e, sug, seleccionar)}
          onFocus={() => sug.items.length > 0 && !value.coords && sug.reopen()}
          onBlur={() => setTimeout(sug.close, 150)}
          placeholder={placeholder}
          aria-label={placeholder}
          autoComplete="off"
          className={`w-full rounded-xl border py-2.5 pl-10 pr-10 text-sm text-ink outline-none placeholder:text-muted focus:border-accent ${
            value.coords ? "border-accent/50 bg-accent/10" : "border-line bg-panel-soft"
          }`}
        />
        <button
          type="submit"
          aria-label={`Buscar ${marker === "A" ? "origen" : "destino"}`}
          className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded-lg px-2 py-1 text-muted transition hover:text-accent"
        >
          {geocoding ? <Spinner /> : value.coords ? <span className="text-accent">✓</span> : "🔍"}
        </button>
      </form>
      {sug.show && <SugDropdown items={sug.items} active={sug.active} onSelect={seleccionar} />}
    </div>
  );
}

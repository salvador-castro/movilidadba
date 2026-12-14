"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Endpoint, LngLat } from "@/lib/planner";
import type { Favorito } from "@/lib/types";
import { IconDireccion, IconEsquina, IconLugar } from "./icons";

export type TipoSugerencia = "direccion" | "esquina" | "calle" | "lugar" | "ubicacion" | "favorito";

export interface Sugerencia {
  label: string;
  display: string;
  desc: string;
  tipo?: TipoSugerencia;
  /** Ya resuelta (favoritos): no hace falta geocodificar */
  coords?: LngLat;
  /** Lugar de EPOK: se resuelve con /api/geocoder?lugar= */
  lugarId?: string;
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

export async function geocodeAddr(addr: string, lugarId?: string): Promise<LngLat | null> {
  try {
    const res = await fetch(
      lugarId
        ? `/api/geocoder?lugar=${encodeURIComponent(lugarId)}`
        : `/api/geocoder?direccion=${encodeURIComponent(addr)}`,
    );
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
      if (r.length > 0) setShow(true);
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

  return { items, open: show, show: show && items.length > 0, active, setActive, query, close, reopen };
}

export type SugerenciasState = ReturnType<typeof useSugerencias>;

/** Flechas, Enter y Escape sobre la lista. Devuelve true si consumió la tecla. */
export function teclaSugerencias(
  e: React.KeyboardEvent,
  sug: SugerenciasState,
  items: Sugerencia[],
  onSelect: (s: Sugerencia) => void,
): boolean {
  if (!sug.open || !items.length) return false;
  const n = items.length;
  if (e.key === "ArrowDown") {
    sug.setActive((sug.active + 1) % n);
  } else if (e.key === "ArrowUp") {
    sug.setActive((sug.active - 1 + n) % n);
  } else if (e.key === "Enter" && sug.active >= 0 && sug.active < n) {
    onSelect(items[sug.active]);
  } else if (e.key === "Escape") {
    sug.close();
  } else {
    return false;
  }
  e.preventDefault();
  return true;
}

const TIPO_ICONO: Record<TipoSugerencia, React.ReactNode> = {
  ubicacion: "📍",
  favorito: "⭐",
  direccion: <IconDireccion className="h-4 w-4" />,
  calle: <IconDireccion className="h-4 w-4" />,
  esquina: <IconEsquina className="h-4 w-4" />,
  lugar: <IconLugar className="h-4 w-4" />,
};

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
            <span className="flex items-center gap-2">
              {s.tipo && (
                <span aria-hidden="true" className="flex w-4 shrink-0 justify-center text-sm text-muted">
                  {TIPO_ICONO[s.tipo]}
                </span>
              )}
              <span className="min-w-0">
                <span className="block truncate text-sm font-medium text-ink">{s.display}</span>
                {s.desc && <span className="block truncate text-xs text-muted">{s.desc}</span>}
              </span>
            </span>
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
  /** "Mis domicilios", ofrecidos como accesos rápidos */
  favoritos?: Favorito[];
}

const MI_UBICACION: Sugerencia = {
  label: "Mi ubicación",
  display: "Mi ubicación",
  desc: "Usar la ubicación de este dispositivo",
  tipo: "ubicacion",
};

const norm = (t: string) =>
  t
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

/** Accesos rápidos: con el campo vacío, Mi ubicación y todos los favoritos; al tipear, los favoritos que coinciden. */
function accesosRapidos(texto: string, favoritos: Favorito[]): Sugerencia[] {
  const favs: Sugerencia[] = favoritos.map((f) => ({
    label: f.label,
    display: f.label,
    desc: f.address ?? "Mis domicilios",
    tipo: "favorito",
    coords: { lng: f.lng, lat: f.lat },
  }));
  const q = norm(texto.trim());
  if (!q) return [MI_UBICACION, ...favs];
  return favs.filter((f) => norm(`${f.display} ${f.desc}`).includes(q)).slice(0, 3);
}

function obtenerUbicacion(): Promise<LngLat> {
  return new Promise((resolve, reject) => {
    if (!("geolocation" in navigator)) {
      reject(new Error("sin geolocalización"));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lng: p.coords.longitude, lat: p.coords.latitude }),
      reject,
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 },
    );
  });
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
  favoritos = [],
}: Props) {
  const sug = useSugerencias();
  const [geocoding, setGeocoding] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  // Una respuesta vieja del geocoder no pisa una búsqueda nueva
  const seq = useRef(0);

  async function geocodear(text: string, lugarId?: string) {
    const id = ++seq.current;
    setGeocoding(true);
    onError(null);
    const coords = await geocodeAddr(text, lugarId);
    if (id !== seq.current) return;
    setGeocoding(false);
    if (coords) {
      onChange({ text, coords });
      onResolved?.(coords);
    } else {
      onError(notFoundMsg);
    }
  }

  async function seleccionar(s: Sugerencia) {
    sug.close();
    if (s.tipo === "ubicacion") {
      const id = ++seq.current;
      setGeocoding(true);
      onError(null);
      onChange({ text: "Mi ubicación", coords: null });
      try {
        const coords = await obtenerUbicacion();
        if (id !== seq.current) return;
        onChange({ text: "Mi ubicación", coords });
        onResolved?.(coords);
      } catch {
        if (id !== seq.current) return;
        onChange({ text: "", coords: null });
        onError("No pudimos obtener tu ubicación. Revisá los permisos del navegador.");
      } finally {
        if (id === seq.current) setGeocoding(false);
      }
      return;
    }
    if (s.coords) {
      seq.current++;
      setGeocoding(false);
      onError(null);
      onChange({ text: s.label, coords: s.coords });
      onResolved?.(s.coords);
      return;
    }
    if (s.tipo === "calle") {
      // Sin altura no se puede ubicar: se completa el nombre y se sigue tipeando
      const text = `${s.display} `;
      onChange({ text, coords: null });
      inputRef.current?.focus();
      return;
    }
    onChange({ text: s.label, coords: null });
    geocodear(s.label, s.lugarId);
  }

  const lista = value.coords ? [] : [...accesosRapidos(value.text, favoritos), ...sug.items];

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
          ref={inputRef}
          value={value.text}
          onChange={(e) => {
            seq.current++;
            setGeocoding(false);
            onChange({ text: e.target.value, coords: null });
            sug.query(e.target.value);
            sug.reopen();
          }}
          onKeyDown={(e) => teclaSugerencias(e, sug, lista, seleccionar)}
          onFocus={() => !value.coords && sug.reopen()}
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
      {sug.open && <SugDropdown items={lista} active={sug.active} onSelect={seleccionar} />}
    </div>
  );
}

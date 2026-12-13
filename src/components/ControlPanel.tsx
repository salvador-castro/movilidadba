"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { LAYERS } from "@/lib/layers";
import type { Favorito, LayerKey, LayerVisibility } from "@/lib/types";
import SubteStatus from "./SubteStatus";
import TrenStatus from "./TrenStatus";

type RouteGeometry = { type: "LineString"; coordinates: [number, number][] };

interface WalkStep {
  name: string;
  maneuver: string;
  modifier?: string;
  bearing?: number;
  distance: number;
  duration: number;
}

interface Props {
  visibility: LayerVisibility;
  onToggle: (key: LayerKey) => void;
  colectivosFiltro: string;
  onColectivosFiltro: (v: string) => void;
  userEmail: string | null;
  favoritos: Favorito[];
  onSearch: (direccion: string) => Promise<{ ok: boolean; message?: string }>;
  onFlyTo: (lng: number, lat: number, zoom?: number) => void;
  onDeleteFav: (id: string) => Promise<boolean>;
  onStartPlacing: () => void;
  onSignOut: () => void;
  searchResult: { lng: number; lat: number; label: string } | null;
  onClearSearch: () => void;
  onRouteGeo: (geo: RouteGeometry | null) => void;
  onSetRoutePoints: (
    pts: { a: { lng: number; lat: number } | null; b: { lng: number; lat: number } | null } | null,
  ) => void;
  onSetRouteColor: (color: string) => void;
  onSetTransitGeo: (geo: TransitGeo | null) => void;
}

interface ColectivoOpcion {
  recorrido: string;
  linea: string;
  ramal: string;
  destino: string;
  subida: string;
  bajada: string;
  totalMin: number;
}

type TransitGeo = {
  type: "FeatureCollection";
  features: {
    type: "Feature";
    geometry:
      | { type: "LineString"; coordinates: [number, number][] }
      | { type: "Point"; coordinates: [number, number] };
    properties: Record<string, unknown>;
  }[];
};

const MODOS_TRANSITO: {
  id: string;
  emoji: string;
  label: string;
  layerKey: LayerKey | null;
  calcMin: (distKm: number, walkMin: number) => number;
}[] = [
  {
    id: "walking", emoji: "🚶", label: "Caminando", layerKey: null,
    calcMin: (_distKm, walkMin) => walkMin,
  },
  {
    id: "bicicleta", emoji: "🚲", label: "Bicicleta", layerKey: null,
    calcMin: (distKm) => Math.max(3, Math.round(distKm * 4)),
  },
  {
    id: "subte", emoji: "🚇", label: "Subte", layerKey: "subte",
    calcMin: (distKm) => Math.max(12, Math.round(distKm * 1.8 + 10)),
  },
  {
    id: "tren", emoji: "🚂", label: "Tren", layerKey: "trenes",
    calcMin: (distKm) => Math.max(20, Math.round(distKm * 1.2 + 15)),
  },
  {
    id: "colectivo", emoji: "🚌", label: "Colectivo", layerKey: "colectivos",
    calcMin: (distKm) => Math.max(8, Math.round(distKm * 4 + 5)),
  },
];

/** Distancia en km entre dos puntos (fórmula de haversine). */
function distanciaKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6371;
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

interface Sugerencia { label: string; display: string; desc: string }

async function fetchSugs(text: string): Promise<Sugerencia[]> {
  if (text.length < 3) return [];
  try {
    const res = await fetch(`/api/geocoder?sugerencias=${encodeURIComponent(text)}`);
    const data = await res.json() as { resultados?: Sugerencia[] };
    return data.resultados ?? [];
  } catch {
    return [];
  }
}

async function geocodeAddr(addr: string): Promise<{ lat: number; lng: number } | null> {
  try {
    const res = await fetch(`/api/geocoder?direccion=${encodeURIComponent(addr)}`);
    const data = await res.json() as { lat?: number; lng?: number };
    if (!res.ok || !data.lat) return null;
    return { lat: data.lat, lng: data.lng! };
  } catch {
    return null;
  }
}

function useSugerencias(text: string) {
  const [fetched, setFetched] = useState<Sugerencia[]>([]);
  const [show, setShow] = useState(false);
  const lockedRef = useRef(false);
  const hideGen = useRef(0);

  useEffect(() => {
    if (lockedRef.current) {
      lockedRef.current = false;
      return;
    }
    if (text.length < 3) return;
    const gen = hideGen.current;
    const t = setTimeout(async () => {
      const results = await fetchSugs(text);
      // Closed (submit/select) while the request was in flight: don't reopen
      if (gen !== hideGen.current) return;
      setFetched(results);
      if (results.length > 0) setShow(true);
    }, 300);
    return () => clearTimeout(t);
  }, [text]);

  function lock() {
    lockedRef.current = true;
    setFetched([]);
  }

  function setShowSafe(v: boolean) {
    if (!v) hideGen.current++;
    setShow(v);
  }

  // Derivado en el render (sin setState dentro del efecto)
  const items = text.length < 3 ? [] : fetched;

  return { items, show, setShow: setShowSafe, lock };
}

function SugDropdown({ items, onSelect }: { items: Sugerencia[]; onSelect: (s: string) => void }) {
  if (!items.length) return null;
  return (
    <ul className="absolute left-0 right-0 top-full z-50 mt-1 overflow-hidden rounded-xl border border-line bg-panel-soft shadow-xl">
      {items.map((s, i) => (
        <li key={i}>
          <button
            onMouseDown={(e) => { e.preventDefault(); onSelect(s.label); }}
            className="w-full px-3 py-2 text-left transition hover:bg-accent/10"
          >
            <span className="block text-sm font-medium text-ink">{s.display}</span>
            <span className="block text-xs text-muted">{s.desc}</span>
          </button>
        </li>
      ))}
    </ul>
  );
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

interface Paso {
  icono: string;
  texto: string;
  duracion: number;
  distancia?: string;
  /** Subte line letter, shown as a colored badge */
  linea?: string;
  color?: string;
}

function generarPasos(
  modoId: string,
  distKm: number,
  walkMin: number,
  walkSteps: WalkStep[],
): Paso[] {
  if (modoId === "walking" || modoId === "bicicleta") {
    return walkSteps
      .filter((s) => s.distance > 1 || s.maneuver === "arrive")
      .map((s) => ({
        icono: maneuverIcon(s.maneuver, s.modifier),
        texto: textoStep(s.maneuver, s.modifier, s.name, s.bearing),
        duracion: Math.round(s.duration / 60),
        distancia: distStr(s.distance),
      }));
  }

  const walkToStation = Math.max(2, Math.round(walkMin * 0.35));
  const walkFromStation = Math.max(2, Math.round(walkMin * 0.2));
  const emoji = modoId === "subte" ? "🚇" : modoId === "tren" ? "🚂" : "🚌";
  const label = modoId === "subte" ? "Subte" : modoId === "tren" ? "Tren" : "Colectivo";
  const transitMin =
    modoId === "subte"
      ? Math.max(5, Math.round(distKm * 1.8))
      : modoId === "tren"
        ? Math.max(8, Math.round(distKm * 1.2))
        : Math.max(3, Math.round(distKm * 4));

  return [
    { icono: "🚶", texto: `Caminar ~${walkToStation} min hasta la parada`, duracion: walkToStation },
    { icono: emoji, texto: `Tomar el ${label} (~${transitMin} min)`, duracion: transitMin },
    { icono: "🚶", texto: `Caminar ~${walkFromStation} min hasta el destino`, duracion: walkFromStation },
  ];
}

export default function ControlPanel({
  visibility,
  onToggle,
  colectivosFiltro,
  onColectivosFiltro,
  userEmail,
  favoritos,
  onSearch,
  onFlyTo,
  onDeleteFav,
  onStartPlacing,
  onSignOut,
  searchResult,
  onClearSearch,
  onRouteGeo,
  onSetRoutePoints,
  onSetRouteColor,
  onSetTransitGeo,
}: Props) {
  const [abierto, setAbierto] = useState(true);
  const [capasAbiertas, setCapasAbiertas] = useState(false);
  const [subteAbierto, setSubteAbierto] = useState(false);
  const [trenAbierto, setTrenAbierto] = useState(false);
  // Borrado de favoritos en dos pasos (no hay hover en pantallas táctiles)
  const [favABorrar, setFavABorrar] = useState<string | null>(null);
  const [favError, setFavError] = useState<string | null>(null);

  // "¿Eliminar?" se desarma solo a los 3 s: en Safari iOS los botones no toman
  // foco al tocarlos, así que el onBlur no alcanza.
  useEffect(() => {
    if (!favABorrar) return;
    const t = setTimeout(() => setFavABorrar(null), 3000);
    return () => clearTimeout(t);
  }, [favABorrar]);

  async function borrarFavorito(id: string) {
    if (favABorrar !== id) {
      setFavABorrar(id);
      setFavError(null);
      return;
    }
    setFavABorrar(null);
    const ok = await onDeleteFav(id);
    if (!ok) setFavError("No se pudo eliminar el domicilio. Probá de nuevo.");
  }

  // Main search
  const [busqueda, setBusqueda] = useState("");
  const [buscando, setBuscando] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const sugSearch = useSugerencias(busqueda);

  // Route planner
  const [textA, setTextA] = useState("");
  const [coordsA, setCoordsA] = useState<{ lat: number; lng: number } | null>(null);
  const [textB, setTextB] = useState("");
  const [coordsB, setCoordsB] = useState<{ lat: number; lng: number } | null>(null);
  const [geocodingA, setGeocodingA] = useState(false);
  const [geocodingB, setGeocodingB] = useState(false);
  const [calculando, setCalculando] = useState(false);
  const [routeErr, setRouteErr] = useState<string | null>(null);
  const [modoSel, setModoSel] = useState<string | null>(null);
  const [modosResult, setModosResult] = useState<
    { id: string; emoji: string; label: string; minutos: number; layerKey: LayerKey | null }[] | null
  >(null);
  const [routeInfo, setRouteInfo] = useState<{
    distKm: number;
    walkMin: number;
    steps: WalkStep[];
  } | null>(null);
  const [transitSteps, setTransitSteps] = useState<Paso[] | null>(null);
  // Steps + map geometry precomputed per mode while calculating options
  const [planes, setPlanes] = useState<Record<string, { steps: Paso[]; geo: TransitGeo | null }>>({});
  const [fetchingTransit, setFetchingTransit] = useState(false);
  // Walking route is only drawn once "Caminando" is picked
  const [walkGeo, setWalkGeo] = useState<RouteGeometry | null>(null);
  const [colectivoOps, setColectivoOps] = useState<ColectivoOpcion[] | null>(null);
  const [colectivoSel, setColectivoSel] = useState<string | null>(null);
  const sugA = useSugerencias(textA);
  const sugB = useSugerencias(textB);
  // Cada cálculo recibe un id; las respuestas de cálculos viejos se descartan
  // y sus requests se cancelan (antes un recálculo se perdía si había otro en vuelo).
  const calcSeq = useRef(0);
  const calcAbort = useRef<AbortController | null>(null);
  const colectivoSeq = useRef(0);
  // Secuencia por campo: una respuesta vieja del geocoder no pisa una búsqueda nueva
  const geoSeqA = useRef(0);
  const geoSeqB = useRef(0);

  /** Cancela cálculos en vuelo y borra resultados y geometrías del mapa. */
  function limpiarResultados() {
    calcSeq.current++;
    colectivoSeq.current++;
    calcAbort.current?.abort();
    calcAbort.current = null;
    setCalculando(false);
    setModosResult(null);
    setModoSel(null);
    setRouteInfo(null);
    setTransitSteps(null);
    setPlanes({});
    setWalkGeo(null);
    setColectivoOps(null);
    setColectivoSel(null);
    setFetchingTransit(false);
    onRouteGeo(null);
    onSetRouteColor("#00d4ff");
    onSetTransitGeo(null);
  }

  // Warm the server-side alerts cache so the status panel opens instantly
  useEffect(() => {
    fetch("/api/transporte/subte").catch(() => {});
  }, []);

  async function buscar(e: React.FormEvent) {
    e.preventDefault();
    if (!busqueda.trim() || buscando) return;
    setBuscando(true);
    setMsg(null);
    const r = await onSearch(busqueda.trim());
    setBuscando(false);
    sugSearch.setShow(false);
    if (!r.ok) setMsg(r.message ?? "No se encontró la dirección.");
  }

  async function seleccionarSugSearch(s: string) {
    setBusqueda(s);
    sugSearch.lock();
    sugSearch.setShow(false);
    setBuscando(true);
    setMsg(null);
    const r = await onSearch(s);
    setBuscando(false);
    if (!r.ok) setMsg(r.message ?? "No se encontró la dirección.");
  }

  async function geocodearA(text: string) {
    const id = ++geoSeqA.current;
    setGeocodingA(true);
    setRouteErr(null);
    const coords = await geocodeAddr(text);
    if (id !== geoSeqA.current) return;
    setGeocodingA(false);
    if (coords) {
      setCoordsA(coords);
      // With both ends set the map frames the whole trip instead
      if (!coordsB) onFlyTo(coords.lng, coords.lat);
    } else {
      setRouteErr("No se encontró la dirección de origen.");
    }
  }

  async function geocodearB(text: string) {
    const id = ++geoSeqB.current;
    setGeocodingB(true);
    setRouteErr(null);
    const coords = await geocodeAddr(text);
    if (id !== geoSeqB.current) return;
    setGeocodingB(false);
    if (coords) {
      setCoordsB(coords);
      // With both ends set the map frames the whole trip instead
      if (!coordsA) onFlyTo(coords.lng, coords.lat);
    } else {
      setRouteErr("No se encontró la dirección de destino.");
    }
  }

  async function submitA(e: React.FormEvent) {
    e.preventDefault();
    if (!textA.trim() || geocodingA) return;
    sugA.setShow(false);
    await geocodearA(textA.trim());
  }

  async function submitB(e: React.FormEvent) {
    e.preventDefault();
    if (!textB.trim() || geocodingB) return;
    sugB.setShow(false);
    await geocodearB(textB.trim());
  }

  function swapAB() {
    const newA = coordsB;
    const newB = coordsA;
    setTextA(textB);
    setTextB(textA);
    setCoordsA(newA);
    setCoordsB(newB);
    sugA.lock();
    sugB.lock();
    limpiarResultados();
  }

  // Keep calcularOpciones in a ref so the useEffect below always calls the latest version
  const calcularOpcionesRef = useRef<() => void>(() => {});
  useEffect(() => {
    calcularOpcionesRef.current = async function calcularOpciones() {
      if (!coordsA || !coordsB) return;
      limpiarResultados();
      const id = calcSeq.current;
      const ctrl = new AbortController();
      calcAbort.current = ctrl;
      setCalculando(true);
      setRouteErr(null);
      const q = `olng=${coordsA.lng}&olat=${coordsA.lat}&dlng=${coordsB.lng}&dlat=${coordsB.lat}`;
      const getJson = async <T,>(url: string): Promise<T | null> => {
        try {
          const r = await fetch(url, { signal: ctrl.signal });
          return r.ok ? ((await r.json()) as T) : null;
        } catch {
          return null;
        }
      };
      try {
        type RouteRes = {
          geometry?: RouteGeometry;
          distance?: number;
          duration?: number;
          steps?: WalkStep[];
          error?: string;
        };
        type EstRes = { steps?: Paso[]; totalMin?: number; transitGeo?: TransitGeo };
        // All modes in parallel so card times match the step-by-step and selecting is instant
        // La caminata se pide aparte para conservar el mensaje de error de la API
        const pedirCaminata = async (): Promise<{ ok: boolean; body: RouteRes | null }> => {
          try {
            const r = await fetch(`/api/ruta?${q}&mode=foot`, { signal: ctrl.signal });
            const body = (await r.json().catch(() => null)) as RouteRes | null;
            return { ok: r.ok, body };
          } catch {
            return { ok: false, body: null };
          }
        };
        const [caminata, bici, subte, tren, colectivo] = await Promise.all([
          pedirCaminata(),
          // USIG's bike router is flaky; fall back to the OSRM bike profile
          getJson<RouteRes>(`/api/ruta/bici?${q}`).then(
            (r) => r ?? getJson<RouteRes>(`/api/ruta?${q}&mode=bike`),
          ),
          getJson<EstRes>(`/api/ruta/estaciones?${q}`),
          getJson<EstRes>(`/api/ruta/tren?${q}`),
          getJson<{ opciones?: ColectivoOpcion[] }>(`/api/ruta/colectivo?${q}`),
        ]);
        // Otro cálculo (o una edición del origen/destino) reemplazó a este
        if (id !== calcSeq.current) return;
        const data = caminata.ok ? caminata.body : null;
        const errorCaminata = caminata.body?.error;
        {
          // Si la caminata falla, los demás modos siguen siendo válidos: se
          // estima distancia/tiempo en línea recta para las heurísticas.
          const walkOk = !!data?.geometry;
          if (walkOk) setWalkGeo(data!.geometry!);
          const distKm = walkOk
            ? (data!.distance ?? 0) / 1000
            : distanciaKm(coordsA, coordsB) * 1.25;
          const walkMin = walkOk
            ? Math.round((data!.duration ?? 0) / 60)
            : Math.round((distKm / 5) * 60);
          const steps = walkOk ? data!.steps ?? [] : [];
          setRouteInfo({ distKm, walkMin, steps });

          const nuevos: Record<string, { steps: Paso[]; geo: TransitGeo | null }> = {};
          const minutos: Record<string, number> = {};
          if (bici?.geometry) {
            nuevos.bicicleta = {
              steps: (bici.steps ?? [])
                .filter((s) => s.distance > 1 || s.maneuver === "arrive")
                .map((s) => ({
                  icono: maneuverIcon(s.maneuver, s.modifier),
                  texto: textoStep(s.maneuver, s.modifier, s.name, s.bearing),
                  duracion: Math.round(s.duration / 60),
                  distancia: distStr(s.distance),
                })),
              geo: {
                type: "FeatureCollection",
                features: [{ type: "Feature", geometry: bici.geometry, properties: { lineColor: "#22c55e" } }],
              },
            };
            if (bici.duration) minutos.bicicleta = Math.max(1, Math.round(bici.duration / 60));
          }
          for (const [id, r] of [["subte", subte], ["tren", tren]] as const) {
            if (r?.steps && r.totalMin) {
              nuevos[id] = { steps: r.steps, geo: r.transitGeo ?? null };
              minutos[id] = r.totalMin;
            }
          }
          setPlanes(nuevos);
          const ops = colectivo?.opciones ?? [];
          setColectivoOps(ops);
          if (ops.length) minutos.colectivo = ops[0].totalMin;

          // Modos sin ruta real no se ofrecen (la bici ya no cae en los pasos de caminata)
          const sinRuta = new Set([
            !walkOk && "walking",
            !nuevos.bicicleta && "bicicleta",
            !subte && "subte",
            !tren && "tren",
            !ops.length && "colectivo",
          ]);
          const modos = MODOS_TRANSITO.filter((m) => !sinRuta.has(m.id)).map((m) => ({
            id: m.id,
            emoji: m.emoji,
            label: m.label,
            layerKey: m.layerKey,
            minutos: minutos[m.id] ?? m.calcMin(distKm, walkMin),
          })).sort((a, b) => a.minutos - b.minutos);
          if (modos.length) setModosResult(modos);
          else setRouteErr(errorCaminata ?? "No se pudo calcular la ruta.");
        }
      } catch {
        if (id === calcSeq.current) setRouteErr("Error de conexión al calcular la ruta.");
      } finally {
        if (id === calcSeq.current) {
          setCalculando(false);
          calcAbort.current = null;
        }
      }
    };
  });

  // Sync map markers and auto-calculate route when both coords change
  useEffect(() => {
    onSetRoutePoints(
      coordsA || coordsB
        ? { a: coordsA ?? null, b: coordsB ?? null }
        : null,
    );
    if (coordsA && coordsB) {
      calcularOpcionesRef.current();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [coordsA, coordsB]);

  const MODO_COLORS: Record<string, string> = {
    walking: "#e91e63",
    bicicleta: "#22c55e",
    subte: "#00aeef",
    colectivo: "#ff7a00",
    tren: "#2dd4bf",
  };

  function seleccionarModo(modo: { id: string; layerKey: LayerKey | null }) {
    // Una línea de colectivo pedida antes no debe pisar el modo recién elegido
    colectivoSeq.current++;
    setFetchingTransit(false);
    setModoSel(modo.id);
    setTransitSteps(null);
    setColectivoSel(null);
    onSetRouteColor(MODO_COLORS[modo.id] ?? "#00d4ff");
    onSetTransitGeo(null);
    onRouteGeo(modo.id === "walking" ? walkGeo : null);

    const plan = planes[modo.id];
    if (plan) {
      setTransitSteps(plan.steps);
      if (plan.geo) onSetTransitGeo(plan.geo);
    }
    // Colectivo: nothing is drawn until a specific line is picked from the list
  }

  async function seleccionarColectivo(op: ColectivoOpcion) {
    if (!coordsA || !coordsB) return;
    const id = ++colectivoSeq.current;
    setColectivoSel(op.recorrido);
    setTransitSteps(null);
    onSetTransitGeo(null);
    setFetchingTransit(true);
    try {
      const res = await fetch(
        `/api/ruta/colectivo?olng=${coordsA.lng}&olat=${coordsA.lat}&dlng=${coordsB.lng}&dlat=${coordsB.lat}&recorrido=${op.recorrido}`,
      );
      if (id !== colectivoSeq.current) return;
      if (res.ok) {
        const data = (await res.json()) as { steps?: Paso[]; transitGeo?: TransitGeo };
        if (id !== colectivoSeq.current) return;
        setTransitSteps(data.steps ?? null);
        if (data.transitGeo) onSetTransitGeo(data.transitGeo);
      }
    } catch {
      /* silent */
    } finally {
      if (id === colectivoSeq.current) setFetchingTransit(false);
    }
  }

  function limpiarRuta() {
    setTextA("");
    setTextB("");
    setCoordsA(null);
    setCoordsB(null);
    setRouteErr(null);
    limpiarResultados();
  }

  return (
    <>
      {!abierto && (
        <button
          onClick={() => setAbierto(true)}
          className="glass animate-fade-up pointer-events-auto absolute left-4 top-4 z-30 rounded-xl px-4 py-2.5 text-sm font-semibold text-ink shadow-xl"
        >
          ☰ Capas y búsqueda
        </button>
      )}

      <aside
        className={`glass pointer-events-auto absolute bottom-0 left-0 top-0 z-30 flex w-[min(92vw,376px)] flex-col shadow-2xl transition-transform duration-300 ${
          abierto ? "translate-x-0" : "-translate-x-full"
        }`}
      >
        {/* Header */}
        <div className="flex items-center gap-3 border-b border-line px-4 py-4">
          <div
            className="flex h-10 w-10 items-center justify-center rounded-xl text-xl"
            style={{ background: "linear-gradient(135deg,var(--color-accent),var(--color-accent-2))" }}
          >
            🚇
          </div>
          <div className="flex-1">
            <h1 className="text-[15px] font-bold leading-tight text-ink">Movilidad BA</h1>
            <p className="text-xs text-muted">Cómo moverte por la Ciudad</p>
          </div>
          <button
            onClick={() => setAbierto(false)}
            aria-label="Ocultar panel"
            className="rounded-lg px-2 py-1 text-muted transition hover:bg-panel-soft hover:text-ink"
          >
            ✕
          </button>
        </div>

        <div className="scroll-thin flex-1 overflow-y-auto px-4 py-4">

          {/* ── Búsqueda ── */}
          <label className="mb-1 block text-xs font-semibold uppercase tracking-wider text-muted">
            Buscar dirección
          </label>
          <div className="relative">
            <form onSubmit={buscar}>
              <input
                value={busqueda}
                onChange={(e) => {
                  setBusqueda(e.target.value);
                  sugSearch.setShow(true);
                }}
                onFocus={() => sugSearch.items.length > 0 && sugSearch.setShow(true)}
                onBlur={() => setTimeout(() => sugSearch.setShow(false), 150)}
                placeholder="Ingrese dirección"
                className="w-full rounded-xl border border-line bg-panel-soft py-2.5 pl-3 pr-10 text-sm text-ink outline-none placeholder:text-muted focus:border-accent"
              />
              <button
                type="submit"
                aria-label="Buscar"
                className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded-lg px-2 py-1 text-muted transition hover:text-accent"
              >
                {buscando ? (
                  <span className="block h-4 w-4 animate-spin-slow rounded-full border-2 border-line border-t-accent" />
                ) : (
                  "🔍"
                )}
              </button>
            </form>
            {sugSearch.show && (
              <SugDropdown items={sugSearch.items} onSelect={seleccionarSugSearch} />
            )}
          </div>
          {msg && <p className="mt-1.5 text-xs text-amber-400">{msg}</p>}

          {/* Resultado de búsqueda */}
          {searchResult && (
            <div className="animate-fade-up mt-2 flex items-center gap-2 rounded-xl border border-accent/30 bg-accent/10 px-3 py-2">
              <span className="text-base">🎯</span>
              <span className="min-w-0 flex-1 truncate text-sm text-ink">{searchResult.label}</span>
              <button
                onClick={onClearSearch}
                aria-label="Borrar búsqueda"
                className="shrink-0 rounded-lg px-1.5 py-1 text-muted transition hover:text-red-400"
              >
                ✕
              </button>
            </div>
          )}

          {/* ── Cómo llegar ── */}
          <h2 className="mb-2 mt-5 text-xs font-semibold uppercase tracking-wider text-muted">
            Cómo llegar
          </h2>
          <div className="flex flex-col gap-1.5">
            {/* Dirección A */}
            <div className="relative">
              <form onSubmit={submitA}>
                <input
                  value={textA}
                  onChange={(e) => {
                    setTextA(e.target.value);
                    setCoordsA(null);
                    geoSeqA.current++;
                    setGeocodingA(false);
                    sugA.setShow(true);
                    limpiarResultados();
                  }}
                  onFocus={() => sugA.items.length > 0 && sugA.setShow(true)}
                  onBlur={() => setTimeout(() => sugA.setShow(false), 150)}
                  placeholder="Desde — dirección de origen"
                  className={`w-full rounded-xl border py-2.5 pl-3 pr-10 text-sm text-ink outline-none placeholder:text-muted focus:border-accent ${
                    coordsA ? "border-accent/50 bg-accent/10" : "border-line bg-panel-soft"
                  }`}
                />
                <button
                  type="submit"
                  aria-label="Buscar origen"
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded-lg px-2 py-1 text-muted transition hover:text-accent"
                >
                  {geocodingA ? (
                    <span className="block h-4 w-4 animate-spin-slow rounded-full border-2 border-line border-t-accent" />
                  ) : coordsA ? (
                    <span className="text-accent">✓</span>
                  ) : (
                    "🔍"
                  )}
                </button>
              </form>
              {sugA.show && (
                <SugDropdown
                  items={sugA.items}
                  onSelect={(s) => {
                    setTextA(s);
                    sugA.lock();
                    sugA.setShow(false);
                    limpiarResultados();
                    geocodearA(s);
                  }}
                />
              )}
            </div>

            {/* Swap button — right aligned */}
            <div className="flex justify-end">
              <button
                onClick={swapAB}
                title="Intercambiar origen y destino"
                className="rounded-lg border border-line px-3 py-1 text-sm text-muted transition hover:border-accent hover:text-accent"
              >
                ⇅
              </button>
            </div>

            {/* Dirección B */}
            <div className="relative">
              <form onSubmit={submitB}>
                <input
                  value={textB}
                  onChange={(e) => {
                    setTextB(e.target.value);
                    setCoordsB(null);
                    geoSeqB.current++;
                    setGeocodingB(false);
                    sugB.setShow(true);
                    limpiarResultados();
                  }}
                  onFocus={() => sugB.items.length > 0 && sugB.setShow(true)}
                  onBlur={() => setTimeout(() => sugB.setShow(false), 150)}
                  placeholder="Hasta — dirección de destino"
                  className={`w-full rounded-xl border py-2.5 pl-3 pr-10 text-sm text-ink outline-none placeholder:text-muted focus:border-accent ${
                    coordsB ? "border-accent/50 bg-accent/10" : "border-line bg-panel-soft"
                  }`}
                />
                <button
                  type="submit"
                  aria-label="Buscar destino"
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded-lg px-2 py-1 text-muted transition hover:text-accent"
                >
                  {geocodingB ? (
                    <span className="block h-4 w-4 animate-spin-slow rounded-full border-2 border-line border-t-accent" />
                  ) : coordsB ? (
                    <span className="text-accent">✓</span>
                  ) : (
                    "🔍"
                  )}
                </button>
              </form>
              {sugB.show && (
                <SugDropdown
                  items={sugB.items}
                  onSelect={(s) => {
                    setTextB(s);
                    sugB.lock();
                    sugB.setShow(false);
                    limpiarResultados();
                    geocodearB(s);
                  }}
                />
              )}
            </div>

            {routeErr && <p className="text-xs text-amber-400">{routeErr}</p>}

            {calculando && (
              <div className="flex items-center justify-center gap-2 py-2 text-sm text-muted">
                <span className="block h-4 w-4 animate-spin-slow rounded-full border-2 border-line border-t-accent" />
                Calculando…
              </div>
            )}

            {/* Modo cards */}
            {modosResult && (
              <>
                <div className="grid grid-cols-2 gap-1.5">
                  {modosResult.map((m) => {
                    const selected = modoSel === m.id;
                    return (
                      <button
                        key={m.id}
                        onClick={() => seleccionarModo(m)}
                        className={`relative flex flex-col items-center gap-1 rounded-xl border px-3 py-2.5 text-center transition ${
                          selected
                            ? "border-accent bg-accent/15"
                            : "border-line bg-panel-soft hover:border-accent/40"
                        }`}
                      >
                        <span className="text-xl">{m.emoji}</span>
                        <span className="text-xs font-semibold text-ink">{m.label}</span>
                        <span className={`text-xs font-bold ${selected ? "text-accent" : "text-muted"}`}>
                          ~{m.minutos} min
                        </span>
                      </button>
                    );
                  })}
                </div>

                {/* Step-by-step */}
                {/* Colectivo: pick a specific line first */}
                {modoSel === "colectivo" && colectivoOps && (
                  <div className="animate-fade-up mt-1 rounded-xl border border-line bg-panel-soft p-3">
                    <p className="mb-2 text-[10px] font-semibold uppercase tracking-wider text-muted">
                      Elegí un colectivo
                    </p>
                    <div className="flex flex-col gap-1.5">
                      {colectivoOps.map((op) => {
                        const sel = colectivoSel === op.recorrido;
                        return (
                          <button
                            key={op.recorrido}
                            onClick={() => seleccionarColectivo(op)}
                            className={`flex items-center gap-2.5 rounded-lg border px-2.5 py-2 text-left transition ${
                              sel ? "border-accent bg-accent/15" : "border-line hover:border-accent/40"
                            }`}
                          >
                            <span className="flex h-6 min-w-8 shrink-0 items-center justify-center rounded bg-[#ff7a00] px-1 text-xs font-bold text-black">
                              {op.linea}
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-xs font-semibold text-ink">
                                {op.destino}
                                {op.ramal ? ` · ${op.ramal}` : ""}
                              </span>
                              <span className="block truncate text-[10px] text-muted">
                                {op.subida} → {op.bajada}
                              </span>
                            </span>
                            <span className={`shrink-0 text-xs font-bold ${sel ? "text-accent" : "text-muted"}`}>
                              ~{op.totalMin} min
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {modoSel && routeInfo && (modoSel !== "colectivo" || colectivoSel) && (
                  <div className="animate-fade-up mt-1 rounded-xl border border-line bg-panel-soft p-3">
                    <p className="mb-2 text-[10px] font-semibold uppercase tracking-wider text-muted">
                      Paso a paso
                    </p>
                    {fetchingTransit ? (
                      <div className="flex items-center gap-2 py-1 text-xs text-muted">
                        <span className="block h-3.5 w-3.5 animate-spin-slow rounded-full border-2 border-line border-t-accent" />
                        Calculando recorrido…
                      </div>
                    ) : (
                      <div className="flex flex-col gap-2">
                        {(
                          transitSteps ??
                          generarPasos(modoSel, routeInfo.distKm, routeInfo.walkMin, routeInfo.steps)
                        ).map((p, i) => (
                          <div key={i} className="flex items-start gap-2">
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
                              <span className="shrink-0 text-[10px] font-semibold text-muted">{p.duracion}m</span>
                            ) : null}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                <button
                  onClick={limpiarRuta}
                  className="mt-1 rounded-xl border border-line py-1.5 text-xs font-medium text-muted transition hover:border-red-400/40 hover:text-red-400"
                >
                  Borrar ruta
                </button>
              </>
            )}

            {!coordsA && !coordsB && !modosResult && (
              <p className="text-xs text-muted">
                Ingresá origen y destino para ver las opciones de viaje.
              </p>
            )}
          </div>

          {/* ── Capas del mapa (colapsable) ── */}
          <div className="mb-2 mt-5">
            <button
              onClick={() => setCapasAbiertas((v) => !v)}
              className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted transition hover:text-ink"
            >
              <span>Capas del mapa</span>
              <span className="text-sm leading-none">{capasAbiertas ? "▲" : "▼"}</span>
            </button>
          </div>
          {capasAbiertas && (
            <div className="flex flex-col gap-1.5">
              {LAYERS.map((l) => {
                const on = visibility[l.key];
                return (
                  <button
                    key={l.key}
                    onClick={() => onToggle(l.key)}
                    className={`flex items-center gap-3 rounded-xl border px-3 py-2.5 text-left transition ${
                      on
                        ? "border-line bg-panel-soft"
                        : "border-transparent bg-panel-soft/40 hover:bg-panel-soft"
                    }`}
                  >
                    <span
                      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-base"
                      style={{ background: on ? `${l.color}22` : "transparent" }}
                    >
                      {l.emoji}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5">
                        <span className="text-sm font-semibold text-ink">{l.label}</span>
                        {l.kind === "live" && (
                          <span className="flex items-center gap-1 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[9px] font-bold uppercase text-emerald-400">
                            <span className="live-dot h-1.5 w-1.5 rounded-full bg-emerald-400" />
                            Vivo
                          </span>
                        )}
                      </span>
                      <span className="block truncate text-xs text-muted">{l.description}</span>
                    </span>
                    <span
                      className={`relative h-5 w-9 shrink-0 rounded-full transition ${
                        on ? "bg-accent" : "bg-line"
                      }`}
                    >
                      <span
                        className={`absolute top-0.5 h-4 w-4 rounded-full bg-white transition-all ${
                          on ? "left-[18px]" : "left-0.5"
                        }`}
                      />
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {/* Filtro de colectivos */}
          {visibility.colectivos && (
            <div className="animate-fade-up mt-2">
              <input
                value={colectivosFiltro}
                onChange={(e) => onColectivosFiltro(e.target.value)}
                placeholder="Filtrar colectivos por línea — ej: 152"
                className="w-full rounded-xl border border-line bg-panel-soft px-3 py-2 text-sm text-ink outline-none placeholder:text-muted focus:border-accent"
              />
            </div>
          )}

          {/* ── Estado del subte (colapsable) ── */}
          <div className="mt-5 flex items-center gap-1.5">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-muted">
              Estado del subte
            </h2>
            <button
              onClick={() => setSubteAbierto((v) => !v)}
              aria-label="Toggle estado subte"
              className="rounded p-0.5 text-muted transition hover:text-ink"
            >
              <span className="text-sm leading-none">{subteAbierto ? "▲" : "▼"}</span>
            </button>
          </div>
          {subteAbierto && (
            <div className="mt-2">
              <SubteStatus />
            </div>
          )}

          {/* ── Estado del tren (colapsable) ── */}
          <div className="mt-4 flex items-center gap-1.5">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-muted">
              Estado del tren
            </h2>
            <button
              onClick={() => setTrenAbierto((v) => !v)}
              aria-label="Toggle estado tren"
              className="rounded p-0.5 text-muted transition hover:text-ink"
            >
              <span className="text-sm leading-none">{trenAbierto ? "▲" : "▼"}</span>
            </button>
          </div>
          {trenAbierto && (
            <div className="mt-2">
              <TrenStatus />
            </div>
          )}

          {/* Mis domicilios */}
          <h2 className="mb-2 mt-5 text-xs font-semibold uppercase tracking-wider text-muted">
            Mis domicilios
          </h2>
          {userEmail ? (
            <div className="flex flex-col gap-1.5">
              {favoritos.length === 0 && (
                <p className="text-xs text-muted">
                  Todavía no guardaste domicilios. Agregá tu casa o trabajo para
                  tenerlos siempre a mano.
                </p>
              )}
              {favError && <p className="text-xs text-red-400">{favError}</p>}
              {favoritos.map((f) => (
                <div
                  key={f.id}
                  className="group flex items-center gap-2 rounded-xl border border-line bg-panel-soft px-3 py-2"
                >
                  <button
                    onClick={() => onFlyTo(f.lng, f.lat)}
                    className="min-w-0 flex-1 text-left"
                  >
                    <div className="truncate text-sm font-semibold text-ink">⭐ {f.label}</div>
                    {f.address && (
                      <div className="truncate text-xs text-muted">{f.address}</div>
                    )}
                  </button>
                  <button
                    onClick={() => borrarFavorito(f.id)}
                    onBlur={() => setFavABorrar((cur) => (cur === f.id ? null : cur))}
                    aria-label={favABorrar === f.id ? `Confirmar eliminar ${f.label}` : `Eliminar ${f.label}`}
                    className={`shrink-0 rounded-lg px-2 py-1 text-xs transition ${
                      favABorrar === f.id
                        ? "bg-red-500/15 font-semibold text-red-400"
                        : "text-muted hover:text-red-400 md:opacity-0 md:group-hover:opacity-100 md:focus:opacity-100"
                    }`}
                  >
                    {favABorrar === f.id ? "¿Eliminar?" : "🗑"}
                  </button>
                </div>
              ))}
              <button
                onClick={onStartPlacing}
                className="mt-1 rounded-xl border border-dashed border-line py-2 text-sm font-medium text-accent transition hover:border-accent hover:bg-accent/10"
              >
                + Agregar domicilio
              </button>
            </div>
          ) : (
            <div className="rounded-xl border border-line bg-panel-soft p-3">
              <p className="text-xs text-muted">
                Iniciá sesión para guardar tus domicilios favoritos y acceder
                rápido a tus recorridos.
              </p>
              <Link
                href="/login"
                className="mt-2 block rounded-lg bg-accent py-2 text-center text-sm font-semibold text-black transition hover:brightness-110"
              >
                Ingresar
              </Link>
            </div>
          )}
        </div>

        {/* Footer / cuenta */}
        <div className="border-t border-line px-4 py-3">
          {userEmail ? (
            <div className="flex items-center gap-2">
              <div className="flex h-8 w-8 items-center justify-center rounded-full bg-accent/15 text-sm font-bold text-accent">
                {userEmail[0]?.toUpperCase()}
              </div>
              <span className="min-w-0 flex-1 truncate text-xs text-muted">{userEmail}</span>
              <button
                onClick={onSignOut}
                className="rounded-lg border border-line px-2.5 py-1 text-xs font-medium text-muted transition hover:text-ink"
              >
                Salir
              </button>
            </div>
          ) : (
            <p className="text-center text-[11px] text-muted">
              Datos abiertos del GCBA · Podés usar el mapa sin cuenta
            </p>
          )}
        </div>
      </aside>
    </>
  );
}

"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  ENDPOINT_VACIO,
  MODOS,
  MODO_COLOR,
  MODO_LABEL,
  formatDistancia,
  formatMinutos,
  type Endpoint,
  type LngLat,
  type Modo,
  type ModoCalle,
  type OpcionTransporte,
  type PasoTransporte,
  type Resultado,
  type RouteGeometry,
  type RutaCalle,
  type TransitGeo,
} from "@/lib/planner";
import type { Favorito } from "@/lib/types";
import AddressInput from "./AddressInput";
import StepList from "./StepList";
import { IconSwap, MODO_ICON } from "./icons";

interface Props {
  origen: Endpoint;
  destino: Endpoint;
  modo: Modo;
  onOrigen: (e: Endpoint) => void;
  onDestino: (e: Endpoint) => void;
  onModo: (m: Modo) => void;
  onFlyTo: (lng: number, lat: number, zoom?: number) => void;
  onRouteGeo: (geo: RouteGeometry | null) => void;
  onSetRouteColor: (color: string) => void;
  onSetTransitGeo: (geo: TransitGeo | null) => void;
  /** Copia el link del viaje; false si el navegador no lo permitió. */
  onCopiarLink?: () => Promise<boolean>;
  favoritos?: Favorito[];
}

type Fuente = "subte" | "tren" | "colectivo";
const FUENTES: Fuente[] = ["subte", "tren", "colectivo"];
const MODOS_CALLE: ModoCalle[] = ["pie", "bici", "auto"];
const BUS_COLOR = "#ff7a00";

type Plan = NonNullable<OpcionTransporte["plan"]>;

/** Resultados de un viaje. Una entrada que falta está cargando. */
interface Estado {
  key: string | null;
  calle: Partial<Record<ModoCalle, Resultado<RutaCalle>>>;
  tp: Partial<Record<Fuente, Resultado<OpcionTransporte[]>>>;
  /** Detalle de los colectivos, que se pide al elegir uno */
  planes: Partial<Record<string, Resultado<Plan>>>;
}

const vacio = (key: string | null): Estado => ({ key, calle: {}, tp: {}, planes: {} });

function claveViaje(a: LngLat | null, b: LngLat | null): string | null {
  return a && b ? `${a.lng},${a.lat};${b.lng},${b.lat}` : null;
}

function queryViaje(a: LngLat, b: LngLat): string {
  return `olng=${a.lng}&olat=${a.lat}&dlng=${b.lng}&dlat=${b.lat}`;
}

async function getJson<T>(
  url: string,
  signal: AbortSignal,
): Promise<{ status: number; body: (T & { error?: string }) | null }> {
  try {
    const r = await fetch(url, { signal });
    const body = (await r.json().catch(() => null)) as (T & { error?: string }) | null;
    return { status: r.status, body };
  } catch {
    return { status: 0, body: null };
  }
}

const ERROR_RED = "No se pudo conectar. Probá de nuevo.";

async function pedirCalle(modo: ModoCalle, q: string, signal: AbortSignal): Promise<Resultado<RutaCalle>> {
  // El ruteador de bici de USIG falla seguido; el perfil bici de OSRM es el respaldo
  const urls =
    modo === "pie"
      ? [`/api/ruta?${q}&mode=foot`]
      : modo === "auto"
        ? [`/api/ruta?${q}&mode=driving`]
        : [`/api/ruta/bici?${q}`, `/api/ruta?${q}&mode=bike`];
  let error = "No se encontró un recorrido.";
  for (const url of urls) {
    const r = await getJson<Partial<RutaCalle>>(url, signal);
    const b = r.body;
    if (r.status === 200 && b?.geometry) {
      return {
        ok: true,
        data: { geometry: b.geometry, distance: b.distance ?? 0, duration: b.duration ?? 0, steps: b.steps ?? [] },
      };
    }
    error = r.status === 0 ? ERROR_RED : (b?.error ?? error);
  }
  return { ok: false, error };
}

/** 404 = no hay opción de ese tipo (no es un error); otro fallo sí lo es y se puede reintentar. */
function sinOpciones(status: number, error?: string): Resultado<OpcionTransporte[]> {
  return status === 404 ? { ok: true, data: [] } : { ok: false, error: status === 0 ? ERROR_RED : (error ?? "Error del servidor") };
}

function lineasDePasos(steps: PasoTransporte[]): OpcionTransporte["lineas"] {
  const vistas = new Set<string>();
  const out: OpcionTransporte["lineas"] = [];
  for (const s of steps) {
    if (s.linea && s.color && !vistas.has(s.linea)) {
      vistas.add(s.linea);
      out.push({ label: s.linea, color: s.color });
    }
  }
  return out;
}

async function pedirSubte(q: string, signal: AbortSignal): Promise<Resultado<OpcionTransporte[]>> {
  const r = await getJson<{
    steps?: PasoTransporte[];
    totalMin?: number;
    transitGeo?: TransitGeo;
    stationA?: string;
    stationB?: string;
    cadaMin?: number | null;
  }>(`/api/ruta/estaciones?${q}`, signal);
  const b = r.body;
  if (r.status !== 200 || !b?.steps || !b.totalMin) return sinOpciones(r.status, b?.error);
  const lineas = lineasDePasos(b.steps);
  return {
    ok: true,
    data: [
      {
        id: "subte",
        tipo: "subte",
        minutos: b.totalMin,
        lineas,
        titulo: lineas.every((l) => l.label === "P") ? "Premetro" : "Subte",
        detalle: `${b.stationA ?? "?"} → ${b.stationB ?? "?"}`,
        cadaMin: b.cadaMin,
        plan: { steps: b.steps, geo: b.transitGeo ?? null },
      },
    ],
  };
}

async function pedirTren(q: string, signal: AbortSignal): Promise<Resultado<OpcionTransporte[]>> {
  const r = await getJson<{
    steps?: PasoTransporte[];
    totalMin?: number;
    transitGeo?: TransitGeo;
    linea?: string;
    color?: string;
    subida?: string;
    bajada?: string;
    cadaMin?: number | null;
    cadaAprox?: boolean;
  }>(`/api/ruta/tren?${q}`, signal);
  const b = r.body;
  if (r.status !== 200 || !b?.steps || !b.totalMin) return sinOpciones(r.status, b?.error);
  const linea = b.linea ?? "Tren";
  return {
    ok: true,
    data: [
      {
        id: "tren",
        tipo: "tren",
        minutos: b.totalMin,
        lineas: [{ label: linea, color: b.color ?? "#2dd4bf" }],
        titulo: `Tren ${linea}`,
        detalle: b.subida && b.bajada ? `${b.subida} → ${b.bajada}` : "",
        cadaMin: b.cadaMin,
        cadaAprox: b.cadaAprox,
        plan: { steps: b.steps, geo: b.transitGeo ?? null },
      },
    ],
  };
}

interface ColectivoOpcion {
  recorrido: string;
  linea: string;
  ramal: string;
  destino: string;
  subida: string;
  bajada: string;
  totalMin: number;
  cadaMin?: number | null;
  cadaAprox?: boolean;
}

async function pedirColectivos(q: string, signal: AbortSignal): Promise<Resultado<OpcionTransporte[]>> {
  const r = await getJson<{ opciones?: ColectivoOpcion[] }>(`/api/ruta/colectivo?${q}`, signal);
  if (r.status !== 200 || !r.body) return sinOpciones(r.status, r.body?.error);
  return {
    ok: true,
    data: (r.body.opciones ?? []).map((op) => ({
      id: `colectivo:${op.recorrido}`,
      tipo: "colectivo",
      minutos: op.totalMin,
      lineas: [{ label: op.linea, color: BUS_COLOR }],
      titulo: `${op.destino}${op.ramal ? ` · ${op.ramal}` : ""}`,
      detalle: `${op.subida} → ${op.bajada}`,
      cadaMin: op.cadaMin,
      cadaAprox: op.cadaAprox,
      recorrido: op.recorrido,
    })),
  };
}

const PEDIR_FUENTE: Record<Fuente, (q: string, s: AbortSignal) => Promise<Resultado<OpcionTransporte[]>>> = {
  subte: pedirSubte,
  tren: pedirTren,
  colectivo: pedirColectivos,
};

function Spinner({ small }: { small?: boolean }) {
  return (
    <span
      className={`block animate-spin-slow rounded-full border-2 border-line border-t-accent ${
        small ? "h-3 w-3" : "h-4 w-4"
      }`}
    />
  );
}

function Chip({ label, color }: { label: string; color: string }) {
  return (
    <span
      className="flex h-5 min-w-5 shrink-0 items-center justify-center rounded px-1 text-[11px] font-bold text-black"
      style={{ background: color }}
    >
      {label}
    </span>
  );
}

export default function RoutePlanner({
  origen,
  destino,
  modo,
  onOrigen,
  onDestino,
  onModo,
  onFlyTo,
  onRouteGeo,
  onSetRouteColor,
  onSetTransitGeo,
  onCopiarLink,
  favoritos,
}: Props) {
  const a = origen.coords;
  const b = destino.coords;
  const key = claveViaje(a, b);

  const [estado, setEstado] = useState<Estado>(() => vacio(null));
  const [errorCampo, setErrorCampo] = useState<string | null>(null);
  const [copiado, setCopiado] = useState<"ok" | "error" | null>(null);

  useEffect(() => {
    if (!copiado) return;
    const t = setTimeout(() => setCopiado(null), 2500);
    return () => clearTimeout(t);
  }, [copiado]);
  // Opción de transporte elegida, atada al viaje: con otro viaje vuelve a la más rápida
  const [opcionSel, setOpcionSel] = useState<{ key: string; id: string } | null>(null);
  // Viaje vigente: las respuestas de viajes anteriores se descartan
  const viajeRef = useRef<string | null>(null);

  const cur = estado.key === key ? estado : vacio(key);

  const guardar = useCallback((k: string, f: (e: Estado) => Estado) => {
    if (viajeRef.current !== k) return;
    setEstado((prev) => f(prev.key === k ? prev : vacio(k)));
  }, []);

  const lanzarCalle = useCallback(
    (k: string, m: ModoCalle, q: string, signal: AbortSignal) => {
      pedirCalle(m, q, signal).then((r) => {
        if (!signal.aborted) guardar(k, (e) => ({ ...e, calle: { ...e.calle, [m]: r } }));
      });
    },
    [guardar],
  );

  const lanzarFuente = useCallback(
    (k: string, f: Fuente, q: string, signal: AbortSignal) => {
      PEDIR_FUENTE[f](q, signal).then((r) => {
        if (!signal.aborted) guardar(k, (e) => ({ ...e, tp: { ...e.tp, [f]: r } }));
      });
    },
    [guardar],
  );

  // Con origen y destino resueltos se calculan todos los modos en paralelo,
  // así cada pestaña muestra su tiempo.
  useEffect(() => {
    const k = claveViaje(a, b);
    viajeRef.current = k;
    if (!k || !a || !b) return;
    const ctrl = new AbortController();
    const q = queryViaje(a, b);
    for (const m of MODOS_CALLE) lanzarCalle(k, m, q, ctrl.signal);
    for (const f of FUENTES) lanzarFuente(k, f, q, ctrl.signal);
    return () => ctrl.abort();
  }, [a, b, lanzarCalle, lanzarFuente]);

  /* --- Derivados para el render --- */
  const opciones = FUENTES.flatMap((f) => {
    const r = cur.tp[f];
    return r?.ok ? r.data : [];
  }).sort((x, y) => x.minutos - y.minutos);
  const tpCargando = FUENTES.some((f) => !cur.tp[f]);
  const tpErrores = FUENTES.filter((f) => cur.tp[f]?.ok === false);
  const opcionActiva =
    (opcionSel?.key === key && opciones.find((o) => o.id === opcionSel.id)) || opciones[0] || null;
  const planActivo: Resultado<Plan> | undefined = opcionActiva
    ? opcionActiva.plan
      ? { ok: true, data: opcionActiva.plan }
      : cur.planes[opcionActiva.id]
    : undefined;

  // Detalle del colectivo elegido (paradas, caminatas y traza)
  const opcionId = opcionActiva?.id;
  const recorrido = opcionActiva?.recorrido;
  const faltaPlan = modo === "transporte" && !!opcionActiva && !opcionActiva.plan && !cur.planes[opcionActiva.id];
  useEffect(() => {
    if (!faltaPlan || !key || !a || !b || !recorrido || !opcionId) return;
    const ctrl = new AbortController();
    const k = key;
    getJson<{ steps?: PasoTransporte[]; transitGeo?: TransitGeo }>(
      `/api/ruta/colectivo?${queryViaje(a, b)}&recorrido=${encodeURIComponent(recorrido)}`,
      ctrl.signal,
    ).then((r) => {
      if (ctrl.signal.aborted) return;
      const res: Resultado<Plan> =
        r.status === 200 && r.body?.steps
          ? { ok: true, data: { steps: r.body.steps, geo: r.body.transitGeo ?? null } }
          : { ok: false, error: r.status === 0 ? ERROR_RED : (r.body?.error ?? "No se pudo armar el recorrido.") };
      guardar(k, (e) => ({ ...e, planes: { ...e.planes, [opcionId]: res } }));
    });
    return () => ctrl.abort();
    // a y b ya están en key
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [faltaPlan, key, opcionId, recorrido, guardar]);

  // Dibuja en el mapa lo que muestra la pestaña activa
  const rutaCalle = modo !== "transporte" ? cur.calle[modo] : undefined;
  const geomCalle = rutaCalle?.ok ? rutaCalle.data.geometry : null;
  const geoTransporte = modo === "transporte" && planActivo?.ok ? planActivo.data.geo : null;
  useEffect(() => {
    if (modo === "pie") {
      // La caminata se dibuja punteada, igual que los tramos a pie del transporte
      onRouteGeo(null);
      onSetTransitGeo(
        key && geomCalle
          ? {
              type: "FeatureCollection",
              features: [{ type: "Feature", geometry: geomCalle, properties: { isWalk: true } }],
            }
          : null,
      );
    } else if (modo !== "transporte") {
      onSetTransitGeo(null);
      onSetRouteColor(MODO_COLOR[modo]);
      onRouteGeo(key ? geomCalle : null);
    } else {
      onRouteGeo(null);
      onSetTransitGeo(key ? geoTransporte : null);
    }
  }, [modo, key, geomCalle, geoTransporte, onRouteGeo, onSetRouteColor, onSetTransitGeo]);

  /* --- Acciones --- */
  function reintentar(m: Modo) {
    if (!key || !a || !b) return;
    const ctrl = new AbortController();
    const q = queryViaje(a, b);
    if (m === "transporte") {
      if (!tpErrores.length) return;
      setEstado((prev) => {
        if (prev.key !== key) return prev;
        const tp = { ...prev.tp };
        for (const f of tpErrores) delete tp[f];
        return { ...prev, tp };
      });
      for (const f of tpErrores) lanzarFuente(key, f, q, ctrl.signal);
    } else if (cur.calle[m]?.ok === false) {
      setEstado((prev) => {
        if (prev.key !== key) return prev;
        const calle = { ...prev.calle };
        delete calle[m];
        return { ...prev, calle };
      });
      lanzarCalle(key, m, q, ctrl.signal);
    }
  }

  function elegirModo(m: Modo) {
    onModo(m);
    // Cambiar a una pestaña que falló vuelve a calcular ese modo
    reintentar(m);
  }

  function invertir() {
    onOrigen(destino);
    onDestino(origen);
    setErrorCampo(null);
  }

  function borrar() {
    onOrigen(ENDPOINT_VACIO);
    onDestino(ENDPOINT_VACIO);
    setErrorCampo(null);
  }

  /* --- Render --- */
  function tiempoPestana(m: Modo): React.ReactNode {
    if (m === "transporte") {
      if (opciones.length) return formatMinutos(opciones[0].minutos);
      return tpCargando ? <Spinner small /> : "—";
    }
    const r = cur.calle[m];
    if (!r) return <Spinner small />;
    return r.ok ? formatMinutos(r.data.duration / 60) : "—";
  }

  function contenidoCalle(m: ModoCalle) {
    const r = cur.calle[m];
    if (!r) return <Cargando texto="Calculando recorrido…" />;
    if (!r.ok) return <ErrorModo texto={r.error} onRetry={() => reintentar(m)} />;
    return (
      <div className="animate-fade-up rounded-xl border border-line bg-panel-soft p-3">
        <div className="mb-2.5 flex items-baseline gap-2">
          <span className="text-lg font-bold text-ink">{formatMinutos(r.data.duration / 60)}</span>
          <span className="text-xs text-muted">{formatDistancia(r.data.distance)}</span>
        </div>
        <StepList calle={r.data.steps} />
      </div>
    );
  }

  function contenidoTransporte() {
    if (!opciones.length) {
      if (tpCargando) return <Cargando texto="Buscando subte, tren y colectivos…" />;
      if (tpErrores.length)
        return <ErrorModo texto="No se pudieron buscar todas las opciones." onRetry={() => reintentar("transporte")} />;
      return <p className="text-xs text-muted">No encontramos un viaje en transporte público sin combinaciones largas.</p>;
    }
    return (
      <div className="flex flex-col gap-1.5">
        {opciones.map((op) => {
          const activa = op.id === opcionActiva?.id;
          return (
            <div
              key={op.id}
              className={`rounded-xl border transition ${
                activa ? "border-accent/60 bg-accent/10" : "border-line bg-panel-soft hover:border-accent/40"
              }`}
            >
              <button
                type="button"
                onClick={() => key && setOpcionSel({ key, id: op.id })}
                aria-expanded={activa}
                className="flex w-full items-center gap-2.5 px-3 py-2 text-left"
              >
                <span className="flex shrink-0 gap-1">
                  {op.lineas.map((l) => (
                    <Chip key={l.label} label={l.label} color={l.color} />
                  ))}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-xs font-semibold text-ink">{op.titulo}</span>
                  <span className="block truncate text-[11px] text-muted">{op.detalle}</span>
                </span>
                <span className="flex shrink-0 flex-col items-end">
                  <span className={`text-xs font-bold ${activa ? "text-accent" : "text-muted"}`}>
                    {formatMinutos(op.minutos)}
                  </span>
                  {op.cadaMin ? <span className="text-[10px] text-muted">
                      cada {op.cadaAprox ? "~" : ""}
                      {op.cadaMin} min
                    </span> : null}
                </span>
              </button>
              {activa && (
                <div className="border-t border-line/70 px-3 py-2.5">
                  {!planActivo ? (
                    <Cargando texto="Armando el recorrido…" />
                  ) : planActivo.ok ? (
                    <StepList transporte={planActivo.data.steps} />
                  ) : (
                    <p className="text-xs text-amber-400">{planActivo.error}</p>
                  )}
                </div>
              )}
            </div>
          );
        })}
        {tpCargando && <Cargando texto="Buscando más opciones…" />}
        {!tpCargando && tpErrores.length > 0 && (
          <button
            type="button"
            onClick={() => reintentar("transporte")}
            className="text-left text-[11px] text-amber-400 underline-offset-2 hover:underline"
          >
            Algunas opciones no cargaron. Reintentar
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-1.5">
      <AddressInput
        value={origen}
        onChange={onOrigen}
        marker="A"
        placeholder="Origen: dirección o lugar"
        notFoundMsg="No se encontró la dirección de origen."
        onError={setErrorCampo}
        onResolved={(c) => !b && onFlyTo(c.lng, c.lat)}
        favoritos={favoritos}
      />
      <div className="relative flex justify-end">
        <button
          type="button"
          onClick={invertir}
          title="Invertir origen y destino"
          aria-label="Invertir origen y destino"
          className="rounded-lg border border-line p-1.5 text-muted transition hover:border-accent hover:text-accent"
        >
          <IconSwap className="h-4 w-4" />
        </button>
      </div>
      <AddressInput
        value={destino}
        onChange={onDestino}
        marker="B"
        placeholder="Destino: dirección o lugar"
        notFoundMsg="No se encontró la dirección de destino."
        onError={setErrorCampo}
        onResolved={(c) => !a && onFlyTo(c.lng, c.lat)}
        favoritos={favoritos}
      />

      {errorCampo && <p className="text-xs text-amber-400">{errorCampo}</p>}

      {key ? (
        <>
          <div role="tablist" aria-label="Modo de viaje" className="mt-1.5 grid grid-cols-4 gap-1 rounded-xl border border-line bg-panel-soft p-1">
            {MODOS.map((m) => {
              const Icon = MODO_ICON[m];
              const sel = m === modo;
              return (
                <button
                  key={m}
                  type="button"
                  role="tab"
                  aria-selected={sel}
                  onClick={() => elegirModo(m)}
                  className={`flex flex-col items-center gap-0.5 rounded-lg px-1 py-1.5 transition ${
                    sel ? "bg-accent/15 text-accent" : "text-muted hover:bg-panel hover:text-ink"
                  }`}
                >
                  <Icon className="h-4 w-4" />
                  <span className="text-[11px] font-semibold">{MODO_LABEL[m]}</span>
                  <span className={`flex h-4 items-center text-[10px] font-bold ${sel ? "text-accent" : "text-muted"}`}>
                    {tiempoPestana(m)}
                  </span>
                </button>
              );
            })}
          </div>

          <div role="tabpanel" className="mt-1">
            {modo === "transporte" ? contenidoTransporte() : contenidoCalle(modo)}
          </div>

          <div className="mt-1 flex gap-1.5">
            {onCopiarLink && (
              <button
                type="button"
                onClick={async () => setCopiado((await onCopiarLink()) ? "ok" : "error")}
                aria-live="polite"
                className="flex-1 rounded-xl border border-line py-1.5 text-xs font-medium text-muted transition hover:border-accent/50 hover:text-accent"
              >
                {copiado === "ok" ? "¡Link copiado!" : copiado === "error" ? "No se pudo copiar" : "Copiar link del viaje"}
              </button>
            )}
            <button
              type="button"
              onClick={borrar}
              className="flex-1 rounded-xl border border-line py-1.5 text-xs font-medium text-muted transition hover:border-red-400/40 hover:text-red-400"
            >
              Borrar viaje
            </button>
          </div>
        </>
      ) : (
        <p className="text-xs text-muted">Ingresá origen y destino para ver cómo llegar.</p>
      )}
    </div>
  );
}

function Cargando({ texto }: { texto: string }) {
  return (
    <div className="flex items-center gap-2 py-1.5 text-xs text-muted">
      <Spinner small />
      {texto}
    </div>
  );
}

function ErrorModo({ texto, onRetry }: { texto: string; onRetry: () => void }) {
  return (
    <div className="flex items-center gap-2 rounded-xl border border-amber-400/30 bg-amber-400/10 px-3 py-2">
      <span className="flex-1 text-xs text-amber-300">{texto}</span>
      <button
        type="button"
        onClick={onRetry}
        className="shrink-0 rounded-lg border border-amber-400/40 px-2 py-0.5 text-[11px] font-semibold text-amber-300 transition hover:bg-amber-400/15"
      >
        Reintentar
      </button>
    </div>
  );
}

"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import type { User } from "@supabase/supabase-js";
import { defaultVisibility } from "@/lib/layers";
import type { Favorito, LayerKey, SeleccionMapa } from "@/lib/types";
import {
  ENDPOINT_VACIO,
  mismoPunto,
  type Endpoint,
  type Modo,
  type RouteGeometry,
  type TransitGeo,
} from "@/lib/planner";
import { armarQuery, escribirUrl, leerUrl, type Vista } from "@/lib/urlState";
import ControlPanel from "@/components/ControlPanel";
import type { AccionMenu } from "@/components/MapView";
import { geocodeAddr } from "@/components/planner/AddressInput";
import RoutePlanner from "@/components/planner/RoutePlanner";
import DetailPanel from "@/components/DetailPanel";
import SaveFavModal from "@/components/SaveFavModal";

// MapLibre solo corre en el navegador.
const MapView = dynamic(() => import("@/components/MapView"), {
  ssr: false,
  loading: () => (
    <div className="absolute inset-0 flex items-center justify-center bg-bg">
      <div className="flex flex-col items-center gap-3">
        <div className="h-8 w-8 animate-spin-slow rounded-full border-2 border-line border-t-accent" />
        <p className="text-sm text-muted">Cargando el mapa…</p>
      </div>
    </div>
  ),
});

/** Distancia aproximada en metros entre dos puntos cercanos. */
function cercaMetros(a: { lng: number; lat: number }, b: { lng: number; lat: number }): number {
  const x = (b.lng - a.lng) * Math.cos(((a.lat + b.lat) / 2) * (Math.PI / 180));
  const y = b.lat - a.lat;
  return Math.sqrt(x * x + y * y) * 111_320;
}

/** Selecciones cuyo título sirve como nombre de origen o destino. */
const NOMBRE_UTIL = new Set<SeleccionMapa["kind"]>(["subte", "premetro", "trenes", "ecobici", "favorito"]);

/** Dirección legible de un punto (geocodificación inversa). */
async function direccionDe(lng: number, lat: number): Promise<string> {
  const fallback = `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
  try {
    const res = await fetch(`/api/geocoder?lat=${lat}&lng=${lng}`);
    const data = (await res.json()) as { label?: string };
    return res.ok && data.label && data.label !== "Ubicacion sin direccion" ? data.label : fallback;
  } catch {
    return fallback;
  }
}

interface PendingFav {
  lng: number;
  lat: number;
  sugerido?: string;
}

type Supabase = ReturnType<(typeof import("@/utils/supabase/client"))["createClient"]>;
let supabasePromise: Promise<Supabase> | null = null;

/** Supabase (sesión y favoritos) se baja aparte: el mapa y el planificador no lo esperan. */
function supabaseCliente(): Promise<Supabase> {
  supabasePromise ??= import("@/utils/supabase/client").then((m) => m.createClient());
  return supabasePromise;
}

export default function Home() {

  const [visibility, setVisibility] = useState(defaultVisibility());
  const [colectivosFiltro, setColectivosFiltro] = useState("");
  const [sel, setSel] = useState<SeleccionMapa | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [favoritos, setFavoritos] = useState<Favorito[]>([]);
  const [placing, setPlacing] = useState(false);
  const [pendingFav, setPendingFav] = useState<PendingFav | null>(null);
  const [searchResult, setSearchResult] = useState<
    { lng: number; lat: number; label: string } | null
  >(null);
  const [flyTarget, setFlyTarget] = useState<{
    lng: number;
    lat: number;
    zoom?: number;
  } | null>(null);
  const [routeGeo, setRouteGeo] = useState<RouteGeometry | null>(null);
  const [routeColor, setRouteColor] = useState("#00d4ff");
  const [transitGeo, setTransitGeo] = useState<TransitGeo | null>(null);

  /* --- Viaje (Cómo llegar) --- */
  const [origen, setOrigen] = useState<Endpoint>(ENDPOINT_VACIO);
  const [destino, setDestino] = useState<Endpoint>(ENDPOINT_VACIO);
  const [modo, setModo] = useState<Modo>("transporte");
  // Misma identidad mientras no cambien las coordenadas: MapView reencuadra en cada cambio
  const routePoints = useMemo(
    () =>
      origen.coords || destino.coords
        ? { a: origen.coords, b: destino.coords }
        : null,
    [origen.coords, destino.coords],
  );

  /* --- Estado en la URL --- */
  // Hasta restaurar el link no se escribe la URL (se perderían sus parámetros)
  const restauradoRef = useRef(false);
  const vistaRef = useRef<Vista | null>(null);
  const viajeRef = useRef({ origen, destino, modo });
  const urlTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const escribirAhora = useCallback(() => {
    if (urlTimer.current) clearTimeout(urlTimer.current);
    if (!restauradoRef.current) return;
    const v = viajeRef.current;
    escribirUrl(armarQuery(v.origen, v.destino, v.modo, vistaRef.current));
  }, []);

  // Con debounce: mover el mapa o tipear no reescribe la URL a cada rato
  const programarUrl = useCallback(() => {
    if (urlTimer.current) clearTimeout(urlTimer.current);
    urlTimer.current = setTimeout(escribirAhora, 400);
  }, [escribirAhora]);

  useEffect(() => {
    viajeRef.current = { origen, destino, modo };
    programarUrl();
  }, [origen, destino, modo, programarUrl]);

  useEffect(
    () => () => {
      if (urlTimer.current) clearTimeout(urlTimer.current);
    },
    [],
  );

  const handleMoveEnd = useCallback(
    (v: Vista) => {
      vistaRef.current = v;
      programarUrl();
    },
    [programarUrl],
  );

  // Apenas se crea el mapa (sin esperar estilo ni tiles) se restaura el viaje del
  // link; con A y B el cálculo arranca solo y se dibuja cuando el mapa termina de cargar
  const restaurarDesdeUrl = useCallback(() => {
    if (restauradoRef.current) return;
    restauradoRef.current = true;
    const u = leerUrl(window.location.search);
    vistaRef.current = u.vista;
    if (u.modo) setModo(u.modo);
    const restaurar = (e: Endpoint | null, set: typeof setOrigen) => {
      if (!e) return;
      set(e);
      // Link armado a mano, solo con texto: se geocodifica
      if (!e.coords && e.text) {
        geocodeAddr(e.text).then((coords) => {
          if (coords) set((prev) => (prev.text === e.text && !prev.coords ? { text: e.text, coords } : prev));
        });
      }
    };
    restaurar(u.origen, setOrigen);
    restaurar(u.destino, setDestino);
  }, []);

  /* --- Menú contextual del mapa y "Desde/Hasta aquí" --- */
  // La búsqueda actual, para que "Desde/Hasta aquí" sobre ese punto use la
  // dirección escrita (la geocodificación inversa devuelve la altura más
  // cercana: Av. Caseros 2714 terminaba como 2720).
  const searchResultRef = useRef(searchResult);
  useEffect(() => {
    searchResultRef.current = searchResult;
  }, [searchResult]);

  const usarPunto = useCallback(
    (accion: "desde" | "hasta", lng: number, lat: number, sel: SeleccionMapa | null) => {
      const set = accion === "desde" ? setOrigen : setDestino;
      const busqueda = searchResultRef.current;
      if (!sel && busqueda && cercaMetros(busqueda, { lng, lat }) <= 40) {
        set({ text: busqueda.label, coords: { lng: busqueda.lng, lat: busqueda.lat } });
        return;
      }
      const coords = { lng, lat };
      // Estaciones y favoritos tienen un nombre útil; el resto, la dirección más cercana
      const nombre = sel && NOMBRE_UTIL.has(sel.kind) ? sel.title : null;
      set({ text: nombre ?? "Buscando dirección…", coords });
      if (nombre) return;
      direccionDe(lng, lat).then((label) =>
        set((prev) => (mismoPunto(prev.coords, coords) ? { ...prev, text: label } : prev)),
      );
    },
    [],
  );

  const handleMenu = useCallback(
    (accion: AccionMenu, p: { lng: number; lat: number; sel: SeleccionMapa | null }) => {
      if (accion !== "info") {
        usarPunto(accion, p.lng, p.lat, p.sel);
        return;
      }
      if (p.sel) {
        setSel(p.sel);
        return;
      }
      const punto: SeleccionMapa = {
        kind: "punto",
        title: "Buscando dirección…",
        subtitle: `${p.lat.toFixed(5)}, ${p.lng.toFixed(5)}`,
        lng: p.lng,
        lat: p.lat,
        color: "#00d4ff",
        rows: [],
      };
      setSel(punto);
      direccionDe(p.lng, p.lat).then((label) =>
        setSel((prev) => (prev === punto ? { ...punto, title: label } : prev)),
      );
    },
    [usarPunto],
  );

  const copiarLink = useCallback(async (): Promise<boolean> => {
    escribirAhora();
    try {
      await navigator.clipboard.writeText(window.location.href);
      return true;
    } catch {
      return false;
    }
  }, [escribirAhora]);

  /* --- Sesion + favoritos --- */
  const cargarFavoritos = useCallback(async () => {
    const supabase = await supabaseCliente();
    const { data } = await supabase
      .from("favoritos")
      .select("*")
      .order("created_at", { ascending: false });
    setFavoritos((data as Favorito[]) ?? []);
  }, []);

  useEffect(() => {
    let cancelado = false;
    let desuscribir: (() => void) | undefined;
    supabaseCliente().then((supabase) => {
      if (cancelado) return;
      supabase.auth.getUser().then(({ data }) => {
        setUser(data.user);
        if (data.user) cargarFavoritos();
      });
      const { data: sub } = supabase.auth.onAuthStateChange((_e, session) => {
        setUser(session?.user ?? null);
        if (session?.user) cargarFavoritos();
        else setFavoritos([]);
      });
      desuscribir = () => sub.subscription.unsubscribe();
    });
    return () => {
      cancelado = true;
      desuscribir?.();
    };
  }, [cargarFavoritos]);

  /* --- Handlers --- */
  const toggleLayer = useCallback((key: LayerKey) => {
    setVisibility((v) => ({ ...v, [key]: !v[key] }));
  }, []);

  const buscarDireccion = useCallback(async (direccion: string, lugarId?: string) => {
    try {
      const res = await fetch(
        lugarId
          ? `/api/geocoder?lugar=${encodeURIComponent(lugarId)}`
          : `/api/geocoder?direccion=${encodeURIComponent(direccion)}`,
      );
      const data = await res.json();
      if (!res.ok) return { ok: false, message: data.error as string };
      setSearchResult({ lng: data.lng, lat: data.lat, label: data.label });
      setFlyTarget({ lng: data.lng, lat: data.lat, zoom: 16 });
      return { ok: true };
    } catch {
      return { ok: false, message: "Error de conexión con el geocodificador." };
    }
  }, []);

  const flyTo = useCallback((lng: number, lat: number, zoom = 16) => {
    setFlyTarget({ lng, lat, zoom });
  }, []);

  const clearSearch = useCallback(() => {
    setSearchResult(null);
  }, []);

  /** La dirección buscada pasa tal cual a origen o destino. */
  const usarBusqueda = useCallback(
    (accion: "desde" | "hasta") => {
      if (!searchResult) return;
      const set = accion === "desde" ? setOrigen : setDestino;
      set({ text: searchResult.label, coords: { lng: searchResult.lng, lat: searchResult.lat } });
    },
    [searchResult],
  );

  const handlePick = useCallback((lng: number, lat: number) => {
    setPlacing(false);
    setPendingFav({ lng, lat });
  }, []);

  const guardarFavorito = useCallback(
    async (label: string, address: string) => {
      if (!pendingFav) return;
      const supabase = await supabaseCliente();
      const { error } = await supabase.from("favoritos").insert({
        label,
        address: address || null,
        lng: pendingFav.lng,
        lat: pendingFav.lat,
      });
      // SaveFavModal muestra el error y queda abierto para reintentar
      if (error) throw new Error("No se pudo guardar el domicilio.");
      setPendingFav(null);
      await cargarFavoritos();
    },
    [pendingFav, cargarFavoritos],
  );

  const eliminarFavorito = useCallback(
    async (id: string): Promise<boolean> => {
      const supabase = await supabaseCliente();
      const { error } = await supabase.from("favoritos").delete().eq("id", id);
      if (error) return false;
      await cargarFavoritos();
      return true;
    },
    [cargarFavoritos],
  );

  const signOut = useCallback(async () => {
    await (await supabaseCliente()).auth.signOut();
  }, []);

  return (
    <main className="fixed inset-0 overflow-hidden">
      <MapView
        visibility={visibility}
        colectivosFiltro={colectivosFiltro}
        favoritos={favoritos}
        placing={placing}
        pendingPick={pendingFav}
        searchResult={searchResult}
        flyTarget={flyTarget}
        routeGeo={routeGeo}
        routePoints={routePoints}
        routeColor={routeColor}
        transitGeo={transitGeo}
        onSelect={setSel}
        onPick={handlePick}
        onReady={restaurarDesdeUrl}
        onMoveEnd={handleMoveEnd}
        onMenu={handleMenu}
      />

      <div className="pointer-events-none absolute inset-0">
        <ControlPanel
          visibility={visibility}
          onToggle={toggleLayer}
          colectivosFiltro={colectivosFiltro}
          onColectivosFiltro={setColectivosFiltro}
          userEmail={user?.email ?? null}
          favoritos={favoritos}
          onSearch={buscarDireccion}
          onFlyTo={flyTo}
          onDeleteFav={eliminarFavorito}
          onStartPlacing={() => {
            setPlacing(true);
            setSel(null);
          }}
          onSignOut={signOut}
          searchResult={searchResult}
          onClearSearch={clearSearch}
          onUsarBusqueda={usarBusqueda}
          planner={
            <RoutePlanner
              origen={origen}
              destino={destino}
              modo={modo}
              onOrigen={setOrigen}
              onDestino={setDestino}
              onModo={setModo}
              onFlyTo={flyTo}
              onRouteGeo={setRouteGeo}
              onSetRouteColor={setRouteColor}
              onSetTransitGeo={setTransitGeo}
              onCopiarLink={copiarLink}
              favoritos={favoritos}
            />
          }
        />

        {/* Banner de modo "colocar pin" */}
        {placing && (
          <div className="glass animate-fade-up pointer-events-auto absolute left-1/2 top-4 z-40 flex -translate-x-1/2 items-center gap-3 rounded-xl px-4 py-2.5 shadow-xl">
            <span className="text-sm text-ink">
              📍 Tocá el mapa para marcar tu domicilio
            </span>
            <button
              onClick={() => setPlacing(false)}
              className="rounded-lg border border-line px-2.5 py-1 text-xs font-medium text-muted transition hover:text-ink"
            >
              Cancelar
            </button>
          </div>
        )}

        {/* Panel de detalle */}
        {sel && (
          <DetailPanel
            sel={sel}
            canSave={!!user}
            onClose={() => setSel(null)}
            onSave={(lng, lat, label) =>
              setPendingFav({ lng, lat, sugerido: label })
            }
            onRuta={(accion) => {
              usarPunto(accion, sel.lng, sel.lat, sel);
              setSel(null);
            }}
          />
        )}
      </div>

      {/* Modal para guardar favorito */}
      {pendingFav && user && (
        <SaveFavModal
          point={{ lng: pendingFav.lng, lat: pendingFav.lat }}
          sugerido={pendingFav.sugerido}
          onCancel={() => setPendingFav(null)}
          onSave={guardarFavorito}
        />
      )}
    </main>
  );
}

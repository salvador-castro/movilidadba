"use client";

import { useEffect, useRef } from "react";
import * as maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { SUBTE_COLORS } from "@/lib/layers";
import { CENTRO_CABA } from "@/lib/geo";
import type { Favorito, LayerKey, LayerVisibility, SeleccionMapa } from "@/lib/types";
import { leerUrl, type Vista } from "@/lib/urlState";

// Turbopack rewrites import.meta.url, so MapLibre cannot find its worker next to
// the bundle. Serve it from /public (copied by the copy-maplibre-worker script).
maplibregl.setWorkerUrl("/maplibre-gl-worker.mjs");

// OSM colour of the Premetro E2 routes
const PREMETRO_COLOR = "#F38733";

// Base clara (CARTO Voyager) al estilo de "Cómo llego": avenidas resaltadas,
// parques verdes y barrios; personalizarBase() ajusta los detalles.
const MAP_STYLE =
  "https://basemaps.cartocdn.com/gl/voyager-gl-style/style.json";

const AVENIDA = "#f2994a";
const AVENIDA_SECUNDARIA = "#f6c08c";
const AUTOPISTA = "#e8772e";

type Interp = ["interpolate", ["linear"], ["zoom"], ...number[]];
const ancho = (...stops: number[]): Interp => ["interpolate", ["linear"], ["zoom"], ...stops];

// Relleno más ancho a zoom de ciudad: con el de Voyager (0,3–2 px) lo que se
// veía era el borde, y las avenidas de doble mano quedaban como dos líneas.
const ANCHO_AVENIDA = ancho(10, 0.8, 12, 1.6, 13, 2.2, 14, 4, 16, 8, 18, 16);
const ANCHO_AUTOPISTA = ancho(10, 1.2, 12, 2.2, 13, 3, 14, 5, 16, 9, 18, 20);
const ANCHO_SECUNDARIA = ancho(11, 0.6, 13, 1.4, 14, 3, 16, 6, 18, 14);

/**
 * Ajusta la base al estilo de "Cómo llego": avenidas en naranja con borde
 * claro (el de Voyager), avenidas "secundarias" de OSM en naranja suave para
 * que no corten de golpe, sin edificios a zoom bajo y sin barrios de OSM.
 */
function personalizarBase(map: maplibregl.Map) {
  const pintar = (id: string, color: string, width: Interp) => {
    if (!map.getLayer(id)) return;
    map.setPaintProperty(id, "line-color", color);
    map.setPaintProperty(id, "line-width", width);
  };
  for (const pre of ["road", "bridge", "tunnel"]) {
    const suf = pre === "road" ? "_noramp" : "";
    pintar(`${pre}_pri_fill${suf}`, AVENIDA, ANCHO_AVENIDA);
    pintar(`${pre}_trunk_fill${suf}`, AUTOPISTA, ANCHO_AUTOPISTA);
    pintar(`${pre}_mot_fill${suf}`, AUTOPISTA, ANCHO_AUTOPISTA);
  }
  for (const id of ["road_pri_fill_ramp", "road_trunk_fill_ramp", "road_mot_fill_ramp"]) {
    if (map.getLayer(id)) map.setPaintProperty(id, "line-color", AVENIDA);
  }

  // En OSM muchas avenidas porteñas son "secondary" y Voyager recién las
  // rellena desde zoom 13 (y junto con las calles "tertiary"). Se agrega una
  // capa solo para las secundarias, desde zoom 11.
  const capas = map.getStyle().layers;
  for (const base of ["road_sec_fill_noramp", "bridge_sec_fill"]) {
    const def = capas.find((l) => l.id === base);
    if (!def || def.type !== "line" || map.getLayer(`mba_${base}`)) continue;
    const siguiente = capas[capas.indexOf(def) + 1]?.id;
    map.addLayer(
      {
        ...def,
        id: `mba_${base}`,
        minzoom: 11,
        filter: ["all", def.filter ?? true, ["==", ["get", "kind_detail"], "secondary"]],
        paint: { ...def.paint, "line-color": AVENIDA_SECUNDARIA, "line-width": ANCHO_SECUNDARIA },
      } as maplibregl.LineLayerSpecification,
      siguiente,
    );
  }

  // Nombres de avenidas desde zoom de ciudad (Voyager: 13–15), con halo
  // blanco para leerse sobre la línea naranja
  const nombres: [string, number][] = [
    ["roadname_major", 11.5],
    ["roadname_pri", 12],
    ["roadname_sec", 13.5],
  ];
  for (const [id, desde] of nombres) {
    if (!map.getLayer(id)) continue;
    map.setLayerZoomRange(id, desde, 24);
    map.setPaintProperty(id, "text-color", "#4a3a2c");
    map.setPaintProperty(id, "text-halo-color", "#ffffff");
    map.setPaintProperty(id, "text-halo-width", 1.6);
  }
  // Edificios recién desde zoom 15: a zoom de ciudad ensucian el mapa
  for (const id of ["building", "building-top"]) {
    if (map.getLayer(id)) map.setLayerZoomRange(id, 15, 24);
  }
  // Los barrios de OSM se reemplazan por los límites oficiales (scripts/build-barrios.py)
  if (map.getLayer("place_suburbs")) map.setLayoutProperty("place_suburbs", "visibility", "none");
}

/** Límites y nombres de barrios debajo de las rutas (archivo estático, EPOK). */
async function agregarBarrios(map: maplibregl.Map) {
  try {
    const res = await fetch("/datasets/barrios/barrios.json");
    if (!res.ok) throw new Error(String(res.status));
    const data = (await res.json()) as {
      limites: GeoJSON.FeatureCollection;
      etiquetas: GeoJSON.FeatureCollection;
    };
    if (map.getSource("src-barrios")) return;
    map.addSource("src-barrios", { type: "geojson", data: data.limites });
    map.addSource("src-barrios-lbl", { type: "geojson", data: data.etiquetas });
    const antes = map.getLayer("lyr-route-bg") ? "lyr-route-bg" : undefined;
    map.addLayer(
      {
        id: "lyr-barrios",
        type: "line",
        source: "src-barrios",
        paint: {
          "line-color": "#8b7aa8",
          "line-width": ["interpolate", ["linear"], ["zoom"], 11, 0.8, 15, 1.6],
          "line-opacity": 0.7,
          "line-dasharray": [3, 2],
        },
      },
      antes,
    );
    map.addLayer(
      {
        id: "lyr-barrios-lbl",
        type: "symbol",
        source: "src-barrios-lbl",
        minzoom: 11.5,
        maxzoom: 16,
        layout: {
          "text-field": ["get", "nombre"],
          "text-transform": "uppercase",
          "text-font": ["Noto Sans Regular"],
          "text-size": ["interpolate", ["linear"], ["zoom"], 11.5, 10, 14, 13],
          "text-letter-spacing": 0.08,
          "text-max-width": 7,
        },
        paint: {
          "text-color": "#6d5a8c",
          "text-halo-color": "#ffffff",
          "text-halo-width": 1.6,
          "text-opacity": 0.9,
        },
      },
      antes,
    );
  } catch (err) {
    // Sin barrios el mapa funciona igual; vuelven a aparecer los de OSM
    console.warn("barrios", err);
    if (map.getLayer("place_suburbs")) map.setLayoutProperty("place_suburbs", "visibility", "visible");
  }
}

/** Capas que responden al click del usuario. */
const CLICKABLE: LayerKey[] = [
  "subte",
  "ecobici",
  "colectivos",
  "taxis",
  "trenes",
  "ciclovias",
  "premetro",
];

/** Orden de apilado: las capas de puntos quedan siempre arriba. */
const POINT_LAYERS = [
  "lyr-ciclovias",
  "lyr-trenes-est",
  "lyr-subte-est",
  "lyr-premetro-est",
  "lyr-taxis",
  "lyr-ecobici",
  "lyr-colectivos",
  "lyr-subte-labels",
  "lyr-ecobici-labels",
];

type RouteGeometry = { type: "LineString"; coordinates: [number, number][] };
type TransitGeo = {
  type: "FeatureCollection";
  features: {
    type: "Feature";
    geometry:
      | { type: "LineString"; coordinates: [number, number][] }
      | { type: "Point"; coordinates: [number, number] };
    properties: Record<string, unknown>;
  }[];
} | null;

interface Props {
  visibility: LayerVisibility;
  colectivosFiltro: string;
  favoritos: Favorito[];
  placing: boolean;
  pendingPick: { lng: number; lat: number } | null;
  searchResult: { lng: number; lat: number; label: string } | null;
  flyTarget: { lng: number; lat: number; zoom?: number } | null;
  routeGeo: RouteGeometry | null;
  routePoints: { a: { lng: number; lat: number } | null; b: { lng: number; lat: number } | null } | null;
  routeColor: string;
  transitGeo: TransitGeo;
  onSelect: (sel: SeleccionMapa | null) => void;
  onPick: (lng: number, lat: number) => void;
  /** El mapa se creó (antes de cargar estilo y tiles): momento de restaurar el estado de la URL. */
  onReady?: () => void;
  /** Centro y zoom al terminar cada movimiento. */
  onMoveEnd?: (v: Vista) => void;
  /** Elección en el menú contextual de un punto o feature del mapa. */
  onMenu?: (accion: AccionMenu, p: { lng: number; lat: number; sel: SeleccionMapa | null }) => void;
}

export type AccionMenu = "desde" | "hasta" | "info";

export default function MapView({
  visibility,
  colectivosFiltro,
  favoritos,
  placing,
  pendingPick,
  searchResult,
  flyTarget,
  routeGeo,
  routePoints,
  routeColor,
  transitGeo,
  onSelect,
  onPick,
  onReady,
  onMoveEnd,
  onMenu,
}: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const readyRef = useRef(false);
  const initialized = useRef<Set<LayerKey>>(new Set());
  const timers = useRef<Record<string, ReturnType<typeof setInterval>>>({});
  const markers = useRef<maplibregl.Marker[]>([]);
  const pickMarker = useRef<maplibregl.Marker | null>(null);
  const searchMarker = useRef<maplibregl.Marker | null>(null);
  const routeMarkerA = useRef<maplibregl.Marker | null>(null);
  const routeMarkerB = useRef<maplibregl.Marker | null>(null);
  const stopMarkers = useRef<maplibregl.Marker[]>([]);
  const colectivosFiltroRef = useRef(colectivosFiltro);

  // Props vivos para los handlers registrados una sola vez.
  const placingRef = useRef(placing);
  const onSelectRef = useRef(onSelect);
  const onPickRef = useRef(onPick);
  const onReadyRef = useRef(onReady);
  const onMoveEndRef = useRef(onMoveEnd);
  const onMenuRef = useRef(onMenu);
  const menuPopup = useRef<maplibregl.Popup | null>(null);
  placingRef.current = placing;
  onSelectRef.current = onSelect;
  onPickRef.current = onPick;
  onReadyRef.current = onReady;
  onMoveEndRef.current = onMoveEnd;
  onMenuRef.current = onMenu;
  colectivosFiltroRef.current = colectivosFiltro;

  /* --- Crear el mapa una sola vez --- */
  useEffect(() => {
    if (mapRef.current || !containerRef.current) return;

    // Vista inicial desde un link compartido (?lat=&lng=&zoom=)
    const vista = leerUrl(window.location.search).vista;
    const map = new maplibregl.Map({
      container: containerRef.current,
      style: MAP_STYLE,
      center: vista ? [vista.lng, vista.lat] : CENTRO_CABA,
      zoom: vista?.zoom ?? 12,
      attributionControl: false,
    });
    mapRef.current = map;

    map.addControl(
      new maplibregl.NavigationControl({ showCompass: false }),
      "bottom-right",
    );
    map.addControl(
      new maplibregl.GeolocateControl({
        positionOptions: { enableHighAccuracy: true },
        trackUserLocation: true,
      }),
      "bottom-right",
    );
    map.addControl(
      new maplibregl.AttributionControl({
        compact: true,
        customAttribution:
          'Datos: <a href="https://data.buenosaires.gob.ar" target="_blank">BA Data</a> · API Transporte GCBA · USIG',
      }),
      "bottom-left",
    );

    map.on("load", () => {
      readyRef.current = true;
      personalizarBase(map);

      // Fuente y capas de ruta (siempre presentes, inicialmente vacías)
      map.addSource("src-route", {
        type: "geojson",
        data: { type: "FeatureCollection", features: [] },
      });
      map.addLayer({
        id: "lyr-route-bg",
        type: "line",
        source: "src-route",
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": "#ffffff", "line-width": 9, "line-opacity": 0.9 },
      });
      map.addLayer({
        id: "lyr-route",
        type: "line",
        source: "src-route",
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": "#00d4ff", "line-width": 4 },
      });

      // Transit network overlay — data-driven color per feature
      map.addSource("src-transit", {
        type: "geojson",
        data: { type: "FeatureCollection", features: [] },
      });
      map.addLayer({
        id: "lyr-transit-bg",
        type: "line",
        source: "src-transit",
        filter: ["!", ["has", "isWalk"]],
        layout: { "line-cap": "round", "line-join": "round" },
        paint: {
          "line-color": "#ffffff",
          "line-width": 10,
          "line-opacity": 0.9,
        },
      });
      map.addLayer({
        id: "lyr-transit",
        type: "line",
        source: "src-transit",
        filter: ["!", ["has", "isWalk"]],
        layout: { "line-cap": "round", "line-join": "round" },
        paint: {
          "line-color": ["coalesce", ["get", "lineColor"], "#00aeef"],
          "line-width": 5,
          "line-opacity": 0.9,
        },
      });
      // Walking segments — puntos oscuros sobre un borde blanco (se leen en la base clara)
      map.addLayer({
        id: "lyr-walk-bg",
        type: "line",
        source: "src-transit",
        filter: ["has", "isWalk"],
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": "#ffffff", "line-width": 8, "line-opacity": 0.85 },
      });
      map.addLayer({
        id: "lyr-walk",
        type: "line",
        source: "src-transit",
        filter: ["has", "isWalk"],
        // Round caps on short dashes render as a dotted "walk here" line
        layout: { "line-cap": "round", "line-join": "round" },
        paint: {
          "line-color": "#334155",
          "line-width": 4,
          "line-opacity": 0.95,
          "line-dasharray": [0.6, 1.8],
        },
      });

      // Official neighbourhood limits once the base map is on screen
      map.once("idle", () => void agregarBarrios(map));
      syncLayers();
      syncMarkers();
      const r = rutaRef.current;
      pintarColorRuta(map, r.routeColor);
      dibujarRuta(map, r.routeGeo);
      dibujarTransit(map, r.transitGeo, stopMarkers);
    });
    // The trip in the URL is computed in parallel with the style and tiles
    onReadyRef.current?.();

    map.on("moveend", () => {
      const c = map.getCenter();
      onMoveEndRef.current?.({ lng: c.lng, lat: c.lat, zoom: map.getZoom() });
    });

    /** Abre el menú contextual en un punto, sobre el feature clickeable que haya ahí. */
    function abrirMenu(point: maplibregl.Point, lngLat: maplibregl.LngLat) {
      const capas = CLICKABLE.map((k) => [k, clickLayerId(k)] as const).filter(
        (x): x is readonly [LayerKey, string] => !!x[1] && !!map.getLayer(x[1]),
      );
      const hit = capas.length
        ? map.queryRenderedFeatures(point, { layers: capas.map((c) => c[1]) })[0]
        : undefined;
      const key = hit && capas.find((c) => c[1] === hit.layer.id)?.[0];
      const sel = hit && key ? buildSeleccion(key, hit.properties ?? {}, lngLat.lng, lngLat.lat) : null;
      // Un feature puntual se ubica en su propia posición, no donde cayó el click
      const at: [number, number] =
        sel && hit?.geometry.type === "Point"
          ? (hit.geometry.coordinates as [number, number])
          : [lngLat.lng, lngLat.lat];
      if (sel) {
        sel.lng = at[0];
        sel.lat = at[1];
      }

      const el = document.createElement("div");
      el.setAttribute("role", "menu");
      const cerrar = document.createElement("button");
      cerrar.type = "button";
      cerrar.className = "ctx-menu-close";
      cerrar.setAttribute("aria-label", "Cerrar menú");
      cerrar.textContent = "×";
      cerrar.addEventListener("click", cerrarMenu);
      el.append(cerrar);
      if (sel) {
        const t = document.createElement("div");
        t.className = "ctx-menu-title";
        t.textContent = sel.title;
        el.append(t);
      }
      const items: [AccionMenu, string, string, string][] = [
        ["desde", "Desde aquí", "A", "#34d399"],
        ["hasta", "Hasta aquí", "B", "#fb7185"],
        ["info", "Más información", "i", "#8b91a3"],
      ];
      for (const [accion, label, letra, color] of items) {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "ctx-menu-item";
        b.setAttribute("role", "menuitem");
        const dot = document.createElement("span");
        dot.className = "ctx-menu-dot";
        dot.style.background = color;
        dot.textContent = letra;
        b.append(dot, label);
        b.addEventListener("click", () => {
          menuPopup.current?.remove();
          onMenuRef.current?.(accion, { lng: at[0], lat: at[1], sel });
        });
        el.append(b);
      }
      menuPopup.current?.remove();
      menuPopup.current = new maplibregl.Popup({
        closeButton: false,
        // El cierre por click en el mapa lo maneja el handler de "click"
        closeOnClick: false,
        className: "ctx-popup",
        offset: 10,
        maxWidth: "260px",
      })
        .setLngLat(at)
        .setDOMContent(el)
        .addTo(map);
      (el.querySelector(".ctx-menu-item") as HTMLButtonElement | null)?.focus({ preventScroll: true });
    }

    function cerrarMenu() {
      menuPopup.current?.remove();
      menuPopup.current = null;
    }
    const alTeclear = (e: KeyboardEvent) => {
      if (e.key === "Escape" && menuPopup.current) cerrarMenu();
    };
    document.addEventListener("keydown", alTeclear);

    // Click (o click derecho): menú contextual; en modo "colocar pin" marca el punto.
    map.on("click", (e) => {
      if (placingRef.current) {
        onPickRef.current(e.lngLat.lng, e.lngLat.lat);
        return;
      }
      onSelectRef.current(null);
      // Con el menú abierto, un click en el mapa solo lo cierra (no abre otro)
      if (menuPopup.current?.isOpen()) {
        cerrarMenu();
        return;
      }
      if (onMenuRef.current) abrirMenu(e.point, e.lngLat);
    });
    map.on("contextmenu", (e) => {
      e.preventDefault();
      if (!placingRef.current && onMenuRef.current) abrirMenu(e.point, e.lngLat);
    });

    // Long-press en pantallas táctiles (el navegador no dispara contextmenu en todos)
    let pressTimer: ReturnType<typeof setTimeout> | null = null;
    const cancelarPress = () => {
      if (pressTimer) clearTimeout(pressTimer);
      pressTimer = null;
    };
    map.on("touchstart", (e) => {
      cancelarPress();
      if (e.originalEvent.touches.length !== 1) return;
      pressTimer = setTimeout(() => {
        pressTimer = null;
        if (!placingRef.current && onMenuRef.current) abrirMenu(e.point, e.lngLat);
      }, 550);
    });
    map.on("touchmove", cancelarPress);
    map.on("touchend", cancelarPress);
    map.on("movestart", cancelarPress);

    const timersAlMontar = timers.current;
    return () => {
      document.removeEventListener("keydown", alTeclear);
      Object.values(timersAlMontar).forEach(clearInterval);
      map.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* --- Crea fuentes y capas para un modo (lazy) --- */
  function initLayer(key: LayerKey) {
    const map = mapRef.current!;
    if (initialized.current.has(key)) return;
    initialized.current.add(key);

    const ds = "/datasets";

    if (key === "subte") {
      map.addSource("src-subte-red", {
        type: "geojson",
        data: `${ds}/subte/red_subte.geojson`,
      });
      map.addSource("src-subte-est", {
        type: "geojson",
        data: `${ds}/subte/estaciones_de_subte.geojson`,
      });
      map.addLayer({
        id: "lyr-subte-red",
        type: "line",
        source: "src-subte-red",
        paint: {
          "line-width": 3.5,
          "line-color": [
            "match",
            ["get", "nombre"],
            "Linea A", SUBTE_COLORS.A,
            "Linea B", SUBTE_COLORS.B,
            "Linea C", SUBTE_COLORS.C,
            "Linea D", SUBTE_COLORS.D,
            "Linea E", SUBTE_COLORS.E,
            "Linea H", SUBTE_COLORS.H,
            "#888888",
          ],
        },
      });
      map.addLayer({
        id: "lyr-subte-est",
        type: "circle",
        source: "src-subte-est",
        paint: {
          "circle-radius": ["interpolate", ["linear"], ["zoom"], 11, 3.5, 15, 7],
          "circle-color": [
            "match",
            ["get", "linea"],
            "A", SUBTE_COLORS.A,
            "B", SUBTE_COLORS.B,
            "C", SUBTE_COLORS.C,
            "D", SUBTE_COLORS.D,
            "E", SUBTE_COLORS.E,
            "H", SUBTE_COLORS.H,
            "#cccccc",
          ],
          "circle-stroke-width": 1.6,
          "circle-stroke-color": "#ffffff",
        },
      });
      map.addLayer({
        id: "lyr-subte-labels",
        type: "symbol",
        source: "src-subte-est",
        minzoom: 14,
        layout: {
          "text-field": ["coalesce", ["get", "estacion"], ""],
          "text-size": 11,
          "text-offset": [0, 1.3],
          "text-anchor": "top",
          "text-font": ["Noto Sans Regular"],
          "text-max-width": 8,
        },
        paint: {
          "text-color": "#1f2937",
          "text-halo-color": "#ffffff",
          "text-halo-width": 1.5,
        },
      });
    }

    if (key === "trenes") {
      map.addSource("src-trenes-red", {
        type: "geojson",
        data: `${ds}/trenes/red.geojson`,
      });
      map.addSource("src-trenes-est", {
        type: "geojson",
        data: `${ds}/trenes/estaciones.geojson`,
      });
      map.addLayer({
        id: "lyr-trenes-red",
        type: "line",
        source: "src-trenes-red",
        layout: { "line-cap": "round", "line-join": "round" },
        // Each line in its own color (set by scripts/build-trenes.py)
        paint: { "line-color": ["get", "color"], "line-width": 2.6, "line-opacity": 0.85 },
      });
      map.addLayer({
        id: "lyr-trenes-est",
        type: "circle",
        source: "src-trenes-est",
        paint: {
          "circle-radius": ["interpolate", ["linear"], ["zoom"], 11, 3, 15, 6],
          "circle-color": ["get", "color"],
          "circle-stroke-width": 1.4,
          "circle-stroke-color": "#ffffff",
        },
      });
    }

    if (key === "ciclovias") {
      map.addSource("src-ciclovias", {
        type: "geojson",
        data: `${ds}/ciclovias/ciclovias.geojson`,
      });
      map.addLayer({
        id: "lyr-ciclovias",
        type: "line",
        source: "src-ciclovias",
        paint: { "line-color": "#84cc16", "line-width": 2, "line-opacity": 0.75 },
      });
    }

    if (key === "premetro") {
      map.addSource("src-premetro", {
        type: "geojson",
        data: `${ds}/premetro/red.geojson`,
      });
      map.addSource("src-premetro-est", {
        type: "geojson",
        data: `${ds}/premetro/estaciones.geojson`,
      });
      map.addLayer({
        id: "lyr-premetro",
        type: "line",
        source: "src-premetro",
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": PREMETRO_COLOR, "line-width": 3 },
      });
      map.addLayer({
        id: "lyr-premetro-est",
        type: "circle",
        source: "src-premetro-est",
        paint: {
          "circle-radius": ["interpolate", ["linear"], ["zoom"], 11, 2.5, 15, 5],
          "circle-color": PREMETRO_COLOR,
          "circle-stroke-width": 1.4,
          "circle-stroke-color": "#ffffff",
        },
      });
    }

    if (key === "taxis") {
      map.addSource("src-taxis", {
        type: "geojson",
        data: `${ds}/taxis/paradas_taxis.geojson`,
      });
      map.addLayer({
        id: "lyr-taxis",
        type: "circle",
        source: "src-taxis",
        paint: {
          "circle-radius": ["interpolate", ["linear"], ["zoom"], 11, 3, 15, 6],
          "circle-color": "#ffcc00",
          "circle-stroke-width": 1.3,
          "circle-stroke-color": "#ffffff",
        },
      });
    }

    if (key === "ecobici") {
      map.addSource("src-ecobici", {
        type: "geojson",
        data: { type: "FeatureCollection", features: [] },
      });
      map.addLayer({
        id: "lyr-ecobici",
        type: "circle",
        source: "src-ecobici",
        paint: {
          "circle-radius": ["interpolate", ["linear"], ["zoom"], 11, 4, 15, 8],
          "circle-color": [
            "case",
            ["get", "offline"],
            "#4b5563",
            ["step", ["get", "bikes"], "#ef4444", 1, "#f59e0b", 4, "#22c55e"],
          ],
          "circle-stroke-width": 1.6,
          "circle-stroke-color": "#ffffff",
        },
      });
      map.addLayer({
        id: "lyr-ecobici-labels",
        type: "symbol",
        source: "src-ecobici",
        minzoom: 14,
        layout: {
          "text-field": ["coalesce", ["get", "name"], ""],
          "text-size": 10,
          "text-offset": [0, 1.3],
          "text-anchor": "top",
          "text-font": ["Noto Sans Regular"],
          "text-max-width": 10,
        },
        paint: {
          "text-color": "#15803d",
          "text-halo-color": "#ffffff",
          "text-halo-width": 1.5,
        },
      });
    }

    if (key === "colectivos") {
      map.addSource("src-colectivos", {
        type: "geojson",
        data: { type: "FeatureCollection", features: [] },
      });
      map.addLayer({
        id: "lyr-colectivos",
        type: "circle",
        source: "src-colectivos",
        paint: {
          "circle-radius": ["interpolate", ["linear"], ["zoom"], 11, 3, 15, 6],
          "circle-color": "#ff7a00",
          "circle-stroke-width": 1.2,
          "circle-stroke-color": "#ffffff",
        },
      });
    }

    // Cursor + click para capas interactivas.
    const interactiveLayer = clickLayerId(key);
    if (interactiveLayer) {
      map.on("mouseenter", interactiveLayer, () => {
        if (!placingRef.current)
          map.getCanvas().style.cursor = "pointer";
      });
      map.on("mouseleave", interactiveLayer, () => {
        map.getCanvas().style.cursor = "";
      });
    }

    restack();
  }

  /** Reordena para que los puntos queden sobre las lineas. */
  function restack() {
    const map = mapRef.current!;
    POINT_LAYERS.forEach((id) => {
      if (map.getLayer(id)) map.moveLayer(id);
    });
  }

  /* --- Sincroniza visibilidad de capas con el estado --- */
  function syncLayers() {
    const map = mapRef.current;
    if (!map || !readyRef.current) return;

    (Object.keys(visibility) as LayerKey[]).forEach((key) => {
      const on = visibility[key];
      if (on) initLayer(key);
      layerIdsOf(key).forEach((id) => {
        if (map.getLayer(id)) {
          map.setLayoutProperty(id, "visibility", on ? "visible" : "none");
        }
      });
      // Polling de datos en vivo.
      if (key === "ecobici" || key === "colectivos") {
        if (on) startLive(key);
        else stopLive(key);
      }
    });
  }

  function startLive(key: "ecobici" | "colectivos") {
    if (timers.current[key]) return;
    refreshLive(key);
    const ms = key === "ecobici" ? 30000 : 20000;
    timers.current[key] = setInterval(() => refreshLive(key), ms);
  }
  function stopLive(key: "ecobici" | "colectivos") {
    if (timers.current[key]) {
      clearInterval(timers.current[key]);
      delete timers.current[key];
    }
  }
  async function refreshLive(key: "ecobici" | "colectivos") {
    const map = mapRef.current;
    if (!map) return;
    try {
      const filtro = colectivosFiltroRef.current;
      const url =
        key === "colectivos" && filtro.trim()
          ? `/api/transporte/colectivos?linea=${encodeURIComponent(filtro.trim())}`
          : `/api/transporte/${key}`;
      const res = await fetch(url);
      if (!res.ok) return;
      const geojson = await res.json();
      const src = map.getSource(`src-${key}`) as maplibregl.GeoJSONSource | undefined;
      src?.setData(geojson);
    } catch {
      /* error transitorio: reintenta en el proximo tick */
    }
  }

  /* --- Marcadores DOM: favoritos, pick y busqueda --- */
  function syncMarkers() {
    const map = mapRef.current;
    if (!map || !readyRef.current) return;

    markers.current.forEach((m) => m.remove());
    markers.current = favoritos.map((f) => {
      const el = document.createElement("div");
      el.className = "fav-marker";
      el.textContent = "⭐";
      el.title = f.label;
      el.addEventListener("click", (ev) => {
        ev.stopPropagation();
        onSelectRef.current({
          kind: "favorito",
          title: f.label,
          subtitle: f.address ?? undefined,
          lng: f.lng,
          lat: f.lat,
          color: "#facc15",
          rows: [],
        });
      });
      return new maplibregl.Marker({ element: el, anchor: "bottom" })
        .setLngLat([f.lng, f.lat])
        .addTo(map);
    });
  }

  /* --- Efectos reactivos --- */
  useEffect(() => {
    syncLayers();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visibility]);

  useEffect(() => {
    // Cambio de filtro de colectivos: refresca si esta visible.
    if (visibility.colectivos) refreshLive("colectivos");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [colectivosFiltro]);

  useEffect(() => {
    syncMarkers();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [favoritos]);

  useEffect(() => {
    const map = mapRef.current;
    if (map) map.getCanvas().style.cursor = placing ? "crosshair" : "";
  }, [placing]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    pickMarker.current?.remove();
    pickMarker.current = null;
    if (pendingPick) {
      const el = document.createElement("div");
      el.className = "pick-marker";
      el.textContent = "\u{1F4CD}";
      pickMarker.current = new maplibregl.Marker({ element: el, anchor: "bottom" })
        .setLngLat([pendingPick.lng, pendingPick.lat])
        .addTo(map);
    }
  }, [pendingPick]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    searchMarker.current?.remove();
    searchMarker.current = null;
    if (searchResult) {
      const el = document.createElement("div");
      el.className = "pick-marker";
      el.style.pointerEvents = "none";
      el.textContent = "\u{1F3AF}";
      searchMarker.current = new maplibregl.Marker({ element: el, anchor: "bottom" })
        .setLngLat([searchResult.lng, searchResult.lat])
        .addTo(map);
    }
  }, [searchResult]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    routeMarkerA.current?.remove();
    routeMarkerA.current = null;
    routeMarkerB.current?.remove();
    routeMarkerB.current = null;
    if (routePoints?.a) {
      const el = document.createElement("div");
      el.className = "pick-marker";
      el.textContent = "\u{1F7E2}";
      routeMarkerA.current = new maplibregl.Marker({ element: el, anchor: "bottom" })
        .setLngLat([routePoints.a.lng, routePoints.a.lat])
        .addTo(map);
    }
    if (routePoints?.b) {
      const el = document.createElement("div");
      el.className = "pick-marker";
      el.textContent = "\u{1F3C1}";
      routeMarkerB.current = new maplibregl.Marker({ element: el, anchor: "bottom" })
        .setLngLat([routePoints.b.lng, routePoints.b.lat])
        .addTo(map);
    }
    // Frame the whole trip once both ends are known
    if (routePoints?.a && routePoints?.b) {
      // extend() orders the corners; a raw [a, b] pair is read as [sw, ne]
      // and wraps around the globe when a is east of b
      const bounds = new maplibregl.LngLatBounds()
        .extend([routePoints.a.lng, routePoints.a.lat])
        .extend([routePoints.b.lng, routePoints.b.lat]);
      map.fitBounds(bounds, { padding: 80, maxZoom: 15, duration: 900 });
    }
  }, [routePoints]);

  useEffect(() => {
    const map = mapRef.current;
    if (map && flyTarget) {
      map.flyTo({
        center: [flyTarget.lng, flyTarget.lat],
        zoom: flyTarget.zoom ?? 15,
        duration: 1100,
      });
    }
  }, [flyTarget]);

  // Route data can arrive before the map's "load" (the trip in the URL is
  // computed in parallel): keep the latest values and draw them on load
  const rutaRef = useRef({ routeColor, routeGeo, transitGeo });

  useEffect(() => {
    rutaRef.current.routeColor = routeColor;
    const map = mapRef.current;
    if (map && readyRef.current) pintarColorRuta(map, routeColor);
  }, [routeColor]);

  useEffect(() => {
    rutaRef.current.routeGeo = routeGeo;
    const map = mapRef.current;
    if (map && readyRef.current) dibujarRuta(map, routeGeo);
  }, [routeGeo]);

  useEffect(() => {
    rutaRef.current.transitGeo = transitGeo;
    const map = mapRef.current;
    if (map && readyRef.current) dibujarTransit(map, transitGeo, stopMarkers);
  }, [transitGeo]);

  // Estilo inline: la CSS de MapLibre (.maplibregl-map) pisaria una clase de
  // Tailwind por el orden de capas. Inline gana siempre.
  return (
    <div
      ref={containerRef}
      style={{ position: "absolute", inset: 0, width: "100%", height: "100%" }}
    />
  );
}

/* ----------------- helpers ----------------- */

function pintarColorRuta(map: maplibregl.Map, color: string) {
  if (map.getLayer("lyr-route")) map.setPaintProperty("lyr-route", "line-color", color);
}

function dibujarRuta(map: maplibregl.Map, routeGeo: RouteGeometry | null) {
  const src = map.getSource("src-route") as maplibregl.GeoJSONSource | undefined;
  if (!src) return;
  src.setData(
    routeGeo
      ? { type: "FeatureCollection", features: [{ type: "Feature", geometry: routeGeo, properties: {} }] }
      : { type: "FeatureCollection", features: [] },
  );
}

/** Transit legs, board/transfer/alight markers, and the viewport fitted to the trip. */
function dibujarTransit(
  map: maplibregl.Map,
  transitGeo: TransitGeo,
  marcadores: { current: maplibregl.Marker[] },
) {
  const src = map.getSource("src-transit") as maplibregl.GeoJSONSource | undefined;
  if (!src) return;
    src.setData(transitGeo ?? { type: "FeatureCollection", features: [] });

  // Board / transfer / alight stations as labelled markers
  marcadores.current.forEach((m) => m.remove());
  marcadores.current = [];
  const STOP_LABEL: Record<string, string> = {
    board: "Subir",
    transfer: "Combinar",
    alight: "Bajar",
  };
  for (const f of transitGeo?.features ?? []) {
    const p = f.properties;
    if (f.geometry.type !== "Point" || typeof p.stop !== "string") continue;
    const el = document.createElement("div");
    el.className = "transit-stop";
    el.style.setProperty("--stop-color", String(p.lineColor ?? "#00aeef"));
    const dot = document.createElement("span");
    dot.className = "transit-stop-dot";
    const label = document.createElement("span");
    label.className = "transit-stop-label";
    label.textContent = `${STOP_LABEL[p.stop] ?? ""} · ${String(p.name ?? "")}`;
    el.append(dot, label);
    marcadores.current.push(
      new maplibregl.Marker({ element: el, anchor: "left", offset: [-7, 0] })
        .setLngLat(f.geometry.coordinates)
        .addTo(map),
    );
  }

  // Position transit layers above static line layers, below station dots
  if (map.getLayer("lyr-transit")) {
    const firstPoint = POINT_LAYERS.find((id) => map.getLayer(id));
    if (firstPoint) {
      map.moveLayer("lyr-transit-bg", firstPoint);
      map.moveLayer("lyr-transit", firstPoint);
      if (map.getLayer("lyr-walk-bg")) map.moveLayer("lyr-walk-bg", firstPoint);
      if (map.getLayer("lyr-walk")) map.moveLayer("lyr-walk", firstPoint);
    }
  }

  // Fit the viewport to the exact visible geometry
  if (transitGeo && transitGeo.features.length > 0) {
    const bounds = new maplibregl.LngLatBounds();
    for (const f of transitGeo.features) {
      if (f.geometry.type === "Point") bounds.extend(f.geometry.coordinates);
      else for (const coord of f.geometry.coordinates) bounds.extend(coord);
    }
    if (!bounds.isEmpty()) {
      map.fitBounds(bounds, { padding: 60, maxZoom: 15, duration: 900 });
    }
  }

  // Hide the walking route line while transit network is shown
  if (map.getLayer("lyr-route")) {
    const vis = transitGeo ? "none" : "visible";
    map.setLayoutProperty("lyr-route", "visibility", vis);
    map.setLayoutProperty("lyr-route-bg", "visibility", vis);
  }
}

function clickLayerId(key: LayerKey): string | null {
  const map: Partial<Record<LayerKey, string>> = {
    subte: "lyr-subte-est",
    trenes: "lyr-trenes-est",
    taxis: "lyr-taxis",
    ecobici: "lyr-ecobici",
    colectivos: "lyr-colectivos",
    ciclovias: "lyr-ciclovias",
    premetro: "lyr-premetro-est",
  };
  return CLICKABLE.includes(key) ? (map[key] ?? null) : null;
}

function layerIdsOf(key: LayerKey): string[] {
  switch (key) {
    case "subte":
      return ["lyr-subte-red", "lyr-subte-est", "lyr-subte-labels"];
    case "trenes":
      return ["lyr-trenes-red", "lyr-trenes-est"];
    case "ciclovias":
      return ["lyr-ciclovias"];
    case "premetro":
      return ["lyr-premetro", "lyr-premetro-est"];
    case "taxis":
      return ["lyr-taxis"];
    case "ecobici":
      return ["lyr-ecobici", "lyr-ecobici-labels"];
    case "colectivos":
      return ["lyr-colectivos"];
  }
}

type Props2 = Record<string, unknown>;
const str = (p: Props2, k: string) => (p[k] == null ? "" : String(p[k]));
const num = (p: Props2, k: string) => Number(p[k] ?? 0);

function buildSeleccion(
  key: LayerKey,
  p: Props2,
  lng: number,
  lat: number,
): SeleccionMapa {
  switch (key) {
    case "subte":
      return {
        kind: "subte",
        title: str(p, "estacion") || "Estacion de subte",
        subtitle: `Linea ${str(p, "linea")}`,
        lng,
        lat,
        color: SUBTE_COLORS[str(p, "linea")] ?? "#00aeef",
        rows: [],
      };
    case "premetro":
      return {
        kind: "premetro",
        title: str(p, "estacion") || "Estacion de premetro",
        subtitle: "Premetro",
        lng,
        lat,
        color: PREMETRO_COLOR,
        rows: [],
      };
    case "ecobici": {
      const offline = p.offline === true;
      return {
        kind: "ecobici",
        title: str(p, "name") || "Estacion EcoBici",
        subtitle: str(p, "address"),
        lng,
        lat,
        color: offline ? "#6b7280" : "#22c55e",
        rows: offline
          ? [{ label: "Estado", value: "Fuera de servicio" }]
          : [
              { label: "Bicis disponibles", value: String(num(p, "bikes")) },
              { label: "Mecanicas", value: String(num(p, "mechanical")) },
              { label: "Electricas", value: String(num(p, "ebikes")) },
              { label: "Anclajes libres", value: String(num(p, "docks")) },
            ],
      };
    }
    case "colectivos":
      return {
        kind: "colectivos",
        title: `Linea ${str(p, "linea")}`,
        subtitle: str(p, "destino"),
        lng,
        lat,
        color: "#ff7a00",
        rows: [
          { label: "Empresa", value: str(p, "empresa") || "-" },
          { label: "Velocidad", value: `${num(p, "velocidad")} km/h` },
        ],
      };
    case "taxis":
      return {
        kind: "taxis",
        title: "Parada de taxi",
        subtitle: str(p, "dirreccion"),
        lng,
        lat,
        color: "#ffcc00",
        rows: [
          { label: "Barrio", value: str(p, "barrio") || "-" },
          { label: "Comuna", value: str(p, "comuna") || "-" },
        ],
      };
    case "trenes":
      return {
        kind: "trenes",
        title: str(p, "nombre") || "Estacion de tren",
        subtitle: str(p, "linea"),
        lng,
        lat,
        color: str(p, "color") || "#2dd4bf",
        rows: [
          { label: "Ramal", value: str(p, "ramal") || "-" },
          { label: "Barrio", value: str(p, "barrio") || "-" },
        ],
      };
    case "ciclovias":
      return {
        kind: "ciclovias",
        title: "Ciclovia",
        subtitle: str(p, "nombre"),
        lng,
        lat,
        color: "#84cc16",
        rows: [
          { label: "Tipo", value: str(p, "tipo") || "-" },
          { label: "Barrio", value: str(p, "barrio") || "-" },
        ],
      };
    default:
      return {
        kind: key,
        title: "Punto",
        lng,
        lat,
        color: "#00d4ff",
        rows: [],
      };
  }
}

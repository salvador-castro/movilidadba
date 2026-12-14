"use client";

import { useCallback, useRef, useState, useSyncExternalStore } from "react";

const QUERY_MOVIL = "(max-width: 767px)";

/** true en pantallas chicas. En el servidor (y al hidratar) es false: se arranca con el layout de escritorio. */
export function useEsMovil(): boolean {
  return useSyncExternalStore(
    (cb) => {
      const mq = window.matchMedia(QUERY_MOVIL);
      mq.addEventListener("change", cb);
      return () => mq.removeEventListener("change", cb);
    },
    () => window.matchMedia(QUERY_MOVIL).matches,
    () => false,
  );
}

export type EstadoHoja = "colapsado" | "medio" | "completo";
const ORDEN: EstadoHoja[] = ["colapsado", "medio", "completo"];

/** Alto visible de cada estado. */
const ALTO_CSS: Record<EstadoHoja, string> = {
  colapsado: "128px",
  medio: "52dvh",
  completo: "calc(100dvh - 16px)",
};

function altoPx(e: EstadoHoja): number {
  const vh = window.innerHeight;
  if (e === "colapsado") return 128;
  if (e === "medio") return vh * 0.52;
  return vh - 16;
}

/**
 * Bottom sheet arrastrable con tres posiciones (colapsado / medio / completo).
 * Se arrastra desde el asa; un toque en el asa alterna entre colapsado y medio.
 * Al soltar va a la posición más cercana, o a la siguiente si se lo lanza.
 */
export function useBottomSheet(inicial: EstadoHoja = "medio") {
  const [estado, setEstado] = useState<EstadoHoja>(inicial);
  const [altoArrastre, setAltoArrastre] = useState<number | null>(null);
  const drag = useRef<{ y: number; t: number; base: number; id: number } | null>(null);

  const onPointerDown = useCallback(
    (e: React.PointerEvent) => {
      if (e.button !== 0) return;
      drag.current = { y: e.clientY, t: e.timeStamp, base: altoPx(estado), id: e.pointerId };
      e.currentTarget.setPointerCapture(e.pointerId);
    },
    [estado],
  );

  const onPointerMove = useCallback((e: React.PointerEvent) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const max = window.innerHeight - 16;
    setAltoArrastre(Math.min(max, Math.max(72, d.base - (e.clientY - d.y))));
  }, []);

  const onPointerUp = useCallback(
    (e: React.PointerEvent) => {
      const d = drag.current;
      if (!d || d.id !== e.pointerId) return;
      drag.current = null;
      const dy = e.clientY - d.y;
      setAltoArrastre(null);
      if (Math.abs(dy) < 6) {
        setEstado((s) => (s === "colapsado" ? "medio" : "colapsado"));
        return;
      }
      const alto = d.base - dy;
      const velocidad = dy / Math.max(1, e.timeStamp - d.t); // px/ms, + hacia abajo
      const cercano = ORDEN.indexOf(
        ORDEN.reduce((best, s) => (Math.abs(altoPx(s) - alto) < Math.abs(altoPx(best) - alto) ? s : best)),
      );
      const actual = ORDEN.indexOf(estado);
      // Un lanzamiento avanza al menos un nivel, sin quedarse antes del más cercano
      let destino = cercano;
      if (velocidad < -0.6) destino = Math.max(cercano, Math.min(ORDEN.length - 1, actual + 1));
      else if (velocidad > 0.6) destino = Math.min(cercano, Math.max(0, actual - 1));
      setEstado(ORDEN[destino]);
    },
    [estado],
  );

  return {
    estado,
    setEstado,
    arrastrando: altoArrastre !== null,
    alto: altoArrastre !== null ? `${altoArrastre}px` : ALTO_CSS[estado],
    asa: {
      onPointerDown,
      onPointerMove,
      onPointerUp,
      onPointerCancel: onPointerUp,
    },
  };
}

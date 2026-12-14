import type { Modo } from "@/lib/planner";

type IconProps = { className?: string };

function Svg({ className, children }: IconProps & { children: React.ReactNode }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className ?? "h-4 w-4"}
    >
      {children}
    </svg>
  );
}

export function IconPie(p: IconProps) {
  return (
    <Svg {...p}>
      <circle cx="13" cy="4" r="1.6" />
      <path d="M9.5 21l2-6 2.5 2.5V21" />
      <path d="M8 11l3-3.5h3l2 3.5 2.5 1" />
      <path d="M11.5 15l.5-4.5" />
      <path d="M8 11l-1 3" />
    </Svg>
  );
}

export function IconBici(p: IconProps) {
  return (
    <Svg {...p}>
      <circle cx="5.5" cy="16.5" r="3.5" />
      <circle cx="18.5" cy="16.5" r="3.5" />
      <path d="M5.5 16.5l4-7h6l3 7" />
      <path d="M9.5 9.5l3 7h-7" />
      <path d="M14 6h2.5" />
    </Svg>
  );
}

export function IconTransporte(p: IconProps) {
  return (
    <Svg {...p}>
      <rect x="5" y="3" width="14" height="14" rx="3" />
      <path d="M5 11h14" />
      <path d="M8 21l1.5-4M16 21l-1.5-4" />
      <circle cx="8.5" cy="14" r=".6" fill="currentColor" />
      <circle cx="15.5" cy="14" r=".6" fill="currentColor" />
    </Svg>
  );
}

export function IconAuto(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M4 16v-4l2-5h12l2 5v4" />
      <path d="M3 16h18v2H3z" />
      <path d="M4 12h16" />
      <circle cx="7.5" cy="18.5" r="1.5" />
      <circle cx="16.5" cy="18.5" r="1.5" />
    </Svg>
  );
}

export function IconSwap(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M8 4v16M8 4L4.5 7.5M8 4l3.5 3.5" />
      <path d="M16 20V4M16 20l-3.5-3.5M16 20l3.5-3.5" />
    </Svg>
  );
}

export function IconDireccion(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M12 21s-6-5.5-6-10.5a6 6 0 0112 0C18 15.5 12 21 12 21z" />
      <circle cx="12" cy="10.5" r="2" />
    </Svg>
  );
}

export function IconEsquina(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M9 3v18M15 3v18M3 9h18M3 15h18" />
    </Svg>
  );
}

export function IconLugar(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M4 21V9l8-5 8 5v12" />
      <path d="M9 21v-6h6v6" />
    </Svg>
  );
}

export const MODO_ICON: Record<Modo, (p: IconProps) => React.ReactElement> = {
  pie: IconPie,
  bici: IconBici,
  transporte: IconTransporte,
  auto: IconAuto,
};

/* --- Maniobras (paso a paso por calle) --- */

export function IconRecto(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M12 20V5M6.5 10.5L12 5l5.5 5.5" />
    </Svg>
  );
}

export function IconDerecha(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M6 20v-7a4 4 0 014-4h8" />
      <path d="M14 5l4 4-4 4" />
    </Svg>
  );
}

export function IconIzquierda(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M18 20v-7a4 4 0 00-4-4H6" />
      <path d="M10 5L6 9l4 4" />
    </Svg>
  );
}

export function IconLeveDerecha(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M8 20v-6l8-8" />
      <path d="M10 6h6v6" />
    </Svg>
  );
}

export function IconLeveIzquierda(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M16 20v-6L8 6" />
      <path d="M14 6H8v6" />
    </Svg>
  );
}

export function IconVuelta(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M8 20V9a4 4 0 018 0v6" />
      <path d="M12 11l4 4 4-4" />
    </Svg>
  );
}

export function IconRotonda(p: IconProps) {
  return (
    <Svg {...p}>
      <circle cx="12" cy="10" r="4" />
      <path d="M12 14v7" />
      <path d="M15 7l4-4M15 3h4v4" />
    </Svg>
  );
}

export function IconSalida(p: IconProps) {
  return (
    <Svg {...p}>
      <circle cx="12" cy="18" r="2.2" fill="currentColor" />
      <path d="M12 15V5M8 9l4-4 4 4" />
    </Svg>
  );
}

export function IconLlegada(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M6 21V4" />
      <path d="M6 4h11l-2 4 2 4H6" />
    </Svg>
  );
}

/* --- Medios de transporte --- */

export function IconColectivo(p: IconProps) {
  return (
    <Svg {...p}>
      <rect x="4" y="3" width="16" height="15" rx="2.5" />
      <path d="M4 11h16M8 18v3M16 18v3" />
      <circle cx="8" cy="14.5" r=".7" fill="currentColor" />
      <circle cx="16" cy="14.5" r=".7" fill="currentColor" />
    </Svg>
  );
}

export function IconSubte(p: IconProps) {
  return (
    <Svg {...p}>
      <circle cx="12" cy="12" r="9" />
      <path d="M8 16V8l4 5 4-5v8" />
    </Svg>
  );
}

export function IconTren(p: IconProps) {
  return (
    <Svg {...p}>
      <rect x="6" y="3" width="12" height="14" rx="3" />
      <path d="M6 11h12M9 21l1.5-4M15 21l-1.5-4" />
      <circle cx="9.5" cy="14" r=".7" fill="currentColor" />
      <circle cx="14.5" cy="14" r=".7" fill="currentColor" />
    </Svg>
  );
}

export function IconCombinar(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M4 8h13l-3-3M20 16H7l3 3" />
    </Svg>
  );
}

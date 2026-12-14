import { instrucciones, type Maniobra } from "@/lib/instrucciones";
import { formatMinutos, type PasoTransporte, type WalkStep } from "@/lib/planner";
import {
  IconColectivo,
  IconCombinar,
  IconDerecha,
  IconIzquierda,
  IconLeveDerecha,
  IconLeveIzquierda,
  IconLlegada,
  IconPie,
  IconRecto,
  IconRotonda,
  IconSalida,
  IconSubte,
  IconTren,
  IconVuelta,
} from "./icons";

type IconCmp = (p: { className?: string }) => React.ReactElement;

const ICONO_MANIOBRA: Record<Maniobra, IconCmp> = {
  salida: IconSalida,
  llegada: IconLlegada,
  recto: IconRecto,
  derecha: IconDerecha,
  izquierda: IconIzquierda,
  "leve-derecha": IconLeveDerecha,
  "leve-izquierda": IconLeveIzquierda,
  vuelta: IconVuelta,
  rotonda: IconRotonda,
};

const ICONO_MEDIO: Record<NonNullable<PasoTransporte["medio"]>, IconCmp> = {
  subte: IconSubte,
  premetro: IconSubte,
  tren: IconTren,
  colectivo: IconColectivo,
};

/* ---------------- Por calle ---------------- */

function PasosCalle({ steps }: { steps: WalkStep[] }) {
  const lista = instrucciones(steps);
  if (!lista.length) return <SinIndicaciones />;
  return (
    <ol className="flex flex-col gap-2.5">
      {lista.map((p, i) => {
        const Icon = ICONO_MANIOBRA[p.maniobra];
        const extremo = p.maniobra === "salida" || p.maniobra === "llegada";
        return (
          <li key={i} className="flex items-start gap-2.5">
            <span
              className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-lg ${
                extremo ? "bg-accent/15 text-accent" : "bg-panel text-ink"
              }`}
            >
              <Icon className="h-4 w-4" />
            </span>
            <span className="pt-0.5 text-xs leading-snug text-ink">{p.texto}</span>
          </li>
        );
      })}
    </ol>
  );
}

/* ---------------- Transporte público ---------------- */

function Chip({ label, color }: { label: string; color: string }) {
  return (
    <span
      className="flex h-5 min-w-5 shrink-0 items-center justify-center rounded px-1 text-[11px] font-bold leading-none text-black"
      style={{ background: color }}
    >
      {label}
    </span>
  );
}

/** Resumen de tramos: 🚶 8 min › [D] 20 min › 🚶 1 min */
function Tramos({ pasos }: { pasos: PasoTransporte[] }) {
  const tramos = pasos.filter((p) => p.tipo === "caminar" || p.tipo === "subir");
  if (!tramos.length) return null;
  return (
    <div className="mb-3 flex flex-wrap items-center gap-1 text-[11px] text-muted">
      {tramos.map((p, i) => {
        const Medio = p.medio ? ICONO_MEDIO[p.medio] : null;
        return (
          <span key={i} className="flex items-center gap-1">
            {i > 0 && <span aria-hidden="true">›</span>}
            <span className="flex items-center gap-1 rounded-md border border-line bg-panel px-1.5 py-0.5">
              {p.tipo === "caminar" ? (
                <IconPie className="h-3.5 w-3.5" />
              ) : (
                <>
                  {Medio && <Medio className="h-3.5 w-3.5" />}
                  {p.linea && p.color && <Chip label={p.linea} color={p.color} />}
                </>
              )}
              <span className="font-semibold text-ink">{formatMinutos(p.duracion)}</span>
            </span>
          </span>
        );
      })}
    </div>
  );
}

/** Color de la barra que une la subida con la bajada, arriba y abajo de cada paso. */
function barrasDeViaje(pasos: PasoTransporte[]): { arriba: string | null; abajo: string | null }[] {
  let enViaje: string | null = null;
  return pasos.map((p) => {
    const arriba = enViaje;
    if (p.tipo === "subir" || p.tipo === "combinar") enViaje = p.color ?? "#8b91a3";
    if (p.tipo === "bajar") enViaje = null;
    return { arriba, abajo: enViaje };
  });
}

function PasosTransporte({ pasos }: { pasos: PasoTransporte[] }) {
  if (!pasos.length) return <SinIndicaciones />;
  const barras = barrasDeViaje(pasos);
  return (
    <>
      <Tramos pasos={pasos} />
      <ol className="flex flex-col">
        {pasos.map((p, i) => {
          const color = p.color ?? "#8b91a3";
          const { arriba: barraArriba, abajo: barraAbajo } = barras[i];
          const Medio = p.medio ? ICONO_MEDIO[p.medio] : null;

          let icono: React.ReactNode;
          if (p.tipo === "subir" && p.linea && p.color) icono = <Chip label={p.linea} color={p.color} />;
          else if (p.tipo === "subir" && Medio) icono = <Medio className="h-4 w-4" />;
          else if (p.tipo === "bajar")
            icono = <span className="h-3 w-3 rounded-full border-[3px] bg-white" style={{ borderColor: color }} />;
          else if (p.tipo === "combinar")
            icono = (
              <span style={{ color }}>
                <IconCombinar className="h-4 w-4" />
              </span>
            );
          else icono = <IconPie className="h-4 w-4 text-muted" />;

          return (
            <li key={i} className="relative flex gap-2.5 pb-2.5 last:pb-0">
              {/* Barra de color entre la subida y la bajada */}
              {barraArriba && (
                <span className="absolute left-[11px] top-0 h-3 w-[3px]" style={{ background: barraArriba }} />
              )}
              {barraAbajo && (
                <span className="absolute bottom-0 left-[11px] top-3 w-[3px]" style={{ background: barraAbajo }} />
              )}
              <span className="relative z-10 flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-panel-soft">
                {icono}
              </span>
              <span className="min-w-0 flex-1 pt-0.5">
                <span
                  className={`block text-xs leading-snug ${
                    p.tipo === "subir" || p.tipo === "combinar" ? "font-semibold text-ink" : "text-ink"
                  }`}
                >
                  {p.texto}
                </span>
              </span>
              {p.duracion > 0 && (
                <span className="shrink-0 pt-0.5 text-[11px] font-semibold text-muted">{formatMinutos(p.duracion)}</span>
              )}
            </li>
          );
        })}
      </ol>
    </>
  );
}

function SinIndicaciones() {
  return <p className="text-xs text-muted">No hay indicaciones para este recorrido.</p>;
}

export default function StepList({
  calle,
  transporte,
}: {
  calle?: WalkStep[];
  transporte?: PasoTransporte[];
}) {
  if (calle) return <PasosCalle steps={calle} />;
  return <PasosTransporte pasos={transporte ?? []} />;
}

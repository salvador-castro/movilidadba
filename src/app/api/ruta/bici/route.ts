import { NextResponse, type NextRequest } from "next/server";
import { rutaUsig } from "@/lib/usigRuteo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Ruta en bici con USIG (prioriza ciclovías). ?olng=&olat=&dlng=&dlat= */
export async function GET(request: NextRequest) {
  const sp = request.nextUrl.searchParams;
  const o = [Number(sp.get("olng")), Number(sp.get("olat"))] as [number, number];
  const d = [Number(sp.get("dlng")), Number(sp.get("dlat"))] as [number, number];
  if (![...o, ...d].every(Number.isFinite)) {
    return NextResponse.json({ error: "Faltan parámetros" }, { status: 400 });
  }
  const ruta = await rutaUsig("bici", o, d, 10000);
  if (!ruta) {
    return NextResponse.json({ error: "No se encontró ruta en bicicleta" }, { status: 404 });
  }
  return NextResponse.json(ruta);
}

import { NextResponse } from "next/server";

export const runtime = "nodejs";

/**
 * La API de Transporte del GCBA no expone alertas de trenes
 * (/trenes/serviceAlerts responde 404), así que informamos que no hay datos
 * en lugar de hacer esperar al cliente por reintentos que nunca funcionan.
 */
export async function GET() {
  return NextResponse.json(
    { lineas: [], disponible: false },
    { headers: { "Cache-Control": "public, s-maxage=3600" } },
  );
}

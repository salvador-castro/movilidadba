import { NextResponse } from "next/server";
import { createClient } from "@/utils/supabase/server";

/**
 * Solo se aceptan rutas internas en `next` ("/algo"). Rechaza "//evil.com",
 * "/\\evil.com", "@evil.com" y URLs absolutas, que permitirían un open redirect.
 */
function destinoSeguro(next: string | null, origin: string): string {
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.startsWith("/\\")) {
    return `${origin}/`;
  }
  const url = new URL(next, origin);
  return url.origin === origin ? url.toString() : `${origin}/`;
}

/** Callback de OAuth (Google): intercambia el code por una sesion. */
export async function GET(request: Request) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get("code");
  const destino = destinoSeguro(searchParams.get("next"), origin);

  if (code) {
    const supabase = await createClient();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) {
      return NextResponse.redirect(destino);
    }
  }

  return NextResponse.redirect(`${origin}/login?error=oauth`);
}

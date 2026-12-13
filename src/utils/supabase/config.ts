/**
 * Config de Supabase tolerante a variables faltantes.
 *
 * La app se puede usar sin iniciar sesión, así que si faltan las variables
 * (p. ej. en previews de Vercel sin ellas, o en CI) no rompemos el build ni el
 * mapa: se usa un host inválido y login/favoritos simplemente no funcionan.
 */
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

export const supabaseConfigurado = Boolean(url && key);

export const SUPABASE_URL = url || "https://supabase-no-configurado.invalid";
export const SUPABASE_KEY = key || "supabase-no-configurado";

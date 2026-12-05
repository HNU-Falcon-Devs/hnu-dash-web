/** Only public Supabase settings are allowed in browser-facing code. */
export function isSupabaseConfigured() {
  return Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY);
}

export function getSupabaseConfig() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) throw new Error("Supabase public configuration is missing");
  return { url, key };
}

/** Identity writes use TLS except for an explicitly local synthetic Supabase endpoint. */
export function isIdentityTransportSafe(): boolean {
  try {
    const { url } = getSupabaseConfig();
    const endpoint = new URL(url);
    return !endpoint.username && !endpoint.password &&
      (endpoint.protocol === "https:" ||
       (endpoint.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(endpoint.hostname)));
  } catch {
    return false;
  }
}

// The service-role client for the Edge Functions. Supabase injects SUPABASE_URL and the project's secret key.
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";

function secretKey(): string {
  const keys = Deno.env.get("SUPABASE_SECRET_KEYS");
  if (keys) {
    const parsed = JSON.parse(keys) as Record<string, string>;
    const key = parsed.default ?? Object.values(parsed)[0];
    if (key) return key;
  }
  const legacy = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!legacy) throw new Error("No Supabase secret key in this function's environment.");
  return legacy;
}

export function supabaseUrl(): string {
  const url = Deno.env.get("SUPABASE_URL");
  if (!url) throw new Error("SUPABASE_URL is not set.");
  return url.replace(/\/+$/, "");
}

export function serviceClient(): SupabaseClient {
  return createClient(supabaseUrl(), secretKey(), { auth: { persistSession: false, autoRefreshToken: false } });
}

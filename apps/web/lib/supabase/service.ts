import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { supabasePublicEnv } from "@/lib/env";

/**
 * Bypasses RLS. Only for the GitHub webhook inbox and linking an installation after the caller's
 * access has been checked. Never import it from code that renders user-controlled queries.
 */
export function createServiceClient(): SupabaseClient | null {
  const secretKey = process.env.SUPABASE_SECRET_KEY;
  if (!secretKey) return null;
  return createClient(supabasePublicEnv().url, secretKey, { auth: { persistSession: false, autoRefreshToken: false } });
}

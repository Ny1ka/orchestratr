import { safeNextPath } from "@/lib/env";
import { redirectToPath } from "@/lib/redirect";
import { createClient } from "@/lib/supabase/server";

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const code = searchParams.get("code");
  const next = safeNextPath(searchParams.get("next"));

  if (code) {
    const supabase = await createClient();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) return redirectToPath(next);
  }

  const login = new URLSearchParams({ error: "callback" });
  if (next !== "/") login.set("next", next);
  return redirectToPath(`/login?${login}`);
}

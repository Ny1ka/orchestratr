import { safeNextPath } from "@/lib/env";
import { redirectToPath } from "@/lib/redirect";

/** The window's last stop after a browser sign-in. The desktop app watches for it to bring itself to the front. */
export function GET(request: Request) {
  return redirectToPath(safeNextPath(new URL(request.url).searchParams.get("next")));
}

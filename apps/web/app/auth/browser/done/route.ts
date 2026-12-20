import { NextResponse } from "next/server";
import { safeNextPath } from "@/lib/env";

/** The window's last stop after a browser sign-in. The desktop app watches for it to bring itself to the front. */
export function GET(request: Request) {
  const url = new URL(request.url);
  return NextResponse.redirect(new URL(safeNextPath(url.searchParams.get("next")), url.origin));
}

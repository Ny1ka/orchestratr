import { NextResponse } from "next/server";

/**
 * Lets the desktop app tell its own dashboard from an older copy's (one still shutting down after an update) before
 * reusing whatever answers on the dashboard port.
 */
export function GET() {
  return NextResponse.json({ app: "orchestratr", version: process.env.ORX_APP_VERSION ?? null }, { headers: { "Cache-Control": "no-store" } });
}

/**
 * A redirect to a path on this dashboard, sent as a relative Location. Next.js reports 127.0.0.1 as "localhost" in
 * request.url, so an absolute address built from it would send the desktop app's window (which lives at 127.0.0.1)
 * somewhere it treats as outside. The browser resolves a relative Location against the address it actually used.
 */
export function redirectToPath(path: string, status: 303 | 307 = 307): Response {
  return new Response(null, { status, headers: { Location: path, "Cache-Control": "no-store" } });
}

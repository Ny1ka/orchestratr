const LOCAL_HOSTNAMES = new Set(["127.0.0.1", "localhost", "[::1]"]);

/**
 * The address a request to the dashboard came in on, from its Host header. Next.js reports 127.0.0.1 as "localhost"
 * in request.url, but the desktop app's window lives at http://127.0.0.1:47616, so request.url can't be compared with
 * the browser's Origin header. Only this computer's own names count: the dashboard only ever listens locally, and a
 * web page that points its own domain at 127.0.0.1 (DNS rebinding) gets null.
 */
export function dashboardOrigin(requestUrl: string, hostHeader: string | null): string | null {
  if (!hostHeader) return null;
  try {
    const { protocol } = new URL(requestUrl);
    const parsed = new URL(`${protocol}//${hostHeader}`);
    if (!LOCAL_HOSTNAMES.has(parsed.hostname) || parsed.pathname !== "/" || parsed.username || parsed.password) return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

/** True when the request came from the dashboard's own pages: a local Host, and an Origin (when the browser sends one) that matches it. */
export function isOwnRequest(requestUrl: string, hostHeader: string | null, originHeader: string | null): boolean {
  const own = dashboardOrigin(requestUrl, hostHeader);
  return own !== null && (originHeader === null || originHeader === own);
}

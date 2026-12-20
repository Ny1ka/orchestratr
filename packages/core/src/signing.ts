const encoder = new TextEncoder();

async function hmacSha256(secret: string, message: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(message)));
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function toBase64Url(text: string): string {
  return btoa(String.fromCharCode(...encoder.encode(text)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function fromBase64Url(text: string): string {
  const binary = atob(text.replace(/-/g, "+").replace(/_/g, "/"));
  return new TextDecoder().decode(Uint8Array.from(binary, (char) => char.charCodeAt(0)));
}

/** Compares without leaking where the strings first differ. */
export function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let difference = 0;
  for (let index = 0; index < a.length; index += 1) difference |= a.charCodeAt(index) ^ b.charCodeAt(index);
  return difference === 0;
}

/** GitHub's `X-Hub-Signature-256` check: `sha256=` + HMAC-SHA256 of the raw body with the webhook secret. */
export async function verifyWebhookSignature(secret: string, body: string, header: string | null): Promise<boolean> {
  if (!secret || !header?.startsWith("sha256=")) return false;
  const expected = `sha256=${toHex(await hmacSha256(secret, body))}`;
  return constantTimeEqual(expected, header);
}

export async function signWebhookBody(secret: string, body: string): Promise<string> {
  return `sha256=${toHex(await hmacSha256(secret, body))}`;
}

export interface InstallState {
  projectId: string;
  userId: string;
  expiresAt: number;
  /** Known once GitHub has sent the person back from installing the App. */
  installationId?: number;
  /** Set when the person only refreshes which installations they can reach (repositories shared with them). */
  discover?: boolean;
  /** Back to the account settings page instead of New project or the project's setup page. */
  toSettings?: boolean;
}

/** The `state` carried through the GitHub App install, so the callback knows which project and person started it. */
export async function signInstallState(secret: string, state: InstallState): Promise<string> {
  const payload = toBase64Url(JSON.stringify({ p: state.projectId, u: state.userId, e: state.expiresAt, i: state.installationId, d: state.discover ? 1 : undefined, s: state.toSettings ? 1 : undefined }));
  return `${payload}.${toHex(await hmacSha256(secret, payload))}`;
}

export async function verifyInstallState(secret: string, token: string | null, now: number = Date.now()): Promise<InstallState | null> {
  if (!secret || !token) return null;
  const [payload, signature, ...rest] = token.split(".");
  if (!payload || !signature || rest.length > 0) return null;
  if (!constantTimeEqual(toHex(await hmacSha256(secret, payload)), signature)) return null;
  try {
    const value = JSON.parse(fromBase64Url(payload)) as { p?: unknown; u?: unknown; e?: unknown; i?: unknown; d?: unknown; s?: unknown };
    if (typeof value.p !== "string" || typeof value.u !== "string" || typeof value.e !== "number" || value.e < now) return null;
    if (value.i !== undefined && (typeof value.i !== "number" || !Number.isSafeInteger(value.i) || value.i <= 0)) return null;
    return {
      projectId: value.p,
      userId: value.u,
      expiresAt: value.e,
      ...(value.i !== undefined ? { installationId: value.i } : {}),
      ...(value.d === 1 ? { discover: true } : {}),
      ...(value.s === 1 ? { toSettings: true } : {}),
    };
  } catch {
    return null;
  }
}

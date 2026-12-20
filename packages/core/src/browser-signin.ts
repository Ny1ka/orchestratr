import { generateInviteToken } from "./invites";

/**
 * Sign-in from the desktop app happens in the person's own browser, where their passkeys and saved GitHub login work.
 * The app window starts it with a random handoff id; GitHub sends the browser back to the app's local dashboard with
 * that id and a one-time code; the window then claims the code and finishes sign-in with the PKCE verifier only it
 * holds. The code alone is useless to anyone else.
 */
export const BROWSER_SIGNIN_TTL_MS = 10 * 60_000;
const MAX_WAITING = 50;

export type BrowserSignInResult = { kind: "code"; code: string } | { kind: "failed" };

/** 32 random bytes, base64url: unguessable, so only the window that made it can claim what comes back. */
export function newBrowserSignInId(): string {
  return generateInviteToken();
}

export function isBrowserSignInId(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{43}$/.test(value);
}

export function isAuthCode(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9._~-]{8,256}$/.test(value);
}

/** Results waiting for their window, each kept for ten minutes and claimed once; at most 50 at a time. */
export class BrowserSignIns {
  private readonly waiting = new Map<string, { result: BrowserSignInResult; expires: number }>();

  constructor(private readonly now: () => number = Date.now) {}

  /** Records what the browser brought back. The first result for an id wins; false when refused. */
  deliver(id: string, result: BrowserSignInResult): boolean {
    if (!isBrowserSignInId(id)) return false;
    if (result.kind === "code" && !isAuthCode(result.code)) return false;
    this.prune();
    if (this.waiting.has(id)) return false;
    // A page flooding made-up ids can't lock out a real sign-in: the oldest waiting result makes room.
    if (this.waiting.size >= MAX_WAITING) this.waiting.delete(this.waiting.keys().next().value!);
    this.waiting.set(id, { result, expires: this.now() + BROWSER_SIGNIN_TTL_MS });
    return true;
  }

  /** The result for this id, once; null while nothing has arrived (or it expired). */
  claim(id: string): BrowserSignInResult | null {
    if (!isBrowserSignInId(id)) return null;
    const entry = this.waiting.get(id);
    if (!entry) return null;
    this.waiting.delete(id);
    return entry.expires > this.now() ? entry.result : null;
  }

  private prune(): void {
    const now = this.now();
    for (const [id, entry] of this.waiting) if (entry.expires <= now) this.waiting.delete(id);
  }
}

import type { MemberRole } from "./domain";

const INVITE_TOKEN_BYTES = 32;

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function generateInviteToken(): string {
  const bytes = new Uint8Array(INVITE_TOKEN_BYTES);
  crypto.getRandomValues(bytes);
  return toBase64Url(bytes);
}

/** Matches the database's encode(sha256(convert_to(token, 'UTF8')), 'hex'). */
export async function hashInviteToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return toHex(new Uint8Array(digest));
}

export function isPlausibleInviteToken(token: string): boolean {
  return /^[A-Za-z0-9_-]{43}$/.test(token);
}

export interface InviteOptions {
  role: Exclude<MemberRole, "owner">;
  expiresInDays: number;
  maxUses: number | null;
}

export const INVITE_EXPIRY_CHOICES_DAYS = [1, 7, 30] as const;

export function inviteExpiryDate(expiresInDays: number, from: Date = new Date()): Date {
  return new Date(from.getTime() + expiresInDays * 24 * 60 * 60 * 1000);
}

/**
 * How long an invite link works: a number of days, or never expiring. The link only; people who join stay members
 * until they leave or are removed. "Never" is stored as Postgres's `infinity`, which every `expires_at > now()` check
 * already treats as not expired.
 */
export const INVITE_EXPIRY_CHOICES = ["1", "7", "30", "never"] as const;
export type InviteExpiryChoice = (typeof INVITE_EXPIRY_CHOICES)[number];
export const INVITE_NEVER_EXPIRES = "infinity";

export const INVITE_EXPIRY_LABELS: Record<InviteExpiryChoice, string> = { "1": "In 1 day", "7": "In 7 days", "30": "In 30 days", never: "Never" };

/** The `expires_at` to store for a choice, or null for something that isn't one. */
export function inviteExpiresAt(choice: string, from: Date = new Date()): string | null {
  if (!(INVITE_EXPIRY_CHOICES as readonly string[]).includes(choice)) return null;
  return choice === "never" ? INVITE_NEVER_EXPIRES : inviteExpiryDate(Number(choice), from).toISOString();
}

export function inviteNeverExpires(expiresAt: string): boolean {
  return /^\+?infinity$/i.test(expiresAt.trim());
}

export function invitePath(token: string): string {
  return `/join/${token}`;
}

/** The desktop app registers this scheme, so orchestratr:// links open it. */
export const APP_SCHEME = "orchestratr";

/** An invite as a link that opens the desktop app on the join screen. */
export function inviteAppLink(token: string): string {
  return `${APP_SCHEME}://join/${token}`;
}

/** The token from whatever someone pasted: the code alone, an orchestratr:// link, or any link ending in /join/<token>. */
export function parseInviteInput(text: string): string | null {
  const trimmed = text.trim();
  if (isPlausibleInviteToken(trimmed)) return trimmed;
  const match = /\/join\/([A-Za-z0-9_-]{43})(?:[/?#]|$)/.exec(trimmed);
  return match?.[1] ?? null;
}

/** What an owner sends a friend: where to get the app, the link that opens it, and the code to paste instead. */
export function inviteMessage({ projectName, token, downloadUrl }: { projectName: string; token: string; downloadUrl: string | null }): string {
  const steps = [
    ...(downloadUrl ? [`Install Orchestratr: ${downloadUrl}`] : []),
    `Open this link to join: ${inviteAppLink(token)}`,
    `Or, in the app, choose Join a project and paste this code: ${token}`,
  ];
  return [`You're invited to ${projectName} on Orchestratr.`, "", ...steps.map((step, index) => `${index + 1}. ${step}`)].join("\n");
}

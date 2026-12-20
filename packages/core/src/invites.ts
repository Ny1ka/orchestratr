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

export function invitePath(token: string): string {
  return `/join/${token}`;
}

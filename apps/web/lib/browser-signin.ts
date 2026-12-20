import "server-only";
import { BrowserSignIns } from "@orchestratr/core";

const shared = globalThis as typeof globalThis & { __orxBrowserSignIns?: BrowserSignIns };

/** One store for the whole dashboard process: the page the browser lands on and the window's claims must share it. */
export const browserSignIns: BrowserSignIns = (shared.__orxBrowserSignIns ??= new BrowserSignIns());

/** Set by the desktop app when it starts the dashboard: sign-in then happens in the person's browser. */
export function signInInBrowser(): boolean {
  return process.env.ORX_DESKTOP === "1";
}

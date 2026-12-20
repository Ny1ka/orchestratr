"use server";

import { dashboardOrigin } from "@orchestratr/core";
import { headers } from "next/headers";
import { canSignInOrx, orxSignInUrl } from "@/lib/orx-signin";

/** Starts signing orx in on this computer; the browser opens GitHub and comes back to /auth/orx. */
export async function startOrxSignIn(): Promise<string | null> {
  if (!canSignInOrx()) return null;
  const host = (await headers()).get("host");
  const origin = dashboardOrigin("http://127.0.0.1/", host);
  return origin ? orxSignInUrl(origin) : null;
}

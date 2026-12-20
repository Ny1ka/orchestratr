"use server";

import { cookies } from "next/headers";
import { parseTheme, THEME_COOKIE } from "@/lib/theme";

const ONE_YEAR_SECONDS = 60 * 60 * 24 * 365;

export async function toggleTheme(): Promise<void> {
  const cookieStore = await cookies();
  const current = parseTheme(cookieStore.get(THEME_COOKIE)?.value);
  cookieStore.set(THEME_COOKIE, current === "dark" ? "light" : "dark", {
    path: "/",
    maxAge: ONE_YEAR_SECONDS,
    sameSite: "lax",
  });
}

export async function setTheme(theme: "dark" | "light"): Promise<void> {
  (await cookies()).set(THEME_COOKIE, theme, { path: "/", maxAge: ONE_YEAR_SECONDS, sameSite: "lax" });
}

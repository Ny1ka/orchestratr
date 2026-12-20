import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import { cookies } from "next/headers";
import { parseTheme, THEME_COOKIE } from "@/lib/theme";
import "./globals.css";

// Geist Mono is the one typeface (the design system's files, bundled so builds never fetch fonts).
const geistMono = localFont({
  src: [
    { path: "./fonts/GeistMono-400.woff2", weight: "400", style: "normal" },
    { path: "./fonts/GeistMono-500.woff2", weight: "500", style: "normal" },
  ],
  variable: "--font-geist-mono",
  display: "swap",
});

export const metadata: Metadata = {
  title: { default: "Orchestratr", template: "%s · Orchestratr" },
  description: "See the whole project and keep parallel coding agents from colliding.",
  applicationName: "Orchestratr",
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: dark)", color: "#0b0b0d" },
    { media: "(prefers-color-scheme: light)", color: "#f7f7f4" },
  ],
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const theme = parseTheme((await cookies()).get(THEME_COOKIE)?.value);
  return (
    <html lang="en" data-theme={theme} className={geistMono.variable}>
      <body>{children}</body>
    </html>
  );
}

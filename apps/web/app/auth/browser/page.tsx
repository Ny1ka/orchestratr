import type { Metadata } from "next";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { dashboardOrigin, isAuthCode, isBrowserSignInId } from "@orchestratr/core";
import { Logo } from "@/components/Logo";
import { browserSignIns } from "@/lib/browser-signin";
import { canSignInOrx, orxSignedInAs, orxSignInUrl } from "@/lib/orx-signin";

// The address holds a one-time sign-in code: never send it on as a referrer.
export const metadata: Metadata = { title: "Signed in", referrer: "no-referrer" };
export const dynamic = "force-dynamic";

type Outcome = "signed-in" | "failed" | "stale";

/**
 * Where GitHub sends the person's browser after they sign in from the desktop app. It passes the one-time code to the
 * app window waiting for it (by the handoff id the window chose) and tells them to go back to the app.
 */
export default async function BrowserSignInPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const handoff = typeof params.handoff === "string" ? params.handoff : null;
  const code = typeof params.code === "string" ? params.code : null;

  let outcome: Outcome = "stale";
  if (isBrowserSignInId(handoff)) {
    const delivered = isAuthCode(code)
      ? browserSignIns.deliver(handoff, { kind: "code", code })
      : browserSignIns.deliver(handoff, { kind: "failed" });
    if (delivered) outcome = isAuthCode(code) ? "signed-in" : "failed";
  }

  // Sign the orx command in on the same trip, so coding agents work without a terminal. GitHub approves it at once,
  // having just signed the person in; the tab ends on /auth/orx.
  if (outcome === "signed-in" && canSignInOrx() && !orxSignedInAs()) {
    const origin = dashboardOrigin("http://127.0.0.1/", (await headers()).get("host"));
    const next = origin ? await orxSignInUrl(origin) : null;
    if (next) redirect(next);
  }

  const text: Record<Outcome, { heading: string; body: string }> = {
    "signed-in": { heading: "You're signed in", body: "Go back to Orchestratr; it's finishing up. You can close this tab." },
    failed: { heading: "Sign-in didn't finish", body: "GitHub didn't confirm it. Go back to Orchestratr and try again." },
    stale: { heading: "This sign-in link has already been used", body: "Go back to Orchestratr. If it isn't signed in, start again from there." },
  };

  return (
    <main className="grid min-h-dvh place-items-center p-6">
      <div className="flex w-full max-w-form flex-col gap-6">
        <Logo />
        <div className="flex flex-col gap-2" role="status">
          <h1 className="heading m-0">{text[outcome].heading}</h1>
          <p className="body m-0 text-muted">{text[outcome].body}</p>
        </div>
      </div>
    </main>
  );
}

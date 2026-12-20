"use client";

import { useEffect, useRef, useState } from "react";
import { BROWSER_SIGNIN_TTL_MS, newBrowserSignInId } from "@orchestratr/core";
import { Button } from "@orchestratr/ui";
import { createClient } from "@/lib/supabase/client";

const POLL_MS = 1500;

type Phase = { kind: "idle" } | { kind: "starting" } | { kind: "waiting"; url: string; handoff: string; startedAt: number };

/**
 * GitHub sign-in. In the desktop app (`inBrowser`) GitHub opens in the person's own browser, where their passkey and
 * saved GitHub login work, and this window waits for it to come back. Elsewhere (local development) it signs in here.
 */
export function SignInButton({ next = "/", inBrowser = false }: { next?: string; inBrowser?: boolean }) {
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const [error, setError] = useState<string | null>(null);
  const polling = useRef(false);

  async function signInHere() {
    const callback = new URL("/auth/callback", window.location.origin);
    callback.searchParams.set("next", next);
    const { error: signInError } = await createClient().auth.signInWithOAuth({ provider: "github", options: { redirectTo: callback.toString() } });
    if (signInError) {
      setError("GitHub sign-in did not start. Try again.");
      setPhase({ kind: "idle" });
    }
  }

  async function signInInBrowser() {
    const handoff = newBrowserSignInId();
    const landing = new URL("/auth/browser", window.location.origin);
    landing.searchParams.set("handoff", handoff);
    // Saves the PKCE verifier in this window's cookies and returns GitHub's address instead of going there.
    const { data, error: signInError } = await createClient().auth.signInWithOAuth({
      provider: "github",
      options: { redirectTo: landing.toString(), skipBrowserRedirect: true },
    });
    if (signInError || !data.url) {
      setError("GitHub sign-in did not start. Try again.");
      setPhase({ kind: "idle" });
      return;
    }
    // The desktop app opens new windows in the person's default browser.
    window.open(data.url, "_blank", "noopener");
    setPhase({ kind: "waiting", url: data.url, handoff, startedAt: Date.now() });
  }

  function start() {
    setError(null);
    setPhase({ kind: "starting" });
    void (inBrowser ? signInInBrowser() : signInHere());
  }

  const waitingFor = phase.kind === "waiting" ? phase : null;
  useEffect(() => {
    if (!waitingFor) return;
    let stopped = false;
    const tick = async () => {
      if (stopped || polling.current) return;
      if (Date.now() - waitingFor.startedAt > BROWSER_SIGNIN_TTL_MS) {
        setError("Sign-in timed out. Try again.");
        setPhase({ kind: "idle" });
        return;
      }
      polling.current = true;
      try {
        const response = await fetch("/auth/browser/claim", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ handoff: waitingFor.handoff }),
          cache: "no-store",
        });
        const { status } = (await response.json()) as { status?: string };
        if (stopped) return;
        if (status === "signed-in") {
          stopped = true;
          window.location.assign(`/auth/browser/done?next=${encodeURIComponent(next)}`);
        } else if (status === "failed") {
          setError("GitHub sign-in didn't finish. Try again.");
          setPhase({ kind: "idle" });
        }
      } catch {
        // The dashboard is on this computer; a missed poll just waits for the next one.
      } finally {
        polling.current = false;
      }
    };
    const timer = window.setInterval(() => void tick(), POLL_MS);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [waitingFor, next]);

  if (waitingFor) {
    return (
      <div className="flex flex-col gap-3" role="status">
        <p className="body m-0">Finish signing in to GitHub in your browser. This window carries on by itself once you&rsquo;re done.</p>
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => window.open(waitingFor.url, "_blank", "noopener")}>Open the browser again</Button>
          <Button variant="ghost" onClick={() => setPhase({ kind: "idle" })}>
            Cancel
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      <Button variant="primary" onClick={start} disabled={phase.kind === "starting"} className="justify-center">
        {phase.kind === "starting" ? "Opening GitHub" : inBrowser ? "Continue with GitHub in your browser" : "Continue with GitHub"}
      </Button>
      {inBrowser ? <p className="caption m-0 text-muted">Opens your browser, so your passkey and saved GitHub login work.</p> : null}
      {error ? (
        <p className="field-error" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

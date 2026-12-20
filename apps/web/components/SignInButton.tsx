"use client";

import { useState } from "react";
import { Button } from "@orchestratr/ui";
import { createClient } from "@/lib/supabase/client";

export function SignInButton({ next = "/" }: { next?: string }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function signIn() {
    setPending(true);
    setError(null);
    const callback = new URL("/auth/callback", window.location.origin);
    callback.searchParams.set("next", next);
    const { error: signInError } = await createClient().auth.signInWithOAuth({
      provider: "github",
      options: { redirectTo: callback.toString() },
    });
    if (signInError) {
      setError("GitHub sign-in did not start. Try again.");
      setPending(false);
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <Button variant="primary" onClick={signIn} disabled={pending} className="justify-center">
        {pending ? "Opening GitHub" : "Continue with GitHub"}
      </Button>
      {error ? <p className="field-error" role="alert">{error}</p> : null}
    </div>
  );
}

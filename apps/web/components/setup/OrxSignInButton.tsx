"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { startOrxSignIn } from "@/lib/orx-actions";

/** Signs this computer's coding agents in, through the browser like the app's own sign-in. */
export function OrxSignInButton() {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [opened, setOpened] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!opened) return;
    const refresh = () => router.refresh();
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [opened, router]);

  const onClick = () =>
    startTransition(async () => {
      setFailed(false);
      const url = await startOrxSignIn();
      if (url) {
        window.open(url, "_blank", "noopener,noreferrer");
        setOpened(true);
      } else setFailed(true);
    });

  return (
    <span className="flex flex-col items-start gap-1">
      <button type="button" className="orx-btn orx-btn--primary" onClick={onClick} disabled={pending}>
        {pending ? "Opening your browser" : "Sign in your coding agents"}
      </button>
      {failed ? <span className="caption text-danger">That didn&rsquo;t start. Check your connection and try again.</span> : null}
    </span>
  );
}

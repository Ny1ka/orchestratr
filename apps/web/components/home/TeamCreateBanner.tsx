"use client";

import { useEffect, useState } from "react";

/** One-time notice for Roblox projects: Team Create edits to scripts skip git. Dismissed per project, per browser. */
export function TeamCreateBanner({ projectId }: { projectId: string }) {
  const storageKey = `orx-team-create-notice:${projectId}`;
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    try {
      setVisible(window.localStorage.getItem(storageKey) === null);
    } catch {
      setVisible(true);
    }
  }, [storageKey]);

  if (!visible) return null;
  const dismiss = () => {
    try {
      window.localStorage.setItem(storageKey, new Date().toISOString());
    } catch {
      // Private mode: the notice simply comes back next time.
    }
    setVisible(false);
  };

  return (
    <aside className="orx-card team-create-notice" aria-label="Team Create">
      <div className="flex flex-col gap-1">
        <span className="title">Using Team Create?</span>
        <p className="body m-0 text-muted">
          Script edits made in Team Create skip git, and the next Rojo sync overwrites them. Keep scripts in the synced <code className="code text-text">src/</code>{" "}
          files, and use Team Create only for building. Studio-made models go in <code className="code text-text">assets/</code> as an asset claim.
        </p>
      </div>
      <button type="button" className="orx-btn" onClick={dismiss}>
        Got it
      </button>
    </aside>
  );
}

"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";

const WATCHED_TABLES = [
  "tasks",
  "claims",
  "phases",
  "areas",
  "sync_reports",
  "merge_queue",
  "events",
  "memberships",
  "projects",
  "releases",
  "github_issues",
  "github_pulls",
  "github_milestones",
] as const;
/** A burst of changes (an import, an agent saving files) becomes one redraw at the end of it. */
const REFRESH_DEBOUNCE_MS = 300;
/** And redraws come at most this often, however busy the project is. */
const MIN_REFRESH_GAP_MS = 1500;

interface Change {
  table: string;
  eventType: "INSERT" | "UPDATE" | "DELETE";
  new: Record<string, unknown>;
}

/** An agent's heartbeat updates its claim every minute and changes nothing anyone sees, so it doesn't redraw. */
export function changesWhatsShown(change: Change): boolean {
  return !(change.table === "claims" && change.eventType === "UPDATE" && change.new.state === "active");
}

/**
 * Re-renders the current view when something in this project changes, so every screen stays live: after a short
 * quiet spell, at most every 1.5 s, and only while the window is visible (it catches up when it's shown again).
 */
export function RealtimeRefresh({ projectId }: { projectId: string }) {
  const router = useRouter();

  useEffect(() => {
    const supabase = createClient();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let lastRefresh = 0;
    let missed = false;

    const refresh = () => {
      timer = undefined;
      if (document.hidden) {
        missed = true;
        return;
      }
      lastRefresh = Date.now();
      router.refresh();
    };
    const scheduleRefresh = () => {
      clearTimeout(timer);
      const wait = Math.max(REFRESH_DEBOUNCE_MS, lastRefresh + MIN_REFRESH_GAP_MS - Date.now());
      timer = setTimeout(refresh, wait);
    };
    const onVisible = () => {
      if (!document.hidden && missed) {
        missed = false;
        scheduleRefresh();
      }
    };

    const channel = supabase.channel(`project:${projectId}`);
    for (const table of WATCHED_TABLES) {
      const filter = table === "projects" ? `id=eq.${projectId}` : `project_id=eq.${projectId}`;
      channel.on("postgres_changes", { event: "*", schema: "public", table, filter }, (payload) => {
        if (changesWhatsShown({ table, eventType: payload.eventType, new: (payload.new ?? {}) as Record<string, unknown> })) scheduleRefresh();
      });
    }
    channel.subscribe();
    document.addEventListener("visibilitychange", onVisible);

    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
      void supabase.removeChannel(channel);
    };
  }, [projectId, router]);

  return null;
}

"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";

const WATCHED_TABLES = ["tasks", "claims", "phases", "areas", "sync_reports", "merge_queue", "events", "memberships", "projects", "releases"] as const;
const REFRESH_DEBOUNCE_MS = 250;

/** Re-renders the current view when anything in this project changes, so every screen stays live. */
export function RealtimeRefresh({ projectId }: { projectId: string }) {
  const router = useRouter();

  useEffect(() => {
    const supabase = createClient();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const scheduleRefresh = () => {
      clearTimeout(timer);
      timer = setTimeout(() => router.refresh(), REFRESH_DEBOUNCE_MS);
    };

    const channel = supabase.channel(`project:${projectId}`);
    for (const table of WATCHED_TABLES) {
      const filter = table === "projects" ? `id=eq.${projectId}` : `project_id=eq.${projectId}`;
      channel.on("postgres_changes", { event: "*", schema: "public", table, filter }, scheduleRefresh);
    }
    channel.subscribe();

    return () => {
      clearTimeout(timer);
      void supabase.removeChannel(channel);
    };
  }, [projectId, router]);

  return null;
}

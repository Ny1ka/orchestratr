"use client";

import { useEffect, useRef } from "react";
import { markSetupSeen } from "@/lib/spec-actions";

/**
 * Ticks a setup-guide step off once the person has actually looked: on mount for a page, or (with `whenVisible`)
 * once the element is on screen, for a section further down a page. Does nothing when it's already ticked.
 */
export function SeenMarker({ projectId, slug, which, already, whenVisible = false }: { projectId: string; slug: string; which: "board" | "invites"; already: boolean; whenVisible?: boolean }) {
  const ref = useRef<HTMLSpanElement>(null);
  const sent = useRef(false);
  useEffect(() => {
    if (already || sent.current) return;
    const send = () => {
      if (sent.current) return;
      sent.current = true;
      void markSetupSeen(projectId, slug, which);
    };
    const section = ref.current?.parentElement;
    if (!whenVisible || !section || typeof IntersectionObserver === "undefined") {
      send();
      return;
    }
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        observer.disconnect();
        send();
      }
    }, { threshold: 0.4 });
    observer.observe(section);
    return () => observer.disconnect();
  }, [already, projectId, slug, which, whenVisible]);
  return <span ref={ref} hidden />;
}

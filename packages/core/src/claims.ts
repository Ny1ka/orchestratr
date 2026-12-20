import type { SyncResult } from "./domain";

export const STALE_AFTER_MS = 24 * 60 * 60 * 1000;
export const REQUESTABLE_AFTER_MS = 48 * 60 * 60 * 1000;
export const PRESENCE_WINDOW_MS = 5 * 60 * 1000;

/** What a claim shows in its pill: its latest sync result, or stale when its heartbeat has gone quiet. */
export type ClaimHealth = SyncResult | "stale" | "unknown";

const HEALTH_SEVERITY: Record<ClaimHealth, number> = {
  conflict: 4,
  overlap: 3,
  stale: 2,
  unknown: 1,
  clean: 0,
};

export function isStale(lastHeartbeat: Date, now: Date = new Date()): boolean {
  return now.getTime() - lastHeartbeat.getTime() >= STALE_AFTER_MS;
}

export function isLive(lastHeartbeat: Date, now: Date = new Date()): boolean {
  return now.getTime() - lastHeartbeat.getTime() < PRESENCE_WINDOW_MS;
}

export function claimHealth(latestSync: SyncResult | null, lastHeartbeat: Date, now: Date = new Date()): ClaimHealth {
  if (latestSync === "conflict" || latestSync === "overlap") return latestSync;
  if (isStale(lastHeartbeat, now)) return "stale";
  return latestSync ?? "unknown";
}

/** The project's header pill: the worst state across every active claim wins. */
export function worstHealth(healths: readonly ClaimHealth[]): ClaimHealth {
  return healths.reduce<ClaimHealth>((worst, health) => (HEALTH_SEVERITY[health] > HEALTH_SEVERITY[worst] ? health : worst), "clean");
}

export interface SortableClaim {
  health: ClaimHealth;
  startedAt: Date;
}

/** Worst state first (Conflict, Overlap, Stale, then the rest), then longest running. */
export function sortClaims<T extends SortableClaim>(claims: readonly T[]): T[] {
  return [...claims].sort(
    (a, b) => HEALTH_SEVERITY[b.health] - HEALTH_SEVERITY[a.health] || a.startedAt.getTime() - b.startedAt.getTime(),
  );
}

export function healthLabel(health: ClaimHealth): string {
  switch (health) {
    case "conflict":
      return "Conflict";
    case "overlap":
      return "Overlap";
    case "stale":
      return "Stale";
    case "clean":
    case "unknown":
      return "In sync";
  }
}

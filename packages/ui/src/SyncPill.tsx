import { healthLabel, type ClaimHealth } from "@orchestratr/core";
import { Pill, type PillTone } from "./Pill";

const HEALTH_TONES: Record<ClaimHealth, PillTone> = {
  conflict: "conflict",
  overlap: "overlap",
  stale: "neutral",
  clean: "sync",
  unknown: "sync",
};

export interface SyncPillProps {
  health: ClaimHealth;
  detail?: string;
  live?: boolean;
}

export function SyncPill({ health, detail, live = false }: SyncPillProps) {
  const label = healthLabel(health);
  return (
    <Pill tone={HEALTH_TONES[health]} live={live}>
      {detail ? `${label} · ${detail}` : label}
    </Pill>
  );
}

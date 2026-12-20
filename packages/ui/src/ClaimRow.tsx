import type { AgentKind, ClaimHealth } from "@orchestratr/core";
import { AgentChip } from "./AgentChip";
import { Avatar, type AvatarPerson } from "./AvatarStack";
import { SyncPill } from "./SyncPill";

export interface ClaimRowProps {
  person: AvatarPerson;
  taskTitle: string;
  agent: AgentKind;
  branch: string;
  durationLabel: string;
  health: ClaimHealth;
  queueLabel?: string | null;
  /** A bounced merge reads as a conflict; a queued or checking one as review. */
  queueTone?: "review" | "conflict";
}

export function ClaimRow({ person, taskTitle, agent, branch, durationLabel, health, queueLabel, queueTone = "review" }: ClaimRowProps) {
  return (
    <div className="orx-claim">
      <Avatar person={person} />
      <div className="min-w-0">
        <div className="orx-claim__title truncate">{taskTitle}</div>
        <div className="orx-claim__sub">
          <AgentChip agent={agent} compact />
          <span className="truncate">
            {branch} · {durationLabel}
          </span>
        </div>
      </div>
      {queueLabel && (queueTone === "conflict" || health === "clean" || health === "unknown") ? (
        <span className={queueTone === "conflict" ? "orx-pill orx-pill--conflict" : "orx-pill orx-pill--review"}>{queueLabel}</span>
      ) : (
        <SyncPill health={health} />
      )}
    </div>
  );
}

import type { AgentKind, ClaimHealth } from "@orchestratr/core";
import { AgentChip } from "./AgentChip";
import { initials } from "./AvatarStack";
import { cx } from "./cx";
import { SyncPill } from "./SyncPill";
import { VersionTag } from "./VersionTag";

export interface TaskCardClaim {
  branch: string;
  agent: AgentKind;
  ownerName: string;
  durationLabel: string;
  health: ClaimHealth;
}

export interface TaskCardProps {
  number: number;
  title: string;
  areaNames: readonly string[];
  phaseName: string | null;
  assigneeName: string | null;
  claim: TaskCardClaim | null;
  selected?: boolean;
  moving?: boolean;
}

/** Three lines at most: title, status line, meta line. Interaction is the caller's job. */
export function TaskCard({ number, title, areaNames, phaseName, assigneeName, claim, selected = false, moving = false }: TaskCardProps) {
  const showStatusLine = claim !== null || areaNames.length > 0;
  return (
    <div className={cx("orx-card orx-task", selected && "orx-task--selected", moving && "orx-task--moving")}>
      <div className="orx-task__title orx-task__title--clamp">{title}</div>
      {showStatusLine ? (
        <div className="orx-task__status">
          {claim ? <SyncPill health={claim.health} /> : null}
          {areaNames.map((area) => (
            <VersionTag key={area} variant="area">
              {area}
            </VersionTag>
          ))}
        </div>
      ) : null}
      <div className="orx-task__meta">
        {claim ? (
          <>
            <span className="orx-task__branch">{claim.branch}</span>
            <span className="flex shrink-0 items-center gap-2">
              <AgentChip agent={claim.agent} compact />
              <span className="mono-meta" title={claim.ownerName}>
                {initials(claim.ownerName)}
              </span>
              <span className="mono-meta">{claim.durationLabel}</span>
            </span>
          </>
        ) : (
          <>
            <span className="truncate">
              <span className="mono-meta">#{number}</span>
              {phaseName ? ` · ${phaseName}` : ""}
            </span>
            <span className="shrink-0">{assigneeName ?? "Unassigned"}</span>
          </>
        )}
      </div>
    </div>
  );
}

import type { AgentKind } from "@orchestratr/core";
import { cx } from "./cx";

const AGENT_DISPLAY: Record<AgentKind, { monogram: string; name: string; colorClass: string }> = {
  "claude-code": { monogram: "CC", name: "Claude Code", colorClass: "orx-agent--claude" },
  codex: { monogram: "CX", name: "Codex", colorClass: "orx-agent--codex" },
  cursor: { monogram: "CR", name: "Cursor", colorClass: "orx-agent--cursor" },
  human: { monogram: "H", name: "By hand", colorClass: "orx-agent--human" },
  other: { monogram: "OT", name: "Other agent", colorClass: "orx-agent--cursor" },
};

export interface AgentChipProps {
  agent: AgentKind;
  compact?: boolean;
}

export function AgentChip({ agent, compact = false }: AgentChipProps) {
  const display = AGENT_DISPLAY[agent];
  return (
    <span className={cx("orx-agent", display.colorClass)} title={compact ? display.name : undefined}>
      <i aria-hidden={compact ? undefined : true}>{display.monogram}</i>
      {compact ? <span className="sr-only">{display.name}</span> : display.name}
    </span>
  );
}

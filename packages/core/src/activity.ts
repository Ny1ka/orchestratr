/** One activity line as plain text and mono fragments, so any client can render it without parsing. */
export type ActivitySegment = { text: string } | { code: string };

export type ActivityTone = "merge" | "claim" | "warn" | "danger" | "release" | "neutral";

export interface ActivityLine {
  tone: ActivityTone;
  segments: ActivitySegment[];
}

export interface ActivityEventInput {
  type: string;
  actorName: string | null;
  payload: Record<string, unknown>;
}

function str(payload: Record<string, unknown>, key: string): string | null {
  const value = payload[key];
  if (typeof value === "string" && value) return value;
  if (typeof value === "number") return String(value);
  return null;
}

const STATUS_WORDS: Record<string, string> = {
  backlog: "Backlog",
  ready: "Ready",
  in_progress: "In progress",
  in_review: "In review",
  done: "Done",
};

export function describeEvent({ type, actorName, payload }: ActivityEventInput): ActivityLine {
  const who = actorName ?? "Someone";
  const title = str(payload, "title");
  const branch = str(payload, "branch");
  const taskRef = title ?? (str(payload, "task_number") ? `task ${str(payload, "task_number")}` : "a task");

  switch (type) {
    case "project_created":
      return { tone: "neutral", segments: [{ text: `${who} created the project` }] };
    case "member_joined":
      return { tone: "neutral", segments: [{ text: `${who} joined as ${str(payload, "role") ?? "a member"}` }] };
    case "invite_created":
      return { tone: "neutral", segments: [{ text: `${who} created an invite link` }] };
    case "task_created":
      return { tone: "neutral", segments: [{ text: `${who} added ${taskRef}` }] };
    case "task_moved": {
      const to = STATUS_WORDS[str(payload, "to") ?? ""] ?? "a new column";
      return { tone: "neutral", segments: [{ text: `${who} moved ${taskRef} to ${to}` }] };
    }
    case "claim_started":
      return { tone: "claim", segments: [{ text: `${who} claimed ${taskRef}` }] };
    case "claim_released":
      return { tone: "neutral", segments: [{ text: `${who} released ${taskRef}` }] };
    case "claim_stale":
      return { tone: "warn", segments: [{ text: `${taskRef} went stale` }] };
    case "sync_overlap": {
      const area = str(payload, "area");
      return { tone: "warn", segments: area ? [{ text: "Overlap in " }, { code: area }] : [{ text: `Overlap on ${taskRef}` }] };
    }
    case "sync_conflict": {
      const files = str(payload, "files");
      return { tone: "danger", segments: [{ text: `Conflict on ${taskRef}${files ? ` in ${files} files` : ""}` }] };
    }
    case "contract_changed": {
      const name = str(payload, "name");
      return { tone: "warn", segments: name ? [{ text: `${who} changed ` }, { code: name }] : [{ text: `${who} changed a shared interface` }] };
    }
    case "merge_queued":
      return { tone: "neutral", segments: [{ text: `${who} queued ${taskRef} to merge` }] };
    case "merged":
      return { tone: "merge", segments: branch ? [{ text: `${who} merged ` }, { code: branch }] : [{ text: `${who} merged ${taskRef}` }] };
    case "merge_bounced":
      return { tone: "danger", segments: [{ text: `Merge of ${taskRef} bounced back to ${who}` }] };
    case "release_created": {
      const tag = str(payload, "tag");
      return { tone: "release", segments: tag ? [{ text: "Released " }, { code: tag }] : [{ text: "New release" }] };
    }
    case "phase_completed":
      return { tone: "merge", segments: [{ text: `Finished ${str(payload, "name") ?? "a phase"}` }] };
    case "member_left":
      return { tone: "neutral", segments: [{ text: `${who} left the project` }] };
    case "deletion_requested":
      return { tone: "danger", segments: [{ text: `${who} asked to delete the project` }] };
    case "deletion_approved":
      return { tone: "warn", segments: [{ text: `${who} agreed to delete the project` }] };
    case "deletion_objected":
      return { tone: "neutral", segments: [{ text: `${who} chose to keep the project, so it won't be deleted` }] };
    case "deletion_cancelled":
      return { tone: "neutral", segments: [{ text: `${who} called off deleting the project` }] };
    case "project_deleted":
      return { tone: "danger", segments: [{ text: "The project moved to the trash" }] };
    case "spec_imported": {
      const added = typeof payload.tasks_added === "number" ? payload.tasks_added : 0;
      const advanced = typeof payload.tasks_advanced === "number" ? payload.tasks_advanced : 0;
      const from = str(payload, "path");
      const counts = [`${added} new task${added === 1 ? "" : "s"}`, advanced > 0 ? `${advanced} moved forward` : null].filter(Boolean).join(", ");
      return { tone: "neutral", segments: [{ text: `${who} updated the board from ${from ?? "the spec"}: ${counts}` }] };
    }
    case "project_restored":
      return { tone: "neutral", segments: [{ text: `${who} restored the project from the trash` }] };
    default:
      return { tone: "neutral", segments: [{ text: `${who}: ${type.replace(/_/g, " ")}` }] };
  }
}

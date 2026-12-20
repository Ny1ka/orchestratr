"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { X } from "lucide-react";
import { TASK_STATUS_LABELS, TASK_STATUSES, type TaskStatus } from "@orchestratr/core";
import { AgentChip, Button, cx, SyncPill } from "@orchestratr/ui";
import type { SaveTaskAction, TaskFields } from "@/lib/board-actions";
import type { BoardTaskView, BoardView } from "@/lib/views";

export type DrawerTarget = { kind: "edit"; task: BoardTaskView } | { kind: "new"; status: TaskStatus; phaseId: string | null };

const TITLE_MAX = 200;

export interface TaskDrawerProps {
  target: DrawerTarget;
  canEdit: boolean;
  phases: BoardView["phases"];
  areas: BoardView["areas"];
  members: BoardView["members"];
  orderForNew: (status: TaskStatus) => number;
  saveTask: SaveTaskAction;
  onClose: () => void;
}

function initialFields(target: DrawerTarget): TaskFields {
  if (target.kind === "new") {
    return { title: "", description: "", status: target.status, phaseId: target.phaseId, areaIds: [], assigneeId: null };
  }
  const { task } = target;
  return {
    title: task.title,
    description: task.description,
    status: task.status,
    phaseId: task.phaseId,
    areaIds: task.areaIds,
    assigneeId: task.assigneeId,
  };
}

export function TaskDrawer({ target, canEdit, phases, areas, members, orderForNew, saveTask, onClose }: TaskDrawerProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [fields, setFields] = useState<TaskFields>(() => initialFields(target));
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const isNew = target.kind === "new";
  const task = target.kind === "edit" ? target.task : null;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  function update<K extends keyof TaskFields>(key: K, value: TaskFields[K]) {
    setFields((current) => ({ ...current, [key]: value }));
  }

  function toggleArea(areaId: string) {
    setFields((current) => ({
      ...current,
      areaIds: current.areaIds.includes(areaId) ? current.areaIds.filter((id) => id !== areaId) : [...current.areaIds, areaId],
    }));
  }

  function submit(event: React.FormEvent) {
    event.preventDefault();
    const title = fields.title.trim();
    if (!title) {
      setError("Give the task a title.");
      return;
    }
    setError(null);
    startTransition(async () => {
      const order = isNew || fields.status !== task?.status ? orderForNew(fields.status) : task.order;
      const result = await saveTask(task?.id ?? null, { ...fields, title }, order);
      if (result.error) setError(result.error);
      else onClose();
    });
  }

  const disabled = !canEdit || pending;

  return (
    <dialog ref={dialogRef} className="task-drawer" aria-labelledby="task-drawer-title" onClose={onClose}>
      <form onSubmit={submit} className="flex h-full flex-col">
        <div className="flex items-start gap-3 border-b border-border px-5 py-4">
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <span className="mono-meta text-muted">{task ? `#${task.number}` : "New task"}</span>
            <h2 id="task-drawer-title" className="title m-0 truncate">
              {task ? task.title : "Add a task"}
            </h2>
          </div>
          <button type="button" className="orx-btn orx-btn--ghost px-2" aria-label="Close" onClick={onClose}>
            <X size={16} strokeWidth={1.75} aria-hidden />
          </button>
        </div>

        <div className="flex flex-1 flex-col gap-5 overflow-y-auto px-5 py-5">
          {task?.claim ? (
            <section className="orx-card flex flex-col gap-2 p-3" aria-label="Claim">
              <div className="flex items-center gap-2">
                <AgentChip agent={task.claim.agent} />
                <span className="caption text-muted">
                  {task.claim.ownerName} · {task.claim.durationLabel}
                </span>
                <span className="flex-1" />
                <SyncPill health={task.claim.health} />
              </div>
              <code className="code truncate">{task.claim.branch}</code>
              {task.claim.files.length > 0 ? (
                <ul className="m-0 flex list-none flex-col gap-1 p-0">
                  {task.claim.files.map((file) => (
                    <li key={file} className="mono-meta truncate text-muted">
                      {file}
                    </li>
                  ))}
                </ul>
              ) : null}
            </section>
          ) : null}

          <label className="flex flex-col gap-2">
            <span className="label">Title</span>
            <input className="input" value={fields.title} maxLength={TITLE_MAX} disabled={disabled} autoFocus={isNew} onChange={(event) => update("title", event.target.value)} />
          </label>

          <div className="grid grid-cols-2 gap-4">
            <label className="flex flex-col gap-2">
              <span className="label">Status</span>
              <select className="input" value={fields.status} disabled={disabled} onChange={(event) => update("status", event.target.value as TaskStatus)}>
                {TASK_STATUSES.map((status) => (
                  <option key={status} value={status}>
                    {TASK_STATUS_LABELS[status]}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-2">
              <span className="label">Phase</span>
              <select className="input" value={fields.phaseId ?? ""} disabled={disabled} onChange={(event) => update("phaseId", event.target.value || null)}>
                <option value="">No phase</option>
                {phases.map((phase) => (
                  <option key={phase.id} value={phase.id}>
                    {phase.name}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <label className="flex flex-col gap-2">
            <span className="label">Assignee</span>
            <select className="input" value={fields.assigneeId ?? ""} disabled={disabled} onChange={(event) => update("assigneeId", event.target.value || null)}>
              <option value="">Unassigned</option>
              {members.map((member) => (
                <option key={member.id} value={member.id}>
                  {member.displayName}
                </option>
              ))}
            </select>
          </label>

          {areas.length > 0 ? (
            <fieldset className="m-0 flex flex-col gap-2 border-0 p-0">
              <legend className="label mb-2">File areas</legend>
              <div className="flex flex-wrap gap-2">
                {areas.map((area) => {
                  const selected = fields.areaIds.includes(area.id);
                  return (
                    <button
                      key={area.id}
                      type="button"
                      aria-pressed={selected}
                      disabled={disabled}
                      className={cx("orx-tag orx-tag--area area-toggle", selected && "area-toggle--on")}
                      onClick={() => toggleArea(area.id)}
                    >
                      {area.name}
                    </button>
                  );
                })}
              </div>
            </fieldset>
          ) : null}

          <label className="flex flex-col gap-2">
            <span className="label">Description</span>
            <textarea
              className="input task-drawer__description"
              value={fields.description}
              disabled={disabled}
              rows={6}
              onChange={(event) => update("description", event.target.value)}
            />
          </label>

          {error ? (
            <p className="field-error m-0" role="alert">
              {error}
            </p>
          ) : null}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-border px-5 py-4">
          {canEdit ? (
            <>
              <Button variant="ghost" onClick={onClose}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" disabled={pending}>
                {pending ? "Saving" : isNew ? "Add task" : "Save task"}
              </Button>
            </>
          ) : (
            <span className="caption text-muted">Viewers can read tasks but not change them.</span>
          )}
        </div>
      </form>
    </dialog>
  );
}

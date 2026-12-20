"use client";

import { useEffect, useState, useTransition } from "react";
import { ArrowDown, ArrowUp, Trash2 } from "lucide-react";
import type { PhaseStatus } from "@orchestratr/core";
import { Button } from "@orchestratr/ui";
import type { PhaseActions, PhaseFields } from "@/lib/phase-actions";
import type { PhaseRow } from "@/lib/types";

const STATUS_LABELS: Record<PhaseStatus, string> = { upcoming: "Upcoming", current: "Current", done: "Done" };

export interface PhaseEditorProps {
  phases: PhaseRow[];
  taskCounts: Record<string, number>;
  canEdit: boolean;
  actions: PhaseActions;
}

export function PhaseEditor({ phases, taskCounts, canEdit, actions }: PhaseEditorProps) {
  const [order, setOrder] = useState(phases.map((phase) => phase.id));
  const [error, setError] = useState<string | null>(null);
  const [newName, setNewName] = useState("");
  const [pending, startTransition] = useTransition();

  useEffect(() => setOrder(phases.map((phase) => phase.id)), [phases]);

  const byId = new Map(phases.map((phase) => [phase.id, phase]));
  const ordered = order.map((id) => byId.get(id)).filter((phase): phase is PhaseRow => Boolean(phase));
  const totalWeight = ordered.reduce((sum, phase) => sum + Number(phase.weight), 0);

  function run(action: () => Promise<{ error: string | null }>) {
    setError(null);
    startTransition(async () => {
      const result = await action();
      if (result.error) setError(result.error);
    });
  }

  function move(index: number, step: -1 | 1) {
    const next = [...order];
    const target = index + step;
    if (target < 0 || target >= next.length) return;
    [next[index], next[target]] = [next[target]!, next[index]!];
    setOrder(next);
    run(() => actions.reorderPhases(next));
  }

  return (
    <div className="flex flex-col gap-3">
      <ul className="orx-card m-0 list-none px-4 py-0">
        {ordered.map((phase, index) => (
          <PhaseRowEditor
            key={`${phase.id}:${phase.name}:${phase.weight}:${phase.target_date}:${phase.status}`}
            phase={phase}
            share={totalWeight > 0 ? Number(phase.weight) / totalWeight : 0}
            taskCount={taskCounts[phase.id] ?? 0}
            canEdit={canEdit}
            disabled={pending}
            isFirst={index === 0}
            showLabels={index === 0}
            isLast={index === ordered.length - 1}
            onMove={(step) => move(index, step)}
            onSave={(fields) => run(() => actions.updatePhase(phase.id, fields))}
            onDelete={() => {
              const count = taskCounts[phase.id] ?? 0;
              const message = count > 0 ? `Delete ${phase.name}? Its ${count} tasks stay on the board without a phase.` : `Delete ${phase.name}?`;
              if (window.confirm(message)) run(() => actions.deletePhase(phase.id));
            }}
          />
        ))}
        {ordered.length === 0 ? <li className="caption py-3 text-muted">No phases yet. Add the first one below.</li> : null}
      </ul>

      {canEdit ? (
        <form
          className="flex items-end gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            const name = newName.trim();
            if (!name) return;
            run(async () => {
              const result = await actions.addPhase(name);
              if (!result.error) setNewName("");
              return result;
            });
          }}
        >
          <label className="flex flex-1 flex-col gap-2">
            <span className="label">New phase</span>
            <input className="input" value={newName} maxLength={60} placeholder="Beta" onChange={(event) => setNewName(event.target.value)} />
          </label>
          <Button type="submit" disabled={pending || !newName.trim()}>
            Add phase
          </Button>
        </form>
      ) : (
        <p className="caption m-0 text-muted">Only owners can change phases.</p>
      )}

      {error ? (
        <p className="field-error m-0" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

interface PhaseRowEditorProps {
  phase: PhaseRow;
  share: number;
  taskCount: number;
  canEdit: boolean;
  disabled: boolean;
  isFirst: boolean;
  isLast: boolean;
  showLabels: boolean;
  onMove: (step: -1 | 1) => void;
  onSave: (fields: PhaseFields) => void;
  onDelete: () => void;
}

function PhaseRowEditor({ phase, share, taskCount, canEdit, disabled, isFirst, isLast, showLabels, onMove, onSave, onDelete }: PhaseRowEditorProps) {
  const labelClass = showLabels ? "label" : "sr-only";
  const [fields, setFields] = useState<PhaseFields>({
    name: phase.name,
    weight: Number(phase.weight),
    targetDate: phase.target_date,
    status: phase.status,
  });
  const dirty =
    fields.name !== phase.name || fields.weight !== Number(phase.weight) || fields.targetDate !== phase.target_date || fields.status !== phase.status;
  const locked = !canEdit || disabled;

  return (
    <li className="border-b border-border py-3 last:border-b-0">
      <form
        className="phase-row"
        onSubmit={(event) => {
          event.preventDefault();
          onSave(fields);
        }}
      >
        <div className="flex flex-col">
          <button type="button" className="orx-btn orx-btn--ghost phase-row__arrow" aria-label={`Move ${phase.name} earlier`} disabled={locked || isFirst} onClick={() => onMove(-1)}>
            <ArrowUp size={16} strokeWidth={1.75} aria-hidden />
          </button>
          <button type="button" className="orx-btn orx-btn--ghost phase-row__arrow" aria-label={`Move ${phase.name} later`} disabled={locked || isLast} onClick={() => onMove(1)}>
            <ArrowDown size={16} strokeWidth={1.75} aria-hidden />
          </button>
        </div>
        <label className="flex min-w-0 flex-col gap-1">
          <span className={labelClass}>Name</span>
          <input className="input" value={fields.name} maxLength={60} disabled={locked} onChange={(event) => setFields({ ...fields, name: event.target.value })} />
        </label>
        <label className="flex flex-col gap-1">
          <span className={labelClass}>Status</span>
          <select className="input" value={fields.status} disabled={locked} onChange={(event) => setFields({ ...fields, status: event.target.value as PhaseStatus })}>
            {(Object.keys(STATUS_LABELS) as PhaseStatus[]).map((status) => (
              <option key={status} value={status}>
                {STATUS_LABELS[status]}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          <span className={labelClass}>Target date</span>
          <input
            className="input input--mono"
            type="date"
            value={fields.targetDate ?? ""}
            disabled={locked}
            onChange={(event) => setFields({ ...fields, targetDate: event.target.value || null })}
          />
        </label>
        <label className="flex flex-col gap-1" title="How much this phase counts toward overall progress">
          <span className={labelClass}>Weight</span>
          <input
            className="input input--mono"
            type="number"
            min={0}
            max={100}
            step={0.5}
            value={fields.weight}
            disabled={locked}
            onChange={(event) => setFields({ ...fields, weight: Number(event.target.value) })}
          />
        </label>
        <div className="flex flex-col gap-1">
          <span className={labelClass}>Share</span>
          <span className="mono-meta phase-row__share text-muted">{Math.round(share * 100)}%</span>
        </div>
        <div className="flex items-end gap-1 self-end">
          {canEdit ? (
            <>
              <Button type="submit" disabled={locked || !dirty}>
                Save
              </Button>
              <button type="button" className="orx-btn orx-btn--ghost px-2" aria-label={`Delete ${phase.name}`} title={`${taskCount} tasks`} disabled={locked} onClick={onDelete}>
                <Trash2 size={16} strokeWidth={1.75} aria-hidden />
              </button>
            </>
          ) : null}
        </div>
      </form>
    </li>
  );
}

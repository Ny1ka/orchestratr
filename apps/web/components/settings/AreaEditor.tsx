"use client";

import { useState, useTransition } from "react";
import { Trash2 } from "lucide-react";
import { Button } from "@orchestratr/ui";
import type { AreaActions, AreaFields } from "@/lib/area-actions";
import type { AreaRow } from "@/lib/types";

export interface AreaEditorProps {
  areas: AreaRow[];
  taskCounts: Record<string, number>;
  canEdit: boolean;
  showAssets: boolean;
  actions: AreaActions;
}

const EMPTY_AREA: AreaFields = { name: "", globs: "", exclusive: false };

export function AreaEditor({ areas, taskCounts, canEdit, showAssets, actions }: AreaEditorProps) {
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<AreaFields>(EMPTY_AREA);
  const [assetName, setAssetName] = useState("");
  const [pending, startTransition] = useTransition();

  function run(action: () => Promise<{ error: string | null }>, onDone?: () => void) {
    setError(null);
    startTransition(async () => {
      const result = await action();
      if (result.error) setError(result.error);
      else onDone?.();
    });
  }

  return (
    <div className="flex flex-col gap-3">
      <ul className="orx-card m-0 list-none px-4 py-0">
        {areas.map((area, index) => (
          <AreaRowEditor
            key={`${area.id}:${area.name}:${area.globs.join(",")}:${area.exclusive}`}
            area={area}
            taskCount={taskCounts[area.id] ?? 0}
            showLabels={index === 0}
            locked={!canEdit || pending}
            onSave={(fields) => run(() => actions.updateArea(area.id, fields))}
            onDelete={() => {
              const count = taskCounts[area.id] ?? 0;
              const message = count > 0 ? `Delete ${area.name}? ${count} tasks lose this area.` : `Delete ${area.name}?`;
              if (window.confirm(message)) run(() => actions.deleteArea(area.id));
            }}
          />
        ))}
        {areas.length === 0 ? <li className="caption py-3 text-muted">No file areas yet. Without them, leases come only from the files agents declare.</li> : null}
      </ul>

      {canEdit ? (
        <div className="flex flex-col gap-4">
          <form
            className="area-new"
            onSubmit={(event) => {
              event.preventDefault();
              run(() => actions.addArea(draft), () => setDraft(EMPTY_AREA));
            }}
          >
            <label className="flex flex-col gap-2">
              <span className="label">New area</span>
              <input className="input" value={draft.name} maxLength={60} placeholder="Round system" onChange={(event) => setDraft({ ...draft, name: event.target.value })} />
            </label>
            <label className="flex flex-col gap-2">
              <span className="label">Paths</span>
              <input
                className="input input--mono"
                value={draft.globs}
                placeholder="src/ServerScriptService/Round/**"
                onChange={(event) => setDraft({ ...draft, globs: event.target.value })}
              />
            </label>
            <label className="area-exclusive">
              <input type="checkbox" checked={draft.exclusive} onChange={(event) => setDraft({ ...draft, exclusive: event.target.checked })} />
              <span className="caption">One claim at a time</span>
            </label>
            <Button type="submit" disabled={pending || !draft.name.trim() || !draft.globs.trim()}>
              Add area
            </Button>
          </form>

          {showAssets ? (
            <form
              className="flex flex-col gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                run(() => actions.addAsset(assetName), () => setAssetName(""));
              }}
            >
              <div className="flex items-end gap-3">
                <label className="flex flex-1 flex-col gap-2">
                  <span className="label">New Studio asset</span>
                  <input className="input" value={assetName} maxLength={40} placeholder="Map" onChange={(event) => setAssetName(event.target.value)} />
                </label>
                <Button type="submit" disabled={pending || !assetName.trim()}>
                  Add asset
                </Button>
              </div>
              <span className="field-hint">
                Adds an exclusive <code className="code">Assets/{assetName.trim() || "Map"}</code> area for <code className="code">assets/{assetName.trim() || "Map"}.rbxm</code>. Only one person
                can hold it, and it also blocks the whole Assets area.
              </span>
            </form>
          ) : null}
        </div>
      ) : (
        <p className="caption m-0 text-muted">Only owners can change file areas.</p>
      )}

      {error ? (
        <p className="field-error m-0" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

interface AreaRowEditorProps {
  area: AreaRow;
  taskCount: number;
  showLabels: boolean;
  locked: boolean;
  onSave: (fields: AreaFields) => void;
  onDelete: () => void;
}

function AreaRowEditor({ area, taskCount, showLabels, locked, onSave, onDelete }: AreaRowEditorProps) {
  const labelClass = showLabels ? "label" : "sr-only";
  const original: AreaFields = { name: area.name, globs: area.globs.join("\n"), exclusive: area.exclusive };
  const [fields, setFields] = useState<AreaFields>(original);
  const dirty = fields.name !== original.name || fields.globs !== original.globs || fields.exclusive !== original.exclusive;

  return (
    <li className="border-b border-border py-3 last:border-b-0">
      <form
        className="area-row"
        onSubmit={(event) => {
          event.preventDefault();
          onSave(fields);
        }}
      >
        <label className="flex flex-col gap-2">
          <span className={labelClass}>Name</span>
          <input className="input" value={fields.name} maxLength={60} disabled={locked} onChange={(event) => setFields({ ...fields, name: event.target.value })} />
        </label>
        <label className="flex flex-col gap-2">
          <span className={labelClass}>Paths, one per line</span>
          <textarea
            className="input input--mono area-row__globs"
            rows={Math.min(Math.max(area.globs.length, 1), 4)}
            value={fields.globs}
            disabled={locked}
            onChange={(event) => setFields({ ...fields, globs: event.target.value })}
          />
        </label>
        <label className="flex flex-col gap-2">
          <span className={labelClass}>Exclusive</span>
          <span className="area-exclusive">
            <input type="checkbox" checked={fields.exclusive} disabled={locked} onChange={(event) => setFields({ ...fields, exclusive: event.target.checked })} />
            <span className="caption text-muted">{fields.exclusive ? "One claim at a time" : "Shared"}</span>
          </span>
        </label>
        <div className="flex flex-col gap-2">
          <span className={labelClass}>Tasks</span>
          <span className="orx-num caption text-muted area-row__count">{taskCount}</span>
        </div>
        <div className="flex items-end gap-2 self-end">
          <Button type="submit" disabled={locked || !dirty}>
            Save
          </Button>
          <button type="button" className="orx-btn orx-btn--ghost" disabled={locked} aria-label={`Delete ${area.name}`} onClick={onDelete}>
            <Trash2 size={16} strokeWidth={1.75} aria-hidden />
          </button>
        </div>
      </form>
    </li>
  );
}

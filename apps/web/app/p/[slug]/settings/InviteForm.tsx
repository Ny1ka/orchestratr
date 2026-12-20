"use client";

import { useActionState } from "react";
import { INVITE_EXPIRY_CHOICES_DAYS } from "@orchestratr/core";
import { Button } from "@orchestratr/ui";
import { CopyButton } from "@/components/CopyButton";
import { createInvite, type CreateInviteState } from "./actions";

const INITIAL_STATE: CreateInviteState = { link: null, error: null };

export function InviteForm({ projectId, slug }: { projectId: string; slug: string }) {
  const [state, formAction, pending] = useActionState(createInvite.bind(null, projectId, slug), INITIAL_STATE);

  return (
    <div className="flex flex-col gap-3">
      <form action={formAction} className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-2">
          <span className="label">Role</span>
          <select name="role" className="input" defaultValue="builder">
            <option value="builder">Builder</option>
            <option value="viewer">Viewer</option>
          </select>
        </label>
        <label className="flex flex-col gap-2">
          <span className="label">Expires</span>
          <select name="expires" className="input" defaultValue="7">
            {INVITE_EXPIRY_CHOICES_DAYS.map((days) => (
              <option key={days} value={days}>
                {days === 1 ? "In 1 day" : `In ${days} days`}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-2">
          <span className="label">Max uses</span>
          <input name="max_uses" className="input input--mono w-[calc(var(--space-8)*2)]" inputMode="numeric" placeholder="No limit" />
        </label>
        <Button type="submit" disabled={pending}>
          {pending ? "Creating link" : "Create link"}
        </Button>
      </form>
      {state.error ? (
        <p className="field-error m-0" role="alert">
          {state.error}
        </p>
      ) : null}
      {state.link ? (
        <div className="orx-card flex items-center gap-3 p-3" aria-live="polite">
          <code className="code min-w-0 flex-1 truncate">{state.link}</code>
          <CopyButton value={state.link} label="Copy link" />
        </div>
      ) : null}
      {state.link ? <p className="caption m-0 text-muted">This link is shown once. Orchestratr stores only a hash of it.</p> : null}
    </div>
  );
}

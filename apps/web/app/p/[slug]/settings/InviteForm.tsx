"use client";

import { useActionState } from "react";
import { INVITE_EXPIRY_CHOICES, INVITE_EXPIRY_LABELS } from "@orchestratr/core";
import { Button } from "@orchestratr/ui";
import { CopyButton } from "@/components/CopyButton";
import { createInvite, type CreateInviteState } from "./actions";

const INITIAL_STATE: CreateInviteState = { invite: null, error: null };

export function InviteForm({ projectId, slug, projectName }: { projectId: string; slug: string; projectName: string }) {
  const [state, formAction, pending] = useActionState(createInvite.bind(null, projectId, slug, projectName), INITIAL_STATE);
  const invite = state.invite;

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
            {INVITE_EXPIRY_CHOICES.map((choice) => (
              <option key={choice} value={choice}>
                {INVITE_EXPIRY_LABELS[choice]}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-2">
          <span className="label">Max uses</span>
          <input name="max_uses" className="input input--mono w-[calc(var(--space-8)*2)]" inputMode="numeric" placeholder="No limit" />
        </label>
        <Button type="submit" disabled={pending}>
          {pending ? "Creating invite" : "Create invite"}
        </Button>
      </form>
      {state.error ? (
        <p className="field-error m-0" role="alert">
          {state.error}
        </p>
      ) : null}
      {invite ? (
        <div className="orx-card flex flex-col gap-3 p-4" aria-live="polite">
          <div className="flex items-center gap-3">
            <span className="title min-w-0 flex-1">Send this to the person you&rsquo;re inviting</span>
            <CopyButton value={invite.message} label="Copy invite message" />
          </div>
          <pre className="code m-0 whitespace-pre-wrap break-all text-muted">{invite.message}</pre>
          <div className="flex flex-wrap items-center gap-3">
            <span className="label">Link</span>
            <code className="code min-w-0 flex-1 truncate">{invite.link}</code>
            <CopyButton value={invite.link} label="Copy link" />
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <span className="label">Code</span>
            <code className="code min-w-0 flex-1 truncate">{invite.code}</code>
            <CopyButton value={invite.code} label="Copy code" />
          </div>
        </div>
      ) : null}
      {invite ? (
        <p className="caption m-0 text-muted">
          The link opens Orchestratr on their computer. Without the app yet, they install it, then paste the code under Join a project. This invite is shown once;
          Orchestratr stores only a hash of it.
        </p>
      ) : null}
    </div>
  );
}

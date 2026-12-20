"use client";

import { useActionState, useState } from "react";
import { DELETION_WAIT_DAYS, TRASH_DAYS } from "@orchestratr/core";
import { requestDeletion, type DeletionFormState } from "@/lib/project-actions";

const INITIAL: DeletionFormState = { error: null };

/** Owners ask to delete here. Typing the name is the confirmation; the team then decides (see DeletionBanner). */
export function DeleteProjectSection({
  projectId,
  slug,
  name,
  othersToAsk,
  pending,
}: {
  projectId: string;
  slug: string;
  name: string;
  /** Owners and builders besides the person asking. None: it goes straight to the trash. */
  othersToAsk: number;
  pending: boolean;
}) {
  const [state, formAction, submitting] = useActionState(requestDeletion.bind(null, projectId, slug), INITIAL);
  const [typed, setTyped] = useState("");
  const [open, setOpen] = useState(false);

  return (
    <section id="delete" className="settings-section" aria-labelledby="delete-heading">
      <div className="flex flex-col gap-1">
        <h2 id="delete-heading" className="label m-0">
          Delete project
        </h2>
        <p className="caption m-0 text-muted">
          {othersToAsk > 0
            ? `Everyone with a say is asked first: every other owner has to approve, builders can agree or keep the project, and a builder who doesn't answer in ${DELETION_WAIT_DAYS} days counts as agreeing. Anyone who keeps it calls the deletion off.`
            : "You're the only one with a say, so the project goes straight to the trash."}{" "}
          From the trash, an owner can restore it for {TRASH_DAYS} days. The GitHub repository and its code are never touched.
        </p>
      </div>
      {pending ? (
        <p className="caption m-0 text-muted">Deleting this project is already waiting on the team. The notice at the top of the page shows who&rsquo;s agreed.</p>
      ) : open ? (
        <form action={formAction} className="flex max-w-form flex-col gap-3">
          <label className="flex flex-col gap-2">
            <span className="caption text-muted">
              Type <span className="text-text">{name}</span> to confirm.
            </span>
            <input className="input" name="confirm" value={typed} onChange={(event) => setTyped(event.target.value)} autoComplete="off" autoFocus />
          </label>
          <div className="flex items-center gap-3">
            <button type="submit" className="orx-btn orx-btn--danger" disabled={submitting || typed.trim() !== name}>
              {submitting ? "Asking" : othersToAsk > 0 ? "Ask the team to delete it" : "Move to the trash"}
            </button>
            <button type="button" className="orx-btn orx-btn--ghost" onClick={() => setOpen(false)}>
              Cancel
            </button>
          </div>
          {state.error ? (
            <p className="field-error m-0" role="alert">
              {state.error}
            </p>
          ) : null}
        </form>
      ) : (
        <button type="button" className="orx-btn orx-btn--danger self-start" onClick={() => setOpen(true)}>
          Delete project…
        </button>
      )}
    </section>
  );
}

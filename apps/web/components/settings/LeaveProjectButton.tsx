"use client";

import { useActionState, useState } from "react";
import { leaveProject, makeOwner, type LeaveState } from "@/lib/project-actions";

const INITIAL: LeaveState = { error: null };

/** Leaving takes a second click. Claims are let go; the project carries on for everyone else. */
export function LeaveProjectButton({
  projectId,
  slug,
  name,
  blocker,
  others = [],
}: {
  projectId: string;
  slug: string;
  name: string;
  blocker: "only-member" | "last-owner" | null;
  /** People who could become owner, when the person leaving is the last one. */
  others?: { id: string; name: string }[];
}) {
  const [state, formAction, pending] = useActionState(leaveProject.bind(null, projectId), INITIAL);
  const [confirming, setConfirming] = useState(false);

  if (blocker === "only-member") return <span className="caption text-muted">You&rsquo;re the only one here. Delete the project instead.</span>;
  if (blocker === "last-owner") {
    return (
      <form action={makeOwner.bind(null, projectId, slug)} className="flex flex-wrap items-center gap-3">
        <span className="caption text-muted">A project needs an owner. Make someone else one, then you can leave:</span>
        <select className="input" style={{ width: "auto", minWidth: 200 }} name="user" aria-label="New owner" required defaultValue="">
          <option value="" disabled>
            Choose someone
          </option>
          {others.map((person) => (
            <option key={person.id} value={person.id}>
              {person.name}
            </option>
          ))}
        </select>
        <button type="submit" className="orx-btn">
          Make owner
        </button>
      </form>
    );
  }
  return (
    <form action={formAction} className="flex flex-wrap items-center gap-3">
      {confirming ? (
        <>
          <span className="caption text-muted">Leave {name}? Your claims are released.</span>
          <button type="submit" className="orx-btn orx-btn--danger" disabled={pending}>
            {pending ? "Leaving" : "Leave"}
          </button>
          <button type="button" className="orx-btn orx-btn--ghost" onClick={() => setConfirming(false)}>
            Stay
          </button>
        </>
      ) : (
        <button type="button" className="orx-btn" onClick={() => setConfirming(true)}>
          Leave project
        </button>
      )}
      {state.error ? (
        <span className="field-error" role="alert">
          {state.error}
        </span>
      ) : null}
    </form>
  );
}

"use client";

import { useActionState } from "react";
import { Button } from "@orchestratr/ui";
import type { ProjectRow } from "@/lib/types";
import { updateProjectDetails, type UpdateProjectState } from "./actions";

const INITIAL_STATE: UpdateProjectState = { error: null, saved: false };

export function ProjectDetailsForm({ project, canEdit }: { project: ProjectRow; canEdit: boolean }) {
  const [state, formAction, pending] = useActionState(updateProjectDetails.bind(null, project.id, project.slug), INITIAL_STATE);

  return (
    <form action={formAction} className="flex max-w-form flex-col gap-4">
      <label className="flex flex-col gap-2">
        <span className="label">Project name</span>
        <input className="input" name="name" defaultValue={project.name} disabled={!canEdit} maxLength={80} />
      </label>
      <label className="flex flex-col gap-2">
        <span className="label">GitHub repository</span>
        <input className="input input--mono" name="repo" defaultValue={project.repo_full_name ?? ""} placeholder="owner/name" disabled={!canEdit} spellCheck={false} />
      </label>
      <label className="flex flex-col gap-2">
        <span className="label">Main branch</span>
        <input className="input input--mono" name="branch" defaultValue={project.default_branch} disabled={!canEdit} spellCheck={false} />
      </label>
      {canEdit ? (
        <div className="flex items-center gap-3">
          <Button type="submit" disabled={pending}>
            {pending ? "Saving" : "Save details"}
          </Button>
          <span className="caption text-muted" aria-live="polite">
            {state.saved ? "Saved" : ""}
          </span>
        </div>
      ) : (
        <p className="caption m-0 text-muted">Only owners can change project details.</p>
      )}
      {state.error ? (
        <p className="field-error m-0" role="alert">
          {state.error}
        </p>
      ) : null}
    </form>
  );
}

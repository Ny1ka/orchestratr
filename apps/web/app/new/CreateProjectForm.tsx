"use client";

import { useActionState, useState } from "react";
import { PROJECT_TEMPLATES, TEMPLATE_IDS, type TemplateId } from "@orchestratr/core";
import { Button, cx } from "@orchestratr/ui";
import { RepoPicker } from "@/components/github/RepoPicker";
import type { RepoList } from "@/lib/github-link";
import { createProject, type CreateProjectState } from "./actions";

const INITIAL_STATE: CreateProjectState = { error: null, fieldErrors: {} };

/** Name, repository, template. Orchestratr does the rest: links the repo and commits its setup files. */
export function CreateProjectForm({ repos }: { repos: RepoList }) {
  const [state, formAction, pending] = useActionState(createProject, INITIAL_STATE);
  const [name, setName] = useState("");
  const [repo, setRepo] = useState("");
  const [template, setTemplate] = useState<TemplateId>("roblox");
  const needsGitHub = repos.configured && !repos.error && repos.repos.length === 0;

  return (
    <form action={formAction} className="flex flex-col gap-5" noValidate>
      <Field label="Project name" error={state.fieldErrors.name}>
        <input className="input" name="name" required maxLength={80} autoFocus value={name} onChange={(event) => setName(event.target.value)} placeholder="Skyrun" />
      </Field>

      <fieldset className="m-0 flex flex-col gap-2 border-0 p-0">
        <legend className="label mb-2">Repository</legend>
        <RepoPicker list={repos} value={repo} onChange={setRepo} />
        {state.fieldErrors.repo ? <p className="field-error m-0">{state.fieldErrors.repo}</p> : null}
      </fieldset>

      <fieldset className="m-0 flex flex-col gap-2 border-0 p-0">
        <legend className="label mb-2">Template</legend>
        <div className="grid grid-cols-2 gap-3">
          {TEMPLATE_IDS.map((id) => {
            const option = PROJECT_TEMPLATES[id];
            const selected = template === id;
            return (
              <label key={id} className={cx("orx-card flex cursor-pointer flex-col gap-1 p-3", selected && "orx-task--selected")}>
                <input type="radio" name="template" value={id} checked={selected} onChange={() => setTemplate(id)} className="sr-only" />
                <span className="title">{option.label}</span>
                <span className="caption text-muted">{option.description}</span>
              </label>
            );
          })}
        </div>
        {state.fieldErrors.template ? <p className="field-error m-0">{state.fieldErrors.template}</p> : null}
      </fieldset>

      {state.error ? (
        <p className="field-error m-0" role="alert">
          {state.error}
        </p>
      ) : null}

      <div className="flex flex-col items-start gap-2">
        <Button type="submit" variant="primary" disabled={pending || needsGitHub}>
          {pending ? "Setting up your project" : "Create project"}
        </Button>
        <span className="caption text-muted" aria-live="polite">
          {pending
            ? "Linking the repository and adding Orchestratr's files to it. This takes a few seconds."
            : needsGitHub
              ? "Connect GitHub first, so you can pick the repository."
              : "Orchestratr links the repository and adds its agent rules to it in one commit. You don't need a terminal."}
        </span>
      </div>
    </form>
  );
}

function Field({ label, hint, error, children }: { label: string; hint?: string; error?: string | undefined; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-2">
      <span className="label">{label}</span>
      {children}
      {error ? <span className="field-error">{error}</span> : hint ? <span className="field-hint">{hint}</span> : null}
    </label>
  );
}

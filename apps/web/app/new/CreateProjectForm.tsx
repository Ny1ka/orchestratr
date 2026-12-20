"use client";

import { useActionState, useState } from "react";
import { PROJECT_TEMPLATES, slugify, TEMPLATE_IDS, type TemplateId } from "@orchestratr/core";
import { Button, cx } from "@orchestratr/ui";
import { createProject, type CreateProjectState } from "./actions";

const INITIAL_STATE: CreateProjectState = { error: null, fieldErrors: {} };

export function CreateProjectForm() {
  const [state, formAction, pending] = useActionState(createProject, INITIAL_STATE);
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [slugEdited, setSlugEdited] = useState(false);
  const [template, setTemplate] = useState<TemplateId>("roblox");

  return (
    <form action={formAction} className="flex flex-col gap-5" noValidate>
      <Field label="Project name" error={state.fieldErrors.name}>
        <input
          className="input"
          name="name"
          required
          maxLength={80}
          autoFocus
          value={name}
          onChange={(event) => {
            setName(event.target.value);
            if (!slugEdited) setSlug(slugify(event.target.value));
          }}
        />
      </Field>

      <Field label="URL" error={state.fieldErrors.slug} hint={`/p/${slug || "your-project"}`}>
        <input
          className="input input--mono"
          name="slug"
          value={slug}
          onChange={(event) => {
            setSlugEdited(true);
            setSlug(event.target.value);
          }}
        />
      </Field>

      <Field label="GitHub repository" error={state.fieldErrors.repo} hint="Optional now. Needed before agents can claim tasks.">
        <input className="input input--mono" name="repo" placeholder="owner/name" autoComplete="off" spellCheck={false} />
      </Field>

      <Field label="Main branch" error={state.fieldErrors.branch}>
        <input className="input input--mono" name="branch" defaultValue="main" spellCheck={false} />
      </Field>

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

      <div>
        <Button type="submit" variant="primary" disabled={pending}>
          {pending ? "Creating project" : "Create project"}
        </Button>
      </div>
    </form>
  );
}

function Field({ label, hint, error, children }: { label: string; hint?: string; error?: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-2">
      <span className="label">{label}</span>
      {children}
      {error ? <span className="field-error">{error}</span> : hint ? <span className="field-hint code">{hint}</span> : null}
    </label>
  );
}

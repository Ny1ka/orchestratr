"use server";

import { redirect } from "next/navigation";
import { isTemplateId, parseRepoInput, PROJECT_TEMPLATES, slugify } from "@orchestratr/core";
import { connectRepo } from "@/lib/github-actions";
import { createClient } from "@/lib/supabase/server";

export interface CreateProjectState {
  error: string | null;
  fieldErrors: Partial<Record<"name" | "repo" | "template", string>>;
}

const UNIQUE_VIOLATION = "23505";
const MAX_SLUG = 48;

/** The project's address in the app, made from its name. People never see or type it. */
function slugCandidates(name: string): string[] {
  const base = slugify(name).slice(0, MAX_SLUG - 3).replace(/-+$/g, "");
  const root = base.length >= 2 ? base : "project";
  const random = Math.random().toString(36).slice(2, 7);
  return [root, ...Array.from({ length: 8 }, (_, index) => `${root}-${index + 2}`), `${root}-${random}`];
}

export async function createProject(_previous: CreateProjectState, formData: FormData): Promise<CreateProjectState> {
  const name = String(formData.get("name") ?? "").trim();
  const repoInput = String(formData.get("repo") ?? "").trim();
  const manual = formData.get("repoMode") === "manual";
  const template = String(formData.get("template") ?? "");

  const fieldErrors: CreateProjectState["fieldErrors"] = {};
  if (!name) fieldErrors.name = "Give the project a name.";
  else if (name.length > 80) fieldErrors.name = "Keep the name under 80 characters.";
  const repo = repoInput ? parseRepoInput(repoInput) : null;
  if (manual && repoInput && !repo) fieldErrors.repo = "Paste the repository's GitHub link, like https://github.com/you/your-game.";
  if (!manual && !repo) fieldErrors.repo = "Pick the repository this project works in.";
  if (!isTemplateId(template)) fieldErrors.template = "Pick a template.";
  if (Object.keys(fieldErrors).length > 0 || !isTemplateId(template)) return { error: null, fieldErrors };

  const projectTemplate = PROJECT_TEMPLATES[template];
  const supabase = await createClient();
  let created: { id: string; slug: string } | null = null;
  for (const slug of slugCandidates(name)) {
    const { data, error } = await supabase.rpc("create_project", {
      project_name: name,
      project_slug: slug,
      // A picked repo is set when it's connected below; a pasted one (no GitHub App on this backend) is set now.
      repo_full_name: manual ? repo : null,
      default_branch: "main",
      template,
      template_phases: projectTemplate.phases,
      template_areas: projectTemplate.areas,
    });
    if (!error) {
      created = data as { id: string; slug: string };
      break;
    }
    if (error.code !== UNIQUE_VIOLATION) return { error: "The project wasn't created. Try again.", fieldErrors: {} };
  }
  if (!created) return { error: "The project wasn't created. Try again.", fieldErrors: {} };

  if (!manual && repo) {
    const outcome = await connectRepo(created.id, created.slug, repo);
    if (outcome.result !== "connected") redirect(`/p/${created.slug}/setup?github=${outcome.result}`);
  }
  redirect(`/p/${created.slug}/setup`);
}

"use server";

import { redirect } from "next/navigation";
import { isTemplateId, isValidRepoFullName, isValidSlug, PROJECT_TEMPLATES, slugify } from "@orchestratr/core";
import { createClient } from "@/lib/supabase/server";

export interface CreateProjectState {
  error: string | null;
  fieldErrors: Partial<Record<"name" | "slug" | "repo" | "branch" | "template", string>>;
}

const UNIQUE_VIOLATION = "23505";

export async function createProject(_previous: CreateProjectState, formData: FormData): Promise<CreateProjectState> {
  const name = String(formData.get("name") ?? "").trim();
  const slug = String(formData.get("slug") ?? "").trim() || slugify(name);
  const repo = String(formData.get("repo") ?? "").trim();
  const branch = String(formData.get("branch") ?? "").trim() || "main";
  const template = String(formData.get("template") ?? "");

  const fieldErrors: CreateProjectState["fieldErrors"] = {};
  if (!name) fieldErrors.name = "Give the project a name.";
  else if (name.length > 80) fieldErrors.name = "Keep the name under 80 characters.";
  if (!isValidSlug(slug)) fieldErrors.slug = "Use 2 to 48 lowercase letters, numbers and dashes.";
  if (repo && !isValidRepoFullName(repo)) fieldErrors.repo = "Use the owner/name form, like Ny1ka/blockstrike.";
  if (!/^[A-Za-z0-9._/-]{1,100}$/.test(branch)) fieldErrors.branch = "That is not a valid branch name.";
  if (!isTemplateId(template)) fieldErrors.template = "Pick a template.";
  if (Object.keys(fieldErrors).length > 0 || !isTemplateId(template)) return { error: null, fieldErrors };

  const projectTemplate = PROJECT_TEMPLATES[template];
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("create_project", {
    project_name: name,
    project_slug: slug,
    repo_full_name: repo || null,
    default_branch: branch,
    template,
    template_phases: projectTemplate.phases,
    template_areas: projectTemplate.areas,
  });

  if (error) {
    if (error.code === UNIQUE_VIOLATION) return { error: null, fieldErrors: { slug: `${slug} is taken. Try another.` } };
    return { error: "The project was not created. Try again.", fieldErrors: {} };
  }

  redirect(`/p/${(data as { slug: string }).slug}/setup`);
}

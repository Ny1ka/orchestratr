"use server";

import { revalidatePath } from "next/cache";
import { PHASE_STATUSES } from "@orchestratr/core";
import type { PhaseActionResult, PhaseFields } from "@/lib/phase-actions";
import { createClient } from "@/lib/supabase/server";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NAME_MAX = 60;
const WEIGHT_MAX = 100;
const OWNER_ONLY = "Only owners can change phases.";

function validName(name: string): string | null {
  const trimmed = name.trim();
  return trimmed && trimmed.length <= NAME_MAX ? trimmed : null;
}

export async function addPhase(slug: string, projectId: string, name: string): Promise<PhaseActionResult> {
  const trimmed = validName(name);
  if (!trimmed) return { error: `Name the phase in ${NAME_MAX} characters or fewer.` };
  if (!UUID_PATTERN.test(projectId)) return { error: OWNER_ONLY };
  const supabase = await createClient();
  const { data: last } = await supabase.from("phases").select("order").eq("project_id", projectId).order("order", { ascending: false }).limit(1);
  const nextOrder = ((last?.[0] as { order: number } | undefined)?.order ?? -1) + 1;
  const { error } = await supabase.from("phases").insert({ project_id: projectId, name: trimmed, order: nextOrder });
  if (error) return { error: OWNER_ONLY };
  revalidatePath(`/p/${slug}`, "layout");
  return { error: null };
}

export async function updatePhase(slug: string, phaseId: string, fields: PhaseFields): Promise<PhaseActionResult> {
  const name = validName(fields.name);
  if (!name) return { error: `Name the phase in ${NAME_MAX} characters or fewer.` };
  if (!Number.isFinite(fields.weight) || fields.weight < 0 || fields.weight > WEIGHT_MAX) return { error: `Weight must be between 0 and ${WEIGHT_MAX}.` };
  if (fields.targetDate !== null && !/^\d{4}-\d{2}-\d{2}$/.test(fields.targetDate)) return { error: "That date is not valid." };
  if (!(PHASE_STATUSES as readonly string[]).includes(fields.status) || !UUID_PATTERN.test(phaseId)) return { error: "That phase is not valid." };

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("phases")
    .update({ name, weight: fields.weight, target_date: fields.targetDate, ...(fields.status === "current" ? {} : { status: fields.status }) })
    .eq("id", phaseId)
    .select("id");
  if (error || !data?.length) return { error: OWNER_ONLY };
  if (fields.status === "current") {
    const { error: currentError } = await supabase.rpc("set_current_phase", { target_phase_id: phaseId });
    if (currentError) return { error: OWNER_ONLY };
  }
  revalidatePath(`/p/${slug}`, "layout");
  return { error: null };
}

export async function reorderPhases(slug: string, projectId: string, orderedIds: string[]): Promise<PhaseActionResult> {
  if (!UUID_PATTERN.test(projectId) || !orderedIds.every((id) => UUID_PATTERN.test(id))) return { error: OWNER_ONLY };
  const supabase = await createClient();
  const { error } = await supabase.rpc("reorder_phases", { target_project_id: projectId, ordered_phase_ids: orderedIds });
  if (error) return { error: OWNER_ONLY };
  revalidatePath(`/p/${slug}`, "layout");
  return { error: null };
}

export async function deletePhase(slug: string, phaseId: string): Promise<PhaseActionResult> {
  if (!UUID_PATTERN.test(phaseId)) return { error: OWNER_ONLY };
  const supabase = await createClient();
  const { data, error } = await supabase.from("phases").delete().eq("id", phaseId).select("id");
  if (error || !data?.length) return { error: OWNER_ONLY };
  revalidatePath(`/p/${slug}`, "layout");
  return { error: null };
}

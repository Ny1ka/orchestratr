"use server";

import { revalidatePath } from "next/cache";
import { assetArea, isValidAssetName, parseAreaGlobs } from "@orchestratr/core";
import type { AreaActionResult, AreaFields } from "@/lib/area-actions";
import { createClient } from "@/lib/supabase/server";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NAME_MAX = 60;
const OWNER_ONLY = "Only owners can change file areas.";
const BAD_GLOBS = "List the paths this area covers, one per line, relative to the repo root (for example src/Round/**).";

function validated(fields: AreaFields): { name: string; globs: string[] } | string {
  const name = fields.name.trim();
  if (!name || name.length > NAME_MAX) return `Name the area in ${NAME_MAX} characters or fewer.`;
  const globs = parseAreaGlobs(fields.globs);
  if (!globs) return BAD_GLOBS;
  return { name, globs };
}

function duplicate(error: { code?: string } | null): boolean {
  return error?.code === "23505";
}

export async function addArea(slug: string, projectId: string, fields: AreaFields): Promise<AreaActionResult> {
  const area = validated(fields);
  if (typeof area === "string") return { error: area };
  if (!UUID_PATTERN.test(projectId)) return { error: OWNER_ONLY };
  const supabase = await createClient();
  const { error } = await supabase.from("areas").insert({ project_id: projectId, name: area.name, globs: area.globs, exclusive: fields.exclusive });
  if (error) return { error: duplicate(error) ? `There is already an area called ${area.name}.` : OWNER_ONLY };
  revalidatePath(`/p/${slug}`, "layout");
  return { error: null };
}

export async function addAsset(slug: string, projectId: string, name: string): Promise<AreaActionResult> {
  const trimmed = name.trim();
  if (!isValidAssetName(trimmed)) return { error: "Asset names use letters, numbers, - and _ (for example Map or Lobby)." };
  if (!UUID_PATTERN.test(projectId)) return { error: OWNER_ONLY };
  const area = assetArea(trimmed);
  const supabase = await createClient();
  const { error } = await supabase.from("areas").insert({ project_id: projectId, ...area });
  if (error) return { error: duplicate(error) ? `There is already an area called ${area.name}.` : OWNER_ONLY };
  revalidatePath(`/p/${slug}`, "layout");
  return { error: null };
}

export async function updateArea(slug: string, areaId: string, fields: AreaFields): Promise<AreaActionResult> {
  const area = validated(fields);
  if (typeof area === "string") return { error: area };
  if (!UUID_PATTERN.test(areaId)) return { error: OWNER_ONLY };
  const supabase = await createClient();
  const { data, error } = await supabase.from("areas").update({ name: area.name, globs: area.globs, exclusive: fields.exclusive }).eq("id", areaId).select("id");
  if (error || !data?.length) return { error: duplicate(error) ? `There is already an area called ${area.name}.` : OWNER_ONLY };
  revalidatePath(`/p/${slug}`, "layout");
  return { error: null };
}

export async function deleteArea(slug: string, areaId: string): Promise<AreaActionResult> {
  if (!UUID_PATTERN.test(areaId)) return { error: OWNER_ONLY };
  const supabase = await createClient();
  const { data, error } = await supabase.from("areas").delete().eq("id", areaId).select("id");
  if (error || !data?.length) return { error: OWNER_ONLY };
  revalidatePath(`/p/${slug}`, "layout");
  return { error: null };
}

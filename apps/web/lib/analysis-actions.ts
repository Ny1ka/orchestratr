"use server";

import { type AnalysisAgent, analysisInput, parseSpec, SPEC_MAX_BYTES, type SpecPlan, type SpecTaskStatus } from "@orchestratr/core";
import { revalidatePath } from "next/cache";
import { getCurrentUser, getMyRole } from "@/lib/data";
import { canSignInOrx } from "@/lib/orx-signin";
import { cancelJob, checkFolder, findAgents, getJob, projectFolder, rememberFolder, startJob } from "@/lib/spec-analysis-runner";
import type { SpecImportInput, SpecImportResult } from "@/lib/spec-actions";
import { createClient } from "@/lib/supabase/server";

// Preview routes (next dev only) show the demo project; its comparison is simulated so the screens can be checked.
const DEMO = "demo";
const isDemo = (projectId: string) => process.env.NODE_ENV === "development" && projectId === DEMO;
const demoJobs = new Map<string, { startedAt: number; content: string }>();

function demoStatus(jobId: string): AnalysisStatus {
  const job = demoJobs.get(jobId);
  if (!job) return { state: "gone", agent: null, seconds: 0, activity: null, error: null, result: null };
  const seconds = Math.round((Date.now() - job.startedAt) / 1000);
  if (seconds < 6) return { state: "running", agent: "claude", seconds, activity: ["Looking for src/**/*.luau", "Reading Services/CombatService.luau", "Searching for Ultimate"][seconds % 3]!, error: null, result: null };
  const plan = parseSpec(job.content);
  let index = 0;
  for (const phase of plan.phases)
    for (const task of phase.tasks) {
      index += 1;
      if (index % 3 === 0) task.status = "done";
      else if (index % 5 === 0) task.status = "in_progress";
      if (task.status === "done" || task.status === "in_progress") task.description = `${task.description}\n\nEvidence: src/server/Services/CombatService.luau, src/shared/Moves.luau`;
    }
  const all = plan.phases.flatMap((phase) => phase.tasks);
  return {
    state: "done",
    agent: "claude",
    seconds,
    activity: null,
    error: null,
    result: { plan, summary: "Combat basics are built; the hub and economy haven't started.", done: all.filter((task) => task.status === "done").length, inProgress: all.filter((task) => task.status === "in_progress").length },
  };
}

// Comparing the spec with the code, from the app: the person's own Claude Code (or Codex) reads the project's folder on
// this computer, read-only, and answers with a plan. Owners and builders, in the desktop app only.

export type AnalysisSetup =
  | { available: false; reason: "not-desktop" | "not-allowed" | "no-agent" }
  | { available: true; agents: AnalysisAgent[]; folder: string | null; repo: string | null };

async function allowedProject(projectId: string): Promise<{ id: string; name: string; repo: string | null; userId: string } | null> {
  const user = await getCurrentUser();
  if (!user) return null;
  const role = await getMyRole(projectId);
  if (role !== "owner" && role !== "builder") return null;
  const supabase = await createClient();
  const { data } = await supabase.from("projects").select("id, name, repo_full_name").eq("id", projectId).is("deleted_at", null).maybeSingle();
  if (!data) return null;
  return { id: data.id as string, name: data.name as string, repo: (data.repo_full_name as string | null) ?? null, userId: user.id };
}

/** Whether this computer can compare the spec with the code: an agent installed, and where the code is. */
export async function getAnalysisSetup(projectId: string): Promise<AnalysisSetup> {
  if (isDemo(projectId)) return { available: true, agents: ["claude", "codex"], folder: "/Users/nia/Documents/GitHub/blockstrike", repo: "example/blockstrike" };
  if (!canSignInOrx()) return { available: false, reason: "not-desktop" };
  const project = await allowedProject(projectId);
  if (!project) return { available: false, reason: "not-allowed" };
  const found = findAgents();
  const agents = (["claude", "codex"] as const).filter((agent) => found[agent]);
  if (agents.length === 0) return { available: false, reason: "no-agent" };
  return { available: true, agents, folder: projectFolder(project.id, project.repo), repo: project.repo };
}

export async function chooseProjectFolder(projectId: string, folder: string): Promise<{ folder: string } | { error: string }> {
  if (!canSignInOrx()) return { error: "Comparing with the code works in the desktop app." };
  const project = await allowedProject(projectId);
  if (!project) return { error: "Only owners and builders can do this." };
  const checked = checkFolder(folder, project.repo);
  if (!checked.ok) return { error: checked.error };
  rememberFolder(project.id, checked.folder);
  return { folder: checked.folder };
}

export async function startSpecAnalysis(projectId: string, spec: SpecImportInput, agent: AnalysisAgent): Promise<{ jobId: string } | { error: string }> {
  if (isDemo(projectId)) {
    const jobId = `demo-${Date.now()}`;
    demoJobs.set(jobId, { startedAt: Date.now(), content: spec.content });
    return { jobId };
  }
  if (!canSignInOrx()) return { error: "Comparing with the code works in the desktop app." };
  if (agent !== "claude" && agent !== "codex") return { error: "Pick Claude Code or Codex." };
  if (typeof spec?.content !== "string") return { error: "There's no spec to compare." };
  const project = await allowedProject(projectId);
  if (!project) return { error: "Only owners and builders can do this." };
  if (new TextEncoder().encode(spec.content).length > SPEC_MAX_BYTES) return { error: "That spec is over 512 KB." };
  const binary = findAgents()[agent];
  if (!binary) return { error: agent === "claude" ? "Claude Code isn't installed on this computer." : "Codex isn't installed on this computer." };
  const folder = projectFolder(project.id, project.repo);
  if (!folder) return { error: "Choose the project's folder first." };

  const supabase = await createClient();
  const [phases, tasks] = await Promise.all([
    supabase.from("phases").select("id, name").eq("project_id", project.id).order("order"),
    supabase.from("tasks").select("title, status, phase_id").eq("project_id", project.id).order("number"),
  ]);
  const phaseNames = new Map(((phases.data ?? []) as { id: string; name: string }[]).map((phase) => [phase.id, phase.name]));
  const board = {
    phases: [...phaseNames.values()],
    tasks: ((tasks.data ?? []) as { title: string; status: SpecTaskStatus; phase_id: string | null }[]).map((task) => ({
      title: task.title,
      status: task.status,
      phase: task.phase_id ? (phaseNames.get(task.phase_id) ?? null) : null,
    })),
  };
  const job = startJob({
    projectId: project.id,
    projectName: project.name,
    userId: project.userId,
    agent,
    binary,
    folder,
    input: analysisInput({ spec: spec.content, specPath: spec.path, board, draft: parseSpec(spec.content) }),
    spec: { source: spec.source === "repo" ? "repo" : "upload", path: spec.path ? spec.path.slice(0, 500) : null, content: spec.content },
  });
  return { jobId: job.id };
}

export interface AnalysisStatus {
  state: "running" | "done" | "failed" | "cancelled" | "gone";
  agent: AnalysisAgent | null;
  seconds: number;
  activity: string | null;
  error: string | null;
  result: { plan: SpecPlan; summary: string; done: number; inProgress: number } | null;
}

async function myJob(jobId: string) {
  const user = await getCurrentUser();
  const job = getJob(jobId);
  return user && job && job.userId === user.id ? job : null;
}

export async function specAnalysisStatus(jobId: string): Promise<AnalysisStatus> {
  if (process.env.NODE_ENV === "development" && jobId.startsWith("demo-")) return demoStatus(jobId);
  const job = await myJob(jobId);
  if (!job) return { state: "gone", agent: null, seconds: 0, activity: null, error: null, result: null };
  return {
    state: job.state,
    agent: job.agent,
    seconds: Math.round((Date.now() - job.startedAt) / 1000),
    activity: job.activity,
    error: job.error,
    result: job.result,
  };
}

export async function cancelSpecAnalysis(jobId: string): Promise<void> {
  const job = await myJob(jobId);
  if (job) cancelJob(job);
}

/** Imports the agent's plan (kept here on the server, not sent back from the page) with the spec it read. */
export async function importSpecAnalysis(jobId: string, slug: string): Promise<SpecImportResult> {
  const job = await myJob(jobId);
  if (!job || job.state !== "done" || !job.result) return { ok: false, error: "That comparison isn't available any more. Run it again." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("import_project_plan", { target_project_id: job.projectId, plan: job.result.plan, spec: job.spec });
  if (error || !data) {
    const known = error && (error.code === "P0001" || error.code === "42501");
    return { ok: false, error: known ? `${error.message}.` : "The import didn't go through. Try again." };
  }
  revalidatePath(`/p/${slug}`, "layout");
  const summary = data as { phases_added: number; phases_replaced: number; tasks_added: number; tasks_advanced: number; tasks_unchanged: number };
  return {
    ok: true,
    phasesAdded: summary.phases_added,
    phasesReplaced: summary.phases_replaced,
    tasksAdded: summary.tasks_added,
    tasksAdvanced: summary.tasks_advanced,
    tasksUnchanged: summary.tasks_unchanged,
  };
}

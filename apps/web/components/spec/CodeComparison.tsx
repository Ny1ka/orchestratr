"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { Square } from "lucide-react";
import type { AnalysisAgent } from "@orchestratr/core";
import { Command } from "@/components/setup/Command";
import { COMPARE_PROMPT } from "@/lib/agent-prompts";
import {
  type AnalysisSetup,
  type AnalysisStatus,
  cancelSpecAnalysis,
  chooseProjectFolder,
  getAnalysisSetup,
  specAnalysisStatus,
  startSpecAnalysis,
} from "@/lib/analysis-actions";
import type { SpecImportInput } from "@/lib/spec-actions";

const AGENT_NAMES: Record<AnalysisAgent, string> = { claude: "Claude Code", codex: "Codex" };

function clock(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

function shortPath(folder: string): string {
  return folder.replace(/^\/(?:Users|home)\/[^/]+/, "~");
}

/**
 * Has the person's own coding agent read the code (read-only) and say how far each part of the spec has got.
 * The answer replaces the quick reading in the preview; nothing is imported until the person presses Import.
 */
export function CodeComparison({
  projectId,
  spec,
  onDone,
}: {
  projectId: string;
  spec: SpecImportInput;
  onDone: (jobId: string, status: AnalysisStatus) => void;
}) {
  const [setup, setSetup] = useState<AnalysisSetup | null>(null);
  const [agent, setAgent] = useState<AnalysisAgent>("claude");
  const [folderDraft, setFolderDraft] = useState("");
  const [choosingFolder, setChoosingFolder] = useState(false);
  const [jobId, setJobId] = useState<string | null>(null);
  const [status, setStatus] = useState<AnalysisStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const reported = useRef<string | null>(null);

  useEffect(() => {
    let live = true;
    void getAnalysisSetup(projectId).then((found) => {
      if (!live) return;
      setSetup(found);
      if (found.available) setAgent(found.agents[0]!);
    });
    return () => {
      live = false;
    };
  }, [projectId]);

  // Ask how it's going every two seconds while it runs.
  useEffect(() => {
    if (!jobId) return;
    let live = true;
    const tick = async () => {
      const next = await specAnalysisStatus(jobId);
      if (!live) return;
      setStatus(next);
      if (next.state === "running") timer = setTimeout(tick, 2000);
      else if (next.state === "done" && reported.current !== jobId) {
        reported.current = jobId;
        onDone(jobId, next);
      }
    };
    let timer = setTimeout(tick, 600);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [jobId, onDone]);

  function start() {
    setError(null);
    startTransition(async () => {
      const started = await startSpecAnalysis(projectId, spec, agent);
      if ("error" in started) setError(started.error);
      else {
        setStatus(null);
        setJobId(started.jobId);
      }
    });
  }

  function saveFolder() {
    setError(null);
    startTransition(async () => {
      const saved = await chooseProjectFolder(projectId, folderDraft);
      if ("error" in saved) setError(saved.error);
      else {
        setSetup((current) => (current?.available ? { ...current, folder: saved.folder } : current));
        setChoosingFolder(false);
      }
    });
  }

  const fallback = (lead: string) => (
    <details className="spec-import__compare">
      <summary className="caption cursor-pointer text-muted">Mark what&rsquo;s already built, with Claude Code</summary>
      <div className="flex flex-col gap-2 pt-2">
        <p className="caption m-0 text-muted">{lead}</p>
        <Command value={COMPARE_PROMPT} prose />
      </div>
    </details>
  );

  if (!setup) return <p className="caption m-0 text-muted">Checking for Claude Code on this computer…</p>;
  if (!setup.available) {
    if (setup.reason === "not-allowed") return null;
    return fallback(
      setup.reason === "no-agent"
        ? "The quick reading goes by the spec's own ticks. To see what's actually built, install Claude Code (or Codex) and compare from here, or ask it in the project's folder:"
        : "The quick reading goes by the spec's own ticks. To see what's actually built, ask Claude Code in the project's folder:",
    );
  }

  const running = status?.state === "running" || (jobId !== null && status === null);
  const needsFolder = !setup.folder || choosingFolder;

  return (
    <div className="spec-compare">
      <div className="flex flex-col gap-1">
        <span className="title">Compare with the code</span>
        <span className="caption text-muted">
          The quick reading goes by the spec&rsquo;s own ticks. {AGENT_NAMES[agent]} can read the code (without changing anything) and mark what&rsquo;s built,
          what&rsquo;s started and what&rsquo;s next. It uses your own {AGENT_NAMES[agent]} account and takes a few minutes.
        </span>
      </div>

      {needsFolder ? (
        <div className="flex flex-col gap-2">
          <label htmlFor="project-folder" className="caption text-muted">
            {setup.folder ? "Where's the project on this computer?" : `Orchestratr couldn't find ${setup.repo ?? "the project"} on this computer. Where is it?`}
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <input
              id="project-folder"
              className="input spec-compare__folder"
              placeholder="~/Documents/GitHub/my-game"
              value={folderDraft}
              onChange={(event) => setFolderDraft(event.target.value)}
              spellCheck={false}
            />
            <button type="button" className="orx-btn" disabled={pending || folderDraft.trim() === ""} onClick={saveFolder}>
              Use this folder
            </button>
          </div>
          <span className="caption text-muted">To copy a folder&rsquo;s path: in Finder, select it and press ⌥⌘C; in File Explorer, Shift-right-click it and choose Copy as path. No copy yet? Get the code from the setup guide first.</span>
        </div>
      ) : running ? (
        <div className="spec-compare__running" role="status">
          <span className="spec-compare__pulse" aria-hidden />
          <span className="min-w-0 flex-1">
            <span className="caption">
              {AGENT_NAMES[agent]} is reading the code… <span className="orx-num text-muted">{clock(status?.seconds ?? 0)}</span>
            </span>
            {status?.activity ? <span className="caption block truncate text-muted">{status.activity}</span> : null}
          </span>
          <button
            type="button"
            className="orx-btn orx-btn--ghost"
            onClick={() => {
              if (jobId) void cancelSpecAnalysis(jobId);
              setJobId(null);
              setStatus(null);
            }}
          >
            <Square size={12} aria-hidden /> Stop
          </button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" className="orx-btn" disabled={pending} onClick={start}>
            {status?.state === "done" ? "Compare again" : "Compare with the code"}
          </button>
          {setup.agents.length > 1 ? (
            <label className="caption flex items-center gap-2 text-muted">
              with
              <select className="input spec-compare__agent" value={agent} onChange={(event) => setAgent(event.target.value as AnalysisAgent)}>
                {setup.agents.map((option) => (
                  <option key={option} value={option}>
                    {AGENT_NAMES[option]}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          <span className="caption text-muted">
            in <code className="code">{shortPath(setup.folder!)}</code>{" "}
            <button type="button" className="repo-picker__more" onClick={() => setChoosingFolder(true)}>
              Change
            </button>
          </span>
        </div>
      )}

      {status?.state === "failed" ? (
        <p role="alert" className="caption m-0 text-danger">
          The comparison didn&rsquo;t finish: {status.error}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="caption m-0 text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}

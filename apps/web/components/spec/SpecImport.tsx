"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { FileText, Upload } from "lucide-react";
import { type BoardForImport, hasEarlierReading, parseSpec, previewImport, SPEC_MAX_BYTES, type SpecPlan, TASK_STATUS_LABELS } from "@orchestratr/core";
import { CodeComparison } from "@/components/spec/CodeComparison";
import { type AnalysisStatus, importSpecAnalysis } from "@/lib/analysis-actions";
import type { ImportedSpec } from "@/lib/types";
import { findSpecFiles, importSpec, readImportedSpec, readSpecFile, type SpecFile, type SpecImportResult } from "@/lib/spec-actions";

export interface SpecImportProps {
  projectId: string;
  slug: string;
  basePath: string;
  /** The connected repository, to look for a spec in. */
  repo: string | null;
  canImport: boolean;
  spec: ImportedSpec | null;
  board: BoardForImport;
}

interface Loaded {
  source: "repo" | "upload";
  path: string | null;
  content: string;
  /** The quick reading, done here from the Markdown alone. */
  plan: SpecPlan;
}

/** A coding agent's reading, compared with the code. */
interface Compared {
  jobId: string;
  plan: SpecPlan;
  summary: string;
  done: number;
  inProgress: number;
}

const EVIDENCE = /\n*Evidence: (.+)$/;

function kb(bytes: number): string {
  return bytes < 1024 ? `${bytes} B` : `${Math.round(bytes / 1024)} KB`;
}

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

function removalLine(removed: number, kept: number, phases: string[]): string {
  const parts: string[] = [];
  if (removed > 0) parts.push(`Removes ${plural(removed, "untouched task")} from the earlier reading that this one doesn't have`);
  if (phases.length > 0) parts.push(`${parts.length > 0 ? "and" : "Removes"} the phases left empty (${phases.join(", ")})`);
  const sentence = parts.length > 0 ? ` ${parts.join(" ")}.` : " Nothing is removed.";
  return kept > 0 ? `${sentence} Keeps ${plural(kept, "earlier task")} someone has worked on.` : sentence;
}

function importedLine(spec: ImportedSpec): string {
  const from = spec.path ?? (spec.source === "agent" ? "Claude Code's reading of the spec" : "an uploaded spec");
  const when = new Date(spec.imported_at).toLocaleDateString(undefined, { month: "short", day: "numeric" });
  return `The board was last filled in from ${from} on ${when}.`;
}

/**
 * Bringing a spec into the board, like importing a calendar file: find it (in the repo, or the person's own file),
 * preview what it adds, then merge. Importing again only adds what's new and moves tasks forward.
 */
export function SpecImport({ projectId, slug, basePath, repo, canImport, spec, board }: SpecImportProps) {
  const [files, setFiles] = useState<SpecFile[] | null>(repo ? null : []);
  const [searchFailed, setSearchFailed] = useState(false);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [pasting, setPasting] = useState(false);
  const [pasted, setPasted] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<Extract<SpecImportResult, { ok: true }> | null>(null);
  const [compared, setCompared] = useState<Compared | null>(null);
  // Reading the spec again replaces what an earlier import put on the board, instead of only adding to it.
  const [replaceEarlier, setReplaceEarlier] = useState(false);
  const earlier = hasEarlierReading(board);
  const [pending, startTransition] = useTransition();
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!repo || !canImport) return;
    let live = true;
    void findSpecFiles(projectId).then((found) => {
      if (!live) return;
      setFiles(found.files);
      setSearchFailed(found.error);
    });
    return () => {
      live = false;
    };
  }, [projectId, repo, canImport]);

  const shown = compared?.plan ?? loaded?.plan ?? null;
  const replacing = earlier && replaceEarlier;
  const preview = useMemo(() => (shown ? previewImport(shown, board, { replaceEarlier: replacing }) : null), [shown, board, replacing]);
  const taskTotal = shown ? shown.phases.reduce((sum, phase) => sum + phase.tasks.length, 0) : 0;
  const onCompared = useCallback((jobId: string, status: AnalysisStatus) => {
    if (status.result) setCompared({ jobId, ...status.result });
  }, []);

  function load(source: Loaded["source"], path: string | null, content: string, again = false) {
    setResult(null);
    setCompared(null);
    setError(null);
    // The same spec (or the stored one, read again) replaces its earlier reading; another file adds to the board.
    setReplaceEarlier(earlier && (again || (path !== null && path === spec?.path)));
    // Even when the quick reading finds nothing, a coding agent can still read the spec (and the code).
    setLoaded({ source, path, content, plan: parseSpec(content) });
  }

  function close() {
    setLoaded(null);
    setCompared(null);
  }

  function pickRepoFile(path: string) {
    setError(null);
    startTransition(async () => {
      const read = await readSpecFile(projectId, path);
      if ("error" in read) setError(read.error);
      else load("repo", path, read.content);
    });
  }

  function readAgain() {
    setError(null);
    startTransition(async () => {
      const read = await readImportedSpec(projectId);
      if ("error" in read) setError(read.error);
      else load(read.source, read.path, read.content, true);
    });
  }

  function pickUpload(file: File | undefined) {
    if (!file) return;
    if (file.size > SPEC_MAX_BYTES) {
      setError("That file is over 512 KB. Import a shorter spec.");
      return;
    }
    void file.text().then((text) => load("upload", file.name, text));
  }

  function runImport() {
    if (!loaded) return;
    startTransition(async () => {
      const outcome = compared
        ? await importSpecAnalysis(compared.jobId, slug, replacing)
        : await importSpec(projectId, slug, { source: loaded.source, path: loaded.path, content: loaded.content }, replacing);
      if (outcome.ok) {
        setResult(outcome);
        close();
        setPasting(false);
        setPasted("");
      } else setError(outcome.error);
    });
  }

  if (!canImport) {
    return (
      <div className="flex flex-col gap-2">
        <p className="body m-0 text-muted">{spec ? importedLine(spec) : "No spec has been imported yet."} Owners and builders can import one.</p>
      </div>
    );
  }

  return (
    <div className="spec-import">
      {spec && !result && !loaded ? (
        <p className="caption m-0 text-muted">
          {importedLine(spec)} Importing again adds what&rsquo;s new.{" "}
          {earlier ? (
            <>
              <button type="button" className="repo-picker__more" disabled={pending} onClick={readAgain}>
                Read it again
              </button>{" "}
              to sort the board out with the latest reading.
            </>
          ) : null}
        </p>
      ) : null}

      {result ? (
        <div role="status" className="spec-import__result">
          <p className="body m-0">
            Imported: {plural(result.phasesAdded, "new phase")} and {plural(result.tasksAdded, "new task")}
            {result.tasksAdvanced > 0 ? `, ${result.tasksAdvanced} moved forward` : ""}
            {result.tasksMoved > 0 ? `, ${result.tasksMoved} moved to another phase` : ""}
            {result.tasksRemoved > 0 ? `, ${result.tasksRemoved} from the earlier reading removed` : ""}
            {result.phasesRemoved > 0 ? `, ${plural(result.phasesRemoved, "empty phase")} removed` : ""}
            {result.tasksUnchanged > 0 ? `, ${result.tasksUnchanged} already up to date` : ""}.
          </p>
          <Link href={`${basePath}/board`} className="orx-btn orx-btn--primary self-start">
            Open the board
          </Link>
        </div>
      ) : null}

      {loaded && shown && preview ? (
        <div className="spec-import__preview" aria-label="Import preview">
          <div className="flex items-center gap-2">
            <FileText size={16} aria-hidden className="text-muted" />
            <span className="title min-w-0 flex-1 truncate">{loaded.path ?? "Pasted spec"}</span>
            <span className="caption text-muted orx-num">
              {plural(shown.phases.length, "phase")}, {plural(taskTotal, "task")}
            </span>
          </div>
          {compared ? (
            <div className="spec-compare__summary">
              <span className="caption">
                Compared with the code: {compared.done} built, {compared.inProgress} started.{" "}
                <button type="button" className="repo-picker__more" onClick={() => setCompared(null)}>
                  Use the quick reading instead
                </button>
              </span>
              {compared.summary ? <span className="caption text-muted">{compared.summary}</span> : null}
            </div>
          ) : null}
          {shown.phases.length > 0 ? (
            <ol className="spec-import__phases">
              {shown.phases.map((phase) => {
                const done = phase.tasks.filter((task) => task.status === "done").length;
                return (
                  <li key={phase.key}>
                    <details>
                      <summary className="spec-import__phase">
                        <span className="min-w-0 flex-1 truncate">{phase.name}</span>
                        <span className="caption text-muted orx-num">
                          {done > 0 ? `${done} of ${phase.tasks.length} done` : plural(phase.tasks.length, "task")}
                        </span>
                      </summary>
                      <ul className="spec-import__tasks">
                        {phase.tasks.map((task) => {
                          const evidence = EVIDENCE.exec(task.description)?.[1];
                          return (
                            <li key={task.key}>
                              <span className="min-w-0 flex-1">
                                {task.title}
                                {evidence ? <span className="spec-import__evidence">{evidence}</span> : null}
                              </span>
                              <span className={`orx-pill ${task.status === "done" ? "orx-pill--sync" : task.status === "backlog" ? "orx-pill--neutral" : "orx-pill--review"}`}>
                                {TASK_STATUS_LABELS[task.status]}
                              </span>
                            </li>
                          );
                        })}
                      </ul>
                    </details>
                  </li>
                );
              })}
            </ol>
          ) : (
            <p className="caption m-0 text-muted">The quick reading found no phases or tasks in this file. Compare it with the code to have a coding agent read it.</p>
          )}
          {shown.phases.length > 0 ? (
            <p className="caption m-0 text-muted">
              Adds {plural(preview.phasesAdded, "phase")} and {plural(preview.tasksAdded, "task")}
              {preview.tasksAdvanced > 0 ? `, moves ${preview.tasksAdvanced} forward` : ""}
              {replacing && preview.tasksMoved > 0 ? `, moves ${preview.tasksMoved} to another phase` : ""}
              {preview.tasksUnchanged > 0 ? `, leaves ${preview.tasksUnchanged} as they are` : ""}.
              {preview.phasesReplaced.length > 0 ? ` Replaces the empty starter phases (${preview.phasesReplaced.join(", ")}).` : ""}
              {replacing
                ? removalLine(preview.tasksRemoved, preview.tasksKept, preview.phasesRemoved)
                : " Nothing on the board is deleted."}
            </p>
          ) : null}
          {earlier && shown.phases.length > 0 ? (
            <label className="spec-import__replace caption">
              <input type="checkbox" checked={replaceEarlier} onChange={(event) => setReplaceEarlier(event.target.checked)} />
              <span>
                Replace the earlier reading: its tasks move to where this one puts them, and the ones it no longer has go, unless someone has
                worked on them. Tasks you added by hand stay as they are.
              </span>
            </label>
          ) : null}
          <CodeComparison projectId={projectId} spec={{ source: loaded.source, path: loaded.path, content: loaded.content }} onDone={onCompared} />
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" className="orx-btn orx-btn--primary" disabled={pending || shown.phases.length === 0} onClick={runImport}>
              {pending ? "Importing…" : compared ? "Import the compared plan" : "Import into the board"}
            </button>
            <button type="button" className="orx-btn orx-btn--ghost" disabled={pending} onClick={close}>
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          {repo ? (
            files === null ? (
              <p className="caption m-0 text-muted">Looking for a spec in {repo}…</p>
            ) : files.length > 0 ? (
              <div className="flex flex-col gap-2">
                <p className="body m-0 text-muted">Found in {repo}:</p>
                <ul className="repo-picker m-0 list-none p-0">
                  {files.map((file) => (
                    <li key={file.path}>
                      <button type="button" className="repo-picker__option spec-import__file" disabled={pending} onClick={() => pickRepoFile(file.path)}>
                        <FileText size={14} aria-hidden className="text-muted" />
                        <span className="repo-picker__name">{file.path}</span>
                        <span className="caption text-muted orx-num">{kb(file.size)}</span>
                        <span className="caption text-text">Preview</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ) : (
              <p className="body m-0 text-muted">
                {searchFailed
                  ? `Orchestratr couldn't look through ${repo} just now. Add the spec yourself instead.`
                  : `There's no spec in ${repo} yet (a master prompt, SPEC.md, PRD or roadmap). Add yours: it stays in Orchestratr, not the repo.`}
              </p>
            )
          ) : (
            <p className="body m-0 text-muted">Add the spec you&rsquo;re building to: a master prompt, PRD or roadmap in Markdown.</p>
          )}

          <div className="flex flex-wrap items-center gap-3">
            <button type="button" className="orx-btn" disabled={pending} onClick={() => fileInput.current?.click()}>
              <Upload size={14} aria-hidden /> Upload a .md file
            </button>
            <button type="button" className="orx-btn orx-btn--ghost" disabled={pending} onClick={() => setPasting((value) => !value)} aria-expanded={pasting}>
              Paste it instead
            </button>
            <input
              ref={fileInput}
              type="file"
              accept=".md,.markdown,.mdx,.txt,text/markdown,text/plain"
              hidden
              onChange={(event) => {
                pickUpload(event.target.files?.[0]);
                event.target.value = "";
              }}
            />
          </div>
          {pasting ? (
            <div className="flex flex-col gap-2">
              <label htmlFor="spec-paste" className="caption text-muted">
                The spec, in Markdown
              </label>
              <textarea id="spec-paste" className="input spec-import__paste" rows={8} value={pasted} onChange={(event) => setPasted(event.target.value)} />
              <button type="button" className="orx-btn self-start" disabled={pasted.trim() === ""} onClick={() => load("upload", null, pasted)}>
                Preview
              </button>
            </div>
          ) : null}
        </div>
      )}

      {error ? (
        <p role="alert" className="caption m-0 text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}

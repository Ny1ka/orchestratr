import { describe, expect, it } from "vitest";
import {
  ANALYSIS_SCHEMA,
  analysisInput,
  claudeActivity,
  claudeAnalysisArgs,
  claudeAnswer,
  codexAnalysisArgs,
  parseSpec,
  readAnalysis,
  remoteMatchesRepo,
} from "../src";

describe("comparing a spec with the code", () => {
  it("turns the agent's answer into a plan, with evidence in the descriptions and its statuses kept", () => {
    const result = readAnalysis({
      summary: "Driving works; nothing for races yet.",
      phases: [
        {
          name: "Stage 0: Driving lab",
          tasks: [
            { title: "Car handling; drift on release", description: "Steering responds instantly.", status: "done", evidence: ["src/Car/Handling.luau", "src/Car/Drift.luau"] },
            { title: "Chase camera", description: "", status: "in_progress", evidence: ["src/Client/Camera.luau"] },
          ],
        },
        { name: "Stage 1: Race slice", tasks: [{ title: "Lap timer", description: "Times each lap.", status: "ready", evidence: [] }, { title: "", description: "", status: "done", evidence: [] }] },
        { name: "Empty", tasks: [] },
      ],
    });
    if ("error" in result) throw new Error(result.error);
    expect(result).toMatchObject({ summary: "Driving works; nothing for races yet.", done: 1, inProgress: 1 });
    expect(result.plan.phases.map((phase) => [phase.name, phase.tasks.map((task) => `${task.status}: ${task.title}`)])).toEqual([
      ["Stage 0: Driving lab", ["done: Car handling; drift on release", "in_progress: Chase camera"]],
      ["Stage 1: Race slice", ["ready: Lap timer"]],
    ]);
    expect(result.plan.phases[0]!.tasks[0]!.description).toBe("Steering responds instantly.\n\nEvidence: src/Car/Handling.luau, src/Car/Drift.luau");
  });

  it("refuses answers that aren't plans", () => {
    expect(readAnalysis(null)).toEqual({ error: expect.any(String) });
    expect(readAnalysis({ phases: [{ name: "A", tasks: [] }] })).toEqual({ error: expect.any(String) });
  });

  it("gives the agent the spec, the board and the automatic reading", () => {
    const input = analysisInput({
      spec: "## Phase 1\n- Lap timer",
      specPath: "docs/SPEC.md",
      board: { phases: ["Prototype"], tasks: [{ title: "Lap timer", status: "ready", phase: "Prototype" }] },
      draft: parseSpec("## Phase 1\n- Lap timer"),
    });
    expect(input).toContain('<spec path="docs/SPEC.md">');
    expect(input).toContain("- [ready] Lap timer (Prototype)");
    expect(input).toContain("Phase 1\n- Lap timer");
  });

  it("runs Claude Code read-only, with no MCP servers, held to the schema", () => {
    const args = claudeAnalysisArgs();
    expect(args[0]).toBe("-p");
    // The prompt goes in on stdin (a command line can't carry its line breaks on Windows).
    expect(args.join(" ")).not.toContain("Only read");
    expect(args).toEqual(expect.arrayContaining(["--permission-mode", "dontAsk", "--strict-mcp-config", "--tools", "Read,Glob,Grep,Bash"]));
    // Only git's read commands are pre-allowed; reads stay inside the folder.
    expect(args[args.indexOf("--allowedTools") + 1]).not.toMatch(/Edit|Write|Read|Glob|Grep|Bash\(\*|Bash,/);
    expect(JSON.parse(args[args.indexOf("--json-schema") + 1]!)).toEqual(ANALYSIS_SCHEMA);
    expect(codexAnalysisArgs("/code/skyrun", "/tmp/schema.json", "/tmp/answer.json")).toEqual(
      expect.arrayContaining(["-s", "read-only", "-C", "/code/skyrun", "--output-schema", "/tmp/schema.json", "-o", "/tmp/answer.json"]),
    );
  });

  it("reads Claude Code's stream: what it's doing, and its final answer", () => {
    expect(claudeActivity({ type: "assistant", message: { content: [{ type: "tool_use", name: "Read", input: { file_path: "/code/skyrun/src/Car/Handling.luau" } }] } })).toBe("Reading Car/Handling.luau");
    expect(claudeActivity({ type: "user" })).toBeNull();
    const starts = (content_block: object) => ({ type: "stream_event", event: { type: "content_block_start", index: 0, content_block } });
    expect(claudeActivity(starts({ type: "tool_use", name: "StructuredOutput", input: {} }))).toBe("Writing up what it found");
    expect(claudeActivity(starts({ type: "text", text: "" }))).toBeNull();
    expect(claudeActivity({ type: "stream_event", event: { type: "content_block_delta" } })).toBeNull();
    expect(claudeAnswer({ type: "result", is_error: false, structured_output: { phases: [] } })).toEqual({ answer: { phases: [] } });
    expect(claudeAnswer({ type: "result", is_error: true, result: "Not logged in" })).toEqual({ error: "Not logged in" });
    expect(claudeAnswer({ type: "assistant" })).toBeNull();
  });

  it("matches a clone to its GitHub repository in any remote form", () => {
    const config = (url: string) => `[core]\n\tbare = false\n[remote "origin"]\n\turl = ${url}\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n`;
    expect(remoteMatchesRepo(config("https://github.com/Ny1ka/Skyrun.git"), "ny1ka/skyrun")).toBe(true);
    expect(remoteMatchesRepo(config("git@github.com:ny1ka/skyrun.git"), "Ny1ka/skyrun")).toBe(true);
    expect(remoteMatchesRepo(config("ssh://git@github.com/ny1ka/skyrun"), "ny1ka/skyrun")).toBe(true);
    expect(remoteMatchesRepo(config("https://github.com/ny1ka/skyrun-old.git"), "ny1ka/skyrun")).toBe(false);
    expect(remoteMatchesRepo(config("https://gitlab.com/ny1ka/skyrun.git"), "ny1ka/skyrun")).toBe(false);
  });
});

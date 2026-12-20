import { describe, expect, it } from "vitest";
import {
  adjacentStatus,
  claimHealth,
  describeEvent,
  formatDuration,
  formatRelativeTime,
  moveBoardFocus,
  orderBetween,
  sortClaims,
  worstHealth,
} from "../src/index";

const NOW = new Date("2026-12-19T12:00:00Z");
const ago = (ms: number) => new Date(NOW.getTime() - ms);
const MIN = 60_000;
const HOUR = 60 * MIN;

describe("claim health", () => {
  it("prefers conflict and overlap over staleness", () => {
    expect(claimHealth("conflict", ago(30 * HOUR), NOW)).toBe("conflict");
    expect(claimHealth("overlap", ago(1 * MIN), NOW)).toBe("overlap");
  });

  it("marks quiet claims stale after 24 hours", () => {
    expect(claimHealth("clean", ago(24 * HOUR), NOW)).toBe("stale");
    expect(claimHealth("clean", ago(23 * HOUR), NOW)).toBe("clean");
    expect(claimHealth(null, ago(MIN), NOW)).toBe("unknown");
  });

  it("rolls up to the worst state", () => {
    expect(worstHealth([])).toBe("clean");
    expect(worstHealth(["clean", "overlap", "stale"])).toBe("overlap");
    expect(worstHealth(["clean", "conflict", "overlap"])).toBe("conflict");
  });

  it("sorts worst first, then longest running", () => {
    const sorted = sortClaims([
      { id: "a", health: "clean" as const, startedAt: ago(5 * HOUR) },
      { id: "b", health: "overlap" as const, startedAt: ago(1 * HOUR) },
      { id: "c", health: "overlap" as const, startedAt: ago(2 * HOUR) },
      { id: "d", health: "conflict" as const, startedAt: ago(MIN) },
    ]);
    expect(sorted.map((claim) => claim.id)).toEqual(["d", "c", "b", "a"]);
  });
});

describe("time formatting", () => {
  it("formats durations", () => {
    expect(formatDuration(38 * MIN)).toBe("38m");
    expect(formatDuration(65 * MIN)).toBe("1h 05m");
    expect(formatDuration(0)).toBe("1m");
    expect(formatDuration(52 * HOUR)).toBe("2d 4h");
  });

  it("formats relative times", () => {
    expect(formatRelativeTime(ago(10_000), NOW)).toBe("now");
    expect(formatRelativeTime(ago(4 * MIN), NOW)).toBe("4m");
    expect(formatRelativeTime(ago(2 * HOUR), NOW)).toBe("2h");
    expect(formatRelativeTime(ago(3 * 24 * HOUR), NOW)).toBe("3d");
    expect(formatRelativeTime(ago(9 * 24 * HOUR), NOW)).toMatch(/^Dec \d+$/);
  });
});

describe("activity lines", () => {
  it("names the person and puts machine strings in code", () => {
    expect(describeEvent({ type: "merged", actorName: "AK", payload: { branch: "orx/45-ammo-pickups" } })).toEqual({
      tone: "merge",
      segments: [{ text: "AK merged " }, { code: "orx/45-ammo-pickups" }],
    });
    expect(describeEvent({ type: "sync_overlap", actorName: null, payload: { area: "Shared/Combat" } }).segments).toEqual([
      { text: "Overlap in " },
      { code: "Shared/Combat" },
    ]);
    expect(describeEvent({ type: "task_moved", actorName: "Nia", payload: { title: "Spectator camera", to: "in_review" } }).segments).toEqual([
      { text: "Nia moved Spectator camera to In review" },
    ]);
  });

  it("falls back for unknown events", () => {
    expect(describeEvent({ type: "something_new", actorName: null, payload: {} }).tone).toBe("neutral");
  });
});

describe("board helpers", () => {
  it("orders between neighbours", () => {
    expect(orderBetween(null, null)).toBe(1);
    expect(orderBetween(null, 4)).toBe(3);
    expect(orderBetween(4, null)).toBe(5);
    expect(orderBetween(1, 2)).toBe(1.5);
  });

  it("moves focus with arrows, skipping empty columns and clamping rows", () => {
    const lengths = [3, 0, 1, 5, 2];
    expect(moveBoardFocus(lengths, { column: 0, row: 2 }, "right")).toEqual({ column: 2, row: 0 });
    expect(moveBoardFocus(lengths, { column: 3, row: 4 }, "left")).toEqual({ column: 2, row: 0 });
    expect(moveBoardFocus(lengths, { column: 4, row: 1 }, "right")).toEqual({ column: 4, row: 1 });
    expect(moveBoardFocus(lengths, { column: 0, row: 0 }, "up")).toEqual({ column: 0, row: 0 });
    expect(moveBoardFocus(lengths, { column: 0, row: 2 }, "down")).toEqual({ column: 0, row: 2 });
  });

  it("steps statuses within bounds", () => {
    expect(adjacentStatus("backlog", -1)).toBe("backlog");
    expect(adjacentStatus("ready", 1)).toBe("in_progress");
    expect(adjacentStatus("done", 1)).toBe("done");
  });
});

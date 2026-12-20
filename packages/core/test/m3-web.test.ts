import { describe, expect, it } from "vitest";
import { buildTimelineScale, calendarDateToTime, signInstallState, signWebhookBody, verifyInstallState, verifyWebhookSignature } from "../src";

describe("webhook signatures", () => {
  it("accepts GitHub's signature and rejects anything else", async () => {
    const body = JSON.stringify({ zen: "Keep it logically awesome." });
    const header = await signWebhookBody("s3cret", body);
    expect(header).toMatch(/^sha256=[0-9a-f]{64}$/);
    expect(await verifyWebhookSignature("s3cret", body, header)).toBe(true);
    expect(await verifyWebhookSignature("s3cret", `${body} `, header)).toBe(false);
    expect(await verifyWebhookSignature("other", body, header)).toBe(false);
    expect(await verifyWebhookSignature("s3cret", body, null)).toBe(false);
    expect(await verifyWebhookSignature("", body, header)).toBe(false);
  });
});

describe("install state", () => {
  const state = { projectId: "p-1", userId: "u-1", expiresAt: 2_000 };

  it("round-trips and expires", async () => {
    const token = await signInstallState("key", state);
    expect(await verifyInstallState("key", token, 1_000)).toEqual(state);
    expect(await verifyInstallState("key", token, 3_000)).toBeNull();
  });

  it("carries the installation id once known", async () => {
    const token = await signInstallState("key", { ...state, installationId: 4242 });
    expect(await verifyInstallState("key", token, 1_000)).toEqual({ ...state, installationId: 4242 });
  });

  it("rejects tampering and the wrong key", async () => {
    const token = await signInstallState("key", state);
    const [payload, signature] = token.split(".");
    const forged = btoa(JSON.stringify({ p: "someone-elses", u: "u-1", e: 2_000 })).replace(/=+$/, "");
    expect(await verifyInstallState("key", `${forged}.${signature}`, 1_000)).toBeNull();
    expect(await verifyInstallState("other", token, 1_000)).toBeNull();
    expect(await verifyInstallState("key", `${payload}`, 1_000)).toBeNull();
    expect(await verifyInstallState("key", null, 1_000)).toBeNull();
  });
});

describe("timeline scale", () => {
  const now = calendarDateToTime("2026-12-20");
  const phases = [
    { id: "a", name: "Prototype", status: "done" as const, targetDate: "2026-11-30" },
    { id: "b", name: "Core gameplay", status: "current" as const, targetDate: "2027-01-10" },
    { id: "c", name: "Launch", status: "upcoming" as const, targetDate: null },
  ];

  it("lays phases back to back, to scale, with today inside", () => {
    const scale = buildTimelineScale(phases, [calendarDateToTime("2026-12-11")], now);
    const [prototype, core, launch] = scale.phases;
    expect(prototype!.end).toBe(calendarDateToTime("2026-11-30"));
    expect(core!.start).toBe(prototype!.end);
    expect(core!.end).toBe(calendarDateToTime("2027-01-10"));
    expect(launch).toMatchObject({ open: true, start: core!.end });
    expect(scale.today).toBeGreaterThan(core!.left);
    expect(scale.today).toBeLessThan(core!.left + core!.width);
    expect(scale.at(scale.start)).toBe(0);
    expect(scale.at(scale.end + 1e9)).toBe(100);
  });

  it("puts a tick at each month start and names January with its year", () => {
    const scale = buildTimelineScale(phases, [], now);
    expect(scale.ticks.map((tick) => tick.label)).toEqual(["Dec", "Jan 2027"]);
    for (const tick of scale.ticks) expect(new Date(tick.time).getUTCDate()).toBe(1);
  });

  it("copes with no phases and no history", () => {
    const scale = buildTimelineScale([], [], now);
    expect(scale.phases).toEqual([]);
    expect(scale.today).toBeGreaterThan(50);
  });
});

describe("asset areas and area globs", async () => {
  const { assetArea, isValidAssetName, parseAreaGlobs } = await import("../src");

  it("names an exclusive area per asset", () => {
    expect(assetArea("Map")).toEqual({ name: "Assets/Map", globs: ["assets/Map.rbxm", "assets/Map.rbxmx", "assets/Map/**"], exclusive: true });
    expect(isValidAssetName("Lobby_2")).toBe(true);
    expect(isValidAssetName("../etc")).toBe(false);
    expect(isValidAssetName("")).toBe(false);
  });

  it("parses globs one per line or comma-separated and refuses escapes", () => {
    expect(parseAreaGlobs("src/Round/**\n ./src/Shared/Round.luau, src/Round/**")).toEqual(["src/Round/**", "src/Shared/Round.luau"]);
    expect(parseAreaGlobs("/etc/**")).toBeNull();
    expect(parseAreaGlobs("src/../secrets/**")).toBeNull();
    expect(parseAreaGlobs("  \n ")).toBeNull();
  });
});

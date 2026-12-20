import { describe, expect, it } from "vitest";
import { DELETION_WAIT_DAYS, deletionProgress, describeEvent, leaveBlocker, type DeletionMember } from "../src";

const MEMBERS: DeletionMember[] = [
  { id: "b1", name: "Aidan", role: "builder" },
  { id: "o2", name: "Noor", role: "owner" },
  { id: "o1", name: "Nia", role: "owner" },
  { id: "v1", name: "Vic", role: "viewer" },
];

describe("deletionProgress", () => {
  const requestedAt = new Date("2026-12-20T12:00:00Z");

  it("lists owners and builders, the person who asked first, and who is still waited on", () => {
    const progress = deletionProgress({ requestedAt, requestedBy: "o1", members: MEMBERS, approvals: new Set(["o1"]), me: "b1" });
    expect(progress.voters.map((voter) => voter.name)).toEqual(["Nia", "Noor", "Aidan"]);
    expect(progress.ownersWaiting.map((voter) => voter.name)).toEqual(["Noor"]);
    expect(progress.buildersWaiting.map((voter) => voter.name)).toEqual(["Aidan"]);
    expect(progress.deadline.toISOString()).toBe(new Date(requestedAt.getTime() + DELETION_WAIT_DAYS * 86_400_000).toISOString());
    expect(progress.canVote).toBe(true);
  });

  it("gives viewers and people who already approved nothing to do", () => {
    expect(deletionProgress({ requestedAt, requestedBy: "o1", members: MEMBERS, approvals: new Set(["o1"]), me: "v1" }).canVote).toBe(false);
    expect(deletionProgress({ requestedAt, requestedBy: "o1", members: MEMBERS, approvals: new Set(["o1"]), me: "o1" }).canVote).toBe(false);
  });
});

describe("leaveBlocker", () => {
  it("keeps the last owner and the only member", () => {
    expect(leaveBlocker("owner", 1, 1)).toBe("only-member");
    expect(leaveBlocker("owner", 3, 1)).toBe("last-owner");
    expect(leaveBlocker("owner", 3, 2)).toBeNull();
    expect(leaveBlocker("builder", 3, 1)).toBeNull();
  });
});

describe("deletion activity", () => {
  it("describes each step in plain words", () => {
    const line = (type: string) => describeEvent({ type, actorName: "Nia", payload: {} }).segments.map((s) => ("text" in s ? s.text : s.code)).join("");
    expect(line("deletion_requested")).toBe("Nia asked to delete the project");
    expect(line("deletion_objected")).toBe("Nia chose to keep the project, so it won't be deleted");
    expect(line("project_restored")).toBe("Nia restored the project from the trash");
    expect(line("member_left")).toBe("Nia left the project");
  });
});

import { describe, expect, it } from "vitest";
import { INVITE_EXPIRY_CHOICES, inviteExpiresAt, inviteNeverExpires } from "../src";

describe("invite expiry", () => {
  const from = new Date("2026-12-20T12:00:00Z");

  it("turns each choice into what's stored, with never as Postgres infinity", () => {
    expect(INVITE_EXPIRY_CHOICES).toEqual(["1", "7", "30", "never"]);
    expect(inviteExpiresAt("7", from)).toBe("2026-12-27T12:00:00.000Z");
    expect(inviteExpiresAt("never", from)).toBe("infinity");
    expect(inviteExpiresAt("365", from)).toBeNull();
    expect(inviteExpiresAt("", from)).toBeNull();
  });

  it("recognises a never-expiring invite as the database returns it", () => {
    expect(inviteNeverExpires("infinity")).toBe(true);
    expect(inviteNeverExpires("2026-12-27T12:00:00+00:00")).toBe(false);
  });
});

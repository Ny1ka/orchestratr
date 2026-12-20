import { describe, expect, it } from "vitest";
import { BROWSER_SIGNIN_TTL_MS, BrowserSignIns, dashboardOrigin, isAuthCode, isBrowserSignInId, isOwnRequest, newBrowserSignInId } from "../src";

const CODE = "4f1c2b0e-9a8d-4c3b-a2f1-0e9d8c7b6a5f";

describe("browser sign-in handoff", () => {
  it("makes unguessable ids and checks shapes", () => {
    const id = newBrowserSignInId();
    expect(isBrowserSignInId(id)).toBe(true);
    expect(newBrowserSignInId()).not.toBe(id);
    expect(isBrowserSignInId("short")).toBe(false);
    expect(isBrowserSignInId(`${id}/`)).toBe(false);
    expect(isAuthCode(CODE)).toBe(true);
    expect(isAuthCode("")).toBe(false);
    expect(isAuthCode("a b<script>")).toBe(false);
  });

  it("hands the code to the window that asked, once", () => {
    const signIns = new BrowserSignIns();
    const id = newBrowserSignInId();
    expect(signIns.claim(id)).toBeNull();
    expect(signIns.deliver(id, { kind: "code", code: CODE })).toBe(true);
    expect(signIns.claim(newBrowserSignInId())).toBeNull();
    expect(signIns.claim(id)).toEqual({ kind: "code", code: CODE });
    expect(signIns.claim(id)).toBeNull();
  });

  it("keeps the first result for an id and refuses bad input", () => {
    const signIns = new BrowserSignIns();
    const id = newBrowserSignInId();
    expect(signIns.deliver(id, { kind: "failed" })).toBe(true);
    expect(signIns.deliver(id, { kind: "code", code: CODE })).toBe(false);
    expect(signIns.claim(id)).toEqual({ kind: "failed" });
    expect(signIns.deliver("not-an-id", { kind: "code", code: CODE })).toBe(false);
    expect(signIns.deliver(newBrowserSignInId(), { kind: "code", code: "bad code" })).toBe(false);
  });

  it("forgets results after ten minutes and makes room by dropping the oldest", () => {
    let now = 1_000;
    const signIns = new BrowserSignIns(() => now);
    const id = newBrowserSignInId();
    signIns.deliver(id, { kind: "code", code: CODE });
    now += BROWSER_SIGNIN_TTL_MS;
    expect(signIns.claim(id)).toBeNull();

    const ids = Array.from({ length: 51 }, () => newBrowserSignInId());
    for (const each of ids) expect(signIns.deliver(each, { kind: "code", code: CODE })).toBe(true);
    expect(signIns.claim(ids[0]!)).toBeNull();
    expect(signIns.claim(ids[50]!)).toEqual({ kind: "code", code: CODE });
  });
});

describe("dashboard origin", () => {
  // Next.js hands route handlers request.url with 127.0.0.1 rewritten to localhost.
  const url = "http://localhost:47616/auth/browser/claim";

  it("trusts the Host the window used, not request.url", () => {
    expect(dashboardOrigin(url, "127.0.0.1:47616")).toBe("http://127.0.0.1:47616");
    expect(isOwnRequest(url, "127.0.0.1:47616", "http://127.0.0.1:47616")).toBe(true);
    expect(isOwnRequest(url, "127.0.0.1:47616", null)).toBe(true);
    expect(isOwnRequest("http://localhost:3000/x", "localhost:3000", "http://localhost:3000")).toBe(true);
  });

  it("refuses other sites, other ports and non-local hosts", () => {
    expect(isOwnRequest(url, "127.0.0.1:47616", "https://evil.example")).toBe(false);
    expect(isOwnRequest(url, "127.0.0.1:47616", "http://127.0.0.1:3000")).toBe(false);
    // DNS rebinding: evil.example resolved to 127.0.0.1, so Host and Origin agree but aren't local.
    expect(isOwnRequest(url, "evil.example:47616", "http://evil.example:47616")).toBe(false);
    expect(dashboardOrigin(url, null)).toBeNull();
    expect(dashboardOrigin(url, "127.0.0.1:47616/path")).toBeNull();
    expect(dashboardOrigin(url, "user@127.0.0.1:47616")).toBeNull();
  });
});

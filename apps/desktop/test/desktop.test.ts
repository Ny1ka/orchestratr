import { describe, expect, it } from "vitest";
import { DASHBOARD_ORIGIN, deepLinkFromArgs, deepLinkPath, isBrowserSignInDone, isExternalSafe, isInAppUrl, parseAppConfig } from "../src/app-config";
import { isOwnShim, planOrxInstall } from "../src/orx-install";

const config = parseAppConfig({
  supabaseUrl: "https://abc.supabase.co/",
  supabasePublishableKey: "sb_publishable_x",
  downloadUrl: "https://github.com/o/r/releases/latest",
});

describe("app config", () => {
  it("normalizes, and refuses plain http off localhost", () => {
    expect(config.supabaseUrl).toBe("https://abc.supabase.co");
    expect(config.downloadUrl).toBe("https://github.com/o/r/releases/latest");
    expect(() => parseAppConfig({ ...config, supabaseUrl: "http://abc.supabase.co" })).toThrow(/https/);
    expect(parseAppConfig({ ...config, supabaseUrl: "http://127.0.0.1:54321" }).supabaseUrl).toBe("http://127.0.0.1:54321");
    expect(() => parseAppConfig({ ...config, downloadUrl: "http://localhost/x" })).toThrow(/downloadUrl/);
    expect(parseAppConfig({ ...config, downloadUrl: "" }).downloadUrl).toBeNull();
    expect(() => parseAppConfig({ supabaseUrl: "https://x.dev" })).toThrow(/supabasePublishableKey/);
  });

  it("keeps only the built-in dashboard in the window, everything else outside", () => {
    expect(DASHBOARD_ORIGIN).toBe("http://127.0.0.1:47616");
    expect(isInAppUrl("http://127.0.0.1:47616/p/blockstrike")).toBe(true);
    expect(isInAppUrl("http://127.0.0.1:3000/")).toBe(false);
    expect(isInAppUrl("http://localhost:47616/")).toBe(false);
    // GitHub and Supabase sign-in pages open in the person's browser, where passkeys work.
    expect(isInAppUrl("https://abc.supabase.co/auth/v1/authorize?provider=github")).toBe(false);
    expect(isInAppUrl("https://github.com/login/oauth/authorize")).toBe(false);
    expect(isInAppUrl("https://evil.example/phish")).toBe(false);
    expect(isInAppUrl("file:///etc/passwd")).toBe(false);
    expect(isInAppUrl("not a url")).toBe(false);
    expect(isBrowserSignInDone("http://127.0.0.1:47616/auth/browser/done?next=%2F")).toBe(true);
    expect(isBrowserSignInDone("http://127.0.0.1:47616/auth/callback")).toBe(false);
    expect(isBrowserSignInDone("https://evil.example/auth/browser/done")).toBe(false);
    expect(isExternalSafe("https://docs.github.com")).toBe(true);
    expect(isExternalSafe("javascript:alert(1)")).toBe(false);
    expect(isExternalSafe("file:///Applications")).toBe(false);
    expect(isExternalSafe("x-github-client://openRepo/https://github.com/ny1ka/skyrun")).toBe(true);
    expect(isExternalSafe("x-github-client://openRepo/https://evil.example/x/y")).toBe(false);
    expect(isExternalSafe("x-github-client://somethingElse/https://github.com/ny1ka/skyrun")).toBe(false);
    expect(isExternalSafe("vscode://file/etc/passwd")).toBe(false);
  });
});

describe("orchestratr:// links", () => {
  const token = "Ab3_-".repeat(8) + "xyz";

  it("opens the join page for an invite", () => {
    expect(deepLinkPath(`orchestratr://join/${token}`)).toBe(`/join/${token}`);
    expect(deepLinkPath(`orchestratr:///join/${token}`)).toBe(`/join/${token}`);
    expect(deepLinkPath(`orchestratr://join/${token}/`)).toBe(`/join/${token}`);
  });

  it("returns to Settings after linking GitHub, passing only known results", () => {
    expect(deepLinkPath("orchestratr://p/blockstrike/settings?github=connected")).toBe("/p/blockstrike/settings?github=connected");
    expect(deepLinkPath("orchestratr://p/blockstrike/setup?github=no-access")).toBe("/p/blockstrike/setup?github=no-access");
    expect(deepLinkPath("orchestratr://new?github=connected")).toBe("/new?github=connected");
    expect(deepLinkPath("orchestratr://new")).toBe("/new");
    expect(deepLinkPath("orchestratr://settings?github=connected")).toBe("/settings?github=connected");
    expect(deepLinkPath("orchestratr://p/blockstrike/settings?github=<script>")).toBe("/p/blockstrike/settings");
  });

  it("ignores everything else", () => {
    expect(deepLinkPath("orchestratr://join/short")).toBeNull();
    expect(deepLinkPath(`orchestratr://join/${token}/extra`)).toBeNull();
    expect(deepLinkPath("orchestratr://p/Blockstrike/settings")).toBeNull();
    expect(deepLinkPath("orchestratr://p/blockstrike/board")).toBeNull();
    expect(deepLinkPath("orchestratr://evil.example/join")).toBeNull();
    expect(deepLinkPath(`https://example.com/join/${token}`)).toBeNull();
    expect(deepLinkPath("not a url")).toBeNull();
  });

  it("finds the link Windows and Linux pass as an argument", () => {
    expect(deepLinkFromArgs(["/Applications/Orchestratr", "--flag", `orchestratr://join/${token}`])).toBe(`orchestratr://join/${token}`);
    expect(deepLinkFromArgs(["Orchestratr.exe"])).toBeNull();
  });
});

describe("orx command install", () => {
  const base = {
    home: "/Users/nia",
    localAppData: undefined,
    executable: "/Applications/Orchestratr.app/Contents/MacOS/Orchestratr",
    orxScript: "/Applications/Orchestratr.app/Contents/Resources/orx/orx.mjs",
    supabaseUrl: "https://abc.supabase.co",
    supabasePublishableKey: "sb_publishable_x",
  };

  it("writes a POSIX shim that runs the bundled orx on the app's Node", () => {
    const plan = planOrxInstall({ ...base, platform: "darwin", pathVariable: "/usr/bin:/bin" });
    expect(plan.shimPath).toBe("/Users/nia/.local/bin/orx");
    expect(plan.onPath).toBe(false);
    expect(plan.shim).toContain("ELECTRON_RUN_AS_NODE=1 exec '/Applications/Orchestratr.app/Contents/MacOS/Orchestratr' '/Applications/Orchestratr.app/Contents/Resources/orx/orx.mjs' \"$@\"");
    expect(plan.shim).toContain('ORX_SUPABASE_URL="${ORX_SUPABASE_URL:-https://abc.supabase.co}"');
    expect(isOwnShim(plan.shim)).toBe(true);
    expect(isOwnShim("#!/bin/sh\nexec node ~/orx.js\n")).toBe(false);
    expect(planOrxInstall({ ...base, platform: "darwin", pathVariable: "/usr/bin:/Users/nia/.local/bin/" }).onPath).toBe(true);
  });

  it("quotes paths with spaces and apostrophes", () => {
    const plan = planOrxInstall({ ...base, platform: "linux", executable: "/opt/Nia's Apps/orchestratr", pathVariable: "" });
    expect(plan.shim).toContain(`'/opt/Nia'\\''s Apps/orchestratr'`);
  });

  it("writes a Windows .cmd shim under LocalAppData", () => {
    const plan = planOrxInstall({
      ...base,
      platform: "win32",
      localAppData: "C:\\Users\\Nia\\AppData\\Local",
      executable: "C:\\Users\\Nia\\AppData\\Local\\Programs\\Orchestratr\\Orchestratr.exe",
      orxScript: "C:\\Users\\Nia\\AppData\\Local\\Programs\\Orchestratr\\resources\\orx\\orx.mjs",
      pathVariable: "C:\\Windows",
    });
    expect(plan.shimPath.endsWith("orx.cmd")).toBe(true);
    expect(plan.shim).toContain("set ELECTRON_RUN_AS_NODE=1");
    expect(plan.shim).toContain('"C:\\Users\\Nia\\AppData\\Local\\Programs\\Orchestratr\\Orchestratr.exe" "C:\\Users\\Nia\\AppData\\Local\\Programs\\Orchestratr\\resources\\orx\\orx.mjs" %*');
    expect(plan.shim.includes("\r\n")).toBe(true);
    expect(() => planOrxInstall({ ...base, platform: "win32", executable: "C:\\100%\\x.exe", pathVariable: "" })).toThrow();
  });
});

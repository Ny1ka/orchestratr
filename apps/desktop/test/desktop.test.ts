import { describe, expect, it } from "vitest";
import { isExternalSafe, isInAppUrl, parseAppConfig } from "../src/app-config";
import { isOwnShim, planOrxInstall } from "../src/orx-install";

const config = parseAppConfig({
  dashboardUrl: "https://orx.example.com/",
  supabaseUrl: "https://abc.supabase.co",
  supabasePublishableKey: "sb_publishable_x",
});

describe("app config", () => {
  it("normalizes and refuses plain http off localhost", () => {
    expect(config.dashboardUrl).toBe("https://orx.example.com");
    expect(() => parseAppConfig({ ...config, dashboardUrl: "http://orx.example.com" })).toThrow(/https/);
    expect(parseAppConfig({ ...config, dashboardUrl: "http://localhost:3000" }).dashboardUrl).toBe("http://localhost:3000");
    expect(() => parseAppConfig({ dashboardUrl: "https://x.dev" })).toThrow(/supabasePublishableKey/);
  });

  it("keeps the dashboard and sign-in hops in the window, everything else outside", () => {
    expect(isInAppUrl("https://orx.example.com/p/blockstrike", config)).toBe(true);
    expect(isInAppUrl("https://abc.supabase.co/auth/v1/authorize?provider=github", config)).toBe(true);
    expect(isInAppUrl("https://github.com/login/oauth/authorize", config)).toBe(true);
    expect(isInAppUrl("https://evil.example/phish", config)).toBe(false);
    expect(isInAppUrl("https://orx.example.com.evil.example/", config)).toBe(false);
    expect(isInAppUrl("file:///etc/passwd", config)).toBe(false);
    expect(isExternalSafe("https://docs.github.com")).toBe(true);
    expect(isExternalSafe("javascript:alert(1)")).toBe(false);
    expect(isExternalSafe("file:///Applications")).toBe(false);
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

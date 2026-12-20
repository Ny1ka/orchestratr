import { spawn } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseAppConfig } from "../src/app-config";
import { compareVersions, fileUrl, isNewer, MAC_SWAP_SCRIPT, macBundleOf, macUpdateBlocker, macZipOf, parseUpdateInfo } from "../src/updates";

// What electron-builder writes next to the Mac build (latest-mac.yml).
const LATEST_MAC = `version: 0.1.2
files:
  - url: Orchestratr-mac.zip
    sha512: q83vEjRWeJA0ZVeNaJ/ZpFL3T9YzAy+i1g0D0P6k0bWd2l8VQd3zB2Q==
    size: 221000123
  - url: Orchestratr-mac.dmg
    sha512: Zm9vYmFy
    size: 226000456
path: Orchestratr-mac.zip
sha512: q83vEjRWeJA0ZVeNaJ/ZpFL3T9YzAy+i1g0D0P6k0bWd2l8VQd3zB2Q==
releaseDate: '2026-12-21T10:00:00.000Z'
`;

describe("update feed", () => {
  it("comes from the release page, or is set outright", () => {
    const base = { supabaseUrl: "https://abc.supabase.co", supabasePublishableKey: "sb_publishable_x" };
    expect(parseAppConfig({ ...base, downloadUrl: "https://github.com/o/r/releases/latest" }).updateUrl).toBe("https://github.com/o/r/releases/latest/download");
    expect(parseAppConfig({ ...base, downloadUrl: "https://example.com/get" }).updateUrl).toBeNull();
    expect(parseAppConfig(base).updateUrl).toBeNull();
    expect(parseAppConfig({ ...base, updateUrl: "http://127.0.0.1:8123/feed/" }).updateUrl).toBe("http://127.0.0.1:8123/feed");
    expect(() => parseAppConfig({ ...base, updateUrl: "http://example.com/feed" })).toThrow(/updateUrl/);
  });

  it("reads electron-builder's latest-mac.yml and finds the zip", () => {
    const info = parseUpdateInfo(LATEST_MAC);
    expect(info.version).toBe("0.1.2");
    expect(info.files).toHaveLength(2);
    expect(macZipOf(info)).toEqual({ url: "Orchestratr-mac.zip", sha512: "q83vEjRWeJA0ZVeNaJ/ZpFL3T9YzAy+i1g0D0P6k0bWd2l8VQd3zB2Q==", size: 221000123 });
    expect(fileUrl("https://github.com/o/r/releases/latest/download", macZipOf(info))).toBe("https://github.com/o/r/releases/latest/download/Orchestratr-mac.zip");
  });

  it("refuses feeds it can't trust", () => {
    expect(() => parseUpdateInfo("version: [1]\nfiles: []")).toThrow();
    expect(() => parseUpdateInfo("version: 0.1.2\nfiles: []")).toThrow(/no files/);
    expect(() => parseUpdateInfo("version: 0.1.2\nfiles:\n  - url: x.zip\n")).toThrow(/sha512/);
    expect(() => parseUpdateInfo("version: not-a-version\nfiles:\n  - url: x.zip\n    sha512: abc\n")).toThrow(/version/);
    // A file name only: never another host or a path out of the release.
    const info = parseUpdateInfo("version: 0.1.2\nfiles:\n  - url: https://evil.example/x.zip\n    sha512: abc\n");
    expect(() => fileUrl("https://github.com/o/r/releases/latest/download", info.files[0]!)).toThrow(/file name/);
    expect(() => macZipOf(parseUpdateInfo("version: 0.1.2\nfiles:\n  - url: a.dmg\n    sha512: abc\n"))).toThrow(/zip/);
  });

  it("compares versions", () => {
    expect(isNewer("0.1.2", "0.1.1")).toBe(true);
    expect(isNewer("0.2.0", "0.10.0")).toBe(false);
    expect(isNewer("1.0.0", "0.9.9")).toBe(true);
    expect(isNewer("0.1.1", "0.1.1")).toBe(false);
    expect(isNewer("0.2.0", "0.2.0-beta.1")).toBe(true);
    expect(isNewer("0.2.0-beta.2", "0.2.0-beta.1")).toBe(true);
    expect(compareVersions("0.1.0", "0.1.1")).toBeLessThan(0);
  });
});

describe("Mac self-update", () => {
  it("finds the app bundle and when it can't be replaced in place", () => {
    expect(macBundleOf("/Applications/Orchestratr.app/Contents/MacOS/Orchestratr")).toBe("/Applications/Orchestratr.app");
    expect(macBundleOf("/Users/me/Apps/My Orchestratr.app/Contents/MacOS/Orchestratr")).toBe("/Users/me/Apps/My Orchestratr.app");
    expect(macBundleOf("/usr/local/bin/electron")).toBeNull();
    expect(macUpdateBlocker("/Applications/Orchestratr.app")).toBeNull();
    expect(macUpdateBlocker("/private/var/folders/x/T/AppTranslocation/ABC/d/Orchestratr.app")).toBe("translocated");
    expect(macUpdateBlocker("/Volumes/Orchestratr 0.1.1/Orchestratr.app")).toBe("disk-image");
  });

  it.skipIf(process.platform === "win32")("swaps the app once the old one has quit, then reopens it", async () => {
    const root = mkdtempSync(join(tmpdir(), "orx-swap-"));
    try {
      const app = join(root, "Applications", "Orchestratr.app");
      const work = join(root, "update");
      const fresh = join(work, "unpacked", "Orchestratr.app");
      mkdirSync(app, { recursive: true });
      mkdirSync(fresh, { recursive: true });
      writeFileSync(join(app, "version"), "0.1.1");
      writeFileSync(join(fresh, "version"), "0.1.2");
      const opened = join(root, "opened");

      // Stands in for the running app: the swap waits for it to exit.
      const running = spawn("sleep", ["0.4"]);
      const opener = join(root, "open.sh");
      writeFileSync(opener, `#!/bin/sh\necho "$1" > "${opened}"\n`, { mode: 0o755 });
      const status = join(root, "update-status");
      const swap = spawn("/bin/sh", ["-c", MAC_SWAP_SCRIPT, "orchestratr-update", String(running.pid), app, fresh, opener, work, status]);
      // Not swapped while the app is still running.
      await new Promise((resolve) => setTimeout(resolve, 150));
      expect(readFileSync(join(app, "version"), "utf8")).toBe("0.1.1");
      expect(await new Promise((resolve) => swap.once("exit", resolve))).toBe(0);

      expect(readFileSync(join(app, "version"), "utf8")).toBe("0.1.2");
      expect(readFileSync(opened, "utf8").trim()).toBe(app);
      expect(existsSync(work)).toBe(false);
      // The old copy is gone, not left beside it.
      expect(readdirSync(join(root, "Applications"))).toEqual(["Orchestratr.app"]);
      expect(existsSync(status)).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)("puts the old app back and says so when it can't swap", async () => {
    const root = mkdtempSync(join(tmpdir(), "orx-swap-"));
    const folder = join(root, "Applications");
    try {
      const app = join(folder, "Orchestratr.app");
      mkdirSync(app, { recursive: true });
      writeFileSync(join(app, "version"), "0.1.1");
      // Stands in for macOS refusing: the folder can't be changed.
      chmodSync(folder, 0o555);
      const status = join(root, "update-status");
      const swap = spawn("/bin/sh", ["-c", MAC_SWAP_SCRIPT, "orchestratr-update", "999999", app, join(root, "missing.app"), "true", join(root, "work"), status]);
      expect(await new Promise((resolve) => swap.once("exit", resolve))).toBe(0);
      expect(readFileSync(join(app, "version"), "utf8")).toBe("0.1.1");
      expect(readFileSync(status, "utf8").trim()).toBe("failed");
    } finally {
      chmodSync(folder, 0o755);
      rmSync(root, { recursive: true, force: true });
    }
  });
});

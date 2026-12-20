import { app, type BrowserWindow, dialog, type MessageBoxOptions, net, shell } from "electron";
import { autoUpdater } from "electron-updater";
import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { accessSync, constants, createWriteStream, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as WebReadableStream } from "node:stream/web";
import type { AppConfig } from "./app-config";
import { fileUrl, isNewer, MAC_SWAP_SCRIPT, macBundleOf, macUpdateBlocker, macZipOf, parseUpdateInfo, type UpdateFile } from "./updates";

const APP_ID = "dev.orchestratr.desktop";

interface Available {
  version: string;
  install(): Promise<void>;
}

export interface Updater {
  /** Looks for a newer release. Quiet checks (at launch) say nothing unless there is one, and never show errors. */
  check(options: { quiet: boolean }): Promise<void>;
}

function run(command: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(command, args, (error, stdout) => (error ? reject(error) : resolve(stdout.trim())));
  });
}

/** Written by the Mac swap when macOS wouldn't let it replace the app. */
function swapFailedFile(): string {
  return join(app.getPath("userData"), "update-failed");
}

/** After a Mac update that couldn't swap the app, explain once and offer the download. */
export async function reportFailedMacUpdate(config: AppConfig, window: BrowserWindow | null): Promise<void> {
  if (process.platform !== "darwin" || !existsSync(swapFailedFile())) return;
  rmSync(swapFailedFile(), { force: true });
  const options: MessageBoxOptions = {
    type: "warning",
    message: "Orchestratr couldn't replace itself",
    detail:
      "macOS didn't let the update swap the app, so you're still on the old version. Allow Orchestratr under System Settings > Privacy & Security > App Management and try Check for Updates again, or download the new version and drag it into Applications.",
    buttons: config.downloadUrl ? ["Download it", "OK"] : ["OK"],
    defaultId: config.downloadUrl ? 1 : 0,
  };
  const { response } = window ? await dialog.showMessageBox(window, options) : await dialog.showMessageBox(options);
  if (config.downloadUrl && response === 0) void shell.openExternal(config.downloadUrl);
}

export function createUpdater(config: AppConfig, getWindow: () => BrowserWindow | null): Updater {
  let busy = false;
  // A version the person said "Later" to: the launch check doesn't ask about it again.
  let declined: string | null = null;

  const show = async (options: MessageBoxOptions) => {
    const window = getWindow();
    return window ? dialog.showMessageBox(window, options) : dialog.showMessageBox(options);
  };
  const progress = (fraction: number) => getWindow()?.setProgressBar(fraction);
  const openDownloadPage = () => {
    if (config.downloadUrl) void shell.openExternal(config.downloadUrl);
  };

  async function download(url: string, file: UpdateFile, target: string): Promise<void> {
    const response = await net.fetch(url, { cache: "no-store" });
    if (!response.ok || !response.body) throw new Error(`The download failed (HTTP ${response.status}).`);
    const total = file.size ?? (Number(response.headers.get("content-length")) || 0);
    const hash = createHash("sha512");
    let received = 0;
    const count = new Transform({
      transform(chunk: Buffer, _encoding, done) {
        hash.update(chunk);
        received += chunk.length;
        if (total > 0) progress(Math.min(received / total, 1));
        done(null, chunk);
      },
    });
    await pipeline(Readable.fromWeb(response.body as unknown as WebReadableStream<Uint8Array>), count, createWriteStream(target));
    if ((file.size !== null && received !== file.size) || hash.digest("base64") !== file.sha512) {
      throw new Error("The download didn't match the release's checksum, so it wasn't installed.");
    }
  }

  /** macOS: electron-updater needs a code-signed app, so the app downloads, checks and swaps itself. */
  async function checkMac(feed: string): Promise<Available | null> {
    const response = await net.fetch(`${feed}/latest-mac.yml`, { cache: "no-store" });
    if (!response.ok) throw new Error(`The update check failed (HTTP ${response.status}).`);
    const info = parseUpdateInfo(await response.text());
    if (!isNewer(info.version, app.getVersion())) return null;
    return {
      version: info.version,
      install: async () => {
        const bundle = macBundleOf(process.execPath);
        let blocker = bundle ? macUpdateBlocker(bundle) : "unknown";
        if (bundle && !blocker) {
          try {
            accessSync(dirname(bundle), constants.W_OK);
            accessSync(bundle, constants.W_OK);
          } catch {
            blocker = "read-only";
          }
        }
        if (!bundle || blocker) {
          const { response: choice } = await show({
            type: "info",
            message: "Move Orchestratr to Applications to update it",
            detail: "This copy is running from somewhere it can't replace itself (like Downloads or the disk image). Drag Orchestratr into your Applications folder and open it from there, or download the new version yourself.",
            buttons: ["Download it", "OK"],
            defaultId: 1,
          });
          if (choice === 0) openDownloadPage();
          return;
        }

        const zip = macZipOf(info);
        const work = mkdtempSync(join(app.getPath("temp"), "orchestratr-update-"));
        try {
          const zipPath = join(work, "update.zip");
          await download(fileUrl(feed, zip), zip, zipPath);
          const unpacked = join(work, "unpacked");
          mkdirSync(unpacked);
          await run("/usr/bin/ditto", ["-x", "-k", zipPath, unpacked]);
          const apps = readdirSync(unpacked).filter((name) => name.endsWith(".app"));
          if (apps.length !== 1) throw new Error("The update didn't contain the app.");
          const fresh = join(unpacked, apps[0]!);
          const plist = join(fresh, "Contents", "Info.plist");
          const id = await run("/usr/bin/plutil", ["-extract", "CFBundleIdentifier", "raw", "-o", "-", plist]);
          const version = await run("/usr/bin/plutil", ["-extract", "CFBundleShortVersionString", "raw", "-o", "-", plist]);
          if (id !== APP_ID || version !== info.version) throw new Error("The update isn't the Orchestratr version it claimed to be.");
          rmSync(zipPath);

          rmSync(swapFailedFile(), { force: true });
          spawn("/bin/sh", ["-c", MAC_SWAP_SCRIPT, "orchestratr-update", String(process.pid), bundle, fresh, "/usr/bin/open", work, swapFailedFile()], {
            detached: true,
            stdio: "ignore",
          }).unref();
        } catch (error) {
          rmSync(work, { recursive: true, force: true });
          throw error;
        }
        app.quit();
      },
    };
  }

  /** Windows and Linux: electron-updater downloads the installer (or AppImage), checks it, installs and restarts. */
  async function checkWithElectronUpdater(feed: string): Promise<Available | null> {
    autoUpdater.setFeedURL({ provider: "generic", url: feed });
    autoUpdater.autoDownload = false;
    autoUpdater.autoInstallOnAppQuit = false;
    const result = await autoUpdater.checkForUpdates();
    if (!result?.isUpdateAvailable) return null;
    return {
      version: result.updateInfo.version,
      install: async () => {
        if (process.platform === "linux" && !process.env.APPIMAGE) {
          openDownloadPage();
          return;
        }
        const onProgress = ({ percent }: { percent: number }) => progress(percent / 100);
        autoUpdater.on("download-progress", onProgress);
        try {
          await autoUpdater.downloadUpdate();
        } finally {
          autoUpdater.off("download-progress", onProgress);
        }
        // Silent install, then open the new version.
        setImmediate(() => autoUpdater.quitAndInstall(true, true));
      },
    };
  }

  return {
    async check({ quiet }) {
      if (busy) return;
      busy = true;
      // Once the person has said "Update", problems are theirs to hear about, even from the launch check.
      let loud = !quiet;
      try {
        if (!app.isPackaged) {
          if (!quiet) await show({ type: "info", message: "Updates work in the installed app", detail: "This is a development copy of Orchestratr." });
          return;
        }
        if (!config.updateUrl) {
          if (!quiet) await show({ type: "info", message: "This copy of Orchestratr can't update itself", detail: "Download the newest version from wherever you got this one." });
          return;
        }
        const available = process.platform === "darwin" ? await checkMac(config.updateUrl) : await checkWithElectronUpdater(config.updateUrl);
        if (!available) {
          if (!quiet) await show({ type: "info", message: "Orchestratr is up to date", detail: `You have the newest version, ${app.getVersion()}.` });
          return;
        }
        if (quiet && declined === available.version) return;
        const { response } = await show({
          type: "info",
          message: `Orchestratr ${available.version} is available`,
          detail: `You have ${app.getVersion()}. Updating downloads the new version and restarts Orchestratr.`,
          buttons: ["Update and restart", "Later"],
          defaultId: 0,
          cancelId: 1,
        });
        if (response !== 0) {
          declined = available.version;
          return;
        }
        loud = true;
        await available.install();
      } catch (error) {
        if (!loud) {
          console.warn("Update check failed:", (error as Error).message);
          return;
        }
        const { response } = await show({
          type: "warning",
          message: "Orchestratr couldn't update",
          detail: `${(error as Error).message}${config.downloadUrl ? " You can download the newest version yourself." : ""}`,
          buttons: config.downloadUrl ? ["Download it", "OK"] : ["OK"],
          defaultId: config.downloadUrl ? 1 : 0,
        });
        if (config.downloadUrl && response === 0) openDownloadPage();
      } finally {
        progress(-1);
        busy = false;
      }
    },
  };
}

import { app, BrowserWindow, dialog, Menu, shell, type MenuItemConstructorOptions } from "electron";
import { execFile } from "node:child_process";
import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { APP_SCHEME, type AppConfig, DASHBOARD_ORIGIN, deepLinkFromArgs, deepLinkPath, isBrowserSignInDone, isExternalSafe, isInAppUrl, parseAppConfig } from "./app-config";
import { startDashboard } from "./dashboard-server";
import { isOwnShim, planOrxInstall, PROFILE_LINE, profileFile } from "./orx-install";
import { createUpdater, reportFailedMacUpdate, type Updater } from "./updater";

const DARK_BACKGROUND = "#0b0b0d";

function loadConfig(): AppConfig {
  const path = app.isPackaged ? join(process.resourcesPath, "app-config.json") : join(__dirname, "app-config.json");
  return parseAppConfig(JSON.parse(readFileSync(path, "utf8")));
}

function dashboardRoot(): string {
  return app.isPackaged ? join(process.resourcesPath, "dashboard") : join(__dirname, "..", "build", "dashboard");
}

function orxScriptPath(): string {
  return app.isPackaged ? join(process.resourcesPath, "orx", "orx.mjs") : join(__dirname, "..", "build", "orx", "orx.mjs");
}

function openExternal(url: string): void {
  if (isExternalSafe(url)) void shell.openExternal(url);
}

/** After signing in through the browser, the person shouldn't have to go looking for the app. */
function bringToFront(window: BrowserWindow): void {
  if (window.isMinimized()) window.restore();
  if (process.platform === "darwin") app.focus({ steal: true });
  window.show();
  window.focus();
}

function createWindow(path: string): BrowserWindow {
  const window = new BrowserWindow({
    width: 1360,
    height: 880,
    minWidth: 960,
    minHeight: 640,
    backgroundColor: DARK_BACKGROUND,
    title: "Orchestratr",
    show: false,
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false },
  });
  window.once("ready-to-show", () => window.show());
  window.webContents.setWindowOpenHandler(({ url }) => {
    openExternal(url);
    return { action: "deny" };
  });
  const keepInApp = (event: { preventDefault(): void }, url: string) => {
    if (isBrowserSignInDone(url)) bringToFront(window);
    if (isInAppUrl(url)) return;
    event.preventDefault();
    openExternal(url);
  };
  window.webContents.on("will-navigate", keepInApp);
  // Server redirects skip will-navigate; hold them to the same list.
  window.webContents.on("will-redirect", keepInApp);
  // The dashboard needs no camera, microphone, notifications or other browser permissions; only the copy buttons write to the clipboard.
  const allowed = (permission: string) => permission === "clipboard-sanitized-write";
  window.webContents.session.setPermissionRequestHandler((_contents, permission, callback) => callback(allowed(permission)));
  window.webContents.session.setPermissionCheckHandler((_contents, permission) => allowed(permission));
  window.webContents.on("did-fail-load", (_event, code, description, url) => {
    if (code === -3) return;
    void dialog.showMessageBox(window, {
      type: "warning",
      message: "Orchestratr can't reach the dashboard",
      detail: `${description} (${url}). Check your connection; the app retries when you press Retry.`,
      buttons: ["Retry", "Close"],
    }).then(({ response }) => (response === 0 ? window.loadURL(DASHBOARD_ORIGIN) : undefined));
  });
  void window.loadURL(`${DASHBOARD_ORIGIN}${path}`);
  return window;
}

function addToWindowsUserPath(binDir: string): Promise<void> {
  // Reads and writes the user's PATH through .NET, which (unlike setx) never truncates it.
  const script = `$p=[Environment]::GetEnvironmentVariable('Path','User'); if (-not (($p -split ';') -contains $env:ORX_BIN)) { [Environment]::SetEnvironmentVariable('Path', ($(if ($p) { $p.TrimEnd(';') + ';' } else { '' }) + $env:ORX_BIN), 'User') }`;
  return new Promise((resolve, reject) => {
    execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { env: { ...process.env, ORX_BIN: binDir }, windowsHide: true }, (error) =>
      error ? reject(error) : resolve(),
    );
  });
}

/** Puts an `orx` command on this machine that runs the copy bundled in the app. Asks before touching PATH. */
async function installOrxCommand(config: AppConfig, window: BrowserWindow | null, { quietIfCurrent }: { quietIfCurrent: boolean }): Promise<void> {
  const plan = planOrxInstall({
    platform: process.platform,
    home: homedir(),
    localAppData: process.env.LOCALAPPDATA,
    executable: process.execPath,
    orxScript: orxScriptPath(),
    supabaseUrl: config.supabaseUrl,
    supabasePublishableKey: config.supabasePublishableKey,
    pathVariable: process.env.PATH,
  });
  const existing = existsSync(plan.shimPath) ? readFileSync(plan.shimPath, "utf8") : null;
  if (existing !== null && !isOwnShim(existing)) {
    await dialog.showMessageBox({ type: "info", message: "You already have an orx command", detail: `${plan.shimPath} wasn't installed by this app, so it was left alone.` });
    return;
  }
  const current = existing === plan.shim;
  if (!current) {
    mkdirSync(plan.binDir, { recursive: true });
    writeFileSync(plan.shimPath, plan.shim, { mode: 0o755 });
    if (process.platform !== "win32") chmodSync(plan.shimPath, 0o755);
  }

  let pathNote = "";
  if (!plan.onPath) {
    const profile = process.platform === "win32" ? "your user PATH" : profileFile(process.platform, homedir());
    const alreadyInProfile = process.platform !== "win32" && existsSync(profile) && readFileSync(profile, "utf8").includes(PROFILE_LINE);
    const declinedFile = join(app.getPath("userData"), "orx-path-declined");
    if (!alreadyInProfile && quietIfCurrent && existsSync(declinedFile)) {
      pathNote = ` Add ${plan.binDir} to your PATH to use it.`;
    } else if (!alreadyInProfile) {
      const options = { type: "question" as const, buttons: ["Add it", "Not now"], defaultId: 0, cancelId: 1, message: `Add ${plan.binDir} to ${profile}?`, detail: "New terminals, Claude Code and Codex then find the orx command." };
      const { response } = window ? await dialog.showMessageBox(window, options) : await dialog.showMessageBox(options);
      if (response === 0) {
        if (process.platform === "win32") await addToWindowsUserPath(plan.binDir);
        else appendFileSync(profile, `\n${PROFILE_LINE}\n`);
        pathNote = " Open a new terminal to use it.";
      } else {
        writeFileSync(declinedFile, new Date().toISOString());
        pathNote = ` Add ${plan.binDir} to your PATH to use it.`;
      }
    } else {
      pathNote = " Open a new terminal to use it.";
    }
  }

  if (current && quietIfCurrent && plan.onPath) return;
  if (!current || !quietIfCurrent) {
    const message = { type: "info" as const, message: current ? "The orx command is up to date" : "The orx command is installed", detail: `${plan.shimPath}.${pathNote} In a repo, run \`orx login\`, then \`orx init\`.` };
    if (window) await dialog.showMessageBox(window, message);
    else await dialog.showMessageBox(message);
  }
}

function buildMenu(config: AppConfig, getWindow: () => BrowserWindow | null, updater: Updater): void {
  const checkForUpdates: MenuItemConstructorOptions = { label: "Check for Updates…", click: () => void updater.check({ quiet: false }) };
  const template: MenuItemConstructorOptions[] = [
    ...(process.platform === "darwin"
      ? [
          {
            label: app.name,
            submenu: [
              { role: "about" },
              checkForUpdates,
              { type: "separator" },
              { role: "services" },
              { type: "separator" },
              { role: "hide" },
              { role: "hideOthers" },
              { role: "unhide" },
              { type: "separator" },
              { role: "quit" },
            ] satisfies MenuItemConstructorOptions[],
          },
        ]
      : []),
    {
      label: "File",
      submenu: [
        { label: "Install the orx command…", click: () => void installOrxCommand(config, getWindow(), { quietIfCurrent: false }) },
        { type: "separator" },
        process.platform === "darwin" ? { role: "close" } : { role: "quit" },
      ],
    },
    { role: "editMenu" },
    { role: "viewMenu" },
    { role: "windowMenu" },
    {
      role: "help",
      submenu: [
        { label: "How Orchestratr works", click: () => openExternal("https://github.com/Ny1ka/orchestratr#readme") },
        ...(process.platform === "darwin" ? [] : [{ type: "separator" as const }, checkForUpdates]),
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  let mainWindow: BrowserWindow | null = null;
  let appConfig: AppConfig | null = null;
  let dashboardReady = false;
  // An orchestratr:// link that arrived before the window was ready (macOS sends it before or during launch).
  let pendingPath = deepLinkPath(deepLinkFromArgs(process.argv) ?? "") ?? "/";

  const openLink = (link: string | null) => {
    const path = link ? deepLinkPath(link) : null;
    if (!path) return;
    if (!dashboardReady || !appConfig) {
      pendingPath = path;
      return;
    }
    if (!mainWindow) {
      openWindow(appConfig, path);
      return;
    }
    void mainWindow.loadURL(`${DASHBOARD_ORIGIN}${path}`);
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  };

  // Windows and Linux start a second copy with the link as an argument; macOS sends open-url to this one.
  app.on("second-instance", (_event, argv) => {
    if (mainWindow?.isMinimized()) mainWindow.restore();
    mainWindow?.focus();
    openLink(deepLinkFromArgs(argv));
  });
  app.on("open-url", (event, url) => {
    event.preventDefault();
    openLink(url);
  });
  if (app.isPackaged) app.setAsDefaultProtocolClient(APP_SCHEME);

  const openWindow = (config: AppConfig, path: string) => {
    mainWindow = createWindow(path);
    mainWindow.on("closed", () => {
      mainWindow = null;
    });
  };

  let stopDashboard: () => void = () => undefined;
  app.on("will-quit", () => stopDashboard());

  app.whenReady().then(async () => {
    let config: AppConfig;
    try {
      config = loadConfig();
    } catch (error) {
      dialog.showErrorBox("Orchestratr isn't configured", `${(error as Error).message} Whoever built this app needs to set the Supabase URL and publishable key.`);
      app.quit();
      return;
    }
    try {
      stopDashboard = await startDashboard(config, { root: dashboardRoot(), logFile: join(app.getPath("userData"), "dashboard.log"), version: app.getVersion() });
    } catch (error) {
      dialog.showErrorBox("Orchestratr couldn't start", (error as Error).message);
      app.quit();
      return;
    }
    appConfig = config;
    dashboardReady = true;
    const updater = createUpdater(config, () => mainWindow);
    buildMenu(config, () => mainWindow, updater);
    openWindow(config, pendingPath);
    pendingPath = "/";
    app.on("activate", () => {
      if (!mainWindow) openWindow(config, "/");
    });
    await installOrxCommand(config, mainWindow, { quietIfCurrent: true }).catch((error: unknown) =>
      dialog.showErrorBox("Couldn't install the orx command", (error as Error).message),
    );
    await reportFailedMacUpdate(config, mainWindow);
    // Look for a newer release once the window is up; say nothing unless there is one.
    setTimeout(() => void updater.check({ quiet: true }), 5_000);
  });

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });
}

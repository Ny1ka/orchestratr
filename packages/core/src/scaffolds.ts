import type { TemplateId } from "./templates.ts";

export interface ScaffoldFile {
  path: string;
  content: string;
}

export interface ScaffoldOptions {
  projectName: string;
  slug: string;
  defaultBranch: string;
}

export interface TemplateScaffold {
  files: ScaffoldFile[];
  /** Lines `orx init` adds to .gitignore. */
  gitignore: string[];
}

/** Pinned so every teammate and CI run the same tool versions. Bump together, deliberately. */
export const ROBLOX_TOOLS = {
  rojo: "rojo-rbx/rojo@7.8.1",
  wally: "UpliftGames/wally@0.3.2",
  selene: "Kampfkarren/selene@0.33.0",
  stylua: "JohnnyMorganz/StyLua@2.7.0",
} as const;

function wallyPackageName(slug: string): string {
  const name = slug.toLowerCase().replace(/[^a-z0-9-]/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "") || "game";
  return `orchestratr/${name}`;
}

function robloxScaffold({ projectName, slug, defaultBranch }: ScaffoldOptions): TemplateScaffold {
  const project = {
    name: projectName,
    tree: {
      $className: "DataModel",
      ReplicatedStorage: {
        Shared: { $path: "src/ReplicatedStorage/Shared" },
      },
      ServerScriptService: { $path: "src/ServerScriptService" },
      StarterGui: { $path: "src/StarterGui" },
      StarterPlayer: {
        StarterPlayerScripts: { $path: "src/StarterPlayer/StarterPlayerScripts" },
      },
    },
  };

  const files: ScaffoldFile[] = [
    { path: "default.project.json", content: `${JSON.stringify(project, null, 2)}\n` },
    {
      path: "rokit.toml",
      content: [
        "# Tools for this game, pinned. `rokit install` sets them up; CI uses the same versions.",
        "[tools]",
        ...Object.entries(ROBLOX_TOOLS).map(([tool, spec]) => `${tool} = "${spec}"`),
        "",
      ].join("\n"),
    },
    {
      path: "wally.toml",
      content: [
        "[package]",
        `name = "${wallyPackageName(slug)}"`,
        'version = "0.1.0"',
        'realm = "shared"',
        'registry = "https://github.com/UpliftGames/wally-index"',
        "private = true",
        "",
        "[dependencies]",
        "",
      ].join("\n"),
    },
    { path: "selene.toml", content: 'std = "roblox"\nexclude = ["Packages/*", "ServerPackages/*", "DevPackages/*"]\n' },
    {
      path: "stylua.toml",
      content: ['column_width = 120', 'line_endings = "Unix"', 'indent_type = "Tabs"', "indent_width = 4", 'quote_style = "AutoPreferDouble"', 'call_parentheses = "Always"', ""].join("\n"),
    },
    {
      path: ".github/workflows/checks.yml",
      content: [
        "# Lint and format checks. The Orchestratr merge queue waits for these before merging a task.",
        "name: Checks",
        "on:",
        "  pull_request:",
        "  push:",
        `    branches: [${defaultBranch}]`,
        "jobs:",
        "  luau:",
        "    name: Selene and StyLua",
        "    runs-on: ubuntu-latest",
        "    steps:",
        "      - uses: actions/checkout@v4",
        "      - uses: CompeyDev/setup-rokit@v0.2.1",
        "      - name: Lint",
        "        run: selene src",
        "      - name: Format",
        "        run: stylua --check src",
        "",
      ].join("\n"),
    },
    {
      path: "src/ReplicatedStorage/Shared/Remotes.luau",
      content: [
        "--!strict",
        "-- Every RemoteEvent and RemoteFunction is created here, so their names are one contract in one file.",
        "-- Orchestratr notices when a name changes and tells every other agent.",
        'local ReplicatedStorage = game:GetService("ReplicatedStorage")',
        'local RunService = game:GetService("RunService")',
        "",
        'local FOLDER_NAME = "Remotes"',
        "",
        "local Remotes = {}",
        "",
        "function Remotes.setUp()",
        '\tassert(RunService:IsServer(), "Remotes.setUp runs on the server")',
        '\tlocal folder = Instance.new("Folder")',
        "\tfolder.Name = FOLDER_NAME",
        "",
        '\tlocal playerReady = Instance.new("RemoteEvent")',
        '\tplayerReady.Name = "PlayerReady"',
        "\tplayerReady.Parent = folder",
        "",
        "\tfolder.Parent = ReplicatedStorage",
        "end",
        "",
        "function Remotes.get(name: string): Instance",
        "\treturn ReplicatedStorage:WaitForChild(FOLDER_NAME):WaitForChild(name)",
        "end",
        "",
        "return Remotes",
        "",
      ].join("\n"),
    },
    {
      path: "src/ServerScriptService/Main.server.luau",
      content: [
        'local ReplicatedStorage = game:GetService("ReplicatedStorage")',
        "",
        "local Remotes = require(ReplicatedStorage.Shared.Remotes)",
        "",
        "Remotes.setUp()",
        "",
        'local playerReady = Remotes.get("PlayerReady") :: RemoteEvent',
        "playerReady.OnServerEvent:Connect(function(player)",
        "\tprint(`{player.Name} is ready`)",
        "end)",
        "",
      ].join("\n"),
    },
    {
      path: "src/StarterPlayer/StarterPlayerScripts/Main.client.luau",
      content: [
        'local ReplicatedStorage = game:GetService("ReplicatedStorage")',
        "",
        "local Remotes = require(ReplicatedStorage.Shared.Remotes)",
        "",
        'local playerReady = Remotes.get("PlayerReady") :: RemoteEvent',
        "playerReady:FireServer()",
        "",
      ].join("\n"),
    },
    {
      path: "src/StarterGui/Hud.client.luau",
      content: ['local Players = game:GetService("Players")', "", "print(`HUD ready for {Players.LocalPlayer.Name}`)", ""].join("\n"),
    },
    {
      path: "ROBLOX.md",
      content: `# Working on ${projectName}

Code lives in \`src/\` as \`.luau\` files that git can diff and merge. Rojo syncs them into Studio.

## Set up once

1. Install [Rokit](https://github.com/rojo-rbx/rokit), then run \`rokit install\` here. It installs the pinned Rojo, Wally, Selene and StyLua from \`rokit.toml\`.
2. \`rojo plugin install\` adds the Rojo plugin to Studio.
3. \`rojo serve\`, then open your place in Studio and click Connect in the Rojo plugin.

Studio has one Rojo plugin for every place, and it only connects to a Rojo server that speaks the same protocol: the plugin from Rojo 7.8 won't connect to a Rojo 7.4 server. If another of your games pins an older Rojo, move it to the version in \`rokit.toml\` here, or run \`rojo plugin install\` again whenever you switch between them.

Work in your task's worktree (\`orx claim <number>\`), and run \`rojo serve\` from that folder so Studio shows your branch.

## Where things go

| Folder | Becomes | Area |
| --- | --- | --- |
| \`src/ServerScriptService\` | ServerScriptService | Server |
| \`src/StarterPlayer/StarterPlayerScripts\` | StarterPlayerScripts | Client |
| \`src/ReplicatedStorage/Shared\` | ReplicatedStorage.Shared | Shared |
| \`src/StarterGui\` | StarterGui | UI |
| \`assets/\` | Models exported from Studio | Assets (one person at a time) |

\`name.server.luau\` is a Script, \`name.client.luau\` a LocalScript, and \`name.luau\` a ModuleScript.

## Contracts

RemoteEvent and RemoteFunction names, and what modules in \`Shared\` export, are contracts between people. Create remotes in \`Shared/Remotes.luau\`. Orchestratr notices when a contract changes on your branch and tells everyone else's agent.

## Packages

Add dependencies to \`wally.toml\`, run \`wally install\`, then map the folder in \`default.project.json\` under \`ReplicatedStorage\`:

\`\`\`json
"Packages": { "$path": "Packages" }
\`\`\`

Commit \`wally.toml\` and \`wally.lock\` so everyone gets the same versions. \`Packages/\` is not committed; each person runs \`wally install\`.

## Studio-only work

Builds, terrain and models made by hand in Studio can't be merged line by line. Claim them as an asset: ask an owner to add an \`Assets/<Name>\` area in Settings, claim a task in it, and export your work from Studio as \`assets/<Name>.rbxm\`. Only one person holds an asset at a time. Map it in \`default.project.json\` where it belongs, for example \`"Workspace": { "Map": { "$path": "assets/Map.rbxm" } }\`.

## Team Create

Edits made to scripts in Team Create skip git, and the next Rojo sync overwrites them. Keep scripts in these files, and use Team Create only for building.

## Checks

Every pull request runs \`selene src\` and \`stylua --check src\` (\`.github/workflows/checks.yml\`). The merge queue merges only when they pass. Run \`stylua src\` to format before you commit.
`,
    },
  ];

  return {
    files,
    gitignore: ["# Roblox", "Packages/", "ServerPackages/", "DevPackages/", "*.rbxl", "*.rbxlx", "*.rbxl.lock", "*.rbxlx.lock", "sourcemap.json"],
  };
}

/** Starter files for a new repo on this template. Empty for templates with nothing to scaffold. */
export function templateScaffold(template: TemplateId | string, options: ScaffoldOptions): TemplateScaffold {
  if (template === "roblox") return robloxScaffold(options);
  return { files: [], gitignore: [] };
}

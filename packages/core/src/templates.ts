export interface TemplateArea {
  name: string;
  globs: string[];
  exclusive: boolean;
}

export interface TemplatePhase {
  name: string;
  weight: number;
}

export interface ProjectTemplate {
  id: TemplateId;
  label: string;
  description: string;
  phases: TemplatePhase[];
  areas: TemplateArea[];
}

export const TEMPLATE_IDS = ["roblox", "blank"] as const;
export type TemplateId = (typeof TEMPLATE_IDS)[number];

const DEFAULT_PHASES: TemplatePhase[] = [
  { name: "Prototype", weight: 1 },
  { name: "Core", weight: 1 },
  { name: "Polish", weight: 1 },
  { name: "Launch", weight: 1 },
];

export const PROJECT_TEMPLATES: Record<TemplateId, ProjectTemplate> = {
  roblox: {
    id: "roblox",
    label: "Roblox",
    description: "Rojo layout with Server, Client, Shared, UI and Assets areas.",
    phases: [
      { name: "Prototype", weight: 1 },
      { name: "Core gameplay", weight: 1 },
      { name: "Polish", weight: 1 },
      { name: "Launch", weight: 1 },
    ],
    areas: [
      { name: "Server", globs: ["src/ServerScriptService/**", "src/ServerStorage/**"], exclusive: false },
      { name: "Client", globs: ["src/StarterPlayer/**"], exclusive: false },
      { name: "Shared", globs: ["src/ReplicatedStorage/Shared/**"], exclusive: false },
      { name: "UI", globs: ["src/StarterGui/**", "src/ReplicatedStorage/UI/**"], exclusive: false },
      { name: "Assets", globs: ["assets/**"], exclusive: true },
    ],
  },
  blank: {
    id: "blank",
    label: "Blank",
    description: "Four phases and no file areas. Add your own in settings.",
    phases: DEFAULT_PHASES,
    areas: [],
  },
};

export function isTemplateId(value: string): value is TemplateId {
  return (TEMPLATE_IDS as readonly string[]).includes(value);
}

const ASSET_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$/;

export function isValidAssetName(name: string): boolean {
  return ASSET_NAME_PATTERN.test(name);
}

/**
 * An exclusive area for one piece of Studio-only work (a map, a model), exported from Studio as assets/<Name>.rbxm.
 * Only one claim can hold it, and it also blocks the whole Assets area while held.
 */
export function assetArea(name: string): TemplateArea {
  return { name: `Assets/${name}`, globs: [`assets/${name}.rbxm`, `assets/${name}.rbxmx`, `assets/${name}/**`], exclusive: true };
}

const GLOB_MAX_LENGTH = 200;
const GLOBS_MAX = 20;

/** Area globs typed one per line or comma-separated. Null when any is unusable (absolute, `..`, too long). */
export function parseAreaGlobs(text: string): string[] | null {
  const globs = [...new Set(text.split(/[\n,]/).map((glob) => glob.trim().replace(/^\.\//, "")).filter(Boolean))];
  if (globs.length === 0 || globs.length > GLOBS_MAX) return null;
  const usable = globs.every(
    (glob) => glob.length <= GLOB_MAX_LENGTH && !glob.startsWith("/") && !glob.includes("\\") && !glob.split("/").includes("..") && !/^[A-Za-z]:/.test(glob),
  );
  return usable ? globs : null;
}

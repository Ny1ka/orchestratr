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

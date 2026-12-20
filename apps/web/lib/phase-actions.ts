import type { PhaseStatus } from "@orchestratr/core";

export interface PhaseActionResult {
  error: string | null;
}

export interface PhaseFields {
  name: string;
  weight: number;
  targetDate: string | null;
  status: PhaseStatus;
}

export interface PhaseActions {
  addPhase: (name: string) => Promise<PhaseActionResult>;
  updatePhase: (phaseId: string, fields: PhaseFields) => Promise<PhaseActionResult>;
  reorderPhases: (orderedIds: string[]) => Promise<PhaseActionResult>;
  deletePhase: (phaseId: string) => Promise<PhaseActionResult>;
}

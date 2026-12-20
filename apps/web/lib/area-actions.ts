export interface AreaActionResult {
  error: string | null;
}

export interface AreaFields {
  name: string;
  globs: string;
  exclusive: boolean;
}

export interface AreaActions {
  addArea: (fields: AreaFields) => Promise<AreaActionResult>;
  addAsset: (name: string) => Promise<AreaActionResult>;
  updateArea: (areaId: string, fields: AreaFields) => Promise<AreaActionResult>;
  deleteArea: (areaId: string) => Promise<AreaActionResult>;
}

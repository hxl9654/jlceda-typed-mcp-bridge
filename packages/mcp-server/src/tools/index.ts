import { isCapabilityEnabled, type CapabilityState } from "@jlceda-typed-mcp/core";
import { DESIGN_EDIT_TOOLS } from "./design-edit.js";
import { DESIGN_READ_TOOLS } from "./design-read.js";
import { HOST_FS_TOOLS } from "./host-fs.js";
import { INFO_TOOLS } from "./info.js";
import { PROJECT_TOOLS } from "./project.js";
import { SYSTEM_TOOLS } from "./system.js";
import type { RegisteredToolDef } from "./types.js";

export * from "./types.js";

export const ALL_TOOLS: readonly RegisteredToolDef[] = Object.freeze([
  ...INFO_TOOLS,
  ...DESIGN_READ_TOOLS,
  ...DESIGN_EDIT_TOOLS,
  ...PROJECT_TOOLS,
  ...HOST_FS_TOOLS,
  ...SYSTEM_TOOLS,
]);

export function getEnabledTools(capabilities: CapabilityState): RegisteredToolDef[] {
  return ALL_TOOLS.filter((tool) => isCapabilityEnabled(capabilities, tool.capability));
}

export const ADAPTER_MODES = ["cli", "ext"] as const;
export type AdapterMode = (typeof ADAPTER_MODES)[number];

export const PRESET_NAMES = ["review", "standard", "strict"] as const;
export type PresetName = (typeof PRESET_NAMES)[number];

export type CliScope = "shared" | "cli-only" | "mixed";
export type RiskLevel = "low" | "medium" | "high" | "critical";

export const CAPABILITY_IDS = [
  // Domain 0 — Read-Only Info & Diagnostics
  "info.docs",
  "info.diagnostics",
  // Domain 1 — Design Read & Inspection
  "design.read",
  // Domain 2 — Normal Design Editing
  "design.sch_edit",
  "design.pcb_edit",
  "design.project_create",
  // Domain 3 — High-Risk Design Destruction & Overwrite
  "design.sch_delete",
  "design.pcb_delete",
  "design.lib_delete",
  "design.project_delete",
  "design.project_manage",
  "design.source_import",
  "design.bom_template",
  "design.session_destroy",
  // Domain 4 — Commerce / Order Placement
  "commerce.order",
  // Domain 5 — Host Filesystem, Account & Environment
  "host.fs_read_allowlist",
  "host.fs_write_allowlist",
  "host.fs_dialog",
  "host.fs_outside",
  "host.account_env_logs",
  // Domain 6 — Editor UI, Event Loop & Extensions
  "ui.dialogs",
  "ui.editor_hooks",
  "ui.extensions",
  // Domain 7 — Escape Hatches
  "escape.network",
  "escape.ui_script",
  "escape.cli_lifecycle",
  "escape.ext_invoke",
  "escape.raw_invoke",
] as const;

export type CapabilityId = (typeof CAPABILITY_IDS)[number];

export interface CapabilityDefinition {
  readonly id: CapabilityId;
  readonly domain: 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7;
  readonly defaultEnabled: boolean;
  readonly cliScope: CliScope;
  readonly riskLevel: RiskLevel;
  readonly description: string;
}

function deepFreezeMap<T>(obj: T): T {
  if (obj && typeof obj === "object" && !Object.isFrozen(obj)) {
    Object.freeze(obj);
    for (const key of Object.keys(obj)) {
      deepFreezeMap((obj as Record<string, unknown>)[key]);
    }
  }
  return obj;
}

export const CAPABILITY_REGISTRY: Readonly<Record<CapabilityId, CapabilityDefinition>> = deepFreezeMap({
  "info.docs": {
    id: "info.docs",
    domain: 0,
    defaultEnabled: true,
    cliScope: "shared",
    riskLevel: "low",
    description: "Read-only documentation, help, and command discovery.",
  },
  "info.diagnostics": {
    id: "info.diagnostics",
    domain: 0,
    defaultEnabled: true,
    cliScope: "shared",
    riskLevel: "low",
    description: "Read-only environment diagnostics, sessions, modes, format validation, and log search.",
  },
  "design.read": {
    id: "design.read",
    domain: 1,
    defaultEnabled: true,
    cliScope: "shared",
    riskLevel: "low",
    description: "Non-mutating design inspection, netlists, DRC/DFM, screenshots, and in-memory exports.",
  },
  "design.sch_edit": {
    id: "design.sch_edit",
    domain: 2,
    defaultEnabled: true,
    cliScope: "shared",
    riskLevel: "medium",
    description: "Normal schematic editing: primitives, sources (excl. file imports), auto-layout/routing, and save.",
  },
  "design.pcb_edit": {
    id: "design.pcb_edit",
    domain: 2,
    defaultEnabled: true,
    cliScope: "shared",
    riskLevel: "medium",
    description: "Normal PCB/panel editing: primitives, layers (excl. remove), DRC rules (excl. delete/remove), 3D/ray-tracer (excl. importPackage), and save.",
  },
  "design.project_create": {
    id: "design.project_create",
    domain: 2,
    defaultEnabled: true,
    cliScope: "shared",
    riskLevel: "medium",
    description: "Create/rename projects, folders, boards, schematics, pages, PCBs, panels, and library entries; open editor views.",
  },
  "design.sch_delete": {
    id: "design.sch_delete",
    domain: 3,
    defaultEnabled: false,
    cliScope: "shared",
    riskLevel: "high",
    description: "Delete schematics or schematic pages.",
  },
  "design.pcb_delete": {
    id: "design.pcb_delete",
    domain: 3,
    defaultEnabled: false,
    cliScope: "shared",
    riskLevel: "high",
    description: "Delete PCBs, panels, PCB layers, routing, or DRC rules/groups.",
  },
  "design.lib_delete": {
    id: "design.lib_delete",
    domain: 3,
    defaultEnabled: false,
    cliScope: "shared",
    riskLevel: "high",
    description: "Delete library devices, symbols, footprints, models, CBBs, panel libraries, or classifications.",
  },
  "design.project_delete": {
    id: "design.project_delete",
    domain: 3,
    defaultEnabled: false,
    cliScope: "shared",
    riskLevel: "high",
    description: "Delete projects, folders, or boards.",
  },
  "design.project_manage": {
    id: "design.project_manage",
    domain: 3,
    defaultEnabled: false,
    cliScope: "shared",
    riskLevel: "high",
    description: "Copy/move projects or folders, change collaboration mode, toggle workspace, or keep single-board policy.",
  },
  "design.source_import": {
    id: "design.source_import",
    domain: 3,
    defaultEnabled: false,
    cliScope: "shared",
    riskLevel: "high",
    description: "Overwrite document/library sources, set netlists, or import files/changes/routing/CBBs.",
  },
  "design.bom_template": {
    id: "design.bom_template",
    domain: 3,
    defaultEnabled: false,
    cliScope: "shared",
    riskLevel: "high",
    description: "Upload or delete BOM template files.",
  },
  "design.session_destroy": {
    id: "design.session_destroy",
    domain: 3,
    defaultEnabled: false,
    cliScope: "mixed",
    riskLevel: "high",
    description: "[CLI-only session.close/session.abort] Destroy sessions or close open editor documents.",
  },
  "commerce.order": {
    id: "commerce.order",
    domain: 4,
    defaultEnabled: false,
    cliScope: "shared",
    riskLevel: "critical",
    description: "Place PCB/component/SMT/3D-shell orders or generate order URLs (all 13 order methods).",
  },
  "host.fs_read_allowlist": {
    id: "host.fs_read_allowlist",
    domain: 5,
    defaultEnabled: false,
    cliScope: "shared",
    riskLevel: "medium",
    description: "Read/enumerate host filesystem strictly inside configured allowedHostDirs.",
  },
  "host.fs_write_allowlist": {
    id: "host.fs_write_allowlist",
    domain: 5,
    defaultEnabled: false,
    cliScope: "shared",
    riskLevel: "high",
    description: "Create directories and save safe export files strictly inside configured allowedHostDirs.",
  },
  "host.fs_dialog": {
    id: "host.fs_dialog",
    domain: 5,
    defaultEnabled: false,
    cliScope: "shared",
    riskLevel: "high",
    description: "Open native host filesystem save/read dialogs.",
  },
  "host.fs_outside": {
    id: "host.fs_outside",
    domain: 5,
    defaultEnabled: false,
    cliScope: "shared",
    riskLevel: "critical",
    description: "Access host files outside allowedHostDirs or delete host files.",
  },
  "host.account_env_logs": {
    id: "host.account_env_logs",
    domain: 5,
    defaultEnabled: false,
    cliScope: "mixed",
    riskLevel: "high",
    description: "[CLI-only auth.status] Account info, log mutation/export/clear, and resetting defaults.",
  },
  "ui.dialogs": {
    id: "ui.dialogs",
    domain: 6,
    defaultEnabled: false,
    cliScope: "shared",
    riskLevel: "medium",
    description: "Interactive dialogs, message boxes, toasts, progress bars, and panel visibility.",
  },
  "ui.editor_hooks": {
    id: "ui.editor_hooks",
    domain: 6,
    defaultEnabled: false,
    cliScope: "shared",
    riskLevel: "high",
    description: "Menus, shortcuts, fonts, i18n imports, extension storage, message bus, event listeners, and timers.",
  },
  "ui.extensions": {
    id: "ui.extensions",
    domain: 6,
    defaultEnabled: false,
    cliScope: "mixed",
    riskLevel: "critical",
    description: "[CLI-only extension.*] Install/uninstall/toggle extensions, register extend libraries, or read extension files.",
  },
  "escape.network": {
    id: "escape.network",
    domain: 7,
    defaultEnabled: false,
    cliScope: "shared",
    riskLevel: "critical",
    description: "HTTP requests, WebSockets, window navigation, iframes, external API registry, and object URLs.",
  },
  "escape.ui_script": {
    id: "escape.ui_script",
    domain: 7,
    defaultEnabled: false,
    cliScope: "shared",
    riskLevel: "critical",
    description: "Design portals and injecting scripts into dialogs.",
  },
  "escape.cli_lifecycle": {
    id: "escape.cli_lifecycle",
    domain: 7,
    defaultEnabled: false,
    cliScope: "cli-only",
    riskLevel: "critical",
    description: "[CLI-only] Process and mode lifecycle: open, mode.switch, activate, stop.",
  },
  "escape.ext_invoke": {
    id: "escape.ext_invoke",
    domain: 7,
    defaultEnabled: false,
    cliScope: "cli-only",
    riskLevel: "critical",
    description: "[CLI-only] Invoke functions belonging to extensions other than `eda`.",
  },
  "escape.raw_invoke": {
    id: "escape.raw_invoke",
    domain: 7,
    defaultEnabled: false,
    cliScope: "shared",
    riskLevel: "critical",
    description: "Free JavaScript passthrough (reaches entity instance methods and host globals; static checks are NOT a sandbox).",
  },
});

const CAPABILITY_ID_SET: ReadonlySet<string> = new Set(CAPABILITY_IDS);

export function isCapabilityId(value: string): value is CapabilityId {
  return CAPABILITY_ID_SET.has(value);
}

export const PRESET_ENABLED_CAPABILITIES: Readonly<Record<PresetName, readonly CapabilityId[]>> = Object.freeze({
  review: Object.freeze(["info.docs", "info.diagnostics", "design.read"] as const),
  standard: Object.freeze([
    "info.docs",
    "info.diagnostics",
    "design.read",
    "design.sch_edit",
    "design.pcb_edit",
    "design.project_create",
  ] as const),
  strict: Object.freeze([] as const),
});

export type CapabilityOverrides = Partial<Record<CapabilityId, boolean>>;

export interface CapabilityState {
  readonly preset: PresetName;
  readonly adapterMode: AdapterMode;
  readonly flags: Readonly<Record<CapabilityId, boolean>>;
  readonly allowPreview: boolean;
}

export interface ResolveCapabilitiesOptions {
  readonly allowPreview?: boolean;
}

export function resolveCapabilities(
  preset: PresetName = "standard",
  overrides: CapabilityOverrides = {},
  adapterMode: AdapterMode = "cli",
  options: ResolveCapabilitiesOptions = {},
): CapabilityState {
  if (!Object.hasOwn(PRESET_ENABLED_CAPABILITIES, preset)) {
    throw new Error(`Unknown preset name: ${String(preset)}`);
  }
  if (!ADAPTER_MODES.includes(adapterMode)) {
    throw new Error(`Unknown adapter mode: ${String(adapterMode)}`);
  }
  const enabledSet = new Set<CapabilityId>(PRESET_ENABLED_CAPABILITIES[preset]);
  const flags = {} as Record<CapabilityId, boolean>;

  for (const id of CAPABILITY_IDS) {
    flags[id] = enabledSet.has(id);
  }

  for (const [key, value] of Object.entries(overrides)) {
    if (!isCapabilityId(key)) {
      throw new Error(`Unknown capability ID in overrides: ${key}`);
    }
    if (typeof value !== "boolean") {
      throw new Error(`Capability override for "${key}" must be boolean`);
    }
    flags[key] = value;
  }

  if (adapterMode === "ext") {
    for (const id of CAPABILITY_IDS) {
      if (CAPABILITY_REGISTRY[id].cliScope === "cli-only") {
        flags[id] = false;
      }
    }
  }

  return Object.freeze({
    preset,
    adapterMode,
    flags: Object.freeze(flags),
    allowPreview: options.allowPreview === true,
  });
}

export function isPreviewEnabled(state: CapabilityState): boolean {
  return state.allowPreview === true;
}

export function isCapabilityEnabled(state: CapabilityState, id: CapabilityId): boolean {
  if (!Object.hasOwn(CAPABILITY_REGISTRY, id) || !Object.hasOwn(state.flags, id)) {
    return false;
  }
  if (state.adapterMode === "ext" && CAPABILITY_REGISTRY[id].cliScope === "cli-only") {
    return false;
  }
  return state.flags[id] === true;
}

export function listEnabledCapabilities(state: CapabilityState): CapabilityId[] {
  return CAPABILITY_IDS.filter((id) => isCapabilityEnabled(state, id));
}

import { CAPABILITY_REGISTRY, isCapabilityEnabled, isPreviewEnabled, type CapabilityId, type CapabilityState } from "./capabilities.js";
import { assignDesignAndPcbRules } from "./catalog-method-map-design.js";
import { assignSchAndSysRules } from "./catalog-method-map-sch-sys.js";
import { PREVIEW_PRO_API_METHODS } from "./preview-methods.js";

export interface DomainSummaryEntry {
  readonly namespaces: number;
  readonly methods: number;
}

export interface EdaApiCatalogData {
  readonly schema_version: 1;
  readonly source: string;
  readonly source_version: string;
  readonly namespace_count: number;
  readonly method_count: number;
  readonly domain_summary: Readonly<Record<string, DomainSummaryEntry>>;
  readonly namespaces: Readonly<Record<string, readonly string[]>>;
}

const FORBIDDEN_KEYS: ReadonlySet<string> = new Set(["__proto__", "prototype", "constructor"]);

export interface ClassificationEntry {
  readonly capability: CapabilityId;
  readonly cliOnly: boolean;
}

function deepFreezeRec<T>(obj: T): T {
  if (obj && typeof obj === "object" && !Object.isFrozen(obj)) {
    Object.freeze(obj);
    for (const key of Object.keys(obj)) {
      deepFreezeRec((obj as Record<string, unknown>)[key]);
    }
  }
  return obj;
}

/** Layer 1 — Official MCP Meta-Tools (3) */
export const LAYER1_META_TOOLS: Readonly<Record<string, ClassificationEntry | "dispatch_layer2">> = deepFreezeRec({
  "lceda-pro.help": { capability: "info.docs", cliOnly: true },
  "lceda-pro.discover": { capability: "info.docs", cliOnly: true },
  "lceda-pro.call": "dispatch_layer2",
} as const satisfies Record<string, ClassificationEntry | "dispatch_layer2">);

/** Layer 2 — Official CLI Subcommand Paths (19 unique) */
export const LAYER2_CLI_SUBCOMMANDS: Readonly<Record<string, ClassificationEntry | "dispatch_invoke">> = deepFreezeRec({
  doctor: { capability: "info.diagnostics", cliOnly: true },
  "session.list": { capability: "info.diagnostics", cliOnly: true },
  "auth.status": { capability: "host.account_env_logs", cliOnly: true },
  "mode.query": { capability: "info.diagnostics", cliOnly: true },
  functions: { capability: "info.diagnostics", cliOnly: true },
  "doc.api": { capability: "info.docs", cliOnly: true },
  "doc.external": { capability: "info.docs", cliOnly: true },
  "doc.format": { capability: "info.docs", cliOnly: true },
  "format.validate": { capability: "info.diagnostics", cliOnly: true },
  activate: { capability: "escape.cli_lifecycle", cliOnly: true },
  open: { capability: "escape.cli_lifecycle", cliOnly: true },
  stop: { capability: "escape.cli_lifecycle", cliOnly: true },
  "mode.switch": { capability: "escape.cli_lifecycle", cliOnly: true },
  "session.close": { capability: "design.session_destroy", cliOnly: true },
  "session.abort": { capability: "design.session_destroy", cliOnly: true },
  "extension.install": { capability: "ui.extensions", cliOnly: true },
  "extension.uninstall": { capability: "ui.extensions", cliOnly: true },
  "extension.set-status": { capability: "ui.extensions", cliOnly: true },
  invoke: "dispatch_invoke",
} as const satisfies Record<string, ClassificationEntry | "dispatch_invoke">);

/** All 13 commerce/order methods (Domain 4) */
export const COMMERCE_ORDER_METHODS: readonly string[] = Object.freeze([
  "sch_ManufactureData.placeComponentsOrder",
  "sch_ManufactureData.placeSmtComponentsOrder",
  "sch_ManufactureData.getComponentsOrderUrl",
  "sch_ManufactureData.getSmtComponentsOrderUrl",
  "pcb_ManufactureData.placePcbOrder",
  "pcb_ManufactureData.placeComponentsOrder",
  "pcb_ManufactureData.placeSmtComponentsOrder",
  "pcb_ManufactureData.place3DShellOrder",
  "pcb_ManufactureData.getPcbOrderUrl",
  "pcb_ManufactureData.getComponentsOrderUrl",
  "pcb_ManufactureData.getSmtComponentsOrderUrl",
  "pcb_ManufactureData.get3DShellOrderUrl",
  "pcb_ManufactureData.getLayoutOrderUrl",
]);

const NAMESPACE_DEFAULT_CAPABILITIES: Readonly<Record<string, CapabilityId>> = Object.freeze({
  sys_Help: "info.docs",

  dmt_SelectControl: "design.read",
  dmt_Team: "design.read",
  lib_SelectControl: "design.read",
  pcb_Dfm: "design.read",
  pcb_MathPolygon: "design.read",
  pcb_Primitive: "design.read",
  pcb_SelectControl: "design.read",
  sch_Drc: "design.read",
  sch_Primitive: "design.read",
  sch_SelectControl: "design.read",
  sys_FormatConversion: "design.read",
  sys_Math: "design.read",
  sys_Tool: "design.read",
  sys_Unit: "design.read",

  pnl_Document: "design.pcb_edit",
  sch_SimulationEngine: "design.sch_edit",
  sch_Utils: "design.sch_edit",
  sch_SourcePrimitiveArc: "design.sch_edit",
  sch_SourcePrimitiveAttribute: "design.sch_edit",
  sch_SourcePrimitiveCircle: "design.sch_edit",
  sch_SourcePrimitivePolygon: "design.sch_edit",
  sch_SourcePrimitiveRectangle: "design.sch_edit",
  sch_SourcePrimitiveText: "design.sch_edit",
  sch_SourcePrimitiveWire: "design.sch_edit",

  sys_Message: "ui.dialogs",
  sys_MessageBox: "ui.dialogs",
  sys_ToastMessage: "ui.dialogs",
  sys_LoadingAndProgressBar: "ui.dialogs",
  sys_PanelControl: "ui.dialogs",
  sys_HeaderMenu: "ui.editor_hooks",
  sys_RightClickMenu: "ui.editor_hooks",
  sys_ShortcutKey: "ui.editor_hooks",
  sys_FontManager: "ui.editor_hooks",
  sys_Storage: "ui.editor_hooks",
  sys_MessageBus: "ui.editor_hooks",
  sys_Event: "ui.editor_hooks",
  sys_Timer: "ui.editor_hooks",
  dmt_Event: "ui.editor_hooks",
  pcb_Event: "ui.editor_hooks",
  sch_Event: "ui.editor_hooks",

  sys_ClientUrl: "escape.network",
  sys_WebSocket: "escape.network",
  sys_Window: "escape.network",
  sys_IFrame: "escape.network",
  sys_ExternalApi: "escape.network",
});

function buildMethodCapabilityMap(): ReadonlyMap<string, CapabilityId> {
  const map = new Map<string, CapabilityId>();

  const assign = (fullName: string, cap: CapabilityId): void => {
    if (map.has(fullName)) {
      throw new Error(`Duplicate capability mapping for "${fullName}" (existing: ${map.get(fullName)}, new: ${cap})`);
    }
    if (!Object.hasOwn(CAPABILITY_REGISTRY, cap)) {
      throw new Error(`Invalid capability ID "${cap}" for "${fullName}"`);
    }
    map.set(fullName, cap);
  };

  const assignAll = (ns: string, methods: readonly string[], cap: CapabilityId): void => {
    for (const m of methods) {
      assign(`${ns}.${m}`, cap);
    }
  };

  assignDesignAndPcbRules(assignAll);
  assignSchAndSysRules(assignAll);

  for (const fullName of map.keys()) {
    const ns = fullName.slice(0, fullName.indexOf("."));
    if (Object.hasOwn(NAMESPACE_DEFAULT_CAPABILITIES, ns)) {
      throw new Error(`Rule overlap: "${fullName}" has both an exact rule and a namespace default for "${ns}"`);
    }
  }

  return map;
}

const EXACT_METHOD_CAPABILITIES: ReadonlyMap<string, CapabilityId> = buildMethodCapabilityMap();

export function listExplicitMethodRules(): string[] {
  return [...EXACT_METHOD_CAPABILITIES.keys()].sort((a, b) => a.localeCompare(b, "en"));
}

export function listNamespaceDefaultRules(): string[] {
  return Object.keys(NAMESPACE_DEFAULT_CAPABILITIES).sort((a, b) => a.localeCompare(b, "en"));
}

function isSafeIdentifier(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && !FORBIDDEN_KEYS.has(value) && /^[A-Za-z_][A-Za-z0-9_]*$/.test(value);
}

const SUPPLEMENTAL_VERIFIED_METHODS: Readonly<Record<string, CapabilityId>> = Object.freeze({
  // Present in @jlceda/pro-api-types@0.4.34 and live-verified on JLCEDA Pro 4.1.148;
  // absent from the doc.api@4.1.148 export snapshot.
  "lib_Classification.deleteClassification": "design.lib_delete",
});

export function lookupMethodInCatalog(
  catalog: EdaApiCatalogData,
  namespace: string,
  method: string,
): CapabilityId | null {
  if (!isSafeIdentifier(namespace) || !isSafeIdentifier(method)) {
    return null;
  }
  const fullName = `${namespace}.${method}`;
  if (Object.hasOwn(SUPPLEMENTAL_VERIFIED_METHODS, fullName)) {
    return SUPPLEMENTAL_VERIFIED_METHODS[fullName] ?? null;
  }
  if (Object.hasOwn(PREVIEW_PRO_API_METHODS, fullName)) {
    return PREVIEW_PRO_API_METHODS[fullName] ?? null;
  }
  if (!Object.hasOwn(catalog.namespaces, namespace)) {
    return null;
  }
  const knownMethods = catalog.namespaces[namespace];
  if (!Array.isArray(knownMethods) || !knownMethods.includes(method)) {
    return null;
  }
  const exact = EXACT_METHOD_CAPABILITIES.get(fullName);
  if (exact) return exact;
  if (Object.hasOwn(NAMESPACE_DEFAULT_CAPABILITIES, namespace)) {
    return NAMESPACE_DEFAULT_CAPABILITIES[namespace] ?? null;
  }
  return null;
}

export type SurfaceTarget =
  | { readonly kind: "meta_tool"; readonly name: string; readonly cliPath?: string }
  | { readonly kind: "cli"; readonly path: string; readonly extUuid?: string; readonly rawCode?: boolean }
  | { readonly kind: "eda_method"; readonly namespace: string; readonly method: string }
  | { readonly kind: "ext_invoke"; readonly extUuid: string }
  | { readonly kind: "raw_invoke" };

export type SurfaceDecision =
  | {
      readonly allowed: true;
      readonly capability: CapabilityId;
      readonly cliOnly: boolean;
      readonly surfaceKey: string;
    }
  | {
      readonly allowed: false;
      readonly reason: "capability_disabled" | "preview_disabled" | "cli_only_in_ext_mode" | "unknown_surface";
      readonly capability?: CapabilityId;
      readonly surfaceKey: string;
      readonly recordUnknownHit: boolean;
    };

function checkEnabled(
  state: CapabilityState,
  capability: CapabilityId,
  cliOnly: boolean,
  surfaceKey: string,
): SurfaceDecision {
  if (state.adapterMode === "ext" && cliOnly) {
    return {
      allowed: false,
      reason: "cli_only_in_ext_mode",
      capability,
      surfaceKey,
      recordUnknownHit: false,
    };
  }
  if (!isCapabilityEnabled(state, capability)) {
    return {
      allowed: false,
      reason: "capability_disabled",
      capability,
      surfaceKey,
      recordUnknownHit: false,
    };
  }
  return { allowed: true, capability, cliOnly, surfaceKey };
}

export function evaluateSurfaceInCatalog(
  catalog: EdaApiCatalogData,
  state: CapabilityState,
  target: SurfaceTarget,
): SurfaceDecision {
  switch (target.kind) {
    case "meta_tool": {
      if (!Object.hasOwn(LAYER1_META_TOOLS, target.name) || FORBIDDEN_KEYS.has(target.name)) {
        return { allowed: false, reason: "unknown_surface", surfaceKey: `meta:${target.name}`, recordUnknownHit: true };
      }
      const entry = LAYER1_META_TOOLS[target.name];
      if (!entry) {
        return { allowed: false, reason: "unknown_surface", surfaceKey: `meta:${target.name}`, recordUnknownHit: true };
      }
      if (entry === "dispatch_layer2") {
        if (!target.cliPath) {
          return {
            allowed: false,
            reason: "unknown_surface",
            surfaceKey: "meta:lceda-pro.call:<missing_path>",
            recordUnknownHit: true,
          };
        }
        return evaluateSurfaceInCatalog(catalog, state, { kind: "cli", path: target.cliPath });
      }
      return checkEnabled(state, entry.capability, entry.cliOnly, `meta:${target.name}`);
    }

    case "cli": {
      if (!Object.hasOwn(LAYER2_CLI_SUBCOMMANDS, target.path) || FORBIDDEN_KEYS.has(target.path)) {
        return { allowed: false, reason: "unknown_surface", surfaceKey: `cli:${target.path}`, recordUnknownHit: true };
      }
      const entry = LAYER2_CLI_SUBCOMMANDS[target.path];
      if (!entry) {
        return { allowed: false, reason: "unknown_surface", surfaceKey: `cli:${target.path}`, recordUnknownHit: true };
      }
      if (entry === "dispatch_invoke") {
        const hasExtField = target.extUuid !== undefined && target.extUuid !== "";
        const rawExt = typeof target.extUuid === "string" ? target.extUuid : "";
        const trimmedExt = rawExt.trim();
        if (hasExtField && (typeof target.extUuid !== "string" || !trimmedExt)) {
          return {
            allowed: false,
            reason: "unknown_surface",
            surfaceKey: "cli:invoke:<blank_ext_uuid>",
            recordUnknownHit: true,
          };
        }
        const needsExt = Boolean(trimmedExt && trimmedExt !== "eda");
        const needsRaw = Boolean(target.rawCode);
        if (needsExt && needsRaw) {
          const extDecision = evaluateSurfaceInCatalog(catalog, state, { kind: "ext_invoke", extUuid: trimmedExt! });
          if (!extDecision.allowed) {
            return extDecision;
          }
          return evaluateSurfaceInCatalog(catalog, state, { kind: "raw_invoke" });
        }
        if (needsExt) {
          return evaluateSurfaceInCatalog(catalog, state, { kind: "ext_invoke", extUuid: trimmedExt! });
        }
        if (needsRaw) {
          return evaluateSurfaceInCatalog(catalog, state, { kind: "raw_invoke" });
        }
        return {
          allowed: false,
          reason: "unknown_surface",
          surfaceKey: "cli:invoke:<unclassified>",
          recordUnknownHit: true,
        };
      }
      return checkEnabled(state, entry.capability, entry.cliOnly, `cli:${target.path}`);
    }

    case "eda_method": {
      const surfaceKey = `eda:${target.namespace}.${target.method}`;
      const fullName = `${target.namespace}.${target.method}`;
      const capability = lookupMethodInCatalog(catalog, target.namespace, target.method);
      if (!capability) {
        return { allowed: false, reason: "unknown_surface", surfaceKey, recordUnknownHit: true };
      }
      if (Object.hasOwn(PREVIEW_PRO_API_METHODS, fullName) && !isPreviewEnabled(state)) {
        return {
          allowed: false,
          reason: "preview_disabled",
          capability,
          surfaceKey,
          recordUnknownHit: false,
        };
      }
      return checkEnabled(state, capability, false, surfaceKey);
    }

    case "ext_invoke": {
      const trimmedExt = typeof target.extUuid === "string" ? target.extUuid.trim() : "";
      if (!trimmedExt || trimmedExt === "eda") {
        return { allowed: false, reason: "unknown_surface", surfaceKey: `ext:${target.extUuid}`, recordUnknownHit: true };
      }
      return checkEnabled(state, "escape.ext_invoke", true, `ext:${trimmedExt}`);
    }

    case "raw_invoke": {
      return checkEnabled(state, "escape.raw_invoke", false, "escape:raw_invoke");
    }

    default: {
      return { allowed: false, reason: "unknown_surface", surfaceKey: "unknown", recordUnknownHit: true };
    }
  }
}

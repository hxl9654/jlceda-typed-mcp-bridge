import { z } from "zod";
import { CAPABILITY_IDS, PRESET_NAMES, type CapabilityId } from "../capabilities.js";
import { MAX_BASE64_PAYLOAD_CHARS, MAX_TEXT_PAYLOAD_CHARS } from "../filename-guard.js";
import { FORBIDDEN_JSON_KEYS, hasForbiddenOwnKey, isSafeJsonValue } from "../json-guard.js";

/** Common session target (accepts sessionId string or renderId coerced to string; maps to CLI `session` field). */
export const SessionRefSchema = z.string().min(1).max(128).describe("Target editor sessionId or renderId from eda_sessions_list");

/** Optional call timeout in ms (bounded to 120s). */
export const TimeoutMsSchema = z.number().int().min(1000).max(120_000).optional();

export const BaseSessionInputSchema = z.object({
  session: SessionRefSchema.optional(),
  timeoutMs: TimeoutMsSchema,
});

// --- Domain 0: info.docs & info.diagnostics ---

export const HelpInputSchema = z.object({
  path: z.string().min(1).max(128).optional().describe("Optional CLI command path (e.g. 'doc.api', 'session.list')"),
});

export const DiscoverInputSchema = z.object({
  query: z.string().min(1).max(200).describe("Keyword query for lceda-pro.discover"),
  limit: z.number().int().min(1).max(50).optional(),
});

export const DocQueryInputSchema = z.object({
  kind: z.enum(["api", "external", "format"]),
  className: z.string().min(1).max(128).optional(),
  method: z.string().min(1).max(128).optional(),
  query: z.string().min(1).max(200).optional(),
  formatName: z.string().min(1).max(128).optional(),
});

export const DiagnosticsInputSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("doctor") }),
  z.object({ action: z.literal("mode_query") }),
  z.object({ action: z.literal("functions") }),
  z.object({
    action: z.literal("format_validate"),
    file: z.string().min(1).max(1024),
    lenient: z.boolean().optional(),
    noSchema: z.boolean().optional(),
    maxProblems: z.number().int().min(1).max(500).optional(),
  }),
  z.object({
    action: z.literal("log_find"),
    session: SessionRefSchema.optional(),
    timeoutMs: TimeoutMsSchema,
  }),
  z.object({
    action: z.literal("log_sort"),
    session: SessionRefSchema.optional(),
    timeoutMs: TimeoutMsSchema,
  }),
]);

// --- Domain 1: design.read ---

export const SessionsListInputSchema = z.object({});

export const ProjectInfoInputSchema = z.object({
  session: SessionRefSchema.optional(),
  scope: z.enum(["project", "boards", "schematics", "schematic_pages", "pcbs", "panels", "current_document"]).default("project"),
  timeoutMs: TimeoutMsSchema,
});

export const SchReadInputSchema = z.object({
  session: SessionRefSchema.optional(),
  target: z.enum(["components", "wires", "texts", "attributes", "buses", "pins", "selected", "page_info"]).default("components"),
  primitiveIds: z.array(z.string().min(1).max(128)).max(500).optional(),
  timeoutMs: TimeoutMsSchema,
});

export const PcbReadInputSchema = z.object({
  session: SessionRefSchema.optional(),
  target: z
    .enum(["components", "lines", "vias", "pads", "fills", "pours", "strings", "regions", "layers", "stackup", "nets", "selected", "ratlines"])
    .default("components"),
  primitiveIds: z.array(z.string().min(1).max(128)).max(500).optional(),
  timeoutMs: TimeoutMsSchema,
});

export const NetlistGetInputSchema = z.object({
  session: SessionRefSchema.optional(),
  domain: z.enum(["sch", "pcb"]),
  netlistType: z.string().min(1).max(64).optional(),
  timeoutMs: TimeoutMsSchema,
});

export const DrcCheckInputSchema = z.object({
  session: SessionRefSchema.optional(),
  domain: z.enum(["sch", "pcb"]),
  strict: z.boolean().optional(),
  userInterface: z.boolean().optional(),
  detailed: z.boolean().optional(),
  timeoutMs: TimeoutMsSchema,
});

export const DfmCheckInputSchema = z.object({
  session: SessionRefSchema.optional(),
  action: z.enum(["check", "availability", "rules"]).default("check"),
  timeoutMs: TimeoutMsSchema,
});

export const ScreenshotInputSchema = z.object({
  session: SessionRefSchema.optional(),
  timeoutMs: TimeoutMsSchema,
});

export const ExportMemoryInputSchema = z.object({
  session: SessionRefSchema.optional(),
  kind: z.enum([
    "sch_bom",
    "sch_netlist",
    "sch_svg",
    "sch_png",
    "pcb_gerber",
    "pcb_bom",
    "pcb_netlist",
    "pcb_pdf",
    "pcb_dxf",
    "pcb_pick_and_place",
    "pcb_3d",
  ]),
  fileName: z.string().min(1).max(128).optional(),
  timeoutMs: TimeoutMsSchema,
});

// --- Domain 2: design.sch_edit & design.pcb_edit ---

export const SchPrimitiveKindSchema = z.enum([
  "wire",
  "text",
  "rectangle",
  "circle",
  "arc",
  "polygon",
  "attribute",
  "bus",
  "pin",
  "object",
  "preview_generic_port",
]);
export const PcbPrimitiveKindSchema = z.enum([
  "component",
  "line",
  "via",
  "pad",
  "arc",
  "string",
  "fill",
  "polyline",
  "region",
  "pour",
  "poured",
  "attribute",
  "dimension",
  "image",
  "object",
]);

export const SafeParamValue: z.ZodType<unknown> = z.unknown().superRefine((val, ctx) => {
  const res = isSafeJsonValue(val);
  if (!res.ok) {
    ctx.addIssue({ code: "custom", message: res.message });
  }
});

export const SafeJsonRecord = z
  .unknown()
  .superRefine((val, ctx) => {
    if (!val || typeof val !== "object" || Array.isArray(val)) {
      ctx.addIssue({ code: "custom", message: "Expected a plain JSON object" });
      return;
    }
    const forbidden = hasForbiddenOwnKey(val);
    if (forbidden) {
      ctx.addIssue({ code: "custom", message: `Forbidden object key: ${forbidden}`, path: [forbidden] });
      return;
    }
    const res = isSafeJsonValue(val);
    if (!res.ok) {
      ctx.addIssue({ code: "custom", message: res.message });
    }
  })
  .transform((val) => val as Record<string, unknown>);

export const SafePropertiesRecord = z
  .unknown()
  .superRefine((val, ctx) => {
    if (!val || typeof val !== "object" || Array.isArray(val)) {
      ctx.addIssue({ code: "custom", message: "Expected a plain JSON object" });
      return;
    }
    const forbidden = hasForbiddenOwnKey(val);
    if (forbidden) {
      ctx.addIssue({ code: "custom", message: `Forbidden object key: ${forbidden}`, path: [forbidden] });
      return;
    }
    for (const key of Object.getOwnPropertyNames(val)) {
      if (key.length < 1 || key.length > 128) {
        ctx.addIssue({ code: "custom", message: `Property key length out of bounds (1..128): ${key}`, path: [key] });
      }
    }
    const res = isSafeJsonValue(val);
    if (!res.ok) {
      ctx.addIssue({ code: "custom", message: res.message });
    }
  })
  .transform((val) => val as Record<string, unknown>);

export const SchPrimitiveCreateInputSchema = z.object({
  session: SessionRefSchema,
  kind: SchPrimitiveKindSchema,
  params: z.array(SafeParamValue).max(32).describe("Ordered typed argument tuple for sch_Primitive*.create"),
  timeoutMs: TimeoutMsSchema,
});

export const SchPrimitiveModifyInputSchema = z.object({
  session: SessionRefSchema,
  kind: SchPrimitiveKindSchema,
  primitiveId: z.string().min(1).max(128),
  properties: SafePropertiesRecord,
  timeoutMs: TimeoutMsSchema,
});

export const SchPrimitiveDeleteInputSchema = z.object({
  session: SessionRefSchema,
  kind: SchPrimitiveKindSchema,
  primitiveId: z.string().min(1).max(128).describe("Single primitive ID to delete"),
  timeoutMs: TimeoutMsSchema,
});

export const SchSaveInputSchema = z.object({
  session: SessionRefSchema,
  timeoutMs: TimeoutMsSchema,
});

export const PcbPrimitiveCreateInputSchema = z.object({
  session: SessionRefSchema,
  kind: PcbPrimitiveKindSchema,
  params: z.array(SafeParamValue).max(32).describe("Ordered typed argument tuple for pcb_Primitive*.create"),
  timeoutMs: TimeoutMsSchema,
});

export const PcbPrimitiveModifyInputSchema = z.object({
  session: SessionRefSchema,
  kind: PcbPrimitiveKindSchema,
  primitiveId: z.string().min(1).max(128),
  properties: SafePropertiesRecord,
  timeoutMs: TimeoutMsSchema,
});

export const PcbPrimitiveDeleteInputSchema = z.object({
  session: SessionRefSchema,
  kind: PcbPrimitiveKindSchema,
  primitiveId: z.string().min(1).max(128).describe("Single primitive ID to delete"),
  timeoutMs: TimeoutMsSchema,
});

export const PcbLayerManageInputSchema = z.object({
  session: SessionRefSchema,
  action: z.enum(["add_custom", "modify", "lock", "unlock", "set_visible", "set_invisible"]),
  params: z.array(SafeParamValue).max(16),
  timeoutMs: TimeoutMsSchema,
});

export const PcbSaveInputSchema = z.object({
  session: SessionRefSchema,
  timeoutMs: TimeoutMsSchema,
});

// --- Domain 5: host.fs_write_allowlist ---

export const ExportSaveInputSchema = z.object({
  session: SessionRefSchema,
  directory: z.string().min(1).max(1024).describe("Absolute directory strictly inside configured allowedHostDirs"),
  fileName: z.string().min(1).max(255).describe("Clean single filename without separators, ADS, 8.3, or denied extensions"),
  contentBase64: z.string().max(MAX_BASE64_PAYLOAD_CHARS).optional(),
  contentText: z.string().max(MAX_TEXT_PAYLOAD_CHARS).optional(),
  timeoutMs: TimeoutMsSchema,
}).refine(
  (v) => (v.contentBase64 !== undefined) !== (v.contentText !== undefined),
  { message: "Provide exactly one of contentBase64 or contentText" },
);

// --- Config schema helpers ---

export const CapabilityIdSchema = z.enum(CAPABILITY_IDS);
export const PresetNameSchema = z.enum(PRESET_NAMES);

export const CapabilityOverridesSchema = z
  .unknown()
  .superRefine((obj, ctx) => {
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
      ctx.addIssue({ code: "custom", message: "overrides must be a plain JSON object" });
      return;
    }
    const valid = new Set<string>(CAPABILITY_IDS);
    for (const key of Object.getOwnPropertyNames(obj)) {
      if (FORBIDDEN_JSON_KEYS.has(key)) {
        ctx.addIssue({ code: "custom", message: `Forbidden key in overrides: ${key}`, path: [key] });
        continue;
      }
      if (!valid.has(key)) {
        ctx.addIssue({ code: "custom", message: `Unknown capability ID: ${key}`, path: [key] });
        continue;
      }
      const desc = Object.getOwnPropertyDescriptor(obj, key);
      if (!desc || typeof desc.value !== "boolean") {
        ctx.addIssue({ code: "custom", message: `Override value for "${key}" must be boolean`, path: [key] });
      }
    }
  })
  .transform((obj) => obj as Partial<Record<CapabilityId, boolean>>);

// --- Standardized result / error envelopes ---

export interface CommitUnknownResult {
  readonly ok: false;
  readonly commitUnknown: true;
  readonly readbackRequired: true;
  readonly operation: string;
  readonly session?: string;
  readonly message: string;
}

export interface ToolErrorEnvelope {
  readonly ok: false;
  readonly code:
    | "capability_disabled"
    | "preview_disabled"
    | "cli_only_in_ext_mode"
    | "unknown_surface"
    | "session_not_user"
    | "session_check_failed"
    | "path_denied"
    | "invalid_input"
    | "upstream_error"
    | "commit_unknown";
  readonly message: string;
  readonly capability?: CapabilityId;
  readonly commitUnknown?: true;
  readonly readbackRequired?: true;
  readonly reviewRequired?: boolean;
  readonly details?: Record<string, unknown>;
}

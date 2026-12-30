import { SafeParamValue, SafePropertiesRecord } from "@jlceda-typed-mcp/core";
import { z } from "zod";
import { fromAdapterResult, jsonError, type RegisteredToolDef } from "./types.js";

const SessionReq = z.string().min(1).max(128);
const TimeoutField = z.number().int().min(1000).max(120_000).optional();

function mutOpts(input: Record<string, unknown>): {
  session: string;
  mutating: true;
  requireUserSession: true;
  timeoutMs?: number;
} {
  return {
    session: String(input.session).trim(),
    mutating: true,
    requireUserSession: true,
    ...(typeof input.timeoutMs === "number" ? { timeoutMs: input.timeoutMs } : {}),
  };
}

// 1. eda_sch_edit (design.sch_edit)
const SchKindEnum = z.enum(["component", "wire", "text", "rectangle", "circle", "arc", "polygon", "attribute", "bus"]);
const SchEditShape = {
  session: SessionReq,
  action: z.enum([
    "create",
    "modify",
    "delete",
    "save",
    "create_component",
    "create_net_flag",
    "create_net_port",
    "create_short_circuit_flag",
  ]),
  kind: SchKindEnum.optional(),
  primitiveId: z.string().min(1).max(128).optional(),
  properties: SafePropertiesRecord.optional(),
  params: z.array(SafeParamValue).max(32).optional(),
  timeoutMs: TimeoutField,
};
const SchEditSchema = z.object(SchEditShape);

const SCH_NS_MAP: Record<string, string> = {
  component: "sch_PrimitiveComponent",
  wire: "sch_PrimitiveWire",
  text: "sch_PrimitiveText",
  rectangle: "sch_PrimitiveRectangle",
  circle: "sch_PrimitiveCircle",
  arc: "sch_PrimitiveArc",
  polygon: "sch_PrimitivePolygon",
  attribute: "sch_PrimitiveAttribute",
  bus: "sch_PrimitiveBus",
};

// 2. eda_pcb_primitive (design.pcb_edit)
const PcbKindEnum = z.enum(["line", "via", "pad", "arc", "string", "fill", "polyline", "region"]);
const PcbPrimitiveShape = {
  session: SessionReq,
  action: z.enum(["create", "modify", "delete"]),
  kind: PcbKindEnum,
  primitiveId: z.string().min(1).max(128).optional(),
  properties: SafePropertiesRecord.optional(),
  params: z.array(SafeParamValue).max(32).optional(),
  timeoutMs: TimeoutField,
};
const PcbPrimitiveSchema = z.object(PcbPrimitiveShape);

const PCB_NS_MAP: Record<string, string> = {
  line: "pcb_PrimitiveLine",
  via: "pcb_PrimitiveVia",
  pad: "pcb_PrimitivePad",
  arc: "pcb_PrimitiveArc",
  string: "pcb_PrimitiveString",
  fill: "pcb_PrimitiveFill",
  polyline: "pcb_PrimitivePolyline",
  region: "pcb_PrimitiveRegion",
};

// 3. eda_pcb_layer (design.pcb_edit)
const PcbLayerShape = {
  session: SessionReq,
  action: z.enum(["add_custom", "modify", "lock", "unlock", "set_visible", "set_invisible"]),
  params: z.array(SafeParamValue).max(16).optional(),
  timeoutMs: TimeoutField,
};
const PcbLayerSchema = z.object(PcbLayerShape);

const PCB_LAYER_MAP: Record<string, string> = {
  add_custom: "addCustomLayer",
  modify: "modifyLayer",
  lock: "lockLayer",
  unlock: "unlockLayer",
  set_visible: "setLayerVisible",
  set_invisible: "setLayerInvisible",
};

// 4. eda_pcb_drc_edit (design.pcb_edit — excl. delete*/remove*)
const PcbDrcEditShape = {
  session: SessionReq,
  action: z.enum([
    "create_net_class",
    "add_net_to_class",
    "modify_net_class_name",
    "create_diff_pair",
    "modify_diff_pair_name",
    "modify_diff_pair_pos_net",
    "modify_diff_pair_neg_net",
    "create_equal_length",
    "add_net_to_equal_length",
    "modify_equal_length_name",
    "create_pad_pair",
    "add_pad_pair",
    "modify_pad_pair_name",
    "overwrite_current_rule",
    "overwrite_net_rules",
    "overwrite_net_by_net_rules",
    "overwrite_region_rules",
    "save_rule_config",
    "rename_rule_config",
    "set_default_rule",
  ]),
  params: z.array(SafeParamValue).max(12),
  timeoutMs: TimeoutField,
};
const PcbDrcEditSchema = z.object(PcbDrcEditShape);

const PCB_DRC_EDIT_MAP: Record<string, string> = {
  create_net_class: "createNetClass",
  add_net_to_class: "addNetToNetClass",
  modify_net_class_name: "modifyNetClassName",
  create_diff_pair: "createDifferentialPair",
  modify_diff_pair_name: "modifyDifferentialPairName",
  modify_diff_pair_pos_net: "modifyDifferentialPairPositiveNet",
  modify_diff_pair_neg_net: "modifyDifferentialPairNegativeNet",
  create_equal_length: "createEqualLengthNetGroup",
  add_net_to_equal_length: "addNetToEqualLengthNetGroup",
  modify_equal_length_name: "modifyEqualLengthNetGroupName",
  create_pad_pair: "createPadPairGroup",
  add_pad_pair: "addPadPairToPadPairGroup",
  modify_pad_pair_name: "modifyPadPairGroupName",
  overwrite_current_rule: "overwriteCurrentRuleConfiguration",
  overwrite_net_rules: "overwriteNetRules",
  overwrite_net_by_net_rules: "overwriteNetByNetRules",
  overwrite_region_rules: "overwriteRegionRules",
  save_rule_config: "saveRuleConfiguration",
  rename_rule_config: "renameRuleConfiguration",
  set_default_rule: "setAsDefaultRuleConfiguration",
};

// 5. eda_pcb_doc_edit (design.pcb_edit — command groups, net highlight/color/select, auto jobs, save)
const PcbDocEditShape = {
  session: SessionReq,
  action: z.enum([
    "save",
    "begin_group",
    "commit_group",
    "rollback_group",
    "undo_group",
    "redo_group",
    "cancel_auto_job",
    "fanout",
    "start_auto_layout",
    "start_auto_routing",
    "set_net_color",
    "highlight_net",
    "unhighlight_net",
    "unhighlight_all",
    "select_net",
    "unselect_net",
    "unselect_all",
  ]),
  params: z.array(SafeParamValue).max(12).optional(),
  timeoutMs: TimeoutField,
};
const PcbDocEditSchema = z.object(PcbDocEditShape);

const PCB_DOC_EDIT_MAP: Record<string, [string, string]> = {
  save: ["pcb_Document", "save"],
  begin_group: ["pcb_Document", "beginCommandGroup"],
  commit_group: ["pcb_Document", "commitCommandGroup"],
  rollback_group: ["pcb_Document", "rollbackCommandGroup"],
  undo_group: ["pcb_Document", "undoLastCommandGroup"],
  redo_group: ["pcb_Document", "redoLastCommandGroup"],
  cancel_auto_job: ["pcb_Document", "cancelAutoJob"],
  fanout: ["pcb_Document", "fanout"],
  start_auto_layout: ["pcb_Document", "startAutoLayout"],
  start_auto_routing: ["pcb_Document", "startAutoRouting"],
  set_net_color: ["pcb_Net", "setNetColor"],
  highlight_net: ["pcb_Net", "highlightNet"],
  unhighlight_net: ["pcb_Net", "unhighlightNet"],
  unhighlight_all: ["pcb_Net", "unhighlightAllNets"],
  select_net: ["pcb_Net", "selectNet"],
  unselect_net: ["pcb_Net", "unselectNet"],
  unselect_all: ["pcb_Net", "unselectAllNets"],
};

export const DESIGN_EDIT_TOOLS: readonly RegisteredToolDef[] = [
  {
    name: "eda_sch_edit",
    description:
      "Edit schematic primitives/components, place net flags/ports/short-circuit flags, delete single primitives, or save schematic (design.sch_edit).",
    capability: "design.sch_edit",
    mutating: true,
    inputShape: SchEditShape,
    inputSchema: SchEditSchema,
    handler: async (input, ctx) => {
      const action = String(input.action);
      if (action === "save") {
        return fromAdapterResult(await ctx.adapter.invokeEda("sch_Document", "save", { params: [] }, mutOpts(input)));
      }
      if (action === "create_component") {
        return fromAdapterResult(
          await ctx.adapter.invokeEda("sch_PrimitiveComponent", "create", { params: input.params ?? [] }, mutOpts(input)),
        );
      }
      if (action === "create_net_flag") {
        return fromAdapterResult(
          await ctx.adapter.invokeEda("sch_PrimitiveComponent", "createNetFlag", { params: input.params ?? [] }, mutOpts(input)),
        );
      }
      if (action === "create_net_port") {
        return fromAdapterResult(
          await ctx.adapter.invokeEda("sch_PrimitiveComponent", "createNetPort", { params: input.params ?? [] }, mutOpts(input)),
        );
      }
      if (action === "create_short_circuit_flag") {
        return fromAdapterResult(
          await ctx.adapter.invokeEda("sch_PrimitiveComponent", "createShortCircuitFlag", { params: input.params ?? [] }, mutOpts(input)),
        );
      }

      if (!input.kind) {
        return jsonError({ ok: false, code: "invalid_input", message: `kind is required for action=${action}` });
      }
      const ns = SCH_NS_MAP[String(input.kind)]!;
      if (action === "create") {
        return fromAdapterResult(await ctx.adapter.invokeEda(ns, "create", { params: input.params ?? [] }, mutOpts(input)));
      }
      const primitiveId = typeof input.primitiveId === "string" ? input.primitiveId.trim() : "";
      if (!primitiveId) {
        return jsonError({ ok: false, code: "invalid_input", message: `primitiveId is required for action=${action}` });
      }
      if (action === "modify") {
        return fromAdapterResult(
          await ctx.adapter.invokeEda(ns, "modify", { params: [primitiveId, input.properties ?? {}] }, mutOpts(input)),
        );
      }
      return fromAdapterResult(await ctx.adapter.invokeEda(ns, "delete", { params: [primitiveId] }, mutOpts(input)));
    },
  },
  {
    name: "eda_pcb_primitive",
    description: "Create, modify, or delete a single PCB primitive (line, via, pad, arc, string, fill, polyline, region) (design.pcb_edit).",
    capability: "design.pcb_edit",
    mutating: true,
    inputShape: PcbPrimitiveShape,
    inputSchema: PcbPrimitiveSchema,
    handler: async (input, ctx) => {
      const action = String(input.action);
      const ns = PCB_NS_MAP[String(input.kind)]!;
      if (action === "create") {
        return fromAdapterResult(await ctx.adapter.invokeEda(ns, "create", { params: input.params ?? [] }, mutOpts(input)));
      }
      const primitiveId = typeof input.primitiveId === "string" ? input.primitiveId.trim() : "";
      if (!primitiveId) {
        return jsonError({ ok: false, code: "invalid_input", message: `primitiveId is required for action=${action}` });
      }
      if (action === "modify") {
        return fromAdapterResult(
          await ctx.adapter.invokeEda(ns, "modify", { params: [primitiveId, input.properties ?? {}] }, mutOpts(input)),
        );
      }
      return fromAdapterResult(await ctx.adapter.invokeEda(ns, "delete", { params: [primitiveId] }, mutOpts(input)));
    },
  },
  {
    name: "eda_pcb_layer",
    description: "Add, modify, lock, unlock, show, or hide PCB layers (excl. removeLayer) (design.pcb_edit).",
    capability: "design.pcb_edit",
    mutating: true,
    inputShape: PcbLayerShape,
    inputSchema: PcbLayerSchema,
    handler: async (input, ctx) => {
      const method = PCB_LAYER_MAP[String(input.action)]!;
      return fromAdapterResult(
        await ctx.adapter.invokeEda("pcb_Layer", method, { params: input.params ?? [] }, mutOpts(input)),
      );
    },
  },
  {
    name: "eda_pcb_drc_edit",
    description:
      "Create/modify PCB net classes, differential pairs, equal-length groups, pad-pair groups, and DRC rules (excl. delete*/remove*) (design.pcb_edit).",
    capability: "design.pcb_edit",
    mutating: true,
    inputShape: PcbDrcEditShape,
    inputSchema: PcbDrcEditSchema,
    handler: async (input, ctx) => {
      const method = PCB_DRC_EDIT_MAP[String(input.action)]!;
      return fromAdapterResult(
        await ctx.adapter.invokeEda("pcb_Drc", method, { params: input.params }, mutOpts(input)),
      );
    },
  },
  {
    name: "eda_pcb_doc_edit",
    description:
      "Manage PCB command-group transactions (begin/commit/rollback/undo/redo), net color/highlight/select, auto-layout/routing/fanout jobs, and save (design.pcb_edit).",
    capability: "design.pcb_edit",
    mutating: true,
    inputShape: PcbDocEditShape,
    inputSchema: PcbDocEditSchema,
    handler: async (input, ctx) => {
      const target = PCB_DOC_EDIT_MAP[String(input.action)]!;
      return fromAdapterResult(
        await ctx.adapter.invokeEda(target[0], target[1], { params: input.params ?? [] }, mutOpts(input)),
      );
    },
  },
];

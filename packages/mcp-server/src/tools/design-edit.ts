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
const SchKindEnum = z.enum([
  "component",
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
    "create_net_label",
    "auto_layout",
    "auto_routing",
    "source_pin_no_connect",
    "source_component_add",
    "source_add_net_flag",
    "source_component_remove",
    "source_remove_net_flag",
    "source_component_replace",
    "source_component_update_attr",
    "source_add_net_label",
    "source_remove_net_label",
    "source_update_net_label",
    "source_wire_remove",
    "source_remove_pin_wires",
    "source_remove_function_group",
    "source_transform_function_group",
    "create_cbb_symbol",
    "place_cbb_sch_page",
    "preview_apply_std_devices",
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
  pin: "sch_PrimitivePin",
  object: "sch_PrimitiveObject",
  preview_generic_port: "sch_PrimitiveGenericPort",
};

const SCH_ACTION_MAP: Record<string, [string, string]> = {
  save: ["sch_Document", "save"],
  create_component: ["sch_PrimitiveComponent", "create"],
  create_net_flag: ["sch_PrimitiveComponent", "createNetFlag"],
  create_net_port: ["sch_PrimitiveComponent", "createNetPort"],
  create_short_circuit_flag: ["sch_PrimitiveComponent", "createShortCircuitFlag"],
  create_net_label: ["sch_PrimitiveAttribute", "createNetLabel"],
  auto_layout: ["sch_Document", "autoLayout"],
  auto_routing: ["sch_Document", "autoRouting"],
  source_pin_no_connect: ["sch_SourcePin", "setNoConnect"],
  source_component_add: ["sch_SourcePrimitiveComponent", "add"],
  source_add_net_flag: ["sch_SourcePrimitiveComponent", "addNetFlag"],
  source_component_remove: ["sch_SourcePrimitiveComponent", "remove"],
  source_remove_net_flag: ["sch_SourcePrimitiveComponent", "removeNetFlag"],
  source_component_replace: ["sch_SourcePrimitiveComponent", "replace"],
  source_component_update_attr: ["sch_SourcePrimitiveComponent", "updateAttribute"],
  source_add_net_label: ["sch_SourcePrimitiveAttribute", "addNetLabel"],
  source_remove_net_label: ["sch_SourcePrimitiveAttribute", "removeNetLabel"],
  source_update_net_label: ["sch_SourcePrimitiveAttribute", "updateNetLabel"],
  source_wire_remove: ["sch_SourcePrimitiveWire", "remove"],
  source_remove_pin_wires: ["sch_SourcePrimitiveWire", "removePinWires"],
  source_remove_function_group: ["sch_SourceDocument", "removeFunctionGroup"],
  source_transform_function_group: ["sch_SourceDocument", "transformFunctionGroup"],
  create_cbb_symbol: ["sch_PrimitiveComponent", "createCbbSymbol"],
  place_cbb_sch_page: ["sch_PrimitiveComponent", "placeCbbSchematicPage"],
  preview_apply_std_devices: ["sys_DeviceStandardization", "applyDevices"],
};

// 2. eda_pcb_primitive (design.pcb_edit)
const PcbKindEnum = z.enum([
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
  component: "pcb_PrimitiveComponent",
  line: "pcb_PrimitiveLine",
  via: "pcb_PrimitiveVia",
  pad: "pcb_PrimitivePad",
  arc: "pcb_PrimitiveArc",
  string: "pcb_PrimitiveString",
  fill: "pcb_PrimitiveFill",
  polyline: "pcb_PrimitivePolyline",
  region: "pcb_PrimitiveRegion",
  pour: "pcb_PrimitivePour",
  poured: "pcb_PrimitivePoured",
  attribute: "pcb_PrimitiveAttribute",
  dimension: "pcb_PrimitiveDimension",
  image: "pcb_PrimitiveImage",
  object: "pcb_PrimitiveObject",
};

// 3. eda_pcb_layer (design.pcb_edit)
const PcbLayerShape = {
  session: SessionReq,
  action: z.enum([
    "add_custom",
    "modify",
    "lock",
    "unlock",
    "set_visible",
    "set_invisible",
    "set_copper_layers",
    "set_pcb_type",
    "set_layer_color_config",
    "set_inactive_display_mode",
    "set_inactive_transparency",
  ]),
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
  set_copper_layers: "setTheNumberOfCopperLayers",
  set_pcb_type: "setPcbType",
  set_layer_color_config: "setLayerColorConfiguration",
  set_inactive_display_mode: "setInactiveLayerDisplayMode",
  set_inactive_transparency: "setInactiveLayerTransparency",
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
    "panel_save",
    "begin_group",
    "commit_group",
    "rollback_group",
    "undo_group",
    "redo_group",
    "cancel_auto_job",
    "fanout",
    "start_auto_layout",
    "start_auto_routing",
    "auto_layout",
    "auto_routing",
    "rebuild_pours",
    "rebuild_pours_by_layer",
    "set_canvas_origin",
    "start_ratline",
    "stop_ratline",
    "set_3d_camera",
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
  panel_save: ["pnl_Document", "save"],
  begin_group: ["pcb_Document", "beginCommandGroup"],
  commit_group: ["pcb_Document", "commitCommandGroup"],
  rollback_group: ["pcb_Document", "rollbackCommandGroup"],
  undo_group: ["pcb_Document", "undoLastCommandGroup"],
  redo_group: ["pcb_Document", "redoLastCommandGroup"],
  cancel_auto_job: ["pcb_Document", "cancelAutoJob"],
  fanout: ["pcb_Document", "fanout"],
  start_auto_layout: ["pcb_Document", "startAutoLayout"],
  start_auto_routing: ["pcb_Document", "startAutoRouting"],
  auto_layout: ["pcb_Document", "autoLayout"],
  auto_routing: ["pcb_Document", "autoRouting"],
  rebuild_pours: ["pcb_PrimitivePour", "rebuildAllCopperRegions"],
  rebuild_pours_by_layer: ["pcb_PrimitivePour", "rebuildCopperRegionsByLayer"],
  set_canvas_origin: ["pcb_Document", "setCanvasOrigin"],
  start_ratline: ["pcb_Document", "startCalculatingRatline"],
  stop_ratline: ["pcb_Document", "stopCalculatingRatline"],
  set_3d_camera: ["pcb_3DPreview", "setCamera"],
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
      "Edit schematic primitives/components (incl. pin, object, [preview] preview_generic_port), place net flags/ports/short-circuit flags/net labels, auto-layout/routing, safe source component/pin ops (excl. source update/wire.add), [preview] preview_apply_std_devices, or save schematic (design.sch_edit).",
    capability: "design.sch_edit",
    mutating: true,
    inputShape: SchEditShape,
    inputSchema: SchEditSchema,
    handler: async (input, ctx) => {
      const action = String(input.action);
      const mapped = SCH_ACTION_MAP[action];
      if (mapped) {
        const params = action === "save" ? [] : (input.params ?? []);
        return fromAdapterResult(await ctx.adapter.invokeEda(mapped[0], mapped[1], { params }, mutOpts(input)));
      }

      if (!input.kind) {
        return jsonError({ ok: false, code: "invalid_input", message: `kind is required for action=${action}` });
      }
      const kind = String(input.kind);
      if (kind === "attribute" && (action === "create" || action === "delete")) {
        return jsonError({ ok: false, code: "invalid_input", message: "sch_PrimitiveAttribute only supports modify (use create_net_label for net labels; create/delete are no-ops in JLCEDA Pro API)." });
      }
      const ns = SCH_NS_MAP[kind]!;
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
    description:
      "Create, modify/move, or delete a single PCB primitive (component, line, via, pad, arc, string, fill, polyline, region, pour, poured [delete only], attribute [modify/delete only], dimension, image, object) (design.pcb_edit).",
    capability: "design.pcb_edit",
    mutating: true,
    inputShape: PcbPrimitiveShape,
    inputSchema: PcbPrimitiveSchema,
    handler: async (input, ctx) => {
      const action = String(input.action);
      const kind = String(input.kind);
      if (kind === "poured" && action !== "delete") {
        return jsonError({ ok: false, code: "invalid_input", message: "pcb_PrimitivePoured only supports delete (create/modify return undefined in JLCEDA Pro API)." });
      }
      if (kind === "attribute" && action === "create") {
        return jsonError({ ok: false, code: "invalid_input", message: "pcb_PrimitiveAttribute only supports modify/delete (create returns undefined in JLCEDA Pro API)." });
      }
      const ns = PCB_NS_MAP[kind]!;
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
    description: "Add, modify, lock, unlock, show, hide, or configure PCB layers/copper-layer count/board type/colors/inactive display (excl. removeLayer) (design.pcb_edit).",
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
      "Manage PCB command-group transactions, net color/highlight/select, copper-pour rebuilds, auto-layout/routing/fanout jobs, canvas origin, ratlines, and PCB/panel save (design.pcb_edit).",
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

import { SafeParamValue, validateCleanBasename } from "@jlceda-typed-mcp/core";
import { z } from "zod";
import { fromAdapterResult, jsonError, type RegisteredToolDef } from "./types.js";

const SessionField = z.string().min(1).max(128).optional();
const TimeoutField = z.number().int().min(1000).max(120_000).optional();

function readOpts(input: Record<string, unknown>): { session?: string; timeoutMs?: number } {
  const session = typeof input.session === "string" ? input.session.trim() : "";
  return {
    ...(session ? { session } : {}),
    ...(typeof input.timeoutMs === "number" ? { timeoutMs: input.timeoutMs } : {}),
  };
}

// 1. eda_project_read (project/boards/schematics/pages/pcbs/panels/workspaces/current_document/env/unit_convert)
const ProjectReadShape = {
  session: SessionField,
  action: z.enum([
    "project",
    "boards",
    "schematics",
    "schematic_pages",
    "pcbs",
    "panels",
    "workspaces",
    "current_workspace",
    "current_document",
    "env",
    "unit_convert",
  ]),
  envQuery: z.enum(["version", "compiled_date", "is_client", "is_web", "is_online", "is_jlceda_pro"]).optional(),
  conversion: z.enum(["mm_to_mil", "mil_to_mm", "inch_to_mm", "mm_to_inch", "inch_to_mil", "mil_to_inch"]).optional(),
  value: z.number().finite().optional(),
  timeoutMs: TimeoutField,
};
const ProjectReadSchema = z.object(ProjectReadShape);

const PROJECT_SCOPE_MAP: Record<string, [string, string]> = {
  project: ["dmt_Project", "getCurrentProjectInfo"],
  boards: ["dmt_Board", "getAllBoardsInfo"],
  schematics: ["dmt_Schematic", "getAllSchematicsInfo"],
  schematic_pages: ["dmt_Schematic", "getAllSchematicPagesInfo"],
  pcbs: ["dmt_Pcb", "getAllPcbsInfo"],
  panels: ["dmt_Panel", "getAllPanelsInfo"],
  workspaces: ["dmt_Workspace", "getAllWorkspacesInfo"],
  current_workspace: ["dmt_Workspace", "getCurrentWorkspaceInfo"],
  current_document: ["dmt_SelectControl", "getCurrentDocumentInfo"],
};

const ENV_MAP: Record<string, string> = {
  version: "getEditorCurrentVersion",
  compiled_date: "getEditorCompliedDate",
  is_client: "isClient",
  is_web: "isWeb",
  is_online: "isOnlineMode",
  is_jlceda_pro: "isJLCEDAProEdition",
};

const UNIT_MAP: Record<string, string> = {
  mm_to_mil: "mmToMil",
  mil_to_mm: "milToMm",
  inch_to_mm: "inchToMm",
  mm_to_inch: "mmToInch",
  inch_to_mil: "inchToMil",
  mil_to_inch: "milToInch",
};

// 2. eda_sch_read
const SchReadShape = {
  session: SessionField,
  action: z.enum([
    "components",
    "wires",
    "texts",
    "attributes",
    "buses",
    "pins",
    "selected",
    "page_info",
    "netlist",
    "drc_check",
    "component_pins",
    "component_props",
    "component_ids",
    "overlaps",
  ]),
  primitiveIds: z.array(z.string().min(1).max(128)).max(500).optional(),
  primitiveId: z.string().min(1).max(128).optional(),
  netlistType: z.string().min(1).max(64).optional(),
  strict: z.boolean().optional(),
  userInterface: z.boolean().optional(),
  params: z.array(SafeParamValue).max(8).optional(),
  timeoutMs: TimeoutField,
};
const SchReadSchema = z.object(SchReadShape);

const SCH_PRIMITIVE_MAP: Record<string, [string, string]> = {
  components: ["sch_PrimitiveComponent", "getAll"],
  wires: ["sch_PrimitiveWire", "getAll"],
  texts: ["sch_PrimitiveText", "getAll"],
  attributes: ["sch_PrimitiveAttribute", "getAll"],
  buses: ["sch_PrimitiveBus", "getAll"],
  pins: ["sch_PrimitivePin", "getAll"],
  selected: ["sch_SelectControl", "getSelectedPrimitives"],
  page_info: ["dmt_Schematic", "getCurrentSchematicPageInfo"],
  component_props: ["sch_PrimitiveComponent", "getAllPropertyNames"],
  component_ids: ["sch_PrimitiveComponent", "getAllPrimitiveId"],
  overlaps: ["sch_Document", "checkComponentOverlaps"],
};

// 3. eda_pcb_read (primitives, layers, stackup, nets, DRC/DFM rules & checks, document queries)
const PcbReadShape = {
  session: SessionField,
  action: z.enum([
    "components",
    "lines",
    "vias",
    "pads",
    "fills",
    "pours",
    "strings",
    "regions",
    "layers",
    "stackup",
    "selected",
    "netlist",
    "nets",
    "net_names",
    "net_names_alt",
    "net_info",
    "net_length",
    "net_color",
    "net_primitives",
    "drc_check",
    "drc_detailed",
    "drc_result",
    "drc_rule_configs",
    "drc_rule_config",
    "drc_current_rule",
    "drc_current_rule_name",
    "drc_default_rule_name",
    "drc_net_rules",
    "drc_net_by_net_rules",
    "drc_region_rules",
    "drc_net_classes",
    "drc_diff_pairs",
    "drc_equal_length_groups",
    "drc_pad_pair_groups",
    "drc_pad_pair_min_len",
    "dfm_check",
    "dfm_availability",
    "dfm_rules",
    "ratlines",
    "auto_job_status",
    "auto_job_log",
    "canvas_origin",
    "filter_config",
    "primitives_in_region",
    "primitive_at_point",
  ]),
  primitiveIds: z.array(z.string().min(1).max(128)).max(500).optional(),
  netlistType: z.string().min(1).max(64).optional(),
  strict: z.boolean().optional(),
  userInterface: z.boolean().optional(),
  params: z.array(SafeParamValue).max(12).optional(),
  timeoutMs: TimeoutField,
};
const PcbReadSchema = z.object(PcbReadShape);

const PCB_DIRECT_MAP: Record<string, [string, string]> = {
  components: ["pcb_PrimitiveComponent", "getAll"],
  lines: ["pcb_PrimitiveLine", "getAll"],
  vias: ["pcb_PrimitiveVia", "getAll"],
  pads: ["pcb_PrimitivePad", "getAll"],
  fills: ["pcb_PrimitiveFill", "getAll"],
  pours: ["pcb_PrimitivePour", "getAll"],
  strings: ["pcb_PrimitiveString", "getAll"],
  regions: ["pcb_PrimitiveRegion", "getAll"],
  layers: ["pcb_Layer", "getAllLayers"],
  stackup: ["pcb_Layer", "getStackup"],
  selected: ["pcb_SelectControl", "getSelectedPrimitives"],
  nets: ["pcb_Net", "getAllNets"],
  net_names: ["pcb_Net", "getAllNetName"],
  net_names_alt: ["pcb_Net", "getAllNetsName"],
  net_info: ["pcb_Net", "getNet"],
  net_length: ["pcb_Net", "getNetLength"],
  net_color: ["pcb_Net", "getNetColor"],
  net_primitives: ["pcb_Net", "getAllPrimitivesByNet"],
  drc_detailed: ["pcb_Drc", "checkDetailed"],
  drc_result: ["pcb_Drc", "getDrcResult"],
  drc_rule_configs: ["pcb_Drc", "getAllRuleConfigurations"],
  drc_rule_config: ["pcb_Drc", "getRuleConfiguration"],
  drc_current_rule: ["pcb_Drc", "getCurrentRuleConfiguration"],
  drc_current_rule_name: ["pcb_Drc", "getCurrentRuleConfigurationName"],
  drc_default_rule_name: ["pcb_Drc", "getDefaultRuleConfigurationName"],
  drc_net_rules: ["pcb_Drc", "getNetRules"],
  drc_net_by_net_rules: ["pcb_Drc", "getNetByNetRules"],
  drc_region_rules: ["pcb_Drc", "getRegionRules"],
  drc_net_classes: ["pcb_Drc", "getAllNetClasses"],
  drc_diff_pairs: ["pcb_Drc", "getAllDifferentialPairs"],
  drc_equal_length_groups: ["pcb_Drc", "getAllEqualLengthNetGroups"],
  drc_pad_pair_groups: ["pcb_Drc", "getAllPadPairGroups"],
  drc_pad_pair_min_len: ["pcb_Drc", "getPadPairGroupMinWireLength"],
  dfm_check: ["pcb_Dfm", "checkDfm"],
  dfm_availability: ["pcb_Dfm", "getDfmAvailability"],
  dfm_rules: ["pcb_Dfm", "getDfmRules"],
  ratlines: ["pcb_Document", "getRatlines"],
  auto_job_status: ["pcb_Document", "getAutoJobStatus"],
  auto_job_log: ["pcb_Document", "getAutoJobLog"],
  canvas_origin: ["pcb_Document", "getCanvasOrigin"],
  filter_config: ["pcb_Document", "getCurrentFilterConfiguration"],
  primitives_in_region: ["pcb_Document", "getPrimitivesInRegion"],
  primitive_at_point: ["pcb_Document", "getPrimitiveAtPoint"],
};

// 4. eda_lib_read
const LibReadShape = {
  session: SessionField,
  action: z.enum([
    "list",
    "search_device",
    "get_by_lcsc",
    "search_symbol",
    "search_footprint",
    "search_cbb",
    "search_3d_model",
    "search_sim_model",
    "search_panel",
    "symbol_get",
    "symbol_source",
    "symbol_geometry",
    "symbol_render",
    "footprint_get",
    "footprint_source",
    "footprint_geometry",
    "footprint_render",
  ]),
  params: z.array(SafeParamValue).max(16).optional(),
  timeoutMs: TimeoutField,
};
const LibReadSchema = z.object(LibReadShape);

const LIB_READ_MAP: Record<string, [string, string]> = {
  list: ["lib_LibrariesList", "getAllLibrariesList"],
  search_device: ["lib_Device", "search"],
  get_by_lcsc: ["lib_Device", "getByLcscIds"],
  search_symbol: ["lib_Symbol", "search"],
  search_footprint: ["lib_Footprint", "search"],
  search_cbb: ["lib_Cbb", "search"],
  search_3d_model: ["lib_3DModel", "search"],
  search_sim_model: ["lib_SimulationModel", "search"],
  search_panel: ["lib_PanelLibrary", "search"],
  symbol_get: ["lib_Symbol", "get"],
  symbol_source: ["lib_Symbol", "getDocumentSource"],
  symbol_geometry: ["lib_Symbol", "getGeometry"],
  symbol_render: ["lib_Symbol", "getRenderImage"],
  footprint_get: ["lib_Footprint", "get"],
  footprint_source: ["lib_Footprint", "getDocumentSource"],
  footprint_geometry: ["lib_Footprint", "getGeometry"],
  footprint_render: ["lib_Footprint", "getRenderImage"],
};

// 5. eda_export_read (screenshot + in-memory exports)
const ExportReadShape = {
  session: SessionField,
  action: z.enum([
    "screenshot",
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
  timeoutMs: TimeoutField,
};
const ExportReadSchema = z.object(ExportReadShape);

const EXPORT_READ_MAP: Record<string, [string, string]> = {
  screenshot: ["dmt_EditorControl", "getCurrentRenderedAreaImage"],
  sch_bom: ["sch_ManufactureData", "getBomFile"],
  sch_netlist: ["sch_ManufactureData", "getNetlistFile"],
  sch_svg: ["sch_ManufactureData", "getSvgFile"],
  sch_png: ["sch_ManufactureData", "getPngFile"],
  pcb_gerber: ["pcb_ManufactureData", "getGerberFile"],
  pcb_bom: ["pcb_ManufactureData", "getBomFile"],
  pcb_netlist: ["pcb_ManufactureData", "getNetlistFile"],
  pcb_pdf: ["pcb_ManufactureData", "getPdfFile"],
  pcb_dxf: ["pcb_ManufactureData", "getDxfFile"],
  pcb_pick_and_place: ["pcb_ManufactureData", "getPickAndPlaceFile"],
  pcb_3d: ["pcb_ManufactureData", "get3DFile"],
};

export const DESIGN_READ_TOOLS: readonly RegisteredToolDef[] = [
  {
    name: "eda_project_read",
    description: "Read project/board/schematic/PCB/panel/document metadata, non-sensitive env flags, or convert units (design.read).",
    capability: "design.read",
    mutating: false,
    inputShape: ProjectReadShape,
    inputSchema: ProjectReadSchema,
    handler: async (input, ctx) => {
      const action = String(input.action);
      if (action === "env") {
        const method = ENV_MAP[String(input.envQuery ?? "version")] ?? "getEditorCurrentVersion";
        return fromAdapterResult(await ctx.adapter.invokeEda("sys_Environment", method, { params: [] }, readOpts(input)));
      }
      if (action === "unit_convert") {
        if (typeof input.value !== "number" || !input.conversion) {
          return jsonError({ ok: false, code: "invalid_input", message: "conversion and value are required for action=unit_convert" });
        }
        const method = UNIT_MAP[String(input.conversion)]!;
        return fromAdapterResult(await ctx.adapter.invokeEda("sys_Unit", method, { params: [input.value] }, readOpts(input)));
      }
      const target = PROJECT_SCOPE_MAP[action]!;
      return fromAdapterResult(await ctx.adapter.invokeEda(target[0], target[1], { params: [] }, readOpts(input)));
    },
  },
  {
    name: "eda_sch_read",
    description: "Read schematic primitives, component pins/properties/IDs, overlaps, netlist, DRC, or page info (design.read).",
    capability: "design.read",
    mutating: false,
    inputShape: SchReadShape,
    inputSchema: SchReadSchema,
    handler: async (input, ctx) => {
      const action = String(input.action);
      if (action === "netlist") {
        const params = typeof input.netlistType === "string" ? [input.netlistType] : [];
        return fromAdapterResult(await ctx.adapter.invokeEda("sch_Netlist", "getNetlist", { params }, readOpts(input)));
      }
      if (action === "drc_check") {
        const params = [Boolean(input.strict ?? false), Boolean(input.userInterface ?? false), false];
        return fromAdapterResult(await ctx.adapter.invokeEda("sch_Drc", "check", { params }, readOpts(input)));
      }
      if (action === "component_pins") {
        const primitiveId = typeof input.primitiveId === "string" ? input.primitiveId.trim() : "";
        if (!primitiveId) {
          return jsonError({ ok: false, code: "invalid_input", message: "primitiveId is required for action=component_pins" });
        }
        return fromAdapterResult(
          await ctx.adapter.invokeEda("sch_PrimitiveComponent", "getAllPinsByPrimitiveId", { params: [primitiveId] }, readOpts(input)),
        );
      }
      const target = SCH_PRIMITIVE_MAP[action]!;
      const ids = Array.isArray(input.primitiveIds) && input.primitiveIds.length > 0 ? input.primitiveIds : undefined;
      const method = ids && target[1] === "getAll" ? "get" : target[1];
      const params = ids && method === "get" ? [ids] : Array.isArray(input.params) ? input.params : [];
      return fromAdapterResult(await ctx.adapter.invokeEda(target[0], method, { params }, readOpts(input)));
    },
  },
  {
    name: "eda_pcb_read",
    description:
      "Read PCB primitives, layers, stackup, nets (lengths/colors/members), DRC checks/rules/classes/diff-pairs/equal-length/pad-pairs, DFM (dfm_check/dfm_rules require private enterprise builds; public builds return NOT_PRIVATE), ratlines, and region/auto-job queries (design.read).",
    capability: "design.read",
    mutating: false,
    inputShape: PcbReadShape,
    inputSchema: PcbReadSchema,
    handler: async (input, ctx) => {
      const action = String(input.action);
      if (action === "netlist") {
        const params = typeof input.netlistType === "string" ? [input.netlistType] : [];
        return fromAdapterResult(await ctx.adapter.invokeEda("pcb_Net", "getNetlist", { params }, readOpts(input)));
      }
      if (action === "drc_check") {
        const params = [Boolean(input.strict ?? false), Boolean(input.userInterface ?? false), false];
        return fromAdapterResult(await ctx.adapter.invokeEda("pcb_Drc", "check", { params }, readOpts(input)));
      }
      const target = PCB_DIRECT_MAP[action]!;
      const ids = Array.isArray(input.primitiveIds) && input.primitiveIds.length > 0 ? input.primitiveIds : undefined;
      const method = ids && target[1] === "getAll" ? "get" : target[1];
      const params = ids && method === "get" ? [ids] : Array.isArray(input.params) ? input.params : [];
      return fromAdapterResult(await ctx.adapter.invokeEda(target[0], method, { params }, readOpts(input)));
    },
  },
  {
    name: "eda_lib_read",
    description:
      "List/search libraries and inspect symbol or footprint details, source, geometry, and rendered preview images (design.read).",
    capability: "design.read",
    mutating: false,
    inputShape: LibReadShape,
    inputSchema: LibReadSchema,
    handler: async (input, ctx) => {
      const target = LIB_READ_MAP[String(input.action)]!;
      const params = Array.isArray(input.params) ? input.params : [];
      return fromAdapterResult(await ctx.adapter.invokeEda(target[0], target[1], { params }, readOpts(input)));
    },
  },
  {
    name: "eda_export_read",
    description: "Capture rendered viewport screenshot or export BOM/netlist/Gerber/PDF/DXF/PnP/3D/SVG/PNG in memory as Base64 without disk write (design.read).",
    capability: "design.read",
    mutating: false,
    inputShape: ExportReadShape,
    inputSchema: ExportReadSchema,
    handler: async (input, ctx) => {
      const action = String(input.action);
      const target = EXPORT_READ_MAP[action]!;
      let params: string[] = [];
      if (action !== "screenshot" && typeof input.fileName === "string") {
        const baseCheck = validateCleanBasename(input.fileName.trim());
        if (!baseCheck.ok) {
          return jsonError({
            ok: false,
            code: "path_denied",
            message: `Invalid fileName (${baseCheck.code}): ${baseCheck.message}`,
          });
        }
        params = [baseCheck.name];
      }
      return fromAdapterResult(await ctx.adapter.invokeEda(target[0], target[1], { params }, readOpts(input)));
    },
  },
];

import { SafeParamValue, validateCleanBasename } from "@jlceda-typed-mcp/core";
import { z } from "zod";
import {
  EXPORT_FILENAME_INDEX,
  MUTATING_PCB_READ_ACTIONS,
  MUTATING_PROJECT_READ_ACTIONS,
  MUTATING_SCH_READ_ACTIONS,
  uiMutOpts,
} from "./design-read-guards.js";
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
    "all_projects_uuid",
    "project_info",
    "project_ready_state",
    "project_wait_ready",
    "boards",
    "board_info",
    "current_board_info",
    "schematics",
    "schematic_info",
    "current_schematic_info",
    "schematic_pages",
    "current_schematic_pages",
    "schematic_page_info",
    "pcbs",
    "pcb_info",
    "current_pcb_info",
    "panels",
    "panel_info",
    "current_panel_info",
    "all_folders_uuid",
    "folder_info",
    "workspaces",
    "current_workspace",
    "workspace_tree",
    "teams",
    "involved_teams",
    "current_team",
    "current_document",
    "document_ready_state",
    "wait_document_ready",
    "zoom_to",
    "zoom_to_all",
    "zoom_to_region",
    "zoom_to_selected",
    "generate_markers",
    "remove_markers",
    "compare_netlist",
    "compare_pcb",
    "compare_schematic",
    "frontend_unit",
    "preview_source_board",
    "preview_source_boards",
    "preview_virtual_projects",
    "preview_std_pending_devices",
    "env",
    "unit_convert",
  ]),
  envQuery: z
    .enum([
      "version",
      "compiled_date",
      "is_client",
      "is_web",
      "is_online",
      "is_jlceda_pro",
      "is_easyeda_pro",
      "is_half_offline",
      "is_offline",
      "is_pro_private",
      "version_gte",
      "version_lte",
    ])
    .optional(),
  conversion: z.enum(["mm_to_mil", "mil_to_mm", "inch_to_mm", "mm_to_inch", "inch_to_mil", "mil_to_inch"]).optional(),
  value: z.number().finite().optional(),
  params: z.array(SafeParamValue).max(8).optional(),
  timeoutMs: TimeoutField,
};
const ProjectReadSchema = z.object(ProjectReadShape);

const PROJECT_SCOPE_MAP: Record<string, [string, string]> = {
  project: ["dmt_Project", "getCurrentProjectInfo"],
  all_projects_uuid: ["dmt_Project", "getAllProjectsUuid"],
  project_info: ["dmt_Project", "getProjectInfo"],
  project_ready_state: ["dmt_Project", "getReadyState"],
  project_wait_ready: ["dmt_Project", "waitForReady"],
  boards: ["dmt_Board", "getAllBoardsInfo"],
  board_info: ["dmt_Board", "getBoardInfo"],
  current_board_info: ["dmt_Board", "getCurrentBoardInfo"],
  schematics: ["dmt_Schematic", "getAllSchematicsInfo"],
  schematic_info: ["dmt_Schematic", "getSchematicInfo"],
  current_schematic_info: ["dmt_Schematic", "getCurrentSchematicInfo"],
  schematic_pages: ["dmt_Schematic", "getAllSchematicPagesInfo"],
  current_schematic_pages: ["dmt_Schematic", "getCurrentSchematicAllSchematicPagesInfo"],
  schematic_page_info: ["dmt_Schematic", "getSchematicPageInfo"],
  pcbs: ["dmt_Pcb", "getAllPcbsInfo"],
  pcb_info: ["dmt_Pcb", "getPcbInfo"],
  current_pcb_info: ["dmt_Pcb", "getCurrentPcbInfo"],
  panels: ["dmt_Panel", "getAllPanelsInfo"],
  panel_info: ["dmt_Panel", "getPanelInfo"],
  current_panel_info: ["dmt_Panel", "getCurrentPanelInfo"],
  all_folders_uuid: ["dmt_Folder", "getAllFoldersUuid"],
  folder_info: ["dmt_Folder", "getFolderInfo"],
  workspaces: ["dmt_Workspace", "getAllWorkspacesInfo"],
  current_workspace: ["dmt_Workspace", "getCurrentWorkspaceInfo"],
  workspace_tree: ["dmt_Workspace", "getWorkspaceTree"],
  teams: ["dmt_Team", "getAllTeamsInfo"],
  involved_teams: ["dmt_Team", "getAllInvolvedTeamInfo"],
  current_team: ["dmt_Team", "getCurrentTeamInfo"],
  current_document: ["dmt_SelectControl", "getCurrentDocumentInfo"],
  document_ready_state: ["dmt_EditorControl", "getDocumentReadyState"],
  wait_document_ready: ["dmt_EditorControl", "waitForDocumentReady"],
  zoom_to: ["dmt_EditorControl", "zoomTo"],
  zoom_to_all: ["dmt_EditorControl", "zoomToAllPrimitives"],
  zoom_to_region: ["dmt_EditorControl", "zoomToRegion"],
  zoom_to_selected: ["dmt_EditorControl", "zoomToSelectedPrimitives"],
  generate_markers: ["dmt_EditorControl", "generateIndicatorMarkers"],
  remove_markers: ["dmt_EditorControl", "removeIndicatorMarkers"],
  compare_netlist: ["sys_Tool", "netlistComparison"],
  compare_pcb: ["sys_Tool", "pcbComparison"],
  compare_schematic: ["sys_Tool", "schematicComparison"],
  frontend_unit: ["sys_Unit", "getFrontendDataUnit"],
  preview_source_board: ["dmt_SourceBoard", "getBoard"],
  preview_source_boards: ["dmt_SourceBoard", "getAllBoards"],
  preview_virtual_projects: ["dmt_SourceProject", "getAllVirtualOpenedProjects"],
  preview_std_pending_devices: ["sys_DeviceStandardization", "getPendingDevices"],
};

const ENV_MAP: Record<string, string> = {
  version: "getEditorCurrentVersion",
  compiled_date: "getEditorCompliedDate",
  is_client: "isClient",
  is_web: "isWeb",
  is_online: "isOnlineMode",
  is_jlceda_pro: "isJLCEDAProEdition",
  is_easyeda_pro: "isEasyEDAProEdition",
  is_half_offline: "isHalfOfflineMode",
  is_offline: "isOfflineMode",
  is_pro_private: "isProPrivateEdition",
  version_gte: "isEditorCurrentVersionGreaterThanOrEqual",
  version_lte: "isEditorCurrentVersionLessThanOrEqual",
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
    "arcs",
    "circles",
    "polygons",
    "rectangles",
    "objects",
    "selected",
    "page_info",
    "netlist",
    "drc_check",
    "component_pins",
    "component_props",
    "component_ids",
    "overlaps",
    "primitive_by_id",
    "primitives_bbox",
    "primitive_type_by_id",
    "elements_in_region",
    "render_region",
    "wait_docs_consistent",
    "source_function_groups",
    "source_persist_state",
    "source_wait_persist_ready",
    "source_pin_geometry",
    "source_component_get",
    "selected_all",
    "clear_selected",
    "select_primitives",
    "cross_probe_select",
    "mouse_position",
    "preview_project_all_nets",
    "preview_nets",
    "preview_net",
    "preview_net_names",
    "preview_source_drc",
    "preview_source_net_connections",
    "preview_source_netlist_in_region",
    "preview_generic_ports",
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
  arcs: ["sch_PrimitiveArc", "getAll"],
  circles: ["sch_PrimitiveCircle", "getAll"],
  polygons: ["sch_PrimitivePolygon", "getAll"],
  rectangles: ["sch_PrimitiveRectangle", "getAll"],
  objects: ["sch_PrimitiveObject", "getAll"],
  selected: ["sch_SelectControl", "getSelectedPrimitives"],
  page_info: ["dmt_Schematic", "getCurrentSchematicPageInfo"],
  component_props: ["sch_PrimitiveComponent", "getAllPropertyNames"],
  component_ids: ["sch_PrimitiveComponent", "getAllPrimitiveId"],
  overlaps: ["sch_Document", "checkComponentOverlaps"],
  primitive_by_id: ["sch_Primitive", "getPrimitiveByPrimitiveId"],
  primitives_bbox: ["sch_Primitive", "getPrimitivesBBox"],
  primitive_type_by_id: ["sch_Primitive", "getPrimitiveTypeByPrimitiveId"],
  elements_in_region: ["sch_Document", "getElementsInRegion"],
  render_region: ["sch_Document", "renderRegion"],
  wait_docs_consistent: ["sch_Document", "waitForAllDocsConsistent"],
  source_function_groups: ["sch_SourceDocument", "getFunctionGroups"],
  source_persist_state: ["sch_SourceDocument", "getPersistState"],
  source_wait_persist_ready: ["sch_SourceDocument", "waitForPersistReady"],
  source_pin_geometry: ["sch_SourcePin", "getGeometry"],
  source_component_get: ["sch_SourcePrimitiveComponent", "get"],
  selected_all: ["sch_SelectControl", "getAllSelectedPrimitives"],
  clear_selected: ["sch_SelectControl", "clearSelected"],
  select_primitives: ["sch_SelectControl", "doSelectPrimitives"],
  cross_probe_select: ["sch_SelectControl", "doCrossProbeSelect"],
  mouse_position: ["sch_SelectControl", "getCurrentMousePosition"],
  preview_project_all_nets: ["sch_Net", "getCurrentProjectAllNets"],
  preview_nets: ["sch_Net", "getAllNets"],
  preview_net: ["sch_Net", "getNet"],
  preview_net_names: ["sch_Net", "getAllNetsName"],
  preview_source_drc: ["sch_SourceDrc", "check"],
  preview_source_net_connections: ["sch_SourceNet", "getConnections"],
  preview_source_netlist_in_region: ["sch_SourceNetlist", "getNetlistInRegion"],
  preview_generic_ports: ["sch_PrimitiveGenericPort", "getAll"],
};

// 3. eda_pcb_read (primitives, layers, stackup, nets, DRC/DFM rules & checks, document queries)
const PcbReadShape = {
  session: SessionField,
  action: z.enum([
    "components",
    "component_pins",
    "component_props",
    "lines",
    "vias",
    "pads",
    "arcs",
    "polylines",
    "fills",
    "pours",
    "poured",
    "strings",
    "regions",
    "attributes",
    "dimensions",
    "images",
    "objects",
    "find_primitives",
    "primitive_board_line",
    "primitives_bbox",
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
    "ratline_status",
    "canvas_to_data_origin",
    "data_to_canvas_origin",
    "zoom_board_outline",
    "navigate_coords",
    "navigate_region",
    "select_layer",
    "preview3d_camera",
    "preview3d_engine",
    "selected_all",
    "clear_selected",
    "select_primitives",
    "cross_probe_select",
    "cross_probe_select_obj",
    "mouse_position",
    "preview_panel_drc",
    "preview_panel_layers",
    "preview_panel_current_layer",
    "preview_panel_select_layer",
    "preview_panel_layer_scheme",
    "preview_panel_primitive_type",
    "preview_panel_primitive",
    "preview_panel_primitives_bbox",
    "preview_panel_common_state",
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
  component_pins: ["pcb_PrimitiveComponent", "getAllPinsByPrimitiveId"],
  component_props: ["pcb_PrimitiveComponent", "getAllPropertyNames"],
  lines: ["pcb_PrimitiveLine", "getAll"],
  vias: ["pcb_PrimitiveVia", "getAll"],
  pads: ["pcb_PrimitivePad", "getAll"],
  arcs: ["pcb_PrimitiveArc", "getAll"],
  polylines: ["pcb_PrimitivePolyline", "getAll"],
  fills: ["pcb_PrimitiveFill", "getAll"],
  pours: ["pcb_PrimitivePour", "getAll"],
  poured: ["pcb_PrimitivePoured", "getAll"],
  strings: ["pcb_PrimitiveString", "getAll"],
  regions: ["pcb_PrimitiveRegion", "getAll"],
  attributes: ["pcb_PrimitiveAttribute", "getAll"],
  dimensions: ["pcb_PrimitiveDimension", "getAll"],
  images: ["pcb_PrimitiveImage", "getAll"],
  objects: ["pcb_PrimitiveObject", "getAll"],
  find_primitives: ["pcb_Primitive", "findPrimitives"],
  primitive_board_line: ["pcb_Primitive", "getPrimitiveBoardLine"],
  primitives_bbox: ["pcb_Primitive", "getPrimitivesBBox"],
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
  ratline_status: ["pcb_Document", "getCalculatingRatlineStatus"],
  canvas_to_data_origin: ["pcb_Document", "convertCanvasOriginToDataOrigin"],
  data_to_canvas_origin: ["pcb_Document", "convertDataOriginToCanvasOrigin"],
  zoom_board_outline: ["pcb_Document", "zoomToBoardOutline"],
  navigate_coords: ["pcb_Document", "navigateToCoordinates"],
  navigate_region: ["pcb_Document", "navigateToRegion"],
  select_layer: ["pcb_Layer", "selectLayer"],
  preview3d_camera: ["pcb_3DPreview", "getCamera"],
  preview3d_engine: ["pcb_3DPreview", "getEngineInfo"],
  selected_all: ["pcb_SelectControl", "getAllSelectedPrimitives"],
  clear_selected: ["pcb_SelectControl", "clearSelected"],
  select_primitives: ["pcb_SelectControl", "doSelectPrimitives"],
  cross_probe_select: ["pcb_SelectControl", "doCrossProbeSelect"],
  cross_probe_select_obj: ["pcb_SelectControl", "doCrossProbeSelectByObject"],
  mouse_position: ["pcb_SelectControl", "getCurrentMousePosition"],
  preview_panel_drc: ["pnl_Drc", "check"],
  preview_panel_layers: ["pnl_Layer", "getAllLayers"],
  preview_panel_current_layer: ["pnl_Layer", "getCurrentLayer"],
  preview_panel_select_layer: ["pnl_Layer", "selectLayer"],
  preview_panel_layer_scheme: ["pnl_Layer", "getLayerScheme"],
  preview_panel_primitive_type: ["pnl_Primitive", "getPrimitiveTypeByPrimitiveId"],
  preview_panel_primitive: ["pnl_Primitive", "getPrimitiveByPrimitiveId"],
  preview_panel_primitives_bbox: ["pnl_Primitive", "getPrimitivesBBox"],
  preview_panel_common_state: ["pnl_Primitive", "getCommonState"],
};

// 4. eda_lib_read
const LibReadShape = {
  session: SessionField,
  action: z.enum([
    "list",
    "lib_uuid_favorite",
    "lib_uuid_personal",
    "lib_uuid_project",
    "lib_uuid_system",
    "lib_ready_state",
    "device_get",
    "search_device",
    "batch_search_devices",
    "search_device_props",
    "get_by_lcsc",
    "search_symbol",
    "search_symbol_props",
    "search_footprint",
    "search_footprint_props",
    "search_cbb",
    "search_3d_model",
    "search_sim_model",
    "search_panel",
    "cbb_get",
    "3d_model_get",
    "sim_model_get",
    "panel_get",
    "symbol_get",
    "symbol_source",
    "symbol_geometry",
    "symbol_render",
    "footprint_get",
    "footprint_source",
    "footprint_geometry",
    "footprint_render",
    "classification_tree",
    "classification_index_by_name",
    "classification_name_by_index",
    "classification_name_by_uuid",
    "document_source",
  ]),
  params: z.array(SafeParamValue).max(16).optional(),
  timeoutMs: TimeoutField,
};
const LibReadSchema = z.object(LibReadShape);

const LIB_READ_MAP: Record<string, [string, string]> = {
  list: ["lib_LibrariesList", "getAllLibrariesList"],
  lib_uuid_favorite: ["lib_LibrariesList", "getFavoriteLibraryUuid"],
  lib_uuid_personal: ["lib_LibrariesList", "getPersonalLibraryUuid"],
  lib_uuid_project: ["lib_LibrariesList", "getProjectLibraryUuid"],
  lib_uuid_system: ["lib_LibrariesList", "getSystemLibraryUuid"],
  lib_ready_state: ["lib_LibrariesList", "getLibrariesReadyState"],
  device_get: ["lib_Device", "get"],
  search_device: ["lib_Device", "search"],
  batch_search_devices: ["lib_Device", "batchSearchDevices"],
  search_device_props: ["lib_Device", "searchByProperties"],
  get_by_lcsc: ["lib_Device", "getByLcscIds"],
  search_symbol: ["lib_Symbol", "search"],
  search_symbol_props: ["lib_Symbol", "searchByProperties"],
  search_footprint: ["lib_Footprint", "search"],
  search_footprint_props: ["lib_Footprint", "searchByProperties"],
  search_cbb: ["lib_Cbb", "search"],
  search_3d_model: ["lib_3DModel", "search"],
  search_sim_model: ["lib_SimulationModel", "search"],
  search_panel: ["lib_PanelLibrary", "search"],
  cbb_get: ["lib_Cbb", "get"],
  "3d_model_get": ["lib_3DModel", "get"],
  sim_model_get: ["lib_SimulationModel", "get"],
  panel_get: ["lib_PanelLibrary", "get"],
  symbol_get: ["lib_Symbol", "get"],
  symbol_source: ["lib_Symbol", "getDocumentSource"],
  symbol_geometry: ["lib_Symbol", "getGeometry"],
  symbol_render: ["lib_Symbol", "getRenderImage"],
  footprint_get: ["lib_Footprint", "get"],
  footprint_source: ["lib_Footprint", "getDocumentSource"],
  footprint_geometry: ["lib_Footprint", "getGeometry"],
  footprint_render: ["lib_Footprint", "getRenderImage"],
  classification_tree: ["lib_Classification", "getAllClassificationTree"],
  classification_index_by_name: ["lib_Classification", "getIndexByName"],
  classification_name_by_index: ["lib_Classification", "getNameByIndex"],
  classification_name_by_uuid: ["lib_Classification", "getNameByUuid"],
  document_source: ["sys_FileManager", "getDocumentSource"],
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
    "sch_document_file",
    "sch_bom_templates",
    "sch_bom_template_file",
    "sch_assembly_variants",
    "sch_sim_netlist",
    "sch_disa_symbol",
    "pcb_gerber",
    "pcb_bom",
    "pcb_netlist",
    "pcb_pdf",
    "pcb_dxf",
    "pcb_pick_and_place",
    "pcb_3d",
    "pcb_manufacture_data",
    "pcb_ibom",
    "pcb_dsn",
    "pcb_3d_shell",
    "pcb_altium",
    "pcb_ipc2581c",
    "pcb_ipc_d356a",
    "pcb_info_file",
    "pcb_bom_templates",
    "pcb_bom_template_file",
    "pcb_auto_layout_json",
    "pcb_auto_route_json",
    "pcb_auto_route_jrouter",
    "pcb_disa_footprint",
    "pcb_dxf_config",
    "pcb_pdf_config",
    "pcb_flying_probe",
    "pcb_test_point",
    "pcb_idx",
    "pcb_odbpp",
    "pcb_pads",
    "fm_document_file",
    "fm_footprint_sources",
    "fm_project_file",
    "fm_project_file_by_uuid",
    "fm_schematic_file",
    "fm_device_file",
    "fm_symbol_file",
    "fm_footprint_file",
    "fm_cbb_file",
    "fm_panel_lib_file",
    "preview_panel_svg",
    "preview_panel_preview_svg",
    "preview_panel_pdf",
  ]),
  fileName: z.string().min(1).max(128).optional(),
  params: z.array(SafeParamValue).max(8).optional(),
  timeoutMs: TimeoutField,
};
const ExportReadSchema = z.object(ExportReadShape);

const EXPORT_READ_MAP: Record<string, [string, string]> = {
  screenshot: ["dmt_EditorControl", "getCurrentRenderedAreaImage"],
  sch_bom: ["sch_ManufactureData", "getBomFile"],
  sch_netlist: ["sch_ManufactureData", "getNetlistFile"],
  sch_svg: ["sch_ManufactureData", "getSvgFile"],
  sch_png: ["sch_ManufactureData", "getPngFile"],
  sch_document_file: ["sch_ManufactureData", "getExportDocumentFile"],
  sch_bom_templates: ["sch_ManufactureData", "getBomTemplates"],
  sch_bom_template_file: ["sch_ManufactureData", "getBomTemplateFile"],
  sch_assembly_variants: ["sch_ManufactureData", "getAssemblyVariantsConfigs"],
  sch_sim_netlist: ["sch_ManufactureData", "getSimulationNetlistFile"],
  sch_disa_symbol: ["sch_ManufactureData", "getDisaSymbolFile"],
  pcb_gerber: ["pcb_ManufactureData", "getGerberFile"],
  pcb_bom: ["pcb_ManufactureData", "getBomFile"],
  pcb_netlist: ["pcb_ManufactureData", "getNetlistFile"],
  pcb_pdf: ["pcb_ManufactureData", "getPdfFile"],
  pcb_dxf: ["pcb_ManufactureData", "getDxfFile"],
  pcb_pick_and_place: ["pcb_ManufactureData", "getPickAndPlaceFile"],
  pcb_3d: ["pcb_ManufactureData", "get3DFile"],
  pcb_manufacture_data: ["pcb_ManufactureData", "getManufactureData"],
  pcb_ibom: ["pcb_ManufactureData", "getInteractiveBomFile"],
  pcb_dsn: ["pcb_ManufactureData", "getDsnFile"],
  pcb_3d_shell: ["pcb_ManufactureData", "get3DShellFile"],
  pcb_altium: ["pcb_ManufactureData", "getAltiumDesignerFile"],
  pcb_ipc2581c: ["pcb_ManufactureData", "getIpc2581CFile"],
  pcb_ipc_d356a: ["pcb_ManufactureData", "getIpcD356AFile"],
  pcb_info_file: ["pcb_ManufactureData", "getPcbInfoFile"],
  pcb_bom_templates: ["pcb_ManufactureData", "getBomTemplates"],
  pcb_bom_template_file: ["pcb_ManufactureData", "getBomTemplateFile"],
  pcb_auto_layout_json: ["pcb_ManufactureData", "getAutoLayoutJsonFile"],
  pcb_auto_route_json: ["pcb_ManufactureData", "getAutoRouteJsonFile"],
  pcb_auto_route_jrouter: ["pcb_ManufactureData", "getAutoRouteJsonFileForJRouter"],
  pcb_disa_footprint: ["pcb_ManufactureData", "getDisaFootprintFile"],
  pcb_dxf_config: ["pcb_ManufactureData", "getDxfConfigFile"],
  pcb_pdf_config: ["pcb_ManufactureData", "getPdfConfigFile"],
  pcb_flying_probe: ["pcb_ManufactureData", "getFlyingProbeTestFile"],
  pcb_test_point: ["pcb_ManufactureData", "getTestPointFile"],
  pcb_idx: ["pcb_ManufactureData", "getIdxFile"],
  pcb_odbpp: ["pcb_ManufactureData", "getOpenDatabaseDoublePlusFile"],
  pcb_pads: ["pcb_ManufactureData", "getPadsFile"],
  fm_document_file: ["sys_FileManager", "getDocumentFile"],
  fm_footprint_sources: ["sys_FileManager", "getDocumentFootprintSources"],
  fm_project_file: ["sys_FileManager", "getProjectFile"],
  fm_project_file_by_uuid: ["sys_FileManager", "getProjectFileByProjectUuid"],
  fm_schematic_file: ["sys_FileManager", "getSchematicFile"],
  fm_device_file: ["sys_FileManager", "getDeviceFileByDeviceUuid"],
  fm_symbol_file: ["sys_FileManager", "getSymbolFileBySymbolUuid"],
  fm_footprint_file: ["sys_FileManager", "getFootprintFileByFootprintUuid"],
  fm_cbb_file: ["sys_FileManager", "getCbbFileByCbbUuid"],
  fm_panel_lib_file: ["sys_FileManager", "getPanelLibraryFileByPanelLibraryUuid"],
  preview_panel_svg: ["pnl_ManufactureData", "getSvgString"],
  preview_panel_preview_svg: ["pnl_ManufactureData", "getPreviewSvg"],
  preview_panel_pdf: ["pnl_ManufactureData", "getPdfFile"],
};

export const DESIGN_READ_TOOLS: readonly RegisteredToolDef[] = [
  {
    name: "eda_project_read",
    description: "Read project/board/schematic/PCB/panel/folder/team/document metadata & readiness (note: involved_teams hits an upstream 4.1.148 bug, prefer teams), zoom/markers (mutating UI ops require user session), official netlist/PCB/SCH comparisons (sys_Tool), frontend unit, env flags (note: upstream version_gte checks arg>=current and version_lte checks arg<=current; prefer envQuery='version'), unit conversion, or [preview] preview_* source/std-device queries (design.read).",
    capability: "design.read",
    mutating: false,
    inputShape: ProjectReadShape,
    inputSchema: ProjectReadSchema,
    handler: async (input, ctx) => {
      const action = String(input.action);
      if (action === "env") {
        const method = ENV_MAP[String(input.envQuery ?? "version")] ?? "getEditorCurrentVersion";
        const params = Array.isArray(input.params) ? input.params : [];
        return fromAdapterResult(await ctx.adapter.invokeEda("sys_Environment", method, { params }, readOpts(input)));
      }
      if (action === "unit_convert") {
        if (typeof input.value !== "number" || !input.conversion) {
          return jsonError({ ok: false, code: "invalid_input", message: "conversion and value are required for action=unit_convert" });
        }
        const method = UNIT_MAP[String(input.conversion)]!;
        return fromAdapterResult(await ctx.adapter.invokeEda("sys_Unit", method, { params: [input.value] }, readOpts(input)));
      }
      const opts = MUTATING_PROJECT_READ_ACTIONS.has(action) ? uiMutOpts(input) : readOpts(input);
      if (!opts) return jsonError({ ok: false, code: "invalid_input", message: `session is required for action=${action}` });
      const target = PROJECT_SCOPE_MAP[action]!;
      const params = Array.isArray(input.params) ? input.params : [];
      return fromAdapterResult(await ctx.adapter.invokeEda(target[0], target[1], { params }, opts));
    },
  },
  {
    name: "eda_sch_read",
    description:
      "Read schematic primitives (incl. arcs/circles/polygons/rectangles/objects/bbox), component pins/props/IDs, overlaps, region elements/renders, doc consistency (waitForAllDocsConsistent), source state/pins/components, netlist, DRC, page info, selection/cross-probe (require user session), or [preview] preview_* sch_Net/sch_SourceDrc/Net/Netlist/generic-port queries (design.read).",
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
        const ui = Boolean(input.userInterface ?? false);
        const opts = ui ? uiMutOpts(input) : readOpts(input);
        if (!opts) return jsonError({ ok: false, code: "invalid_input", message: "session is required for action=drc_check with userInterface=true" });
        const params = [Boolean(input.strict ?? false), ui, false];
        return fromAdapterResult(await ctx.adapter.invokeEda("sch_Drc", "check", { params }, opts));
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
      const opts = MUTATING_SCH_READ_ACTIONS.has(action) ? uiMutOpts(input) : readOpts(input);
      if (!opts) return jsonError({ ok: false, code: "invalid_input", message: `session is required for action=${action}` });
      const target = SCH_PRIMITIVE_MAP[action]!;
      const ids = Array.isArray(input.primitiveIds) && input.primitiveIds.length > 0 ? input.primitiveIds : undefined;
      const method = ids && target[1] === "getAll" ? "get" : target[1];
      const params = ids && method === "get" ? [ids] : Array.isArray(input.params) ? input.params : [];
      return fromAdapterResult(await ctx.adapter.invokeEda(target[0], method, { params }, opts));
    },
  },
  {
    name: "eda_pcb_read",
    description:
      "Read PCB primitives (incl. arcs/polylines/attributes/dimensions/images/objects/pours/poured/bbox/boardLine/findPrimitives), component pins/props, layers, stackup, nets, DRC checks/rules, DFM (private enterprise builds only), ratlines, region/auto-job queries, view/layer/selection ops (require user session), or [preview] preview_panel_* queries (design.read).",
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
        const ui = Boolean(input.userInterface ?? false);
        const opts = ui ? uiMutOpts(input) : readOpts(input);
        if (!opts) return jsonError({ ok: false, code: "invalid_input", message: "session is required for action=drc_check with userInterface=true" });
        const params = [Boolean(input.strict ?? false), ui, false];
        return fromAdapterResult(await ctx.adapter.invokeEda("pcb_Drc", "check", { params }, opts));
      }
      const opts = MUTATING_PCB_READ_ACTIONS.has(action) ? uiMutOpts(input) : readOpts(input);
      if (!opts) return jsonError({ ok: false, code: "invalid_input", message: `session is required for action=${action}` });
      const target = PCB_DIRECT_MAP[action]!;
      const ids = Array.isArray(input.primitiveIds) && input.primitiveIds.length > 0 ? input.primitiveIds : undefined;
      const method = ids && target[1] === "getAll" ? "get" : target[1];
      const params = ids && method === "get" ? [ids] : Array.isArray(input.params) ? input.params : [];
      return fromAdapterResult(await ctx.adapter.invokeEda(target[0], method, { params }, opts));
    },
  },
  {
    name: "eda_lib_read",
    description:
      "List/search libraries (incl. device_get, batchSearchDevices, searchByProperties, lib UUIDs, classification tree, getDocumentSource) and inspect symbol/footprint/model details, source, geometry, and rendered preview images (design.read).",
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
    description: "Capture screenshot or export manufacture/archive/project source files in memory as Base64 without disk write (incl. getExportDocumentFile PDF zip, iBOM [often exceeds 10 MiB Base64 cap], DSN, 3D shell, IPC-2581C/D356A, ODB++, PADS, BOM templates, .epro/.epro2/.elibz, and [preview] preview_panel_*; optional params for multi-arg APIs) (design.read).",
    capability: "design.read",
    mutating: false,
    inputShape: ExportReadShape,
    inputSchema: ExportReadSchema,
    handler: async (input, ctx) => {
      const action = String(input.action);
      const target = EXPORT_READ_MAP[action]!;
      const nameIdx = Object.hasOwn(EXPORT_FILENAME_INDEX, action) ? EXPORT_FILENAME_INDEX[action] : undefined;
      let params: unknown[] = [];
      if (Array.isArray(input.params)) {
        params = input.params.slice();
        if (nameIdx !== undefined && typeof params[nameIdx] === "string") {
          const baseCheck = validateCleanBasename(String(params[nameIdx]).trim());
          if (!baseCheck.ok) {
            return jsonError({ ok: false, code: "path_denied", message: `Invalid fileName (${baseCheck.code}): ${baseCheck.message}` });
          }
          params[nameIdx] = baseCheck.name;
        }
      } else if (action !== "screenshot" && typeof input.fileName === "string") {
        if (action === "fm_project_file_by_uuid") {
          return jsonError({ ok: false, code: "invalid_input", message: "fm_project_file_by_uuid requires params: [projectUuid, fileName?, password?, fileType?]" });
        }
        const baseCheck = validateCleanBasename(input.fileName.trim());
        if (!baseCheck.ok) {
          return jsonError({ ok: false, code: "path_denied", message: `Invalid fileName (${baseCheck.code}): ${baseCheck.message}` });
        }
        params = [baseCheck.name];
      }
      return fromAdapterResult(await ctx.adapter.invokeEda(target[0], target[1], { params }, readOpts(input)));
    },
  },
];

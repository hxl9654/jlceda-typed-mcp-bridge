import { SafeParamValue } from "@jlceda-typed-mcp/core";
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

const ProjectCreateShape = {
  session: SessionReq,
  kind: z.enum(["project", "folder", "board", "schematic", "schematic_page", "pcb", "panel"]),
  params: z.array(SafeParamValue).max(16),
  timeoutMs: TimeoutField,
};
const ProjectCreateSchema = z.object(ProjectCreateShape);

const EditorOpenShape = {
  session: SessionReq,
  kind: z.enum(["project", "document", "library_document", "pcb_2d_preview", "pcb_3d_preview"]),
  params: z.array(SafeParamValue).max(8),
  timeoutMs: TimeoutField,
};
const EditorOpenSchema = z.object(EditorOpenShape);

const LibCreateShape = {
  session: SessionReq,
  kind: z.enum(["symbol", "footprint", "device"]),
  params: z.array(SafeParamValue).max(16),
  timeoutMs: TimeoutField,
};
const LibCreateSchema = z.object(LibCreateShape);

const ProjectManageShape = {
  session: SessionReq,
  action: z.enum(["copy_project", "move_project", "move_project_to_folder", "modify_collaboration_mode", "toggle_workspace"]),
  params: z.array(SafeParamValue).max(12),
  timeoutMs: TimeoutField,
};
const ProjectManageSchema = z.object(ProjectManageShape);

const ProjectDeleteShape = {
  session: SessionReq,
  kind: z.enum(["project", "folder", "board"]),
  params: z.array(SafeParamValue).max(4),
  timeoutMs: TimeoutField,
};
const ProjectDeleteSchema = z.object(ProjectDeleteShape);

const SchDeleteShape = {
  session: SessionReq,
  kind: z.enum(["schematic", "schematic_page"]),
  params: z.array(SafeParamValue).max(4),
  timeoutMs: TimeoutField,
};
const SchDeleteSchema = z.object(SchDeleteShape);

const PcbDeleteShape = {
  session: SessionReq,
  action: z.enum([
    "delete_pcb",
    "delete_panel",
    "clear_routing",
    "remove_layer",
    "delete_drc_rule",
    "delete_net_class",
    "remove_net_from_class",
    "delete_diff_pair",
    "delete_equal_length",
    "remove_net_from_equal_length",
    "delete_pad_pair",
    "remove_pad_pair",
  ]),
  params: z.array(SafeParamValue).max(8),
  timeoutMs: TimeoutField,
};
const PcbDeleteSchema = z.object(PcbDeleteShape);

const LibDeleteShape = {
  session: SessionReq,
  kind: z.enum(["symbol", "footprint", "device", "classification", "classification_uuid"]),
  params: z.array(SafeParamValue).max(8),
  timeoutMs: TimeoutField,
};
const LibDeleteSchema = z.object(LibDeleteShape);

const DocCloseShape = {
  session: SessionReq,
  tabId: z.string().min(1).max(256).optional(),
  timeoutMs: TimeoutField,
};
const DocCloseSchema = z.object(DocCloseShape);

const CREATE_MAP: Record<string, [string, string]> = {
  project: ["dmt_Project", "createProject"],
  folder: ["dmt_Folder", "createFolder"],
  board: ["dmt_Board", "createBoard"],
  schematic: ["dmt_Schematic", "createSchematic"],
  schematic_page: ["dmt_Schematic", "createSchematicPage"],
  pcb: ["dmt_Pcb", "createPcb"],
  panel: ["dmt_Panel", "createPanel"],
};

const OPEN_MAP: Record<string, [string, string]> = {
  project: ["dmt_Project", "openProject"],
  document: ["dmt_EditorControl", "openDocument"],
  library_document: ["dmt_EditorControl", "openLibraryDocument"],
  pcb_2d_preview: ["dmt_EditorControl", "openPcb2DPreview"],
  pcb_3d_preview: ["dmt_EditorControl", "openPcb3DPreview"],
};

const LIB_CREATE_MAP: Record<string, string> = {
  symbol: "lib_Symbol",
  footprint: "lib_Footprint",
  device: "lib_Device",
};

const MANAGE_MAP: Record<string, [string, string]> = {
  copy_project: ["dmt_Project", "copyProject"],
  move_project: ["dmt_Project", "moveProject"],
  move_project_to_folder: ["dmt_Project", "moveProjectToFolder"],
  modify_collaboration_mode: ["dmt_Project", "modifyProjectCollaborationMode"],
  toggle_workspace: ["dmt_Workspace", "toggleToWorkspace"],
};

const PROJ_DEL_MAP: Record<string, [string, string]> = {
  project: ["dmt_Project", "deleteProject"],
  folder: ["dmt_Folder", "deleteFolder"],
  board: ["dmt_Board", "deleteBoard"],
};

const PCB_DEL_MAP: Record<string, [string, string]> = {
  delete_pcb: ["dmt_Pcb", "deletePcb"],
  delete_panel: ["dmt_Panel", "deletePanel"],
  clear_routing: ["pcb_Document", "clearRouting"],
  remove_layer: ["pcb_Layer", "removeLayer"],
  delete_drc_rule: ["pcb_Drc", "deleteRuleConfiguration"],
  delete_net_class: ["pcb_Drc", "deleteNetClass"],
  remove_net_from_class: ["pcb_Drc", "removeNetFromNetClass"],
  delete_diff_pair: ["pcb_Drc", "deleteDifferentialPair"],
  delete_equal_length: ["pcb_Drc", "deleteEqualLengthNetGroup"],
  remove_net_from_equal_length: ["pcb_Drc", "removeNetFromEqualLengthNetGroup"],
  delete_pad_pair: ["pcb_Drc", "deletePadPairGroup"],
  remove_pad_pair: ["pcb_Drc", "removePadPairFromPadPairGroup"],
};

const LIB_DEL_MAP: Record<string, [string, string]> = {
  symbol: ["lib_Symbol", "delete"],
  footprint: ["lib_Footprint", "delete"],
  device: ["lib_Device", "delete"],
  classification: ["lib_Classification", "deleteClassification"],
  classification_uuid: ["lib_Classification", "deleteByUuid"],
};

export const PROJECT_TOOLS: readonly RegisteredToolDef[] = [
  {
    name: "eda_project_create",
    description: "Create a project, folder, board, schematic, page, PCB, or panel (design.project_create).",
    capability: "design.project_create",
    mutating: true,
    inputShape: ProjectCreateShape,
    inputSchema: ProjectCreateSchema,
    handler: async (input, ctx) => {
      const target = CREATE_MAP[String(input.kind)]!;
      return fromAdapterResult(await ctx.adapter.invokeEda(target[0], target[1], { params: input.params }, mutOpts(input)));
    },
  },
  {
    name: "eda_editor_open",
    description: "Open a project, document, library document, or 2D/3D PCB preview inside the editor (design.project_create).",
    capability: "design.project_create",
    mutating: true,
    inputShape: EditorOpenShape,
    inputSchema: EditorOpenSchema,
    handler: async (input, ctx) => {
      const target = OPEN_MAP[String(input.kind)]!;
      return fromAdapterResult(
        await ctx.adapter.invokeEda(target[0], target[1], { params: input.params }, mutOpts(input)),
      );
    },
  },
  {
    name: "eda_lib_create",
    description: "Create a new symbol, footprint, or device library entry (design.project_create).",
    capability: "design.project_create",
    mutating: true,
    inputShape: LibCreateShape,
    inputSchema: LibCreateSchema,
    handler: async (input, ctx) => {
      const ns = LIB_CREATE_MAP[String(input.kind)]!;
      return fromAdapterResult(await ctx.adapter.invokeEda(ns, "create", { params: input.params }, mutOpts(input)));
    },
  },
  {
    name: "eda_project_manage",
    description: "Copy/move projects, modify collaboration mode, or toggle workspace (opt-in design.project_manage).",
    capability: "design.project_manage",
    mutating: true,
    inputShape: ProjectManageShape,
    inputSchema: ProjectManageSchema,
    handler: async (input, ctx) => {
      const target = MANAGE_MAP[String(input.action)]!;
      return fromAdapterResult(await ctx.adapter.invokeEda(target[0], target[1], { params: input.params }, mutOpts(input)));
    },
  },
  {
    name: "eda_project_delete",
    description: "Delete a project, folder, or board (opt-in high-risk design.project_delete).",
    capability: "design.project_delete",
    mutating: true,
    inputShape: ProjectDeleteShape,
    inputSchema: ProjectDeleteSchema,
    handler: async (input, ctx) => {
      const target = PROJ_DEL_MAP[String(input.kind)]!;
      return fromAdapterResult(await ctx.adapter.invokeEda(target[0], target[1], { params: input.params }, mutOpts(input)));
    },
  },
  {
    name: "eda_sch_delete",
    description: "Delete a schematic or schematic page (opt-in high-risk design.sch_delete).",
    capability: "design.sch_delete",
    mutating: true,
    inputShape: SchDeleteShape,
    inputSchema: SchDeleteSchema,
    handler: async (input, ctx) => {
      const method = input.kind === "schematic" ? "deleteSchematic" : "deleteSchematicPage";
      return fromAdapterResult(await ctx.adapter.invokeEda("dmt_Schematic", method, { params: input.params }, mutOpts(input)));
    },
  },
  {
    name: "eda_pcb_delete",
    description:
      "Delete PCB/panel, clear routing, remove layer, or delete/remove DRC rules, net classes, diff pairs, equal-length or pad-pair groups (opt-in high-risk design.pcb_delete).",
    capability: "design.pcb_delete",
    mutating: true,
    inputShape: PcbDeleteShape,
    inputSchema: PcbDeleteSchema,
    handler: async (input, ctx) => {
      const target = PCB_DEL_MAP[String(input.action)]!;
      return fromAdapterResult(await ctx.adapter.invokeEda(target[0], target[1], { params: input.params }, mutOpts(input)));
    },
  },
  {
    name: "eda_lib_delete",
    description: "Delete a library symbol, footprint, device, or classification by name array (`classification`) or UUID (`classification_uuid`) (opt-in design.lib_delete).",
    capability: "design.lib_delete",
    mutating: true,
    inputShape: LibDeleteShape,
    inputSchema: LibDeleteSchema,
    handler: async (input, ctx) => {
      const target = LIB_DEL_MAP[String(input.kind)]!;
      return fromAdapterResult(await ctx.adapter.invokeEda(target[0], target[1], { params: input.params }, mutOpts(input)));
    },
  },
  {
    name: "eda_document_close",
    description: "Close an open editor document tab (opt-in design.session_destroy).",
    capability: "design.session_destroy",
    mutating: true,
    inputShape: DocCloseShape,
    inputSchema: DocCloseSchema,
    handler: async (input, ctx) => {
      if (input.tabId !== undefined) {
        const tabId = typeof input.tabId === "string" ? input.tabId.trim() : "";
        if (!tabId) {
          return jsonError({ ok: false, code: "invalid_input", message: "tabId must not be blank when provided" });
        }
        return fromAdapterResult(await ctx.adapter.invokeEda("dmt_EditorControl", "closeDocument", { params: [tabId] }, mutOpts(input)));
      }
      return fromAdapterResult(await ctx.adapter.invokeEda("dmt_EditorControl", "closeDocument", { params: [] }, mutOpts(input)));
    },
  },
];

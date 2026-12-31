import path from "node:path";
import { SafeParamValue, checkDeniedWriteFilename, hasSensitiveParentDir, isCapabilityEnabled, precheckRawPathSyntax, validateHostPath } from "@jlceda-typed-mcp/core";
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
  action: z
    .enum([
      "create",
      "copy",
      "modify_name",
      "modify_description",
      "modify_title_block",
      "reorder_pages",
      "preview_source_add",
      "preview_source_update",
      "preview_virtual_open",
    ])
    .optional(),
  kind: z.enum(["project", "folder", "board", "schematic", "schematic_page", "pcb", "panel"]),
  params: z.array(SafeParamValue).max(16),
  timeoutMs: TimeoutField,
};
const ProjectCreateSchema = z.object(ProjectCreateShape);

const EditorOpenShape = {
  session: SessionReq,
  kind: z.enum(["project", "document", "library_document", "pcb_2d_preview", "pcb_3d_preview", "activate_document"]),
  params: z.array(SafeParamValue).max(8),
  timeoutMs: TimeoutField,
};
const EditorOpenSchema = z.object(EditorOpenShape);

const LibCreateShape = {
  session: SessionReq,
  action: z
    .enum(["create", "copy", "modify", "open_in_editor", "open_project_in_editor", "open_symbol_in_editor"])
    .optional(),
  kind: z.enum([
    "symbol",
    "footprint",
    "device",
    "cbb",
    "3d_model",
    "sim_model",
    "panel_library",
    "classification_primary",
    "classification_secondary",
  ]),
  params: z.array(SafeParamValue).max(16),
  timeoutMs: TimeoutField,
};
const LibCreateSchema = z.object(LibCreateShape);

const ProjectManageShape = {
  session: SessionReq,
  action: z.enum([
    "copy_project",
    "move_project",
    "move_project_to_folder",
    "modify_collaboration_mode",
    "toggle_workspace",
    "move_folder_to_folder",
    "set_keep_one_board",
  ]),
  params: z.array(SafeParamValue).max(12),
  timeoutMs: TimeoutField,
};
const ProjectManageSchema = z.object(ProjectManageShape);

const ProjectDeleteShape = {
  session: SessionReq,
  kind: z.enum(["project", "folder", "board", "preview_source_board"]),
  params: z.array(SafeParamValue).max(4),
  timeoutMs: TimeoutField,
};
const ProjectDeleteSchema = z.object(ProjectDeleteShape);

const SchDeleteShape = {
  session: SessionReq,
  kind: z.enum(["schematic", "schematic_page", "preview_source_schematic", "preview_source_page"]),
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
    "preview_source_pcb",
  ]),
  params: z.array(SafeParamValue).max(8),
  timeoutMs: TimeoutField,
};
const PcbDeleteSchema = z.object(PcbDeleteShape);

const LibDeleteShape = {
  session: SessionReq,
  kind: z.enum([
    "symbol",
    "footprint",
    "device",
    "cbb",
    "3d_model",
    "sim_model",
    "panel_library",
    "classification",
    "classification_uuid",
    "classification_index",
  ]),
  params: z.array(SafeParamValue).max(8),
  timeoutMs: TimeoutField,
};
const LibDeleteSchema = z.object(LibDeleteShape);

const DocCloseShape = {
  session: SessionReq,
  action: z.enum(["close_document", "preview_close_virtual_project"]).optional(),
  tabId: z.string().min(1).max(256).optional(),
  params: z.array(SafeParamValue).max(4).optional(),
  timeoutMs: TimeoutField,
};
const DocCloseSchema = z.object(DocCloseShape);

const PROJECT_OP_MAP: Record<string, [string, string]> = {
  "create:project": ["dmt_Project", "createProject"],
  "create:folder": ["dmt_Folder", "createFolder"],
  "create:board": ["dmt_Board", "createBoard"],
  "create:schematic": ["dmt_Schematic", "createSchematic"],
  "create:schematic_page": ["dmt_Schematic", "createSchematicPage"],
  "create:pcb": ["dmt_Pcb", "createPcb"],
  "create:panel": ["dmt_Panel", "createPanel"],
  "copy:board": ["dmt_Board", "copyBoard"],
  "copy:schematic": ["dmt_Schematic", "copySchematic"],
  "copy:schematic_page": ["dmt_Schematic", "copySchematicPage"],
  "copy:pcb": ["dmt_Pcb", "copyPcb"],
  "copy:panel": ["dmt_Panel", "copyPanel"],
  "modify_name:project": ["dmt_Project", "modifyProjectFriendlyName"],
  "modify_name:folder": ["dmt_Folder", "modifyFolderName"],
  "modify_name:board": ["dmt_Board", "modifyBoardName"],
  "modify_name:schematic": ["dmt_Schematic", "modifySchematicName"],
  "modify_name:schematic_page": ["dmt_Schematic", "modifySchematicPageName"],
  "modify_name:pcb": ["dmt_Pcb", "modifyPcbName"],
  "modify_name:panel": ["dmt_Panel", "modifyPanelName"],
  "modify_description:project": ["dmt_Project", "modifyProjectDescription"],
  "modify_description:folder": ["dmt_Folder", "modifyFolderDescription"],
  "modify_title_block:schematic_page": ["dmt_Schematic", "modifySchematicPageTitleBlock"],
  "reorder_pages:schematic": ["dmt_Schematic", "reorderSchematicPages"],
  "preview_source_add:board": ["dmt_SourceBoard", "addBoard"],
  "preview_source_add:pcb": ["dmt_SourcePcb", "addPcb"],
  "preview_source_update:pcb": ["dmt_SourcePcb", "updatePcb"],
  "preview_source_add:schematic": ["dmt_SourceSchematic", "addSchematic"],
  "preview_source_add:schematic_page": ["dmt_SourceSchematic", "addPage"],
  "preview_source_update:schematic_page": ["dmt_SourceSchematic", "updatePage"],
  "preview_virtual_open:project": ["dmt_SourceProject", "virtualOpenProject"],
};

const OPEN_MAP: Record<string, [string, string]> = {
  project: ["dmt_Project", "openProject"],
  document: ["dmt_EditorControl", "openDocument"],
  library_document: ["dmt_EditorControl", "openLibraryDocument"],
  pcb_2d_preview: ["dmt_EditorControl", "openPcb2DPreview"],
  pcb_3d_preview: ["dmt_EditorControl", "openPcb3DPreview"],
  activate_document: ["dmt_EditorControl", "activateDocument"],
};

const LIB_OP_MAP: Record<string, [string, string]> = {
  "create:symbol": ["lib_Symbol", "create"],
  "create:footprint": ["lib_Footprint", "create"],
  "create:device": ["lib_Device", "create"],
  "create:cbb": ["lib_Cbb", "create"],
  "create:3d_model": ["lib_3DModel", "create"],
  "create:sim_model": ["lib_SimulationModel", "create"],
  "create:panel_library": ["lib_PanelLibrary", "create"],
  "create:classification_primary": ["lib_Classification", "createPrimary"],
  "create:classification_secondary": ["lib_Classification", "createSecondary"],
  "copy:symbol": ["lib_Symbol", "copy"],
  "copy:footprint": ["lib_Footprint", "copy"],
  "copy:device": ["lib_Device", "copy"],
  "copy:cbb": ["lib_Cbb", "copy"],
  "copy:3d_model": ["lib_3DModel", "copy"],
  "copy:sim_model": ["lib_SimulationModel", "copy"],
  "copy:panel_library": ["lib_PanelLibrary", "copy"],
  "modify:symbol": ["lib_Symbol", "modify"],
  "modify:footprint": ["lib_Footprint", "modify"],
  "modify:device": ["lib_Device", "modify"],
  "modify:cbb": ["lib_Cbb", "modify"],
  "modify:3d_model": ["lib_3DModel", "modify"],
  "modify:sim_model": ["lib_SimulationModel", "modify"],
  "modify:panel_library": ["lib_PanelLibrary", "modify"],
  "open_in_editor:symbol": ["lib_Symbol", "openInEditor"],
  "open_in_editor:footprint": ["lib_Footprint", "openInEditor"],
  "open_in_editor:panel_library": ["lib_PanelLibrary", "openInEditor"],
  "open_project_in_editor:cbb": ["lib_Cbb", "openProjectInEditor"],
  "open_symbol_in_editor:cbb": ["lib_Cbb", "openSymbolInEditor"],
};

const MANAGE_MAP: Record<string, [string, string]> = {
  copy_project: ["dmt_Project", "copyProject"],
  move_project: ["dmt_Project", "moveProject"],
  move_project_to_folder: ["dmt_Project", "moveProjectToFolder"],
  modify_collaboration_mode: ["dmt_Project", "modifyProjectCollaborationMode"],
  toggle_workspace: ["dmt_Workspace", "toggleToWorkspace"],
  move_folder_to_folder: ["dmt_Folder", "moveFolderToFolder"],
  set_keep_one_board: ["sys_Environment", "setKeepProjectHasOnlyOneBoard"],
};

const PROJ_DEL_MAP: Record<string, [string, string]> = {
  project: ["dmt_Project", "deleteProject"],
  folder: ["dmt_Folder", "deleteFolder"],
  board: ["dmt_Board", "deleteBoard"],
  preview_source_board: ["dmt_SourceBoard", "removeBoard"],
};

const SCH_DEL_MAP: Record<string, [string, string]> = {
  schematic: ["dmt_Schematic", "deleteSchematic"],
  schematic_page: ["dmt_Schematic", "deleteSchematicPage"],
  preview_source_schematic: ["dmt_SourceSchematic", "removeSchematic"],
  preview_source_page: ["dmt_SourceSchematic", "removePage"],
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
  preview_source_pcb: ["dmt_SourcePcb", "removePcb"],
};

const LIB_DEL_MAP: Record<string, [string, string]> = {
  symbol: ["lib_Symbol", "delete"],
  footprint: ["lib_Footprint", "delete"],
  device: ["lib_Device", "delete"],
  cbb: ["lib_Cbb", "delete"],
  "3d_model": ["lib_3DModel", "delete"],
  sim_model: ["lib_SimulationModel", "delete"],
  panel_library: ["lib_PanelLibrary", "delete"],
  classification: ["lib_Classification", "deleteClassification"],
  classification_uuid: ["lib_Classification", "deleteByUuid"],
  classification_index: ["lib_Classification", "deleteByIndex"],
};

export const PROJECT_TOOLS: readonly RegisteredToolDef[] = [
  {
    name: "eda_project_create",
    description:
      "Create, copy, rename, or update description/title-block/page-order for projects, folders, boards, schematics, pages, PCBs, or panels; also [preview] preview_source_add/update & preview_virtual_open (action defaults to create) (design.project_create).",
    capability: "design.project_create",
    mutating: true,
    inputShape: ProjectCreateShape,
    inputSchema: ProjectCreateSchema,
    handler: async (input, ctx) => {
      const opKey = `${String(input.action ?? "create")}:${String(input.kind)}`;
      const target = PROJECT_OP_MAP[opKey];
      if (!target) {
        return jsonError({ ok: false, code: "invalid_input", message: `Unsupported project operation: ${opKey}` });
      }
      let params = input.params as unknown[];
      if (opKey === "preview_virtual_open:project") {
        const opts = params[0];
        if (opts && typeof opts === "object" && !Array.isArray(opts) && Object.hasOwn(opts, "cPath") && (opts as Record<string, unknown>).cPath !== undefined) {
          const rawPath = (opts as Record<string, unknown>).cPath;
          if (typeof rawPath !== "string" || !rawPath.trim() || rawPath.length > 1024) {
            return jsonError({ ok: false, code: "invalid_input", message: "cPath must be a non-empty string (<= 1024 chars) when provided" });
          }
          if (!isCapabilityEnabled(ctx.capabilities, "host.fs_read_allowlist")) {
            return jsonError({
              ok: false,
              code: "capability_disabled",
              capability: "host.fs_read_allowlist",
              message: 'Server policy denied preview_virtual_open with "cPath": requires capability "host.fs_read_allowlist".',
              details: { deniedBy: "server" },
            });
          }
          const syntax = precheckRawPathSyntax(rawPath);
          if (!syntax.ok) {
            return jsonError({ ok: false, code: "path_denied", message: `cPath denied (${syntax.code}): ${syntax.message}` });
          }
          const rawSensitive = hasSensitiveParentDir(rawPath);
          if (rawSensitive) {
            return jsonError({ ok: false, code: "path_denied", message: `cPath inside sensitive "${rawSensitive}" is forbidden` });
          }
          const check = validateHostPath(rawPath, { allowedHostDirs: ctx.allowedHostDirs, mode: "read" });
          if (!check.ok) {
            return jsonError({ ok: false, code: "path_denied", message: `cPath denied (${check.code}): ${check.message}` });
          }
          const resolvedSensitive = hasSensitiveParentDir(check.resolvedPath);
          if (resolvedSensitive) {
            return jsonError({ ok: false, code: "path_denied", message: `cPath inside sensitive "${resolvedSensitive}" is forbidden` });
          }
          const baseName = path.basename(check.resolvedPath);
          const dotCheck = checkDeniedWriteFilename(baseName);
          if (dotCheck.denied && (baseName.startsWith(".") || baseName.toLowerCase() === "authorized_keys")) {
            return jsonError({ ok: false, code: "path_denied", message: "Opening sensitive dotfile/key file via cPath is forbidden" });
          }
          params = [{ ...(opts as Record<string, unknown>), cPath: check.resolvedPath }, ...params.slice(1)];
        }
      }
      return fromAdapterResult(await ctx.adapter.invokeEda(target[0], target[1], { params }, mutOpts(input)));
    },
  },
  {
    name: "eda_editor_open",
    description: "Open or activate a project, document, library document, or 2D/3D PCB preview inside the editor (design.project_create).",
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
    description:
      "Create, copy, modify, or open library entries (symbol, footprint, device, cbb, 3d_model [copy/modify only; create requires Blob], sim_model [data props only], panel_library, classifications; action defaults to create) (design.project_create).",
    capability: "design.project_create",
    mutating: true,
    inputShape: LibCreateShape,
    inputSchema: LibCreateSchema,
    handler: async (input, ctx) => {
      const opKey = `${String(input.action ?? "create")}:${String(input.kind)}`;
      const target = LIB_OP_MAP[opKey];
      if (!target) {
        return jsonError({ ok: false, code: "invalid_input", message: `Unsupported library operation: ${opKey}` });
      }
      return fromAdapterResult(await ctx.adapter.invokeEda(target[0], target[1], { params: input.params }, mutOpts(input)));
    },
  },
  {
    name: "eda_project_manage",
    description:
      "Copy/move projects or folders, modify collaboration mode, set single-board flag, or switch workspace (toggle_workspace -> dmt_Workspace.toggleToWorkspace) (opt-in design.project_manage).",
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
    description: "Delete a project, folder, or board (incl. [preview] preview_source_board) (opt-in high-risk design.project_delete).",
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
    description: "Delete a schematic or schematic page (incl. [preview] preview_source_schematic/page) (opt-in high-risk design.sch_delete).",
    capability: "design.sch_delete",
    mutating: true,
    inputShape: SchDeleteShape,
    inputSchema: SchDeleteSchema,
    handler: async (input, ctx) => {
      const target = SCH_DEL_MAP[String(input.kind)]!;
      return fromAdapterResult(await ctx.adapter.invokeEda(target[0], target[1], { params: input.params }, mutOpts(input)));
    },
  },
  {
    name: "eda_pcb_delete",
    description:
      "Delete PCB/panel (incl. [preview] preview_source_pcb), clear routing, remove layer, or delete/remove DRC rules, net classes, diff pairs, equal-length or pad-pair groups (opt-in high-risk design.pcb_delete).",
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
    description: "Close an open editor document tab or [preview] close a virtual project (action='preview_close_virtual_project') (opt-in design.session_destroy).",
    capability: "design.session_destroy",
    mutating: true,
    inputShape: DocCloseShape,
    inputSchema: DocCloseSchema,
    handler: async (input, ctx) => {
      if (input.action === "preview_close_virtual_project") {
        return fromAdapterResult(
          await ctx.adapter.invokeEda("dmt_SourceProject", "closeVirtualProject", { params: input.params ?? [] }, mutOpts(input)),
        );
      }
      if (input.params !== undefined) {
        return jsonError({ ok: false, code: "invalid_input", message: "params is only supported for action='preview_close_virtual_project'" });
      }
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

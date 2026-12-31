import type { CapabilityId } from "./capabilities.js";

/**
 * Preview APIs declared in `@jlceda/pro-api-types` that are NOT present in
 * `packages/core/data/eda-api-catalog.json` (`doc.api@4.1.148`).
 *
 * They remain gated by their owning domain capabilities (`design.read`,
 * `design.sch_edit`, `design.project_create`, `design.*_delete`, etc.) and are
 * exposed strictly via `preview_*` tool actions/kinds so callers know they may be
 * absent or behave differently on older editor builds.
 */
export const PREVIEW_PRO_API_METHODS: Readonly<Record<string, CapabilityId>> = Object.freeze({
  // Read-only (design.read)
  "sch_Net.getCurrentProjectAllNets": "design.read",
  "sch_Net.getAllNets": "design.read",
  "sch_Net.getNet": "design.read",
  "sch_Net.getAllNetsName": "design.read",
  "sch_SourceDrc.check": "design.read",
  "sch_SourceNet.getConnections": "design.read",
  "sch_SourceNetlist.getNetlistInRegion": "design.read",
  "sch_PrimitiveGenericPort.get": "design.read",
  "sch_PrimitiveGenericPort.getAll": "design.read",
  "dmt_SourceBoard.getBoard": "design.read",
  "dmt_SourceBoard.getAllBoards": "design.read",
  "dmt_SourceProject.getAllVirtualOpenedProjects": "design.read",
  "sys_DeviceStandardization.getPendingDevices": "design.read",
  "pnl_Drc.check": "design.read",
  "pnl_Layer.getAllLayers": "design.read",
  "pnl_Layer.getCurrentLayer": "design.read",
  "pnl_Layer.selectLayer": "design.read",
  "pnl_Layer.getLayerScheme": "design.read",
  "pnl_ManufactureData.getSvgString": "design.read",
  "pnl_ManufactureData.getPreviewSvg": "design.read",
  "pnl_ManufactureData.getPdfFile": "design.read",
  "pnl_Primitive.getPrimitiveTypeByPrimitiveId": "design.read",
  "pnl_Primitive.getPrimitiveByPrimitiveId": "design.read",
  "pnl_Primitive.getPrimitivesBBox": "design.read",
  "pnl_Primitive.getCommonState": "design.read",

  // Edit (design.sch_edit / design.project_create)
  "sch_PrimitiveGenericPort.create": "design.sch_edit",
  "sch_PrimitiveGenericPort.modify": "design.sch_edit",
  "sch_PrimitiveGenericPort.delete": "design.sch_edit",
  "sys_DeviceStandardization.applyDevices": "design.sch_edit",
  "dmt_SourceBoard.addBoard": "design.project_create",
  "dmt_SourcePcb.addPcb": "design.project_create",
  "dmt_SourcePcb.updatePcb": "design.project_create",
  "dmt_SourceProject.virtualOpenProject": "design.project_create",
  "dmt_SourceSchematic.addSchematic": "design.project_create",
  "dmt_SourceSchematic.addPage": "design.project_create",
  "dmt_SourceSchematic.updatePage": "design.project_create",

  // Opt-in high-risk lifecycle / delete
  "dmt_SourceProject.closeVirtualProject": "design.session_destroy",
  "dmt_SourceBoard.removeBoard": "design.project_delete",
  "dmt_SourcePcb.removePcb": "design.pcb_delete",
  "dmt_SourceSchematic.removeSchematic": "design.sch_delete",
  "dmt_SourceSchematic.removePage": "design.sch_delete",
});

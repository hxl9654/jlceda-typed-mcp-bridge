import { checkDeniedWriteFilename } from "@jlceda-typed-mcp/core/browser";
import { PathDeniedError, assertSafeEditorPath, getParams, makeBlob, makeDirect, type MethodInvoker } from "./dispatcher-helpers.js";

const virtualOpenDirect = makeDirect("dmt_SourceProject", "virtualOpenProject");
const VIRTUAL_OPEN_INVOKER: MethodInvoker = async (eda, args) => {
  const opts = getParams(args)[0];
  if (opts && typeof opts === "object" && !Array.isArray(opts) && Object.hasOwn(opts, "cPath") && (opts as { cPath?: unknown }).cPath !== undefined) {
    const cPath = (opts as { cPath?: unknown }).cPath;
    if (typeof cPath !== "string") {
      throw new Error("Invalid cPath argument for dmt_SourceProject.virtualOpenProject");
    }
    assertSafeEditorPath(cPath);
    const segs = cPath.replace(/\\/g, "/").split("/").filter((s) => s.length > 0 && s !== ".");
    const baseName = segs[segs.length - 1] ?? "";
    const dotCheck = checkDeniedWriteFilename(baseName);
    if (dotCheck.denied && (baseName.startsWith(".") || baseName.toLowerCase() === "authorized_keys")) {
      throw new PathDeniedError("denied_extension", "Opening sensitive dotfile/key file via cPath is forbidden");
    }
  }
  return await virtualOpenDirect(eda, args);
};

/**
 * Preview in-editor handlers matching `PREVIEW_EDA_STUBS` key-for-key.
 * Backed by `@jlceda/pro-api-types` declarations absent from `doc.api@4.1.148`.
 */
export const PREVIEW_EXTENSION_HANDLERS: Readonly<Record<string, MethodInvoker>> = Object.freeze({
  "sch_Net.getCurrentProjectAllNets": makeDirect("sch_Net", "getCurrentProjectAllNets"),
  "sch_Net.getAllNets": makeDirect("sch_Net", "getAllNets"),
  "sch_Net.getNet": makeDirect("sch_Net", "getNet"),
  "sch_Net.getAllNetsName": makeDirect("sch_Net", "getAllNetsName"),
  "sch_SourceDrc.check": makeDirect("sch_SourceDrc", "check"),
  "sch_SourceNet.getConnections": makeDirect("sch_SourceNet", "getConnections"),
  "sch_SourceNetlist.getNetlistInRegion": makeDirect("sch_SourceNetlist", "getNetlistInRegion"),
  "sch_PrimitiveGenericPort.get": makeDirect("sch_PrimitiveGenericPort", "get"),
  "sch_PrimitiveGenericPort.getAll": makeDirect("sch_PrimitiveGenericPort", "getAll"),
  "sch_PrimitiveGenericPort.create": makeDirect("sch_PrimitiveGenericPort", "create"),
  "sch_PrimitiveGenericPort.modify": makeDirect("sch_PrimitiveGenericPort", "modify"),
  "sch_PrimitiveGenericPort.delete": makeDirect("sch_PrimitiveGenericPort", "delete"),
  "dmt_SourceBoard.getBoard": makeDirect("dmt_SourceBoard", "getBoard"),
  "dmt_SourceBoard.getAllBoards": makeDirect("dmt_SourceBoard", "getAllBoards"),
  "dmt_SourceBoard.addBoard": makeDirect("dmt_SourceBoard", "addBoard"),
  "dmt_SourceBoard.removeBoard": makeDirect("dmt_SourceBoard", "removeBoard"),
  "dmt_SourcePcb.addPcb": makeDirect("dmt_SourcePcb", "addPcb"),
  "dmt_SourcePcb.updatePcb": makeDirect("dmt_SourcePcb", "updatePcb"),
  "dmt_SourcePcb.removePcb": makeDirect("dmt_SourcePcb", "removePcb"),
  "dmt_SourceProject.virtualOpenProject": VIRTUAL_OPEN_INVOKER,
  "dmt_SourceProject.closeVirtualProject": makeDirect("dmt_SourceProject", "closeVirtualProject"),
  "dmt_SourceProject.getAllVirtualOpenedProjects": makeDirect("dmt_SourceProject", "getAllVirtualOpenedProjects"),
  "dmt_SourceSchematic.addSchematic": makeDirect("dmt_SourceSchematic", "addSchematic"),
  "dmt_SourceSchematic.addPage": makeDirect("dmt_SourceSchematic", "addPage"),
  "dmt_SourceSchematic.updatePage": makeDirect("dmt_SourceSchematic", "updatePage"),
  "dmt_SourceSchematic.removeSchematic": makeDirect("dmt_SourceSchematic", "removeSchematic"),
  "dmt_SourceSchematic.removePage": makeDirect("dmt_SourceSchematic", "removePage"),
  "sys_DeviceStandardization.getPendingDevices": makeDirect("sys_DeviceStandardization", "getPendingDevices"),
  "sys_DeviceStandardization.applyDevices": makeDirect("sys_DeviceStandardization", "applyDevices"),
  "pnl_Drc.check": makeDirect("pnl_Drc", "check"),
  "pnl_Layer.getAllLayers": makeDirect("pnl_Layer", "getAllLayers"),
  "pnl_Layer.getCurrentLayer": makeDirect("pnl_Layer", "getCurrentLayer"),
  "pnl_Layer.selectLayer": makeDirect("pnl_Layer", "selectLayer"),
  "pnl_Layer.getLayerScheme": makeDirect("pnl_Layer", "getLayerScheme"),
  "pnl_ManufactureData.getSvgString": makeDirect("pnl_ManufactureData", "getSvgString"),
  "pnl_ManufactureData.getPreviewSvg": makeDirect("pnl_ManufactureData", "getPreviewSvg"),
  "pnl_ManufactureData.getPdfFile": makeBlob("pnl_ManufactureData", "getPdfFile"),
  "pnl_Primitive.getPrimitiveTypeByPrimitiveId": makeDirect("pnl_Primitive", "getPrimitiveTypeByPrimitiveId"),
  "pnl_Primitive.getPrimitiveByPrimitiveId": makeDirect("pnl_Primitive", "getPrimitiveByPrimitiveId"),
  "pnl_Primitive.getPrimitivesBBox": makeDirect("pnl_Primitive", "getPrimitivesBBox"),
  "pnl_Primitive.getCommonState": makeDirect("pnl_Primitive", "getCommonState"),
});

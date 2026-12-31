import { DENIED_WRITE_BASENAMES, DENIED_WRITE_EXTENSIONS, SENSITIVE_PARENT_DIRS } from "@jlceda-typed-mcp/core";
import { blobCall, directCall } from "./stubs-helpers.js";

const SENSITIVE_DIRS_JSON = JSON.stringify([...SENSITIVE_PARENT_DIRS]);
const DENIED_EXT_JSON = JSON.stringify([...DENIED_WRITE_EXTENSIONS]);
const DENIED_BASE_JSON = JSON.stringify([...DENIED_WRITE_BASENAMES]);
const VIRTUAL_OPEN_STUB =
  `const __params = Array.isArray(__CLI__.args?.params) ? __CLI__.args.params : [];` +
  `const __opts = __params[0];` +
  `if (__opts && typeof __opts === "object" && !Array.isArray(__opts) && Object.hasOwn(__opts, "cPath") && __opts.cPath !== undefined) {` +
  `  const __p = __opts.cPath;` +
  `  const __ctrlRe = /[\\x00-\\x1f\\x7f-\\x9f\\u00ad\\u061c\\u200b-\\u200f\\u202a-\\u202e\\u2060\\u2066-\\u2069\\ufeff]/;` +
  `  const __reservedRe = /^(?:CON|PRN|AUX|NUL|CONIN\\$|CONOUT\\$|CLOCK\\$|COM[0-9\\u00b9\\u00b2\\u00b3]|LPT[0-9\\u00b9\\u00b2\\u00b3]) *(?:\\..*)?$/i;` +
  `  const __sensitiveDirs = new Set(${SENSITIVE_DIRS_JSON});` +
  `  const __deniedExt = new Set(${DENIED_EXT_JSON});` +
  `  const __deniedBase = new Set(${DENIED_BASE_JSON});` +
  `  if (typeof __p !== "string" || !__p || __p.length > 1024 || __ctrlRe.test(__p)) throw new Error("Invalid cPath");` +
  `  if (/^(?:\\\\\\\\|\\/\\/|\\\\\\/|\\/\\\\)/.test(__p) || /^[A-Za-z]:[^\\\\/]/.test(__p)) throw new Error("Invalid cPath");` +
  `  if (!(/^[A-Za-z]:[\\\\/]/.test(__p) || __p.startsWith("/"))) throw new Error("Invalid cPath");` +
  `  const __check = /^[A-Za-z]:/.test(__p) ? __p.slice(2) : __p;` +
  `  if (__check.includes(":") || __check.includes("~") || /[*?<>|"]/.test(__check) || /(?:^|[\\\\/])\\.\\.(?:[\\\\/]|$)/.test(__p)) throw new Error("Invalid cPath");` +
  `  const __segs = __check.replace(/\\\\/g, "/").split("/").filter((s) => s.length > 0 && s !== ".");` +
  `  if (__segs.length === 0) throw new Error("Invalid cPath");` +
  `  for (let i = 0; i < __segs.length; i++) {` +
  `    const __s = __segs[i];` +
  `    if (/[. ]$/.test(__s)) throw new Error("Invalid cPath");` +
  `    if (__reservedRe.test(__s) || __sensitiveDirs.has(__s.toLowerCase())) throw new Error("Invalid cPath");` +
  `  }` +
  `  const __base = (__segs[__segs.length - 1] || "").toLowerCase();` +
  `  if (__base.startsWith(".") && (__deniedBase.has(__base) || __base.startsWith(".env.") || __deniedExt.has(__base))) throw new Error("Invalid cPath");` +
  `  if (__base === "authorized_keys") throw new Error("Invalid cPath");` +
  `}` +
  `return await eda.dmt_SourceProject.virtualOpenProject(...__params);`;

/**
 * Preview static stubs backed by `PREVIEW_PRO_API_METHODS`
 * (`@jlceda/pro-api-types` declarations absent from `doc.api@4.1.148`).
 */
export const PREVIEW_EDA_STUBS: Readonly<Record<string, string>> = Object.freeze({
  "sch_Net.getCurrentProjectAllNets": directCall("eda.sch_Net.getCurrentProjectAllNets"),
  "sch_Net.getAllNets": directCall("eda.sch_Net.getAllNets"),
  "sch_Net.getNet": directCall("eda.sch_Net.getNet"),
  "sch_Net.getAllNetsName": directCall("eda.sch_Net.getAllNetsName"),
  "sch_SourceDrc.check": directCall("eda.sch_SourceDrc.check"),
  "sch_SourceNet.getConnections": directCall("eda.sch_SourceNet.getConnections"),
  "sch_SourceNetlist.getNetlistInRegion": directCall("eda.sch_SourceNetlist.getNetlistInRegion"),
  "sch_PrimitiveGenericPort.get": directCall("eda.sch_PrimitiveGenericPort.get"),
  "sch_PrimitiveGenericPort.getAll": directCall("eda.sch_PrimitiveGenericPort.getAll"),
  "sch_PrimitiveGenericPort.create": directCall("eda.sch_PrimitiveGenericPort.create"),
  "sch_PrimitiveGenericPort.modify": directCall("eda.sch_PrimitiveGenericPort.modify"),
  "sch_PrimitiveGenericPort.delete": directCall("eda.sch_PrimitiveGenericPort.delete"),
  "dmt_SourceBoard.getBoard": directCall("eda.dmt_SourceBoard.getBoard"),
  "dmt_SourceBoard.getAllBoards": directCall("eda.dmt_SourceBoard.getAllBoards"),
  "dmt_SourceBoard.addBoard": directCall("eda.dmt_SourceBoard.addBoard"),
  "dmt_SourceBoard.removeBoard": directCall("eda.dmt_SourceBoard.removeBoard"),
  "dmt_SourcePcb.addPcb": directCall("eda.dmt_SourcePcb.addPcb"),
  "dmt_SourcePcb.updatePcb": directCall("eda.dmt_SourcePcb.updatePcb"),
  "dmt_SourcePcb.removePcb": directCall("eda.dmt_SourcePcb.removePcb"),
  "dmt_SourceProject.virtualOpenProject": VIRTUAL_OPEN_STUB,
  "dmt_SourceProject.closeVirtualProject": directCall("eda.dmt_SourceProject.closeVirtualProject"),
  "dmt_SourceProject.getAllVirtualOpenedProjects": directCall("eda.dmt_SourceProject.getAllVirtualOpenedProjects"),
  "dmt_SourceSchematic.addSchematic": directCall("eda.dmt_SourceSchematic.addSchematic"),
  "dmt_SourceSchematic.addPage": directCall("eda.dmt_SourceSchematic.addPage"),
  "dmt_SourceSchematic.updatePage": directCall("eda.dmt_SourceSchematic.updatePage"),
  "dmt_SourceSchematic.removeSchematic": directCall("eda.dmt_SourceSchematic.removeSchematic"),
  "dmt_SourceSchematic.removePage": directCall("eda.dmt_SourceSchematic.removePage"),
  "sys_DeviceStandardization.getPendingDevices": directCall("eda.sys_DeviceStandardization.getPendingDevices"),
  "sys_DeviceStandardization.applyDevices": directCall("eda.sys_DeviceStandardization.applyDevices"),
  "pnl_Drc.check": directCall("eda.pnl_Drc.check"),
  "pnl_Layer.getAllLayers": directCall("eda.pnl_Layer.getAllLayers"),
  "pnl_Layer.getCurrentLayer": directCall("eda.pnl_Layer.getCurrentLayer"),
  "pnl_Layer.selectLayer": directCall("eda.pnl_Layer.selectLayer"),
  "pnl_Layer.getLayerScheme": directCall("eda.pnl_Layer.getLayerScheme"),
  "pnl_ManufactureData.getSvgString": directCall("eda.pnl_ManufactureData.getSvgString"),
  "pnl_ManufactureData.getPreviewSvg": directCall("eda.pnl_ManufactureData.getPreviewSvg"),
  "pnl_ManufactureData.getPdfFile": blobCall("eda.pnl_ManufactureData.getPdfFile"),
  "pnl_Primitive.getPrimitiveTypeByPrimitiveId": directCall("eda.pnl_Primitive.getPrimitiveTypeByPrimitiveId"),
  "pnl_Primitive.getPrimitiveByPrimitiveId": directCall("eda.pnl_Primitive.getPrimitiveByPrimitiveId"),
  "pnl_Primitive.getPrimitivesBBox": directCall("eda.pnl_Primitive.getPrimitivesBBox"),
  "pnl_Primitive.getCommonState": directCall("eda.pnl_Primitive.getCommonState"),
});

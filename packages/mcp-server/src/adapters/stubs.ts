import {
  DENIED_WRITE_BASENAMES,
  DENIED_WRITE_EXTENSIONS,
  SENSITIVE_PARENT_DIRS,
} from "@jlceda-typed-mcp/core";
import { EXTRA_EDA_STUBS } from "./stubs-extra.js";
import { PREVIEW_EDA_STUBS } from "./stubs-preview.js";
import { blobCall, directCall, polygonCall } from "./stubs-helpers.js";

/**
 * Frozen static JS call stubs for typed tools.
 *
 * Security invariants:
 * - Zero free-JS string interpolation: user inputs travel strictly via `__CLI__.args`.
 * - Zero dynamic `eda[ns][method]` subscript dispatch: every stub references one literal
 *   `eda.<namespace>.<method>` target verified against `packages/core/data/eda-api-catalog.json`
 *   (or `SUPPLEMENTAL_VERIFIED_METHODS` in `packages/core/src/catalog-engine.ts`).
 */

const DENIED_EXT_JSON = JSON.stringify([...DENIED_WRITE_EXTENSIONS]);
const DENIED_BASE_JSON = JSON.stringify([...DENIED_WRITE_BASENAMES]);
const SENSITIVE_DIRS_JSON = JSON.stringify([...SENSITIVE_PARENT_DIRS]);

const SAVE_FILE_STUB =
  `const __a = __CLI__.args ?? {};` +
  `const __max = 10 * 1024 * 1024;` +
  `const __maxB64 = Math.ceil((__max * 4) / 3) + 4;` +
  `const __ctrlRe = /[\\x00-\\x1f\\x7f-\\x9f\\u00ad\\u061c\\u200b-\\u200f\\u202a-\\u202e\\u2060\\u2066-\\u2069\\ufeff]/;` +
  `const __reservedRe = /^(?:CON|PRN|AUX|NUL|CONIN\\$|CONOUT\\$|CLOCK\\$|COM[0-9\\u00b9\\u00b2\\u00b3]|LPT[0-9\\u00b9\\u00b2\\u00b3]) *(?:\\..*)?$/i;` +
  `const __deniedExt = new Set(${DENIED_EXT_JSON});` +
  `const __deniedBase = new Set(${DENIED_BASE_JSON});` +
  `const __sensitiveDirs = new Set(${SENSITIVE_DIRS_JSON});` +
  `if (typeof __a.directory !== "string" || !__a.directory || __a.directory.length > 1025 || __a.directory.replace(/\\/$/, "").length > 1024 || __ctrlRe.test(__a.directory)) throw new Error("Invalid directory");` +
  `if (/^(?:\\\\\\\\|\\/\\/|\\\\\\/|\\/\\\\)/.test(__a.directory)) throw new Error("Invalid directory");` +
  `if (/^[A-Za-z]:[^\\\\/]/.test(__a.directory)) throw new Error("Invalid directory");` +
  `if (!(/^[A-Za-z]:[\\\\/]/.test(__a.directory) || __a.directory.startsWith("/"))) throw new Error("Invalid directory");` +
  `const __dirCheck = /^[A-Za-z]:/.test(__a.directory) ? __a.directory.slice(2) : __a.directory;` +
  `if (__dirCheck.includes(":") || __dirCheck.includes("~") || /[*?<>|"]/.test(__dirCheck) || /(?:^|[\\\\/])\\.\\.(?:[\\\\/]|$)/.test(__a.directory)) throw new Error("Invalid directory");` +
  `const __dirSegs = __dirCheck.replace(/\\\\/g, "/").split("/").filter((s) => s.length > 0 && s !== ".");` +
  `if (__dirSegs.length === 0) throw new Error("Invalid directory");` +
  `for (let i = 0; i < __dirSegs.length; i++) {` +
  `  const __s = __dirSegs[i];` +
  `  if (/[. ]$/.test(__s)) throw new Error("Invalid directory");` +
  `  if (__reservedRe.test(__s) || __sensitiveDirs.has(__s.toLowerCase())) throw new Error("Invalid directory");` +
  `}` +
  `if (typeof __a.fileName !== "string" || !__a.fileName || __ctrlRe.test(__a.fileName)) throw new Error("Invalid fileName");` +
  `if (/[\\\\/:*?<>|"]/.test(__a.fileName) || __a.fileName.includes("~") || __a.fileName === "." || __a.fileName === ".." || /[. ]$/.test(__a.fileName)) throw new Error("Invalid fileName");` +
  `if (new TextEncoder().encode(__a.fileName).byteLength > 255 || __reservedRe.test(__a.fileName)) throw new Error("Invalid fileName");` +
  `const __cleanBase = __a.fileName.replace(/[. ]+$/, "").toLowerCase();` +
  `if (__deniedBase.has(__cleanBase) || __cleanBase.startsWith(".env.") || /\\.so\\.\\d+(?:\\.\\d+)*$/i.test(__cleanBase) || /\\.exe\\.config$/i.test(__cleanBase)) throw new Error("Invalid fileName");` +
  `const __dotIdx = __cleanBase.lastIndexOf(".");` +
  `if (__dotIdx > 0 && __deniedExt.has(__cleanBase.slice(__dotIdx))) throw new Error("Invalid fileName");` +
  `if (__dotIdx === 0 && __deniedExt.has(__cleanBase)) throw new Error("Invalid fileName");` +
  `if ((typeof __a.contentBase64 === "string") === (typeof __a.contentText === "string")) throw new Error("Provide exactly one content payload");` +
  `const __mime = typeof __a.mimeType === "string" && /^[a-z0-9][a-z0-9!#$&^_.+-]{0,63}\\/[a-z0-9][a-z0-9!#$&^_.+-]{0,63}(?:\\s*;\\s*charset=[a-z0-9._-]{1,32})?$/i.test(__a.mimeType.trim()) ? __a.mimeType.trim() : undefined;` +
  `let __blob;` +
  `if (typeof __a.contentBase64 === "string") {` +
  `  if (__a.contentBase64.length > __maxB64 || !/^(?:[A-Za-z0-9+\\/]{4})*(?:[A-Za-z0-9+\\/]{2}==|[A-Za-z0-9+\\/]{3}=)?$/.test(__a.contentBase64)) throw new Error("Invalid or oversized contentBase64");` +
  `  const __bin = atob(__a.contentBase64);` +
  `  if (__bin.length > __max) throw new Error("Decoded payload exceeds 10 MiB limit");` +
  `  const __bytes = new Uint8Array(__bin.length);` +
  `  for (let i = 0; i < __bin.length; i++) __bytes[i] = __bin.charCodeAt(i);` +
  `  __blob = new Blob([__bytes], { type: __mime ?? "application/octet-stream" });` +
  `} else {` +
  `  if (__a.contentText.length > __max) throw new Error("contentText exceeds 10 MiB limit");` +
  `  const __encoded = new TextEncoder().encode(__a.contentText);` +
  `  if (__encoded.byteLength > __max) throw new Error("contentText exceeds 10 MiB limit");` +
  `  __blob = new Blob([__encoded], { type: __mime ?? "text/plain;charset=utf-8" });` +
  `}` +
  `const __normDir = __a.directory.replace(/\\\\/g, "/").replace(/\\/+$/, "") + "/";` +
  `return await eda.sys_FileSystem.saveFileToFileSystem(__normDir, __blob, __a.fileName);`;

export const STATIC_EDA_STUBS: Readonly<Record<string, string>> = Object.freeze({
  // Domain 0 — info.diagnostics
  "sys_Log.find": directCall("eda.sys_Log.find"),
  "sys_Log.sort": directCall("eda.sys_Log.sort"),

  // Domain 1 — design.read (project & document info)
  "dmt_Project.getCurrentProjectInfo": directCall("eda.dmt_Project.getCurrentProjectInfo"),
  "dmt_Board.getAllBoardsInfo": directCall("eda.dmt_Board.getAllBoardsInfo"),
  "dmt_Schematic.getAllSchematicsInfo": directCall("eda.dmt_Schematic.getAllSchematicsInfo"),
  "dmt_Schematic.getAllSchematicPagesInfo": directCall("eda.dmt_Schematic.getAllSchematicPagesInfo"),
  "dmt_Schematic.getCurrentSchematicPageInfo": directCall("eda.dmt_Schematic.getCurrentSchematicPageInfo"),
  "dmt_Pcb.getAllPcbsInfo": directCall("eda.dmt_Pcb.getAllPcbsInfo"),
  "dmt_Panel.getAllPanelsInfo": directCall("eda.dmt_Panel.getAllPanelsInfo"),
  "dmt_Workspace.getAllWorkspacesInfo": directCall("eda.dmt_Workspace.getAllWorkspacesInfo"),
  "dmt_Workspace.getCurrentWorkspaceInfo": directCall("eda.dmt_Workspace.getCurrentWorkspaceInfo"),
  "dmt_SelectControl.getCurrentDocumentInfo": directCall("eda.dmt_SelectControl.getCurrentDocumentInfo"),
  "dmt_EditorControl.getCurrentRenderedAreaImage": blobCall("eda.dmt_EditorControl.getCurrentRenderedAreaImage"),

  // Domain 1 — design.read (schematic)
  "sch_PrimitiveComponent.get": directCall("eda.sch_PrimitiveComponent.get"),
  "sch_PrimitiveComponent.getAll": directCall("eda.sch_PrimitiveComponent.getAll"),
  "sch_PrimitiveComponent.getAllPinsByPrimitiveId": directCall("eda.sch_PrimitiveComponent.getAllPinsByPrimitiveId"),
  "sch_PrimitiveComponent.getAllPrimitiveId": directCall("eda.sch_PrimitiveComponent.getAllPrimitiveId"),
  "sch_PrimitiveComponent.getAllPropertyNames": directCall("eda.sch_PrimitiveComponent.getAllPropertyNames"),
  "sch_Document.checkComponentOverlaps": directCall("eda.sch_Document.checkComponentOverlaps"),
  "sch_PrimitiveWire.get": directCall("eda.sch_PrimitiveWire.get"),
  "sch_PrimitiveWire.getAll": directCall("eda.sch_PrimitiveWire.getAll"),
  "sch_PrimitiveText.get": directCall("eda.sch_PrimitiveText.get"),
  "sch_PrimitiveText.getAll": directCall("eda.sch_PrimitiveText.getAll"),
  "sch_PrimitiveAttribute.get": directCall("eda.sch_PrimitiveAttribute.get"),
  "sch_PrimitiveAttribute.getAll": directCall("eda.sch_PrimitiveAttribute.getAll"),
  "sch_PrimitiveBus.get": directCall("eda.sch_PrimitiveBus.get"),
  "sch_PrimitiveBus.getAll": directCall("eda.sch_PrimitiveBus.getAll"),
  "sch_PrimitivePin.get": directCall("eda.sch_PrimitivePin.get"),
  "sch_PrimitivePin.getAll": directCall("eda.sch_PrimitivePin.getAll"),
  "sch_SelectControl.getSelectedPrimitives": directCall("eda.sch_SelectControl.getSelectedPrimitives"),
  "sch_Netlist.getNetlist": directCall("eda.sch_Netlist.getNetlist"),
  "sch_Drc.check": directCall("eda.sch_Drc.check"),

  // Domain 1 — design.read (PCB)
  "pcb_PrimitiveComponent.get": directCall("eda.pcb_PrimitiveComponent.get"),
  "pcb_PrimitiveComponent.getAll": directCall("eda.pcb_PrimitiveComponent.getAll"),
  "pcb_PrimitiveLine.get": directCall("eda.pcb_PrimitiveLine.get"),
  "pcb_PrimitiveLine.getAll": directCall("eda.pcb_PrimitiveLine.getAll"),
  "pcb_PrimitiveVia.get": directCall("eda.pcb_PrimitiveVia.get"),
  "pcb_PrimitiveVia.getAll": directCall("eda.pcb_PrimitiveVia.getAll"),
  "pcb_PrimitivePad.get": directCall("eda.pcb_PrimitivePad.get"),
  "pcb_PrimitivePad.getAll": directCall("eda.pcb_PrimitivePad.getAll"),
  "pcb_PrimitiveFill.get": directCall("eda.pcb_PrimitiveFill.get"),
  "pcb_PrimitiveFill.getAll": directCall("eda.pcb_PrimitiveFill.getAll"),
  "pcb_PrimitivePour.get": directCall("eda.pcb_PrimitivePour.get"),
  "pcb_PrimitivePour.getAll": directCall("eda.pcb_PrimitivePour.getAll"),
  "pcb_PrimitiveString.get": directCall("eda.pcb_PrimitiveString.get"),
  "pcb_PrimitiveString.getAll": directCall("eda.pcb_PrimitiveString.getAll"),
  "pcb_PrimitiveRegion.get": directCall("eda.pcb_PrimitiveRegion.get"),
  "pcb_PrimitiveRegion.getAll": directCall("eda.pcb_PrimitiveRegion.getAll"),
  "pcb_Layer.getAllLayers": directCall("eda.pcb_Layer.getAllLayers"),
  "pcb_Layer.getStackup": directCall("eda.pcb_Layer.getStackup"),
  "pcb_Net.getAllNetName": directCall("eda.pcb_Net.getAllNetName"),
  "pcb_Net.getAllNets": directCall("eda.pcb_Net.getAllNets"),
  "pcb_Net.getAllNetsName": directCall("eda.pcb_Net.getAllNetsName"),
  "pcb_Net.getAllPrimitivesByNet": directCall("eda.pcb_Net.getAllPrimitivesByNet"),
  "pcb_Net.getNet": directCall("eda.pcb_Net.getNet"),
  "pcb_Net.getNetColor": directCall("eda.pcb_Net.getNetColor"),
  "pcb_Net.getNetLength": directCall("eda.pcb_Net.getNetLength"),
  "pcb_Net.getNetlist": directCall("eda.pcb_Net.getNetlist"),
  "pcb_SelectControl.getSelectedPrimitives": directCall("eda.pcb_SelectControl.getSelectedPrimitives"),
  "pcb_Document.getRatlines": directCall("eda.pcb_Document.getRatlines"),
  "pcb_Document.getAutoJobStatus": directCall("eda.pcb_Document.getAutoJobStatus"),
  "pcb_Document.getAutoJobLog": directCall("eda.pcb_Document.getAutoJobLog"),
  "pcb_Document.getCanvasOrigin": directCall("eda.pcb_Document.getCanvasOrigin"),
  "pcb_Document.getCurrentFilterConfiguration": directCall("eda.pcb_Document.getCurrentFilterConfiguration"),
  "pcb_Document.getPrimitivesInRegion": directCall("eda.pcb_Document.getPrimitivesInRegion"),
  "pcb_Document.getPrimitiveAtPoint": directCall("eda.pcb_Document.getPrimitiveAtPoint"),
  "pcb_Drc.check": directCall("eda.pcb_Drc.check"),
  "pcb_Drc.checkDetailed": directCall("eda.pcb_Drc.checkDetailed"),
  "pcb_Drc.getDrcResult": directCall("eda.pcb_Drc.getDrcResult"),
  "pcb_Drc.getAllRuleConfigurations": directCall("eda.pcb_Drc.getAllRuleConfigurations"),
  "pcb_Drc.getRuleConfiguration": directCall("eda.pcb_Drc.getRuleConfiguration"),
  "pcb_Drc.getCurrentRuleConfiguration": directCall("eda.pcb_Drc.getCurrentRuleConfiguration"),
  "pcb_Drc.getCurrentRuleConfigurationName": directCall("eda.pcb_Drc.getCurrentRuleConfigurationName"),
  "pcb_Drc.getDefaultRuleConfigurationName": directCall("eda.pcb_Drc.getDefaultRuleConfigurationName"),
  "pcb_Drc.getNetRules": directCall("eda.pcb_Drc.getNetRules"),
  "pcb_Drc.getNetByNetRules": directCall("eda.pcb_Drc.getNetByNetRules"),
  "pcb_Drc.getRegionRules": directCall("eda.pcb_Drc.getRegionRules"),
  "pcb_Drc.getAllNetClasses": directCall("eda.pcb_Drc.getAllNetClasses"),
  "pcb_Drc.getAllDifferentialPairs": directCall("eda.pcb_Drc.getAllDifferentialPairs"),
  "pcb_Drc.getAllEqualLengthNetGroups": directCall("eda.pcb_Drc.getAllEqualLengthNetGroups"),
  "pcb_Drc.getAllPadPairGroups": directCall("eda.pcb_Drc.getAllPadPairGroups"),
  "pcb_Drc.getPadPairGroupMinWireLength": directCall("eda.pcb_Drc.getPadPairGroupMinWireLength"),
  "pcb_Dfm.checkDfm": directCall("eda.pcb_Dfm.checkDfm"),
  "pcb_Dfm.getDfmAvailability": directCall("eda.pcb_Dfm.getDfmAvailability"),
  "pcb_Dfm.getDfmRules": directCall("eda.pcb_Dfm.getDfmRules"),

  // Domain 1 — design.read (in-memory exports returning Blob/File)
  "sch_ManufactureData.getBomFile": blobCall("eda.sch_ManufactureData.getBomFile"),
  "sch_ManufactureData.getNetlistFile": blobCall("eda.sch_ManufactureData.getNetlistFile"),
  "sch_ManufactureData.getSvgFile": blobCall("eda.sch_ManufactureData.getSvgFile"),
  "sch_ManufactureData.getPngFile": blobCall("eda.sch_ManufactureData.getPngFile"),
  "pcb_ManufactureData.getGerberFile": blobCall("eda.pcb_ManufactureData.getGerberFile"),
  "pcb_ManufactureData.getBomFile": blobCall("eda.pcb_ManufactureData.getBomFile"),
  "pcb_ManufactureData.getNetlistFile": blobCall("eda.pcb_ManufactureData.getNetlistFile"),
  "pcb_ManufactureData.getPdfFile": blobCall("eda.pcb_ManufactureData.getPdfFile"),
  "pcb_ManufactureData.getDxfFile": blobCall("eda.pcb_ManufactureData.getDxfFile"),
  "pcb_ManufactureData.getPickAndPlaceFile": blobCall("eda.pcb_ManufactureData.getPickAndPlaceFile"),
  "pcb_ManufactureData.get3DFile": blobCall("eda.pcb_ManufactureData.get3DFile"),

  // Domain 2 — design.sch_edit
  "sch_PrimitiveWire.create": directCall("eda.sch_PrimitiveWire.create"),
  "sch_PrimitiveWire.modify": directCall("eda.sch_PrimitiveWire.modify"),
  "sch_PrimitiveWire.delete": directCall("eda.sch_PrimitiveWire.delete"),
  "sch_PrimitiveText.create": directCall("eda.sch_PrimitiveText.create"),
  "sch_PrimitiveText.modify": directCall("eda.sch_PrimitiveText.modify"),
  "sch_PrimitiveText.delete": directCall("eda.sch_PrimitiveText.delete"),
  "sch_PrimitiveRectangle.create": directCall("eda.sch_PrimitiveRectangle.create"),
  "sch_PrimitiveRectangle.modify": directCall("eda.sch_PrimitiveRectangle.modify"),
  "sch_PrimitiveRectangle.delete": directCall("eda.sch_PrimitiveRectangle.delete"),
  "sch_PrimitiveCircle.create": directCall("eda.sch_PrimitiveCircle.create"),
  "sch_PrimitiveCircle.modify": directCall("eda.sch_PrimitiveCircle.modify"),
  "sch_PrimitiveCircle.delete": directCall("eda.sch_PrimitiveCircle.delete"),
  "sch_PrimitiveArc.create": directCall("eda.sch_PrimitiveArc.create"),
  "sch_PrimitiveArc.modify": directCall("eda.sch_PrimitiveArc.modify"),
  "sch_PrimitiveArc.delete": directCall("eda.sch_PrimitiveArc.delete"),
  "sch_PrimitivePolygon.create": directCall("eda.sch_PrimitivePolygon.create"),
  "sch_PrimitivePolygon.modify": directCall("eda.sch_PrimitivePolygon.modify"),
  "sch_PrimitivePolygon.delete": directCall("eda.sch_PrimitivePolygon.delete"),
  "sch_PrimitiveAttribute.modify": directCall("eda.sch_PrimitiveAttribute.modify"),
  "sch_PrimitiveBus.create": directCall("eda.sch_PrimitiveBus.create"),
  "sch_PrimitiveBus.modify": directCall("eda.sch_PrimitiveBus.modify"),
  "sch_PrimitiveBus.delete": directCall("eda.sch_PrimitiveBus.delete"),
  "sch_Document.save": directCall("eda.sch_Document.save"),
  "sch_PrimitiveComponent.create": directCall("eda.sch_PrimitiveComponent.create"),
  "sch_PrimitiveComponent.createNetFlag": directCall("eda.sch_PrimitiveComponent.createNetFlag"),
  "sch_PrimitiveComponent.createNetPort": directCall("eda.sch_PrimitiveComponent.createNetPort"),
  "sch_PrimitiveComponent.createShortCircuitFlag": directCall("eda.sch_PrimitiveComponent.createShortCircuitFlag"),
  "sch_PrimitiveComponent.modify": directCall("eda.sch_PrimitiveComponent.modify"),
  "sch_PrimitiveComponent.delete": directCall("eda.sch_PrimitiveComponent.delete"),

  // Domain 2 — design.pcb_edit
  "pcb_PrimitiveComponent.create": directCall("eda.pcb_PrimitiveComponent.create"),
  "pcb_PrimitiveComponent.modify": directCall("eda.pcb_PrimitiveComponent.modify"),
  "pcb_PrimitiveComponent.delete": directCall("eda.pcb_PrimitiveComponent.delete"),
  "pcb_PrimitiveLine.create": directCall("eda.pcb_PrimitiveLine.create"),
  "pcb_PrimitiveLine.modify": directCall("eda.pcb_PrimitiveLine.modify"),
  "pcb_PrimitiveLine.delete": directCall("eda.pcb_PrimitiveLine.delete"),
  "pcb_PrimitiveVia.create": directCall("eda.pcb_PrimitiveVia.create"),
  "pcb_PrimitiveVia.modify": directCall("eda.pcb_PrimitiveVia.modify"),
  "pcb_PrimitiveVia.delete": directCall("eda.pcb_PrimitiveVia.delete"),
  "pcb_PrimitivePad.create": directCall("eda.pcb_PrimitivePad.create"),
  "pcb_PrimitivePad.modify": directCall("eda.pcb_PrimitivePad.modify"),
  "pcb_PrimitivePad.delete": directCall("eda.pcb_PrimitivePad.delete"),
  "pcb_PrimitiveArc.create": directCall("eda.pcb_PrimitiveArc.create"),
  "pcb_PrimitiveArc.modify": directCall("eda.pcb_PrimitiveArc.modify"),
  "pcb_PrimitiveArc.delete": directCall("eda.pcb_PrimitiveArc.delete"),
  "pcb_PrimitiveString.create": directCall("eda.pcb_PrimitiveString.create"),
  "pcb_PrimitiveString.modify": directCall("eda.pcb_PrimitiveString.modify"),
  "pcb_PrimitiveString.delete": directCall("eda.pcb_PrimitiveString.delete"),
  "pcb_PrimitiveFill.create": polygonCall("eda.pcb_PrimitiveFill.create", 1),
  "pcb_PrimitiveFill.modify": directCall("eda.pcb_PrimitiveFill.modify"),
  "pcb_PrimitiveFill.delete": directCall("eda.pcb_PrimitiveFill.delete"),
  "pcb_PrimitivePolyline.create": polygonCall("eda.pcb_PrimitivePolyline.create", 2),
  "pcb_PrimitivePolyline.modify": directCall("eda.pcb_PrimitivePolyline.modify"),
  "pcb_PrimitivePolyline.delete": directCall("eda.pcb_PrimitivePolyline.delete"),
  "pcb_PrimitiveRegion.create": polygonCall("eda.pcb_PrimitiveRegion.create", 1),
  "pcb_PrimitiveRegion.modify": directCall("eda.pcb_PrimitiveRegion.modify"),
  "pcb_PrimitiveRegion.delete": directCall("eda.pcb_PrimitiveRegion.delete"),
  "pcb_Layer.addCustomLayer": directCall("eda.pcb_Layer.addCustomLayer"),
  "pcb_Layer.modifyLayer": directCall("eda.pcb_Layer.modifyLayer"),
  "pcb_Layer.lockLayer": directCall("eda.pcb_Layer.lockLayer"),
  "pcb_Layer.unlockLayer": directCall("eda.pcb_Layer.unlockLayer"),
  "pcb_Layer.setLayerVisible": directCall("eda.pcb_Layer.setLayerVisible"),
  "pcb_Layer.setLayerInvisible": directCall("eda.pcb_Layer.setLayerInvisible"),
  "pcb_Document.save": directCall("eda.pcb_Document.save"),
  "pcb_Document.beginCommandGroup": directCall("eda.pcb_Document.beginCommandGroup"),
  "pcb_Document.commitCommandGroup": directCall("eda.pcb_Document.commitCommandGroup"),
  "pcb_Document.rollbackCommandGroup": directCall("eda.pcb_Document.rollbackCommandGroup"),
  "pcb_Document.undoLastCommandGroup": directCall("eda.pcb_Document.undoLastCommandGroup"),
  "pcb_Document.redoLastCommandGroup": directCall("eda.pcb_Document.redoLastCommandGroup"),
  "pcb_Document.cancelAutoJob": directCall("eda.pcb_Document.cancelAutoJob"),
  "pcb_Document.fanout": directCall("eda.pcb_Document.fanout"),
  "pcb_Document.startAutoLayout": directCall("eda.pcb_Document.startAutoLayout"),
  "pcb_Document.startAutoRouting": directCall("eda.pcb_Document.startAutoRouting"),
  "pcb_Net.setNetColor": directCall("eda.pcb_Net.setNetColor"),
  "pcb_Net.highlightNet": directCall("eda.pcb_Net.highlightNet"),
  "pcb_Net.unhighlightNet": directCall("eda.pcb_Net.unhighlightNet"),
  "pcb_Net.unhighlightAllNets": directCall("eda.pcb_Net.unhighlightAllNets"),
  "pcb_Net.selectNet": directCall("eda.pcb_Net.selectNet"),
  "pcb_Net.unselectNet": directCall("eda.pcb_Net.unselectNet"),
  "pcb_Net.unselectAllNets": directCall("eda.pcb_Net.unselectAllNets"),
  "pcb_Drc.createNetClass": directCall("eda.pcb_Drc.createNetClass"),
  "pcb_Drc.addNetToNetClass": directCall("eda.pcb_Drc.addNetToNetClass"),
  "pcb_Drc.modifyNetClassName": directCall("eda.pcb_Drc.modifyNetClassName"),
  "pcb_Drc.createDifferentialPair": directCall("eda.pcb_Drc.createDifferentialPair"),
  "pcb_Drc.modifyDifferentialPairName": directCall("eda.pcb_Drc.modifyDifferentialPairName"),
  "pcb_Drc.modifyDifferentialPairPositiveNet": directCall("eda.pcb_Drc.modifyDifferentialPairPositiveNet"),
  "pcb_Drc.modifyDifferentialPairNegativeNet": directCall("eda.pcb_Drc.modifyDifferentialPairNegativeNet"),
  "pcb_Drc.createEqualLengthNetGroup": directCall("eda.pcb_Drc.createEqualLengthNetGroup"),
  "pcb_Drc.addNetToEqualLengthNetGroup": directCall("eda.pcb_Drc.addNetToEqualLengthNetGroup"),
  "pcb_Drc.modifyEqualLengthNetGroupName": directCall("eda.pcb_Drc.modifyEqualLengthNetGroupName"),
  "pcb_Drc.createPadPairGroup": directCall("eda.pcb_Drc.createPadPairGroup"),
  "pcb_Drc.addPadPairToPadPairGroup": directCall("eda.pcb_Drc.addPadPairToPadPairGroup"),
  "pcb_Drc.modifyPadPairGroupName": directCall("eda.pcb_Drc.modifyPadPairGroupName"),
  "pcb_Drc.overwriteCurrentRuleConfiguration": directCall("eda.pcb_Drc.overwriteCurrentRuleConfiguration"),
  "pcb_Drc.overwriteNetRules": directCall("eda.pcb_Drc.overwriteNetRules"),
  "pcb_Drc.overwriteNetByNetRules": directCall("eda.pcb_Drc.overwriteNetByNetRules"),
  "pcb_Drc.overwriteRegionRules": directCall("eda.pcb_Drc.overwriteRegionRules"),
  "pcb_Drc.saveRuleConfiguration": directCall("eda.pcb_Drc.saveRuleConfiguration"),
  "pcb_Drc.renameRuleConfiguration": directCall("eda.pcb_Drc.renameRuleConfiguration"),
  "pcb_Drc.setAsDefaultRuleConfiguration": directCall("eda.pcb_Drc.setAsDefaultRuleConfiguration"),

  // Domain 1 — design.read (library, environment, unit)
  "lib_LibrariesList.getAllLibrariesList": directCall("eda.lib_LibrariesList.getAllLibrariesList"),
  "lib_Device.search": directCall("eda.lib_Device.search"),
  "lib_Device.getByLcscIds": directCall("eda.lib_Device.getByLcscIds"),
  "lib_Symbol.search": directCall("eda.lib_Symbol.search"),
  "lib_Symbol.get": directCall("eda.lib_Symbol.get"),
  "lib_Symbol.getDocumentSource": directCall("eda.lib_Symbol.getDocumentSource"),
  "lib_Symbol.getGeometry": directCall("eda.lib_Symbol.getGeometry"),
  "lib_Symbol.getRenderImage": blobCall("eda.lib_Symbol.getRenderImage"),
  "lib_Footprint.search": directCall("eda.lib_Footprint.search"),
  "lib_Footprint.get": directCall("eda.lib_Footprint.get"),
  "lib_Footprint.getDocumentSource": directCall("eda.lib_Footprint.getDocumentSource"),
  "lib_Footprint.getGeometry": directCall("eda.lib_Footprint.getGeometry"),
  "lib_Footprint.getRenderImage": blobCall("eda.lib_Footprint.getRenderImage"),
  "lib_Cbb.search": directCall("eda.lib_Cbb.search"),
  "lib_3DModel.search": directCall("eda.lib_3DModel.search"),
  "lib_SimulationModel.search": directCall("eda.lib_SimulationModel.search"),
  "lib_PanelLibrary.search": directCall("eda.lib_PanelLibrary.search"),
  "sys_Environment.getEditorCurrentVersion": directCall("eda.sys_Environment.getEditorCurrentVersion"),
  "sys_Environment.getEditorCompliedDate": directCall("eda.sys_Environment.getEditorCompliedDate"),
  "sys_Environment.isClient": directCall("eda.sys_Environment.isClient"),
  "sys_Environment.isWeb": directCall("eda.sys_Environment.isWeb"),
  "sys_Environment.isOnlineMode": directCall("eda.sys_Environment.isOnlineMode"),
  "sys_Environment.isJLCEDAProEdition": directCall("eda.sys_Environment.isJLCEDAProEdition"),
  "sys_Unit.mmToMil": directCall("eda.sys_Unit.mmToMil"),
  "sys_Unit.milToMm": directCall("eda.sys_Unit.milToMm"),
  "sys_Unit.inchToMm": directCall("eda.sys_Unit.inchToMm"),
  "sys_Unit.mmToInch": directCall("eda.sys_Unit.mmToInch"),
  "sys_Unit.inchToMil": directCall("eda.sys_Unit.inchToMil"),
  "sys_Unit.milToInch": directCall("eda.sys_Unit.milToInch"),

  // Domain 2 — design.project_create
  "dmt_Project.createProject": directCall("eda.dmt_Project.createProject"),
  "dmt_Project.openProject": directCall("eda.dmt_Project.openProject"),
  "dmt_Board.createBoard": directCall("eda.dmt_Board.createBoard"),
  "dmt_Schematic.createSchematic": directCall("eda.dmt_Schematic.createSchematic"),
  "dmt_Schematic.createSchematicPage": directCall("eda.dmt_Schematic.createSchematicPage"),
  "dmt_Pcb.createPcb": directCall("eda.dmt_Pcb.createPcb"),
  "dmt_Panel.createPanel": directCall("eda.dmt_Panel.createPanel"),
  "dmt_Folder.createFolder": directCall("eda.dmt_Folder.createFolder"),
  "dmt_EditorControl.openDocument": directCall("eda.dmt_EditorControl.openDocument"),
  "dmt_EditorControl.openLibraryDocument": directCall("eda.dmt_EditorControl.openLibraryDocument"),
  "dmt_EditorControl.openPcb2DPreview": directCall("eda.dmt_EditorControl.openPcb2DPreview"),
  "dmt_EditorControl.openPcb3DPreview": directCall("eda.dmt_EditorControl.openPcb3DPreview"),
  "lib_Symbol.create": directCall("eda.lib_Symbol.create"),
  "lib_Footprint.create": directCall("eda.lib_Footprint.create"),
  "lib_Device.create": directCall("eda.lib_Device.create"),

  // Domain 3 — opt-in high-risk design operations
  "dmt_Schematic.deleteSchematic": directCall("eda.dmt_Schematic.deleteSchematic"),
  "dmt_Schematic.deleteSchematicPage": directCall("eda.dmt_Schematic.deleteSchematicPage"),
  "dmt_Pcb.deletePcb": directCall("eda.dmt_Pcb.deletePcb"),
  "dmt_Panel.deletePanel": directCall("eda.dmt_Panel.deletePanel"),
  "pcb_Document.clearRouting": directCall("eda.pcb_Document.clearRouting"),
  "pcb_Layer.removeLayer": directCall("eda.pcb_Layer.removeLayer"),
  "pcb_Drc.deleteRuleConfiguration": directCall("eda.pcb_Drc.deleteRuleConfiguration"),
  "pcb_Drc.deleteNetClass": directCall("eda.pcb_Drc.deleteNetClass"),
  "pcb_Drc.deleteDifferentialPair": directCall("eda.pcb_Drc.deleteDifferentialPair"),
  "pcb_Drc.deleteEqualLengthNetGroup": directCall("eda.pcb_Drc.deleteEqualLengthNetGroup"),
  "pcb_Drc.deletePadPairGroup": directCall("eda.pcb_Drc.deletePadPairGroup"),
  "pcb_Drc.removeNetFromNetClass": directCall("eda.pcb_Drc.removeNetFromNetClass"),
  "pcb_Drc.removeNetFromEqualLengthNetGroup": directCall("eda.pcb_Drc.removeNetFromEqualLengthNetGroup"),
  "pcb_Drc.removePadPairFromPadPairGroup": directCall("eda.pcb_Drc.removePadPairFromPadPairGroup"),
  "lib_Symbol.delete": directCall("eda.lib_Symbol.delete"),
  "lib_Footprint.delete": directCall("eda.lib_Footprint.delete"),
  "lib_Device.delete": directCall("eda.lib_Device.delete"),
  "lib_Classification.deleteByUuid": directCall("eda.lib_Classification.deleteByUuid"),
  "lib_Classification.deleteClassification": directCall("eda.lib_Classification.deleteClassification"),
  "dmt_Project.deleteProject": directCall("eda.dmt_Project.deleteProject"),
  "dmt_Folder.deleteFolder": directCall("eda.dmt_Folder.deleteFolder"),
  "dmt_Board.deleteBoard": directCall("eda.dmt_Board.deleteBoard"),
  "dmt_Project.copyProject": directCall("eda.dmt_Project.copyProject"),
  "dmt_Project.moveProject": directCall("eda.dmt_Project.moveProject"),
  "dmt_Project.moveProjectToFolder": directCall("eda.dmt_Project.moveProjectToFolder"),
  "dmt_Project.modifyProjectCollaborationMode": directCall("eda.dmt_Project.modifyProjectCollaborationMode"),
  "dmt_Workspace.toggleToWorkspace": directCall("eda.dmt_Workspace.toggleToWorkspace"),
  "pcb_Net.setNetlist": directCall("eda.pcb_Net.setNetlist"),
  "sch_Netlist.setNetlist": directCall("eda.sch_Netlist.setNetlist"),
  "pcb_Document.importChanges": directCall("eda.pcb_Document.importChanges"),
  "sch_Document.importChanges": directCall("eda.sch_Document.importChanges"),
  "pcb_ManufactureData.deleteBomTemplate": directCall("eda.pcb_ManufactureData.deleteBomTemplate"),
  "sch_ManufactureData.deleteBomTemplate": directCall("eda.sch_ManufactureData.deleteBomTemplate"),
  "dmt_EditorControl.closeDocument": directCall("eda.dmt_EditorControl.closeDocument"),

  // Domain 5 — host.fs_read_allowlist, host.fs_write_allowlist, host.account_env_logs
  "sys_FileSystem.listFilesOfFileSystem": directCall("eda.sys_FileSystem.listFilesOfFileSystem"),
  "sys_FileSystem.existsPathInFileSystem": directCall("eda.sys_FileSystem.existsPathInFileSystem"),
  "sys_FileSystem.readFileFromFileSystem": blobCall("eda.sys_FileSystem.readFileFromFileSystem"),
  "sys_FileSystem.getDocumentsPath": directCall("eda.sys_FileSystem.getDocumentsPath"),
  "sys_FileSystem.getEdaPath": directCall("eda.sys_FileSystem.getEdaPath"),
  "sys_FileSystem.getLibrariesPaths": directCall("eda.sys_FileSystem.getLibrariesPaths"),
  "sys_FileSystem.getProjectsPaths": directCall("eda.sys_FileSystem.getProjectsPaths"),
  "sys_FileSystem.saveFileToFileSystem": SAVE_FILE_STUB,
  "sys_FileSystem.createDirectoryInFileSystem":
    `const __params = Array.isArray(__CLI__.args?.params) ? __CLI__.args.params : [];` +
    `const __dir = __params[0];` +
    `const __ctrlRe = /[\\x00-\\x1f\\x7f-\\x9f\\u00ad\\u061c\\u200b-\\u200f\\u202a-\\u202e\\u2060\\u2066-\\u2069\\ufeff]/;` +
    `const __reservedRe = /^(?:CON|PRN|AUX|NUL|CONIN\\$|CONOUT\\$|CLOCK\\$|COM[0-9\\u00b9\\u00b2\\u00b3]|LPT[0-9\\u00b9\\u00b2\\u00b3]) *(?:\\..*)?$/i;` +
    `const __sensitiveDirs = new Set(${SENSITIVE_DIRS_JSON});` +
    `if (typeof __dir !== "string" || !__dir || __dir.length > 1025 || __dir.replace(/\\/$/, "").length > 1024 || __ctrlRe.test(__dir)) throw new Error("Invalid directory");` +
    `if (/^(?:\\\\\\\\|\\/\\/|\\\\\\/|\\/\\\\)/.test(__dir) || /^[A-Za-z]:[^\\\\/]/.test(__dir)) throw new Error("Invalid directory");` +
    `if (!(/^[A-Za-z]:[\\\\/]/.test(__dir) || __dir.startsWith("/"))) throw new Error("Invalid directory");` +
    `const __dirCheck = /^[A-Za-z]:/.test(__dir) ? __dir.slice(2) : __dir;` +
    `if (__dirCheck.includes(":") || __dirCheck.includes("~") || /[*?<>|"]/.test(__dirCheck) || /(?:^|[\\\\/])\\.\\.(?:[\\\\/]|$)/.test(__dir)) throw new Error("Invalid directory");` +
    `const __dirSegs = __dirCheck.replace(/\\\\/g, "/").split("/").filter((s) => s.length > 0 && s !== ".");` +
    `if (__dirSegs.length === 0) throw new Error("Invalid directory");` +
    `for (let i = 0; i < __dirSegs.length; i++) {` +
    `  const __s = __dirSegs[i];` +
    `  if (/[. ]$/.test(__s)) throw new Error("Invalid directory");` +
    `  if (__reservedRe.test(__s) || __sensitiveDirs.has(__s.toLowerCase())) throw new Error("Invalid directory");` +
    `}` +
    `const __normDir = __dir.replace(/\\\\/g, "/").replace(/\\/+$/, "") + "/";` +
    `return await eda.sys_FileSystem.createDirectoryInFileSystem(__normDir);`,
  "sys_Environment.getUserInfo": directCall("eda.sys_Environment.getUserInfo"),
  "sys_Log.clear": directCall("eda.sys_Log.clear"),

  // Domain 6 — ui.dialogs
  "sys_ToastMessage.showMessage": directCall("eda.sys_ToastMessage.showMessage"),
  "sys_MessageBox.showInformationMessage": directCall("eda.sys_MessageBox.showInformationMessage"),

  ...EXTRA_EDA_STUBS,
  ...PREVIEW_EDA_STUBS,
});

export function getStaticEdaStub(namespace: string, method: string): string | undefined {
  const key = `${namespace}.${method}`;
  return Object.hasOwn(STATIC_EDA_STUBS, key) ? STATIC_EDA_STUBS[key] : undefined;
}

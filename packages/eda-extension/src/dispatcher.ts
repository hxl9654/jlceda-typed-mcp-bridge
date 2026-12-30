import {
  CAPABILITY_REGISTRY,
  MAX_BASE64_PAYLOAD_CHARS,
  MAX_BINARY_PAYLOAD_BYTES,
  MAX_TEXT_PAYLOAD_CHARS,
  checkDeniedWriteFilename,
  evaluateSurfaceInCatalog,
  hasSensitiveParentDir,
  isAbsoluteHostPath,
  isSafeJsonValue,
  isSafeMimeType,
  isValidBase64,
  precheckRawPathSyntax,
  resolveCapabilities,
  validateCleanBasename,
  type CapabilityOverrides,
  type CapabilityState,
  type EdaApiCatalogData,
  type PresetName,
} from "@jlceda-typed-mcp/core/browser";
import catalogJson from "../../core/data/eda-api-catalog.json" with { type: "json" };

class PathDeniedError extends Error {
  constructor(
    readonly violationCode: string,
    message: string,
  ) {
    super(message);
    this.name = "PathDeniedError";
  }
}

export interface DispatchRequest {
  readonly namespace: string;
  readonly method: string;
  readonly args: Record<string, unknown>;
}

export type DispatchResult =
  | { readonly ok: true; readonly data: unknown }
  | { readonly ok: false; readonly error: { readonly code: string; readonly message: string; readonly capability?: string } };

/* eslint-disable @typescript-eslint/no-explicit-any */
export type EdaLike = Record<string, Record<string, (...args: any[]) => any>>;

type MethodInvoker = (eda: EdaLike, args: Record<string, unknown>) => Promise<unknown>;

async function toBase64Payload(value: unknown): Promise<unknown> {
  if (!value || typeof value !== "object" || typeof (value as Blob).arrayBuffer !== "function") {
    return value;
  }
  const blob = value as Blob & { name?: string };
  if (typeof blob.size === "number" && blob.size > MAX_BINARY_PAYLOAD_BYTES) {
    throw new Error(`Binary payload size (${blob.size} bytes) exceeds limit (${MAX_BINARY_PAYLOAD_BYTES} bytes)`);
  }
  const bytes = new Uint8Array(await blob.arrayBuffer());
  if (bytes.byteLength > MAX_BINARY_PAYLOAD_BYTES) {
    throw new Error(`Binary payload size (${bytes.byteLength} bytes) exceeds limit (${MAX_BINARY_PAYLOAD_BYTES} bytes)`);
  }
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return {
    ...(typeof blob.name === "string" ? { name: blob.name } : {}),
    mimeType: blob.type || "application/octet-stream",
    size: bytes.length,
    base64: btoa(binary),
  };
}

function getParams(args: Record<string, unknown>): unknown[] {
  return Array.isArray(args.params) ? args.params : [];
}

const FORBIDDEN_MEMBER_KEYS = new Set(["__proto__", "constructor", "prototype"]);

const OBJECT_PROTO = Object.getPrototypeOf({}) as object;
const FUNCTION_PROTO = Object.getPrototypeOf(() => {}) as object;

const OBJECT_PROTO_INTRINSICS = [
  "hasOwnProperty",
  "toString",
  "valueOf",
  "isPrototypeOf",
  "propertyIsEnumerable",
  "toLocaleString",
] as const;

const FUNCTION_PROTO_INTRINSICS = ["call", "apply", "bind"] as const;

function countOwnProps(obj: object, keys: readonly string[]): number {
  let hits = 0;
  for (const k of keys) {
    if (Object.getOwnPropertyDescriptor(obj, k) !== undefined) hits += 1;
  }
  return hits;
}

function isRootObjectOrFunctionPrototype(cur: object): boolean {
  if (cur === OBJECT_PROTO || cur === FUNCTION_PROTO) return true;
  const proto = Object.getPrototypeOf(cur) as object | null;
  if (proto === null) {
    // Require >= 4 of 6 intrinsics so deleting 1-2 configurable intrinsics in a foreign realm
    // still blocks traversal, while custom null-prototype bags with 1-2 helpers stay readable.
    return countOwnProps(cur, OBJECT_PROTO_INTRINSICS) >= 4;
  }
  if (typeof cur === "function") {
    return (
      Object.getPrototypeOf(proto) === null &&
      countOwnProps(cur, FUNCTION_PROTO_INTRINSICS) >= 2
    );
  }
  return false;
}

export function readNonObjectPrototypeProp(target: unknown, key: string): unknown {
  if (typeof key !== "string" || FORBIDDEN_MEMBER_KEYS.has(key)) return undefined;
  if (!target || (typeof target !== "object" && typeof target !== "function")) return undefined;
  let cur: object | null = target as object;
  while (cur && !isRootObjectOrFunctionPrototype(cur)) {
    const desc = Object.getOwnPropertyDescriptor(cur, key);
    if (desc) {
      return desc.get ? desc.get.call(target) : desc.value;
    }
    cur = Object.getPrototypeOf(cur) as object | null;
  }
  return undefined;
}

function getEdaModule(eda: EdaLike, ns: string): Record<string, (...args: any[]) => any> | undefined {
  if (FORBIDDEN_MEMBER_KEYS.has(ns)) return undefined;
  const mod = readNonObjectPrototypeProp(eda, ns);
  return mod && typeof mod === "object" ? (mod as Record<string, (...args: any[]) => any>) : undefined;
}

function getEdaMethod(
  eda: EdaLike,
  ns: string,
  method: string,
): { mod: Record<string, (...args: any[]) => any>; fn: (...args: any[]) => any } | undefined {
  if (FORBIDDEN_MEMBER_KEYS.has(method)) return undefined;
  const mod = getEdaModule(eda, ns);
  if (!mod) return undefined;
  // Walk class prototypes (NOT Object.prototype/Function.prototype) because JLCEDA Pro defines API methods on class prototypes.
  const fn = readNonObjectPrototypeProp(mod, method);
  return typeof fn === "function" ? { mod, fn: fn as (...args: any[]) => any } : undefined;
}

function makeDirect(ns: string, method: string): MethodInvoker {
  // Literal call lookup validated against frozen dispatch map (never exposes arbitrary globals/eval).
  return async (eda, args) => {
    const resolved = getEdaMethod(eda, ns, method);
    if (!resolved) {
      throw new Error(`EDA API method unavailable in this editor build: ${ns}.${method}`);
    }
    return await resolved.fn.apply(resolved.mod, getParams(args));
  };
}

function makeBlob(ns: string, method: string): MethodInvoker {
  const inner = makeDirect(ns, method);
  return async (eda, args) => toBase64Payload(await inner(eda, args));
}

function makePolygonDirect(ns: string, method: string, polyIndex: number): MethodInvoker {
  return async (eda, args) => {
    const resolved = getEdaMethod(eda, ns, method);
    if (!resolved) {
      throw new Error(`EDA API method unavailable in this editor build: ${ns}.${method}`);
    }
    const params = getParams(args).slice();
    const raw = params[polyIndex];
    const mathPolyCreate = getEdaMethod(eda, "pcb_MathPolygon", "createPolygon");
    if (mathPolyCreate) {
      if (Array.isArray(raw)) {
        params[polyIndex] = mathPolyCreate.fn.call(mathPolyCreate.mod, raw);
      } else if (
        raw &&
        typeof raw === "object" &&
        typeof (raw as { getSource?: unknown }).getSource !== "function" &&
        Array.isArray((raw as { polygon?: unknown }).polygon)
      ) {
        params[polyIndex] = mathPolyCreate.fn.call(mathPolyCreate.mod, (raw as { polygon: unknown[] }).polygon);
      }
    }
    return await resolved.fn.apply(resolved.mod, params);
  };
}

function assertSafeEditorPath(rawPath: string): void {
  const syntax = precheckRawPathSyntax(rawPath);
  if (!syntax.ok) {
    throw new PathDeniedError(syntax.code, syntax.message);
  }
  if (!isAbsoluteHostPath(rawPath)) {
    throw new PathDeniedError("relative_path", "Path must be absolute");
  }
  const sensitiveParent = hasSensitiveParentDir(rawPath);
  if (sensitiveParent) {
    throw new PathDeniedError("sensitive_parent_dir", `Access inside sensitive directory "${sensitiveParent}" is forbidden`);
  }
}

function makeFsPathCheckedDirect(ns: string, method: string): MethodInvoker {
  const inner = makeDirect(ns, method);
  return async (eda, args) => {
    const params = getParams(args);
    const first = params[0];
    if (typeof first !== "string") {
      throw new Error(`Invalid path argument for ${ns}.${method}`);
    }
    assertSafeEditorPath(first);
    return await inner(eda, args);
  };
}

function getPathBasename(rawPath: string): string {
  const parts = rawPath.replace(/\\/g, "/").replace(/\/+$/, "").split("/");
  return parts[parts.length - 1] ?? "";
}

function makeFsPathCheckedBlob(ns: string, method: string): MethodInvoker {
  const inner = makeDirect(ns, method);
  return async (eda, args) => {
    const params = getParams(args);
    const first = params[0];
    if (typeof first !== "string") {
      throw new Error(`Invalid path argument for ${ns}.${method}`);
    }
    assertSafeEditorPath(first);
    if (ns === "sys_FileSystem" && method === "readFileFromFileSystem") {
      const baseName = getPathBasename(first);
      const dotCheck = checkDeniedWriteFilename(baseName);
      if (dotCheck.denied && (baseName.startsWith(".") || baseName.toLowerCase() === "authorized_keys")) {
        throw new PathDeniedError("denied_extension", "Reading sensitive dotfile/key file is forbidden");
      }
    }
    return toBase64Payload(await inner(eda, args));
  };
}

const utf8Encoder = new TextEncoder();

const SAVE_FILE_INVOKER: MethodInvoker = async (eda, args) => {
  const saveFn = getEdaMethod(eda, "sys_FileSystem", "saveFileToFileSystem");
  if (!saveFn) {
    throw new Error("BROWSER_FS_UNSUPPORTED");
  }
  const directory = typeof args.directory === "string" ? args.directory : "";
  assertSafeEditorPath(directory);

  const fileName = typeof args.fileName === "string" ? args.fileName : "";
  const baseCheck = validateCleanBasename(fileName);
  if (!baseCheck.ok) {
    throw new PathDeniedError(baseCheck.code, baseCheck.message);
  }
  const deniedCheck = checkDeniedWriteFilename(baseCheck.name);
  if (deniedCheck.denied) {
    throw new PathDeniedError("denied_extension", deniedCheck.reason ?? "Denied filename");
  }

  const hasB64 = typeof args.contentBase64 === "string";
  const hasText = typeof args.contentText === "string";
  if (hasB64 === hasText) {
    throw new Error("Provide exactly one of contentBase64 or contentText");
  }

  const mimeType =
    typeof args.mimeType === "string" && isSafeMimeType(args.mimeType)
      ? args.mimeType.trim()
      : undefined;

  let blob: Blob;
  if (hasB64) {
    const b64 = args.contentBase64 as string;
    if (b64.length > MAX_BASE64_PAYLOAD_CHARS || !isValidBase64(b64)) {
      throw new Error(`Invalid or oversized contentBase64 (max ${MAX_BINARY_PAYLOAD_BYTES} bytes decoded)`);
    }
    const bin = atob(b64);
    if (bin.length > MAX_BINARY_PAYLOAD_BYTES) {
      throw new Error(`Decoded payload exceeds limit (${MAX_BINARY_PAYLOAD_BYTES} bytes)`);
    }
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    blob = new Blob([bytes], {
      type: mimeType ?? "application/octet-stream",
    });
  } else {
    const text = args.contentText as string;
    if (text.length > MAX_TEXT_PAYLOAD_CHARS) {
      throw new Error(`contentText exceeds limit (${MAX_TEXT_PAYLOAD_CHARS} chars)`);
    }
    const encoded = utf8Encoder.encode(text);
    if (encoded.byteLength > MAX_BINARY_PAYLOAD_BYTES) {
      throw new Error(`contentText exceeds limit (${MAX_BINARY_PAYLOAD_BYTES} bytes)`);
    }
    blob = new Blob([encoded], {
      type: mimeType ?? "text/plain;charset=utf-8",
    });
  }

  const normalizedDir = `${directory.replace(/\\/g, "/").replace(/\/+$/, "")}/`;
  return await saveFn.fn.call(saveFn.mod, normalizedDir, blob, baseCheck.name);
};

/**
 * Frozen allowlist of literal typed handlers matching the MCP tool surface.
 * Zero `eval`, zero `Function`, zero free-JS execution.
 */
export const EXTENSION_METHOD_HANDLERS: Readonly<Record<string, MethodInvoker>> = Object.freeze({
  // Domain 0 — info.diagnostics
  "sys_Log.find": makeDirect("sys_Log", "find"),
  "sys_Log.sort": makeDirect("sys_Log", "sort"),

  // Domain 1 — design.read
  "dmt_Project.getCurrentProjectInfo": makeDirect("dmt_Project", "getCurrentProjectInfo"),
  "dmt_Board.getAllBoardsInfo": makeDirect("dmt_Board", "getAllBoardsInfo"),
  "dmt_Schematic.getAllSchematicsInfo": makeDirect("dmt_Schematic", "getAllSchematicsInfo"),
  "dmt_Schematic.getAllSchematicPagesInfo": makeDirect("dmt_Schematic", "getAllSchematicPagesInfo"),
  "dmt_Schematic.getCurrentSchematicPageInfo": makeDirect("dmt_Schematic", "getCurrentSchematicPageInfo"),
  "dmt_Pcb.getAllPcbsInfo": makeDirect("dmt_Pcb", "getAllPcbsInfo"),
  "dmt_Panel.getAllPanelsInfo": makeDirect("dmt_Panel", "getAllPanelsInfo"),
  "dmt_Workspace.getAllWorkspacesInfo": makeDirect("dmt_Workspace", "getAllWorkspacesInfo"),
  "dmt_Workspace.getCurrentWorkspaceInfo": makeDirect("dmt_Workspace", "getCurrentWorkspaceInfo"),
  "dmt_SelectControl.getCurrentDocumentInfo": makeDirect("dmt_SelectControl", "getCurrentDocumentInfo"),
  "dmt_EditorControl.getCurrentRenderedAreaImage": makeBlob("dmt_EditorControl", "getCurrentRenderedAreaImage"),

  "sch_PrimitiveComponent.get": makeDirect("sch_PrimitiveComponent", "get"),
  "sch_PrimitiveComponent.getAll": makeDirect("sch_PrimitiveComponent", "getAll"),
  "sch_PrimitiveComponent.getAllPinsByPrimitiveId": makeDirect("sch_PrimitiveComponent", "getAllPinsByPrimitiveId"),
  "sch_PrimitiveComponent.getAllPrimitiveId": makeDirect("sch_PrimitiveComponent", "getAllPrimitiveId"),
  "sch_PrimitiveComponent.getAllPropertyNames": makeDirect("sch_PrimitiveComponent", "getAllPropertyNames"),
  "sch_Document.checkComponentOverlaps": makeDirect("sch_Document", "checkComponentOverlaps"),
  "sch_PrimitiveWire.get": makeDirect("sch_PrimitiveWire", "get"),
  "sch_PrimitiveWire.getAll": makeDirect("sch_PrimitiveWire", "getAll"),
  "sch_PrimitiveText.get": makeDirect("sch_PrimitiveText", "get"),
  "sch_PrimitiveText.getAll": makeDirect("sch_PrimitiveText", "getAll"),
  "sch_PrimitiveAttribute.get": makeDirect("sch_PrimitiveAttribute", "get"),
  "sch_PrimitiveAttribute.getAll": makeDirect("sch_PrimitiveAttribute", "getAll"),
  "sch_PrimitiveBus.get": makeDirect("sch_PrimitiveBus", "get"),
  "sch_PrimitiveBus.getAll": makeDirect("sch_PrimitiveBus", "getAll"),
  "sch_PrimitivePin.get": makeDirect("sch_PrimitivePin", "get"),
  "sch_PrimitivePin.getAll": makeDirect("sch_PrimitivePin", "getAll"),
  "sch_SelectControl.getSelectedPrimitives": makeDirect("sch_SelectControl", "getSelectedPrimitives"),
  "sch_Netlist.getNetlist": makeDirect("sch_Netlist", "getNetlist"),
  "sch_Drc.check": makeDirect("sch_Drc", "check"),

  "pcb_PrimitiveComponent.get": makeDirect("pcb_PrimitiveComponent", "get"),
  "pcb_PrimitiveComponent.getAll": makeDirect("pcb_PrimitiveComponent", "getAll"),
  "pcb_PrimitiveLine.get": makeDirect("pcb_PrimitiveLine", "get"),
  "pcb_PrimitiveLine.getAll": makeDirect("pcb_PrimitiveLine", "getAll"),
  "pcb_PrimitiveVia.get": makeDirect("pcb_PrimitiveVia", "get"),
  "pcb_PrimitiveVia.getAll": makeDirect("pcb_PrimitiveVia", "getAll"),
  "pcb_PrimitivePad.get": makeDirect("pcb_PrimitivePad", "get"),
  "pcb_PrimitivePad.getAll": makeDirect("pcb_PrimitivePad", "getAll"),
  "pcb_PrimitiveFill.get": makeDirect("pcb_PrimitiveFill", "get"),
  "pcb_PrimitiveFill.getAll": makeDirect("pcb_PrimitiveFill", "getAll"),
  "pcb_PrimitivePour.get": makeDirect("pcb_PrimitivePour", "get"),
  "pcb_PrimitivePour.getAll": makeDirect("pcb_PrimitivePour", "getAll"),
  "pcb_PrimitiveString.get": makeDirect("pcb_PrimitiveString", "get"),
  "pcb_PrimitiveString.getAll": makeDirect("pcb_PrimitiveString", "getAll"),
  "pcb_PrimitiveRegion.get": makeDirect("pcb_PrimitiveRegion", "get"),
  "pcb_PrimitiveRegion.getAll": makeDirect("pcb_PrimitiveRegion", "getAll"),
  "pcb_Layer.getAllLayers": makeDirect("pcb_Layer", "getAllLayers"),
  "pcb_Layer.getStackup": makeDirect("pcb_Layer", "getStackup"),
  "pcb_Net.getAllNetName": makeDirect("pcb_Net", "getAllNetName"),
  "pcb_Net.getAllNets": makeDirect("pcb_Net", "getAllNets"),
  "pcb_Net.getAllNetsName": makeDirect("pcb_Net", "getAllNetsName"),
  "pcb_Net.getAllPrimitivesByNet": makeDirect("pcb_Net", "getAllPrimitivesByNet"),
  "pcb_Net.getNet": makeDirect("pcb_Net", "getNet"),
  "pcb_Net.getNetColor": makeDirect("pcb_Net", "getNetColor"),
  "pcb_Net.getNetLength": makeDirect("pcb_Net", "getNetLength"),
  "pcb_Net.getNetlist": makeDirect("pcb_Net", "getNetlist"),
  "pcb_SelectControl.getSelectedPrimitives": makeDirect("pcb_SelectControl", "getSelectedPrimitives"),
  "pcb_Document.getRatlines": makeDirect("pcb_Document", "getRatlines"),
  "pcb_Document.getAutoJobStatus": makeDirect("pcb_Document", "getAutoJobStatus"),
  "pcb_Document.getAutoJobLog": makeDirect("pcb_Document", "getAutoJobLog"),
  "pcb_Document.getCanvasOrigin": makeDirect("pcb_Document", "getCanvasOrigin"),
  "pcb_Document.getCurrentFilterConfiguration": makeDirect("pcb_Document", "getCurrentFilterConfiguration"),
  "pcb_Document.getPrimitivesInRegion": makeDirect("pcb_Document", "getPrimitivesInRegion"),
  "pcb_Document.getPrimitiveAtPoint": makeDirect("pcb_Document", "getPrimitiveAtPoint"),
  "pcb_Drc.check": makeDirect("pcb_Drc", "check"),
  "pcb_Drc.checkDetailed": makeDirect("pcb_Drc", "checkDetailed"),
  "pcb_Drc.getDrcResult": makeDirect("pcb_Drc", "getDrcResult"),
  "pcb_Drc.getAllRuleConfigurations": makeDirect("pcb_Drc", "getAllRuleConfigurations"),
  "pcb_Drc.getRuleConfiguration": makeDirect("pcb_Drc", "getRuleConfiguration"),
  "pcb_Drc.getCurrentRuleConfiguration": makeDirect("pcb_Drc", "getCurrentRuleConfiguration"),
  "pcb_Drc.getCurrentRuleConfigurationName": makeDirect("pcb_Drc", "getCurrentRuleConfigurationName"),
  "pcb_Drc.getDefaultRuleConfigurationName": makeDirect("pcb_Drc", "getDefaultRuleConfigurationName"),
  "pcb_Drc.getNetRules": makeDirect("pcb_Drc", "getNetRules"),
  "pcb_Drc.getNetByNetRules": makeDirect("pcb_Drc", "getNetByNetRules"),
  "pcb_Drc.getRegionRules": makeDirect("pcb_Drc", "getRegionRules"),
  "pcb_Drc.getAllNetClasses": makeDirect("pcb_Drc", "getAllNetClasses"),
  "pcb_Drc.getAllDifferentialPairs": makeDirect("pcb_Drc", "getAllDifferentialPairs"),
  "pcb_Drc.getAllEqualLengthNetGroups": makeDirect("pcb_Drc", "getAllEqualLengthNetGroups"),
  "pcb_Drc.getAllPadPairGroups": makeDirect("pcb_Drc", "getAllPadPairGroups"),
  "pcb_Drc.getPadPairGroupMinWireLength": makeDirect("pcb_Drc", "getPadPairGroupMinWireLength"),
  "pcb_Dfm.checkDfm": makeDirect("pcb_Dfm", "checkDfm"),
  "pcb_Dfm.getDfmAvailability": makeDirect("pcb_Dfm", "getDfmAvailability"),
  "pcb_Dfm.getDfmRules": makeDirect("pcb_Dfm", "getDfmRules"),

  "sch_ManufactureData.getBomFile": makeBlob("sch_ManufactureData", "getBomFile"),
  "sch_ManufactureData.getNetlistFile": makeBlob("sch_ManufactureData", "getNetlistFile"),
  "sch_ManufactureData.getSvgFile": makeBlob("sch_ManufactureData", "getSvgFile"),
  "sch_ManufactureData.getPngFile": makeBlob("sch_ManufactureData", "getPngFile"),
  "pcb_ManufactureData.getGerberFile": makeBlob("pcb_ManufactureData", "getGerberFile"),
  "pcb_ManufactureData.getBomFile": makeBlob("pcb_ManufactureData", "getBomFile"),
  "pcb_ManufactureData.getNetlistFile": makeBlob("pcb_ManufactureData", "getNetlistFile"),
  "pcb_ManufactureData.getPdfFile": makeBlob("pcb_ManufactureData", "getPdfFile"),
  "pcb_ManufactureData.getDxfFile": makeBlob("pcb_ManufactureData", "getDxfFile"),
  "pcb_ManufactureData.getPickAndPlaceFile": makeBlob("pcb_ManufactureData", "getPickAndPlaceFile"),
  "pcb_ManufactureData.get3DFile": makeBlob("pcb_ManufactureData", "get3DFile"),

  // Domain 2 — design.sch_edit
  "sch_PrimitiveWire.create": makeDirect("sch_PrimitiveWire", "create"),
  "sch_PrimitiveWire.modify": makeDirect("sch_PrimitiveWire", "modify"),
  "sch_PrimitiveWire.delete": makeDirect("sch_PrimitiveWire", "delete"),
  "sch_PrimitiveText.create": makeDirect("sch_PrimitiveText", "create"),
  "sch_PrimitiveText.modify": makeDirect("sch_PrimitiveText", "modify"),
  "sch_PrimitiveText.delete": makeDirect("sch_PrimitiveText", "delete"),
  "sch_PrimitiveRectangle.create": makeDirect("sch_PrimitiveRectangle", "create"),
  "sch_PrimitiveRectangle.modify": makeDirect("sch_PrimitiveRectangle", "modify"),
  "sch_PrimitiveRectangle.delete": makeDirect("sch_PrimitiveRectangle", "delete"),
  "sch_PrimitiveCircle.create": makeDirect("sch_PrimitiveCircle", "create"),
  "sch_PrimitiveCircle.modify": makeDirect("sch_PrimitiveCircle", "modify"),
  "sch_PrimitiveCircle.delete": makeDirect("sch_PrimitiveCircle", "delete"),
  "sch_PrimitiveArc.create": makeDirect("sch_PrimitiveArc", "create"),
  "sch_PrimitiveArc.modify": makeDirect("sch_PrimitiveArc", "modify"),
  "sch_PrimitiveArc.delete": makeDirect("sch_PrimitiveArc", "delete"),
  "sch_PrimitivePolygon.create": makeDirect("sch_PrimitivePolygon", "create"),
  "sch_PrimitivePolygon.modify": makeDirect("sch_PrimitivePolygon", "modify"),
  "sch_PrimitivePolygon.delete": makeDirect("sch_PrimitivePolygon", "delete"),
  "sch_PrimitiveAttribute.create": makeDirect("sch_PrimitiveAttribute", "create"),
  "sch_PrimitiveAttribute.modify": makeDirect("sch_PrimitiveAttribute", "modify"),
  "sch_PrimitiveAttribute.delete": makeDirect("sch_PrimitiveAttribute", "delete"),
  "sch_PrimitiveBus.create": makeDirect("sch_PrimitiveBus", "create"),
  "sch_PrimitiveBus.modify": makeDirect("sch_PrimitiveBus", "modify"),
  "sch_PrimitiveBus.delete": makeDirect("sch_PrimitiveBus", "delete"),
  "sch_Document.save": makeDirect("sch_Document", "save"),
  "sch_PrimitiveComponent.create": makeDirect("sch_PrimitiveComponent", "create"),
  "sch_PrimitiveComponent.createNetFlag": makeDirect("sch_PrimitiveComponent", "createNetFlag"),
  "sch_PrimitiveComponent.createNetPort": makeDirect("sch_PrimitiveComponent", "createNetPort"),
  "sch_PrimitiveComponent.createShortCircuitFlag": makeDirect("sch_PrimitiveComponent", "createShortCircuitFlag"),
  "sch_PrimitiveComponent.modify": makeDirect("sch_PrimitiveComponent", "modify"),
  "sch_PrimitiveComponent.delete": makeDirect("sch_PrimitiveComponent", "delete"),

  // Domain 2 — design.pcb_edit
  "pcb_PrimitiveLine.create": makeDirect("pcb_PrimitiveLine", "create"),
  "pcb_PrimitiveLine.modify": makeDirect("pcb_PrimitiveLine", "modify"),
  "pcb_PrimitiveLine.delete": makeDirect("pcb_PrimitiveLine", "delete"),
  "pcb_PrimitiveVia.create": makeDirect("pcb_PrimitiveVia", "create"),
  "pcb_PrimitiveVia.modify": makeDirect("pcb_PrimitiveVia", "modify"),
  "pcb_PrimitiveVia.delete": makeDirect("pcb_PrimitiveVia", "delete"),
  "pcb_PrimitivePad.create": makeDirect("pcb_PrimitivePad", "create"),
  "pcb_PrimitivePad.modify": makeDirect("pcb_PrimitivePad", "modify"),
  "pcb_PrimitivePad.delete": makeDirect("pcb_PrimitivePad", "delete"),
  "pcb_PrimitiveArc.create": makeDirect("pcb_PrimitiveArc", "create"),
  "pcb_PrimitiveArc.modify": makeDirect("pcb_PrimitiveArc", "modify"),
  "pcb_PrimitiveArc.delete": makeDirect("pcb_PrimitiveArc", "delete"),
  "pcb_PrimitiveString.create": makeDirect("pcb_PrimitiveString", "create"),
  "pcb_PrimitiveString.modify": makeDirect("pcb_PrimitiveString", "modify"),
  "pcb_PrimitiveString.delete": makeDirect("pcb_PrimitiveString", "delete"),
  "pcb_PrimitiveFill.create": makePolygonDirect("pcb_PrimitiveFill", "create", 1),
  "pcb_PrimitiveFill.modify": makeDirect("pcb_PrimitiveFill", "modify"),
  "pcb_PrimitiveFill.delete": makeDirect("pcb_PrimitiveFill", "delete"),
  "pcb_PrimitivePolyline.create": makePolygonDirect("pcb_PrimitivePolyline", "create", 2),
  "pcb_PrimitivePolyline.modify": makeDirect("pcb_PrimitivePolyline", "modify"),
  "pcb_PrimitivePolyline.delete": makeDirect("pcb_PrimitivePolyline", "delete"),
  "pcb_PrimitiveRegion.create": makePolygonDirect("pcb_PrimitiveRegion", "create", 1),
  "pcb_PrimitiveRegion.modify": makeDirect("pcb_PrimitiveRegion", "modify"),
  "pcb_PrimitiveRegion.delete": makeDirect("pcb_PrimitiveRegion", "delete"),
  "pcb_Layer.addCustomLayer": makeDirect("pcb_Layer", "addCustomLayer"),
  "pcb_Layer.modifyLayer": makeDirect("pcb_Layer", "modifyLayer"),
  "pcb_Layer.lockLayer": makeDirect("pcb_Layer", "lockLayer"),
  "pcb_Layer.unlockLayer": makeDirect("pcb_Layer", "unlockLayer"),
  "pcb_Layer.setLayerVisible": makeDirect("pcb_Layer", "setLayerVisible"),
  "pcb_Layer.setLayerInvisible": makeDirect("pcb_Layer", "setLayerInvisible"),
  "pcb_Document.save": makeDirect("pcb_Document", "save"),
  "pcb_Document.beginCommandGroup": makeDirect("pcb_Document", "beginCommandGroup"),
  "pcb_Document.commitCommandGroup": makeDirect("pcb_Document", "commitCommandGroup"),
  "pcb_Document.rollbackCommandGroup": makeDirect("pcb_Document", "rollbackCommandGroup"),
  "pcb_Document.undoLastCommandGroup": makeDirect("pcb_Document", "undoLastCommandGroup"),
  "pcb_Document.redoLastCommandGroup": makeDirect("pcb_Document", "redoLastCommandGroup"),
  "pcb_Document.cancelAutoJob": makeDirect("pcb_Document", "cancelAutoJob"),
  "pcb_Document.fanout": makeDirect("pcb_Document", "fanout"),
  "pcb_Document.startAutoLayout": makeDirect("pcb_Document", "startAutoLayout"),
  "pcb_Document.startAutoRouting": makeDirect("pcb_Document", "startAutoRouting"),
  "pcb_Net.setNetColor": makeDirect("pcb_Net", "setNetColor"),
  "pcb_Net.highlightNet": makeDirect("pcb_Net", "highlightNet"),
  "pcb_Net.unhighlightNet": makeDirect("pcb_Net", "unhighlightNet"),
  "pcb_Net.unhighlightAllNets": makeDirect("pcb_Net", "unhighlightAllNets"),
  "pcb_Net.selectNet": makeDirect("pcb_Net", "selectNet"),
  "pcb_Net.unselectNet": makeDirect("pcb_Net", "unselectNet"),
  "pcb_Net.unselectAllNets": makeDirect("pcb_Net", "unselectAllNets"),
  "pcb_Drc.createNetClass": makeDirect("pcb_Drc", "createNetClass"),
  "pcb_Drc.addNetToNetClass": makeDirect("pcb_Drc", "addNetToNetClass"),
  "pcb_Drc.modifyNetClassName": makeDirect("pcb_Drc", "modifyNetClassName"),
  "pcb_Drc.createDifferentialPair": makeDirect("pcb_Drc", "createDifferentialPair"),
  "pcb_Drc.modifyDifferentialPairName": makeDirect("pcb_Drc", "modifyDifferentialPairName"),
  "pcb_Drc.modifyDifferentialPairPositiveNet": makeDirect("pcb_Drc", "modifyDifferentialPairPositiveNet"),
  "pcb_Drc.modifyDifferentialPairNegativeNet": makeDirect("pcb_Drc", "modifyDifferentialPairNegativeNet"),
  "pcb_Drc.createEqualLengthNetGroup": makeDirect("pcb_Drc", "createEqualLengthNetGroup"),
  "pcb_Drc.addNetToEqualLengthNetGroup": makeDirect("pcb_Drc", "addNetToEqualLengthNetGroup"),
  "pcb_Drc.modifyEqualLengthNetGroupName": makeDirect("pcb_Drc", "modifyEqualLengthNetGroupName"),
  "pcb_Drc.createPadPairGroup": makeDirect("pcb_Drc", "createPadPairGroup"),
  "pcb_Drc.addPadPairToPadPairGroup": makeDirect("pcb_Drc", "addPadPairToPadPairGroup"),
  "pcb_Drc.modifyPadPairGroupName": makeDirect("pcb_Drc", "modifyPadPairGroupName"),
  "pcb_Drc.overwriteCurrentRuleConfiguration": makeDirect("pcb_Drc", "overwriteCurrentRuleConfiguration"),
  "pcb_Drc.overwriteNetRules": makeDirect("pcb_Drc", "overwriteNetRules"),
  "pcb_Drc.overwriteNetByNetRules": makeDirect("pcb_Drc", "overwriteNetByNetRules"),
  "pcb_Drc.overwriteRegionRules": makeDirect("pcb_Drc", "overwriteRegionRules"),
  "pcb_Drc.saveRuleConfiguration": makeDirect("pcb_Drc", "saveRuleConfiguration"),
  "pcb_Drc.renameRuleConfiguration": makeDirect("pcb_Drc", "renameRuleConfiguration"),
  "pcb_Drc.setAsDefaultRuleConfiguration": makeDirect("pcb_Drc", "setAsDefaultRuleConfiguration"),

  // Domain 1 — design.read (library, environment, unit)
  "lib_LibrariesList.getAllLibrariesList": makeDirect("lib_LibrariesList", "getAllLibrariesList"),
  "lib_Device.search": makeDirect("lib_Device", "search"),
  "lib_Device.getByLcscIds": makeDirect("lib_Device", "getByLcscIds"),
  "lib_Symbol.search": makeDirect("lib_Symbol", "search"),
  "lib_Symbol.get": makeDirect("lib_Symbol", "get"),
  "lib_Symbol.getDocumentSource": makeDirect("lib_Symbol", "getDocumentSource"),
  "lib_Symbol.getGeometry": makeDirect("lib_Symbol", "getGeometry"),
  "lib_Symbol.getRenderImage": makeBlob("lib_Symbol", "getRenderImage"),
  "lib_Footprint.search": makeDirect("lib_Footprint", "search"),
  "lib_Footprint.get": makeDirect("lib_Footprint", "get"),
  "lib_Footprint.getDocumentSource": makeDirect("lib_Footprint", "getDocumentSource"),
  "lib_Footprint.getGeometry": makeDirect("lib_Footprint", "getGeometry"),
  "lib_Footprint.getRenderImage": makeBlob("lib_Footprint", "getRenderImage"),
  "lib_Cbb.search": makeDirect("lib_Cbb", "search"),
  "lib_3DModel.search": makeDirect("lib_3DModel", "search"),
  "lib_SimulationModel.search": makeDirect("lib_SimulationModel", "search"),
  "lib_PanelLibrary.search": makeDirect("lib_PanelLibrary", "search"),
  "sys_Environment.getEditorCurrentVersion": makeDirect("sys_Environment", "getEditorCurrentVersion"),
  "sys_Environment.getEditorCompliedDate": makeDirect("sys_Environment", "getEditorCompliedDate"),
  "sys_Environment.isClient": makeDirect("sys_Environment", "isClient"),
  "sys_Environment.isWeb": makeDirect("sys_Environment", "isWeb"),
  "sys_Environment.isOnlineMode": makeDirect("sys_Environment", "isOnlineMode"),
  "sys_Environment.isJLCEDAProEdition": makeDirect("sys_Environment", "isJLCEDAProEdition"),
  "sys_Unit.mmToMil": makeDirect("sys_Unit", "mmToMil"),
  "sys_Unit.milToMm": makeDirect("sys_Unit", "milToMm"),
  "sys_Unit.inchToMm": makeDirect("sys_Unit", "inchToMm"),
  "sys_Unit.mmToInch": makeDirect("sys_Unit", "mmToInch"),
  "sys_Unit.inchToMil": makeDirect("sys_Unit", "inchToMil"),
  "sys_Unit.milToInch": makeDirect("sys_Unit", "milToInch"),

  // Domain 2 — design.project_create
  "dmt_Project.createProject": makeDirect("dmt_Project", "createProject"),
  "dmt_Project.openProject": makeDirect("dmt_Project", "openProject"),
  "dmt_Board.createBoard": makeDirect("dmt_Board", "createBoard"),
  "dmt_Schematic.createSchematic": makeDirect("dmt_Schematic", "createSchematic"),
  "dmt_Schematic.createSchematicPage": makeDirect("dmt_Schematic", "createSchematicPage"),
  "dmt_Pcb.createPcb": makeDirect("dmt_Pcb", "createPcb"),
  "dmt_Panel.createPanel": makeDirect("dmt_Panel", "createPanel"),
  "dmt_Folder.createFolder": makeDirect("dmt_Folder", "createFolder"),
  "dmt_EditorControl.openDocument": makeDirect("dmt_EditorControl", "openDocument"),
  "dmt_EditorControl.openLibraryDocument": makeDirect("dmt_EditorControl", "openLibraryDocument"),
  "dmt_EditorControl.openPcb2DPreview": makeDirect("dmt_EditorControl", "openPcb2DPreview"),
  "dmt_EditorControl.openPcb3DPreview": makeDirect("dmt_EditorControl", "openPcb3DPreview"),
  "lib_Symbol.create": makeDirect("lib_Symbol", "create"),
  "lib_Footprint.create": makeDirect("lib_Footprint", "create"),
  "lib_Device.create": makeDirect("lib_Device", "create"),

  // Domain 3 — opt-in high-risk design operations
  "dmt_Schematic.deleteSchematic": makeDirect("dmt_Schematic", "deleteSchematic"),
  "dmt_Schematic.deleteSchematicPage": makeDirect("dmt_Schematic", "deleteSchematicPage"),
  "dmt_Pcb.deletePcb": makeDirect("dmt_Pcb", "deletePcb"),
  "dmt_Panel.deletePanel": makeDirect("dmt_Panel", "deletePanel"),
  "pcb_Document.clearRouting": makeDirect("pcb_Document", "clearRouting"),
  "pcb_Layer.removeLayer": makeDirect("pcb_Layer", "removeLayer"),
  "pcb_Drc.deleteRuleConfiguration": makeDirect("pcb_Drc", "deleteRuleConfiguration"),
  "pcb_Drc.deleteNetClass": makeDirect("pcb_Drc", "deleteNetClass"),
  "pcb_Drc.deleteDifferentialPair": makeDirect("pcb_Drc", "deleteDifferentialPair"),
  "pcb_Drc.deleteEqualLengthNetGroup": makeDirect("pcb_Drc", "deleteEqualLengthNetGroup"),
  "pcb_Drc.deletePadPairGroup": makeDirect("pcb_Drc", "deletePadPairGroup"),
  "pcb_Drc.removeNetFromNetClass": makeDirect("pcb_Drc", "removeNetFromNetClass"),
  "pcb_Drc.removeNetFromEqualLengthNetGroup": makeDirect("pcb_Drc", "removeNetFromEqualLengthNetGroup"),
  "pcb_Drc.removePadPairFromPadPairGroup": makeDirect("pcb_Drc", "removePadPairFromPadPairGroup"),
  "lib_Symbol.delete": makeDirect("lib_Symbol", "delete"),
  "lib_Footprint.delete": makeDirect("lib_Footprint", "delete"),
  "lib_Device.delete": makeDirect("lib_Device", "delete"),
  "lib_Classification.deleteByUuid": makeDirect("lib_Classification", "deleteByUuid"),
  "lib_Classification.deleteClassification": makeDirect("lib_Classification", "deleteClassification"),
  "dmt_Project.deleteProject": makeDirect("dmt_Project", "deleteProject"),
  "dmt_Folder.deleteFolder": makeDirect("dmt_Folder", "deleteFolder"),
  "dmt_Board.deleteBoard": makeDirect("dmt_Board", "deleteBoard"),
  "dmt_Project.copyProject": makeDirect("dmt_Project", "copyProject"),
  "dmt_Project.moveProject": makeDirect("dmt_Project", "moveProject"),
  "dmt_Project.moveProjectToFolder": makeDirect("dmt_Project", "moveProjectToFolder"),
  "dmt_Project.modifyProjectCollaborationMode": makeDirect("dmt_Project", "modifyProjectCollaborationMode"),
  "dmt_Workspace.toggleToWorkspace": makeDirect("dmt_Workspace", "toggleToWorkspace"),
  "pcb_Net.setNetlist": makeDirect("pcb_Net", "setNetlist"),
  "sch_Netlist.setNetlist": makeDirect("sch_Netlist", "setNetlist"),
  "pcb_Document.importChanges": makeDirect("pcb_Document", "importChanges"),
  "sch_Document.importChanges": makeDirect("sch_Document", "importChanges"),
  "pcb_ManufactureData.deleteBomTemplate": makeDirect("pcb_ManufactureData", "deleteBomTemplate"),
  "sch_ManufactureData.deleteBomTemplate": makeDirect("sch_ManufactureData", "deleteBomTemplate"),
  "dmt_EditorControl.closeDocument": makeDirect("dmt_EditorControl", "closeDocument"),

  // Domain 5 — host.fs_read_allowlist, host.fs_write_allowlist, host.account_env_logs
  "sys_FileSystem.listFilesOfFileSystem": makeFsPathCheckedDirect("sys_FileSystem", "listFilesOfFileSystem"),
  "sys_FileSystem.existsPathInFileSystem": makeFsPathCheckedDirect("sys_FileSystem", "existsPathInFileSystem"),
  "sys_FileSystem.readFileFromFileSystem": makeFsPathCheckedBlob("sys_FileSystem", "readFileFromFileSystem"),
  "sys_FileSystem.getDocumentsPath": makeDirect("sys_FileSystem", "getDocumentsPath"),
  "sys_FileSystem.getEdaPath": makeDirect("sys_FileSystem", "getEdaPath"),
  "sys_FileSystem.getLibrariesPaths": makeDirect("sys_FileSystem", "getLibrariesPaths"),
  "sys_FileSystem.getProjectsPaths": makeDirect("sys_FileSystem", "getProjectsPaths"),
  "sys_FileSystem.saveFileToFileSystem": SAVE_FILE_INVOKER,
  "sys_Environment.getUserInfo": makeDirect("sys_Environment", "getUserInfo"),
  "sys_Log.clear": makeDirect("sys_Log", "clear"),

  // Domain 6 — ui.dialogs
  "sys_ToastMessage.showMessage": makeDirect("sys_ToastMessage", "showMessage"),
  "sys_MessageBox.showInformationMessage": makeDirect("sys_MessageBox", "showInformationMessage"),
});

export interface InEditorDispatcherOptions {
  readonly eda: EdaLike;
  readonly preset?: PresetName;
  readonly overrides?: CapabilityOverrides;
  readonly catalog?: EdaApiCatalogData;
}

export class InEditorDispatcher {
  readonly capabilities: CapabilityState;
  private readonly eda: EdaLike;
  private readonly catalog: EdaApiCatalogData;

  constructor(options: InEditorDispatcherOptions) {
    this.eda = options.eda;
    this.catalog = options.catalog ?? (catalogJson as unknown as EdaApiCatalogData);
    // Always enforce adapterMode='ext' inside the .eext extension so [CLI-only] switches stay inactive.
    this.capabilities = resolveCapabilities(options.preset ?? "review", options.overrides ?? {}, "ext");
  }

  detectEnvironment(): { isWeb: boolean; hasFileSystem: boolean; editorVersion?: string } {
    try {
      const isWebMethod = getEdaMethod(this.eda, "sys_Environment", "isWeb");
      const verMethod = getEdaMethod(this.eda, "sys_Environment", "getEditorCurrentVersion");
      const hasFsMethod =
        Boolean(getEdaMethod(this.eda, "sys_FileSystem", "saveFileToFileSystem")) ||
        Boolean(getEdaMethod(this.eda, "sys_FileSystem", "readFileFromFileSystem"));
      const isWeb = isWebMethod ? Boolean(isWebMethod.fn.call(isWebMethod.mod)) : !hasFsMethod;
      const hasFileSystem = !isWeb && hasFsMethod;
      const version = verMethod ? verMethod.fn.call(verMethod.mod) : undefined;
      return {
        isWeb,
        hasFileSystem,
        ...(typeof version === "string"
          ? { editorVersion: version.replace(/[\x00-\x1f\x7f-\x9f\u00ad\u061c\u200b-\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff]/g, "").slice(0, 64) }
          : {}),
      };
    } catch {
      return { isWeb: true, hasFileSystem: false };
    }
  }

  async dispatch(req: DispatchRequest): Promise<DispatchResult> {
    if (!req || typeof req.namespace !== "string" || typeof req.method !== "string") {
      return {
        ok: false,
        error: {
          code: "invalid_request",
          message: "namespace and method must be strings",
        },
      };
    }
    const safeArgs = req.args && typeof req.args === "object" && !Array.isArray(req.args) ? req.args : {};
    const jsonCheck = isSafeJsonValue(safeArgs, { maxStringLen: MAX_BASE64_PAYLOAD_CHARS });
    if (!jsonCheck.ok) {
      return {
        ok: false,
        error: {
          code: "invalid_request",
          message: `Unsafe request args: ${jsonCheck.message}`,
        },
      };
    }
    const decision = evaluateSurfaceInCatalog(this.catalog, this.capabilities, {
      kind: "eda_method",
      namespace: req.namespace,
      method: req.method,
    });
    if (!decision.allowed) {
      const handlerKey = `${req.namespace}.${req.method}`;
      const hasHandler = Object.hasOwn(EXTENSION_METHOD_HANDLERS, handlerKey);
      const isCritical = decision.capability ? CAPABILITY_REGISTRY[decision.capability].riskLevel === "critical" : false;
      const capHint =
        decision.reason === "capability_disabled" && decision.capability && hasHandler && !isCritical
          ? ` (ask the user to enable "${decision.capability}" in「MCP 桥接 → 设置面板... → 第 3 步」if intended)`
          : "";
      return {
        ok: false,
        error: {
          code: decision.reason,
          message: `In-editor policy denied ${decision.surfaceKey}: ${decision.reason}${capHint}`,
          ...(decision.capability ? { capability: decision.capability } : {}),
        },
      };
    }

    const key = `${req.namespace}.${req.method}`;
    const invoker = Object.hasOwn(EXTENSION_METHOD_HANDLERS, key) ? EXTENSION_METHOD_HANDLERS[key] : undefined;
    if (!invoker) {
      return {
        ok: false,
        error: {
          code: "unknown_surface",
          message: `No typed extension handler registered for ${key} (fail-closed)`,
        },
      };
    }

    if (req.namespace === "sys_FileSystem") {
      const env = this.detectEnvironment();
      if (env.isWeb || !env.hasFileSystem) {
        return {
          ok: false,
          error: {
            code: "browser_fs_unsupported",
            message: "Browser edition lacks sys_FileSystem. Use eda_export_read (base64/blob) instead.",
          },
        };
      }
    }

    try {
      const data = await invoker(this.eda, safeArgs);
      return { ok: true, data };
    } catch (err) {
      if (err instanceof PathDeniedError) {
        return {
          ok: false,
          error: {
            code: "path_denied",
            message: `${err.violationCode}: ${err.message}`,
          },
        };
      }
      const msg = err instanceof Error ? err.message : String(err);
      return {
        ok: false,
        error: {
          code: msg === "BROWSER_FS_UNSUPPORTED" ? "browser_fs_unsupported" : "execution_error",
          message: msg,
        },
      };
    }
  }
}

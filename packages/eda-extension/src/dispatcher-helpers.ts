import {
  MAX_BINARY_PAYLOAD_BYTES,
  hasSensitiveParentDir,
  isAbsoluteHostPath,
  precheckRawPathSyntax,
} from "@jlceda-typed-mcp/core/browser";

export class PathDeniedError extends Error {
  constructor(
    readonly violationCode: string,
    message: string,
  ) {
    super(message);
    this.name = "PathDeniedError";
  }
}

export function assertSafeEditorPath(rawPath: string): void {
  if (typeof rawPath !== "string") {
    throw new PathDeniedError("invalid_path", "Path must be a string");
  }
  if (rawPath.length > 1025 || rawPath.replace(/\/$/, "").length > 1024) {
    throw new PathDeniedError("path_too_long", "Path exceeds maximum length (1024 chars)");
  }
  const syntax = precheckRawPathSyntax(rawPath);
  if (!syntax.ok) {
    throw new PathDeniedError(syntax.code, syntax.message);
  }
  if (!isAbsoluteHostPath(rawPath)) {
    throw new PathDeniedError("relative_path", "Path must be absolute");
  }
  const withoutDrive = /^[A-Za-z]:/.test(rawPath) ? rawPath.slice(2) : rawPath;
  const segs = withoutDrive.replace(/\\/g, "/").split("/").filter((s) => s.length > 0 && s !== ".");
  if (segs.length === 0) {
    throw new PathDeniedError("bare_root", "Refusing operation on filesystem root");
  }
  const sensitiveParent = hasSensitiveParentDir(rawPath);
  if (sensitiveParent) {
    throw new PathDeniedError("sensitive_parent_dir", `Access inside sensitive directory "${sensitiveParent}" is forbidden`);
  }
}

/* eslint-disable @typescript-eslint/no-explicit-any */
export type EdaLike = Record<string, Record<string, (...args: any[]) => any>>;
export type MethodInvoker = (eda: EdaLike, args: Record<string, unknown>) => Promise<unknown>;

export async function toBase64Payload(value: unknown): Promise<unknown> {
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

export function getParams(args: Record<string, unknown>): unknown[] {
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

export function getEdaMethod(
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

export function makeDirect(ns: string, method: string): MethodInvoker {
  // Literal call lookup validated against frozen dispatch map (never exposes arbitrary globals/eval).
  return async (eda, args) => {
    const resolved = getEdaMethod(eda, ns, method);
    if (!resolved) {
      throw new Error(`EDA API method unavailable in this editor build: ${ns}.${method}`);
    }
    return await resolved.fn.apply(resolved.mod, getParams(args));
  };
}

export function makeBlob(ns: string, method: string): MethodInvoker {
  const inner = makeDirect(ns, method);
  return async (eda, args) => toBase64Payload(await inner(eda, args));
}

export function makeSourceBlob(ns: string, method: string): MethodInvoker {
  const inner = makeDirect(ns, method);
  return async (eda, args) => {
    const res = await inner(eda, args);
    if (
      res &&
      typeof res === "object" &&
      (res as { ok?: unknown }).ok === true &&
      (res as { value?: unknown }).value &&
      typeof ((res as { value?: { arrayBuffer?: unknown } }).value?.arrayBuffer) === "function"
    ) {
      return {
        ok: true,
        value: await toBase64Payload((res as { value: unknown }).value),
      };
    }
    return res;
  };
}

export function makePolygonDirect(ns: string, method: string, polyIndex: number): MethodInvoker {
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

export function makeComplexPolygonDirect(ns: string, method: string, polyIndex: number): MethodInvoker {
  return async (eda, args) => {
    const resolved = getEdaMethod(eda, ns, method);
    if (!resolved) {
      throw new Error(`EDA API method unavailable in this editor build: ${ns}.${method}`);
    }
    const params = getParams(args).slice();
    const raw = params[polyIndex];
    const complexCreate = getEdaMethod(eda, "pcb_MathPolygon", "createComplexPolygon");
    const polyCreate = getEdaMethod(eda, "pcb_MathPolygon", "createPolygon");
    const target = Array.isArray(raw)
      ? raw
      : raw &&
          typeof raw === "object" &&
          typeof (raw as { getSource?: unknown }).getSource !== "function" &&
          Array.isArray((raw as { polygon?: unknown }).polygon)
        ? (raw as { polygon: unknown[] }).polygon
        : undefined;
    if (target) {
      if (complexCreate) {
        params[polyIndex] = complexCreate.fn.call(complexCreate.mod, target);
      } else if (polyCreate && !Array.isArray(target[0])) {
        params[polyIndex] = polyCreate.fn.call(polyCreate.mod, target);
      }
    }
    return await resolved.fn.apply(resolved.mod, params);
  };
}

import { isCapabilityId, type CapabilityOverrides } from "@jlceda-typed-mcp/core/browser";
import type { EdaLike } from "./dispatcher.js";
import {
  CONFIG_KEY,
  DEFAULT_CONFIG,
  FORBIDDEN_KEYS,
  TOKEN_STORAGE_KEY,
  validateAuthToken,
  type BridgeStoredConfig,
} from "./runtime.js";

// NOTE: Module-local serialization only; concurrent read-modify-write calls from separate
// extension contexts sharing sys_Storage are not cross-context locked.
let configWriteChain: Promise<unknown> = Promise.resolve();

export function sanitizeOverrides(raw: unknown): CapabilityOverrides | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const out: CapabilityOverrides = {};
  let hasAny = false;
  for (const [k, v] of Object.entries(raw)) {
    if (FORBIDDEN_KEYS.has(k) || !isCapabilityId(k) || typeof v !== "boolean") continue;
    out[k] = v;
    hasAny = true;
  }
  return hasAny ? out : undefined;
}

export function canonicalOverridesKey(
  overrides: CapabilityOverrides | undefined,
  allowPreview = false,
): string {
  let base = "";
  if (overrides) {
    const keys = Object.keys(overrides);
    if (keys.length > 0) {
      const sorted = keys
        .sort()
        .map((k) => [k, Boolean(overrides[k as keyof CapabilityOverrides])]);
      base = JSON.stringify(sorted);
    }
  }
  return allowPreview ? `${base}#preview` : base;
}

export function readConfigStrict(edaObj: EdaLike): BridgeStoredConfig | null {
  try {
    const saved = edaObj.sys_Storage?.getExtensionUserConfig?.(CONFIG_KEY) as Partial<BridgeStoredConfig> | undefined;
    if (saved && typeof saved === "object" && !Array.isArray(saved) && typeof saved.bridgeUrl === "string") {
      const overrides = sanitizeOverrides(saved.overrides);
      const notifyOnDeny = typeof saved.notifyOnDeny === "boolean" ? saved.notifyOnDeny : true;
      const rememberToken = saved.rememberToken === true;
      const autoConnect = rememberToken && saved.autoConnect === true;
      const allowPreview = saved.allowPreview === true;
      return {
        bridgeUrl: saved.bridgeUrl,
        preset: saved.preset === "standard" || saved.preset === "strict" ? saved.preset : "review",
        notifyOnDeny,
        rememberToken,
        autoConnect,
        allowPreview,
        ...(overrides ? { overrides } : {}),
      };
    }
  } catch {
    return null;
  }
  return null;
}

export function readConfig(edaObj: EdaLike): BridgeStoredConfig {
  return readConfigStrict(edaObj) ?? { ...DEFAULT_CONFIG };
}

export function buildConfigPreservingFlags(
  current: BridgeStoredConfig,
  patch: {
    bridgeUrl?: string;
    preset?: BridgeStoredConfig["preset"];
    notifyOnDeny?: boolean;
    rememberToken?: boolean;
    autoConnect?: boolean;
    allowPreview?: boolean;
    overrides?: CapabilityOverrides | undefined;
  },
): BridgeStoredConfig {
  const rememberToken = patch.rememberToken !== undefined ? patch.rememberToken === true : current.rememberToken === true;
  const autoConnect =
    rememberToken && (patch.autoConnect !== undefined ? patch.autoConnect === true : current.autoConnect === true);
  const allowPreview =
    patch.allowPreview !== undefined ? patch.allowPreview === true : current.allowPreview === true;
  const overrides = Object.hasOwn(patch, "overrides") ? patch.overrides : current.overrides;
  return {
    bridgeUrl: patch.bridgeUrl ?? current.bridgeUrl,
    preset: patch.preset ?? current.preset,
    notifyOnDeny: patch.notifyOnDeny !== undefined ? patch.notifyOnDeny : current.notifyOnDeny !== false,
    rememberToken,
    autoConnect,
    allowPreview,
    ...(overrides ? { overrides } : {}),
  };
}

export async function persistConfig(edaObj: EdaLike, next: BridgeStoredConfig): Promise<boolean> {
  const setFn = edaObj.sys_Storage?.setExtensionUserConfig;
  if (typeof setFn !== "function") return false;
  try {
    const res = await setFn.call(edaObj.sys_Storage, CONFIG_KEY, next);
    return res !== false;
  } catch {
    return false;
  }
}

export function readSavedToken(edaObj: EdaLike): string | undefined {
  try {
    const raw = edaObj.sys_Storage?.getExtensionUserConfig?.(TOKEN_STORAGE_KEY) as unknown;
    if (typeof raw !== "string") return undefined;
    const trimmed = raw.trim();
    if (!trimmed || validateAuthToken(trimmed) !== null) return undefined;
    return trimmed;
  } catch {
    return undefined;
  }
}

export function hasSavedToken(edaObj: EdaLike): boolean {
  return readSavedToken(edaObj) !== undefined;
}

export async function persistSavedToken(edaObj: EdaLike, token: string): Promise<boolean> {
  const trimmed = token.trim();
  if (validateAuthToken(trimmed) !== null) return false;
  const setFn = edaObj.sys_Storage?.setExtensionUserConfig;
  if (typeof setFn !== "function") return false;
  try {
    const res = await setFn.call(edaObj.sys_Storage, TOKEN_STORAGE_KEY, trimmed);
    return res !== false;
  } catch {
    return false;
  }
}

export async function clearSavedToken(edaObj: EdaLike): Promise<boolean> {
  const storage = edaObj.sys_Storage;
  if (!storage) return false;
  const delFn = storage.deleteExtensionUserConfig;
  if (typeof delFn === "function") {
    try {
      const res = await delFn.call(storage, TOKEN_STORAGE_KEY);
      if (res !== false) return true;
    } catch {
      // Fall back to overwriting with an empty string below
    }
  }
  const setFn = storage.setExtensionUserConfig;
  if (typeof setFn !== "function") return false;
  try {
    const res = await setFn.call(storage, TOKEN_STORAGE_KEY, "");
    return res !== false;
  } catch {
    return false;
  }
}

export function runSerializedConfigWrite<T>(task: () => Promise<T>): Promise<T> {
  const result = configWriteChain.then(task, task);
  configWriteChain = result.catch(() => {});
  return result;
}

export function validateOverridesInput(
  raw: unknown,
  fallback: CapabilityOverrides | undefined,
): { ok: true; value: CapabilityOverrides | undefined } | { ok: false; error: string } {
  if (raw === undefined) return { ok: true, value: fallback };
  if (raw === null) return { ok: true, value: undefined };
  if (typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, error: "overrides 必须为普通对象或 null。" };
  }
  const proto = Object.getPrototypeOf(raw) as object | null;
  if (proto !== Object.prototype && proto !== null) {
    return { ok: false, error: "overrides 必须为普通对象或 null。" };
  }
  return { ok: true, value: sanitizeOverrides(raw) };
}

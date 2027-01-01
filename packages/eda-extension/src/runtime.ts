import type { CapabilityOverrides, PresetName } from "@jlceda-typed-mcp/core/browser";
import { readNonObjectPrototypeProp, type EdaLike } from "./dispatcher.js";

declare const __JLCEDA_BUILD_PROFILE__: string | undefined;
declare const __JLCEDA_SMOKE_BUILD__: boolean | undefined;
declare const __JLCEDA_EXT_VERSION__: string | undefined;

export type BuildProfile = "release" | "smoke" | "manual";

export const BUILD_PROFILE: BuildProfile =
  typeof __JLCEDA_BUILD_PROFILE__ === "string" &&
  (__JLCEDA_BUILD_PROFILE__ === "release" || __JLCEDA_BUILD_PROFILE__ === "smoke" || __JLCEDA_BUILD_PROFILE__ === "manual")
    ? __JLCEDA_BUILD_PROFILE__
    : typeof __JLCEDA_SMOKE_BUILD__ !== "undefined" && __JLCEDA_SMOKE_BUILD__ === true
      ? "smoke"
      : "release";
export const IS_SMOKE_BUILD = BUILD_PROFILE === "smoke";
export const IS_MANUAL_BUILD = BUILD_PROFILE === "manual";
export const EXT_VERSION = typeof __JLCEDA_EXT_VERSION__ === "string" && __JLCEDA_EXT_VERSION__ ? __JLCEDA_EXT_VERSION__ : "0.1.2";
const PROFILE_SUFFIX = BUILD_PROFILE === "smoke" ? "-smoke" : BUILD_PROFILE === "manual" ? "-manual" : "";
export const SERVER_BUNDLE_ASSET_PATH = "assets/jlceda-typed-mcp-server.zip";

export const WS_ID = `jlceda-typed-mcp-bridge${PROFILE_SUFFIX}-ws`;
export const CONFIG_KEY = `jlceda-typed-mcp${PROFILE_SUFFIX}.bridge-config`;
export const TOKEN_STORAGE_KEY = `jlceda-typed-mcp${PROFILE_SUFFIX}.saved-token`;
export const ONBOARDING_KEY = `jlceda-typed-mcp${PROFILE_SUFFIX}.onboarding-shown`;
export const EXT_API_NAMESPACE = `jlceda-typed-mcp${PROFILE_SUFFIX}`;
export const EXT_API_NAME = "dispatch";
export const SETTINGS_IFRAME_ID = `jlceda-typed-mcp-settings${PROFILE_SUFFIX}`;
export const SETTINGS_RPC_TOPIC = `jlceda-typed-mcp${PROFILE_SUFFIX}.settings`;
export const SETTINGS_CTRL_TOPIC = `jlceda-typed-mcp${PROFILE_SUFFIX}.ctrl`;
export const SETTINGS_HTML_PATH = "/iframe/settings.html";
function generateInstanceId(): string {
  try {
    const c = (globalThis as { crypto?: { randomUUID?: () => string; getRandomValues?: (arr: Uint8Array) => Uint8Array } }).crypto;
    if (typeof c?.randomUUID === "function") {
      return c.randomUUID();
    }
    if (typeof c?.getRandomValues === "function") {
      const bytes = new Uint8Array(16);
      c.getRandomValues(bytes);
      return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
    }
  } catch {
    // Fallback below if crypto is unavailable in sandbox
  }
  const r1 = Math.floor(Math.random() * 0x100000000).toString(16).padStart(8, "0");
  const r2 = Math.floor(Math.random() * 0x100000000).toString(16).padStart(8, "0");
  return `${r1}-${r2}-${Date.now().toString(16)}`;
}

export const INSTANCE_ID = generateInstanceId();
export const INSTANCE_WS_ID = `${WS_ID}-${INSTANCE_ID.slice(0, 8)}`;
export const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

export interface BridgeStoredConfig {
  bridgeUrl: string;
  preset: PresetName;
  overrides?: CapabilityOverrides;
  notifyOnDeny?: boolean;
  rememberToken?: boolean;
  autoConnect?: boolean;
  allowPreview?: boolean;
}

export const DEFAULT_CONFIG: BridgeStoredConfig = {
  bridgeUrl: "ws://127.0.0.1:8765/bridge/ws",
  preset: "review",
  rememberToken: false,
  autoConnect: false,
  allowPreview: false,
};

// JLCEDA Pro injects `eda` as a lexical runtime binding (NOT always on `globalThis`).
declare const eda: EdaLike | undefined;

export function getGlobalEda(): EdaLike {
  if (typeof eda !== "undefined" && eda) {
    return eda;
  }
  const g = globalThis as { eda?: EdaLike };
  if (g.eda) {
    return g.eda;
  }
  throw new Error("当前运行环境未提供 eda 对象");
}

const LOOPBACK_WS_URL_RE = /^(ws|wss):\/\/(\[[0-9a-fA-F:]+\]|[A-Za-z0-9.-]+)(?::([0-9]{1,5}))?(\/[^?#\\\s]*)?$/i;

export const MAX_AUTH_TOKEN_LENGTH = 1024;
export const HANDSHAKE_TIMEOUT_MS = 10_000;
const UNSAFE_TOKEN_CHARS_RE = /[\x00-\x20\x7f-\x9f\u00a0\u00ad\u061c\u200b-\u200f\u2028-\u202e\u2060\u2066-\u2069\u3000\ufeff]/;

function isUnsafeDisplayChar(code: number): boolean {
  return (
    code <= 0x1f ||
    (code >= 0x7f && code <= 0x9f) ||
    code === 0x00ad ||
    code === 0x061c ||
    (code >= 0x200b && code <= 0x200f) ||
    (code >= 0x202a && code <= 0x202e) ||
    code === 0x2060 ||
    (code >= 0x2066 && code <= 0x2069) ||
    code === 0xfeff
  );
}

export function sanitizeDisplayToken(raw: string, maxLen: number): string {
  if (maxLen <= 0 || raw.length === 0) return "";
  let out = "";
  for (let i = 0; i < raw.length && out.length < maxLen; i += 1) {
    if (!isUnsafeDisplayChar(raw.charCodeAt(i))) {
      out += raw[i]!;
    }
  }
  return out;
}

export function isValidPreset(value: unknown): value is PresetName {
  return value === "review" || value === "standard" || value === "strict";
}

export function presetLabelZh(preset: PresetName | undefined): string {
  if (preset === "standard") return "常规编辑 (standard)";
  if (preset === "strict") return "全部关闭 (strict)";
  if (preset === "review") return "只读 (review)";
  return "无";
}

export function notify(edaObj: EdaLike, message: string): void {
  try {
    edaObj.sys_ToastMessage?.showMessage?.(message);
  } catch {
    // Ignore UI notification failures in headless contexts
  }
}

export function validateAuthToken(raw: string): string | null {
  if (raw.length < 16 || raw.length > MAX_AUTH_TOKEN_LENGTH) {
    return raw.length < 16 ? "连接口令至少需要 16 位字符。" : `连接口令长度不能超过 ${MAX_AUTH_TOKEN_LENGTH} 位字符。`;
  }
  if (UNSAFE_TOKEN_CHARS_RE.test(raw)) {
    return "连接口令不能包含空白、控制或不可见字符。";
  }
  return null;
}

export function isLoopbackWsUrl(rawUrl: string): boolean {
  if (typeof rawUrl !== "string" || rawUrl.length === 0 || rawUrl.length > 256) return false;
  for (let i = 0; i < rawUrl.length; i += 1) {
    const code = rawUrl.charCodeAt(i);
    if (
      code <= 0x20 ||
      (code >= 0x7f && code <= 0x9f) ||
      code === 0x00ad ||
      code === 0x061c ||
      (code >= 0x200b && code <= 0x200f) ||
      (code >= 0x202a && code <= 0x202e) ||
      code === 0x2060 ||
      (code >= 0x2066 && code <= 0x2069) ||
      code === 0xfeff
    ) {
      return false;
    }
  }
  if (/[@?#%\\]/.test(rawUrl)) return false;
  // Parse without relying on global `URL` (some JLCEDA Pro extension sandboxes omit or restrict it).
  const match = LOOPBACK_WS_URL_RE.exec(rawUrl);
  if (!match) return false;
  const rawHost = match[2]!.toLowerCase();
  const host = rawHost.startsWith("[") && rawHost.endsWith("]") ? rawHost.slice(1, -1) : rawHost;
  if (host !== "127.0.0.1" && host !== "::1" && host !== "localhost") return false;
  const portStr = match[3];
  if (portStr !== undefined) {
    if (portStr.length > 1 && portStr.startsWith("0")) return false;
    const port = Number(portStr);
    if (!Number.isInteger(port) || port < 1 || port > 65535) return false;
  }
  const urlPath = match[4] ?? "";
  if (urlPath.includes("//") || urlPath.split("/").some((seg) => seg === ".." || seg === ".")) {
    return false;
  }
  return true;
}

export function detectEdaEnvironment(edaObj: EdaLike): { isWeb: boolean; hasFileSystem: boolean; editorVersion?: string } {
  try {
    const env = readNonObjectPrototypeProp(edaObj, "sys_Environment");
    const fsApi = readNonObjectPrototypeProp(edaObj, "sys_FileSystem");
    const saveFn = fsApi ? readNonObjectPrototypeProp(fsApi, "saveFileToFileSystem") : undefined;
    const readFn = fsApi ? readNonObjectPrototypeProp(fsApi, "readFileFromFileSystem") : undefined;
    const hasFsMethod = typeof saveFn === "function" || typeof readFn === "function";
    const isWebFn = env ? readNonObjectPrototypeProp(env, "isWeb") : undefined;
    const verFn = env ? readNonObjectPrototypeProp(env, "getEditorCurrentVersion") : undefined;
    const isWeb = typeof isWebFn === "function" ? Boolean((isWebFn as () => unknown).call(env)) : !hasFsMethod;
    const hasFileSystem = !isWeb && hasFsMethod;
    const version = typeof verFn === "function" ? (verFn as () => unknown).call(env) : undefined;
    return {
      isWeb,
      hasFileSystem,
      ...(typeof version === "string"
        ? { editorVersion: sanitizeDisplayToken(version, 64) }
        : {}),
    };
  } catch {
    return { isWeb: true, hasFileSystem: false };
  }
}

export function promptInputDialog(
  edaObj: EdaLike,
  beforeContent: string,
  title: string,
  type: "text" | "password",
  defaultValue?: string,
): Promise<string | undefined> {
  const fn = edaObj.sys_Dialog?.showInputDialog;
  if (typeof fn !== "function") return Promise.resolve(undefined);
  return new Promise((resolve) => {
    let settled = false;
    const finish = (val: unknown) => {
      if (settled) return;
      settled = true;
      resolve(typeof val === "string" ? val : undefined);
    };
    try {
      const maybeRet = fn.call(
        edaObj.sys_Dialog,
        beforeContent,
        undefined,
        title,
        type,
        defaultValue ?? "",
        undefined,
        (value: unknown) => finish(value),
      ) as unknown;
      if (maybeRet && typeof (maybeRet as PromiseLike<unknown>).then === "function") {
        // Only settle from a Promise if it resolves to a string (so Promise<void> does not discard callbackFn).
        void Promise.resolve(maybeRet).then(
          (val) => {
            if (typeof val === "string") finish(val);
          },
          () => finish(undefined),
        );
      }
    } catch {
      finish(undefined);
    }
  });
}

export function probeExternalInteraction(edaObj: EdaLike): boolean | null {
  const closeFn = edaObj.sys_WebSocket?.close;
  if (typeof closeFn !== "function") return null;
  // Calling close() on an unused probe ID performs zero network I/O and throws
  // immediately in JLCEDA Pro when "允许外部交互" is disabled.
  try {
    const ret = closeFn.call(edaObj.sys_WebSocket, `${WS_ID}-perm-probe`, 1000, "probe") as unknown;
    if (ret && typeof (ret as PromiseLike<unknown>).then === "function") {
      void Promise.resolve(ret).catch(() => {});
      return null;
    }
    return true;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/外部交互|external\s*interaction|permission|forbidden|not\s*allowed|blocked|无权限|未授权|未启用|禁止/i.test(msg)) {
      return false;
    }
    return null;
  }
}

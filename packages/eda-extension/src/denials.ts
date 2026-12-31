import { CAPABILITY_REGISTRY, isCapabilityId } from "@jlceda-typed-mcp/core/browser";
import { EXTENSION_METHOD_HANDLERS, type EdaLike } from "./dispatcher.js";
import { notify, sanitizeDisplayToken } from "./runtime.js";

export interface DeniedEvent {
  time: string;
  surface: string;
  capability?: string;
  code: string;
}

const MAX_RECENT_DENIALS = 20;
const DENY_TOAST_COOLDOWN_MS = 1500;
const MAX_DENY_TOAST_MAP_SIZE = 64;
const RECORDED_DENY_CODES = new Set([
  "capability_disabled",
  "preview_disabled",
  "unknown_surface",
  "browser_fs_unsupported",
  "path_denied",
]);

let recentDenials: DeniedEvent[] = [];
const lastDenyToastAt = new Map<string, number>();

export function getRecentDenials(): DeniedEvent[] {
  return recentDenials.slice();
}

export function clearDenials(): void {
  recentDenials = [];
  lastDenyToastAt.clear();
}

const DENY_TIME_RE = /^(?:(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d|--:--:--)$/;
const MAX_REPLACE_SCAN = MAX_RECENT_DENIALS * 2;

export function replaceRecentDenials(rawList: unknown): void {
  if (!Array.isArray(rawList)) return;
  const next: DeniedEvent[] = [];
  const limit = Math.min(rawList.length, MAX_REPLACE_SCAN);
  for (let i = 0; i < limit; i += 1) {
    const item = rawList[i] as unknown;
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const rec = item as Record<string, unknown>;
    const code = Object.hasOwn(rec, "code") ? rec.code : undefined;
    const surface = Object.hasOwn(rec, "surface") ? rec.surface : undefined;
    const capability = Object.hasOwn(rec, "capability") ? rec.capability : undefined;
    const time = Object.hasOwn(rec, "time") ? rec.time : undefined;
    if (typeof code !== "string" || !RECORDED_DENY_CODES.has(code)) continue;
    if (typeof surface !== "string") continue;
    const safeCap = typeof capability === "string" && isCapabilityId(capability) ? capability : undefined;
    const safeTime = typeof time === "string" && DENY_TIME_RE.test(time) ? time : "--:--:--";
    next.push({
      time: safeTime,
      surface: sanitizeDisplayToken(surface, 128),
      ...(safeCap ? { capability: safeCap } : {}),
      code,
    });
    if (next.length >= MAX_RECENT_DENIALS) break;
  }
  recentDenials = next;
}

export function recordDenial(
  edaObj: EdaLike,
  surface: string,
  code: string,
  capability: string | undefined,
  notifyOnDeny: boolean,
): boolean {
  if (!RECORDED_DENY_CODES.has(code)) return false;
  const safeSurface = sanitizeDisplayToken(surface, 128);
  const safeCap = capability && isCapabilityId(capability) ? capability : undefined;
  const now = new Date();
  const time = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}:${String(now.getSeconds()).padStart(2, "0")}`;
  recentDenials.unshift({
    time,
    surface: safeSurface,
    ...(safeCap ? { capability: safeCap } : {}),
    code,
  });
  if (recentDenials.length > MAX_RECENT_DENIALS) {
    recentDenials = recentDenials.slice(0, MAX_RECENT_DENIALS);
  }
  if (!notifyOnDeny) return true;
  const nowMs = now.getTime();
  const throttleKey = `${code}:${safeCap ?? safeSurface}`;
  // Check cooldown BEFORE LRU eviction so hitting the oldest cached key cannot bypass throttling.
  const prev = lastDenyToastAt.get(throttleKey);
  if (prev !== undefined && nowMs - prev < DENY_TOAST_COOLDOWN_MS) return true;
  lastDenyToastAt.delete(throttleKey);
  if (lastDenyToastAt.size >= MAX_DENY_TOAST_MAP_SIZE) {
    for (const [k, ts] of lastDenyToastAt.entries()) {
      if (nowMs - ts >= DENY_TOAST_COOLDOWN_MS) lastDenyToastAt.delete(k);
    }
    if (lastDenyToastAt.size >= MAX_DENY_TOAST_MAP_SIZE) {
      const oldestKey = lastDenyToastAt.keys().next().value;
      if (oldestKey !== undefined) lastDenyToastAt.delete(oldestKey);
    }
  }
  lastDenyToastAt.set(throttleKey, nowMs);
  if (code === "preview_disabled" && safeCap) {
    const isCritical = CAPABILITY_REGISTRY[safeCap].riskLevel === "critical";
    const hasHandler = Object.hasOwn(EXTENSION_METHOD_HANDLERS, safeSurface);
    if (isCritical) {
      notify(edaObj, `已拦截极高风险预览接口（${safeSurface}）。`);
    } else if (hasHandler) {
      notify(edaObj, `已拦截预览接口（${safeSurface}）：需同时开启「允许预览接口」与 ${safeCap}。`);
    } else {
      notify(edaObj, `已拦截未受支持的预览接口（${safeSurface}）。`);
    }
  } else if (code === "capability_disabled" && safeCap) {
    const isCritical = CAPABILITY_REGISTRY[safeCap].riskLevel === "critical";
    const hasHandler = Object.hasOwn(EXTENSION_METHOD_HANDLERS, safeSurface);
    if (isCritical) {
      notify(edaObj, `已拦截极高风险操作（${safeCap}）。`);
    } else if (hasHandler) {
      notify(edaObj, `已拦截 AI 操作（需授权 ${safeCap}）：可在「MCP 桥接 → 设置面板...」查看并按需开启。`);
    } else {
      notify(edaObj, `已拦截未受支持的操作（${safeSurface}）。`);
    }
  } else if (code === "browser_fs_unsupported") {
    notify(edaObj, "已拦截：网页版不支持直接读写电脑本地路径，请改用内存导出。");
  } else if (code === "path_denied") {
    notify(edaObj, "已拦截不安全的文件路径操作。");
  } else {
    notify(edaObj, `已拦截未授权操作：${safeSurface}`);
  }
  return true;
}

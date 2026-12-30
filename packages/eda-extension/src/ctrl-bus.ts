import type { PresetName } from "@jlceda-typed-mcp/core/browser";
import type { EdaLike } from "./dispatcher.js";
import { INSTANCE_ID, SETTINGS_CTRL_TOPIC, isLoopbackWsUrl, isValidPreset } from "./runtime.js";

export const MAX_CTRL_SKEW_MS = 10_000;
export const MAX_CTRL_SEQ = 0x7fff_ffff;
export const MAX_CTRL_ORIGIN_LEN = 128;
export const MAX_CTRL_OVERRIDES_KEY_LEN = 4096;

export type ValidatedCtrlEvent =
  | { type: "disconnect"; origin: string; reason: string }
  | { type: "reconfigure_check"; origin: string; bridgeUrl: string; preset: PresetName; overridesKey: string }
  | { type: "denials_sync"; origin: string; denials: unknown[] }
  | { type: "clear_denials"; origin: string }
  | {
      type: "status_sync";
      origin: string;
      connected: true;
      activeUrl: string;
      activePreset: PresetName;
      activeOverridesKey: string;
      denials?: unknown[];
      isSnapshot?: boolean;
    }
  | { type: "status_sync"; origin: string; connected: false };

export interface CtrlBusHandlers {
  onStatusQuery: (edaObj: EdaLike) => void;
  onEvent: (edaObj: EdaLike, event: ValidatedCtrlEvent) => void;
}

let ctrlBusTask: { cancel?: () => void } | undefined;
let ctrlSubscribed = false;
let ctrlSubscribedAfterBus = false;
let lastCtrlTs = 0;
let lastCtrlSeq = 0;
let lastCtrlOrigin = "";

function parseCtrlSeq(raw: unknown): number | null {
  if (raw === undefined) return 0;
  if (typeof raw !== "number" || !Number.isSafeInteger(raw) || raw < 0 || raw > MAX_CTRL_SEQ) {
    return null;
  }
  return raw;
}

function isClockNewer(ts: number, seq: number, origin: string): boolean {
  if (ts !== lastCtrlTs) return ts > lastCtrlTs;
  if (seq !== lastCtrlSeq) return seq > lastCtrlSeq;
  return origin > lastCtrlOrigin;
}

function nextCtrlClock(): { ts: number; seq: number; prevTs: number; prevSeq: number; prevOrigin: string } {
  const prevTs = lastCtrlTs;
  const prevSeq = lastCtrlSeq;
  const prevOrigin = lastCtrlOrigin;
  const now = Date.now();
  if (now > lastCtrlTs) {
    lastCtrlTs = now;
    lastCtrlSeq = 0;
  } else if (lastCtrlSeq < MAX_CTRL_SEQ) {
    lastCtrlSeq += 1;
  } else {
    // At exact MAX_CTRL_SEQ near the skew ceiling, rolling ts + 1 may cause a self-healing 1ms drop.
    lastCtrlTs += 1;
    lastCtrlSeq = 0;
  }
  lastCtrlOrigin = INSTANCE_ID;
  return { ts: lastCtrlTs, seq: lastCtrlSeq, prevTs, prevSeq, prevOrigin };
}

export function publishCtrl(edaObj: EdaLike, payload: Record<string, unknown>): void {
  const pubFn = edaObj.sys_MessageBus?.publish;
  if (typeof pubFn !== "function") return;
  const { ts, seq, prevTs, prevSeq, prevOrigin } = nextCtrlClock();
  try {
    pubFn.call(edaObj.sys_MessageBus, SETTINGS_CTRL_TOPIC, {
      ...payload,
      origin: INSTANCE_ID,
      ts,
      seq,
    });
  } catch {
    // Assumes atomic publish (no partial fan-out); restore clock only if no re-entrant update superseded it.
    if (lastCtrlTs === ts && lastCtrlSeq === seq && lastCtrlOrigin === INSTANCE_ID) {
      lastCtrlTs = prevTs;
      lastCtrlSeq = prevSeq;
      lastCtrlOrigin = prevOrigin;
    }
  }
}

export function cancelCtrlBusTask(): void {
  const task = ctrlBusTask;
  ctrlBusTask = undefined;
  ctrlSubscribed = false;
  ctrlSubscribedAfterBus = false;
  if (task?.cancel) {
    try {
      task.cancel();
    } catch {
      // Ignore subscribe cancel errors
    }
  }
}

function validateCtrlEvent(msg: Record<string, unknown>, origin: string, type: unknown): ValidatedCtrlEvent | null {
  switch (type) {
    case "disconnect": {
      const reason = msg.reason;
      return {
        type: "disconnect",
        origin,
        reason: typeof reason === "string" && reason.length <= 64 ? reason : "peer_disconnect",
      };
    }
    case "reconfigure_check": {
      const rawUrl = msg.bridgeUrl;
      const rawPreset = msg.preset;
      const rawOverridesKey = msg.overridesKey;
      const bridgeUrl = typeof rawUrl === "string" && isLoopbackWsUrl(rawUrl) ? rawUrl : undefined;
      const preset = isValidPreset(rawPreset) ? rawPreset : undefined;
      const overridesKey =
        typeof rawOverridesKey === "string" && rawOverridesKey.length <= MAX_CTRL_OVERRIDES_KEY_LEN
          ? rawOverridesKey
          : undefined;
      if (!bridgeUrl || !preset || overridesKey === undefined) return null;
      return { type: "reconfigure_check", origin, bridgeUrl, preset, overridesKey };
    }
    case "denials_sync": {
      const denials = msg.denials;
      if (!Array.isArray(denials)) return null;
      return { type: "denials_sync", origin, denials };
    }
    case "clear_denials":
      return { type: "clear_denials", origin };
    case "status_sync": {
      const connected = msg.connected;
      if (connected === true) {
        const rawUrl = msg.activeUrl;
        const rawPreset = msg.activePreset;
        const rawOverridesKey = msg.activeOverridesKey;
        const denials = msg.denials;
        const isSnapshot = msg.isSnapshot === true;
        const activeUrl = typeof rawUrl === "string" && isLoopbackWsUrl(rawUrl) ? rawUrl : undefined;
        const activePreset = isValidPreset(rawPreset) ? rawPreset : undefined;
        const activeOverridesKey =
          typeof rawOverridesKey === "string" && rawOverridesKey.length <= MAX_CTRL_OVERRIDES_KEY_LEN
            ? rawOverridesKey
            : undefined;
        if (!activeUrl || !activePreset || activeOverridesKey === undefined) return null;
        return {
          type: "status_sync",
          origin,
          connected: true,
          activeUrl,
          activePreset,
          activeOverridesKey,
          ...(Array.isArray(denials) ? { denials } : {}),
          ...(isSnapshot ? { isSnapshot: true } : {}),
        };
      }
      if (connected === false) {
        return { type: "status_sync", origin, connected: false };
      }
      return null;
    }
    default:
      return null;
  }
}

export function ensureCtrlSubscribed(
  edaObj: EdaLike,
  handlers: CtrlBusHandlers,
  forceResubscribe = false,
): void {
  const upgrading = forceResubscribe && !ctrlSubscribedAfterBus;
  if (!upgrading && ctrlSubscribed) return;
  const subFn = edaObj.sys_MessageBus?.subscribe;
  if (typeof subFn !== "function") return;
  // NOTE: If an earlier pre-bus subscribe() returned no cancel handle, upgrading with forceResubscribe=true
  // cannot unsubscribe that legacy callback (normal events remain deduped by (lastCtrlTs, lastCtrlSeq, lastCtrlOrigin)).
  const prevTask = upgrading ? ctrlBusTask : undefined;
  try {
    const task = subFn.call(edaObj.sys_MessageBus, SETTINGS_CTRL_TOPIC, (raw: unknown) => {
      try {
        if (!raw || typeof raw !== "object" || Array.isArray(raw)) return;
        const msg = raw as Record<string, unknown>;
        const origin = msg.origin;
        if (origin === INSTANCE_ID || typeof origin !== "string" || origin.length === 0 || origin.length > MAX_CTRL_ORIGIN_LEN) {
          return;
        }
        const now = Date.now();
        const type = msg.type;
        // When an active owner answers status_query, it may advance its (ts, seq) up to (afterTs, afterSeq)
        // so its reply increments seq without pushing ts past MAX_CTRL_SKEW_MS; idle peers restore their clock.
        if (type === "status_query") {
          const afterTs = msg.afterTs;
          const afterSeq = parseCtrlSeq(msg.afterSeq);
          const validAfter =
            typeof afterTs === "number" &&
            Number.isSafeInteger(afterTs) &&
            afterTs >= 0 &&
            afterTs <= now + MAX_CTRL_SKEW_MS &&
            afterSeq !== null &&
            afterSeq < MAX_CTRL_SEQ &&
            isClockNewer(afterTs, afterSeq, origin);
          const prevTs = lastCtrlTs;
          const prevSeq = lastCtrlSeq;
          const prevOrigin = lastCtrlOrigin;
          if (validAfter && afterSeq !== null) {
            lastCtrlTs = afterTs;
            lastCtrlSeq = afterSeq;
            lastCtrlOrigin = origin;
          }
          try {
            handlers.onStatusQuery(edaObj);
          } finally {
            // Restore clock if handler did not emit a reply (idle peer, failed publish, or thrown handler).
            if (validAfter && lastCtrlTs === afterTs && lastCtrlSeq === afterSeq && lastCtrlOrigin === origin) {
              lastCtrlTs = prevTs;
              lastCtrlSeq = prevSeq;
              lastCtrlOrigin = prevOrigin;
            }
          }
          return;
        }

        const msgTs = msg.ts;
        const msgSeq = parseCtrlSeq(msg.seq);
        if (
          typeof msgTs !== "number" ||
          !Number.isSafeInteger(msgTs) ||
          msgTs <= 0 ||
          msgTs > now + MAX_CTRL_SKEW_MS ||
          msgSeq === null
        ) {
          return;
        }
        if (!isClockNewer(msgTs, msgSeq, origin)) return;
        const validated = validateCtrlEvent(msg, origin, type);
        if (!validated) return;
        // Advance ordering state ONLY after confirming msg.type and full payload schema are valid.
        lastCtrlTs = msgTs;
        lastCtrlSeq = msgSeq;
        lastCtrlOrigin = origin;
        handlers.onEvent(edaObj, validated);
      } catch {
        // Ignore hostile getters or unexpected IPC payloads
      }
    }) as unknown;
    // Cancel previous pre-bus handle only AFTER the replacement subscribe() succeeds.
    if (prevTask?.cancel) {
      try {
        prevTask.cancel();
      } catch {
        // Ignore cancel failures
      }
    }
    ctrlBusTask = task && typeof task === "object" ? (task as { cancel?: () => void }) : undefined;
    ctrlSubscribed = true;
    ctrlSubscribedAfterBus = forceResubscribe || ctrlSubscribedAfterBus;
    const pubFn = edaObj.sys_MessageBus?.publish;
    if (typeof pubFn === "function") {
      try {
        pubFn.call(edaObj.sys_MessageBus, SETTINGS_CTRL_TOPIC, {
          type: "status_query",
          origin: INSTANCE_ID,
          afterTs: lastCtrlTs,
          afterSeq: lastCtrlSeq,
        });
      } catch {
        // Best-effort late-joiner sync query
      }
    }
  } catch {
    // Keep any previous working subscription intact when resubscribe fails.
  }
}

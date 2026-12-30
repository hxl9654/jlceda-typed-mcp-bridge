import type { CapabilityOverrides, PresetName } from "@jlceda-typed-mcp/core/browser";
import {
  canonicalOverridesKey,
  persistConfig,
  readConfig,
  runSerializedConfigWrite,
  sanitizeOverrides,
} from "./config-store.js";
import { clearDenials, getRecentDenials, recordDenial, replaceRecentDenials } from "./denials.js";
import { cancelCtrlBusTask, ensureCtrlSubscribed as subscribeCtrlBus, publishCtrl, type ValidatedCtrlEvent } from "./ctrl-bus.js";
import { InEditorDispatcher, type EdaLike } from "./dispatcher.js";
import {
  EXT_API_NAME,
  EXT_API_NAMESPACE,
  HANDSHAKE_TIMEOUT_MS,
  INSTANCE_WS_ID,
  ONBOARDING_KEY,
  SETTINGS_IFRAME_ID,
  detectEdaEnvironment,
  getGlobalEda,
  isLoopbackWsUrl,
  notify,
  presetLabelZh,
  promptInputDialog,
  sanitizeDisplayToken,
  validateAuthToken,
  type BridgeStoredConfig,
} from "./runtime.js";
import {
  openSettingsPanelWithDeps,
  resetSettingsRpcRegistered,
  type SettingsRpcDeps,
} from "./settings-rpc.js";

export { isLoopbackWsUrl, type BridgeStoredConfig };

let wsDispatcher: InEditorDispatcher | undefined;
let extApiDispatcher: InEditorDispatcher | undefined;
let isConnected = false;
let sessionToken: string | undefined;
let activeBridgeUrl: string | undefined;
let activePreset: PresetName | undefined;
let activeOverridesKey: string | undefined;
let connectionGen = 0;
let handshakeTimer: ReturnType<typeof setTimeout> | undefined;
let autoOpenTimer: ReturnType<typeof setTimeout> | undefined;
let activationGen = 0;
let peerBridgeState:
  | {
      connected: boolean;
      owner: string;
      activeUrl: string;
      activePreset: PresetName;
      activeOverridesKey: string;
    }
  | undefined;

function broadcastOwnerStatus(edaObj: EdaLike, isSnapshot = false): void {
  const denials = getRecentDenials();
  publishCtrl(edaObj, {
    type: "status_sync",
    connected: true,
    activeUrl: activeBridgeUrl,
    activePreset,
    activeOverridesKey,
    ...(denials.length > 0 ? { denials } : {}),
    ...(isSnapshot ? { isSnapshot: true } : {}),
  });
}

function handleCtrlEvent(edaObj: EdaLike, event: ValidatedCtrlEvent): void {
  switch (event.type) {
    case "disconnect":
      peerBridgeState = undefined;
      if (wsDispatcher || isConnected) {
        closeSocketQuietly(edaObj, event.reason);
      }
      resetConnectionState();
      return;
    case "reconfigure_check": {
      const localMismatch = Boolean(
        (activeBridgeUrl && activeBridgeUrl !== event.bridgeUrl) ||
          (activePreset && activePreset !== event.preset) ||
          (activeOverridesKey !== undefined && activeOverridesKey !== event.overridesKey),
      );
      const peerMismatch = Boolean(
        peerBridgeState &&
          (peerBridgeState.activeUrl !== event.bridgeUrl ||
            peerBridgeState.activePreset !== event.preset ||
            peerBridgeState.activeOverridesKey !== event.overridesKey),
      );
      if (peerMismatch) {
        peerBridgeState = undefined;
      }
      if (localMismatch) {
        const wasConnected = isConnected;
        closeSocketQuietly(edaObj, "reconfigured");
        resetConnectionState();
        if (wasConnected) {
          publishCtrl(edaObj, { type: "status_sync", connected: false });
        }
      }
      return;
    }
    case "denials_sync":
      replaceRecentDenials(event.denials);
      return;
    case "clear_denials":
      clearDenials();
      return;
    case "status_sync":
      if (event.connected) {
        // Snapshot replies to status_query reflect an existing owner and must NOT abort an in-flight handshake,
        // while still populating peerBridgeState/denials in case the pending handshake fails.
        const keepPendingHandshake = Boolean(event.isSnapshot && wsDispatcher && !isConnected);
        if (wsDispatcher && !keepPendingHandshake) {
          const pendingMismatch =
            !isConnected &&
            (activeBridgeUrl !== event.activeUrl ||
              activePreset !== event.activePreset ||
              activeOverridesKey !== event.activeOverridesKey);
          closeSocketQuietly(edaObj, "superseded");
          resetConnectionState();
          if (pendingMismatch) {
            notify(edaObj, "当前连接尝试已被其他窗口的新连接取代。");
          }
        }
        peerBridgeState = {
          connected: true,
          owner: event.origin,
          activeUrl: event.activeUrl,
          activePreset: event.activePreset,
          activeOverridesKey: event.activeOverridesKey,
        };
        if (event.denials) {
          replaceRecentDenials(event.denials);
        }
      } else if (!peerBridgeState || peerBridgeState.owner === event.origin) {
        peerBridgeState = undefined;
      }
      return;
  }
}

const ctrlHandlers = {
  onStatusQuery: (edaObj: EdaLike) => {
    if (isConnected) {
      broadcastOwnerStatus(edaObj, true);
    }
  },
  onEvent: handleCtrlEvent,
};

function ensureCtrlSubscribed(edaObj: EdaLike, forceResubscribe = false): void {
  subscribeCtrlBus(edaObj, ctrlHandlers, forceResubscribe);
}

function clearHandshakeTimer(): void {
  if (handshakeTimer) {
    clearTimeout(handshakeTimer);
    handshakeTimer = undefined;
  }
}

function resetConnectionState(): void {
  clearHandshakeTimer();
  connectionGen += 1;
  isConnected = false;
  sessionToken = undefined;
  wsDispatcher = undefined;
  activeBridgeUrl = undefined;
  activePreset = undefined;
  activeOverridesKey = undefined;
}

function closeSocketQuietly(edaObj: EdaLike, reason: string): void {
  try {
    edaObj.sys_WebSocket?.close?.(INSTANCE_WS_ID, 1000, reason);
  } catch {
    // Ignore close failures on stale sockets
  }
}

function safeWsSend(
  edaObj: EdaLike,
  payload: unknown,
  gen: number,
  failToast?: string,
): boolean {
  if (gen !== connectionGen) return false;
  let encoded: string;
  try {
    encoded = JSON.stringify(payload);
  } catch {
    // Serialization error should not drop an otherwise healthy socket.
    if (failToast) notify(edaObj, failToast);
    return false;
  }
  const sendFn = edaObj.sys_WebSocket?.send;
  if (typeof sendFn !== "function") {
    const wasConnected = isConnected;
    closeSocketQuietly(edaObj, "send_unavailable");
    resetConnectionState();
    if (wasConnected) {
      publishCtrl(edaObj, { type: "status_sync", connected: false });
    }
    if (failToast) notify(edaObj, failToast);
    return false;
  }
  try {
    sendFn.call(edaObj.sys_WebSocket, INSTANCE_WS_ID, encoded);
    return true;
  } catch {
    const wasConnected = isConnected;
    closeSocketQuietly(edaObj, "send_failed");
    resetConnectionState();
    if (wasConnected) {
      publishCtrl(edaObj, { type: "status_sync", connected: false });
    }
    if (failToast) notify(edaObj, failToast);
    return false;
  }
}

function applyConfigReconfigure(
  edaObj: EdaLike,
  next: { bridgeUrl: string; preset: PresetName; overridesKey: string },
): void {
  const localMismatch = Boolean(
    (activeBridgeUrl && activeBridgeUrl !== next.bridgeUrl) ||
      (activePreset && activePreset !== next.preset) ||
      (activeOverridesKey !== undefined && activeOverridesKey !== next.overridesKey),
  );
  const peerMismatch = Boolean(
    peerBridgeState &&
      (peerBridgeState.activeUrl !== next.bridgeUrl ||
        peerBridgeState.activePreset !== next.preset ||
        peerBridgeState.activeOverridesKey !== next.overridesKey),
  );
  if (peerMismatch) {
    peerBridgeState = undefined;
  }
  if (localMismatch) {
    const wasConnected = isConnected;
    closeSocketQuietly(edaObj, "reconfigured");
    resetConnectionState();
    if (wasConnected) {
      publishCtrl(edaObj, { type: "status_sync", connected: false });
    }
  } else if (!wsDispatcher) {
    connectionGen += 1;
  }
  publishCtrl(edaObj, {
    type: "reconfigure_check",
    bridgeUrl: next.bridgeUrl,
    preset: next.preset,
    overridesKey: next.overridesKey,
  });
}

function broadcastClearDenials(edaObj: EdaLike): void {
  publishCtrl(edaObj, { type: "clear_denials" });
}

async function connectBridgeInternal(tokenOverride?: string): Promise<{ ok: boolean; error?: string }> {
  const edaObj = getGlobalEda();
  ensureCtrlSubscribed(edaObj);
  let cfg = readConfig(edaObj);

  if (!isLoopbackWsUrl(cfg.bridgeUrl)) {
    const wasConnected = isConnected;
    closeSocketQuietly(edaObj, "non_loopback_refused");
    resetConnectionState();
    if (wasConnected) {
      publishCtrl(edaObj, { type: "status_sync", connected: false });
    }
    const error = "已拒绝非本机或无效的连接地址（仅允许不含凭据、查询参数与片段的回环 ws:// / wss:// 地址）。";
    notify(edaObj, error);
    return { ok: false, error };
  }

  // Validate explicit tokenOverride BEFORE bumping connectionGen so an invalid retry never bricks an active socket.
  const trimmedOverride = typeof tokenOverride === "string" && tokenOverride.trim() ? tokenOverride.trim() : undefined;
  if (trimmedOverride) {
    const tokenErr = validateAuthToken(trimmedOverride);
    if (tokenErr) {
      notify(edaObj, tokenErr);
      return { ok: false, error: tokenErr };
    }
  }

  // Reserve a generation slot before awaiting user dialog so concurrent connect attempts do not race.
  const dialogGen = ++connectionGen;
  let token = trimmedOverride ?? sessionToken;
  if (!token && typeof edaObj.sys_Dialog?.showInputDialog === "function") {
    const entered = await promptInputDialog(
      edaObj,
      "请输入连接口令（至少 16 位；仅临时放在内存中，不会保存到硬盘）：",
      "连接 AI 助手",
      "password",
    );
    if (dialogGen !== connectionGen) {
      return { ok: false, error: "连接操作已被新的操作取消。" };
    }
    if (typeof entered === "string" && entered.trim()) {
      token = entered.trim();
    }
  }
  if (dialogGen !== connectionGen) {
    return { ok: false, error: "连接操作已被新的操作取消。" };
  }
  // Re-read config after awaiting user input so mid-dialog edits cannot connect with stale settings.
  cfg = readConfig(edaObj);
  if (!isLoopbackWsUrl(cfg.bridgeUrl)) {
    const wasConnected = isConnected;
    closeSocketQuietly(edaObj, "non_loopback_refused");
    resetConnectionState();
    if (wasConnected) {
      publishCtrl(edaObj, { type: "status_sync", connected: false });
    }
    const error = "已拒绝非本机或无效的连接地址（仅允许不含凭据、查询参数与片段的回环 ws:// / wss:// 地址）。";
    notify(edaObj, error);
    return { ok: false, error };
  }
  if (!token) {
    const wasConnected = isConnected;
    closeSocketQuietly(edaObj, "token_missing");
    resetConnectionState();
    if (wasConnected) {
      publishCtrl(edaObj, { type: "status_sync", connected: false });
    }
    const error = "已取消连接：必须填写连接口令（至少 16 位）。";
    notify(edaObj, error);
    return { ok: false, error };
  }
  const tokenErr = validateAuthToken(token);
  if (tokenErr) {
    const wasConnected = isConnected;
    closeSocketQuietly(edaObj, "token_invalid");
    resetConnectionState();
    if (wasConnected) {
      publishCtrl(edaObj, { type: "status_sync", connected: false });
    }
    notify(edaObj, tokenErr);
    return { ok: false, error: tokenErr };
  }

  // Always tear down any prior local socket (using per-instance INSTANCE_WS_ID) and clear old fields
  // BEFORE broadcasting connected=false so synchronous bus re-entrancy cannot see stale state or leak sockets.
  // Peer owners are superseded only after auth_ok via broadcastOwnerStatus().
  clearHandshakeTimer();
  const wasConnectedBeforeReconnect = isConnected;
  if (wsDispatcher || isConnected) {
    closeSocketQuietly(edaObj, "reconnecting");
    if (dialogGen !== connectionGen) {
      return { ok: false, error: "连接操作已被新的操作取消。" };
    }
  }
  resetConnectionState();
  const gen = connectionGen;
  if (wasConnectedBeforeReconnect) {
    publishCtrl(edaObj, { type: "status_sync", connected: false });
  }
  if (gen !== connectionGen) {
    return { ok: false, error: "连接操作已被新的操作取消。" };
  }
  sessionToken = token;
  activeBridgeUrl = cfg.bridgeUrl;
  activePreset = cfg.preset;
  activeOverridesKey = canonicalOverridesKey(cfg.overrides);
  const dispatcher = new InEditorDispatcher({
    eda: edaObj,
    preset: cfg.preset,
    ...(cfg.overrides ? { overrides: cfg.overrides } : {}),
  });
  wsDispatcher = dispatcher;

  try {
    const regFn = edaObj.sys_WebSocket?.register;
    if (typeof regFn !== "function") {
      throw new Error("SYS_WEBSOCKET_UNAVAILABLE");
    }
    regFn.call(
      edaObj.sys_WebSocket,
      INSTANCE_WS_ID,
      cfg.bridgeUrl,
      async (event: MessageEvent) => {
        if (gen !== connectionGen || wsDispatcher !== dispatcher) {
          return;
        }
        try {
          let parsed: unknown;
          try {
            parsed = JSON.parse(String(event.data)) as unknown;
          } catch {
            return;
          }
          if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return;
          const msg = parsed as Record<string, unknown>;
          if (msg.type === "auth_ok") {
            clearHandshakeTimer();
            isConnected = true;
            peerBridgeState = undefined;
            broadcastOwnerStatus(edaObj);
            const presetZh = cfg.preset === "standard" ? "常规编辑" : cfg.preset === "strict" ? "全部关闭" : "只读";
            notify(edaObj, `MCP 桥接已连接（${presetZh}模式）。`);
            return;
          }
          if (msg.type === "auth_error" || msg.type === "error") {
            const wasConnected = isConnected;
            closeSocketQuietly(edaObj, "auth_failed");
            resetConnectionState();
            if (wasConnected) {
              publishCtrl(edaObj, { type: "status_sync", connected: false });
            }
            notify(edaObj, "MCP 桥接口令校验失败，请检查口令是否与本地服务一致。");
            return;
          }
          if (!isConnected) {
            return;
          }
          if (msg.type === "invoke" && typeof msg.id === "string" && typeof msg.namespace === "string" && typeof msg.method === "string") {
            const res = await dispatcher.dispatch({
              namespace: msg.namespace,
              method: msg.method,
              args: (msg.args && typeof msg.args === "object" && !Array.isArray(msg.args) ? msg.args : {}) as Record<string, unknown>,
            });
            if (gen !== connectionGen || wsDispatcher !== dispatcher) {
              return;
            }
            if (!res.ok) {
              const recorded = recordDenial(
                edaObj,
                `${msg.namespace}.${msg.method}`,
                res.error.code,
                res.error.capability,
                readConfig(edaObj).notifyOnDeny !== false,
              );
              if (recorded) {
                publishCtrl(edaObj, { type: "denials_sync", denials: getRecentDenials() });
              }
            }
            if (isConnected) {
              safeWsSend(
                edaObj,
                {
                  type: "result",
                  id: msg.id,
                  ...res,
                },
                gen,
              );
            }
          }
        } catch {
          // Never leak unhandled Promise rejections into the editor extension host
        }
      },
      () => {
        if (gen !== connectionGen || wsDispatcher !== dispatcher) {
          return;
        }
        const ok = safeWsSend(
          edaObj,
          {
            type: "auth",
            token,
            environment: dispatcher.detectEnvironment(),
          },
          gen,
          "MCP 桥接发送认证消息失败。",
        );
        if (ok && gen === connectionGen && wsDispatcher === dispatcher && !isConnected) {
          clearHandshakeTimer();
          handshakeTimer = setTimeout(() => {
            if (gen !== connectionGen || wsDispatcher !== dispatcher || isConnected) return;
            closeSocketQuietly(edaObj, "auth_timeout");
            resetConnectionState();
            notify(edaObj, "MCP 桥接认证超时，请检查口令与本机服务状态后重试。");
          }, HANDSHAKE_TIMEOUT_MS);
        }
      },
    );
    if (gen !== connectionGen || wsDispatcher !== dispatcher) {
      return { ok: false, error: "MCP 桥接认证未完成或连接已被中断。" };
    }
    if (!isConnected && !handshakeTimer) {
      // Also guard against servers that are unreachable or reject the HTTP Upgrade before onConnected fires.
      handshakeTimer = setTimeout(() => {
        if (gen !== connectionGen || wsDispatcher !== dispatcher || isConnected) return;
        closeSocketQuietly(edaObj, "auth_timeout");
        resetConnectionState();
        notify(edaObj, "MCP 桥接连接或认证超时，请检查服务地址、口令及「允许外部交互」设置后重试。");
      }, HANDSHAKE_TIMEOUT_MS);
    }
    return { ok: true };
  } catch (err) {
    if (gen !== connectionGen || wsDispatcher !== dispatcher) {
      return { ok: false, error: "MCP 桥接认证未完成或连接已被中断。" };
    }
    closeSocketQuietly(edaObj, "register_failed");
    resetConnectionState();
    const rawMsg = err instanceof Error ? err.message : String(err);
    const error =
      rawMsg === "SYS_WEBSOCKET_UNAVAILABLE"
        ? "当前编辑器不支持 WebSocket 桥接接口。"
        : /外部交互|external\s*interaction|permission|forbidden|not\s*allowed|blocked|无权限|未授权|未启用|禁止/i.test(rawMsg)
          ? "连接初始化失败：请前往「高级 → 扩展管理器 → 已安装」找到本插件，勾选「允许外部交互」后重试。"
          : "连接初始化失败：请确认已开启「允许外部交互」，或检查服务地址是否有效。";
    notify(edaObj, error);
    return { ok: false, error };
  }
}

export async function connectBridge(tokenOverride?: string): Promise<void> {
  await connectBridgeInternal(tokenOverride);
}

export function disconnectBridge(): void {
  const edaObj = getGlobalEda();
  ensureCtrlSubscribed(edaObj);
  peerBridgeState = undefined;
  try {
    if (wsDispatcher || isConnected) {
      closeSocketQuietly(edaObj, "user_disconnect");
    }
  } finally {
    resetConnectionState();
    publishCtrl(edaObj, { type: "disconnect", reason: "user_disconnect" });
  }
  notify(edaObj, "已断开 MCP 桥接并清空内存口令。");
}

export function showBridgeStatus(): void {
  const edaObj = getGlobalEda();
  ensureCtrlSubscribed(edaObj);
  const cfg = readConfig(edaObj);
  const live = settingsRpcDeps.getLiveSnapshot();
  const env = live.environment ?? detectEdaEnvironment(edaObj);
  const overrideSummary = cfg.overrides
    ? Object.entries(cfg.overrides)
        .map(([k, v]) => `${k}=${v}`)
        .join(", ")
    : "（无）";
  const envLabel = env ? `${env.isWeb ? "网页版" : "桌面版"}（${env.hasFileSystem ? "支持本地文件" : "仅网页内存模式"}）` : "未知（未连接）";
  const summary =
    `连接状态：${live.isConnected ? "已连接" : "未连接"}\n` +
    `配置地址：${sanitizeDisplayToken(cfg.bridgeUrl, 256)}\n` +
    `配置模式：${presetLabelZh(cfg.preset)}（扩展插件模式，仅桌面命令行功能自动停用）\n` +
    (live.isConnected ? `当前地址：${sanitizeDisplayToken(live.activeBridgeUrl ?? "（无）", 256)}\n当前模式：${presetLabelZh(live.activePreset)}\n` : "") +
    `单项覆盖：${overrideSummary}\n` +
    `运行环境：${envLabel}`;
  edaObj.sys_MessageBox?.showInformationMessage?.(summary, "MCP 桥接状态");
}

export async function configureBridge(): Promise<void> {
  const edaObj = getGlobalEda();
  ensureCtrlSubscribed(edaObj);
  const current = readConfig(edaObj);
  const nextUrl = await promptInputDialog(
    edaObj,
    "请输入本机配套服务地址（默认 ws://127.0.0.1:8765/bridge/ws，不可包含账号密码或查询参数）：",
    "配置本机服务地址",
    "text",
    current.bridgeUrl,
  );
  if (typeof nextUrl !== "string" || !nextUrl.trim()) return;
  const trimmedUrl = nextUrl.trim();
  if (!isLoopbackWsUrl(trimmedUrl)) {
    notify(edaObj, "仅允许不含凭据、查询参数与片段的本机地址（127.0.0.1 / ::1 / localhost）。");
    return;
  }
  const nextPresetRaw = await promptInputDialog(
    edaObj,
    "请输入权限预设：review（只读默认）| standard（常规编辑）| strict（全部关闭）：",
    "配置权限预设",
    "text",
    current.preset,
  );
  if (typeof nextPresetRaw !== "string" || !nextPresetRaw.trim()) {
    notify(edaObj, "已取消修改模式，原有配置未变动。");
    return;
  }
  const trimmedPreset = nextPresetRaw.trim();
  if (trimmedPreset !== "review" && trimmedPreset !== "standard" && trimmedPreset !== "strict") {
    notify(edaObj, `不支持的模式“${sanitizeDisplayToken(trimmedPreset, 32)}”，仅允许 review、standard 或 strict，配置未变动。`);
    return;
  }
  const preset: PresetName = trimmedPreset;
  const saved = await runSerializedConfigWrite(async () => {
    const latest = readConfig(edaObj);
    const ok = await persistConfig(edaObj, {
      bridgeUrl: trimmedUrl,
      preset,
      notifyOnDeny: latest.notifyOnDeny !== false,
      ...(latest.overrides ? { overrides: latest.overrides } : {}),
    });
    if (!ok) return false;
    const latestOverridesKey = canonicalOverridesKey(latest.overrides);
    applyConfigReconfigure(edaObj, {
      bridgeUrl: trimmedUrl,
      preset,
      overridesKey: latestOverridesKey,
    });
    return true;
  });
  if (!saved) {
    notify(edaObj, "保存 MCP 桥接配置失败，请检查编辑器存储权限。");
    return;
  }
  notify(edaObj, `已保存 MCP 桥接配置：${trimmedUrl}（${presetLabelZh(preset)}）。`);
}

/**
 * Optional registration for in-editor `sys_ExternalApi` callers.
 * WARNING: JLCEDA Pro does not authenticate callers of `sys_ExternalApi`; any installed
 * extension can invoke registered handlers. Keep isolated from WS bridge state.
 */
export function registerExternalApi(preset: PresetName = "review", overrides: CapabilityOverrides = {}): void {
  const edaObj = getGlobalEda();
  const cleanOverrides = sanitizeOverrides(overrides) ?? {};
  const dispatcher = new InEditorDispatcher({ eda: edaObj, preset, overrides: cleanOverrides });
  extApiDispatcher = dispatcher;
  edaObj.sys_ExternalApi?.register?.(
    EXT_API_NAMESPACE,
    EXT_API_NAME,
    async (namespace: string, method: string, args: Record<string, unknown> = {}) =>
      dispatcher.dispatch({ namespace, method, args }),
    {
      description: "Capability-gated typed dispatcher (ext mode; zero arbitrary JS execution; no caller auth).",
    },
  );
}

const settingsRpcDeps: SettingsRpcDeps = {
  ensureCtrlSubscribed,
  getLiveSnapshot: () => {
    const env = (wsDispatcher ?? extApiDispatcher)?.detectEnvironment();
    if (isConnected) {
      return {
        isConnected: true,
        activeBridgeUrl,
        activePreset,
        activeOverridesKey,
        environment: env,
      };
    }
    if (peerBridgeState?.connected) {
      return {
        isConnected: true,
        activeBridgeUrl: peerBridgeState.activeUrl,
        activePreset: peerBridgeState.activePreset,
        activeOverridesKey: peerBridgeState.activeOverridesKey,
        environment: env,
      };
    }
    return {
      isConnected: false,
      activeBridgeUrl,
      activePreset,
      activeOverridesKey,
      environment: env,
    };
  },
  applyConfigReconfigure,
  broadcastClearDenials,
  connectBridgeInternal,
  disconnectBridge,
  configureBridge,
};

export async function openSettingsPanel(options?: { silent?: boolean }): Promise<boolean> {
  return openSettingsPanelWithDeps(settingsRpcDeps, options);
}

export function activate(): void {
  const myActivationGen = ++activationGen;
  // Intentionally does NOT auto-connect without explicit user action and token.
  // Auto-open the setup panel silently only once on first install.
  try {
    const edaObj = getGlobalEda();
    ensureCtrlSubscribed(edaObj);
    const seen = Boolean(edaObj.sys_Storage?.getExtensionUserConfig?.(ONBOARDING_KEY));
    if (!seen) {
      if (autoOpenTimer) clearTimeout(autoOpenTimer);
      autoOpenTimer = setTimeout(() => {
        autoOpenTimer = undefined;
        if (myActivationGen !== activationGen) return;
        void openSettingsPanel({ silent: true })
          .then((ok) => {
            if (myActivationGen !== activationGen) {
              if (ok) {
                try {
                  const p = edaObj.sys_IFrame?.closeIFrame?.(SETTINGS_IFRAME_ID);
                  if (p && typeof (p as PromiseLike<unknown>).then === "function") {
                    void Promise.resolve(p).catch(() => {});
                  }
                } catch {
                  // Ignore late iframe cleanup error
                }
              }
              return;
            }
            if (ok) {
              try {
                const saved = edaObj.sys_Storage?.setExtensionUserConfig?.(ONBOARDING_KEY, true) as unknown;
                if (saved && typeof (saved as PromiseLike<unknown>).then === "function") {
                  void Promise.resolve(saved).catch(() => {});
                }
              } catch {
                // Ignore storage errors
              }
            }
          })
          .catch(() => {});
      }, 800);
    }
  } catch {
    // Ignore if eda global is unavailable during standalone module import
  }
}

export function deactivate(): void {
  activationGen += 1;
  if (autoOpenTimer) {
    clearTimeout(autoOpenTimer);
    autoOpenTimer = undefined;
  }
  clearHandshakeTimer();
  try {
    const edaObj = getGlobalEda();
    if (isConnected) {
      publishCtrl(edaObj, { type: "status_sync", connected: false });
    }
    cancelCtrlBusTask();
    if (wsDispatcher || isConnected) {
      closeSocketQuietly(edaObj, "deactivate");
    }
    try {
      const p = edaObj.sys_IFrame?.closeIFrame?.(SETTINGS_IFRAME_ID);
      if (p && typeof (p as PromiseLike<unknown>).then === "function") {
        void Promise.resolve(p).catch(() => {});
      }
    } catch {
      // Ignore iframe teardown errors
    }
    // Intentionally do NOT call removePrivateMessageBus() because multiple contexts of this
    // extension share the private message bus on JLCEDA Pro desktop.
    try {
      edaObj.sys_ExternalApi?.unregister?.(EXT_API_NAMESPACE, EXT_API_NAME);
    } catch {
      // Ignore teardown errors
    }
  } catch {
    // Ignore if eda global is already torn down
  } finally {
    cancelCtrlBusTask();
    peerBridgeState = undefined;
    resetSettingsRpcRegistered();
    extApiDispatcher = undefined;
    clearDenials();
    resetConnectionState();
  }
}

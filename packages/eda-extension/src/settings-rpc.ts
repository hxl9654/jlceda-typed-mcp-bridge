import { CAPABILITY_IDS, CAPABILITY_REGISTRY, type PresetName } from "@jlceda-typed-mcp/core/browser";
import {
  buildConfigPreservingFlags,
  canonicalOverridesKey,
  clearSavedToken,
  hasSavedToken,
  persistConfig,
  persistSavedToken,
  readConfig,
  runSerializedConfigWrite,
  validateOverridesInput,
} from "./config-store.js";
import { clearDenials, getRecentDenials } from "./denials.js";
import type { EdaLike } from "./dispatcher.js";
import {
  EXT_VERSION,
  INSTANCE_ID,
  IS_MANUAL_BUILD,
  IS_SMOKE_BUILD,
  SERVER_BUNDLE_ASSET_PATH,
  SETTINGS_HTML_PATH,
  SETTINGS_IFRAME_ID,
  SETTINGS_RPC_TOPIC,
  detectEdaEnvironment,
  getGlobalEda,
  isLoopbackWsUrl,
  isValidPreset,
  notify,
  probeExternalInteraction,
  sanitizeDisplayToken,
  validateAuthToken,
} from "./runtime.js";

export interface SettingsLiveSnapshot {
  isConnected: boolean;
  activeBridgeUrl: string | undefined;
  activePreset: PresetName | undefined;
  activeOverridesKey: string | undefined;
  environment: { isWeb: boolean; hasFileSystem: boolean; editorVersion?: string } | undefined;
  lastConnectError: string | undefined;
}

export interface SettingsRpcDeps {
  ensureCtrlSubscribed: (edaObj: EdaLike, forceResubscribe?: boolean) => void;
  getLiveSnapshot: () => SettingsLiveSnapshot;
  getHasMemoryToken: () => boolean;
  getSessionTokenForPersistence: () => string | undefined;
  clearMemoryTokenIfIdle: () => void;
  applyConfigReconfigure: (edaObj: EdaLike, next: { bridgeUrl: string; preset: PresetName; overridesKey: string }) => void;
  broadcastClearDenials: (edaObj: EdaLike) => void;
  connectBridgeInternal: (
    tokenOverride?: string,
    options?: { silent?: boolean },
  ) => Promise<{ ok: boolean; error?: string }>;
  disconnectBridge: () => void;
  configureBridge: () => Promise<void>;
}

let settingsRpcRegistered = false;

export function isSettingsRpcRegistered(): boolean {
  return settingsRpcRegistered;
}

export function resetSettingsRpcRegistered(): void {
  settingsRpcRegistered = false;
}

function buildSettingsState(edaObj: EdaLike, deps: SettingsRpcDeps): Record<string, unknown> {
  const cfg = readConfig(edaObj);
  const live = deps.getLiveSnapshot();
  const env = live.environment ?? detectEdaEnvironment(edaObj);
  return {
    version: EXT_VERSION,
    instanceId: INSTANCE_ID.slice(0, 6),
    connected: live.isConnected,
    externalInteraction: probeExternalInteraction(edaObj),
    configuredUrl: cfg.bridgeUrl,
    configuredPreset: cfg.preset,
    activeUrl: live.isConnected ? (live.activeBridgeUrl ?? null) : null,
    activePreset: live.isConnected ? (live.activePreset ?? null) : null,
    overrides: cfg.overrides ?? {},
    notifyOnDeny: cfg.notifyOnDeny !== false,
    allowPreview: cfg.allowPreview === true,
    rememberToken: cfg.rememberToken === true,
    autoConnect: cfg.rememberToken === true && cfg.autoConnect === true,
    hasSavedToken: hasSavedToken(edaObj),
    hasMemoryToken: deps.getHasMemoryToken(),
    lastConnectError: live.lastConnectError ?? null,
    recentDenials: getRecentDenials(),
    environment: env ?? null,
    capabilities: CAPABILITY_IDS.map((id) => {
      const def = CAPABILITY_REGISTRY[id];
      return {
        id: def.id,
        domain: def.domain,
        defaultEnabled: def.defaultEnabled,
        cliScope: def.cliScope,
        riskLevel: def.riskLevel,
        description: def.description,
      };
    }),
  };
}

function ensureSettingsRpcRegistered(edaObj: EdaLike, deps: SettingsRpcDeps): void {
  if (settingsRpcRegistered) return;
  const bus = edaObj.sys_MessageBus;
  if (!bus || typeof bus.rpcService !== "function") return;
  let privateBusCreated = false;
  try {
    if (typeof bus.createPrivateMessageBus === "function") {
      bus.createPrivateMessageBus();
      privateBusCreated = true;
    }
    deps.ensureCtrlSubscribed(edaObj, privateBusCreated);
    bus.rpcService(SETTINGS_RPC_TOPIC, async (raw: unknown) => {
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
        return { ok: false, error: "Invalid settings RPC payload." };
      }
      const req = raw as Record<string, unknown>;
      const action = typeof req.action === "string" ? req.action : "";
      switch (action) {
        case "get_state":
          return { ok: true, state: buildSettingsState(edaObj, deps) };
        case "save_url":
          return runSerializedConfigWrite(async () => {
            const bridgeUrl = typeof req.bridgeUrl === "string" ? req.bridgeUrl.trim() : "";
            if (!isLoopbackWsUrl(bridgeUrl)) {
              return {
                ok: false,
                error: "仅允许不含凭据、查询参数与片段的本机回环 ws:// / wss:// 地址。",
              };
            }
            const current = readConfig(edaObj);
            if (!(await persistConfig(edaObj, buildConfigPreservingFlags(current, { bridgeUrl })))) {
              return { ok: false, error: "保存地址失败，请检查编辑器存储权限。" };
            }
            const currentOverridesKey = canonicalOverridesKey(current.overrides, current.allowPreview === true);
            deps.applyConfigReconfigure(edaObj, {
              bridgeUrl,
              preset: current.preset,
              overridesKey: currentOverridesKey,
            });
            return { ok: true, state: buildSettingsState(edaObj, deps) };
          });
        case "save_permissions":
          return runSerializedConfigWrite(async () => {
            if (!isValidPreset(req.preset)) {
              return { ok: false, error: "权限预设仅允许 review、standard 或 strict。" };
            }
            const current = readConfig(edaObj);
            const validated = validateOverridesInput(req.overrides, current.overrides);
            if (!validated.ok) return validated;
            const cleanOverrides = validated.value;
            const nextKey = canonicalOverridesKey(cleanOverrides, current.allowPreview === true);
            if (!(await persistConfig(edaObj, buildConfigPreservingFlags(current, { preset: req.preset, overrides: cleanOverrides })))) {
              return { ok: false, error: "保存权限设置失败，请检查编辑器存储权限。" };
            }
            deps.applyConfigReconfigure(edaObj, {
              bridgeUrl: current.bridgeUrl,
              preset: req.preset,
              overridesKey: nextKey,
            });
            return { ok: true, state: buildSettingsState(edaObj, deps) };
          });
        case "save_config":
          return runSerializedConfigWrite(async () => {
            const bridgeUrl = typeof req.bridgeUrl === "string" ? req.bridgeUrl.trim() : "";
            if (!isLoopbackWsUrl(bridgeUrl)) {
              return {
                ok: false,
                error: "仅允许不含凭据、查询参数与片段的本机回环 ws:// / wss:// 地址。",
              };
            }
            if (!isValidPreset(req.preset)) {
              return { ok: false, error: "权限预设仅允许 review、standard 或 strict。" };
            }
            const current = readConfig(edaObj);
            const validated = validateOverridesInput(req.overrides, current.overrides);
            if (!validated.ok) return validated;
            const cleanOverrides = validated.value;
            const notifyOnDeny =
              typeof req.notifyOnDeny === "boolean" ? req.notifyOnDeny : (current.notifyOnDeny !== false);
            const nextKey = canonicalOverridesKey(cleanOverrides, current.allowPreview === true);
            if (!(await persistConfig(
              edaObj,
              buildConfigPreservingFlags(current, { bridgeUrl, preset: req.preset, notifyOnDeny, overrides: cleanOverrides }),
            ))) {
              return { ok: false, error: "保存配置失败，请检查编辑器存储权限。" };
            }
            deps.applyConfigReconfigure(edaObj, {
              bridgeUrl,
              preset: req.preset,
              overridesKey: nextKey,
            });
            return { ok: true, state: buildSettingsState(edaObj, deps) };
          });
        case "set_notify_on_deny":
          return runSerializedConfigWrite(async () => {
            if (typeof req.notifyOnDeny !== "boolean") {
              return { ok: false, error: "notifyOnDeny 必须为布尔值。" };
            }
            const current = readConfig(edaObj);
            if (!(await persistConfig(edaObj, buildConfigPreservingFlags(current, { notifyOnDeny: req.notifyOnDeny })))) {
              return { ok: false, error: "保存提示开关失败，请检查编辑器存储权限。" };
            }
            return { ok: true, state: buildSettingsState(edaObj, deps) };
          });
        case "set_preview":
          return runSerializedConfigWrite(async () => {
            if (typeof req.allowPreview !== "boolean") {
              return { ok: false, error: "allowPreview 必须为布尔值。" };
            }
            const current = readConfig(edaObj);
            if (!(await persistConfig(edaObj, buildConfigPreservingFlags(current, { allowPreview: req.allowPreview })))) {
              return { ok: false, error: "保存预览接口开关失败，请检查编辑器存储权限。" };
            }
            deps.applyConfigReconfigure(edaObj, {
              bridgeUrl: current.bridgeUrl,
              preset: current.preset,
              overridesKey: canonicalOverridesKey(current.overrides, req.allowPreview),
            });
            return { ok: true, state: buildSettingsState(edaObj, deps) };
          });
        case "set_token_options":
          return runSerializedConfigWrite(async () => {
            if (typeof req.rememberToken !== "boolean") {
              return { ok: false, error: "rememberToken 必须为布尔值。" };
            }
            if (req.autoConnect !== undefined && typeof req.autoConnect !== "boolean") {
              return { ok: false, error: "autoConnect 必须为布尔值。" };
            }
            const current = readConfig(edaObj);
            if (req.rememberToken && current.rememberToken !== true && req.confirmRisk !== true) {
              return { ok: false, error: "开启「记住口令」必须先确认风险提示。" };
            }
            if (!req.rememberToken) {
              const cleared = await clearSavedToken(edaObj);
              if (cleared) deps.clearMemoryTokenIfIdle();
              const saved = await persistConfig(
                edaObj,
                buildConfigPreservingFlags(current, { rememberToken: false, autoConnect: false }),
              );
              if (!cleared || !saved) {
                return { ok: false, error: "关闭记住口令失败，请检查编辑器存储权限。", state: buildSettingsState(edaObj, deps) };
              }
              return { ok: true, tokenSavedNow: false, state: buildSettingsState(edaObj, deps) };
            }
            const nextAutoConnect = req.autoConnect !== undefined ? req.autoConnect : current.autoConnect === true;
            const saved = await persistConfig(
              edaObj,
              buildConfigPreservingFlags(current, { rememberToken: true, autoConnect: nextAutoConnect }),
            );
            if (!saved) {
              return { ok: false, error: "保存口令选项失败，请检查编辑器存储权限。", state: buildSettingsState(edaObj, deps) };
            }
            let tokenSavedNow = false;
            // Only persist an already-verified active session token; unverified tokens wait for auth_ok.
            const candidate = deps.getSessionTokenForPersistence();
            if (candidate && validateAuthToken(candidate) === null) {
              tokenSavedNow = await persistSavedToken(edaObj, candidate);
              if (!tokenSavedNow) {
                const rolledBack = await persistConfig(edaObj, current);
                return {
                  ok: false,
                  error: rolledBack
                    ? "口令写入编辑器存储失败，请检查存储权限。"
                    : "口令写入失败且配置回滚失败，请重新检查「记住口令」状态。",
                  state: buildSettingsState(edaObj, deps),
                };
              }
            }
            return { ok: true, tokenSavedNow, state: buildSettingsState(edaObj, deps) };
          });
        case "clear_saved_token":
          return runSerializedConfigWrite(async () => {
            const current = readConfig(edaObj);
            const cleared = await clearSavedToken(edaObj);
            if (cleared) deps.clearMemoryTokenIfIdle();
            const saved = await persistConfig(
              edaObj,
              buildConfigPreservingFlags(current, { rememberToken: false, autoConnect: false }),
            );
            if (!cleared || !saved) {
              return { ok: false, error: "清除已保存口令失败，请检查编辑器存储权限。", state: buildSettingsState(edaObj, deps) };
            }
            const keptActiveConnection = deps.getLiveSnapshot().isConnected;
            return { ok: true, keptActiveConnection, state: buildSettingsState(edaObj, deps) };
          });
        case "clear_denials":
          clearDenials();
          deps.broadcastClearDenials(edaObj);
          return { ok: true, state: buildSettingsState(edaObj, deps) };
        case "reset_overrides":
          return runSerializedConfigWrite(async () => {
            const current = readConfig(edaObj);
            if (!(await persistConfig(edaObj, buildConfigPreservingFlags(current, { overrides: undefined })))) {
              return { ok: false, error: "重置默认开关失败，请检查编辑器存储权限。" };
            }
            deps.applyConfigReconfigure(edaObj, {
              bridgeUrl: current.bridgeUrl,
              preset: current.preset,
              overridesKey: canonicalOverridesKey(undefined, current.allowPreview === true),
            });
            return { ok: true, state: buildSettingsState(edaObj, deps) };
          });
        case "connect": {
          const token = typeof req.token === "string" && req.token.trim() ? req.token.trim() : undefined;
          const result = await deps.connectBridgeInternal(token);
          if (!result.ok) {
            return { ok: false, error: result.error, state: buildSettingsState(edaObj, deps) };
          }
          return { ok: true, state: buildSettingsState(edaObj, deps) };
        }
        case "disconnect":
          deps.disconnectBridge();
          return { ok: true, state: buildSettingsState(edaObj, deps) };
        case "export_server_bundle": {
          const fsApi = edaObj.sys_FileSystem;
          if (!fsApi || typeof fsApi.getExtensionFile !== "function" || typeof fsApi.saveFile !== "function") {
            return {
              ok: false,
              error: "当前编辑器不支持导出内置转接程序，请前往 GitHub Releases 手动下载。",
            };
          }
          try {
            const file = await fsApi.getExtensionFile(SERVER_BUNDLE_ASSET_PATH);
            if (!file) {
              return {
                ok: false,
                error: "当前安装包未内置电脑端转接程序，请前往 GitHub Releases 下载 jlceda-typed-mcp-server。",
              };
            }
            const fileName = `jlceda-typed-mcp-server_v${EXT_VERSION}.zip`;
            const saved = (await fsApi.saveFile(file, fileName)) as unknown;
            if (saved === false) {
              return {
                ok: false,
                error: "导出未完成（已取消或被编辑器拒绝），可重试或改从 GitHub Releases 下载。",
              };
            }
            return { ok: true, fileName, size: typeof file.size === "number" ? file.size : undefined };
          } catch {
            return {
              ok: false,
              error: "导出失败，请确认已开启“允许外部交互”权限，或改从 GitHub Releases 下载。",
            };
          }
        }
        case "close":
          try {
            await edaObj.sys_IFrame?.closeIFrame?.(SETTINGS_IFRAME_ID);
          } catch {
            // Ignore close errors
          }
          return { ok: true };
        default:
          return { ok: false, error: `Unknown settings action: ${sanitizeDisplayToken(action, 48)}` };
      }
    });
    settingsRpcRegistered = true;
  } catch {
    // Do NOT call removePrivateMessageBus() here because surviving peer contexts share it.
    void privateBusCreated;
    // Private message bus unavailable in legacy runtimes; fall back to input dialogs
  }
}

export async function openSettingsPanelWithDeps(
  deps: SettingsRpcDeps,
  options?: { silent?: boolean },
): Promise<boolean> {
  const silent = Boolean(options?.silent);
  const edaObj = getGlobalEda();
  const iframeApi = edaObj.sys_IFrame;
  if (!iframeApi || typeof iframeApi.openIFrame !== "function") {
    if (!silent) {
      notify(edaObj, "当前编辑器不支持内嵌设置面板，已自动切换为弹窗配置。");
      await deps.configureBridge();
    }
    return false;
  }
  ensureSettingsRpcRegistered(edaObj, deps);
  if (!settingsRpcRegistered) {
    if (!silent) {
      notify(edaObj, "当前编辑器不支持内嵌设置面板通信，已自动切换为弹窗配置。");
      await deps.configureBridge();
    }
    return false;
  }
  try {
    const title = IS_SMOKE_BUILD
      ? "AI 助手桥接设置（测试版）"
      : IS_MANUAL_BUILD
        ? "AI 助手桥接设置（人工测试版）"
        : "AI 助手桥接设置";
    // On JLCEDA Pro 4.1.148 `isIFrameAlreadyExist` can return false even for an open dialog,
    // while `openIFrame` returns false if the ID already exists — try open first, then reveal.
    const opened = await iframeApi.openIFrame(SETTINGS_HTML_PATH, 1160, 740, SETTINGS_IFRAME_ID, {
      title,
      minimizeButton: true,
      maximizeButton: true,
      grayscaleMask: false,
    });
    if (!opened) {
      if (typeof iframeApi.showIFrame === "function") {
        const shown = await iframeApi.showIFrame(SETTINGS_IFRAME_ID);
        if (shown !== false) return true;
      }
      if (!silent) {
        notify(edaObj, "无法打开设置面板，已自动切换为弹窗配置。");
        await deps.configureBridge();
      }
      return false;
    }
    return true;
  } catch {
    if (!silent) {
      notify(edaObj, "打开设置面板失败，已自动切换为弹窗配置。");
      await deps.configureBridge();
    }
    return false;
  }
}

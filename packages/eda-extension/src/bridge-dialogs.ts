import type { PresetName } from "@jlceda-typed-mcp/core/browser";
import {
  buildConfigPreservingFlags,
  canonicalOverridesKey,
  hasSavedToken,
  persistConfig,
  readConfig,
  runSerializedConfigWrite,
} from "./config-store.js";
import type { EdaLike } from "./dispatcher.js";
import {
  detectEdaEnvironment,
  getGlobalEda,
  isLoopbackWsUrl,
  notify,
  presetLabelZh,
  promptInputDialog,
  sanitizeDisplayToken,
} from "./runtime.js";
import type { SettingsLiveSnapshot } from "./settings-rpc.js";

export interface BridgeDialogDeps {
  ensureCtrlSubscribed: (edaObj: EdaLike) => void;
  getLiveSnapshot: () => SettingsLiveSnapshot;
  applyConfigReconfigure: (edaObj: EdaLike, next: { bridgeUrl: string; preset: PresetName; overridesKey: string }) => void;
}

export function showBridgeStatusWithDeps(deps: BridgeDialogDeps): void {
  const edaObj = getGlobalEda();
  deps.ensureCtrlSubscribed(edaObj);
  const cfg = readConfig(edaObj);
  const live = deps.getLiveSnapshot();
  const env = live.environment ?? detectEdaEnvironment(edaObj);
  const overrideSummary = cfg.overrides
    ? Object.entries(cfg.overrides)
        .map(([k, v]) => `${k}=${v}`)
        .join(", ")
    : "（无）";
  const envLabel = env ? `${env.isWeb ? "网页版" : "桌面版"}（${env.hasFileSystem ? "支持本地文件" : "仅网页内存模式"}）` : "未知（未连接）";
  const tokLabel = cfg.rememberToken
    ? hasSavedToken(edaObj)
      ? "已开启（已保存）"
      : "已开启（待连接后保存）"
    : hasSavedToken(edaObj)
      ? "未开启（检测到残留已保存口令，请在设置面板清除）"
      : "未开启";
  const summary =
    `连接状态：${live.isConnected ? "已连接" : "未连接"}\n` +
    `配置地址：${sanitizeDisplayToken(cfg.bridgeUrl, 256)}\n` +
    `配置模式：${presetLabelZh(cfg.preset)}（扩展插件模式，仅桌面命令行功能自动停用）\n` +
    (live.isConnected ? `当前地址：${sanitizeDisplayToken(live.activeBridgeUrl ?? "（无）", 256)}\n当前模式：${presetLabelZh(live.activePreset)}\n` : "") +
    `记住口令：${tokLabel}｜启动自动连接：${cfg.rememberToken && cfg.autoConnect ? "已开启" : "未开启"}\n` +
    `单项覆盖：${overrideSummary}\n` +
    `运行环境：${envLabel}`;
  edaObj.sys_MessageBox?.showInformationMessage?.(summary, "MCP 桥接状态");
}

export async function configureBridgeWithDeps(deps: BridgeDialogDeps): Promise<void> {
  const edaObj = getGlobalEda();
  deps.ensureCtrlSubscribed(edaObj);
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
    const ok = await persistConfig(edaObj, buildConfigPreservingFlags(latest, { bridgeUrl: trimmedUrl, preset }));
    if (!ok) return false;
    const latestOverridesKey = canonicalOverridesKey(latest.overrides, latest.allowPreview === true);
    deps.applyConfigReconfigure(edaObj, {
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

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { Linter } from "eslint";
import { describe, expect, it } from "vitest";
import {
  assembleSettingsHtml,
  buildEffectiveManifest,
  transformSettingsHtml,
  validateStagedPackage,
  type ExtensionManifest,
} from "../scripts/package-eext.js";

function writeFixtureDir(overrides: Record<string, string | null>): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "jlceda-iframe-src-"));
  const defaults: Record<string, string> = {
    "settings.template.html":
      '<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'unsafe-inline\';" /></head>' +
      "<body><style>\n/*__JLCEDA_SETTINGS_CSS__*/\n</style><script>\n/*__JLCEDA_SETTINGS_JS__*/\n</script></body></html>\n",
    "settings.css": "body { color: #fff; }",
    "settings-copy.js": 'const TOPIC = "__JLCEDA_SETTINGS_TOPIC__";',
    "settings-url-preview.js": "const preview = () => TOPIC;",
    "settings-caps-modal.js": "const cap = () => preview();",
    "settings-app.js": "cap();",
  };
  for (const [name, content] of Object.entries(defaults)) {
    const next = Object.prototype.hasOwnProperty.call(overrides, name) ? overrides[name] : content;
    if (next === null) continue;
    fs.writeFileSync(path.join(dir, name), next, "utf8");
  }
  return dir;
}

describe("eda-extension settings HTML packaging", () => {
  it("normalizes CRLF to LF and guards CSP/script tags in transformSettingsHtml", () => {
    const fixture =
      "<!doctype html>\r\n<html><head>\r\n" +
      '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'unsafe-inline\';" />\r\n' +
      '</head><body><script>\r\nconst TOPIC = "__JLCEDA_SETTINGS_TOPIC__";\r\nconsole.log(TOPIC);\r\n</script></body></html>\r\n';
    const { html, scriptHash } = transformSettingsHtml(fixture, "jlceda-typed-mcp.settings");
    expect(html).not.toContain("\r");
    expect(html).not.toContain("__JLCEDA_SETTINGS_TOPIC__");
    expect(html).not.toContain("script-src 'unsafe-inline'");
    expect(html).toContain(`script-src 'sha256-${scriptHash}'`);
    const scriptBody = /<script>([\s\S]*?)<\/script>/.exec(html)![1]!;
    expect(scriptHash).toBe(crypto.createHash("sha256").update(scriptBody, "utf8").digest("base64"));

    // Preserve '$' replacement sequences verbatim in settingsTopic
    const dollarTopic = transformSettingsHtml(fixture, "a$&$$$1b");
    expect(dollarTopic.html).toContain('const TOPIC = "a$&$$$1b";');

    // Negative cases
    expect(() => transformSettingsHtml("<html></html>", "t")).toThrow();
    expect(() =>
      transformSettingsHtml(
        '<meta http-equiv="Content-Security-Policy" content="script-src \'unsafe-inline\';"><script>__JLCEDA_SETTINGS_TOPIC__</script><script>x</script>',
        "t",
      ),
    ).toThrow();
    expect(() =>
      transformSettingsHtml(
        '<meta http-equiv="Content-Security-Policy" content="script-src \'unsafe-inline\';"><script>const t="__JLCEDA_SETTINGS_TOPIC__"; const s="</script >";</script>',
        "t",
      ),
    ).toThrow();
    expect(() =>
      transformSettingsHtml(
        '<meta http-equiv="Content-Security-Policy" content="script-src \'unsafe-inline\';"><script type="module">__JLCEDA_SETTINGS_TOPIC__</script>',
        "t",
      ),
    ).toThrow();
    expect(() =>
      transformSettingsHtml("<script>__JLCEDA_SETTINGS_TOPIC__</script>", "t"),
    ).toThrow(/exactly 1 Content-Security-Policy/);
    expect(() =>
      transformSettingsHtml(
        '<meta http-equiv="Content-Security-Policy" content="script-src \'unsafe-inline\';">' +
          '<meta http-equiv="Content-Security-Policy" content="script-src \'unsafe-inline\';">' +
          "<script>__JLCEDA_SETTINGS_TOPIC__</script>",
        "t",
      ),
    ).toThrow(/exactly 1 Content-Security-Policy/);
    expect(() =>
      transformSettingsHtml(
        '<meta http-equiv="Content-Security-Policy" content="default-src \'none\';"><script>__JLCEDA_SETTINGS_TOPIC__</script>',
        "t",
      ),
    ).toThrow(/unsafe-inline/);
    expect(() =>
      transformSettingsHtml(
        '<meta http-equiv="Content-Security-Policy" content="script-src \'unsafe-inline\'; script-src \'unsafe-inline\';"><script>__JLCEDA_SETTINGS_TOPIC__</script>',
        "t",
      ),
    ).toThrow(/replace all/);
  });

  it("assembles iframe/src modules into a single LF-only CSP-locked settings.html with zero undef/unused vars", () => {
    const assembled = assembleSettingsHtml();
    expect(assembled).not.toContain("\r");
    expect(assembled).not.toContain("/*__JLCEDA_SETTINGS_CSS__*/");
    expect(assembled).not.toContain("/*__JLCEDA_SETTINGS_JS__*/");
    expect(assembled.match(/<style\b/gi)).toHaveLength(1);
    expect(assembled.match(/<\/style>/gi)).toHaveLength(1);
    expect(assembled.match(/<script\b/gi)).toHaveLength(1);
    expect(assembled.match(/<\/script>/gi)).toHaveLength(1);

    const realOut = transformSettingsHtml(assembled, "jlceda-typed-mcp.settings");
    expect(realOut.html).not.toContain("\r");
    expect(realOut.html).not.toContain("__JLCEDA_SETTINGS_TOPIC__");
    expect(realOut.html).not.toMatch(/script-src[^;]*unsafe-inline/i);
    expect(realOut.html).toContain(`script-src 'sha256-${realOut.scriptHash}'`);
    const realScriptBody = /<script>([\s\S]*?)<\/script>/.exec(realOut.html)![1]!;
    expect(realOut.scriptHash).toBe(crypto.createHash("sha256").update(realScriptBody, "utf8").digest("base64"));
    expect(() => new vm.Script(realScriptBody, { filename: "settings.html" })).not.toThrow();

    // Lint the concatenated IIFE directly so cross-file bindings resolve while catching real undef/unused locals.
    const linter = new Linter({ configType: "flat" });
    const messages = linter.verify(realScriptBody, [
      {
        languageOptions: {
          ecmaVersion: 2022,
          sourceType: "script",
          globals: {
            clearInterval: "readonly",
            clearTimeout: "readonly",
            document: "readonly",
            eda: "readonly",
            globalThis: "readonly",
            navigator: "readonly",
            setInterval: "readonly",
            setTimeout: "readonly",
            window: "readonly",
          },
        },
        rules: {
          "no-undef": "error",
          "no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrorsIgnorePattern: "^_" }],
        },
      },
    ]);
    expect(messages).toEqual([]);
  });

  it("handles CRLF, '$' literals, breakout tags, missing files, symlinks, and placeholder edge cases in assembleSettingsHtml", () => {
    const crlfDir = writeFixtureDir({
      "settings.template.html":
        "<!doctype html>\r\n<style>\r\n/*__JLCEDA_SETTINGS_CSS__*/\r\n</style>\r\n<script>\r\n/*__JLCEDA_SETTINGS_JS__*/\r\n</script>\r\n",
      "settings.css": "body::before { content: '$$ $& $1'; }\r\n",
      "settings-copy.js": 'const MSG = "$$ $& $1";\rconst TOPIC = "__JLCEDA_SETTINGS_TOPIC__";\r\n',
    });
    try {
      const out = assembleSettingsHtml(crlfDir);
      expect(out).not.toContain("\r");
      expect(out).toContain("content: '$$ $& $1';");
      expect(out).toContain('const MSG = "$$ $& $1";');
    } finally {
      fs.rmSync(crlfDir, { recursive: true, force: true });
    }

    const cases: Array<{ name: string; overrides: Record<string, string | null>; err: RegExp }> = [
      { name: "missing source file", overrides: { "settings-copy.js": null }, err: /Missing required iframe source file/ },
      { name: "missing CSS placeholder", overrides: { "settings.template.html": "<script>\n/*__JLCEDA_SETTINGS_JS__*/\n</script>" }, err: /placeholder/ },
      {
        name: "duplicate JS placeholder",
        overrides: {
          "settings.template.html": "<style>\n/*__JLCEDA_SETTINGS_CSS__*/\n</style><script>\n/*__JLCEDA_SETTINGS_JS__*/\n/*__JLCEDA_SETTINGS_JS__*/\n</script>",
        },
        err: /placeholder/,
      },
      { name: "style breakout", overrides: { "settings.css": "body {} </STYLE >" }, err: /forbidden style tag/ },
      { name: "css cross-placeholder", overrides: { "settings.css": "/*__JLCEDA_SETTINGS_JS__*/" }, err: /forbidden style tag/ },
      { name: "script close tag", overrides: { "settings-copy.js": 'const x = "</script>";' }, err: /forbidden script tag/ },
      { name: "script close tag with whitespace", overrides: { "settings-copy.js": 'const x = "</SCRIPT\t>";' }, err: /forbidden script tag/ },
      { name: "script open tag", overrides: { "settings-app.js": 'const x = "<script>";' }, err: /forbidden script tag/ },
      { name: "js cross-placeholder", overrides: { "settings-app.js": "/*__JLCEDA_SETTINGS_CSS__*/" }, err: /forbidden script tag/ },
    ];
    for (const tc of cases) {
      const dir = writeFixtureDir(tc.overrides);
      try {
        expect(() => assembleSettingsHtml(dir), tc.name).toThrow(tc.err);
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }

    // Reject directory posing as source file
    const dirFileCase = writeFixtureDir({ "settings.css": null });
    try {
      fs.mkdirSync(path.join(dirFileCase, "settings.css"));
      expect(() => assembleSettingsHtml(dirFileCase)).toThrow(/regular file/);
    } finally {
      fs.rmSync(dirFileCase, { recursive: true, force: true });
    }

    // Reject symlinked source file (skip only if OS denies symlink creation without admin privilege)
    const symDir = writeFixtureDir({ "settings.css": null });
    try {
      const targetFile = path.join(symDir, "real.css");
      fs.writeFileSync(targetFile, "body {}", "utf8");
      let symlinkCreated = false;
      try {
        fs.symlinkSync(targetFile, path.join(symDir, "settings.css"));
        symlinkCreated = true;
      } catch (err) {
        const code = (err as NodeJS.ErrnoException).code;
        if (code !== "EPERM" && code !== "EACCES" && code !== "ENOTSUP" && code !== "ENOSYS") {
          throw err;
        }
      }
      if (symlinkCreated) {
        expect(() => assembleSettingsHtml(symDir)).toThrow(/regular file/);
      }
    } finally {
      fs.rmSync(symDir, { recursive: true, force: true });
    }
  });

  it("initializes assembled settings.html in a DOM stub and tracks preset switches accurately", async () => {
    const assembled = assembleSettingsHtml();
    const { html, scriptHash } = transformSettingsHtml(assembled, "jlceda-typed-mcp.settings");
    const meta = /<meta\s+http-equiv="Content-Security-Policy"\s+content="([^"]*)"/i.exec(html)!;
    const scriptBody = /<script>([\s\S]*?)<\/script>/.exec(html)![1]!;
    expect(meta[1]).toContain(`script-src 'sha256-${scriptHash}'`);

    type Listener = (ev: { target: FakeEl }) => void;
    interface FakeEl {
      tagName: string;
      id: string;
      className: string;
      textContent: string;
      value: string;
      checked: boolean;
      disabled: boolean;
      style: Record<string, string>;
      classList: { add: () => void; remove: () => void };
      setAttribute: (k: string, v: string) => void;
      removeAttribute: (k: string) => void;
      getAttribute: (k: string) => string | undefined;
      appendChild: (c: FakeEl) => FakeEl;
      removeChild: (c: FakeEl) => void;
      addEventListener: (ev: string, fn: Listener) => void;
      dispatch: (ev: string) => void;
      querySelectorAll: () => FakeEl[];
      closest: () => null;
      scrollIntoView: () => void;
      focus: () => void;
      children: FakeEl[];
      offsetWidth: number;
    }

    const nodes = new Map<string, FakeEl>();
    const mkEl = (tag = "div", id = ""): FakeEl => {
      const listeners = new Map<string, Listener[]>();
      const attrs = new Map<string, string>();
      const children: FakeEl[] = [];
      let text = "";
      const node: FakeEl = {
        tagName: tag.toUpperCase(),
        id,
        className: "",
        get textContent() {
          return text;
        },
        set textContent(v: string) {
          text = String(v);
          if (text === "") children.length = 0;
        },
        value: "",
        checked: false,
        disabled: false,
        style: {},
        classList: { add() {}, remove() {} },
        setAttribute(k, v) {
          attrs.set(k, v);
          if (k === "id") nodes.set(v, node);
        },
        removeAttribute(k) {
          attrs.delete(k);
        },
        getAttribute(k) {
          return attrs.get(k);
        },
        appendChild(c) {
          children.push(c);
          return c;
        },
        removeChild(c) {
          const i = children.indexOf(c);
          if (i >= 0) children.splice(i, 1);
        },
        addEventListener(ev, fn) {
          const list = listeners.get(ev) ?? [];
          list.push(fn);
          listeners.set(ev, list);
        },
        dispatch(ev) {
          for (const fn of listeners.get(ev) ?? []) fn({ target: node });
        },
        querySelectorAll: () => [],
        closest: () => null,
        scrollIntoView() {},
        focus() {},
        children,
        offsetWidth: 100,
      };
      return node;
    };

    for (const id of [
      "envText", "permBadge", "permBanner", "recheckPermBtn", "exportBundleBtn", "aiPromptPreview", "copyPromptBtn",
      "mcpConfigPreview", "copyConfigBtn", "setupFeedback", "previewWarn", "refreshBtn", "statusDot", "statusText",
      "bridgeUrl", "tokenInput", "rememberTokenToggle", "autoConnectToggle", "clearSavedTokenBtn", "tokenPersistenceNote",
      "saveBtn", "connectBtn", "disconnectBtn", "permFallbackNote", "feedback",
      "denialsPanel", "denialsSummary", "notifyOnDenyToggle", "clearDenialsBtn", "denialsList",
      "capSummary", "presetSelect", "saveCapsBtn", "resetBtn", "capFeedback", "allowPreviewToggle", "capContainer",
      "criticalModal", "criticalModalList", "criticalConfirmBtn", "criticalCancelBtn",
      "rememberTokenModal", "rememberTokenConfirmBtn", "rememberTokenCancelBtn",
    ]) {
      nodes.set(id, mkEl("div", id));
    }
    nodes.get("presetSelect")!.value = "review";

    const mockState = {
      version: "0.1.2",
      instanceId: "a1b2c3",
      connected: true,
      activeUrl: "ws://127.0.0.1:8765/bridge/ws",
      activePreset: "review",
      configuredUrl: "ws://127.0.0.1:8765/bridge/ws",
      configuredPreset: "review",
      overrides: {},
      externalInteraction: true,
      environment: { isWeb: false, hasFileSystem: true, editorVersion: "4.1.148" },
      notifyOnDeny: true,
      allowPreview: false,
      rememberToken: false,
      autoConnect: false,
      hasSavedToken: false,
      hasMemoryToken: false,
      recentDenials: [
        { time: "12:00:00", surface: "sch_Net.getAllNets", capability: "design.read", code: "preview_disabled" },
      ],
      capabilities: [
        { id: "info.docs", domain: 0, riskLevel: "low", defaultEnabled: true, cliScope: "shared", description: "docs" },
        { id: "info.diagnostics", domain: 0, riskLevel: "low", defaultEnabled: true, cliScope: "shared", description: "diag" },
        { id: "design.read", domain: 1, riskLevel: "low", defaultEnabled: true, cliScope: "shared", description: "read" },
        { id: "design.pcb_edit", domain: 2, riskLevel: "medium", defaultEnabled: true, cliScope: "shared", description: "edit" },
        { id: "commerce.order", domain: 4, riskLevel: "critical", defaultEnabled: false, cliScope: "shared", description: "order" },
        { id: "escape.ext_invoke", domain: 7, riskLevel: "high", defaultEnabled: false, cliScope: "cli-only", description: "ext" },
      ],
    };

    const rpcCalls: Array<Record<string, unknown>> = [];
    let failNextPreview = false;
    let throwNextPreview = false;
    let intervalTick: (() => void) | null = null;
    const docKeyListeners: Array<(ev: { key: string; preventDefault: () => void }) => void> = [];
    const ctx: Record<string, unknown> = {
      eda: {
        sys_MessageBus: {
          rpcCall: async (topic: string, payload: Record<string, unknown>) => {
            expect(topic).toBe("jlceda-typed-mcp.settings");
            rpcCalls.push(payload);
            if (payload.action === "get_state") return { ok: true, state: { ...mockState } };
            if (payload.action === "set_preview") {
              if (throwNextPreview) {
                throwNextPreview = false;
                throw new Error("boom");
              }
              if (failNextPreview) {
                failNextPreview = false;
                return { ok: false, error: "denied" };
              }
              mockState.allowPreview = Boolean(payload.allowPreview);
              return { ok: true, state: { ...mockState } };
            }
            if (payload.action === "set_token_options") {
              mockState.rememberToken = Boolean(payload.rememberToken);
              mockState.autoConnect = Boolean(payload.autoConnect);
              return { ok: true, tokenSavedNow: false, state: { ...mockState } };
            }
            if (payload.action === "clear_saved_token") {
              mockState.rememberToken = false;
              mockState.autoConnect = false;
              mockState.hasSavedToken = false;
              return { ok: true, keptActiveConnection: false, state: { ...mockState } };
            }
            return { ok: false, error: "unexpected" };
          },
        },
      },
      document: {
        getElementById: (id: string) => nodes.get(id) ?? null,
        createElement: (tag: string) => mkEl(tag),
        querySelector: () => mkEl(),
        addEventListener(ev: string, fn: (ev: { key: string; preventDefault: () => void }) => void) {
          if (ev === "keydown") docKeyListeners.push(fn);
        },
        removeEventListener(ev: string, fn: (ev: { key: string; preventDefault: () => void }) => void) {
          if (ev === "keydown") {
            const i = docKeyListeners.indexOf(fn);
            if (i >= 0) docKeyListeners.splice(i, 1);
          }
        },
        body: mkEl("body"),
        activeElement: null,
      },
      window: { addEventListener() {} },
      navigator: {},
      setTimeout: () => ({}),
      clearTimeout() {},
      setInterval: (fn: () => void, ms: number) => {
        if (ms === 1000) intervalTick = fn;
        return { ms };
      },
      clearInterval() {
        intervalTick = null;
      },
    };
    ctx.globalThis = ctx;
    vm.runInNewContext(scriptBody, ctx, { filename: "settings.html" });
    await new Promise((r) => setImmediate(r));

    const findCb = (capId: string) => {
      for (const row of nodes.get("capContainer")!.children) {
        if (row.getAttribute("data-cap-id") === capId) return row.children[0]!;
      }
      throw new Error(`Missing checkbox for ${capId}`);
    };
    expect(findCb("info.docs").disabled).toBe(true);
    expect(findCb("commerce.order").disabled).toBe(true);
    expect(findCb("escape.ext_invoke").disabled).toBe(true);
    expect(findCb("info.diagnostics").checked).toBe(true);
    expect(findCb("design.read").checked).toBe(true);
    expect(findCb("design.pcb_edit").checked).toBe(false);
    expect(nodes.get("capSummary")!.textContent).toBe("当前开启：2 / 6");
    expect(nodes.get("envText")!.textContent).not.toContain("#");
    expect((nodes.get("statusText") as unknown as { title?: string }).title).toBe("扩展实例 #a1b2c3");
    expect(nodes.get("rememberTokenToggle")!.checked).toBe(false);
    expect(nodes.get("autoConnectToggle")!.disabled).toBe(true);
    expect(nodes.get("clearSavedTokenBtn")!.disabled).toBe(true);
    expect(nodes.get("denialsList")!.children[0]!.children[0]!.textContent).toContain("未开启预览接口门禁");

    nodes.get("presetSelect")!.value = "standard";
    nodes.get("presetSelect")!.dispatch("change");
    expect(findCb("design.pcb_edit").checked).toBe(true);
    expect(nodes.get("capSummary")!.textContent).toBe("当前开启：3 / 6");
    expect(nodes.get("previewWarn")!.textContent).toContain("尚未保存");

    nodes.get("presetSelect")!.value = "review";
    nodes.get("presetSelect")!.dispatch("change");
    expect(findCb("design.pcb_edit").checked).toBe(false);
    expect(nodes.get("capSummary")!.textContent).toBe("当前开启：2 / 6");
    expect(nodes.get("previewWarn")!.textContent).not.toContain("尚未保存");

    // allowPreviewToggle rolls back on RPC error, handles thrown errors, then commits on success
    failNextPreview = true;
    nodes.get("allowPreviewToggle")!.checked = true;
    nodes.get("allowPreviewToggle")!.dispatch("change");
    await new Promise((r) => setImmediate(r));
    expect(nodes.get("allowPreviewToggle")!.checked).toBe(false);
    expect(nodes.get("allowPreviewToggle")!.disabled).toBe(false);

    throwNextPreview = true;
    nodes.get("allowPreviewToggle")!.checked = true;
    nodes.get("allowPreviewToggle")!.dispatch("change");
    await new Promise((r) => setImmediate(r));
    expect(nodes.get("allowPreviewToggle")!.checked).toBe(false);
    expect(nodes.get("capFeedback")!.textContent).toContain("boom");

    nodes.get("allowPreviewToggle")!.checked = true;
    nodes.get("allowPreviewToggle")!.dispatch("change");
    await new Promise((r) => setImmediate(r));
    expect(nodes.get("allowPreviewToggle")!.checked).toBe(true);
    expect(nodes.get("capFeedback")!.textContent).toContain("已立即生效");
    expect(nodes.get("capFeedback")!.textContent).toContain("上方");
    expect(assembled.indexOf('id="allowPreviewToggle"')).toBeGreaterThan(assembled.indexOf('id="capContainer"'));
    expect(assembled).toContain('class="cli-tip-details"');

    // rememberTokenToggle opens 3s modal; cancel and Escape revert with ZERO RPCs; confirm never sends unverified tokenInput value
    const callsBeforeModal = rpcCalls.length;
    nodes.get("tokenInput")!.value = "unverified-input-token-1234";
    nodes.get("rememberTokenToggle")!.checked = true;
    nodes.get("rememberTokenToggle")!.dispatch("change");
    expect(nodes.get("rememberTokenModal")!.className).toContain("show");
    (nodes.get("rememberTokenCancelBtn") as unknown as { onclick: () => void }).onclick();
    await new Promise((r) => setImmediate(r));
    expect(nodes.get("rememberTokenToggle")!.checked).toBe(false);
    expect(rpcCalls.length).toBe(callsBeforeModal);

    nodes.get("rememberTokenToggle")!.checked = true;
    nodes.get("rememberTokenToggle")!.dispatch("change");
    expect(nodes.get("rememberTokenModal")!.className).toContain("show");
    for (const fn of [...docKeyListeners]) fn({ key: "Escape", preventDefault() {} });
    await new Promise((r) => setImmediate(r));
    expect(nodes.get("rememberTokenModal")!.className).not.toContain("show");
    expect(nodes.get("rememberTokenToggle")!.checked).toBe(false);
    expect(rpcCalls.length).toBe(callsBeforeModal);

    nodes.get("rememberTokenToggle")!.checked = true;
    nodes.get("rememberTokenToggle")!.dispatch("change");
    expect(nodes.get("rememberTokenConfirmBtn")!.disabled).toBe(true);
    expect(nodes.get("rememberTokenConfirmBtn")!.textContent).toContain("3s");
    intervalTick?.();
    expect(nodes.get("rememberTokenConfirmBtn")!.textContent).toContain("2s");
    intervalTick?.();
    expect(nodes.get("rememberTokenConfirmBtn")!.textContent).toContain("1s");
    intervalTick?.();
    expect(nodes.get("rememberTokenConfirmBtn")!.disabled).toBe(false);
    (nodes.get("rememberTokenConfirmBtn") as unknown as { onclick: () => void }).onclick();
    await new Promise((r) => setImmediate(r));
    const tokCalls = rpcCalls.filter((c) => c.action === "set_token_options");
    expect(tokCalls).toEqual([{ action: "set_token_options", rememberToken: true, autoConnect: false, confirmRisk: true }]);
    expect(nodes.get("autoConnectToggle")!.disabled).toBe(false);

    // autoConnectToggle toggles ON cleanly
    nodes.get("autoConnectToggle")!.checked = true;
    nodes.get("autoConnectToggle")!.dispatch("change");
    await new Promise((r) => setImmediate(r));
    expect(nodes.get("autoConnectToggle")!.checked).toBe(true);
    expect(rpcCalls.filter((c) => c.action === "set_token_options")).toHaveLength(2);

    // clearSavedTokenBtn clears state cleanly
    nodes.get("clearSavedTokenBtn")!.dispatch("click");
    await new Promise((r) => setImmediate(r));
    expect(nodes.get("rememberTokenToggle")!.checked).toBe(false);
    expect(nodes.get("autoConnectToggle")!.disabled).toBe(true);
  });

  it("validates non-empty publisher and applies --publisher override across all build profiles", () => {
    const base: ExtensionManifest = {
      name: "jlceda-typed-mcp-bridge",
      uuid: "7c4e9b2a1d8f4063a5c2e7b194d6f803",
      displayName: "AI 助手桥接（typed-mcp）",
      description: "Test description",
      version: "0.1.2",
      publisher: "hxl9654",
      license: "LicenseRef-MITNC-1.0 OR AGPL-3.0-or-later",
      repository: { type: "github", url: "https://github.com/hxl9654/jlceda-typed-mcp-bridge" },
      categories: "Other",
      images: { logo: "./images/logo.png" },
      entry: "./dist/index",
      headerMenus: {
        home: [{ id: "mHome", title: "MCP", menuItems: [{ id: "mItem", title: "Settings" }] }],
      },
    };

    const jlcPub = "云凼凼\u2122";
    expect(buildEffectiveManifest(base, { profile: "release" }).publisher).toBe("hxl9654");
    expect(buildEffectiveManifest(base, { profile: "release", publisherOverride: `  ${jlcPub}  ` }).publisher).toBe(jlcPub);
    const smoke = buildEffectiveManifest(base, { profile: "smoke", publisherOverride: jlcPub });
    expect(smoke.publisher).toBe(jlcPub);
    expect(smoke.name).toBe("jlceda-typed-mcp-bridge-smoke");
    expect(smoke.uuid).toBe("a19d3e5b7c2f4810b6d4e2a8c3f19075");
    const manual = buildEffectiveManifest(base, { profile: "manual", publisherOverride: jlcPub });
    expect(manual.publisher).toBe(jlcPub);
    expect(manual.name).toBe("jlceda-typed-mcp-bridge-manual");
    expect(manual.uuid).toBe("e4b7c2d9f1a64830b5e8d1c7a2f94618");
    expect(() => buildEffectiveManifest(base, { profile: "release", publisherOverride: "   " })).toThrow(/--publisher/);
    expect(() => buildEffectiveManifest(base, { profile: "manual", profileUuid: "a19d3e5b7c2f4810b6d4e2a8c3f19075" })).toThrow(/default smoke UUID/);
    expect(() => buildEffectiveManifest(base, { profile: "smoke", profileUuid: "e4b7c2d9f1a64830b5e8d1c7a2f94618" })).toThrow(/default manual UUID/);

    const stageDir = fs.mkdtempSync(path.join(os.tmpdir(), "jlceda-stage-pub-"));
    try {
      fs.mkdirSync(path.join(stageDir, "dist"), { recursive: true });
      fs.mkdirSync(path.join(stageDir, "images"), { recursive: true });
      fs.mkdirSync(path.join(stageDir, "iframe"), { recursive: true });
      fs.writeFileSync(path.join(stageDir, "dist", "index.js"), "console.log(1);\n", "utf8");
      const png = Buffer.alloc(24);
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(png, 0);
      png.writeUInt32BE(13, 8);
      png.write("IHDR", 12, "ascii");
      png.writeUInt32BE(256, 16);
      png.writeUInt32BE(256, 20);
      fs.writeFileSync(path.join(stageDir, "images", "logo.png"), png);
      fs.writeFileSync(path.join(stageDir, "iframe", "settings.html"), "<!doctype html>\n", "utf8");
      fs.writeFileSync(path.join(stageDir, "README.md"), "# test\n", "utf8");
      fs.writeFileSync(path.join(stageDir, "CHANGELOG.md"), "# changelog\n", "utf8");
      for (const lic of ["LICENSE", "LICENSE-MITNC-1.0", "LICENSE-AGPL-3.0-or-later"]) {
        fs.writeFileSync(path.join(stageDir, lic), "license\n", "utf8");
      }

      expect(() => validateStagedPackage(stageDir, { ...base, publisher: undefined })).toThrow(/"publisher"/);
      expect(() => validateStagedPackage(stageDir, { ...base, publisher: "   " })).toThrow(/"publisher"/);
      expect(() => validateStagedPackage(stageDir, { ...base, publisher: jlcPub })).not.toThrow();
    } finally {
      fs.rmSync(stageDir, { recursive: true, force: true });
    }
  });
});

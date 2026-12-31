/**
 * Compiled-bundle E2E test: real compiled `packages/eda-extension/dist/index.js` (IIFE in a strict
 * JLCEDA-like VM sandbox with lexical-only `eda`, missing global `URL` / `Function` / `eval` / `Reflect`,
 * and prototype-based APIs) talking over loopback WebSocket (`Origin: https://pro.lceda.cn`) to the real
 * compiled `packages/mcp-server/dist/server.js` over stdio MCP.
 *
 * Prerequisite: run `pnpm build` first.
 * Run:
 *   node scripts/e2e-ext-bundle.mjs
 */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(SCRIPT_DIR, "..");
const BUNDLE_PATH = path.join(REPO_ROOT, "packages", "eda-extension", "dist", "index.js");
const SERVER_PATH = path.join(REPO_ROOT, "packages", "mcp-server", "dist", "server.js");
const MCP_SERVER_PKG = path.join(REPO_ROOT, "packages", "mcp-server", "package.json");

if (!fs.existsSync(BUNDLE_PATH) || !fs.existsSync(SERVER_PATH)) {
  console.error("Missing compiled artifacts. Run `pnpm build` first.");
  process.exit(1);
}

const requireFromServer = createRequire(MCP_SERVER_PKG);
const WebSocket = requireFromServer("ws");
const { Client } = requireFromServer("@modelcontextprotocol/sdk/client/index.js");
const { StdioClientTransport } = requireFromServer("@modelcontextprotocol/sdk/client/stdio.js");

const TOKEN = crypto.randomBytes(16).toString("hex");
const wsErrors = [];

// Simulate a realistic JLCEDA Pro 4.1.148 sandbox:
// - `eda` injected ONLY as a lexical binding (globalThis.eda is undefined)
// - `URL`, `Function`, `eval`, and `Reflect` shadowed to undefined inside the sandbox
// - API methods defined on ES6 class prototypes (not own properties)
// - Real WebSocket client sending `Origin: https://pro.lceda.cn`
let allowExternal = false;
const storage = new Map();
const toasts = [];
const rpcServices = new Map();
let rpcRegisterCount = 0;
const iframes = new Map();
const sockets = new Map();
const savedPrimitives = [];
let openProjectCalledWith = null;
let schSaveCalled = false;

class FakeEnv {
  isWeb() {
    return true;
  }
  getEditorCurrentVersion() {
    return "4.1.148";
  }
}
class FakeProject {
  async getCurrentProjectInfo() {
    return { friendlyName: "E2E-Web-Project", uuid: "proj-e2e-001" };
  }
  async createProject(name) {
    return `created-${name}`;
  }
  async openProject(uuid) {
    openProjectCalledWith = uuid;
    return true;
  }
}
class FakeSchRect {
  async create(...params) {
    const rec = { kind: "rectangle", params, primitiveId: "rect-1" };
    savedPrimitives.push(rec);
    return rec;
  }
}
class FakeSchDoc {
  async save() {
    schSaveCalled = true;
    return true;
  }
}
class FakePcbOrder {
  async placePcbOrder() {
    throw new Error("MUST NEVER BE CALLED");
  }
}
class FakeWebSocket {
  register(id, url, onMessage, onOpen) {
    if (!allowExternal) throw new Error("需要启用扩展的外部交互权限");
    const ws = new WebSocket(url, { headers: { Origin: "https://pro.lceda.cn" } });
    sockets.set(id, ws);
    ws.on("open", () => onOpen?.());
    ws.on("message", (data) => onMessage?.({ data: String(data) }));
    ws.on("error", (err) => {
      wsErrors.push(err instanceof Error ? err.message : String(err));
    });
  }
  send(id, data) {
    if (!allowExternal) throw new Error("需要启用扩展的外部交互权限");
    sockets.get(id)?.send(String(data));
  }
  close(id, code = 1000, reason = "") {
    if (!allowExternal) throw new Error("需要启用扩展的外部交互权限");
    const ws = sockets.get(id);
    if (ws) {
      ws.close(code, reason);
      sockets.delete(id);
    }
  }
}
class FakeStorage {
  getExtensionUserConfig(k) {
    return storage.get(k);
  }
  setExtensionUserConfig(k, v) {
    storage.set(k, v);
  }
}
class FakeMessageBus {
  createPrivateMessageBus() {}
  rpcService(topic, fn) {
    rpcRegisterCount += 1;
    rpcServices.set(topic, fn);
  }
}
class FakeIFrame {
  async openIFrame(file, w, h, id) {
    if (iframes.has(id)) return false;
    iframes.set(id, { file, w, h });
    return true;
  }
  async showIFrame() {
    return true;
  }
  async closeIFrame(id) {
    return iframes.delete(id);
  }
}
class FakeToast {
  showMessage(msg) {
    toasts.push(String(msg));
  }
}

const edaInstance = {
  sys_Environment: new FakeEnv(),
  dmt_Project: new FakeProject(),
  sch_PrimitiveRectangle: new FakeSchRect(),
  sch_Document: new FakeSchDoc(),
  pcb_ManufactureData: new FakePcbOrder(),
  sys_WebSocket: new FakeWebSocket(),
  sys_Storage: new FakeStorage(),
  sys_MessageBus: new FakeMessageBus(),
  sys_IFrame: new FakeIFrame(),
  sys_ToastMessage: new FakeToast(),
};

const code = fs.readFileSync(BUNDLE_PATH, "utf8");
// Keep VM realm's own built-in intrinsics coherent (do not inject host Object/Function/Array/etc.).
// Prepending `const ...` shadows bare `eval`, `URL`, `Function`, and `Reflect` in the outer sloppy wrapper,
// while wrapping `${code}` in `(() => { "use strict"; ... })()` keeps the bundle executing in strict mode.
const sandbox = {
  console,
  setTimeout,
  clearTimeout,
  setInterval,
  clearInterval,
  TextEncoder,
  TextDecoder,
  btoa,
  atob,
  URL: undefined,
  Function: undefined,
  Reflect: undefined,
  eval: undefined,
  __lexicalEda: edaInstance,
};
vm.createContext(sandbox);
vm.runInContext(
  `const eda = __lexicalEda;\nconst URL = undefined;\nconst Function = undefined;\nconst eval = undefined;\nconst Reflect = undefined;\n(() => { "use strict";\n${code}\nglobalThis.__EXT = edaEsbuildExportName;\n})();`,
  sandbox,
);
const ext = sandbox.__EXT;
assert.equal(typeof ext.openSettingsPanel, "function", "IIFE export openSettingsPanel missing");

let serverStderr = "";
let portSettled = false;
let resolvePort;
let rejectPort;
const portPromise = new Promise((resolve, reject) => {
  resolvePort = resolve;
  rejectPort = reject;
});
const settlePortResolve = (p) => {
  if (portSettled) return;
  portSettled = true;
  clearTimeout(portTimer);
  resolvePort(p);
};
const settlePortReject = (err) => {
  if (portSettled) return;
  portSettled = true;
  clearTimeout(portTimer);
  rejectPort(err);
};
const portTimer = setTimeout(
  () => settlePortReject(new Error("Timed out waiting for bridge port on stderr")),
  10_000,
);

let transport;
let client;
const results = [];
const pass = (label, detail = "") => {
  results.push({ label, ok: true });
  console.log(`PASS | ${label}${detail ? ` | ${detail}` : ""}`);
};

const pollUntil = async (predicate, timeoutMs, intervalMs, errMsg) => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error(errMsg);
};

try {
  transport = new StdioClientTransport({
    command: process.execPath,
    args: [
      SERVER_PATH,
      "--transport",
      "stdio",
      "--adapter",
      "ext",
      "--ext-host",
      "127.0.0.1",
      "--ext-port",
      "0",
      "--preset",
      "standard",
    ],
    env: { JLCEDA_EXT_BRIDGE_TOKEN: TOKEN },
    stderr: "pipe",
  });
  if (!transport.stderr) {
    throw new Error("Expected piped stderr on StdioClientTransport");
  }
  transport.stderr.on("data", (buf) => {
    const chunk = String(buf);
    serverStderr += chunk;
    if (!portSettled) {
      const m = /listening on ws:\/\/127\.0\.0\.1:(\d+)\/bridge\/ws/.exec(serverStderr);
      if (m) {
        const parsedPort = Number(m[1]);
        if (Number.isInteger(parsedPort) && parsedPort >= 1 && parsedPort <= 65535) {
          settlePortResolve(parsedPort);
        } else {
          settlePortReject(new Error(`Invalid bridge port reported on stderr: ${m[1]}`));
        }
      }
    }
  });
  transport.stderr.once("end", () => {
    if (!portSettled) {
      settlePortReject(new Error("Bridge server stderr ended before emitting listening port"));
    }
  });
  transport.onclose = () => {
    if (!portSettled) {
      settlePortReject(new Error("Bridge server exited before emitting listening port"));
    }
  };

  client = new Client({ name: "jlceda-ext-bundle-e2e", version: "0.1.1" });
  const [, port] = await Promise.all([client.connect(transport), portPromise]);

  const callTool = async (name, args) => {
    const r = await client.callTool({ name, arguments: args });
    return { isError: Boolean(r.isError), body: JSON.parse(r.content[0].text) };
  };

  // 1. First-install silent auto-open & single lazy rpcService registration
  ext.activate();
  await pollUntil(
    () => iframes.size === 1 && storage.get("jlceda-typed-mcp.onboarding-shown") === true,
    5000,
    50,
    "first install must auto-open settings panel and persist onboarding key",
  );
  assert.equal(rpcRegisterCount, 1, "single lazy rpcService registration");
  pass("e2e.first_install_auto_open", "iframe opened once, single rpcService");

  // 2. Subsequent activate() stays quiet past the 800ms timer even when external interaction is disabled
  ext.deactivate();
  ext.activate();
  await new Promise((r) => setTimeout(r, 1100));
  assert.equal(iframes.size, 0, "second activate must NOT auto-open");
  assert.equal(storage.get("jlceda-typed-mcp.onboarding-shown"), true);
  assert.equal(rpcRegisterCount, 1, "no duplicate rpcService registration");
  pass("e2e.subsequent_activate_quiet");

  // 3. Permission probe detects disabled external interaction BEFORE connect
  await ext.openSettingsPanel();
  const rawRpc = rpcServices.get("jlceda-typed-mcp.settings");
  const vmJsonParse = vm.runInContext("JSON.parse", sandbox);
  // Mirror structured-clone/JSON RPC delivery so payloads originate in the VM realm.
  const rpc = (payload) => rawRpc(vmJsonParse(JSON.stringify(payload)));
  const stDenied = await rpc({ action: "get_state" });
  assert.equal(stDenied.ok, true);
  assert.equal(stDenied.state.externalInteraction, false);
  assert.deepEqual(JSON.parse(JSON.stringify(stDenied.state.environment)), {
    isWeb: true,
    hasFileSystem: false,
    editorVersion: "4.1.148",
  });
  pass("e2e.perm_probe_before_connect", "externalInteraction=false, env=web/4.1.148");

  // 4. Connect while disabled surfaces explicit error in RPC
  const badConn = await rpc({ action: "connect", token: TOKEN });
  assert.equal(badConn.ok, false);
  assert.ok(String(badConn.error).includes("允许外部交互"));
  pass("e2e.connect_denied_message_surfaced");

  // 5. Save config with URL=undefined sandbox (loopback accepted, non-loopback rejected)
  assert.equal(
    (await rpc({ action: "save_config", bridgeUrl: "ws://evil.example:8765/bridge/ws", preset: "review", overrides: {} })).ok,
    false,
  );
  const saved = await rpc({
    action: "save_config",
    bridgeUrl: `ws://127.0.0.1:${port}/bridge/ws`,
    preset: "standard",
    overrides: {},
  });
  assert.equal(saved.ok, true);
  assert.equal(saved.state.configuredUrl, `ws://127.0.0.1:${port}/bridge/ws`);
  pass("e2e.sandbox_url_validation_without_global_URL");

  // 6. Enable external interaction -> probe turns true -> connect over Origin: https://pro.lceda.cn
  allowExternal = true;
  assert.equal((await rpc({ action: "get_state" })).state.externalInteraction, true);
  assert.equal((await rpc({ action: "connect", token: TOKEN })).ok, true);
  await pollUntil(
    async () => Boolean((await rpc({ action: "get_state" })).state.connected),
    5000,
    100,
    "extension failed to connect to compiled stdio MCP server",
  );
  assert.ok(!JSON.stringify(await rpc({ action: "get_state" })).includes(TOKEN), "token leaked in get_state!");
  pass("e2e.ws_handshake_and_no_token_leak", `connected=true port=${port}`);

  // 7. Prototype-based EDA read/open/draw/save over real stdio MCP protocol (with Function/Reflect/eval undefined)
  const envRes = await callTool("eda_project_read", { action: "env", envQuery: "is_web" });
  assert.equal(envRes.isError, false);
  assert.equal(envRes.body.data, true);

  const projRes = await callTool("eda_project_read", { action: "project" });
  assert.equal(projRes.isError, false);
  assert.equal(projRes.body.data.friendlyName, "E2E-Web-Project");

  const openRes = await callTool("eda_editor_open", { session: "ext-web", kind: "project", params: ["proj-e2e-001"] });
  assert.equal(openRes.isError, false);
  assert.equal(openProjectCalledWith, "proj-e2e-001");

  const rectRes = await callTool("eda_sch_edit", {
    session: "ext-web",
    action: "create",
    kind: "rectangle",
    params: [10, 20, 100, 50],
  });
  assert.equal(rectRes.isError, false);
  assert.equal(rectRes.body.data?.primitiveId, "rect-1");
  assert.equal(savedPrimitives.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(savedPrimitives[0].params)), [10, 20, 100, 50]);

  const saveRes = await callTool("eda_sch_edit", { session: "ext-web", action: "save" });
  assert.equal(saveRes.isError, false);
  assert.equal(schSaveCalled, true, "eda.sch_Document.save() was not invoked");
  pass("e2e.proto_read_open_draw_save_via_stdio_mcp");

  // 8. Dual-layer deny check: tighten in-editor to review, send standard write -> blocked IN EDITOR, logged & toasted
  const reviewSaved = await rpc({
    action: "save_config",
    bridgeUrl: `ws://127.0.0.1:${port}/bridge/ws`,
    preset: "review",
    overrides: {},
  });
  assert.equal(reviewSaved.ok, true);
  assert.equal((await rpc({ action: "connect", token: TOKEN })).ok, true);
  await pollUntil(
    async () => Boolean((await rpc({ action: "get_state" })).state.connected),
    5000,
    100,
    "extension failed to reconnect in review mode",
  );
  const deniedDraw = await callTool("eda_sch_edit", {
    session: "ext-web",
    action: "create",
    kind: "rectangle",
    params: [1, 2, 3, 4],
  });
  assert.equal(deniedDraw.isError, true);
  assert.equal(savedPrimitives.length, 1, "denied draw must not invoke create()");
  assert.ok(String(deniedDraw.body.message).includes("MCP 桥接 → 设置面板... → 第 3 步"), "missing auth hint to AI");
  const stAfterDeny = await rpc({ action: "get_state" });
  assert.equal(stAfterDeny.state.recentDenials.length, 1);
  assert.equal(stAfterDeny.state.recentDenials[0].capability, "design.sch_edit");
  assert.ok(toasts.some((t) => t.includes("design.sch_edit")), "missing deny toast");
  assert.equal((await rpc({ action: "clear_denials" })).state.recentDenials.length, 0);
  pass("e2e.in_editor_deny_toast_log_and_auth_hint");

  // 9. Verify exact tool list hides CLI-only tools and no WS client errors occurred
  const tools = (await client.listTools()).tools.map((t) => t.name).sort();
  assert.deepEqual(tools, [
    "eda_diagnostics",
    "eda_docs",
    "eda_editor_open",
    "eda_export_read",
    "eda_lib_create",
    "eda_lib_read",
    "eda_pcb_doc_edit",
    "eda_pcb_drc_edit",
    "eda_pcb_layer",
    "eda_pcb_primitive",
    "eda_pcb_read",
    "eda_project_create",
    "eda_project_read",
    "eda_sch_edit",
    "eda_sch_read",
  ]);
  assert.deepEqual(wsErrors, [], `unexpected WS client errors: ${wsErrors.join(" | ")}`);
  pass("e2e.standard_ext_tool_surface", `tools=${tools.length}`);

  console.log(`\n=== COMPILED BUNDLE <-> STDIO MCP E2E: ${results.length}/${results.length} PASS ===`);
} catch (err) {
  if (serverStderr) {
    console.error("[SERVER_STDERR]", serverStderr.replaceAll(TOKEN, "[REDACTED]"));
  }
  if (wsErrors.length > 0) {
    console.error("[WS_ERRORS]", wsErrors.join(" | ").replaceAll(TOKEN, "[REDACTED]"));
  }
  throw err;
} finally {
  clearTimeout(portTimer);
  try {
    ext.deactivate();
  } catch {}
  for (const ws of sockets.values()) {
    try {
      ws.terminate();
    } catch {}
  }
  await client?.close().catch(() => {});
  await transport?.close().catch(() => {});
}

/**
 * Reusable live E2E smoke test for the .eext loopback WebSocket bridge.
 *
 * Configuration via environment variables (no hardcoded hosts/tokens/paths):
 *   JLCEDA_CLI_MCP_URL          Required. e.g. http://127.0.0.1:63030/mcp
 *   JLCEDA_CLI_MCP_TOKEN        Optional if JLCEDA_CLI_MCP_TOKEN_FILE is set
 *   JLCEDA_CLI_MCP_TOKEN_FILE   Optional path to a single-line Bearer token file
 *   JLCEDA_EEXT_REMOTE_PATH     Required. Path to uploaded .eext visible to the editor host
 *   JLCEDA_BRIDGE_PORT          Optional loopback WS port (default: 18765)
 *   --allow-non-loopback        Required when JLCEDA_CLI_MCP_URL is not a loopback host
 *
 * If the editor runs on a remote host, establish an SSH reverse tunnel first:
 *   ssh -N -R 127.0.0.1:18765:127.0.0.1:18765 <user>@<editor-host>
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { resolveCapabilities } from "../packages/core/dist/index.js";
import {
  ALL_TOOLS,
  AuditLogger,
  CliAdapter,
  ExtAdapter,
  WsExtBridgeServer,
  executeToolDef,
  isLoopbackUrl,
} from "../packages/mcp-server/dist/index.js";

const mcpUrl = process.env.JLCEDA_CLI_MCP_URL?.trim();
const eextRemotePath = process.env.JLCEDA_EEXT_REMOTE_PATH?.trim();
if (!mcpUrl || !eextRemotePath) {
  console.error("Missing JLCEDA_CLI_MCP_URL or JLCEDA_EEXT_REMOTE_PATH");
  process.exit(1);
}

const allowNonLoopback = process.argv.includes("--allow-non-loopback");
if (!allowNonLoopback && !isLoopbackUrl(mcpUrl)) {
  console.error("Refusing non-loopback JLCEDA_CLI_MCP_URL without explicit --allow-non-loopback flag");
  process.exit(1);
}

let cliToken = process.env.JLCEDA_CLI_MCP_TOKEN?.trim() || "";
if (!cliToken && process.env.JLCEDA_CLI_MCP_TOKEN_FILE) {
  try {
    cliToken = fs.readFileSync(path.resolve(process.env.JLCEDA_CLI_MCP_TOKEN_FILE), "utf8").trim();
  } catch {
    console.error("Failed to read JLCEDA_CLI_MCP_TOKEN_FILE");
    process.exit(1);
  }
}
if (cliToken && !isLoopbackUrl(mcpUrl) && mcpUrl.toLowerCase().startsWith("http://")) {
  console.error("WARNING: JLCEDA_CLI_MCP_URL uses cleartext http:// to a non-loopback host (cliToken and bridgeToken exposed in transit).");
}
const bridgePort = Number(process.env.JLCEDA_BRIDGE_PORT || "18765");
if (!Number.isInteger(bridgePort) || bridgePort < 0 || bridgePort > 65535) {
  console.error(`Invalid JLCEDA_BRIDGE_PORT: ${process.env.JLCEDA_BRIDGE_PORT}`);
  process.exit(1);
}
const bridgeToken = crypto.randomBytes(24).toString("hex");
const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const PROD_MANIFEST_PATH = path.resolve(SCRIPT_DIR, "..", "packages", "eda-extension", "extension.json");
const PROD_EXT_UUID = String(JSON.parse(fs.readFileSync(PROD_MANIFEST_PATH, "utf8")).uuid ?? "").trim().toLowerCase();
if (!/^[a-f0-9]{32}$/.test(PROD_EXT_UUID)) {
  console.error("Failed to read valid 32-hex production extension UUID from extension.json");
  process.exit(1);
}
const DEFAULT_SMOKE_EXT_UUID = "a19d3e5b7c2f4810b6d4e2a8c3f19075";
const MANUAL_EXT_UUID = "e4b7c2d9f1a64830b5e8d1c7a2f94618";
const extUuid = process.env.JLCEDA_EEXT_UUID?.trim() || DEFAULT_SMOKE_EXT_UUID;
if (!/^[a-f0-9]{32}$/i.test(extUuid)) {
  console.error(`Invalid JLCEDA_EEXT_UUID format (expected 32 hex chars): ${extUuid}`);
  process.exit(1);
}
// Note: only default release/manual UUIDs are rejected here; keep custom UUID overrides
// distinct manually (the installed-extension conflict check below still prevents collisions).
if (extUuid.toLowerCase() === PROD_EXT_UUID || extUuid.toLowerCase() === MANUAL_EXT_UUID) {
  console.error(
    `Refusing to target release/manual extension UUID ${extUuid}. ` +
      "Build the coexisting smoke package via 'pnpm --filter @jlceda-typed-mcp/eda-extension package:smoke' " +
      `and use ${DEFAULT_SMOKE_EXT_UUID} (or another dedicated 32-hex test UUID).`,
  );
  process.exit(1);
}

const auditLines = [];
const audit = new AuditLogger({ auditSink: { writeLine: (l) => auditLines.push(l) } });
const cliCaps = resolveCapabilities(
  "strict",
  { "info.diagnostics": true, "ui.extensions": true, "escape.ext_invoke": true },
  "cli",
);
const cliAdapter = new CliAdapter({
  capabilities: cliCaps,
  audit,
  connection: { mode: "http", mcpUrl, ...(cliToken ? { upstreamToken: cliToken } : {}) },
  requestTimeoutMs: 30_000,
});
const extCaps = resolveCapabilities("standard", {}, "ext");

const redactSecrets = (raw) => {
  let text = String(raw ?? "");
  for (const tok of [cliToken, bridgeToken]) {
    if (!tok) continue;
    text = text.replaceAll(tok, "[REDACTED]");
    const escaped = JSON.stringify(tok).slice(1, -1);
    if (escaped !== tok) {
      text = text.replaceAll(escaped, "[REDACTED]");
    }
  }
  return text;
};
const results = [];
const check = (label, ok, detail) => {
  results.push({ label, ok });
  console.log(`${ok ? "PASS" : "FAIL"} | ${label} | ${redactSecrets(detail).slice(0, 120)}`);
};

let bridge;
let extAdapter;
let sid;
let installed = false;
let enabled = false;
let allowedExternal = false;

try {
  bridge = await WsExtBridgeServer.start({
    host: "127.0.0.1",
    port: bridgePort,
    path: "/bridge/ws",
    token: bridgeToken,
    authTimeoutMs: 10_000,
    audit,
  });
  extAdapter = new ExtAdapter({ capabilities: extCaps, audit, transport: bridge, requestTimeoutMs: 20_000 });

  const sessRes = await cliAdapter.callCli("session.list", {});
  const userSess = (sessRes.data ?? []).find((s) => String(s.origin).toLowerCase() === "user");
  if (!userSess) throw new Error("No user session found");
  sid = userSess.sessionId;

  // Unconditionally refuse to overwrite/uninstall an already-installed extension UUID (fail-closed on query error).
  const fnListRes = await cliAdapter.callCli("functions", { session: sid });
  if (!fnListRes.ok || !Array.isArray(fnListRes.data)) {
    throw new Error("Failed to list installed extensions before install; aborting fail-closed.");
  }
  const existingExts = fnListRes.data;
  const alreadyInstalled = existingExts.some((item) => String(item?.uuid ?? "").toLowerCase() === extUuid.toLowerCase());
  if (alreadyInstalled) {
    throw new Error(
      `Refusing to overwrite/uninstall already-installed extension UUID ${extUuid}. ` +
        "Package a fresh dedicated test UUID via '--smoke-uuid <32-hex>'.",
    );
  }

  const inst = await cliAdapter.callCli("extension.install", { session: sid, path: eextRemotePath });
  installed = Boolean(inst.ok && inst.data === true);
  check("eext.install", installed, JSON.stringify(inst));
  if (!installed) {
    throw new Error("Extension install failed; aborting before toggling extension privileges");
  }
  const enRes = await cliAdapter.callCli("extension.set-status", { session: sid, uuid: extUuid, statusName: "isEnable", status: true });
  enabled = Boolean(enRes.ok);
  check("eext.enable", enabled, "isEnable=true");
  const allowRes = await cliAdapter.callCli("extension.set-status", { session: sid, uuid: extUuid, statusName: "isAllowExternalInteractions", status: true });
  allowedExternal = Boolean(allowRes.ok);
  check("eext.allow_external", allowedExternal, "isAllowExternalInteractions=true");

  let mcpSessionId;
  const parseSseMessageForId = (text, targetId) => {
    const events = text.split(/\r?\n\r?\n/);
    for (const block of events) {
      const dataLines = block
        .split(/\r?\n/)
        .filter((l) => l.startsWith("data:"))
        .map((l) => (l.startsWith("data: ") ? l.slice(6) : l.slice(5)));
      if (dataLines.length === 0) continue;
      try {
        const parsed = JSON.parse(dataLines.join("\n"));
        if (parsed && typeof parsed === "object" && parsed.id === targetId) {
          return parsed;
        }
      } catch {
        // Ignore non-JSON SSE keepalives/frames
      }
    }
    return null;
  };
  const callRawMcp = async (id, method, params) => {
    const resp = await fetch(mcpUrl, {
      method: "POST",
      signal: AbortSignal.timeout(30_000),
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        ...(cliToken ? { authorization: `Bearer ${cliToken}` } : {}),
        ...(mcpSessionId ? { "mcp-session-id": mcpSessionId } : {}),
      },
      body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
    });
    const sidHeader = resp.headers.get("mcp-session-id");
    if (sidHeader) mcpSessionId = sidHeader;
    if (!resp.ok) {
      throw new Error(`Upstream MCP HTTP ${resp.status} for ${method}`);
    }
    const text = await resp.text();
    const contentType = resp.headers.get("content-type") ?? "";
    if (contentType.includes("text/event-stream")) {
      return parseSseMessageForId(text, id);
    }
    return JSON.parse(text);
  };

  await callRawMcp(1, "initialize", {
    protocolVersion: "2024-11-05",
    capabilities: {},
    clientInfo: { name: "jlceda-typed-mcp-ws-smoke", version: "0.1.0" },
  });

  try {
    const regResp = await callRawMcp(2, "tools/call", {
      name: "lceda-pro.call",
      arguments: {
        path: "invoke",
        input: {
          session: sid,
          extUuid,
          fn: "run",
          code: `
            const id = "jlceda-typed-mcp-smoke-ws";
            await eda.sys_WebSocket.register(
              id,
              __CLI__.args.url,
              async (event) => {
                let msg;
                try { msg = JSON.parse(String(event.data)); } catch { return; }
                if (msg.type !== "invoke" || typeof msg.id !== "string") return;
                try {
                  let data = null;
                  if (msg.namespace === "sys_Environment" && msg.method === "getEditorCurrentVersion") {
                    data = await eda.sys_Environment.getEditorCurrentVersion();
                  } else if (msg.namespace === "dmt_Project" && msg.method === "getCurrentProjectInfo") {
                    data = await eda.dmt_Project.getCurrentProjectInfo();
                  } else if (msg.namespace === "pcb_Layer" && msg.method === "getAllLayers") {
                    data = await eda.pcb_Layer.getAllLayers();
                  } else {
                    throw new Error("unsupported:" + msg.namespace + "." + msg.method);
                  }
                  eda.sys_WebSocket.send(id, JSON.stringify({ type: "result", id: msg.id, ok: true, data }));
                } catch (err) {
                  eda.sys_WebSocket.send(id, JSON.stringify({ type: "result", id: msg.id, ok: false, error: { code: "execution_error", message: String(err) } }));
                }
              },
              () => eda.sys_WebSocket.send(id, JSON.stringify({ type: "auth", token: __CLI__.args.tok, environment: { isWeb: false, hasFileSystem: true, editorVersion: "unknown" } })),
            );
            return true;
          `,
          args: { url: bridge.url, tok: bridgeToken },
        },
      },
    });
    const regText = regResp?.result?.content?.[0]?.text;
    let regBody;
    try {
      regBody = typeof regText === "string" ? JSON.parse(regText) : undefined;
    } catch {
      regBody = undefined;
    }
    const regFailed = !regResp || Boolean(regResp.error || regResp.result?.isError || regBody?.ok === false);
    check(
      "ext.ws.register_rpc",
      !regFailed,
      regFailed ? JSON.stringify(regResp?.error ?? regBody?.error ?? regText ?? regResp ?? "empty_response") : "ok",
    );

    let connected = false;
    for (let i = 0; i < 16; i++) {
      await new Promise((r) => setTimeout(r, 500));
      const p = await extAdapter.invokeEda("sys_Environment", "getEditorCurrentVersion", { params: [] }, { timeoutMs: 2_000 });
      if (p.ok) {
        connected = true;
        check("ext.ws.env_version", true, JSON.stringify(p.data));
        break;
      }
    }
    if (!connected) {
      const reasons = auditLines
        .map((l) => {
          try {
            const e = JSON.parse(l);
            return e.reason ? `${e.event}:${e.reason}` : e.event;
          } catch {
            return "";
          }
        })
        .filter((s) => s.startsWith("auth_deny") || s.startsWith("adapter_error"));
      check("ext.ws.connected", false, reasons.length > 0 ? `handshake timeout (${reasons.join(",")})` : "handshake timeout");
    } else {
      check("ext.ws.connected", true, "ok");
    }

    if (connected) {
      const extCtx = { capabilities: extCaps, adapter: extAdapter, audit, allowedHostDirs: [] };
      const p = JSON.parse((await executeToolDef(ALL_TOOLS.find((t) => t.name === "eda_project_read"), { action: "project" }, extCtx)).content[0].text);
      check("ext.eda_project_read(project)", p.ok === true, p.data?.friendlyName);
      const cliOnly = await extAdapter.callCli("session.list", {});
      check("ext.cli_only_inactive", !cliOnly.ok && cliOnly.code === "cli_only_in_ext_mode", cliOnly.code);
      const orderDeny = await extAdapter.invokeEda("pcb_ManufactureData", "placePcbOrder", { params: [] });
      check("ext.commerce_order_denied", !orderDeny.ok, orderDeny.code);
    }
  } finally {
    if (allowedExternal) {
      await callRawMcp(3, "tools/call", {
        name: "lceda-pro.call",
        arguments: { path: "invoke", input: { session: sid, extUuid, fn: "run", code: `eda.sys_WebSocket.close("jlceda-typed-mcp-smoke-ws", 1000, "done"); return true;` } },
      }).catch(() => {});
    }
  }
} finally {
  let cleanupFailed = false;
  if (sid && allowedExternal) {
    const rev = await cliAdapter.callCli("extension.set-status", { session: sid, uuid: extUuid, statusName: "isAllowExternalInteractions", status: false }).catch(() => ({ ok: false }));
    if (!rev.ok) {
      cleanupFailed = true;
      console.error("WARNING: Failed to revoke isAllowExternalInteractions on test extension");
    }
  }
  if (sid && enabled) {
    const dis = await cliAdapter.callCli("extension.set-status", { session: sid, uuid: extUuid, statusName: "isEnable", status: false }).catch(() => ({ ok: false }));
    if (!dis.ok) {
      cleanupFailed = true;
      console.error("WARNING: Failed to disable test extension");
    }
  }
  if (installed && sid) {
    const un = await cliAdapter.callCli("extension.uninstall", { session: sid, uuid: extUuid }).catch(() => ({ ok: false }));
    if (!un.ok) {
      cleanupFailed = true;
      console.error("WARNING: Failed to uninstall test extension");
    }
  }
  await extAdapter?.close().catch(() => {});
  await bridge?.close().catch(() => {});
  await cliAdapter.close().catch(() => {});
  const leaked = auditLines.some((l) => (cliToken && l.includes(cliToken)) || l.includes(bridgeToken));
  console.log(`\n=== EXT WS SMOKE: ${results.filter((r) => r.ok).length}/${results.length} PASS, TOKEN_LEAKED=${leaked}, CLEANUP_FAILED=${cleanupFailed} ===`);
  if (results.some((r) => !r.ok) || leaked || cleanupFailed) process.exitCode = 1;
}

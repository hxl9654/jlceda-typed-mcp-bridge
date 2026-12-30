import { WebSocket } from "ws";
import { describe, expect, it } from "vitest";
import { resolveCapabilities } from "@jlceda-typed-mcp/core";
import { AuditLogger } from "../src/audit.js";
import { ExtAdapter, WsExtBridgeServer } from "../src/adapters/ext-adapter.js";
import { DEFAULT_EXT_BRIDGE_ALLOWED_ORIGINS, loadServerConfig } from "../src/config.js";
import { ALL_TOOLS, executeToolDef } from "../src/tools/index.js";

describe("ExtAdapter & WsExtBridgeServer", () => {
  it("refuses non-loopback bridge host and missing token", () => {
    expect(() =>
      loadServerConfig(["--adapter", "ext", "--ext-host", "0.0.0.0"], { JLCEDA_EXT_BRIDGE_TOKEN: "tok" }),
    ).toThrow(/non-loopback/);

    expect(() =>
      loadServerConfig(["--adapter", "ext"], {}),
    ).toThrow(/auth token/);
  });

  it("authenticates first-message handshake, rejects bad token, disables CLI-only surfaces, and handles commitUnknown", async () => {
    const token = "ext-bridge-secret-12345";
    const bridge = await WsExtBridgeServer.start({ host: "127.0.0.1", port: 0, token, authTimeoutMs: 2_000 });
    const capabilities = resolveCapabilities("standard", {}, "ext");
    const auditLines: string[] = [];
    const audit = new AuditLogger({ auditSink: { writeLine: (l) => auditLines.push(l) } });
    const adapter = new ExtAdapter({ capabilities, audit, transport: bridge, requestTimeoutMs: 1_500 });

    try {
      // 1. CLI-only meta-tool & subcommand cleanly inactive in ext mode
      expect(await adapter.callMetaTool("lceda-pro.help")).toMatchObject({ ok: false, code: "cli_only_in_ext_mode" });
      expect(await adapter.callCli("session.list")).toMatchObject({ ok: false, code: "cli_only_in_ext_mode" });

      // 2. Wrong auth token gets closed with 4401
      const badWs = new WebSocket(bridge.url);
      const badCloseCode = await new Promise<number>((resolve) => {
        badWs.once("open", () => badWs.send(JSON.stringify({ type: "auth", token: "wrong" })));
        badWs.once("close", (code) => resolve(code));
      });
      expect(badCloseCode).toBe(4401);

      // 3. Valid client connects, completes auth_ok, and serves invoke requests
      const goodWs = new WebSocket(bridge.url);
      let dropOnNextInvoke = false;
      await new Promise<void>((resolve, reject) => {
        goodWs.once("error", reject);
        goodWs.once("open", () => {
          goodWs.send(
            JSON.stringify({
              type: "auth",
              token,
              environment: { isWeb: true, hasFileSystem: false, editorVersion: "4.1.148" },
            }),
          );
        });
        goodWs.on("message", (raw) => {
          const msg = JSON.parse(String(raw)) as Record<string, unknown>;
          if (msg.type === "auth_ok") {
            resolve();
            return;
          }
          if (msg.type === "invoke") {
            if (dropOnNextInvoke) {
              goodWs.close();
              return;
            }
            goodWs.send(
              JSON.stringify({
                type: "result",
                id: msg.id,
                ok: true,
                data: { via: "ext", ns: msg.namespace, method: msg.method },
              }),
            );
          }
        });
      });

      // Normal read works (including our fixed pcb_Net.getNetlist!)
      const pcbReadTool = ALL_TOOLS.find((t) => t.name === "eda_pcb_read")!;
      const netRes = await executeToolDef(
        pcbReadTool,
        { action: "netlist" },
        { capabilities, adapter, audit, allowedHostDirs: [] },
      );
      expect(netRes.isError).toBeUndefined();
      expect(JSON.parse(netRes.content[0]!.text)).toMatchObject({
        ok: true,
        data: { via: "ext", ns: "pcb_Net", method: "getNetlist" },
      });

      // Browser environment refuses sys_FileSystem calls with clear guidance
      const fsCaps = resolveCapabilities("review", { "host.fs_write_allowlist": true }, "ext");
      const fsAdapter = new ExtAdapter({ capabilities: fsCaps, audit, transport: bridge });
      const fsDeny = await fsAdapter.invokeEda("sys_FileSystem", "saveFileToFileSystem", {});
      expect(fsDeny).toMatchObject({ ok: false, message: expect.stringContaining("eda_export_read") });

      // Disconnect during mutating call triggers commitUnknown=true
      dropOnNextInvoke = true;
      const mutRes = await adapter.invokeEda("pcb_Document", "save", { params: [] }, { mutating: true });
      expect(mutRes).toMatchObject({ ok: false, commitUnknown: true, readbackRequired: true });
      expect(auditLines.every((l) => !l.includes(token))).toBe(true);
    } finally {
      await adapter.close();
    }
  });

  it("handles unauthenticated JSON null without crashing and resets envInfo on reconnect", async () => {
    const token = "ext-bridge-null-test";
    const auditLines: string[] = [];
    const audit = new AuditLogger({ auditSink: { writeLine: (l) => auditLines.push(l) } });
    const bridge = await WsExtBridgeServer.start({ host: "127.0.0.1", port: 0, token, authTimeoutMs: 2_000, audit });

    try {
      // Unauth JSON null must close cleanly with 4400 instead of throwing TypeError
      const nullWs = new WebSocket(bridge.url);
      const nullClose = await new Promise<number>((resolve) => {
        nullWs.once("open", () => nullWs.send("null"));
        nullWs.once("close", (code) => resolve(code));
      });
      expect(nullClose).toBe(4400);

      // First authenticated socket sets environment
      const ws1 = new WebSocket(bridge.url);
      await new Promise<void>((resolve, reject) => {
        ws1.once("error", reject);
        ws1.once("open", () => ws1.send(JSON.stringify({ type: "auth", token, environment: { isWeb: true, hasFileSystem: false } })));
        ws1.once("message", () => resolve());
      });
      expect(bridge.environment?.isWeb).toBe(true);

      // Replacement socket without environment resets envInfo and rejects pending RPC
      const pendingPromise = bridge.invoke({
        type: "invoke",
        id: "p1",
        namespace: "pcb_Net",
        method: "getNetlist",
        args: {},
        timeoutMs: 2_000,
      });
      // Attach rejection expectation immediately so replacement during handshake does not emit UnhandledRejection.
      const pendingCheck = expect(pendingPromise).rejects.toThrow(/replaced/);
      const ws2 = new WebSocket(bridge.url);
      await new Promise<void>((resolve, reject) => {
        ws2.once("error", reject);
        ws2.once("open", () => ws2.send(JSON.stringify({ type: "auth", token })));
        ws2.once("message", () => resolve());
      });
      await pendingCheck;
      expect(bridge.environment).toBeUndefined();
      ws2.close();
    } finally {
      await bridge.close();
    }
  });

  it("handles >8 unauth sockets without crashing, rejects oversized preauth frames, and validates result envelopes", async () => {
    const token = "ext-bridge-dos-test-1234";
    const bridge = await WsExtBridgeServer.start({ host: "127.0.0.1", port: 0, token, authTimeoutMs: 2_000 });
    const adapter = new ExtAdapter({
      capabilities: resolveCapabilities("standard", {}, "ext"),
      audit: new AuditLogger(),
      transport: bridge,
      requestTimeoutMs: 2_000,
    });
    const sockets: WebSocket[] = [];
    try {
      // Open 8 unauthenticated sockets to fill slots, then 9th must get 4429 cleanly
      for (let i = 0; i < 8; i++) {
        const ws = new WebSocket(bridge.url);
        sockets.push(ws);
        await new Promise<void>((resolve) => ws.once("open", () => resolve()));
      }
      const ws9 = new WebSocket(bridge.url);
      const code9 = await new Promise<number>((resolve) => ws9.once("close", resolve));
      expect(code9).toBe(4429);

      for (const ws of sockets) ws.close();
      await new Promise((r) => setTimeout(r, 100));

      // Oversized preauth message closed with 1009
      const bigWs = new WebSocket(bridge.url);
      const bigCode = await new Promise<number>((resolve) => {
        bigWs.once("open", () => bigWs.send(JSON.stringify({ type: "auth", token: "x".repeat(20_000) })));
        bigWs.once("close", resolve);
      });
      expect(bigCode).toBe(1009);

      // Authenticated socket returning non-boolean `ok` must reject instead of returning ok:true
      const badResWs = new WebSocket(bridge.url);
      await new Promise<void>((resolve, reject) => {
        badResWs.once("error", reject);
        badResWs.once("open", () => badResWs.send(JSON.stringify({ type: "auth", token })));
        badResWs.on("message", (raw) => {
          const msg = JSON.parse(String(raw)) as Record<string, unknown>;
          if (msg.type === "auth_ok") {
            resolve();
            return;
          }
          if (msg.type === "invoke") {
            badResWs.send(JSON.stringify({ type: "result", id: msg.id, ok: "false", error: { code: 123, message: "bad" } }));
          }
        });
      });
      const res = await adapter.invokeEda("dmt_Project", "getCurrentProjectInfo", { params: [] });
      expect(res.ok).toBe(false);
      badResWs.close();
    } finally {
      for (const ws of sockets) {
        if (ws.readyState !== WebSocket.CLOSED) ws.terminate();
      }
      await adapter.close();
    }
  });

  it("defaults extAllowedOrigins to https://pro.lceda.cn and validates config entries strictly", async () => {
    const fs = await import("node:fs");
    const os = await import("node:os");
    const path = await import("node:path");
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "jlceda-ext-origin-"));
    try {
      const cfgPath = path.join(dir, "cfg.json");
      const baseCfg = {
        adapter: {
          type: "ext",
          extToken: "ext-bridge-secret-12345",
        },
      };
      fs.writeFileSync(cfgPath, JSON.stringify(baseCfg), "utf8");
      expect(Object.isFrozen(DEFAULT_EXT_BRIDGE_ALLOWED_ORIGINS)).toBe(true);
      expect(loadServerConfig(["--config", cfgPath], {}).adapter.extAllowedOrigins).toEqual(["https://pro.lceda.cn"]);

      for (const bad of [
        "https://*.lceda.cn",
        "https://pro.lceda.cn/path",
        "https://pro.lceda.cn?a=1",
        "https://pro.lceda.cn\\",
        "file://",
      ]) {
        fs.writeFileSync(
          cfgPath,
          JSON.stringify({ adapter: { ...baseCfg.adapter, extAllowedOrigins: [bad] } }),
          "utf8",
        );
        expect(() => loadServerConfig(["--config", cfgPath], {})).toThrow(/extAllowedOrigins/);
      }

      fs.writeFileSync(
        cfgPath,
        JSON.stringify({ adapter: { ...baseCfg.adapter, extAllowedOrigins: ["https://pro.easyeda.com"] } }),
        "utf8",
      );
      expect(loadServerConfig(["--config", cfgPath], {}).adapter.extAllowedOrigins).toEqual(["https://pro.easyeda.com"]);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("enforces loopback Host and exact Origin allowlist in verifyClient", async () => {
    const token = "ext-bridge-verify-client-12";
    const auditLines: string[] = [];
    const audit = new AuditLogger({ auditSink: { writeLine: (l) => auditLines.push(l) } });
    const bridge = await WsExtBridgeServer.start({ host: "127.0.0.1", port: 0, token, authTimeoutMs: 2_000, audit });

    const attempt = (target: WsExtBridgeServer, headers: Record<string, string>) =>
      new Promise<number>((resolve, reject) => {
        const ws = new WebSocket(target.url, { headers });
        ws.once("open", () => {
          ws.close();
          resolve(101);
        });
        ws.once("unexpected-response", (_req, res) => {
          res.resume();
          resolve(res.statusCode ?? 0);
        });
        ws.once("error", reject);
      });

    try {
      // Default rejects forged Host, arbitrary external origins, scheme/subdomain confusion, and non-http schemes
      expect(await attempt(bridge, { Host: "evil.example" })).toBe(403);
      expect(await attempt(bridge, { Origin: "https://evil.example" })).toBe(403);
      expect(await attempt(bridge, { Origin: "http://pro.lceda.cn" })).toBe(403);
      expect(await attempt(bridge, { Origin: "https://pro.lceda.cn.evil.example" })).toBe(403);
      expect(await attempt(bridge, { Origin: "https://pro.lceda.cn:8443" })).toBe(403);
      expect(await attempt(bridge, { Origin: "ftp://127.0.0.1" })).toBe(403);
      // Default allows JLCEDA Pro desktop Electron Origin
      expect(await attempt(bridge, { Origin: "https://pro.lceda.cn" })).toBe(101);
      expect(auditLines.some((l) => l.includes("disallowed_host_or_origin"))).toBe(true);

      // Explicit empty allowlist restricts to loopback/missing Origin only
      const strictBridge = await WsExtBridgeServer.start({
        host: "127.0.0.1",
        port: 0,
        token,
        allowedOrigins: [],
        authTimeoutMs: 2_000,
      });
      try {
        expect(await attempt(strictBridge, { Origin: "https://pro.lceda.cn" })).toBe(403);
        expect(await attempt(strictBridge, { Origin: "http://127.0.0.1:8080" })).toBe(101);
      } finally {
        await strictBridge.close();
      }

      // Custom exact Origin replaces default
      const intlBridge = await WsExtBridgeServer.start({
        host: "127.0.0.1",
        port: 0,
        token,
        allowedOrigins: ["https://pro.easyeda.com"],
        authTimeoutMs: 2_000,
      });
      try {
        expect(await attempt(intlBridge, { Origin: "https://pro.easyeda.com" })).toBe(101);
        expect(await attempt(intlBridge, { Origin: "https://pro.lceda.cn" })).toBe(403);
      } finally {
        await intlBridge.close();
      }

      // Rejects invalid wildcard/path/non-http entries programmatically
      await expect(
        WsExtBridgeServer.start({
          host: "127.0.0.1",
          port: 0,
          token,
          allowedOrigins: ["https://*.lceda.cn"],
        }),
      ).rejects.toThrow(/Invalid \.eext bridge allowed origin/);
      await expect(
        WsExtBridgeServer.start({
          host: "127.0.0.1",
          port: 0,
          token,
          allowedOrigins: ["https://pro.lceda.cn/app"],
        }),
      ).rejects.toThrow(/Invalid \.eext bridge allowed origin/);
    } finally {
      await bridge.close();
    }
  });
});

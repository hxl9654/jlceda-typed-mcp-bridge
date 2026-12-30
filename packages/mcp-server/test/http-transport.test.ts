import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { describe, expect, it } from "vitest";
import { resolveCapabilities } from "@jlceda-typed-mcp/core";
import { AuditLogger } from "../src/audit.js";
import { CliAdapter, type McpToolCaller } from "../src/adapters/cli-adapter.js";
import { loadServerConfig } from "../src/config.js";
import { startHttpServer } from "../src/server.js";

describe("HTTP config & transport security", () => {
  it("refuses non-loopback bind hosts and unauthenticated HTTP startup", () => {
    expect(() =>
      loadServerConfig(["--transport", "http", "--host", "0.0.0.0"], { JLCEDA_TYPED_MCP_TOKEN: "tok-123" }),
    ).toThrow(/non-loopback/);

    expect(() =>
      loadServerConfig(["--transport", "http", "--host", "127.0.0.1"], {}),
    ).toThrow(/auth token \(Bearer\)/);

    expect(() =>
      loadServerConfig(["--cli-mcp-url", "http://192.0.2.10:63030/mcp"], {}),
    ).toThrow(/non-loopback upstream/);

    // Error message must not leak URL credentials or query tokens
    let thrownMsg = "";
    try {
      loadServerConfig(["--cli-mcp-url", "http://user:pass123@192.0.2.10:63030/mcp?token=qtok999"], {});
    } catch (err) {
      thrownMsg = err instanceof Error ? err.message : String(err);
    }
    expect(thrownMsg).not.toContain("pass123");
    expect(thrownMsg).not.toContain("qtok999");

    // Non-http(s) loopback URL must be rejected
    expect(() =>
      loadServerConfig(["--cli-mcp-url", "file://localhost/etc/passwd"], {}),
    ).toThrow(/http: or https:/);

    // Short token rejected
    expect(() =>
      loadServerConfig(["--transport", "http", "--host", "127.0.0.1"], { JLCEDA_TYPED_MCP_TOKEN: "short" }),
    ).toThrow(/at least 16 characters/);

    // Non-numeric port flag rejected
    expect(() =>
      loadServerConfig(["--port", " "], {}),
    ).toThrow(/Invalid --port/);
  });

  it("supports IPv6 loopback [::1] and rejects malformed Host/Origin headers", async () => {
    const token = "ipv6-test-token-456";
    const audit = new AuditLogger();
    const fakeCaller: McpToolCaller = {
      async callTool() {
        return { content: [{ type: "text", text: JSON.stringify({ ok: true, data: {} }) }] };
      },
      async close() {},
    };
    const config = loadServerConfig(
      ["--transport", "http", "--host", "::1", "--port", "0", "--preset", "review"],
      { JLCEDA_TYPED_MCP_TOKEN: token },
    );
    const capabilities = resolveCapabilities(config.preset, config.overrides, "cli");
    const adapter = new CliAdapter({ capabilities, audit, caller: fakeCaller });
    const running = await startHttpServer(config, { capabilities, adapter, audit, allowedHostDirs: [] });
    try {
      expect(running.url).toContain("[::1]");
      const resp = await fetch(running.url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${token}`,
          origin: "ftp://127.0.0.1",
        },
        body: "{}",
      });
      expect(resp.status).toBe(403);
    } finally {
      await running.close();
      await adapter.close();
    }
  });

  it("enforces mandatory Bearer auth, Host/Origin checks, and secret-free audit logs", async () => {
    const secretToken = "test-bearer-secret-987654";
    const auditLines: string[] = [];
    const audit = new AuditLogger({ auditSink: { writeLine: (l) => auditLines.push(l) } });

    const fakeCaller: McpToolCaller = {
      async callTool(name, args) {
        return {
          content: [{ type: "text", text: JSON.stringify({ ok: true, data: { name, path: args.path } }) }],
        };
      },
      async close() {},
    };

    const config = loadServerConfig(
      ["--transport", "http", "--host", "127.0.0.1", "--port", "0", "--preset", "review"],
      { JLCEDA_TYPED_MCP_TOKEN: secretToken },
    );
    const capabilities = resolveCapabilities(config.preset, config.overrides, "cli");
    const adapter = new CliAdapter({ capabilities, audit, caller: fakeCaller });

    const running = await startHttpServer(config, {
      capabilities,
      adapter,
      audit,
      allowedHostDirs: [],
    });

    try {
      // Missing auth -> 401
      const noAuth = await fetch(running.url, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
      expect(noAuth.status).toBe(401);

      // Wrong auth -> 401
      const badAuth = await fetch(running.url, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: "Bearer wrong-token" },
        body: "{}",
      });
      expect(badAuth.status).toBe(401);

      // Wrong Origin -> 403
      const badOrigin = await fetch(running.url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${secretToken}`,
          origin: "https://evil.example",
        },
        body: "{}",
      });
      expect(badOrigin.status).toBe(403);

      // GET -> 405
      const getResp = await fetch(running.url, {
        method: "GET",
        headers: { authorization: `Bearer ${secretToken}` },
      });
      expect(getResp.status).toBe(405);

      // Wrong path -> 404
      const notFound = await fetch(`http://127.0.0.1:${running.port}/other`, {
        method: "POST",
        headers: { authorization: `Bearer ${secretToken}` },
      });
      expect(notFound.status).toBe(404);

      // Valid MCP client session over Streamable HTTP
      const client = new Client({ name: "http-test-client", version: "0.0.1" });
      const transport = new StreamableHTTPClientTransport(new URL(running.url), {
        requestInit: { headers: { Authorization: `Bearer ${secretToken}` } },
      });
      await client.connect(transport);
      const list = await client.listTools();
      expect(list.tools.map((t) => t.name)).toContain("eda_docs");
      expect(list.tools.map((t) => t.name)).not.toContain("eda_pcb_doc_edit");

      const callRes = await client.callTool({ name: "eda_docs", arguments: { action: "help", path: "doc.api" } });
      expect(callRes.isError).toBeUndefined();
      await client.close();

      // Verify secret token never appears in any audit line
      expect(auditLines.length).toBeGreaterThan(0);
      for (const line of auditLines) {
        expect(line).not.toContain(secretToken);
        expect(line).not.toContain("wrong-token");
      }
    } finally {
      await running.close();
      await adapter.close();
    }
  });

  it("returns 413 for oversized body, 400 for invalid JSON/malformed URL, and 403 for forged Host headers", async () => {
    const http = await import("node:http");
    const token = "http-edge-test-token-1234";
    const audit = new AuditLogger();
    const fakeCaller: McpToolCaller = {
      async callTool() {
        return { content: [{ type: "text", text: JSON.stringify({ ok: true, data: {} }) }] };
      },
      async close() {},
    };
    const config = loadServerConfig(
      ["--transport", "http", "--host", "127.0.0.1", "--port", "0", "--preset", "review"],
      { JLCEDA_TYPED_MCP_TOKEN: token },
    );
    const capabilities = resolveCapabilities(config.preset, config.overrides, "cli");
    const adapter = new CliAdapter({ capabilities, audit, caller: fakeCaller });
    const running = await startHttpServer(config, { capabilities, adapter, audit, allowedHostDirs: [] });

    const rawRequest = (pathValue: string, headers: Record<string, string>, body?: string | Buffer) =>
      new Promise<{ status: number; body: string }>((resolve, reject) => {
        const req = http.request(
          { hostname: "127.0.0.1", port: running.port, path: pathValue, method: "POST", headers },
          (res) => {
            const chunks: Buffer[] = [];
            res.on("data", (c: Buffer) => chunks.push(c));
            res.on("end", () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString("utf8") }));
          },
        );
        req.on("error", reject);
        if (body !== undefined) req.write(body);
        req.end();
      });

    try {
      // Forged / malformed Host headers -> 403
      for (const badHost of ["evil.example", "[127.0.0.1]", "127.0.0.1:0", "127.0.0.1:99999"]) {
        const r = await rawRequest("/mcp", {
          Host: badHost,
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        }, "{}");
        expect(r.status, `Host=${badHost}`).toBe(403);
      }

      // HTTP MCP server must remain strictly loopback-only and must NOT inherit .eext desktop Origin exceptions
      const desktopOrigin = await rawRequest("/mcp", {
        Host: `127.0.0.1:${running.port}`,
        Origin: "https://pro.lceda.cn",
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      }, "{}");
      expect(desktopOrigin.status).toBe(403);

      // Malformed request URL -> 400
      const badUrl = await rawRequest("http://[::1", {
        Host: `127.0.0.1:${running.port}`,
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      }, "{}");
      expect(badUrl.status).toBe(400);

      // Invalid JSON body -> 400
      const badJson = await rawRequest("/mcp", {
        Host: `127.0.0.1:${running.port}`,
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      }, "{not-json");
      expect(badJson.status).toBe(400);

      // Oversized body (>16 MiB) -> clean HTTP 413
      const huge = Buffer.alloc(16 * 1024 * 1024 + 1024, 0x61);
      const tooLarge = await rawRequest("/mcp", {
        Host: `127.0.0.1:${running.port}`,
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      }, huge);
      expect(tooLarge.status).toBe(413);
    } finally {
      await running.close();
      await adapter.close();
    }
  });
});

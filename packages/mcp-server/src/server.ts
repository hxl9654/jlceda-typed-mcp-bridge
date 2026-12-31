#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import { pathToFileURL } from "node:url";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { MAX_TRANSPORT_BODY_BYTES, resolveCapabilities, type CapabilityState } from "@jlceda-typed-mcp/core";
import type { EdaAdapter } from "./adapters/adapter.js";
import { CliAdapter } from "./adapters/cli-adapter.js";
import { ExtAdapter, WsExtBridgeServer } from "./adapters/ext-adapter.js";
import { AuditLogger, redactString } from "./audit.js";
import {
  isAllowedLoopbackHostHeader,
  isAllowedLoopbackOriginHeader,
  isLoopbackHost,
  loadServerConfig,
  type ServerConfig,
} from "./config.js";
import { executeToolDef, getEnabledTools, type ToolRuntimeContext } from "./tools/index.js";

export const SERVER_NAME = "jlceda-typed-mcp";
export const SERVER_VERSION = "0.1.1";

export interface CreateServerDeps {
  readonly capabilities: CapabilityState;
  readonly adapter: EdaAdapter;
  readonly audit: AuditLogger;
  readonly allowedHostDirs: readonly string[];
  readonly allowedWriteExtensions?: readonly string[];
}

export function createMcpServer(deps: CreateServerDeps): McpServer {
  const server = new McpServer(
    {
      name: SERVER_NAME,
      version: SERVER_VERSION,
    },
    {
      capabilities: {
        tools: {},
      },
    },
  );

  const ctx: ToolRuntimeContext = {
    capabilities: deps.capabilities,
    adapter: deps.adapter,
    audit: deps.audit,
    allowedHostDirs: deps.allowedHostDirs,
    ...(deps.allowedWriteExtensions ? { allowedWriteExtensions: deps.allowedWriteExtensions } : {}),
  };

  const enabledTools = getEnabledTools(deps.capabilities);
  if (enabledTools.length === 0) {
    // Ensure `strict` preset (0 enabled tools) still answers tools/list with [] instead of -32601.
    server.server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: [] }));
    server.server.setRequestHandler(CallToolRequestSchema, async (req) => {
      deps.audit.log({
        event: "policy_deny",
        tool: req.params.name,
        outcome: "denied",
        reason: "strict_preset_all_disabled",
      });
      return {
        isError: true,
        content: [
          {
            type: "text" as const,
            text: JSON.stringify({
              ok: false,
              code: "capability_disabled",
              message: `Server policy denied tool "${req.params.name}": disabled (strict preset: no capabilities enabled).`,
              details: { deniedBy: "server" },
            }),
          },
        ],
      };
    });
    return server;
  }

  for (const def of enabledTools) {
    server.registerTool(
      def.name,
      {
        description: def.description,
        inputSchema: def.inputShape,
      },
      async (rawArgs) => executeToolDef(def, rawArgs as Record<string, unknown>, ctx),
    );
  }

  return server;
}

function constantTimeTokenMatch(headerValue: string | undefined, expectedToken: string): boolean {
  if (!headerValue) return false;
  const match = /^Bearer\s+(\S+)$/i.exec(headerValue.trim());
  if (!match || !match[1]) return false;
  const suppliedHash = crypto.createHash("sha256").update(match[1], "utf8").digest();
  const expectedHash = crypto.createHash("sha256").update(expectedToken, "utf8").digest();
  return crypto.timingSafeEqual(suppliedHash, expectedHash);
}

async function readJsonBody(
  req: IncomingMessage,
): Promise<{ ok: true; body: unknown } | { ok: false; status: number; message: string }> {
  return new Promise((resolve) => {
    let chunks: Buffer[] = [];
    let total = 0;
    let settled = false;
    let tooLarge = false;

    const finish = (res: { ok: true; body: unknown } | { ok: false; status: number; message: string }): void => {
      if (settled) return;
      settled = true;
      resolve(res);
    };

    req.on("data", (chunk: Buffer) => {
      if (tooLarge) return;
      total += chunk.length;
      if (total > MAX_TRANSPORT_BODY_BYTES) {
        tooLarge = true;
        chunks = [];
        // Let the response transmit 413 cleanly instead of resetting TCP mid-write.
        finish({ ok: false, status: 413, message: "Request body too large" });
        req.resume();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (settled) return;
      const raw = Buffer.concat(chunks).toString("utf8");
      if (!raw.trim()) {
        finish({ ok: true, body: undefined });
        return;
      }
      try {
        finish({ ok: true, body: JSON.parse(raw) as unknown });
      } catch {
        finish({ ok: false, status: 400, message: "Invalid JSON body" });
      }
    });
    req.on("error", () => {
      finish({ ok: false, status: 400, message: "Failed to read request body" });
    });
    req.on("close", () => {
      if (!req.complete) {
        finish({ ok: false, status: 400, message: "Request aborted" });
      }
    });
  });
}

function sendJson(res: ServerResponse, status: number, body: unknown, closeConn = false): void {
  const payload = JSON.stringify(body);
  const headers: Record<string, string | number> = {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(payload, "utf8"),
  };
  if (closeConn) {
    headers.connection = "close";
  }
  res.writeHead(status, headers);
  res.end(payload);
}

export interface RunningHttpServer {
  readonly server: http.Server;
  readonly url: string;
  readonly host: string;
  readonly port: number;
  close(): Promise<void>;
}

export async function startHttpServer(config: ServerConfig, deps: CreateServerDeps): Promise<RunningHttpServer> {
  if (!isLoopbackHost(config.http.host)) {
    throw new Error(`Refusing non-loopback HTTP bind host "${config.http.host}"`);
  }
  const token = config.http.token?.trim();
  if (!token) {
    throw new Error("HTTP server requires a non-empty Bearer token");
  }

  const endpointPath = config.http.path;
  const baseHostFormatted = config.http.host.includes(":") ? `[${config.http.host}]` : config.http.host;

  const httpServer = http.createServer(async (req, res) => {
    let reqUrl: URL;
    try {
      reqUrl = new URL(req.url ?? "/", `http://${baseHostFormatted}`);
    } catch {
      sendJson(res, 400, { error: "bad_request" });
      return;
    }
    if (reqUrl.pathname !== endpointPath) {
      sendJson(res, 404, { error: "not_found" });
      return;
    }

    if (!isAllowedLoopbackHostHeader(req.headers.host) || !isAllowedLoopbackOriginHeader(req.headers.origin)) {
      deps.audit.log({
        event: "auth_deny",
        outcome: "denied",
        reason: "disallowed_host_or_origin",
        meta: { path: reqUrl.pathname },
      });
      sendJson(res, 403, { error: "forbidden_host_or_origin" });
      return;
    }

    if (!constantTimeTokenMatch(req.headers.authorization, token)) {
      deps.audit.log({
        event: "auth_deny",
        outcome: "denied",
        reason: "invalid_or_missing_bearer_token",
        meta: { path: reqUrl.pathname },
      });
      res.setHeader("www-authenticate", 'Bearer realm="jlceda-typed-mcp"');
      sendJson(res, 401, { error: "unauthorized" });
      return;
    }

    if (req.method !== "POST") {
      res.setHeader("allow", "POST");
      sendJson(res, 405, { error: "method_not_allowed" });
      return;
    }

    const bodyRes = await readJsonBody(req);
    if (!bodyRes.ok) {
      sendJson(res, bodyRes.status, { error: bodyRes.message }, bodyRes.status === 413);
      if (bodyRes.status === 413) {
        res.once("finish", () => req.destroy());
      }
      return;
    }

    const mcpServer = createMcpServer(deps);
    const transport = new StreamableHTTPServerTransport({
      enableJsonResponse: true,
    });

    res.on("close", () => {
      void transport.close().catch(() => {});
      void mcpServer.close().catch(() => {});
    });

    try {
      await mcpServer.connect(transport);
      await transport.handleRequest(req, res, bodyRes.body);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      deps.audit.log({ event: "adapter_error", outcome: "error", reason: redactString(msg) });
      void transport.close().catch(() => {});
      void mcpServer.close().catch(() => {});
      if (!res.headersSent) {
        sendJson(res, 500, { error: "internal_error" });
      } else if (!res.writableEnded) {
        res.destroy();
      }
    }
  });

  await new Promise<void>((resolve, reject) => {
    httpServer.once("error", reject);
    httpServer.listen(config.http.port, config.http.host, () => {
      httpServer.off("error", reject);
      resolve();
    });
  });

  const addr = httpServer.address();
  const actualPort = typeof addr === "object" && addr ? addr.port : config.http.port;
  const hostFormatted = config.http.host.includes(":") ? `[${config.http.host}]` : config.http.host;

  return {
    server: httpServer,
    host: config.http.host,
    port: actualPort,
    url: `http://${hostFormatted}:${actualPort}${endpointPath}`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        httpServer.closeAllConnections?.();
        httpServer.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}

export async function startStdioServer(deps: CreateServerDeps): Promise<McpServer> {
  const mcpServer = createMcpServer(deps);
  const transport = new StdioServerTransport();
  await mcpServer.connect(transport);
  return mcpServer;
}

export async function runFromCli(argv: readonly string[] = process.argv.slice(2)): Promise<void> {
  const config = loadServerConfig(argv);
  const capabilities = resolveCapabilities(config.preset, config.overrides, config.adapter.type, {
    allowPreview: config.allowPreview,
  });
  const audit = new AuditLogger({
    ...(config.auditLogPath ? { auditLogPath: config.auditLogPath } : {}),
    ...(config.unknownHitLogPath ? { unknownHitLogPath: config.unknownHitLogPath } : {}),
  });

  let adapter: EdaAdapter;
  if (config.adapter.type === "ext") {
    const bridge = await WsExtBridgeServer.start({
      host: config.adapter.extHost,
      port: config.adapter.extPort,
      path: config.adapter.extPath,
      allowedOrigins: config.adapter.extAllowedOrigins,
      token: config.adapter.extToken!,
      audit,
    });
    process.stderr.write(`[${SERVER_NAME}] .eext WebSocket bridge listening on ${bridge.url}\n`);
    adapter = new ExtAdapter({
      capabilities,
      audit,
      transport: bridge,
      requestTimeoutMs: config.adapter.requestTimeoutMs,
    });
  } else {
    process.stderr.write(
      `[${SERVER_NAME}] Note: CLI mode does not listen on the .eext WebSocket bridge port; use --adapter ext for the editor plugin.\n`,
    );
    const connection =
      config.adapter.mode === "stdio"
        ? { mode: "stdio" as const, cliPath: config.adapter.cliPath }
        : {
            mode: "http" as const,
            mcpUrl: config.adapter.mcpUrl!,
            ...(config.adapter.upstreamToken ? { upstreamToken: config.adapter.upstreamToken } : {}),
          };

    if (config.adapter.mode === "http" && config.adapter.mcpUrl && config.adapter.upstreamToken) {
      try {
        const upstreamUrl = new URL(config.adapter.mcpUrl);
        if (upstreamUrl.protocol === "http:" && !isLoopbackHost(upstreamUrl.hostname)) {
          process.stderr.write(
            `[${SERVER_NAME}] WARNING: upstream MCP uses cleartext http:// to non-loopback host "${upstreamUrl.hostname}" with a Bearer token.\n`,
          );
        }
      } catch {
        // config validation handles invalid URLs
      }
    }

    adapter = new CliAdapter({
      capabilities,
      audit,
      allowNonUserSessions: config.adapter.allowNonUserSessions,
      requestTimeoutMs: config.adapter.requestTimeoutMs,
      sessionListTtlMs: config.adapter.sessionListTtlMs,
      connection,
    });
  }

  const deps: CreateServerDeps = {
    capabilities,
    adapter,
    audit,
    allowedHostDirs: config.allowedHostDirs,
    ...(config.allowedWriteExtensions ? { allowedWriteExtensions: config.allowedWriteExtensions } : {}),
  };

  let shuttingDown = false;
  const installShutdown = (closeServer: () => Promise<void>, hookStdinClose = false): void => {
    const shutdown = async (): Promise<void> => {
      if (shuttingDown) return;
      shuttingDown = true;
      let exitCode = 0;
      const forceTimer = setTimeout(() => process.exit(1), 5_000);
      forceTimer.unref?.();
      try {
        await closeServer();
      } catch {
        exitCode = 1;
      }
      try {
        await adapter.close();
      } catch {
        exitCode = 1;
      }
      clearTimeout(forceTimer);
      process.exit(exitCode);
    };
    process.once("SIGINT", () => void shutdown());
    process.once("SIGTERM", () => void shutdown());
    if (hookStdinClose) {
      process.stdin.once("close", () => void shutdown());
      process.stdin.once("end", () => void shutdown());
    }
  };

  try {
    if (config.transport === "http") {
      const running = await startHttpServer(config, deps);
      process.stderr.write(`[${SERVER_NAME}] Streamable HTTP listening on ${running.url} (preset=${config.preset})\n`);
      installShutdown(() => running.close(), false);
    } else {
      const mcpServer = await startStdioServer(deps);
      installShutdown(() => mcpServer.close(), true);
    }
  } catch (err) {
    await adapter.close().catch(() => {});
    throw err;
  }
}

function isDirectEntrypoint(): boolean {
  if (!process.argv[1]) return false;
  try {
    const realEntry = fs.realpathSync(process.argv[1]);
    return import.meta.url === pathToFileURL(realEntry).href;
  } catch {
    return import.meta.url === pathToFileURL(process.argv[1]).href;
  }
}

if (isDirectEntrypoint()) {
  runFromCli().catch((err: unknown) => {
    const msg = err instanceof Error ? err.message : String(err);
    process.stderr.write(`[${SERVER_NAME}] fatal: ${redactString(msg)}\n`);
    process.exit(1);
  });
}

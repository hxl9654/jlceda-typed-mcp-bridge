import crypto from "node:crypto";
import { WebSocket, WebSocketServer } from "ws";
import {
  CAPABILITY_REGISTRY,
  MAX_TRANSPORT_BODY_BYTES,
  evaluateSurface,
  isCapabilityEnabled,
  type CapabilityState,
  type CommitUnknownResult,
} from "@jlceda-typed-mcp/core";
import { STATIC_EDA_STUBS } from "./stubs.js";
import type { AuditLogger } from "../audit.js";
import {
  DEFAULT_EXT_BRIDGE_ALLOWED_ORIGINS,
  isAllowedExtBridgeOriginHeader,
  isAllowedLoopbackHostHeader,
  isLoopbackHost,
  isValidEndpointPath,
  normalizeExactOrigin,
} from "../config.js";
import type { AdapterCallOptions, AdapterResult, EdaAdapter } from "./adapter.js";

const MAX_PREAUTH_PAYLOAD_BYTES = 16 * 1024;
const MAX_UNAUTH_SOCKETS = 8;

export interface ExtEnvironmentInfo {
  readonly isWeb: boolean;
  readonly hasFileSystem: boolean;
  readonly editorVersion?: string;
}

export interface ExtInvokeRequest {
  readonly type: "invoke";
  readonly id: string;
  readonly namespace: string;
  readonly method: string;
  readonly args: Record<string, unknown>;
  readonly timeoutMs: number;
}

export interface ExtInvokeResponse {
  readonly type: "result";
  readonly id: string;
  readonly ok: boolean;
  readonly data?: unknown;
  readonly error?: { readonly code: string; readonly message: string };
}

export interface ExtRpcTransport {
  readonly environment?: ExtEnvironmentInfo | undefined;
  invoke(req: ExtInvokeRequest): Promise<ExtInvokeResponse>;
  close(): Promise<void>;
}

class BridgeDisconnectError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BridgeDisconnectError";
  }
}

function constantTimeMatch(supplied: string, expected: string): boolean {
  const a = crypto.createHash("sha256").update(supplied, "utf8").digest();
  const b = crypto.createHash("sha256").update(expected, "utf8").digest();
  return crypto.timingSafeEqual(a, b);
}

function isDisconnectError(err: unknown): boolean {
  if (err instanceof BridgeDisconnectError) return true;
  if (!(err instanceof Error)) return false;
  const code = String((err as NodeJS.ErrnoException).code ?? "").toLowerCase();
  if (code === "econnreset" || code === "epipe" || code === "etimedout" || code === "econnaborted") {
    return true;
  }
  const text = `${err.name} ${err.message}`.toLowerCase();
  return (
    text.includes("timeout") ||
    text.includes("timed out") ||
    text.includes("disconnect") ||
    text.includes("closed") ||
    text.includes("not connected") ||
    text.includes("not open") ||
    text.includes("replaced") ||
    text.includes("shutting down") ||
    text.includes("econnreset") ||
    text.includes("epipe")
  );
}

function rawByteLength(raw: unknown): number {
  if (Buffer.isBuffer(raw)) return raw.byteLength;
  if (Array.isArray(raw)) {
    return raw.reduce((sum, part) => sum + (Buffer.isBuffer(part) ? part.byteLength : 0), 0);
  }
  if (raw instanceof ArrayBuffer) return raw.byteLength;
  return Buffer.byteLength(String(raw), "utf8");
}

function parseValidatedResult(msg: Record<string, unknown>): ExtInvokeResponse | { protocolError: string } {
  if (typeof msg.ok !== "boolean") {
    return { protocolError: "Extension result missing boolean 'ok' field" };
  }
  if (msg.ok) {
    return { type: "result", id: String(msg.id), ok: true, data: msg.data };
  }
  if (typeof msg.error === "string") {
    return { type: "result", id: String(msg.id), ok: false, error: { code: "extension_error", message: msg.error } };
  }
  if (msg.error && typeof msg.error === "object" && !Array.isArray(msg.error)) {
    const errRec = msg.error as Record<string, unknown>;
    const code = typeof errRec.code === "string" ? errRec.code : "extension_error";
    const message = typeof errRec.message === "string" ? errRec.message : "Extension returned an error";
    return { type: "result", id: String(msg.id), ok: false, error: { code, message } };
  }
  return { type: "result", id: String(msg.id), ok: false, error: { code: "extension_error", message: "Extension returned ok=false" } };
}

export interface WsExtBridgeOptions {
  readonly host?: string;
  readonly port: number;
  readonly path?: string;
  readonly allowedOrigins?: readonly string[];
  readonly token: string;
  readonly authTimeoutMs?: number;
  readonly audit?: AuditLogger;
}

/**
 * Authenticated loopback-only WebSocket bridge server accepting connections from
 * `packages/eda-extension`. Because browser WebSocket APIs cannot send arbitrary
 * `Authorization` headers, clients MUST complete a first-message `{ type: "auth", token }`
 * handshake within `authTimeoutMs` before any RPC messages are accepted.
 */
export class WsExtBridgeServer implements ExtRpcTransport {
  readonly host: string;
  readonly path: string;
  private readonly wss: WebSocketServer;
  private readonly token: string;
  private readonly authTimeoutMs: number;
  private readonly audit: AuditLogger | undefined;
  private activeSocket: WebSocket | undefined;
  private unauthTimers = new Map<WebSocket, NodeJS.Timeout>();
  private closingSockets = new WeakSet<WebSocket>();
  private envInfo: ExtEnvironmentInfo | undefined;
  private pending = new Map<string, { resolve: (res: ExtInvokeResponse) => void; reject: (err: Error) => void; timer: NodeJS.Timeout }>();
  private actualPort = 0;

  private constructor(options: WsExtBridgeOptions, wss: WebSocketServer) {
    this.host = options.host ?? "127.0.0.1";
    this.path = options.path ?? "/bridge/ws";
    this.token = options.token;
    this.authTimeoutMs = options.authTimeoutMs ?? 5_000;
    this.audit = options.audit;
    this.wss = wss;
    this.setupListeners();
  }

  static async start(options: WsExtBridgeOptions): Promise<WsExtBridgeServer> {
    const host = (options.host ?? "127.0.0.1").trim();
    if (!isLoopbackHost(host)) {
      throw new Error(`Refusing to bind .eext bridge WebSocket server to non-loopback host "${host}"`);
    }
    const token = options.token.trim();
    if (token.length < 16 || token.length > 1024) {
      throw new Error(".eext bridge WebSocket server requires an auth token between 16 and 1024 characters");
    }
    if (/[\x00-\x20\x7f-\x9f\u00a0\u00ad\u061c\u200b-\u200f\u2028-\u202e\u2060\u2066-\u2069\u3000\ufeff]/.test(token)) {
      throw new Error(".eext bridge WebSocket server auth token must not contain whitespace, control, or invisible characters");
    }
    const bridgePath = options.path ?? "/bridge/ws";
    if (!isValidEndpointPath(bridgePath)) {
      throw new Error(`Invalid .eext bridge WebSocket path: "${bridgePath}"`);
    }
    const rawAllowedOrigins = options.allowedOrigins ?? DEFAULT_EXT_BRIDGE_ALLOWED_ORIGINS;
    const allowedOrigins = rawAllowedOrigins.map((origin) => {
      const normalized = normalizeExactOrigin(origin);
      if (!normalized) {
        throw new Error(`Invalid .eext bridge allowed origin: "${origin}"`);
      }
      return normalized;
    });
    const wss = new WebSocketServer({
      host,
      port: options.port,
      path: bridgePath,
      maxPayload: MAX_TRANSPORT_BODY_BYTES,
      verifyClient: (info, cb) => {
        if (
          !isAllowedLoopbackHostHeader(info.req.headers.host) ||
          !isAllowedExtBridgeOriginHeader(info.req.headers.origin, allowedOrigins)
        ) {
          options.audit?.log({
            event: "auth_deny",
            surfaceKey: "ext_bridge:ws",
            outcome: "denied",
            reason: "disallowed_host_or_origin",
          });
          cb(false, 403, "Forbidden");
          return;
        }
        cb(true);
      },
    });
    await new Promise<void>((resolve, reject) => {
      const onListening = (): void => {
        wss.off("error", onError);
        resolve();
      };
      const onError = (err: Error): void => {
        wss.off("listening", onListening);
        reject(err);
      };
      wss.once("listening", onListening);
      wss.once("error", onError);
    });
    const inst = new WsExtBridgeServer({ ...options, host, path: bridgePath, token }, wss);
    const addr = wss.address();
    inst.actualPort = typeof addr === "object" && addr ? addr.port : options.port;
    return inst;
  }

  get port(): number {
    return this.actualPort;
  }

  get url(): string {
    const hostFormatted = this.host.includes(":") ? `[${this.host}]` : this.host;
    return `ws://${hostFormatted}:${this.actualPort}${this.path}`;
  }

  get environment(): ExtEnvironmentInfo | undefined {
    return this.envInfo;
  }

  get connected(): boolean {
    return this.activeSocket !== undefined && this.activeSocket.readyState === WebSocket.OPEN;
  }

  private rejectAllPending(reason: string): void {
    for (const [id, entry] of this.pending) {
      clearTimeout(entry.timer);
      entry.reject(new BridgeDisconnectError(reason));
      this.pending.delete(id);
    }
  }

  private clearUnauthTimer(socket: WebSocket): void {
    const timer = this.unauthTimers.get(socket);
    if (timer) {
      clearTimeout(timer);
      this.unauthTimers.delete(socket);
    }
  }

  private closeAndForceTerminate(socket: WebSocket, code: number, reason: string): void {
    if (this.closingSockets.has(socket) || socket.readyState === WebSocket.CLOSED) {
      return;
    }
    this.closingSockets.add(socket);
    this.clearUnauthTimer(socket);
    try {
      socket.close(code, reason);
    } catch {
      socket.terminate();
      return;
    }
    const forceTimer = setTimeout(() => {
      if (socket.readyState !== WebSocket.CLOSED) {
        socket.terminate();
      }
    }, 500);
    forceTimer.unref?.();
    socket.once("close", () => clearTimeout(forceTimer));
  }

  private setupListeners(): void {
    this.wss.on("error", (err) => {
      this.audit?.log({
        event: "adapter_error",
        surfaceKey: "ext_bridge:ws",
        outcome: "error",
        reason: err.message,
      });
    });

    this.wss.on("connection", (socket) => {
      // Attach error handler FIRST so malformed frames during close handshake never crash the process.
      socket.on("error", (err) => {
        this.audit?.log({
          event: "adapter_error",
          surfaceKey: "ext_bridge:ws",
          outcome: "error",
          reason: err.message,
        });
      });

      if (this.unauthTimers.size >= MAX_UNAUTH_SOCKETS) {
        this.audit?.log({
          event: "auth_deny",
          surfaceKey: "ext_bridge:ws",
          outcome: "denied",
          reason: "too_many_unauthenticated_connections",
        });
        this.closeAndForceTerminate(socket, 4429, "too_many_pending_auth");
        return;
      }

      let authenticated = false;

      const authTimer = setTimeout(() => {
        if (!authenticated && !this.closingSockets.has(socket)) {
          this.audit?.log({
            event: "auth_deny",
            surfaceKey: "ext_bridge:ws",
            outcome: "denied",
            reason: "auth_timeout",
          });
          this.closeAndForceTerminate(socket, 4401, "auth_timeout");
        }
      }, this.authTimeoutMs);
      authTimer.unref?.();
      this.unauthTimers.set(socket, authTimer);

      socket.on("message", (raw) => {
        if (this.closingSockets.has(socket) || socket.readyState !== WebSocket.OPEN) {
          return;
        }
        if (!authenticated && rawByteLength(raw) > MAX_PREAUTH_PAYLOAD_BYTES) {
          this.audit?.log({
            event: "auth_deny",
            surfaceKey: "ext_bridge:ws",
            outcome: "denied",
            reason: "preauth_payload_too_large",
          });
          this.closeAndForceTerminate(socket, 1009, "preauth_payload_too_large");
          return;
        }

        let parsed: unknown;
        try {
          parsed = JSON.parse(String(raw)) as unknown;
        } catch {
          this.closeAndForceTerminate(socket, 4400, "invalid_json");
          return;
        }
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          this.closeAndForceTerminate(socket, 4400, "invalid_message");
          return;
        }
        const msg = parsed as Record<string, unknown>;

        if (!authenticated) {
          if (msg.type !== "auth" || typeof msg.token !== "string" || !constantTimeMatch(msg.token, this.token)) {
            this.audit?.log({
              event: "auth_deny",
              surfaceKey: "ext_bridge:ws",
              outcome: "denied",
              reason: "invalid_bridge_token",
            });
            try {
              if (socket.readyState === WebSocket.OPEN) {
                socket.send(JSON.stringify({ type: "auth_error", error: "unauthorized" }), () => {});
              }
            } catch {
              // Ignore send error before closing
            }
            this.closeAndForceTerminate(socket, 4401, "unauthorized");
            return;
          }
          if (this.closingSockets.has(socket) || socket.readyState !== WebSocket.OPEN) {
            return;
          }
          authenticated = true;
          this.clearUnauthTimer(socket);

          if (this.activeSocket && this.activeSocket !== socket) {
            const previous = this.activeSocket;
            this.activeSocket = undefined;
            this.envInfo = undefined;
            this.rejectAllPending("extension bridge replaced by new connection");
            this.closeAndForceTerminate(previous, 4000, "replaced_by_new_connection");
          }
          this.activeSocket = socket;
          if (msg.environment && typeof msg.environment === "object" && !Array.isArray(msg.environment)) {
            const envObj = msg.environment as Record<string, unknown>;
            const rawVer =
              typeof envObj.editorVersion === "string"
                ? envObj.editorVersion
                    .replace(/[\x00-\x1f\x7f-\x9f\u00ad\u061c\u200b-\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff]/g, "")
                    .slice(0, 64)
                : undefined;
            this.envInfo = {
              isWeb: envObj.isWeb === true,
              hasFileSystem: envObj.hasFileSystem === true,
              ...(rawVer ? { editorVersion: rawVer } : {}),
            };
          } else {
            this.envInfo = undefined;
          }
          if (socket.readyState === WebSocket.OPEN) {
            try {
              socket.send(JSON.stringify({ type: "auth_ok" }), (err) => {
                if (err && this.activeSocket === socket) {
                  this.activeSocket = undefined;
                  this.envInfo = undefined;
                  this.rejectAllPending("auth_ok send failed");
                  this.closeAndForceTerminate(socket, 1011, "auth_ok_send_failed");
                }
              });
            } catch {
              if (this.activeSocket === socket) {
                this.activeSocket = undefined;
                this.envInfo = undefined;
                this.rejectAllPending("auth_ok send failed");
              }
              this.closeAndForceTerminate(socket, 1011, "auth_ok_send_failed");
            }
          }
          return;
        }

        if (msg.type === "result" && typeof msg.id === "string") {
          const entry = this.pending.get(msg.id);
          if (!entry) return;
          clearTimeout(entry.timer);
          this.pending.delete(msg.id);
          const validated = parseValidatedResult(msg);
          if ("protocolError" in validated) {
            entry.reject(new Error(validated.protocolError));
          } else {
            entry.resolve(validated);
          }
        }
      });

      socket.on("close", () => {
        this.clearUnauthTimer(socket);
        if (this.activeSocket === socket) {
          this.activeSocket = undefined;
          this.envInfo = undefined;
          this.rejectAllPending("extension bridge disconnected");
        }
      });
    });
  }

  async invoke(req: ExtInvokeRequest): Promise<ExtInvokeResponse> {
    if (!this.activeSocket || this.activeSocket.readyState !== WebSocket.OPEN) {
      throw new BridgeDisconnectError("extension bridge not connected");
    }
    if (this.pending.has(req.id)) {
      throw new Error(`Duplicate pending extension bridge request ID: ${req.id}`);
    }
    const encoded = JSON.stringify(req);
    const socket = this.activeSocket;
    return new Promise<ExtInvokeResponse>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(req.id);
        reject(new BridgeDisconnectError(`extension bridge invoke timed out after ${req.timeoutMs}ms`));
      }, req.timeoutMs);
      timer.unref?.();

      this.pending.set(req.id, { resolve, reject, timer });
      try {
        socket.send(encoded, (err) => {
          if (err) {
            clearTimeout(timer);
            this.pending.delete(req.id);
            reject(new BridgeDisconnectError(err.message));
          }
        });
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(req.id);
        reject(new BridgeDisconnectError(err instanceof Error ? err.message : String(err)));
      }
    });
  }

  async close(): Promise<void> {
    this.rejectAllPending("extension bridge shutting down");
    this.envInfo = undefined;
    for (const sock of [...this.unauthTimers.keys()]) {
      this.closeAndForceTerminate(sock, 1001, "shutdown");
    }
    if (this.activeSocket) {
      const sock = this.activeSocket;
      this.activeSocket = undefined;
      this.closeAndForceTerminate(sock, 1000, "shutdown");
    }
    await new Promise<void>((resolve, reject) => {
      this.wss.close((err) => (err ? reject(err) : resolve()));
    });
  }
}

export interface ExtAdapterOptions {
  readonly capabilities: CapabilityState;
  readonly audit: AuditLogger;
  readonly transport: ExtRpcTransport;
  readonly requestTimeoutMs?: number;
}

export class ExtAdapter implements EdaAdapter {
  readonly mode = "ext" as const;
  private readonly capabilities: CapabilityState;
  private readonly audit: AuditLogger;
  private readonly transport: ExtRpcTransport;
  private readonly requestTimeoutMs: number;

  constructor(options: ExtAdapterOptions) {
    if (options.capabilities.adapterMode !== "ext") {
      throw new Error("ExtAdapter requires CapabilityState resolved with adapterMode='ext'");
    }
    this.capabilities = options.capabilities;
    this.audit = options.audit;
    this.transport = options.transport;
    this.requestTimeoutMs = options.requestTimeoutMs ?? 30_000;
  }

  async callMetaTool<T = unknown>(
    name: "lceda-pro.help" | "lceda-pro.discover",
  ): Promise<AdapterResult<T>> {
    return {
      ok: false,
      code: "cli_only_in_ext_mode",
      message: `Server policy denied meta-tool "${name}": [CLI-only] and inactive in .eext adapter mode.`,
      details: { deniedBy: "server" },
    };
  }

  async callCli<T = unknown>(subcommandPath: string): Promise<AdapterResult<T>> {
    return {
      ok: false,
      code: "cli_only_in_ext_mode",
      message: `Server policy denied CLI subcommand "${subcommandPath}": [CLI-only] and inactive in .eext adapter mode.`,
      details: { deniedBy: "server" },
    };
  }

  async invokeEda<T = unknown>(
    namespace: string,
    method: string,
    args: Record<string, unknown>,
    options: AdapterCallOptions = {},
  ): Promise<AdapterResult<T>> {
    const decision = evaluateSurface(this.capabilities, { kind: "eda_method", namespace, method });
    if (!decision.allowed) {
      if (decision.recordUnknownHit) {
        this.audit.logUnknownHit({ surfaceKey: decision.surfaceKey, source: "adapter", reason: decision.reason });
      }
      const handlerKey = `${namespace}.${method}`;
      const hasStub = Object.hasOwn(STATIC_EDA_STUBS, handlerKey);
      const isCritical = decision.capability ? CAPABILITY_REGISTRY[decision.capability].riskLevel === "critical" : false;
      const capEnabled = decision.capability ? isCapabilityEnabled(this.capabilities, decision.capability) : false;
      const authHint =
        decision.reason === "preview_disabled" && decision.capability && hasStub && !isCritical
          ? capEnabled
            ? ` (blocked by MCP server; request was not sent to the editor extension: ask the user to enable allowPreview: true / --allow-preview in server config if intended; "${decision.capability}" is already enabled on the server)`
            : ` (blocked by MCP server; request was not sent to the editor extension: ask the user to enable allowPreview: true / --allow-preview AND "${decision.capability}" in server config if intended)`
          : decision.reason === "capability_disabled" && decision.capability && hasStub && !isCritical
            ? ` (blocked by MCP server; request was not sent to the editor extension: ask the user to enable "${decision.capability}" in server config/preset if intended)`
            : "";
      return {
        ok: false,
        code: decision.reason,
        message: `Server policy denied ${decision.surfaceKey}: ${decision.reason}${authHint}`,
        ...(decision.capability ? { capability: decision.capability } : {}),
        details: { deniedBy: "server" },
      };
    }

    const env = this.transport.environment;
    if (namespace === "sys_FileSystem" && (env?.isWeb === true || env?.hasFileSystem === false)) {
      return {
        ok: false,
        code: "upstream_error",
        message:
          "Browser edition of JLCEDA Pro does not expose sys_FileSystem. Use eda_export_read to retrieve base64/blob content instead.",
      };
    }

    const timeoutMs = options.timeoutMs ?? this.requestTimeoutMs;
    const req: ExtInvokeRequest = {
      type: "invoke",
      id: crypto.randomUUID(),
      namespace,
      method,
      args,
      timeoutMs,
    };

    try {
      const resp = await this.transport.invoke(req);
      if (!resp.ok) {
        this.audit.log({
          event: "adapter_error",
          surfaceKey: decision.surfaceKey,
          ...(options.session !== undefined ? { session: options.session } : {}),
          outcome: "error",
          reason: resp.error?.code ?? "extension_error",
        });
        const extCode = resp.error?.code;
        const isExtPolicyDeny =
          extCode === "preview_disabled" ||
          extCode === "capability_disabled" ||
          extCode === "cli_only_in_ext_mode" ||
          extCode === "unknown_surface" ||
          extCode === "path_denied" ||
          extCode === "browser_fs_unsupported";
        return {
          ok: false,
          code: "upstream_error",
          message: resp.error?.message ?? `Extension rejected ${namespace}.${method}`,
          ...(extCode
            ? { details: { extensionCode: extCode, ...(isExtPolicyDeny ? { deniedBy: "extension" } : {}) } }
            : {}),
        };
      }
      return { ok: true, data: resp.data as T };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (options.mutating && isDisconnectError(err)) {
        const result: CommitUnknownResult = {
          ok: false,
          commitUnknown: true,
          readbackRequired: true,
          operation: decision.surfaceKey,
          ...(options.session !== undefined ? { session: options.session } : {}),
          message: `Mutating .eext call "${decision.surfaceKey}" timed out or disconnected (${msg}). Read back state before retrying.`,
        };
        this.audit.log({
          event: "commit_unknown",
          surfaceKey: decision.surfaceKey,
          ...(options.session !== undefined ? { session: options.session } : {}),
          outcome: "commit_unknown",
          reason: msg,
        });
        return result;
      }
      this.audit.log({
        event: "adapter_error",
        surfaceKey: decision.surfaceKey,
        ...(options.session !== undefined ? { session: options.session } : {}),
        outcome: "error",
        reason: msg,
      });
      return { ok: false, code: "upstream_error", message: msg };
    }
  }

  async invokeRawJs<T = unknown>(): Promise<AdapterResult<T>> {
    return {
      ok: false,
      code: "cli_only_in_ext_mode",
      message: "Server policy denied escape.raw_invoke: disabled in .eext adapter mode (in-editor dispatcher never runs eval/Function).",
      details: { deniedBy: "server" },
    };
  }

  async close(): Promise<void> {
    await this.transport.close();
  }
}

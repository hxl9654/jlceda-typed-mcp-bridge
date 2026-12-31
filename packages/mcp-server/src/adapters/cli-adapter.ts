import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import {
  CAPABILITY_REGISTRY,
  evaluateSurface,
  isCapabilityEnabled,
  scanRawJsCode,
  type CapabilityState,
  type CommitUnknownResult,
} from "@jlceda-typed-mcp/core";
import type { AuditLogger } from "../audit.js";
import type { AdapterCallOptions, AdapterResult, EdaAdapter } from "./adapter.js";
import { getStaticEdaStub } from "./stubs.js";

export interface McpToolCallResponse {
  content?: Array<{ type: string; text?: string }>;
  isError?: boolean;
}

export interface McpToolCaller {
  callTool(name: string, args: Record<string, unknown>, timeoutMs: number): Promise<McpToolCallResponse>;
  close(): Promise<void>;
}

export interface CliAdapterOptions {
  readonly capabilities: CapabilityState;
  readonly audit: AuditLogger;
  readonly allowNonUserSessions?: boolean;
  readonly requestTimeoutMs?: number;
  readonly sessionListTtlMs?: number;
  readonly caller?: McpToolCaller;
  readonly connection?:
    | { readonly mode: "stdio"; readonly cliPath: string }
    | { readonly mode: "http"; readonly mcpUrl: string; readonly upstreamToken?: string };
}

interface SessionRecord {
  origin: string;
  updatedAt: number;
}

interface SessionListEntry {
  sessionId?: string;
  renderId?: number;
  origin?: string;
}

const DISCONNECT_ERR_CODES = new Set([
  "econnreset",
  "epipe",
  "etimedout",
  "econnaborted",
  "err_stream_destroyed",
]);

function isTimeoutOrDisconnectError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  const code = String((err as NodeJS.ErrnoException).code ?? "").toLowerCase();
  const causeCode = String((err as { cause?: { code?: unknown } }).cause?.code ?? "").toLowerCase();
  if (DISCONNECT_ERR_CODES.has(code) || DISCONNECT_ERR_CODES.has(causeCode)) {
    return true;
  }
  const text = `${err.name} ${err.message}`.toLowerCase();
  return (
    text.includes("timeout") ||
    text.includes("timed out") ||
    text.includes("abort") ||
    text.includes("disconnect") ||
    text.includes("econnreset") ||
    text.includes("epipe") ||
    text.includes("broken pipe") ||
    text.includes("connection closed") ||
    text.includes("transport closed") ||
    text.includes("stream closed") ||
    text.includes("other side closed") ||
    text.includes("is closed") ||
    text.includes("was closed") ||
    text.includes("eof") ||
    text.includes("terminated") ||
    text.includes("socket hang up") ||
    text.includes("fetch failed")
  );
}

function parseToolPayload(resp: McpToolCallResponse): { ok: boolean; data: unknown; errorText?: string } {
  const firstText = resp.content?.find((c) => c.type === "text" && typeof c.text === "string")?.text;
  if (resp.isError) {
    return { ok: false, data: undefined, errorText: firstText || "Upstream MCP tool returned isError=true" };
  }
  if (firstText === undefined) {
    return { ok: true, data: resp.content ?? null };
  }
  try {
    const parsed = JSON.parse(firstText) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed) && "ok" in parsed) {
      const rec = parsed as { ok: unknown; data?: unknown; value?: unknown; error?: unknown };
      if (typeof rec.ok !== "boolean") {
        return { ok: false, data: undefined, errorText: "Upstream MCP payload has non-boolean 'ok' field" };
      }
      if (!rec.ok) {
        const errText =
          typeof rec.error === "string" && rec.error.length > 0
            ? rec.error
            : JSON.stringify(rec.error ?? rec);
        return { ok: false, data: undefined, errorText: errText };
      }
      if ("data" in rec) return { ok: true, data: rec.data };
      if ("value" in rec) return { ok: true, data: rec.value };
    }
    return { ok: true, data: parsed };
  } catch {
    return { ok: true, data: firstText };
  }
}

class SdkMcpToolCaller implements McpToolCaller {
  private client: Client | undefined;
  private connecting: Promise<Client> | undefined;
  private closing: Promise<void> | undefined;
  private closed = false;

  constructor(
    private readonly connection: NonNullable<CliAdapterOptions["connection"]>,
    private readonly connectTimeoutMs: number,
  ) {}

  private async ensureClient(): Promise<Client> {
    if (this.closed) {
      throw new Error("CLI adapter client is closed");
    }
    if (this.client) return this.client;
    if (this.connecting) return this.connecting;

    this.connecting = (async () => {
      const client = new Client({ name: "jlceda-typed-mcp-cli-adapter", version: "0.1.0" });
      client.onclose = () => {
        if (this.client === client) {
          this.client = undefined;
        }
      };

      const transport =
        this.connection.mode === "stdio"
          ? new StdioClientTransport({
              command: this.connection.cliPath,
              args: ["--mcp", "stdio"],
            })
          : (() => {
              const headers: Record<string, string> = {};
              if (this.connection.upstreamToken) {
                headers.Authorization = `Bearer ${this.connection.upstreamToken}`;
              }
              const transportOpts = Object.keys(headers).length > 0 ? { requestInit: { headers } } : undefined;
              return new StreamableHTTPClientTransport(new URL(this.connection.mcpUrl), transportOpts);
            })();

      let timeoutHandle: NodeJS.Timeout | undefined;
      try {
        await Promise.race([
          client.connect(transport),
          new Promise<never>((_, reject) => {
            timeoutHandle = setTimeout(
              () => reject(new Error(`Upstream MCP connect timed out after ${this.connectTimeoutMs}ms`)),
              this.connectTimeoutMs,
            );
            timeoutHandle.unref?.();
          }),
        ]);
      } catch (err) {
        await client.close().catch(() => {});
        throw err;
      } finally {
        if (timeoutHandle) clearTimeout(timeoutHandle);
      }

      if (this.closed) {
        await client.close().catch(() => {});
        throw new Error("CLI adapter client was closed during connect");
      }
      this.client = client;
      return client;
    })();

    try {
      return await this.connecting;
    } finally {
      this.connecting = undefined;
    }
  }

  async callTool(name: string, args: Record<string, unknown>, timeoutMs: number): Promise<McpToolCallResponse> {
    const client = await this.ensureClient();
    try {
      const res = await client.callTool({ name, arguments: args }, undefined, { timeout: timeoutMs });
      return res as McpToolCallResponse;
    } catch (err) {
      if (isTimeoutOrDisconnectError(err) && this.client === client) {
        const msg = err instanceof Error ? err.message.toLowerCase() : "";
        if (msg.includes("closed") || msg.includes("terminated") || msg.includes("hang up") || msg.includes("econnreset")) {
          this.client = undefined;
          void client.close().catch(() => {});
        }
      }
      throw err;
    }
  }

  async close(): Promise<void> {
    this.closed = true;
    if (this.closing) return this.closing;
    this.closing = (async () => {
      if (this.connecting) {
        await this.connecting.catch(() => {});
      }
      if (this.client) {
        const c = this.client;
        this.client = undefined;
        await c.close();
      }
    })();
    return this.closing;
  }
}

const STICKY_CLI_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_SESSION_CACHE_ENTRIES = 1024;

export class CliAdapter implements EdaAdapter {
  readonly mode = "cli" as const;
  private readonly capabilities: CapabilityState;
  private readonly audit: AuditLogger;
  private readonly allowNonUserSessions: boolean;
  private readonly requestTimeoutMs: number;
  private readonly sessionListTtlMs: number;
  private readonly caller: McpToolCaller;

  private sessionsById = new Map<string, SessionRecord>();
  private sessionsByRenderId = new Map<string, SessionRecord>();
  private lastSessionSync = 0;
  private sessionSyncSeq = 0;
  private sessionRefreshInFlight: Promise<AdapterResult<true>> | undefined;

  constructor(options: CliAdapterOptions) {
    this.capabilities = options.capabilities;
    this.audit = options.audit;
    this.allowNonUserSessions = options.allowNonUserSessions ?? false;
    this.requestTimeoutMs = options.requestTimeoutMs ?? 30_000;
    this.sessionListTtlMs = options.sessionListTtlMs ?? 60_000;

    if (options.caller) {
      this.caller = options.caller;
    } else if (options.connection) {
      this.caller = new SdkMcpToolCaller(options.connection, Math.min(this.requestTimeoutMs, 15_000));
    } else {
      throw new Error("CliAdapter requires either `caller` or `connection`");
    }
  }

  private async callUpstream(
    toolName: string,
    args: Record<string, unknown>,
    operation: string,
    options: AdapterCallOptions = {},
  ): Promise<AdapterResult<unknown>> {
    const timeoutMs = options.timeoutMs ?? this.requestTimeoutMs;
    const mutating = options.mutating ?? false;

    try {
      const resp = await this.caller.callTool(toolName, args, timeoutMs);
      const parsed = parseToolPayload(resp);
      if (!parsed.ok) {
        return {
          ok: false,
          code: "upstream_error",
          message: parsed.errorText ?? "Upstream CLI call failed",
        };
      }
      return { ok: true, data: parsed.data };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (mutating && isTimeoutOrDisconnectError(err)) {
        const result: CommitUnknownResult = {
          ok: false,
          commitUnknown: true,
          readbackRequired: true,
          operation,
          ...(options.session !== undefined ? { session: options.session } : {}),
          message: `Mutating operation "${operation}" timed out or disconnected (${msg}). Read back state before retrying.`,
        };
        this.audit.log({
          event: "commit_unknown",
          surfaceKey: operation,
          ...(options.session !== undefined ? { session: options.session } : {}),
          outcome: "commit_unknown",
          reason: msg,
        });
        return result;
      }
      this.audit.log({
        event: "adapter_error",
        surfaceKey: operation,
        ...(options.session !== undefined ? { session: options.session } : {}),
        outcome: "error",
        reason: msg,
      });
      return { ok: false, code: "upstream_error", message: msg };
    }
  }

  private lookupSessionRecord(sessionKey: string): SessionRecord | undefined {
    const byId = this.sessionsById.get(sessionKey);
    const byRender = this.sessionsByRenderId.get(sessionKey);
    // Fail-closed: any non-"user" origin takes priority on collision across ID spaces.
    if (byId && byId.origin !== "user") return byId;
    if (byRender && byRender.origin !== "user") return byRender;
    return byId ?? byRender;
  }

  private pruneStickyEntries(source: Map<string, SessionRecord>, now: number): Map<string, SessionRecord> {
    const entries = [...source.entries()].filter(
      ([, rec]) => rec.origin === "cli" && now - rec.updatedAt <= STICKY_CLI_TTL_MS,
    );
    // Retain most recently seen sticky "cli" sessions first.
    entries.sort((a, b) => b[1].updatedAt - a[1].updatedAt);
    const out = new Map<string, SessionRecord>();
    for (let i = 0; i < Math.min(entries.length, MAX_SESSION_CACHE_ENTRIES); i++) {
      const [k, rec] = entries[i]!;
      out.set(k, rec);
    }
    return out;
  }

  private updateSessionCache(rawData: unknown, seq: number, startedAt: number): boolean {
    if (!Array.isArray(rawData)) return false;
    // Ignore stale out-of-order session.list responses.
    if (seq < this.sessionSyncSeq) return true;
    const now = Date.now();
    const refreshedById = this.pruneStickyEntries(this.sessionsById, now);
    const refreshedByRender = this.pruneStickyEntries(this.sessionsByRenderId, now);

    const recordOrigin = (map: Map<string, SessionRecord>, key: string, origin: string): void => {
      const prev = map.get(key);
      if (prev?.origin === "cli") {
        // Refresh sticky TTL whenever the CLI session is still reported.
        prev.updatedAt = now;
        return;
      }
      if (prev && prev.origin !== "user" && origin === "user") {
        return;
      }
      if (prev || map.size < MAX_SESSION_CACHE_ENTRIES) {
        map.set(key, { origin, updatedAt: now });
      }
    };

    for (const entry of rawData as unknown[]) {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
      const item = entry as SessionListEntry;
      const origin = typeof item.origin === "string" && item.origin.trim() ? item.origin.trim().toLowerCase() : "unknown";
      if (typeof item.sessionId === "string" && item.sessionId.trim()) {
        recordOrigin(refreshedById, item.sessionId.trim(), origin);
      }
      if (typeof item.renderId === "number" && Number.isInteger(item.renderId) && item.renderId > 0) {
        recordOrigin(refreshedByRender, String(item.renderId), origin);
      }
    }

    this.sessionsById = refreshedById;
    this.sessionsByRenderId = refreshedByRender;
    this.sessionSyncSeq = seq;
    this.lastSessionSync = startedAt;
    return true;
  }

  private async refreshSessionCache(): Promise<AdapterResult<true>> {
    if (this.sessionRefreshInFlight) {
      return this.sessionRefreshInFlight;
    }
    const seq = this.sessionSyncSeq + 1;
    const startedAt = Date.now();
    const promise = (async (): Promise<AdapterResult<true>> => {
      const probe = await this.callUpstream(
        "lceda-pro.call",
        { path: "session.list", input: {} },
        "cli:session.list",
        { timeoutMs: Math.min(this.requestTimeoutMs, 10_000) },
      );
      if (!probe.ok) {
        return {
          ok: false,
          code: "session_check_failed",
          message: `Fail-closed session verification failed: ${probe.message}`,
        };
      }
      if (!this.updateSessionCache(probe.data, seq, startedAt)) {
        return {
          ok: false,
          code: "session_check_failed",
          message: "Fail-closed session verification failed: invalid session.list response shape",
        };
      }
      return { ok: true, data: true };
    })();

    this.sessionRefreshInFlight = promise;
    try {
      return await promise;
    } finally {
      this.sessionRefreshInFlight = undefined;
    }
  }

  private async verifyUserSession(sessionKey: string): Promise<AdapterResult<string>> {
    const normalized = sessionKey.trim();
    if (!normalized) {
      return { ok: false, code: "session_not_user", message: "Target session identifier is required" };
    }
    if (this.allowNonUserSessions) {
      return { ok: true, data: normalized };
    }

    const existing = this.lookupSessionRecord(normalized);
    if (existing?.origin === "cli") {
      this.audit.log({
        event: "session_deny",
        session: normalized,
        outcome: "denied",
        reason: "cli_session_forbidden",
      });
      return { ok: false, code: "session_not_user", message: `Session "${normalized}" has origin="cli" and is blocked` };
    }

    const stale = this.lastSessionSync === 0 || Date.now() - this.lastSessionSync > this.sessionListTtlMs;
    if (!existing || stale) {
      const refreshed = await this.refreshSessionCache();
      if (!refreshed.ok) {
        return refreshed;
      }
    }

    const rec = this.lookupSessionRecord(normalized);
    if (!rec) {
      this.audit.log({
        event: "session_deny",
        session: normalized,
        outcome: "denied",
        reason: "session_not_found",
      });
      return {
        ok: false,
        code: "session_not_user",
        message: `Session "${normalized}" not found in session.list (fail-closed)`,
      };
    }

    if (rec.origin !== "user") {
      this.audit.log({
        event: "session_deny",
        session: normalized,
        outcome: "denied",
        reason: `session_origin_not_user:${rec.origin}`,
      });
      return {
        ok: false,
        code: "session_not_user",
        message: `Session "${normalized}" has origin="${rec.origin}" (expected "user")`,
      };
    }

    return { ok: true, data: normalized };
  }

  async callMetaTool<T = unknown>(
    name: "lceda-pro.help" | "lceda-pro.discover",
    args: Record<string, unknown>,
    options: AdapterCallOptions = {},
  ): Promise<AdapterResult<T>> {
    const decision = evaluateSurface(this.capabilities, { kind: "meta_tool", name });
    if (!decision.allowed) {
      if (decision.recordUnknownHit) {
        this.audit.logUnknownHit({ surfaceKey: decision.surfaceKey, source: "adapter", reason: decision.reason });
      }
      return {
        ok: false,
        code: decision.reason,
        message: `Server policy denied ${decision.surfaceKey}: ${decision.reason}`,
        ...(decision.capability ? { capability: decision.capability } : {}),
        details: { deniedBy: "server" },
      };
    }
    return (await this.callUpstream(name, args, decision.surfaceKey, options)) as AdapterResult<T>;
  }

  async callCli<T = unknown>(
    subcommandPath: string,
    input: Record<string, unknown> = {},
    options: AdapterCallOptions = {},
  ): Promise<AdapterResult<T>> {
    if (subcommandPath === "invoke") {
      this.audit.logUnknownHit({
        surfaceKey: "cli:invoke:direct",
        source: "adapter",
        reason: "direct_cli_invoke_blocked",
      });
      return {
        ok: false,
        code: "unknown_surface",
        message: "Server policy denied cli:invoke:direct: direct callCli('invoke') is blocked; use typed invokeEda()",
        details: { deniedBy: "server" },
      };
    }

    const decision = evaluateSurface(this.capabilities, { kind: "cli", path: subcommandPath });
    if (!decision.allowed) {
      if (decision.recordUnknownHit) {
        this.audit.logUnknownHit({ surfaceKey: decision.surfaceKey, source: "adapter", reason: decision.reason });
      }
      return {
        ok: false,
        code: decision.reason,
        message: `Server policy denied ${decision.surfaceKey}: ${decision.reason}`,
        ...(decision.capability ? { capability: decision.capability } : {}),
        details: { deniedBy: "server" },
      };
    }

    let finalInput = input;
    let finalSession = options.session;
    if (options.mutating || options.requireUserSession) {
      if (!options.session) {
        return {
          ok: false,
          code: "session_not_user",
          message: `Session identifier is required for cli:${subcommandPath}`,
        };
      }
      const check = await this.verifyUserSession(options.session);
      if (!check.ok) {
        return check;
      }
      finalSession = check.data;
      if (typeof input.session === "string") {
        finalInput = { ...input, session: check.data };
      }
    }

    const seq = subcommandPath === "session.list" ? this.sessionSyncSeq + 1 : 0;
    const startedAt = subcommandPath === "session.list" ? Date.now() : 0;
    const res = await this.callUpstream(
      "lceda-pro.call",
      { path: subcommandPath, input: finalInput },
      decision.surfaceKey,
      { ...options, ...(finalSession !== undefined ? { session: finalSession } : {}) },
    );
    if (res.ok && subcommandPath === "session.list") {
      this.updateSessionCache(res.data, seq, startedAt);
    }
    return res as AdapterResult<T>;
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
      const hasStub = Boolean(getStaticEdaStub(namespace, method));
      const isCritical = decision.capability ? CAPABILITY_REGISTRY[decision.capability].riskLevel === "critical" : false;
      const capEnabled = decision.capability ? isCapabilityEnabled(this.capabilities, decision.capability) : false;
      const denyHint =
        decision.reason === "preview_disabled" && decision.capability && hasStub && !isCritical
          ? capEnabled
            ? ` (blocked by MCP server: ask the user to enable allowPreview: true / --allow-preview if intended; "${decision.capability}" is already enabled)`
            : ` (blocked by MCP server: ask the user to enable allowPreview: true / --allow-preview AND "${decision.capability}" if intended)`
          : decision.reason === "capability_disabled" && decision.capability && hasStub && !isCritical
            ? ` (blocked by MCP server: ask the user to enable "${decision.capability}" in server config/preset if intended)`
            : "";
      return {
        ok: false,
        code: decision.reason,
        message: `Server policy denied ${decision.surfaceKey}: ${decision.reason}${denyHint}`,
        ...(decision.capability ? { capability: decision.capability } : {}),
        details: { deniedBy: "server" },
      };
    }

    const stub = getStaticEdaStub(namespace, method);
    if (!stub) {
      this.audit.logUnknownHit({
        surfaceKey: decision.surfaceKey,
        source: "adapter",
        reason: "missing_static_stub",
      });
      return {
        ok: false,
        code: "unknown_surface",
        message: `No audited static stub registered for ${namespace}.${method} (fail-closed)`,
      };
    }

    let finalSession = options.session?.trim();
    const needsOriginCheck = Boolean(options.mutating || options.requireUserSession);
    if (needsOriginCheck) {
      if (!finalSession) {
        return {
          ok: false,
          code: "session_not_user",
          message: `Session identifier is required for ${namespace}.${method}`,
        };
      }
      const check = await this.verifyUserSession(finalSession);
      if (!check.ok) {
        return check;
      }
      finalSession = check.data;
    }

    const timeoutMs = options.timeoutMs ?? this.requestTimeoutMs;
    const invokeInput: Record<string, unknown> = {
      code: stub,
      args,
      extUuid: "eda",
      fn: "run",
      timeout: timeoutMs,
    };
    if (finalSession) {
      invokeInput.session = finalSession;
    }

    return (await this.callUpstream("lceda-pro.call", { path: "invoke", input: invokeInput }, decision.surfaceKey, {
      ...options,
      ...(finalSession ? { session: finalSession } : {}),
      timeoutMs,
    })) as AdapterResult<T>;
  }

  async invokeRawJs<T = unknown>(
    code: string,
    args: Record<string, unknown>,
    options: AdapterCallOptions = {},
  ): Promise<AdapterResult<T>> {
    const decision = evaluateSurface(this.capabilities, { kind: "raw_invoke" });
    if (!decision.allowed) {
      return {
        ok: false,
        code: decision.reason,
        message: `Server policy denied escape.raw_invoke: ${decision.reason}`,
        ...(decision.capability ? { capability: decision.capability } : {}),
        details: { deniedBy: "server" },
      };
    }

    const scan = scanRawJsCode(code, { capabilities: this.capabilities });
    if (!scan.ok) {
      this.audit.log({
        event: "policy_deny",
        surfaceKey: "escape:raw_invoke",
        capability: "escape.raw_invoke",
        ...(options.session !== undefined ? { session: options.session } : {}),
        outcome: "denied",
        reason: `js_guard:${scan.violations.map((v) => v.rule).join(",")}`,
      });
      return {
        ok: false,
        code: "unknown_surface",
        capability: "escape.raw_invoke",
        message: `js-guard rejected raw JS (defense-in-depth, NOT a sandbox): ${scan.violations.map((v) => `${v.rule}: ${v.detail}`).join("; ")}`,
        details: { violations: scan.violations, notASandbox: true },
      };
    }

    if (!options.session) {
      return { ok: false, code: "session_not_user", message: "Session identifier is required for escape.raw_invoke" };
    }
    const check = await this.verifyUserSession(options.session);
    if (!check.ok) {
      return check;
    }

    const timeoutMs = options.timeoutMs ?? this.requestTimeoutMs;
    return (await this.callUpstream(
      "lceda-pro.call",
      {
        path: "invoke",
        input: { session: check.data, code, args, extUuid: "eda", fn: "run", timeout: timeoutMs },
      },
      "escape:raw_invoke",
      { ...options, session: check.data, mutating: true, timeoutMs },
    )) as AdapterResult<T>;
  }

  async close(): Promise<void> {
    await this.caller.close();
  }
}

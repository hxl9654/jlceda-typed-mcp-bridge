import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import {
  CapabilityOverridesSchema,
  PresetNameSchema,
  type CapabilityId,
  type PresetName,
} from "@jlceda-typed-mcp/core";

export const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(["127.0.0.1", "::1", "localhost"]);
export const DEFAULT_EXT_BRIDGE_ALLOWED_ORIGINS: readonly string[] = Object.freeze(["https://pro.lceda.cn"]);
export const MIN_AUTH_TOKEN_LENGTH = 16;
const MAX_TOKEN_FILE_BYTES = 16 * 1024;
const SAFE_ENDPOINT_PATH_RE = /^\/(?!\/)[A-Za-z0-9._~/-]*$/;
const SAFE_EXT_RE = /^\.[A-Za-z0-9][A-Za-z0-9_-]*$/;
const CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/;

export function isLoopbackHost(host: string): boolean {
  const normalized = host.trim().toLowerCase();
  return LOOPBACK_HOSTS.has(normalized);
}

export function isAllowedLoopbackHostHeader(hostHeader: string | undefined): boolean {
  if (!hostHeader) return false;
  const trimmed = hostHeader.trim();
  if (trimmed.startsWith("[")) {
    const match = /^\[(::1)\](?::([1-9]\d{0,4}))?$/.exec(trimmed);
    if (!match || !match[1]) return false;
    if (match[2] !== undefined) {
      const port = Number(match[2]);
      if (!Number.isInteger(port) || port < 1 || port > 65535) return false;
    }
    return true;
  }
  const match = /^([^:[\]\s]+)(?::([1-9]\d{0,4}))?$/.exec(trimmed);
  if (!match || !match[1]) return false;
  if (match[2] !== undefined) {
    const port = Number(match[2]);
    if (!Number.isInteger(port) || port < 1 || port > 65535) return false;
  }
  return isLoopbackHost(match[1]);
}

export function isAllowedLoopbackOriginHeader(originHeader: string | undefined): boolean {
  if (!originHeader) return true;
  try {
    const parsed = new URL(originHeader);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
    const rawHost = parsed.hostname.toLowerCase();
    const host = rawHost.startsWith("[") && rawHost.endsWith("]") ? rawHost.slice(1, -1) : rawHost;
    return isLoopbackHost(host);
  } catch {
    return false;
  }
}

/**
 * Normalize an exact HTTP(S) origin string (scheme + host + optional non-default port).
 * Rejects wildcards, credentials, paths, query strings, fragments, and opaque origins.
 */
export function normalizeExactOrigin(rawOrigin: string): string | undefined {
  const trimmed = rawOrigin.trim();
  if (!trimmed || CONTROL_CHAR_RE.test(trimmed) || /[\s*?#%\\]/.test(trimmed)) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return undefined;
    if (parsed.origin === "null") return undefined;
    if (parsed.username !== "" || parsed.password !== "") return undefined;
    if (parsed.pathname !== "/" || parsed.search !== "" || parsed.hash !== "") return undefined;
    return parsed.origin;
  } catch {
    return undefined;
  }
}

/**
 * Origin check for the loopback `.eext` WebSocket bridge. Allows missing Origin
 * (non-browser clients), loopback HTTP(S) origins, and exact configured desktop
 * editor origins (defaults to `https://pro.lceda.cn` for JLCEDA Pro desktop).
 */
export function isAllowedExtBridgeOriginHeader(
  originHeader: string | undefined,
  allowedOrigins: readonly string[] = DEFAULT_EXT_BRIDGE_ALLOWED_ORIGINS,
): boolean {
  if (!originHeader) return true;
  if (isAllowedLoopbackOriginHeader(originHeader)) return true;
  const normalized = normalizeExactOrigin(originHeader);
  if (!normalized) return false;
  for (const candidate of allowedOrigins) {
    if (normalizeExactOrigin(candidate) === normalized) return true;
  }
  return false;
}

export function isLoopbackUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
    const rawHost = parsed.hostname.toLowerCase();
    const host = rawHost.startsWith("[") && rawHost.endsWith("]") ? rawHost.slice(1, -1) : rawHost;
    return isLoopbackHost(host);
  } catch {
    return false;
  }
}

export function sanitizeUrlForError(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    parsed.username = "";
    parsed.password = "";
    parsed.search = "";
    parsed.hash = "";
    return parsed.toString();
  } catch {
    return "<invalid-url>";
  }
}

export function isValidEndpointPath(p: string): boolean {
  return SAFE_ENDPOINT_PATH_RE.test(p) && !p.includes("..") && !p.includes("//");
}

function parseStrictPort(raw: string, flag: string): number {
  if (!/^\d{1,5}$/.test(raw)) {
    throw new Error(`Invalid ${flag} value: ${raw}`);
  }
  const val = Number(raw);
  if (!Number.isInteger(val) || val < 0 || val > 65535) {
    throw new Error(`Invalid ${flag} value: ${val}`);
  }
  return val;
}

function validateHttpUrl(rawUrl: string, label: string): void {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error(`Invalid ${label}: ${sanitizeUrlForError(rawUrl)}`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`${label} must use http: or https: (${sanitizeUrlForError(rawUrl)})`);
  }
}

const RawConfigFileSchema = z
  .object({
    preset: PresetNameSchema.optional(),
    allowPreview: z.boolean().optional(),
    overrides: CapabilityOverridesSchema.optional(),
    transport: z.enum(["stdio", "http"]).optional(),
    http: z
      .object({
        host: z.string().min(1).optional(),
        port: z.number().int().min(0).max(65535).optional(),
        path: z.string().refine(isValidEndpointPath, "Invalid HTTP endpoint path").optional(),
        token: z.string().optional(),
        tokenFile: z.string().min(1).optional(),
      })
      .strict()
      .optional(),
    adapter: z
      .object({
        type: z.enum(["cli", "ext"]).optional(),
        mode: z.enum(["stdio", "http"]).optional(),
        cliPath: z
          .string()
          .min(1)
          .refine((v) => v.trim().length > 0 && !CONTROL_CHAR_RE.test(v), "Invalid cliPath")
          .optional(),
        mcpUrl: z.string().url().optional(),
        upstreamToken: z.string().optional(),
        upstreamTokenFile: z.string().min(1).optional(),
        allowNonLoopbackUpstream: z.boolean().optional(),
        allowNonUserSessions: z.boolean().optional(),
        requestTimeoutMs: z.number().int().min(1000).max(120_000).optional(),
        sessionListTtlMs: z.number().int().min(0).max(300_000).optional(),
        extHost: z.string().min(1).optional(),
        extPort: z.number().int().min(0).max(65535).optional(),
        extPath: z.string().refine(isValidEndpointPath, "Invalid WS bridge path").optional(),
        extAllowedOrigins: z
          .array(
            z
              .string()
              .min(1)
              .refine(
                (v) => normalizeExactOrigin(v) !== undefined,
                "extAllowedOrigins entries must be exact http(s) origins (e.g. 'https://pro.lceda.cn')",
              ),
          )
          .optional(),
        extToken: z.string().optional(),
        extTokenFile: z.string().min(1).optional(),
      })
      .strict()
      .optional(),
    allowedHostDirs: z.array(z.string().min(1)).optional(),
    allowedWriteExtensions: z
      .array(z.string().regex(SAFE_EXT_RE, "Extensions must look like '.csv'"))
      .optional(),
    auditLogPath: z.string().min(1).optional(),
    unknownHitLogPath: z.string().min(1).optional(),
  })
  .strict();

export interface ServerConfig {
  readonly preset: PresetName;
  readonly allowPreview: boolean;
  readonly overrides: Partial<Record<CapabilityId, boolean>>;
  readonly transport: "stdio" | "http";
  readonly http: {
    readonly host: string;
    readonly port: number;
    readonly path: string;
    readonly token?: string;
  };
  readonly adapter: {
    readonly type: "cli" | "ext";
    readonly mode: "stdio" | "http";
    readonly cliPath: string;
    readonly mcpUrl?: string;
    readonly upstreamToken?: string;
    readonly allowNonLoopbackUpstream: boolean;
    readonly allowNonUserSessions: boolean;
    readonly requestTimeoutMs: number;
    readonly sessionListTtlMs: number;
    readonly extHost: string;
    readonly extPort: number;
    readonly extPath: string;
    readonly extAllowedOrigins: readonly string[];
    readonly extToken?: string;
  };
  readonly allowedHostDirs: readonly string[];
  readonly allowedWriteExtensions?: readonly string[];
  readonly auditLogPath?: string;
  readonly unknownHitLogPath?: string;
}

function readTokenFile(filePath: string): string {
  const resolved = path.resolve(filePath);
  const st = fs.lstatSync(resolved);
  if (st.isSymbolicLink()) {
    throw new Error(`Refusing to read token file through symlink: ${path.basename(resolved)}`);
  }
  if (!st.isFile() || st.size > MAX_TOKEN_FILE_BYTES) {
    throw new Error(`Token file must be a regular file <= ${MAX_TOKEN_FILE_BYTES} bytes`);
  }
  return fs.readFileSync(resolved, "utf8").trim();
}

function resolveSecret(
  envValue: string | undefined,
  fileValue: string | undefined,
  filePath: string | undefined,
): string | undefined {
  if (envValue !== undefined) {
    return envValue.trim();
  }
  if (fileValue !== undefined) {
    return fileValue.trim();
  }
  if (filePath) {
    return readTokenFile(filePath);
  }
  return undefined;
}

export interface ParsedCliArgs {
  configPath?: string;
  transport?: "stdio" | "http";
  adapterType?: "cli" | "ext";
  extHost?: string;
  extPort?: number;
  preset?: PresetName;
  allowPreview?: boolean;
  host?: string;
  port?: number;
  allowedDirs: string[];
  auditLogPath?: string;
  unknownHitLogPath?: string;
  cliPath?: string;
  mcpUrl?: string;
}

export function parseCliArgs(argv: readonly string[]): ParsedCliArgs {
  const result: ParsedCliArgs = { allowedDirs: [] };

  const requireValue = (flag: string, idx: number): string => {
    const val = argv[idx];
    if (!val) throw new Error(`Missing value for CLI flag ${flag}`);
    return val;
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    switch (arg) {
      case "--config":
        result.configPath = requireValue(arg, ++i);
        break;
      case "--transport": {
        const val = requireValue(arg, ++i);
        if (val !== "stdio" && val !== "http") {
          throw new Error(`Invalid --transport "${val}" (expected stdio or http)`);
        }
        result.transport = val;
        break;
      }
      case "--preset": {
        const val = requireValue(arg, ++i);
        result.preset = PresetNameSchema.parse(val);
        break;
      }
      case "--allow-preview":
        result.allowPreview = true;
        break;
      case "--host":
        result.host = requireValue(arg, ++i);
        break;
      case "--port":
        result.port = parseStrictPort(requireValue(arg, ++i), "--port");
        break;
      case "--allowed-dir":
        result.allowedDirs.push(requireValue(arg, ++i));
        break;
      case "--audit-log":
        result.auditLogPath = requireValue(arg, ++i);
        break;
      case "--unknown-log":
        result.unknownHitLogPath = requireValue(arg, ++i);
        break;
      case "--cli-path":
        result.cliPath = requireValue(arg, ++i);
        break;
      case "--cli-mcp-url":
        result.mcpUrl = requireValue(arg, ++i);
        break;
      case "--adapter": {
        const val = requireValue(arg, ++i);
        if (val !== "cli" && val !== "ext") {
          throw new Error(`Invalid --adapter "${val}" (expected cli or ext)`);
        }
        result.adapterType = val;
        break;
      }
      case "--ext-host":
        result.extHost = requireValue(arg, ++i);
        break;
      case "--ext-port":
        result.extPort = parseStrictPort(requireValue(arg, ++i), "--ext-port");
        break;
      default:
        throw new Error(`Unknown CLI argument: ${arg}`);
    }
  }

  return result;
}

export function loadServerConfig(
  argv: readonly string[] = [],
  env: NodeJS.ProcessEnv = process.env,
): ServerConfig {
  const cli = parseCliArgs(argv);
  const configPath = cli.configPath ?? env.JLCEDA_TYPED_MCP_CONFIG;

  let fileCfg: z.infer<typeof RawConfigFileSchema> = {};
  if (configPath) {
    const rawText = fs.readFileSync(path.resolve(configPath), "utf8");
    const parsedJson = JSON.parse(rawText) as unknown;
    fileCfg = RawConfigFileSchema.parse(parsedJson);
  }

  const preset: PresetName = cli.preset ?? fileCfg.preset ?? "standard";
  const allowPreview = cli.allowPreview === true || fileCfg.allowPreview === true;
  const transport: "stdio" | "http" = cli.transport ?? fileCfg.transport ?? "stdio";
  const httpHost = (cli.host ?? fileCfg.http?.host ?? "127.0.0.1").trim();
  const httpPort = cli.port ?? fileCfg.http?.port ?? 3781;
  const httpPath = fileCfg.http?.path ?? "/mcp";

  const httpToken =
    transport === "http"
      ? resolveSecret(env.JLCEDA_TYPED_MCP_TOKEN, fileCfg.http?.token, fileCfg.http?.tokenFile)
      : undefined;

  if (transport === "http") {
    if (!isLoopbackHost(httpHost)) {
      throw new Error(
        `Refusing to bind HTTP server to non-loopback host "${httpHost}". Only 127.0.0.1, ::1, or localhost are allowed.`,
      );
    }
    if (!httpToken) {
      throw new Error(
        "HTTP transport requires a mandatory auth token (Bearer). Set JLCEDA_TYPED_MCP_TOKEN or http.token/http.tokenFile.",
      );
    }
    if (httpToken.length < MIN_AUTH_TOKEN_LENGTH) {
      throw new Error(
        `HTTP Bearer token must be at least ${MIN_AUTH_TOKEN_LENGTH} characters long.`,
      );
    }
  }

  const adapterType: "cli" | "ext" = cli.adapterType ?? fileCfg.adapter?.type ?? "cli";
  const extHost = (cli.extHost ?? fileCfg.adapter?.extHost ?? "127.0.0.1").trim();
  const extPort = cli.extPort ?? fileCfg.adapter?.extPort ?? 8765;
  const extPath = fileCfg.adapter?.extPath ?? "/bridge/ws";
  const extAllowedOrigins = (fileCfg.adapter?.extAllowedOrigins ?? DEFAULT_EXT_BRIDGE_ALLOWED_ORIGINS).map(
    (origin) => normalizeExactOrigin(origin)!,
  );
  const extToken =
    adapterType === "ext"
      ? resolveSecret(env.JLCEDA_EXT_BRIDGE_TOKEN, fileCfg.adapter?.extToken, fileCfg.adapter?.extTokenFile)
      : undefined;

  if (adapterType === "ext") {
    if (!isLoopbackHost(extHost)) {
      throw new Error(`Refusing non-loopback .eext bridge host "${extHost}". Only loopback hosts are allowed.`);
    }
    if (!extToken) {
      throw new Error(
        "ext adapter mode requires a non-empty bridge auth token. Set JLCEDA_EXT_BRIDGE_TOKEN or adapter.extToken/extTokenFile.",
      );
    }
    if (extToken.length < MIN_AUTH_TOKEN_LENGTH) {
      throw new Error(
        `ext bridge auth token must be at least ${MIN_AUTH_TOKEN_LENGTH} characters long.`,
      );
    }
  }

  const cliOrEnvMcpUrl = cli.mcpUrl ?? env.JLCEDA_CLI_MCP_URL;
  const mcpUrl = cliOrEnvMcpUrl ?? fileCfg.adapter?.mcpUrl;
  const adapterMode: "stdio" | "http" =
    cliOrEnvMcpUrl !== undefined ? "http" : (fileCfg.adapter?.mode ?? (mcpUrl ? "http" : "stdio"));
  const allowNonLoopbackUpstream = fileCfg.adapter?.allowNonLoopbackUpstream ?? false;

  if (adapterType === "cli" && adapterMode === "http") {
    if (!mcpUrl) {
      throw new Error("adapter.mode='http' requires adapter.mcpUrl or JLCEDA_CLI_MCP_URL");
    }
    validateHttpUrl(mcpUrl, "upstream MCP URL");
    if (!allowNonLoopbackUpstream && !isLoopbackUrl(mcpUrl)) {
      throw new Error(
        `Refusing non-loopback upstream MCP URL "${sanitizeUrlForError(mcpUrl)}" unless adapter.allowNonLoopbackUpstream=true is explicitly set.`,
      );
    }
  }

  const cliPath = cli.cliPath ?? env.JLCEDA_CLI_PATH ?? fileCfg.adapter?.cliPath ?? "lceda-pro";
  if (!cliPath.trim() || CONTROL_CHAR_RE.test(cliPath)) {
    throw new Error("Invalid CLI path (must be non-empty and contain no control characters)");
  }

  const upstreamToken =
    adapterType === "cli" && adapterMode === "http"
      ? resolveSecret(env.JLCEDA_CLI_MCP_TOKEN, fileCfg.adapter?.upstreamToken, fileCfg.adapter?.upstreamTokenFile)
      : undefined;

  const allowedHostDirs = cli.allowedDirs.length > 0 ? cli.allowedDirs : (fileCfg.allowedHostDirs ?? []);
  const auditLogPath = cli.auditLogPath ?? fileCfg.auditLogPath;
  const unknownHitLogPath = cli.unknownHitLogPath ?? fileCfg.unknownHitLogPath;

  return {
    preset,
    allowPreview,
    overrides: fileCfg.overrides ?? {},
    transport,
    http: {
      host: httpHost,
      port: httpPort,
      path: httpPath,
      ...(httpToken !== undefined ? { token: httpToken } : {}),
    },
    adapter: {
      type: adapterType,
      mode: adapterMode,
      cliPath,
      ...(mcpUrl !== undefined ? { mcpUrl } : {}),
      ...(upstreamToken !== undefined ? { upstreamToken } : {}),
      allowNonLoopbackUpstream,
      allowNonUserSessions: fileCfg.adapter?.allowNonUserSessions ?? false,
      requestTimeoutMs: fileCfg.adapter?.requestTimeoutMs ?? 30_000,
      sessionListTtlMs: fileCfg.adapter?.sessionListTtlMs ?? 60_000,
      extHost,
      extPort,
      extPath,
      extAllowedOrigins,
      ...(extToken !== undefined ? { extToken } : {}),
    },
    allowedHostDirs,
    ...(fileCfg.allowedWriteExtensions !== undefined ? { allowedWriteExtensions: fileCfg.allowedWriteExtensions } : {}),
    ...(auditLogPath !== undefined ? { auditLogPath } : {}),
    ...(unknownHitLogPath !== undefined ? { unknownHitLogPath } : {}),
  };
}

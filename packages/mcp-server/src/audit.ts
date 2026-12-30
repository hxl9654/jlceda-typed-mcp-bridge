import fs from "node:fs";
import path from "node:path";

const SENSITIVE_KEY_RE =
  /(?:authorization|auth[-_]?header|proxy[-_]?auth|oauth|cookie|set[-_]?cookie|token|bearer|secret|password|passwd|pwd|passphrase|credential|private[-_]?key|api[-_]?key|access[-_]?key|session[-_]?id|session[-_]?token|access[-_]?token|refresh[-_]?token|id[-_]?token|x[-_]?auth|csrf|xsrf|hmac|jwt|otp|totp|ssh[-_]?key|dsn|connection[-_]?string|database[-_]?url|contenttext|contentbase64|^auth$|^sig$|^signature$|^headers$|^env$|^code$)/i;

const AUTH_SCHEME_RE = /\b((?:Bearer|Basic)\s+)[A-Za-z0-9._~+/=:%-]+/gi;

const SENSITIVE_QUERY_PARAM_RE =
  /([?&;](?:token|access_token|refresh_token|id_token|api_key|apikey|x-api-key|x-auth-token|authorization|key|access_key|auth|bearer|secret|client_secret|jwt|csrf|session|session_token|sig|signature|password|passwd|pwd|passphrase|credential|private_key|code|cookie|x-amz-[a-z0-9-]+)=)([^&#;\s]*)/gi;

const MAX_STRING_LEN = 2048;
const MAX_OBJECT_KEYS = 50;
const MAX_REDACT_NODES = 10_000;

export function redactString(value: string): string {
  let out = value.replace(AUTH_SCHEME_RE, "$1[REDACTED]");
  out = out.replace(SENSITIVE_QUERY_PARAM_RE, "$1[REDACTED]");
  if (out.length > MAX_STRING_LEN) {
    return `${out.slice(0, 128)}...[truncated ${out.length} chars]`;
  }
  return out;
}

export function redactValue(
  value: unknown,
  depth = 0,
  seen = new WeakSet<object>(),
  budget: { remaining: number } = { remaining: MAX_REDACT_NODES },
): unknown {
  budget.remaining -= 1;
  if (budget.remaining < 0) return "[TRUNCATED_BUDGET]";

  if (value === null || value === undefined) return value;
  if (typeof value === "string") return redactString(value);
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (typeof value === "bigint") return value.toString();
  if (typeof value !== "object") return "[REDACTED_NON_JSON]";

  if (value instanceof String || value instanceof Number || value instanceof Boolean) {
    return redactValue(value.valueOf(), depth, seen, budget);
  }
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? "[INVALID_DATE]" : value.toISOString();
  }
  if (value instanceof RegExp) {
    return redactString(value.toString());
  }
  if (value instanceof Error) {
    return {
      name: redactString(value.name),
      message: redactString(value.message),
    };
  }
  if (ArrayBuffer.isView(value)) {
    return `[BINARY ${value.byteLength} bytes]`;
  }
  if (value instanceof ArrayBuffer) {
    return `[BINARY ${value.byteLength} bytes]`;
  }

  if (depth >= 8) return "[TRUNCATED_DEPTH]";
  if (seen.has(value)) return "[CIRCULAR]";
  seen.add(value);

  try {
    if (Array.isArray(value)) {
      const sliced = value.length > 50 ? value.slice(0, 50) : value;
      const mapped = sliced.map((item) => redactValue(item, depth + 1, seen, budget));
      if (value.length > 50) {
        mapped.push(`[+${value.length - 50} items]`);
      }
      return mapped;
    }

    const out = Object.create(null) as Record<string, unknown>;
    let count = 0;
    let truncated = 0;
    for (const k of Object.keys(value)) {
      if (count >= MAX_OBJECT_KEYS) {
        truncated += 1;
        continue;
      }
      count += 1;
      const safeKey = redactString(k);
      if (k === "__proto__" || k === "constructor" || k === "prototype") {
        out[safeKey] = "[REDACTED_KEY]";
      } else if (SENSITIVE_KEY_RE.test(k)) {
        out[safeKey] = "[REDACTED]";
      } else {
        out[safeKey] = redactValue((value as Record<string, unknown>)[k], depth + 1, seen, budget);
      }
    }
    if (truncated > 0) {
      out.__truncatedKeys = truncated;
    }
    return out;
  } finally {
    seen.delete(value);
  }
}

export interface AuditEvent {
  readonly timestamp: string;
  readonly event: "tool_call" | "policy_deny" | "auth_deny" | "session_deny" | "adapter_error" | "commit_unknown";
  readonly tool?: string;
  readonly capability?: string;
  readonly surfaceKey?: string;
  readonly session?: string;
  readonly outcome: "ok" | "denied" | "error" | "commit_unknown";
  readonly durationMs?: number;
  readonly reason?: string;
  readonly args?: unknown;
  readonly meta?: Record<string, unknown>;
}

export interface UnknownHitEvent {
  readonly timestamp: string;
  readonly surfaceKey: string;
  readonly source: "policy" | "adapter" | "server";
  readonly tool?: string;
  readonly reason: string;
  readonly meta?: Record<string, unknown>;
}

export interface JsonlSink {
  writeLine(line: string): void;
}

function createWarnThrottle(): (err: unknown) => void {
  let lastWarnMs = 0;
  return (err: unknown): void => {
    const now = Date.now();
    if (now - lastWarnMs < 30_000) return;
    lastWarnMs = now;
    const msg = err instanceof Error ? err.message : String(err);
    process.stderr.write(`[jlceda-typed-mcp] audit sink write failed: ${redactString(msg)}\n`);
  };
}

function createFileSink(filePath: string): JsonlSink {
  const warn = createWarnThrottle();
  const resolved = path.resolve(filePath);
  try {
    fs.mkdirSync(path.dirname(resolved), { recursive: true, mode: 0o700 });
  } catch (err) {
    warn(err);
  }
  const openFlags =
    fs.constants.O_APPEND |
    fs.constants.O_CREAT |
    fs.constants.O_WRONLY |
    (typeof fs.constants.O_NOFOLLOW === "number" ? fs.constants.O_NOFOLLOW : 0);

  return {
    writeLine(line: string): void {
      let fd: number | undefined;
      try {
        try {
          const st = fs.lstatSync(resolved);
          if (st.isSymbolicLink()) {
            throw new Error("Refusing to write audit log to a symlink");
          }
        } catch (lstatErr) {
          if ((lstatErr as NodeJS.ErrnoException).code !== "ENOENT") {
            throw lstatErr;
          }
        }
        fd = fs.openSync(resolved, openFlags, 0o600);
        fs.writeFileSync(fd, `${line}\n`, "utf8");
      } catch (err) {
        warn(err);
      } finally {
        if (fd !== undefined) {
          try {
            fs.closeSync(fd);
          } catch {
            // Ignore close failures
          }
        }
      }
    },
  };
}

export interface AuditLoggerOptions {
  readonly auditLogPath?: string;
  readonly unknownHitLogPath?: string;
  readonly auditSink?: JsonlSink;
  readonly unknownHitSink?: JsonlSink;
}

export class AuditLogger {
  private readonly auditSink: JsonlSink | undefined;
  private readonly unknownHitSink: JsonlSink | undefined;
  private readonly warnAudit = createWarnThrottle();
  private readonly warnUnknown = createWarnThrottle();

  constructor(options: AuditLoggerOptions = {}) {
    this.auditSink = options.auditSink ?? (options.auditLogPath ? createFileSink(options.auditLogPath) : undefined);
    this.unknownHitSink =
      options.unknownHitSink ?? (options.unknownHitLogPath ? createFileSink(options.unknownHitLogPath) : undefined);
  }

  log(entry: Omit<AuditEvent, "timestamp">): void {
    if (!this.auditSink) return;
    try {
      const redacted = redactValue({
        timestamp: new Date().toISOString(),
        ...entry,
      });
      this.auditSink.writeLine(JSON.stringify(redacted));
    } catch (err) {
      this.warnAudit(err);
    }
  }

  logUnknownHit(entry: Omit<UnknownHitEvent, "timestamp">): void {
    if (!this.unknownHitSink) return;
    try {
      const redacted = redactValue({
        timestamp: new Date().toISOString(),
        ...entry,
      });
      this.unknownHitSink.writeLine(JSON.stringify(redacted));
    } catch (err) {
      this.warnUnknown(err);
    }
  }
}

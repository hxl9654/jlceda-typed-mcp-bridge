import crypto from "node:crypto";
import type { ZodRawShape, ZodTypeAny } from "zod";
import {
  isCapabilityEnabled,
  type CapabilityId,
  type CapabilityState,
  type ToolErrorEnvelope,
} from "@jlceda-typed-mcp/core";
import type { EdaAdapter } from "../adapters/adapter.js";
import { redactString, redactValue, type AuditLogger } from "../audit.js";

export interface ToolRuntimeContext {
  readonly capabilities: CapabilityState;
  readonly adapter: EdaAdapter;
  readonly audit: AuditLogger;
  readonly allowedHostDirs: readonly string[];
  readonly allowedWriteExtensions?: readonly string[];
}

export interface ToolCallOutput {
  [key: string]: unknown;
  content: Array<{ type: "text"; text: string }>;
  isError?: boolean;
}

export interface RegisteredToolDef {
  readonly name: string;
  readonly description: string;
  readonly capability: CapabilityId;
  readonly mutating: boolean;
  readonly inputShape: ZodRawShape;
  readonly inputSchema: ZodTypeAny;
  readonly handler: (input: Record<string, unknown>, ctx: ToolRuntimeContext) => Promise<ToolCallOutput>;
}

const AUDIT_ALLOWED_ARG_KEYS: ReadonlySet<string> = new Set([
  "session",
  "action",
  "kind",
  "domain",
  "scope",
  "target",
  "envQuery",
  "conversion",
  "className",
  "method",
  "formatName",
  "netlistType",
  "timeoutMs",
  "limit",
  "lenient",
  "noSchema",
  "maxProblems",
  "strict",
  "userInterface",
  "acknowledgeNotASandbox",
]);

const AUDIT_HASHED_ARG_KEYS: ReadonlySet<string> = new Set([
  "path",
  "directory",
  "file",
  "fileName",
  "templateName",
  "primitiveId",
]);

function shortHash(value: string): string {
  return crypto.createHash("sha256").update(value, "utf8").digest("hex").slice(0, 12);
}

function summarizeArgsForAudit(
  toolName: string,
  rawArgs: unknown,
  validated: boolean,
): Record<string, unknown> {
  if (!rawArgs || typeof rawArgs !== "object" || Array.isArray(rawArgs)) {
    return { argType: rawArgs === null ? "null" : Array.isArray(rawArgs) ? "array" : typeof rawArgs };
  }
  const out = Object.create(null) as Record<string, unknown>;
  let omittedKeys = 0;
  for (const [k, v] of Object.entries(rawArgs as Record<string, unknown>)) {
    if (k === "contentText" && typeof v === "string") {
      out.contentTextBytes = Buffer.byteLength(v, "utf8");
      continue;
    }
    if (k === "contentBase64" && typeof v === "string") {
      out.contentBase64Len = v.length;
      continue;
    }
    if (k === "code" && toolName === "eda_raw_invoke" && typeof v === "string") {
      out.codeBytes = Buffer.byteLength(v, "utf8");
      out.codeSha256Prefix = shortHash(v);
      continue;
    }
    if (k === "params" && Array.isArray(v)) {
      out.paramsCount = v.length;
      continue;
    }
    if (k === "primitiveIds" && Array.isArray(v)) {
      out.primitiveIdsCount = v.length;
      continue;
    }
    if (AUDIT_HASHED_ARG_KEYS.has(k) && typeof v === "string") {
      out[`${k}Len`] = v.length;
      out[`${k}Sha256Prefix`] = shortHash(v);
      continue;
    }
    if (AUDIT_ALLOWED_ARG_KEYS.has(k)) {
      if (validated) {
        out[k] = redactValue(v);
      } else if (v === null || typeof v === "boolean" || typeof v === "number") {
        out[k] = v;
      } else if (typeof v === "string") {
        out[k] = redactString(v.slice(0, 64));
      } else {
        out[`${k}Type`] = Array.isArray(v) ? "array" : typeof v;
      }
      continue;
    }
    omittedKeys += 1;
  }
  if (omittedKeys > 0) {
    out.omittedArgKeys = omittedKeys;
  }
  return out;
}

export function jsonOk(payload: unknown): ToolCallOutput {
  return {
    content: [{ type: "text", text: JSON.stringify({ ok: true, data: payload }, null, 2) }],
  };
}

export function jsonError(envelope: ToolErrorEnvelope): ToolCallOutput {
  return {
    isError: true,
    content: [{ type: "text", text: JSON.stringify(envelope, null, 2) }],
  };
}

const POLICY_ERROR_CODES: ReadonlySet<string> = new Set([
  "capability_disabled",
  "preview_disabled",
  "cli_only_in_ext_mode",
  "unknown_surface",
  "session_not_user",
  "path_denied",
  "invalid_input",
]);

function extractErrorCode(output: ToolCallOutput): string | undefined {
  if (!output.isError) return undefined;
  const text = output.content[0]?.text;
  if (!text) return undefined;
  try {
    const parsed = JSON.parse(text) as { code?: unknown };
    return typeof parsed.code === "string" ? parsed.code : undefined;
  } catch {
    return undefined;
  }
}

export function fromAdapterResult(
  result:
    | { ok: true; data: unknown }
    | {
        ok: false;
        code?: ToolErrorEnvelope["code"];
        message: string;
        capability?: CapabilityId;
        commitUnknown?: true;
        readbackRequired?: true;
        operation?: string;
        session?: string;
        details?: Record<string, unknown>;
      },
  extra?: { reviewRequired?: boolean },
): ToolCallOutput {
  if (result.ok) {
    return jsonOk(result.data);
  }
  const safeMessage = redactString(result.message);
  if (result.commitUnknown) {
    return jsonError({
      ok: false,
      code: "commit_unknown",
      message: safeMessage,
      commitUnknown: true,
      readbackRequired: true,
      ...(result.capability ? { capability: result.capability } : {}),
      ...(extra?.reviewRequired ? { reviewRequired: true } : {}),
      ...(result.operation || result.session
        ? {
            details: {
              ...(result.operation ? { operation: result.operation } : {}),
              ...(result.session ? { session: result.session } : {}),
            },
          }
        : {}),
    });
  }
  const safeDetails =
    result.details !== undefined
      ? (redactValue(result.details) as Record<string, unknown>)
      : undefined;
  return jsonError({
    ok: false,
    code: result.code ?? "upstream_error",
    message: safeMessage,
    ...(result.capability ? { capability: result.capability } : {}),
    ...(extra?.reviewRequired ? { reviewRequired: true } : {}),
    ...(safeDetails ? { details: safeDetails } : {}),
  });
}

export async function executeToolDef(
  def: RegisteredToolDef,
  rawArgs: Record<string, unknown>,
  ctx: ToolRuntimeContext,
): Promise<ToolCallOutput> {
  const started = Date.now();
  if (!isCapabilityEnabled(ctx.capabilities, def.capability)) {
    ctx.audit.log({
      event: "policy_deny",
      tool: def.name,
      capability: def.capability,
      outcome: "denied",
      reason: "capability_disabled",
    });
    return jsonError({
      ok: false,
      code: "capability_disabled",
      capability: def.capability,
      message: `Server policy denied tool "${def.name}": requires capability "${def.capability}", which is disabled on the MCP server.`,
      details: { deniedBy: "server" },
    });
  }

  const parsed = def.inputSchema.safeParse(rawArgs);
  if (!parsed.success) {
    ctx.audit.log({
      event: "policy_deny",
      tool: def.name,
      capability: def.capability,
      outcome: "denied",
      reason: "invalid_input",
      args: summarizeArgsForAudit(def.name, rawArgs, false),
    });
    return jsonError({
      ok: false,
      code: "invalid_input",
      message: redactString(parsed.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`).join("; ")),
    });
  }

  const data = parsed.data as Record<string, unknown>;
  const session = typeof data.session === "string" ? data.session.trim() || undefined : undefined;

  let output: ToolCallOutput;
  try {
    output = await def.handler(data, ctx);
  } catch (err) {
    const safeMsg = redactString(err instanceof Error ? err.message : String(err));
    ctx.audit.log({
      event: "adapter_error",
      tool: def.name,
      capability: def.capability,
      ...(session !== undefined ? { session } : {}),
      outcome: "error",
      durationMs: Date.now() - started,
      reason: safeMsg,
      args: summarizeArgsForAudit(def.name, data, true),
    });
    return jsonError({
      ok: false,
      code: "upstream_error",
      message: `Tool "${def.name}" failed: ${safeMsg}`,
    });
  }

  const errCode = extractErrorCode(output);
  const isPolicyDeny = errCode !== undefined && POLICY_ERROR_CODES.has(errCode);
  ctx.audit.log({
    event: !output.isError ? "tool_call" : isPolicyDeny ? "policy_deny" : "adapter_error",
    tool: def.name,
    capability: def.capability,
    ...(session !== undefined ? { session } : {}),
    outcome: !output.isError ? "ok" : isPolicyDeny ? "denied" : "error",
    ...(errCode ? { reason: errCode } : {}),
    durationMs: Date.now() - started,
    args: summarizeArgsForAudit(def.name, data, true),
  });

  return output;
}

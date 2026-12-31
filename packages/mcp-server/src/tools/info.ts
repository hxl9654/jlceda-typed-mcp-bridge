import { isCapabilityEnabled, validateHostPath } from "@jlceda-typed-mcp/core";
import { z } from "zod";
import { redactValue } from "../audit.js";
import { fromAdapterResult, jsonError, jsonOk, type RegisteredToolDef } from "./types.js";

const DocsShape = {
  action: z.enum(["help", "discover", "api", "external", "format"]),
  path: z.string().min(1).max(128).optional().describe("CLI command path for action=help"),
  query: z.string().min(1).max(200).optional().describe("Search keyword for discover or doc queries"),
  limit: z.number().int().min(1).max(50).optional(),
  className: z.string().min(1).max(128).optional(),
  method: z.string().min(1).max(128).optional(),
  formatName: z.string().min(1).max(128).optional(),
  session: z.string().min(1).max(128).optional(),
};
const DocsSchema = z.object(DocsShape);

const DiagnosticsShape = {
  action: z.enum(["sessions", "doctor", "mode_query", "functions", "format_validate", "log_find", "log_sort"]),
  file: z.string().min(1).max(1024).optional(),
  lenient: z.boolean().optional(),
  noSchema: z.boolean().optional(),
  maxProblems: z.number().int().min(1).max(500).optional(),
  session: z.string().min(1).max(128).optional(),
  timeoutMs: z.number().int().min(1000).max(120_000).optional(),
};
const DiagnosticsSchema = z.object(DiagnosticsShape);

export const INFO_TOOLS: readonly RegisteredToolDef[] = [
  {
    name: "eda_docs",
    description:
      "Query official lceda-pro CLI docs and command schemas (action: help | discover | api | external | format) (info.docs).",
    capability: "info.docs",
    mutating: false,
    inputShape: DocsShape,
    inputSchema: DocsSchema,
    handler: async (input, ctx) => {
      const action = String(input.action);
      if (action === "help") {
        const args: Record<string, unknown> = {};
        if (typeof input.path === "string") args.path = input.path;
        return fromAdapterResult(await ctx.adapter.callMetaTool("lceda-pro.help", args));
      }
      if (action === "discover") {
        if (typeof input.query !== "string" || !input.query.trim()) {
          return jsonError({ ok: false, code: "invalid_input", message: "query is required for action=discover" });
        }
        const args: Record<string, unknown> = { query: input.query };
        if (typeof input.limit === "number") args.limit = input.limit;
        return fromAdapterResult(await ctx.adapter.callMetaTool("lceda-pro.discover", args));
      }
      const cliPath = action === "api" ? "doc.api" : action === "external" ? "doc.external" : "doc.format";
      const payload: Record<string, unknown> = {};
      if (typeof input.className === "string") payload.className = input.className;
      if (typeof input.method === "string") payload.method = input.method;
      if (typeof input.query === "string") payload.query = input.query;
      if (typeof input.formatName === "string") payload.formatName = input.formatName;
      if (typeof input.session === "string") payload.session = input.session;
      return fromAdapterResult(await ctx.adapter.callCli(cliPath, payload));
    },
  },
  {
    name: "eda_diagnostics",
    description:
      "Run read-only diagnostics, session listing, format validation, or EDA log queries (action: sessions | doctor | mode_query | functions | format_validate | log_find | log_sort) (info.diagnostics).",
    capability: "info.diagnostics",
    mutating: false,
    inputShape: DiagnosticsShape,
    inputSchema: DiagnosticsSchema,
    handler: async (input, ctx) => {
      const action = String(input.action);
      switch (action) {
        case "sessions":
          return fromAdapterResult(await ctx.adapter.callCli("session.list", {}));
        case "doctor":
          return fromAdapterResult(await ctx.adapter.callCli("doctor", {}));
        case "mode_query":
          return fromAdapterResult(await ctx.adapter.callCli("mode.query", {}));
        case "functions": {
          const payload: Record<string, unknown> = {};
          if (typeof input.session === "string") payload.session = input.session;
          return fromAdapterResult(await ctx.adapter.callCli("functions", payload));
        }
        case "format_validate": {
          if (!isCapabilityEnabled(ctx.capabilities, "host.fs_read_allowlist")) {
            return jsonError({
              ok: false,
              code: "capability_disabled",
              capability: "host.fs_read_allowlist",
              message: 'Server policy denied action=format_validate: reading a host file requires capability "host.fs_read_allowlist".',
              details: { deniedBy: "server" },
            });
          }
          if (typeof input.file !== "string" || !input.file.trim()) {
            return jsonError({ ok: false, code: "invalid_input", message: "file is required for action=format_validate" });
          }
          const check = validateHostPath(input.file, { allowedHostDirs: ctx.allowedHostDirs, mode: "read" });
          if (!check.ok) {
            return jsonError({
              ok: false,
              code: "path_denied",
              message: `format.validate path denied (${check.code}): ${check.message}`,
            });
          }
          const cliInput: Record<string, unknown> = { file: check.resolvedPath };
          if (typeof input.lenient === "boolean") cliInput.lenient = input.lenient;
          if (typeof input.noSchema === "boolean") cliInput.noSchema = input.noSchema;
          if (typeof input.maxProblems === "number") cliInput.maxProblems = input.maxProblems;
          return fromAdapterResult(await ctx.adapter.callCli("format.validate", cliInput));
        }
        case "log_find":
        case "log_sort": {
          const method = action === "log_find" ? "find" : "sort";
          const session = typeof input.session === "string" ? input.session.trim() : "";
          const opts = {
            ...(session ? { session } : {}),
            ...(typeof input.timeoutMs === "number" ? { timeoutMs: input.timeoutMs } : {}),
          };
          const res = await ctx.adapter.invokeEda("sys_Log", method, { params: [] }, opts);
          return res.ok ? jsonOk(redactValue(res.data)) : fromAdapterResult(res);
        }
        default:
          return jsonError({ ok: false, code: "invalid_input", message: `Unsupported diagnostics action: ${action}` });
      }
    },
  },
];

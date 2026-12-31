import {
  SafeJsonRecord,
  SafeParamValue,
  isCapabilityEnabled,
  scanRawJsCode,
  validateCleanBasename,
  validateHostPath,
} from "@jlceda-typed-mcp/core";
import { z } from "zod";
import { redactValue } from "../audit.js";
import { fromAdapterResult, jsonError, jsonOk, type RegisteredToolDef } from "./types.js";

const UI_CONTROL_CHAR_RE = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;

const SourceImportShape = {
  session: z.string().min(1).max(128),
  action: z.enum([
    "pcb_set_netlist",
    "sch_set_netlist",
    "pcb_import_changes",
    "sch_import_changes",
    "symbol_update_source",
    "footprint_update_source",
    "set_document_source",
  ]),
  params: z.array(SafeParamValue).max(8),
  timeoutMs: z.number().int().min(1000).max(120_000).optional(),
};
const SourceImportSchema = z.object(SourceImportShape);

const BomTemplateShape = {
  session: z.string().min(1).max(128),
  domain: z.enum(["pcb", "sch"]),
  templateName: z.string().min(1).max(255),
  timeoutMs: z.number().int().min(1000).max(120_000).optional(),
};
const BomTemplateSchema = z.object(BomTemplateShape);

const AccountStatusShape = {
  session: z.string().min(1).max(128).optional(),
  action: z.enum(["auth_status", "user_info", "log_clear"]),
  timeoutMs: z.number().int().min(1000).max(120_000).optional(),
};
const AccountStatusSchema = z.object(AccountStatusShape);

const UiNotifyShape = {
  session: z.string().min(1).max(128),
  kind: z.enum(["toast", "info_box"]),
  message: z.string().min(1).max(1000),
  title: z.string().min(1).max(200).optional(),
  timeoutMs: z.number().int().min(1000).max(120_000).optional(),
};
const UiNotifySchema = z.object(UiNotifyShape);

const CliLifecycleShape = {
  action: z.enum(["open", "mode_switch", "activate", "stop"]),
  input: SafeJsonRecord.optional(),
};
const CliLifecycleSchema = z.object(CliLifecycleShape);

const CliOpenInputSchema = z
  .object({
    session: z.string().min(1).max(128).optional(),
    path: z.string().min(1).max(1024).optional(),
    file: z.string().min(1).max(1024).optional(),
    projectPath: z.string().min(1).max(1024).optional(),
    headless: z.boolean().optional(),
  })
  .strict();

const CliModeSwitchInputSchema = z
  .object({
    session: z.string().min(1).max(128).optional(),
    mode: z.enum(["ONLINE", "HALF_OFFLINE", "OFFLINE"]),
  })
  .strict();

const CliSessionOnlyInputSchema = z
  .object({
    session: z.string().min(1).max(128).optional(),
  })
  .strict();

const RawInvokeShape = {
  session: z.string().min(1).max(128),
  code: z.string().min(1).max(65_536),
  args: SafeJsonRecord.optional(),
  acknowledgeNotASandbox: z.boolean(),
  timeoutMs: z.number().int().min(1000).max(120_000).optional(),
};
const RawInvokeSchema = z.object(RawInvokeShape);

const IMPORT_MAP: Record<string, [string, string]> = {
  pcb_set_netlist: ["pcb_Net", "setNetlist"],
  sch_set_netlist: ["sch_Netlist", "setNetlist"],
  pcb_import_changes: ["pcb_Document", "importChanges"],
  sch_import_changes: ["sch_Document", "importChanges"],
  symbol_update_source: ["lib_Symbol", "updateDocumentSource"],
  footprint_update_source: ["lib_Footprint", "updateDocumentSource"],
  set_document_source: ["sys_FileManager", "setDocumentSource"],
};

function readOpts(input: Record<string, unknown>): { session?: string; timeoutMs?: number } {
  const session = typeof input.session === "string" ? input.session.trim() : "";
  return {
    ...(session ? { session } : {}),
    ...(typeof input.timeoutMs === "number" ? { timeoutMs: input.timeoutMs } : {}),
  };
}

function mutOpts(input: Record<string, unknown>): { session: string; mutating: true; requireUserSession: true; timeoutMs?: number } {
  return {
    session: String(input.session).trim(),
    mutating: true,
    requireUserSession: true,
    ...(typeof input.timeoutMs === "number" ? { timeoutMs: input.timeoutMs } : {}),
  };
}

export const SYSTEM_TOOLS: readonly RegisteredToolDef[] = [
  {
    name: "eda_source_import",
    description:
      "Set netlists, import SCH/PCB changes (pcb_import_changes -> pcb_Document.importChanges, sch_import_changes -> sch_Document.importChanges), or update symbol/footprint/document source strings (opt-in high-risk design.source_import).",
    capability: "design.source_import",
    mutating: true,
    inputShape: SourceImportShape,
    inputSchema: SourceImportSchema,
    handler: async (input, ctx) => {
      const target = IMPORT_MAP[String(input.action)]!;
      return fromAdapterResult(await ctx.adapter.invokeEda(target[0], target[1], { params: input.params }, mutOpts(input)));
    },
  },
  {
    name: "eda_bom_template_delete",
    description: "Delete a PCB or schematic BOM template (opt-in design.bom_template).",
    capability: "design.bom_template",
    mutating: true,
    inputShape: BomTemplateShape,
    inputSchema: BomTemplateSchema,
    handler: async (input, ctx) => {
      const baseCheck = validateCleanBasename(String(input.templateName).trim());
      if (!baseCheck.ok) {
        return jsonError({
          ok: false,
          code: "path_denied",
          message: `Invalid templateName (${baseCheck.code}): ${baseCheck.message}`,
        });
      }
      const ns = input.domain === "pcb" ? "pcb_ManufactureData" : "sch_ManufactureData";
      return fromAdapterResult(await ctx.adapter.invokeEda(ns, "deleteBomTemplate", { params: [baseCheck.name] }, mutOpts(input)));
    },
  },
  {
    name: "eda_account_env",
    description: "Query auth status / user info or clear editor logs (opt-in host.account_env_logs).",
    capability: "host.account_env_logs",
    mutating: true,
    inputShape: AccountStatusShape,
    inputSchema: AccountStatusSchema,
    handler: async (input, ctx) => {
      if (input.action === "auth_status") {
        const res = await ctx.adapter.callCli("auth.status", {});
        return res.ok ? jsonOk(redactValue(res.data)) : fromAdapterResult(res);
      }
      if (input.action === "user_info") {
        const session = typeof input.session === "string" ? input.session.trim() : "";
        if (!session) {
          return jsonError({ ok: false, code: "invalid_input", message: "session is required for user_info" });
        }
        return fromAdapterResult(
          await ctx.adapter.invokeEda("sys_Environment", "getUserInfo", { params: [] }, {
            ...readOpts(input),
            session,
            requireUserSession: true,
          }),
        );
      }
      const session = typeof input.session === "string" ? input.session.trim() : "";
      if (!session) {
        return jsonError({ ok: false, code: "invalid_input", message: "session is required for log_clear" });
      }
      return fromAdapterResult(await ctx.adapter.invokeEda("sys_Log", "clear", { params: [] }, mutOpts(input)));
    },
  },
  {
    name: "eda_ui_notify",
    description: "Show a toast notification or information message box inside the editor (opt-in ui.dialogs).",
    capability: "ui.dialogs",
    mutating: true,
    inputShape: UiNotifyShape,
    inputSchema: UiNotifySchema,
    handler: async (input, ctx) => {
      const opts = { ...readOpts(input), requireUserSession: true };
      const message = String(input.message).replace(UI_CONTROL_CHAR_RE, "");
      const title = typeof input.title === "string" ? input.title.replace(UI_CONTROL_CHAR_RE, "") : "jlceda-typed-mcp";
      if (!message.trim()) {
        return jsonError({ ok: false, code: "invalid_input", message: "message must not be empty after sanitization" });
      }
      if (input.kind === "toast") {
        return fromAdapterResult(
          await ctx.adapter.invokeEda("sys_ToastMessage", "showMessage", { params: [message] }, opts),
        );
      }
      return fromAdapterResult(
        await ctx.adapter.invokeEda(
          "sys_MessageBox",
          "showInformationMessage",
          { params: [message, title || "jlceda-typed-mcp"] },
          opts,
        ),
      );
    },
  },
  {
    name: "eda_cli_lifecycle",
    description: "CLI-only lifecycle commands: open, mode.switch, activate, stop (opt-in escape.cli_lifecycle).",
    capability: "escape.cli_lifecycle",
    mutating: true,
    inputShape: CliLifecycleShape,
    inputSchema: CliLifecycleSchema,
    handler: async (input, ctx) => {
      const action = String(input.action);
      const rawInput = (input.input as Record<string, unknown> | undefined) ?? {};
      let validatedInput: Record<string, unknown>;

      if (action === "open") {
        const parsed = CliOpenInputSchema.safeParse(rawInput);
        if (!parsed.success) {
          return jsonError({
            ok: false,
            code: "invalid_input",
            message: parsed.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`).join("; "),
          });
        }
        validatedInput = { ...parsed.data };
        for (const key of ["path", "file", "projectPath"] as const) {
          const val = parsed.data[key];
          if (typeof val === "string") {
            if (!isCapabilityEnabled(ctx.capabilities, "host.fs_read_allowlist")) {
              return jsonError({
                ok: false,
                code: "capability_disabled",
                capability: "host.fs_read_allowlist",
                message: `Server policy denied eda_cli_lifecycle(open) with "${key}": requires capability "host.fs_read_allowlist".`,
                details: { deniedBy: "server" },
              });
            }
            const check = validateHostPath(val, { allowedHostDirs: ctx.allowedHostDirs, mode: "read" });
            if (!check.ok) {
              return jsonError({
                ok: false,
                code: "path_denied",
                message: `open ${key} denied (${check.code}): ${check.message}`,
              });
            }
            validatedInput[key] = check.resolvedPath;
          }
        }
      } else if (action === "mode_switch") {
        const parsed = CliModeSwitchInputSchema.safeParse(rawInput);
        if (!parsed.success) {
          return jsonError({
            ok: false,
            code: "invalid_input",
            message: parsed.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`).join("; "),
          });
        }
        validatedInput = { ...parsed.data };
      } else {
        const parsed = CliSessionOnlyInputSchema.safeParse(rawInput);
        if (!parsed.success) {
          return jsonError({
            ok: false,
            code: "invalid_input",
            message: parsed.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`).join("; "),
          });
        }
        validatedInput = { ...parsed.data };
      }

      const cliPath = action === "mode_switch" ? "mode.switch" : action;
      const session = typeof validatedInput.session === "string" ? validatedInput.session.trim() : "";
      return fromAdapterResult(
        await ctx.adapter.callCli(cliPath, validatedInput, {
          mutating: true,
          ...(session ? { session, requireUserSession: true } : {}),
        }),
      );
    },
  },
  {
    name: "eda_raw_invoke",
    description:
      "Opt-in raw JS escape hatch guarded by static js-guard (defense-in-depth ONLY, NOT a sandbox). Requires acknowledgeNotASandbox=true (escape.raw_invoke, CLI mode only).",
    capability: "escape.raw_invoke",
    mutating: true,
    inputShape: RawInvokeShape,
    inputSchema: RawInvokeSchema,
    handler: async (input, ctx) => {
      if (input.acknowledgeNotASandbox !== true) {
        return jsonError({
          ok: false,
          code: "invalid_input",
          capability: "escape.raw_invoke",
          message: "acknowledgeNotASandbox must be explicitly set to true before calling eda_raw_invoke.",
        });
      }
      if (!ctx.adapter.invokeRawJs) {
        return jsonError({
          ok: false,
          code: "cli_only_in_ext_mode",
          capability: "escape.raw_invoke",
          message: "Current adapter does not support escape.raw_invoke.",
        });
      }
      const code = String(input.code);
      const scan = scanRawJsCode(code, { capabilities: ctx.capabilities });
      if (!scan.ok) {
        return jsonError({
          ok: false,
          code: "unknown_surface",
          capability: "escape.raw_invoke",
          message: `js-guard rejected raw JS (defense-in-depth, NOT a sandbox): ${scan.violations.map((v) => `${v.rule}: ${v.detail}`).join("; ")}`,
          details: { violations: scan.violations, notASandbox: true },
        });
      }
      return fromAdapterResult(
        await ctx.adapter.invokeRawJs(
          code,
          (input.args as Record<string, unknown> | undefined) ?? {},
          mutOpts(input),
        ),
      );
    },
  },
];

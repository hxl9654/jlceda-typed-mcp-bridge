import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { resolveCapabilities } from "@jlceda-typed-mcp/core";
import { AuditLogger } from "../src/audit.js";
import { CliAdapter, type McpToolCaller } from "../src/adapters/cli-adapter.js";
import { createMcpServer } from "../src/server.js";
import { ALL_TOOLS, executeToolDef } from "../src/tools/index.js";

function makeFakeCaller(): { caller: McpToolCaller; calls: Array<{ name: string; args: Record<string, unknown> }> } {
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const caller: McpToolCaller = {
    async callTool(name, args) {
      calls.push({ name, args });
      if (name === "lceda-pro.call" && args.path === "session.list") {
        return {
          content: [{ type: "text", text: JSON.stringify({ ok: true, data: [{ sessionId: "u1", renderId: 1, origin: "user" }] }) }],
        };
      }
      return {
        content: [{ type: "text", text: JSON.stringify({ ok: true, data: { mocked: true, call: args.path ?? name } }) }],
      };
    },
    async close() {},
  };
  return { caller, calls };
}

async function listToolsForPreset(
  preset: "review" | "standard" | "strict",
  overrides: Record<string, boolean> = {},
): Promise<string[]> {
  const { caller } = makeFakeCaller();
  const capabilities = resolveCapabilities(preset, overrides, "cli");
  const audit = new AuditLogger();
  const adapter = new CliAdapter({ capabilities, audit, caller });
  const mcpServer = createMcpServer({ capabilities, adapter, audit, allowedHostDirs: [] });
  const [clientTx, serverTx] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test-client", version: "0.0.1" });

  await Promise.all([mcpServer.connect(serverTx), client.connect(clientTx)]);
  const listed = await client.listTools();
  await Promise.all([client.close(), mcpServer.close()]);
  return listed.tools.map((t) => t.name).sort();
}

describe("MCP server capability gating & consolidated 29-tool surface", () => {
  let tempRoot: string;
  let allowedDir: string;
  let outsideDir: string;

  beforeEach(() => {
    // Resolve Windows 8.3 short temp paths (e.g. RUNNER~1 on GitHub Actions) to canonical long names.
    tempRoot = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "jlceda-srv-")));
    allowedDir = path.join(tempRoot, "exports");
    outsideDir = path.join(tempRoot, "outside");
    fs.mkdirSync(allowedDir, { recursive: true });
    fs.mkdirSync(outsideDir, { recursive: true });
  });

  afterEach(() => {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  it("keeps tool surface compact across presets (strict=0, review=7, standard=15, total=29)", async () => {
    expect(ALL_TOOLS).toHaveLength(29);
    expect(await listToolsForPreset("strict")).toEqual([]);

    const reviewTools = await listToolsForPreset("review");
    expect(reviewTools).toEqual([
      "eda_diagnostics",
      "eda_docs",
      "eda_export_read",
      "eda_lib_read",
      "eda_pcb_read",
      "eda_project_read",
      "eda_sch_read",
    ]);

    const standardTools = await listToolsForPreset("standard");
    expect(standardTools).toHaveLength(15);
    expect(standardTools).toContain("eda_sch_edit");
    expect(standardTools).toContain("eda_pcb_primitive");
    expect(standardTools).toContain("eda_pcb_layer");
    expect(standardTools).toContain("eda_pcb_drc_edit");
    expect(standardTools).toContain("eda_pcb_doc_edit");
    expect(standardTools).not.toContain("eda_export_save");

    const withExport = await listToolsForPreset("standard", { "host.fs_write_allowlist": true });
    expect(withExport).toContain("eda_export_save");
    expect(withExport).toHaveLength(16);
  });

  it("rejects direct execution of a disabled tool before touching the adapter", async () => {
    const { caller, calls } = makeFakeCaller();
    const capabilities = resolveCapabilities("review");
    const audit = new AuditLogger();
    const adapter = new CliAdapter({ capabilities, audit, caller });
    const drcEdit = ALL_TOOLS.find((t) => t.name === "eda_pcb_drc_edit")!;

    const res = await executeToolDef(
      drcEdit,
      { session: "u1", action: "create_net_class", params: ["PWR", ["GND"], { r: 255, g: 0, b: 0, alpha: 1 }] },
      { capabilities, adapter, audit, allowedHostDirs: [] },
    );
    expect(res.isError).toBe(true);
    expect(res.content[0]!.text).toContain("capability_disabled");
    expect(calls).toHaveLength(0);
  });

  it("enforces path-guard strictly in eda_export_save, normalizes forward-slash URI, and marks .svg reviewRequired", async () => {
    const { caller, calls } = makeFakeCaller();
    const capabilities = resolveCapabilities("standard", { "host.fs_write_allowlist": true });
    const audit = new AuditLogger();
    const adapter = new CliAdapter({ capabilities, audit, caller });
    const exportTool = ALL_TOOLS.find((t) => t.name === "eda_export_save")!;
    const ctx = { capabilities, adapter, audit, allowedHostDirs: [allowedDir] };

    const exeRes = await executeToolDef(
      exportTool,
      { session: "u1", directory: allowedDir, fileName: "bad.exe", contentText: "mz" },
      ctx,
    );
    expect(exeRes.isError).toBe(true);
    expect(exeRes.content[0]!.text).toContain("denied_extension");

    const outRes = await executeToolDef(
      exportTool,
      { session: "u1", directory: outsideDir, fileName: "bom.csv", contentText: "a,b" },
      ctx,
    );
    expect(outRes.isError).toBe(true);
    expect(outRes.content[0]!.text).toContain("outside_allowed_host_dirs");

    const bothRes = await executeToolDef(
      exportTool,
      { session: "u1", directory: allowedDir, fileName: "bom.csv", contentText: "a", contentBase64: "YQ==" },
      ctx,
    );
    expect(bothRes.isError).toBe(true);
    expect(bothRes.content[0]!.text).toContain("invalid_input");
    expect(calls).toHaveLength(0);

    const svgRes = await executeToolDef(
      exportTool,
      { session: "u1", directory: allowedDir, fileName: "schematic.svg", contentText: "<svg/>" },
      ctx,
    );
    expect(svgRes.isError).toBeUndefined();
    const parsed = JSON.parse(svgRes.content[0]!.text) as { ok: boolean; data: { reviewRequired: boolean } };
    expect(parsed.ok).toBe(true);
    expect(parsed.data.reviewRequired).toBe(true);

    const saveCall = calls.find((c) => c.args.path === "invoke");
    const saveArgs = (saveCall?.args.input as { args?: { directory?: string; fileName?: string } } | undefined)?.args;
    expect(saveArgs?.directory?.endsWith("/")).toBe(true);
    expect(saveArgs?.directory).not.toContain("\\");
    expect(saveArgs?.fileName).toBe("schematic.svg");
  });

  it("redacts adapter errors, catches handler throws, enforces basename checks, and marks eda_account_env mutating", async () => {
    const auditLines: string[] = [];
    const audit = new AuditLogger({ auditSink: { writeLine: (l) => auditLines.push(l) } });
    const caps = resolveCapabilities("standard", { "design.bom_template": true, "host.account_env_logs": true });
    const { caller } = makeFakeCaller();
    const adapter = new CliAdapter({ capabilities: caps, audit, caller });
    const ctx = { capabilities: caps, adapter, audit, allowedHostDirs: [allowedDir] };

    // eda_account_env is marked mutating because of log_clear
    const accountTool = ALL_TOOLS.find((t) => t.name === "eda_account_env")!;
    expect(accountTool.mutating).toBe(true);

    // eda_export_read rejects unsafe fileName
    const exportRead = ALL_TOOLS.find((t) => t.name === "eda_export_read")!;
    const badName = await executeToolDef(exportRead, { session: "u1", action: "sch_bom", fileName: "../evil.csv" }, ctx);
    expect(badName.isError).toBe(true);
    expect(badName.content[0]!.text).toContain("path_denied");

    // eda_bom_template_delete rejects unsafe templateName
    const bomDel = ALL_TOOLS.find((t) => t.name === "eda_bom_template_delete")!;
    const badTpl = await executeToolDef(bomDel, { session: "u1", domain: "pcb", templateName: "sub/tpl" }, ctx);
    expect(badTpl.isError).toBe(true);
    expect(badTpl.content[0]!.text).toContain("path_denied");

    // executeToolDef handles null rawArgs without throwing TypeError
    const nullArgsRes = await executeToolDef(exportRead, null as unknown as Record<string, unknown>, ctx);
    expect(nullArgsRes.isError).toBe(true);
    expect(nullArgsRes.content[0]!.text).toContain("invalid_input");

    // eda_cli_lifecycle validates per-action input & gates open paths
    const lifeCaps = resolveCapabilities("review", { "escape.cli_lifecycle": true }, "cli");
    const lifeAdapter = new CliAdapter({ capabilities: lifeCaps, audit, caller });
    const lifeTool = ALL_TOOLS.find((t) => t.name === "eda_cli_lifecycle")!;
    const badOpen = await executeToolDef(
      lifeTool,
      { action: "open", input: { path: "C:\\Windows\\system32\\cmd.exe" } },
      { capabilities: lifeCaps, adapter: lifeAdapter, audit, allowedHostDirs: [allowedDir] },
    );
    expect(badOpen.isError).toBe(true);
    expect(badOpen.content[0]!.text).toContain("capability_disabled");

    // eda_export_save redacts adapter error messages
    const fsErrCaps = resolveCapabilities("review", { "host.fs_write_allowlist": true }, "cli");
    const leakCaller: McpToolCaller = {
      async callTool(_name, args) {
        if (args.path === "session.list") {
          return { content: [{ type: "text", text: JSON.stringify({ ok: true, data: [{ sessionId: "u1", renderId: 1, origin: "user" }] }) }] };
        }
        return { isError: true, content: [{ type: "text", text: "boom Authorization: Bearer leaked-export-tok" }] };
      },
      async close() {},
    };
    const fsErrAdapter = new CliAdapter({ capabilities: fsErrCaps, audit, caller: leakCaller });
    const saveTool = ALL_TOOLS.find((t) => t.name === "eda_export_save")!;
    const saveFail = await executeToolDef(
      saveTool,
      { session: "u1", directory: allowedDir, fileName: "bom.csv", contentText: "a,b" },
      { capabilities: fsErrCaps, adapter: fsErrAdapter, audit, allowedHostDirs: [allowedDir] },
    );
    expect(saveFail.isError).toBe(true);
    expect(saveFail.content[0]!.text).not.toContain("leaked-export-tok");
    expect(saveFail.content[0]!.text).toContain("[REDACTED]");

    // fromAdapterResult redacts Bearer tokens in error messages
    const { fromAdapterResult } = await import("../src/tools/types.js");
    const redactedErr = fromAdapterResult({ ok: false, message: "Upstream failed: Bearer super-secret-tok" });
    expect(redactedErr.content[0]!.text).not.toContain("super-secret-tok");
    expect(redactedErr.content[0]!.text).toContain("[REDACTED]");

    // executeToolDef catches handler throws and audits safely
    const throwingDef = {
      ...exportRead,
      name: "eda_test_throw",
      handler: async () => {
        throw new Error("boom Bearer leaked-tok");
      },
    };
    const thrownRes = await executeToolDef(throwingDef, { action: "screenshot" }, ctx);
    expect(thrownRes.isError).toBe(true);
    expect(thrownRes.content[0]!.text).not.toContain("leaked-tok");
    expect(auditLines.every((l) => !l.includes("leaked-tok"))).toBe(true);
  });
});

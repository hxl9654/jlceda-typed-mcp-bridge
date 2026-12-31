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

  it("exposes pcb_PrimitiveComponent create/modify/delete and documents importChanges/toggleToWorkspace", async () => {
    const { caller, calls } = makeFakeCaller();
    const capabilities = resolveCapabilities("standard", {
      "design.source_import": true,
      "design.project_manage": true,
    });
    const audit = new AuditLogger();
    const adapter = new CliAdapter({ capabilities, audit, caller });
    const ctx = { capabilities, adapter, audit, allowedHostDirs: [] };

    const pcbPrim = ALL_TOOLS.find((t) => t.name === "eda_pcb_primitive")!;
    expect(pcbPrim.description).toContain("component");
    expect(pcbPrim.description).toContain("modify/move");

    const sourceImport = ALL_TOOLS.find((t) => t.name === "eda_source_import")!;
    expect(sourceImport.description).toContain("pcb_import_changes -> pcb_Document.importChanges");
    expect(sourceImport.description).toContain("sch_import_changes -> sch_Document.importChanges");

    const projectManage = ALL_TOOLS.find((t) => t.name === "eda_project_manage")!;
    expect(projectManage.description).toContain("toggle_workspace -> dmt_Workspace.toggleToWorkspace");

    const createRes = await executeToolDef(
      pcbPrim,
      {
        session: "u1",
        action: "create",
        kind: "component",
        params: [{ libraryUuid: "lib-1", uuid: "dev-1" }, 1, 100, 200, 90, false],
      },
      ctx,
    );
    expect(createRes.isError).toBeUndefined();

    const modifyRes = await executeToolDef(
      pcbPrim,
      {
        session: "u1",
        action: "modify",
        kind: "component",
        primitiveId: "cmp-1",
        properties: { x: 150, y: 250, rotation: 180 },
      },
      ctx,
    );
    expect(modifyRes.isError).toBeUndefined();

    const deleteRes = await executeToolDef(
      pcbPrim,
      {
        session: "u1",
        action: "delete",
        kind: "component",
        primitiveId: "cmp-1",
      },
      ctx,
    );
    expect(deleteRes.isError).toBeUndefined();

    const invoked = calls
      .filter((c) => c.args.path === "invoke")
      .map((c) => (c.args.input as { code?: string; args?: { params?: unknown[] } }) ?? {});
    expect(invoked).toHaveLength(3);
    expect(invoked[0]?.code).toContain("eda.pcb_PrimitiveComponent.create");
    expect(invoked[0]?.args?.params).toEqual([{ libraryUuid: "lib-1", uuid: "dev-1" }, 1, 100, 200, 90, false]);
    expect(invoked[1]?.code).toContain("eda.pcb_PrimitiveComponent.modify");
    expect(invoked[1]?.args?.params).toEqual(["cmp-1", { x: 150, y: 250, rotation: 180 }]);
    expect(invoked[2]?.code).toContain("eda.pcb_PrimitiveComponent.delete");
    expect(invoked[2]?.args?.params).toEqual(["cmp-1"]);
  });

  it("guards unsupported primitive ops and routes copper pour, layer count, bbox, readiness, net label, and lib/project ops", async () => {
    const { caller, calls } = makeFakeCaller();
    const capabilities = resolveCapabilities("standard", {
      "design.source_import": true,
      "design.project_manage": true,
      "design.lib_delete": true,
    });
    const audit = new AuditLogger();
    const adapter = new CliAdapter({ capabilities, audit, caller });
    const ctx = { capabilities, adapter, audit, allowedHostDirs: [] };

    const pcbPrim = ALL_TOOLS.find((t) => t.name === "eda_pcb_primitive")!;
    const badPoured = await executeToolDef(pcbPrim, { session: "u1", action: "create", kind: "poured", params: [] }, ctx);
    expect(badPoured.isError).toBe(true);
    expect(badPoured.content[0]!.text).toContain("invalid_input");

    const badAttr = await executeToolDef(pcbPrim, { session: "u1", action: "create", kind: "attribute", params: [] }, ctx);
    expect(badAttr.isError).toBe(true);
    expect(badAttr.content[0]!.text).toContain("invalid_input");

    const pourCreate = await executeToolDef(
      pcbPrim,
      { session: "u1", action: "create", kind: "pour", params: ["GND", 1, [0, 0, "L", 10, 0, 10, 10, 0, 10, 0, 0]] },
      ctx,
    );
    expect(pourCreate.isError).toBeUndefined();

    const pcbLayer = ALL_TOOLS.find((t) => t.name === "eda_pcb_layer")!;
    expect((await executeToolDef(pcbLayer, { session: "u1", action: "set_copper_layers", params: [2] }, ctx)).isError).toBeUndefined();

    const pcbDocEdit = ALL_TOOLS.find((t) => t.name === "eda_pcb_doc_edit")!;
    expect((await executeToolDef(pcbDocEdit, { session: "u1", action: "rebuild_pours" }, ctx)).isError).toBeUndefined();

    const pcbRead = ALL_TOOLS.find((t) => t.name === "eda_pcb_read")!;
    expect((await executeToolDef(pcbRead, { session: "u1", action: "primitives_bbox", params: [["p1"]] }, ctx)).isError).toBeUndefined();

    const projectRead = ALL_TOOLS.find((t) => t.name === "eda_project_read")!;
    expect((await executeToolDef(projectRead, { session: "u1", action: "project_wait_ready", params: ["proj-1", 5000] }, ctx)).isError).toBeUndefined();

    const schRead = ALL_TOOLS.find((t) => t.name === "eda_sch_read")!;
    expect((await executeToolDef(schRead, { session: "u1", action: "wait_docs_consistent" }, ctx)).isError).toBeUndefined();
    expect((await executeToolDef(schRead, { session: "u1", action: "render_region", params: [{ region: { minX: 0, minY: 0, maxX: 10, maxY: 10 } }] }, ctx)).isError).toBeUndefined();

    const schEdit = ALL_TOOLS.find((t) => t.name === "eda_sch_edit")!;
    expect((await executeToolDef(schEdit, { session: "u1", action: "create_net_label", params: [10, 20, "VCC"] }, ctx)).isError).toBeUndefined();

    const libRead = ALL_TOOLS.find((t) => t.name === "eda_lib_read")!;
    expect((await executeToolDef(libRead, { session: "u1", action: "batch_search_devices", params: [{ queries: [] }] }, ctx)).isError).toBeUndefined();

    const projCreate = ALL_TOOLS.find((t) => t.name === "eda_project_create")!;
    expect((await executeToolDef(projCreate, { session: "u1", action: "modify_name", kind: "pcb", params: ["pcb-1", "Main"] }, ctx)).isError).toBeUndefined();

    const libCreate = ALL_TOOLS.find((t) => t.name === "eda_lib_create")!;
    expect((await executeToolDef(libCreate, { session: "u1", action: "copy", kind: "device", params: ["d1", "l1", "l2"] }, ctx)).isError).toBeUndefined();

    const invoked = calls
      .filter((c) => c.args.path === "invoke")
      .map((c) => (c.args.input as { code?: string })?.code ?? "");
    expect(invoked.some((c) => c.includes("eda.pcb_PrimitivePour.create") && c.includes("__params[2]"))).toBe(true);
    expect(invoked.some((c) => c.includes("eda.pcb_Layer.setTheNumberOfCopperLayers"))).toBe(true);
    expect(invoked.some((c) => c.includes("eda.pcb_PrimitivePour.rebuildAllCopperRegions"))).toBe(true);
    expect(invoked.some((c) => c.includes("eda.pcb_Primitive.getPrimitivesBBox"))).toBe(true);
    expect(invoked.some((c) => c.includes("eda.dmt_Project.waitForReady"))).toBe(true);
    expect(invoked.some((c) => c.includes("eda.sch_Document.waitForAllDocsConsistent"))).toBe(true);
    expect(invoked.some((c) => c.includes("eda.sch_Document.renderRegion") && c.includes("__toB64"))).toBe(true);
    expect(invoked.some((c) => c.includes("eda.sch_PrimitiveAttribute.createNetLabel"))).toBe(true);
    expect(invoked.some((c) => c.includes("eda.lib_Device.batchSearchDevices"))).toBe(true);
    expect(invoked.some((c) => c.includes("eda.dmt_Pcb.modifyPcbName"))).toBe(true);
    expect(invoked.some((c) => c.includes("eda.lib_Device.copy"))).toBe(true);
  });

  it("supports batch-2 exports, comparisons, origin/ratline/3D reads, safe source ops, and allowlisted mkdir", async () => {
    const { caller, calls } = makeFakeCaller();
    const capabilities = resolveCapabilities("standard", { "host.fs_write_allowlist": true });
    const audit = new AuditLogger();
    const adapter = new CliAdapter({ capabilities, audit, caller });
    const ctx = { capabilities, adapter, audit, allowedHostDirs: [allowedDir] };

    const exportRead = ALL_TOOLS.find((t) => t.name === "eda_export_read")!;
    expect(
      (await executeToolDef(exportRead, { session: "u1", action: "sch_document_file", params: ["sch.pdf", "PDF", {}, "All Schematic"] }, ctx)).isError,
    ).toBeUndefined();
    expect((await executeToolDef(exportRead, { session: "u1", action: "pcb_ibom", fileName: "ibom.html" }, ctx)).isError).toBeUndefined();
    expect((await executeToolDef(exportRead, { session: "u1", action: "pcb_manufacture_data" }, ctx)).isError).toBeUndefined();
    expect((await executeToolDef(exportRead, { session: "u1", action: "fm_project_file", params: ["proj.epro2"] }, ctx)).isError).toBeUndefined();

    const projectRead = ALL_TOOLS.find((t) => t.name === "eda_project_read")!;
    expect((await executeToolDef(projectRead, { session: "u1", action: "compare_netlist", params: ["a", "b"] }, ctx)).isError).toBeUndefined();
    expect((await executeToolDef(projectRead, { session: "u1", action: "frontend_unit" }, ctx)).isError).toBeUndefined();
    expect((await executeToolDef(projectRead, { session: "u1", action: "env", envQuery: "is_offline" }, ctx)).isError).toBeUndefined();

    const pcbRead = ALL_TOOLS.find((t) => t.name === "eda_pcb_read")!;
    expect((await executeToolDef(pcbRead, { session: "u1", action: "ratline_status" }, ctx)).isError).toBeUndefined();
    expect((await executeToolDef(pcbRead, { session: "u1", action: "canvas_to_data_origin", params: [10, 20] }, ctx)).isError).toBeUndefined();
    expect((await executeToolDef(pcbRead, { session: "u1", action: "preview3d_camera" }, ctx)).isError).toBeUndefined();

    const schEdit = ALL_TOOLS.find((t) => t.name === "eda_sch_edit")!;
    expect((await executeToolDef(schEdit, { session: "u1", action: "source_add_net_label", params: [{}] }, ctx)).isError).toBeUndefined();

    const exportSave = ALL_TOOLS.find((t) => t.name === "eda_export_save")!;
    const subDir = path.join(allowedDir, "sub");
    const badMkdir = await executeToolDef(exportSave, { session: "u1", action: "mkdir", directory: outsideDir }, ctx);
    expect(badMkdir.isError).toBe(true);
    expect(badMkdir.content[0]!.text).toContain("path_denied");
    const okMkdir = await executeToolDef(exportSave, { session: "u1", action: "mkdir", directory: subDir }, ctx);
    expect(okMkdir.isError).toBeUndefined();

    const invoked = calls
      .filter((c) => c.args.path === "invoke")
      .map((c) => (c.args.input as { code?: string })?.code ?? "");
    expect(invoked.some((c) => c.includes("eda.sch_ManufactureData.getExportDocumentFile"))).toBe(true);
    expect(invoked.some((c) => c.includes("eda.pcb_ManufactureData.getInteractiveBomFile"))).toBe(true);
    expect(invoked.some((c) => c.includes("eda.sys_Tool.netlistComparison"))).toBe(true);
    expect(invoked.some((c) => c.includes("eda.pcb_Document.getCalculatingRatlineStatus"))).toBe(true);
    expect(invoked.some((c) => c.includes("eda.sch_SourcePrimitiveAttribute.addNetLabel"))).toBe(true);
    expect(invoked.some((c) => c.includes("eda.sys_FileSystem.createDirectoryInFileSystem"))).toBe(true);

    // Sensitive subdirectory under allowedDir is also denied for mkdir
    const sshMkdir = await executeToolDef(exportSave, { session: "u1", action: "mkdir", directory: path.join(allowedDir, ".ssh") }, ctx);
    expect(sshMkdir.isError).toBe(true);
    expect(sshMkdir.content[0]!.text).toContain("path_denied");
  });

  it("gates preview pro-api-types APIs with BOTH allowPreview AND domain capabilities", async () => {
    const { caller, calls } = makeFakeCaller();
    const audit = new AuditLogger();

    // Default allowPreview=false blocks preview_* even when domain capabilities are enabled
    const defaultCaps = resolveCapabilities("standard");
    const defaultAdapter = new CliAdapter({ capabilities: defaultCaps, audit, caller });
    const defaultCtx = { capabilities: defaultCaps, adapter: defaultAdapter, audit, allowedHostDirs: [] };
    const schRead = ALL_TOOLS.find((t) => t.name === "eda_sch_read")!;
    const previewBlocked = await executeToolDef(schRead, { session: "u1", action: "preview_nets" }, defaultCtx);
    expect(previewBlocked.isError).toBe(true);
    expect(previewBlocked.content[0]!.text).toContain("preview_disabled");
    expect(calls).toHaveLength(0);

    // Explicit allowPreview=true unlocks preview_* ONLY when the owning domain capability is also enabled
    const capabilities = resolveCapabilities("standard", {}, "cli", { allowPreview: true });
    const adapter = new CliAdapter({ capabilities, audit, caller });
    const ctx = { capabilities, adapter, audit, allowedHostDirs: [] };

    expect((await executeToolDef(schRead, { session: "u1", action: "preview_nets" }, ctx)).isError).toBeUndefined();

    const pcbRead = ALL_TOOLS.find((t) => t.name === "eda_pcb_read")!;
    expect((await executeToolDef(pcbRead, { session: "u1", action: "preview_panel_drc" }, ctx)).isError).toBeUndefined();

    const exportRead = ALL_TOOLS.find((t) => t.name === "eda_export_read")!;
    expect((await executeToolDef(exportRead, { session: "u1", action: "preview_panel_pdf" }, ctx)).isError).toBeUndefined();

    const schEdit = ALL_TOOLS.find((t) => t.name === "eda_sch_edit")!;
    expect((await executeToolDef(schEdit, { session: "u1", action: "create", kind: "preview_generic_port", params: [0, 0, "P"] }, ctx)).isError).toBeUndefined();
    expect((await executeToolDef(schEdit, { session: "u1", action: "preview_apply_std_devices", params: [[]] }, ctx)).isError).toBeUndefined();

    // High-risk preview delete stays blocked under standard even when allowPreview=true
    const projDel = ALL_TOOLS.find((t) => t.name === "eda_project_delete")!;
    const denied = await executeToolDef(projDel, { session: "u1", kind: "preview_source_board", params: [{}] }, ctx);
    expect(denied.isError).toBe(true);
    expect(denied.content[0]!.text).toContain("capability_disabled");

    // Mutating preview edit stays blocked under review even when allowPreview=true
    const revCaps = resolveCapabilities("review", {}, "cli", { allowPreview: true });
    const revAdapter = new CliAdapter({ capabilities: revCaps, audit, caller });
    const revDenied = await executeToolDef(
      schEdit,
      { session: "u1", action: "create", kind: "preview_generic_port", params: [0, 0, "P"] },
      { capabilities: revCaps, adapter: revAdapter, audit, allowedHostDirs: [] },
    );
    expect(revDenied.isError).toBe(true);
    expect(revDenied.content[0]!.text).toContain("capability_disabled");

    const invoked = calls
      .filter((c) => c.args.path === "invoke")
      .map((c) => (c.args.input as { code?: string })?.code ?? "");
    expect(invoked.some((c) => c.includes("eda.sch_Net.getAllNets"))).toBe(true);
    expect(invoked.some((c) => c.includes("eda.pnl_Drc.check"))).toBe(true);
    expect(invoked.some((c) => c.includes("eda.pnl_ManufactureData.getPdfFile"))).toBe(true);
    expect(invoked.some((c) => c.includes("eda.sch_PrimitiveGenericPort.create"))).toBe(true);
    expect(invoked.some((c) => c.includes("eda.sys_DeviceStandardization.applyDevices"))).toBe(true);

    // Config parser defaults allowPreview=false and honors --allow-preview and JSON allowPreview
    const { loadServerConfig } = await import("../src/config.js");
    expect(loadServerConfig([], {}).allowPreview).toBe(false);
    expect(loadServerConfig(["--allow-preview"], {}).allowPreview).toBe(true);
    const cfgPath = path.join(tempRoot, "preview-cfg.json");
    fs.writeFileSync(cfgPath, JSON.stringify({ preset: "review", allowPreview: true }), "utf8");
    expect(loadServerConfig(["--config", cfgPath], {}).allowPreview).toBe(true);
  });

  it("enforces audit-hardening guards on virtualOpenProject, export_read, mutating reads, mkdir, sch_edit, document_close, and ext-adapter preview hints", async () => {
    const { caller, calls } = makeFakeCaller();
    const audit = new AuditLogger();
    const caps = resolveCapabilities(
      "standard",
      { "host.fs_read_allowlist": true, "host.fs_write_allowlist": true, "design.session_destroy": true },
      "cli",
      { allowPreview: true },
    );
    const adapter = new CliAdapter({ capabilities: caps, audit, caller });
    const ctx = { capabilities: caps, adapter, audit, allowedHostDirs: [allowedDir] };

    // 1. preview_virtual_open cPath requires host.fs_read_allowlist and allowlisted resolved path
    const projCreate = ALL_TOOLS.find((t) => t.name === "eda_project_create")!;
    const noReadCaps = resolveCapabilities("standard", {}, "cli", { allowPreview: true });
    const noReadRes = await executeToolDef(
      projCreate,
      { session: "u1", action: "preview_virtual_open", kind: "project", params: [{ cPath: path.join(allowedDir, "a.epro2") }] },
      { capabilities: noReadCaps, adapter: new CliAdapter({ capabilities: noReadCaps, audit, caller }), audit, allowedHostDirs: [allowedDir] },
    );
    expect(noReadRes.isError).toBe(true);
    expect(noReadRes.content[0]!.text).toContain("capability_disabled");

    for (const badPath of [
      path.join(outsideDir, "a.epro2"),
      path.join(allowedDir, ".ssh", "id_rsa"),
      path.join(allowedDir, ".env"),
      path.join(allowedDir, "authorized_keys"),
      "",
      `C:/${"x".repeat(1030)}`,
    ]) {
      const denied = await executeToolDef(
        projCreate,
        { session: "u1", action: "preview_virtual_open", kind: "project", params: [{ cPath: badPath }] },
        ctx,
      );
      expect(denied.isError, String(badPath)).toBe(true);
      expect(denied.content[0]!.text).toMatch(/path_denied|invalid_input/);
    }
    const nonStrOpen = await executeToolDef(
      projCreate,
      { session: "u1", action: "preview_virtual_open", kind: "project", params: [{ cPath: 123 }] },
      ctx,
    );
    expect(nonStrOpen.isError).toBe(true);
    expect(nonStrOpen.content[0]!.text).toContain("invalid_input");

    const okFile = path.join(allowedDir, "demo.epro2");
    fs.writeFileSync(okFile, "ok", "utf8");
    const beforeOpenCount = calls.filter((c) => c.args.path === "invoke").length;
    const okOpen = await executeToolDef(
      projCreate,
      { session: "u1", action: "preview_virtual_open", kind: "project", params: [{ cPath: okFile }] },
      ctx,
    );
    expect(okOpen.isError).toBeUndefined();
    const openInvoke = calls.filter((c) => c.args.path === "invoke")[beforeOpenCount]?.args.input as { args?: { params?: Array<{ cPath?: string }> } } | undefined;
    expect(openInvoke?.args?.params?.[0]?.cPath).toBe(fs.realpathSync.native(okFile));

    // 2. eda_export_read params basename, BOM template name allowed, & fm_project_file_by_uuid guards
    const exportRead = ALL_TOOLS.find((t) => t.name === "eda_export_read")!;
    const badDocFile = await executeToolDef(exportRead, { session: "u1", action: "sch_document_file", params: ["../evil.pdf", "PDF"] }, ctx);
    expect(badDocFile.isError).toBe(true);
    expect(badDocFile.content[0]!.text).toContain("path_denied");
    const tplOk = await executeToolDef(exportRead, { session: "u1", action: "pcb_bom_template_file", params: ["Corp:Rev~1"] }, ctx);
    expect(tplOk.isError).toBeUndefined();
    const badUuidBare = await executeToolDef(exportRead, { session: "u1", action: "fm_project_file_by_uuid", fileName: "proj.epro2" }, ctx);
    expect(badUuidBare.isError).toBe(true);
    expect(badUuidBare.content[0]!.text).toContain("invalid_input");
    const badUuidName = await executeToolDef(exportRead, { session: "u1", action: "fm_project_file_by_uuid", params: ["proj-uuid", "../evil.epro2"] }, ctx);
    expect(badUuidName.isError).toBe(true);
    expect(badUuidName.content[0]!.text).toContain("path_denied");

    // 3. Mutating design-read actions (incl. drc_check with userInterface=true) require user session
    const schRead = ALL_TOOLS.find((t) => t.name === "eda_sch_read")!;
    const noSessSch = await executeToolDef(schRead, { action: "clear_selected" }, ctx);
    expect(noSessSch.isError).toBe(true);
    expect(noSessSch.content[0]!.text).toContain("invalid_input");
    const projRead = ALL_TOOLS.find((t) => t.name === "eda_project_read")!;
    const noSessProj = await executeToolDef(projRead, { action: "zoom_to_all" }, ctx);
    expect(noSessProj.isError).toBe(true);
    expect(noSessProj.content[0]!.text).toContain("invalid_input");
    const pcbRead = ALL_TOOLS.find((t) => t.name === "eda_pcb_read")!;
    const noSessPcb = await executeToolDef(pcbRead, { action: "select_layer", params: [1] }, ctx);
    expect(noSessPcb.isError).toBe(true);
    expect(noSessPcb.content[0]!.text).toContain("invalid_input");
    const noSessDrcUi = await executeToolDef(pcbRead, { action: "drc_check", userInterface: true }, ctx);
    expect(noSessDrcUi.isError).toBe(true);
    expect(noSessDrcUi.content[0]!.text).toContain("invalid_input");
    expect((await executeToolDef(schRead, { action: "drc_check", userInterface: true, session: "u1" }, ctx)).isError).toBeUndefined();
    expect((await executeToolDef(schRead, { action: "drc_check", userInterface: false }, ctx)).isError).toBeUndefined();

    // 4. mkdir rejects extra fields and symlink escape outside allowedHostDirs
    const exportSave = ALL_TOOLS.find((t) => t.name === "eda_export_save")!;
    for (const extra of [{ fileName: "a.csv" }, { contentText: "x" }, { contentBase64: "YQ==" }]) {
      const bad = await executeToolDef(exportSave, { session: "u1", action: "mkdir", directory: path.join(allowedDir, "d"), ...extra }, ctx);
      expect(bad.isError).toBe(true);
      expect(bad.content[0]!.text).toContain("invalid_input");
    }
    const symPath = path.join(allowedDir, "link-out");
    let symOk = false;
    try {
      fs.symlinkSync(outsideDir, symPath, "junction");
      symOk = true;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== "EPERM" && code !== "EACCES" && code !== "ENOTSUP" && code !== "ENOSYS") throw err;
    }
    if (symOk) {
      const symRes = await executeToolDef(exportSave, { session: "u1", action: "mkdir", directory: path.join(symPath, "sub") }, ctx);
      expect(symRes.isError).toBe(true);
      expect(symRes.content[0]!.text).toContain("path_denied");
    }

    // 5. eda_sch_edit rejects attribute create/delete while keeping attribute modify working
    const schEdit = ALL_TOOLS.find((t) => t.name === "eda_sch_edit")!;
    for (const badAct of ["create", "delete"]) {
      const res = await executeToolDef(schEdit, { session: "u1", action: badAct, kind: "attribute", params: [] }, ctx);
      expect(res.isError).toBe(true);
      expect(res.content[0]!.text).toContain("invalid_input");
    }
    expect(
      (await executeToolDef(schEdit, { session: "u1", action: "modify", kind: "attribute", primitiveId: "attr-1", properties: { value: "10k" } }, ctx)).isError,
    ).toBeUndefined();

    // 6. eda_document_close rejects extra params unless preview_close_virtual_project
    const docClose = ALL_TOOLS.find((t) => t.name === "eda_document_close")!;
    const badClose = await executeToolDef(docClose, { session: "u1", tabId: "t1", params: ["extra"] }, ctx);
    expect(badClose.isError).toBe(true);
    expect(badClose.content[0]!.text).toContain("invalid_input");
    const prevInvokeCount = calls.filter((c) => c.args.path === "invoke").length;
    expect(
      (await executeToolDef(docClose, { session: "u1", action: "preview_close_virtual_project", params: ["vp1"] }, ctx)).isError,
    ).toBeUndefined();
    const newInvokes = calls.filter((c) => c.args.path === "invoke").slice(prevInvokeCount);
    expect(
      newInvokes.some((c) => {
        const inp = c.args.input as { code?: string; args?: { params?: unknown[] } } | undefined;
        return inp?.code?.includes("eda.dmt_SourceProject.closeVirtualProject") && JSON.stringify(inp?.args?.params) === '["vp1"]';
      }),
    ).toBe(true);

    // 7. Execute compiled CLI stub strings directly against a fake `eda` (VIRTUAL_OPEN_STUB, SAVE_FILE_STUB, mkdir stub, complexPolygonCall)
    const { STATIC_EDA_STUBS } = await import("../src/adapters/stubs.js");
    const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor as new (
      ...args: string[]
    ) => (cli: unknown, eda: unknown) => Promise<unknown>;
    const runStub = (key: string, cliArgs: unknown, fakeEda: unknown) =>
      new AsyncFunction("__CLI__", "eda", STATIC_EDA_STUBS[key]!)(cliArgs, fakeEda);

    const vOpenEda = { dmt_SourceProject: { virtualOpenProject: async (o: unknown) => o } };
    const p1024 = `C:/${"p".repeat(1021)}`;
    const p1025 = `C:/${"p".repeat(1022)}`;
    expect(p1024.length).toBe(1024);
    expect(p1025.length).toBe(1025);
    for (const badP of ["/", "/.", "C:/.", "C:/./", "C:/proj/../x", "C:/proj/.ssh", "C:/proj/.env", "C:/proj/authorized_keys", "C:/a:ads", p1025]) {
      await expect(runStub("dmt_SourceProject.virtualOpenProject", { args: { params: [{ cPath: badP }] } }, vOpenEda), badP).rejects.toThrow("Invalid cPath");
    }
    expect(await runStub("dmt_SourceProject.virtualOpenProject", { args: { params: [{ cPath: p1024 }] } }, vOpenEda)).toEqual({ cPath: p1024 });
    expect(await runStub("dmt_SourceProject.virtualOpenProject", { args: { params: [{ cPath: "C:/proj/ok.epro2" }] } }, vOpenEda)).toEqual({
      cPath: "C:/proj/ok.epro2",
    });

    const mkDirEda = { sys_FileSystem: { createDirectoryInFileSystem: async (d: string) => d } };
    const d1024 = `C:/${"d".repeat(1021)}`;
    const d1025NoSlash = `C:/${"d".repeat(1022)}`;
    for (const badD of ["/", "/.", "C:/.", "C:/./", "C:/proj/.ssh", d1025NoSlash, `${d1024}//`]) {
      await expect(runStub("sys_FileSystem.createDirectoryInFileSystem", { args: { params: [badD] } }, mkDirEda), badD).rejects.toThrow("Invalid directory");
    }
    expect(await runStub("sys_FileSystem.createDirectoryInFileSystem", { args: { params: [`${d1024}/`] } }, mkDirEda)).toBe(`${d1024}/`);

    const saveEda = { sys_FileSystem: { saveFileToFileSystem: async (dir: string, _b: unknown, name: string) => `${dir}${name}` } };
    for (const badS of ["/", "/.", "C:/.", "C:/./", d1025NoSlash, `${d1024}//`]) {
      await expect(
        runStub("sys_FileSystem.saveFileToFileSystem", { args: { directory: badS, fileName: "ok.csv", contentText: "1" } }, saveEda),
        badS,
      ).rejects.toThrow("Invalid directory");
    }
    expect(
      await runStub("sys_FileSystem.saveFileToFileSystem", { args: { directory: `${d1024}/`, fileName: "ok.csv", contentText: "1" } }, saveEda),
    ).toBe(`${d1024}/ok.csv`);

    const imgCalls: string[] = [];
    const imgEda = {
      pcb_MathPolygon: {
        createComplexPolygon: (arr: unknown[]) => { imgCalls.push("complex"); return { __c: arr }; },
        createPolygon: (arr: unknown[]) => { imgCalls.push("simple"); return { __s: arr }; },
      },
      pcb_PrimitiveImage: { create: async (_x: number, _y: number, p: unknown) => p },
    };
    await runStub("pcb_PrimitiveImage.create", { args: { params: [0, 0, [[0, 0, "L", 1, 1]], 1] } }, imgEda);
    expect(imgCalls).toEqual(["complex"]);

    // 8. ExtAdapter gates preview APIs with server-only hints, forwards extension denial layer, and suppresses enable hints for critical capabilities
    const { ExtAdapter } = await import("../src/adapters/ext-adapter.js");
    const extCaps = resolveCapabilities("review", {}, "ext", { allowPreview: false });
    const extAdapter = new ExtAdapter({
      capabilities: extCaps,
      audit,
      transport: {
        environment: { isWeb: false, hasFileSystem: true },
        isConnected: () => true,
        async invoke() {
          return { ok: false, error: { code: "unexpected", message: "unexpected" } };
        },
        async close() {},
      },
    });
    const previewDenied = await extAdapter.invokeEda("dmt_SourceBoard", "removeBoard", { params: [] });
    expect(previewDenied.ok).toBe(false);
    if (!previewDenied.ok) {
      expect(previewDenied.code).toBe("preview_disabled");
      expect(previewDenied.details).toEqual({ deniedBy: "server" });
      expect(previewDenied.message).toContain("Server policy denied");
      expect(previewDenied.message).toContain("request was not sent to the editor extension");
      expect(previewDenied.message).toContain("--allow-preview");
      expect(previewDenied.message).toContain('AND "design.project_delete"');
      expect(previewDenied.message).not.toContain("设置面板");
      expect(previewDenied.message).not.toContain("允许预览接口");
    }
    const previewCapReadyDenied = await extAdapter.invokeEda("sch_Net", "getAllNets", { params: [] });
    expect(previewCapReadyDenied.ok).toBe(false);
    if (!previewCapReadyDenied.ok) {
      expect(previewCapReadyDenied.code).toBe("preview_disabled");
      expect(previewCapReadyDenied.details).toEqual({ deniedBy: "server" });
      expect(previewCapReadyDenied.message).toContain('"design.read" is already enabled on the server');
      expect(previewCapReadyDenied.message).not.toContain('AND "design.read"');
    }
    const criticalDenied = await extAdapter.invokeEda("pcb_ManufactureData", "placePcbOrder", { params: [] });
    expect(criticalDenied.ok).toBe(false);
    if (!criticalDenied.ok) {
      expect(criticalDenied.code).toBe("capability_disabled");
      expect(criticalDenied.details).toEqual({ deniedBy: "server" });
      expect(criticalDenied.message).not.toContain("enable");
    }
    expect(await extAdapter.callMetaTool("lceda-pro.discover")).toMatchObject({
      ok: false,
      code: "cli_only_in_ext_mode",
      details: { deniedBy: "server" },
    });
    expect(await extAdapter.callCli("session.list")).toMatchObject({
      ok: false,
      code: "cli_only_in_ext_mode",
      details: { deniedBy: "server" },
    });
    expect(await extAdapter.invokeRawJs()).toMatchObject({
      ok: false,
      code: "cli_only_in_ext_mode",
      details: { deniedBy: "server" },
    });
    await extAdapter.close();

    const extForwardAdapter = new ExtAdapter({
      capabilities: resolveCapabilities("review", {}, "ext", { allowPreview: true }),
      audit,
      transport: {
        environment: { isWeb: false, hasFileSystem: true },
        isConnected: () => true,
        async invoke() {
          return {
            ok: false,
            error: {
              code: "preview_disabled",
              message: "In-editor extension policy denied eda:sch_Net.getAllNets: preview_disabled",
            },
          };
        },
        async close() {},
      },
    });
    const forwardedDeny = await extForwardAdapter.invokeEda("sch_Net", "getAllNets", { params: [] });
    expect(forwardedDeny).toMatchObject({
      ok: false,
      code: "upstream_error",
      details: { extensionCode: "preview_disabled", deniedBy: "extension" },
    });
    await extForwardAdapter.close();

    const extPathDenyAdapter = new ExtAdapter({
      capabilities: resolveCapabilities("review", { "host.fs_read_allowlist": true }, "ext", { allowPreview: true }),
      audit,
      transport: {
        environment: { isWeb: false, hasFileSystem: true },
        isConnected: () => true,
        async invoke() {
          return {
            ok: false,
            error: { code: "path_denied", message: "In-editor path denied" },
          };
        },
        async close() {},
      },
    });
    expect(await extPathDenyAdapter.invokeEda("sys_FileSystem", "readFileFromFileSystem", { params: ["/etc/passwd"] })).toMatchObject({
      ok: false,
      code: "upstream_error",
      details: { extensionCode: "path_denied", deniedBy: "extension" },
    });
    await extPathDenyAdapter.close();

    const extWebFsAdapter = new ExtAdapter({
      capabilities: resolveCapabilities("review", { "host.fs_read_allowlist": true }, "ext", { allowPreview: true }),
      audit,
      transport: {
        environment: { isWeb: true, hasFileSystem: false },
        isConnected: () => true,
        async invoke() {
          throw new Error("should not invoke extension in web mode");
        },
        async close() {},
      },
    });
    const webFsRes = await extWebFsAdapter.invokeEda("sys_FileSystem", "readFileFromFileSystem", { params: ["/a"] });
    expect(webFsRes).toMatchObject({ ok: false, code: "upstream_error" });
    if (!webFsRes.ok) {
      expect(webFsRes.details).toBeUndefined();
    }
    await extWebFsAdapter.close();

    const cliDenyAdapter = new CliAdapter({
      capabilities: resolveCapabilities("review", {}, "cli", { allowPreview: false }),
      audit,
      caller: {
        async callTool() {
          throw new Error("should not call upstream");
        },
        async close() {},
      },
    });
    const cliPrevCapReady = await cliDenyAdapter.invokeEda("sch_Net", "getAllNets", { params: [] });
    expect(cliPrevCapReady.ok).toBe(false);
    if (!cliPrevCapReady.ok) {
      expect(cliPrevCapReady.code).toBe("preview_disabled");
      expect(cliPrevCapReady.details).toEqual({ deniedBy: "server" });
      expect(cliPrevCapReady.message).toContain("Server policy denied");
      expect(cliPrevCapReady.message).toContain("ask the user to enable");
      expect(cliPrevCapReady.message).toContain('"design.read" is already enabled');
      expect(cliPrevCapReady.message).not.toContain('AND "design.read"');
    }
    const cliPrevBothMissing = await cliDenyAdapter.invokeEda("sch_PrimitiveGenericPort", "create", { params: [] });
    expect(cliPrevBothMissing.ok).toBe(false);
    if (!cliPrevBothMissing.ok) {
      expect(cliPrevBothMissing.code).toBe("preview_disabled");
      expect(cliPrevBothMissing.details).toEqual({ deniedBy: "server" });
      expect(cliPrevBothMissing.message).toContain('AND "design.sch_edit"');
    }
    const cliStrictAdapter = new CliAdapter({
      capabilities: resolveCapabilities("strict", {}, "cli"),
      audit,
      caller: {
        async callTool() {
          throw new Error("should not call upstream");
        },
        async close() {},
      },
    });
    expect(await cliStrictAdapter.callMetaTool("lceda-pro.discover", {})).toMatchObject({
      ok: false,
      code: "capability_disabled",
      details: { deniedBy: "server" },
    });
    await cliStrictAdapter.close();
    expect(await cliDenyAdapter.callCli("mode.switch", {})).toMatchObject({
      ok: false,
      code: "capability_disabled",
      details: { deniedBy: "server" },
    });
    expect(await cliDenyAdapter.invokeRawJs("return 1;", {})).toMatchObject({
      ok: false,
      code: "capability_disabled",
      details: { deniedBy: "server" },
    });
    await cliDenyAdapter.close();
  });
});

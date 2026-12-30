/**
 * Reusable live smoke test for jlceda-typed-mcp (all 29 domain-scoped tools).
 *
 * Configuration via environment variables (no hardcoded hosts/tokens/paths):
 *   JLCEDA_CLI_MCP_URL          Required. e.g. http://127.0.0.1:63030/mcp
 *   JLCEDA_CLI_MCP_TOKEN        Optional if JLCEDA_CLI_MCP_TOKEN_FILE is set
 *   JLCEDA_CLI_MCP_TOKEN_FILE   Optional path to a single-line Bearer token file
 *   JLCEDA_ALLOWED_HOST_DIR     Optional allowlisted dir for host FS tests
 *   --allow-non-loopback        Required when JLCEDA_CLI_MCP_URL is not a loopback host
 *   --mutate                    Enable reversible mutating tests (use on a DISPOSABLE project only!)
 *
 * Example (read-only):
 *   JLCEDA_CLI_MCP_URL=http://127.0.0.1:63030/mcp \
 *   JLCEDA_CLI_MCP_TOKEN_FILE=./cli.token \
 *   node scripts/live-smoke.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { resolveCapabilities } from "../packages/core/dist/index.js";
import {
  ALL_TOOLS,
  AuditLogger,
  CliAdapter,
  executeToolDef,
  isLoopbackUrl,
  redactString,
} from "../packages/mcp-server/dist/index.js";

const mcpUrl = process.env.JLCEDA_CLI_MCP_URL?.trim();
if (!mcpUrl) {
  console.error("Missing JLCEDA_CLI_MCP_URL (e.g. http://127.0.0.1:63030/mcp)");
  process.exit(1);
}

const allowNonLoopback = process.argv.includes("--allow-non-loopback");
if (!allowNonLoopback && !isLoopbackUrl(mcpUrl)) {
  console.error("Refusing non-loopback JLCEDA_CLI_MCP_URL without explicit --allow-non-loopback flag");
  process.exit(1);
}

let token = process.env.JLCEDA_CLI_MCP_TOKEN?.trim() || "";
if (!token && process.env.JLCEDA_CLI_MCP_TOKEN_FILE) {
  try {
    token = fs.readFileSync(path.resolve(process.env.JLCEDA_CLI_MCP_TOKEN_FILE), "utf8").trim();
  } catch {
    console.error("Failed to read JLCEDA_CLI_MCP_TOKEN_FILE");
    process.exit(1);
  }
}
if (token && !isLoopbackUrl(mcpUrl) && mcpUrl.toLowerCase().startsWith("http://")) {
  console.error("WARNING: JLCEDA_CLI_MCP_URL uses cleartext http:// to a non-loopback host with a Bearer token.");
}

const allowedHostDir = process.env.JLCEDA_ALLOWED_HOST_DIR?.trim();
const allowMutate = process.argv.includes("--mutate");
const parsedTimeout = Number(process.env.JLCEDA_TEST_TIMEOUT_MS || "45000");
if (!Number.isFinite(parsedTimeout) || parsedTimeout < 1000 || parsedTimeout > 300_000) {
  console.error(`Invalid JLCEDA_TEST_TIMEOUT_MS: ${process.env.JLCEDA_TEST_TIMEOUT_MS}`);
  process.exit(1);
}
const timeoutMs = parsedTimeout;

// Never enable commerce.order or host.fs_outside in smoke tests.
const overrides = {
  "info.docs": true,
  "info.diagnostics": true,
  "design.read": true,
  "host.account_env_logs": true,
  "escape.cli_lifecycle": true,
  "escape.raw_invoke": true,
  ...(allowedHostDir ? { "host.fs_read_allowlist": true } : {}),
  ...(allowMutate
    ? {
        "design.sch_edit": true,
        "design.pcb_edit": true,
        "design.project_create": true,
        "design.sch_delete": true,
        "design.pcb_delete": true,
        "design.project_delete": true,
        ...(allowedHostDir ? { "host.fs_write_allowlist": true } : {}),
      }
    : {}),
};
const capabilities = resolveCapabilities("strict", overrides, "cli");

const auditLines = [];
const unknownLines = [];
const audit = new AuditLogger({
  auditSink: { writeLine: (l) => auditLines.push(l) },
  unknownHitSink: { writeLine: (l) => unknownLines.push(l) },
});

const adapter = new CliAdapter({
  capabilities,
  audit,
  connection: {
    mode: "http",
    mcpUrl,
    ...(token ? { upstreamToken: token } : {}),
  },
  requestTimeoutMs: timeoutMs,
});

const ctx = {
  capabilities,
  adapter,
  audit,
  allowedHostDirs: allowedHostDir ? [allowedHostDir] : [],
};

const results = [];
const record = (tool, branch, status, detail) => {
  const safeDetail = redactString(String(detail ?? ""));
  results.push({ tool, branch, status, detail: safeDetail.slice(0, 220) });
  console.log(`${status} | ${tool} :: ${branch} | ${safeDetail.slice(0, 120)}`);
};

const findTool = (name) => {
  const def = ALL_TOOLS.find((t) => t.name === name);
  if (!def) throw new Error(`Tool not registered: ${name}`);
  return def;
};

const run = async (toolName, args = {}) => {
  const res = await executeToolDef(findTool(toolName), args, ctx);
  return { isError: Boolean(res.isError), parsed: JSON.parse(res.content[0].text) };
};

const check = async (toolName, branch, args = {}, evaluator) => {
  try {
    const r = await run(toolName, args);
    const summary = r.isError ? `${r.parsed.code}: ${r.parsed.message}` : JSON.stringify(r.parsed.data);
    const status = evaluator ? evaluator(r) : r.isError ? "FAIL" : "PASS";
    record(toolName, branch, status === true ? "PASS" : status === false ? "FAIL" : status, summary);
    return r;
  } catch (err) {
    record(toolName, branch, "FAIL", err instanceof Error ? err.message : String(err));
    return { isError: true, parsed: { ok: false, message: String(err) } };
  }
};

const limitIf = (r, needles) => {
  if (!r.isError) return "PASS";
  const msg = String(r.parsed?.message ?? "");
  return needles.some((s) => msg.includes(s)) ? "EXPECTED_LIMIT" : "FAIL";
};

const getPrimId = (d) => d?.primitiveId ?? d?.id ?? (typeof d === "string" ? d : undefined);

try {
  // 0. Diagnostics & Docs
  const summarizeKeys = (r) => {
    if (r.isError) return `${r.parsed.code}: ${r.parsed.message}`;
    const d = r.parsed.data;
    if (Array.isArray(d)) return `array(len=${d.length})`;
    return d && typeof d === "object" ? `keys=[${Object.keys(d).join(",")}]` : `type=${typeof d}`;
  };
  const doctor = await run("eda_diagnostics", { action: "doctor" });
  record("eda_diagnostics", "doctor", doctor.isError ? "FAIL" : "PASS", summarizeKeys(doctor));
  if (!doctor.parsed?.data?.connected) {
    throw new Error("Editor bridge is not connected (doctor.connected=false)");
  }
  const sessions = await check("eda_diagnostics", "sessions", { action: "sessions" });
  const userSess = (sessions.parsed?.data ?? []).find((s) => String(s.origin).toLowerCase() === "user");
  if (!userSess) throw new Error("No user session found in session.list");
  const sid = userSess.sessionId;
  const modeRes = await check("eda_diagnostics", "mode_query", { action: "mode_query" });
  const mode = String(modeRes.parsed?.data?.mode ?? "ONLINE").toUpperCase();
  const fnRes = await run("eda_diagnostics", { action: "functions", session: sid });
  record("eda_diagnostics", "functions", fnRes.isError ? "FAIL" : "PASS", summarizeKeys(fnRes));
  const logFindRes = await run("eda_diagnostics", { action: "log_find", session: sid });
  record("eda_diagnostics", "log_find", logFindRes.isError ? "FAIL" : "PASS", summarizeKeys(logFindRes));
  const logSortRes = await run("eda_diagnostics", { action: "log_sort", session: sid });
  record("eda_diagnostics", "log_sort", logSortRes.isError ? "FAIL" : "PASS", summarizeKeys(logSortRes));

  await check("eda_docs", "help", { action: "help" });
  await check("eda_docs", "discover", { action: "discover", query: "extension", limit: 3 });
  await check("eda_docs", "api", { action: "api", className: "PCB_Drc" });
  await check("eda_docs", "format", { action: "format" });
  await check("eda_docs", "external", { action: "external", session: sid }, (r) =>
    limitIf(r, ["COMMAND_SPACE_NOT_READY"]),
  );

  // 1. Project / Env / Unit reads
  for (const action of ["project", "current_document", "boards", "schematics", "schematic_pages", "pcbs", "panels"]) {
    await check("eda_project_read", action, { session: sid, action });
  }
  for (const envQuery of ["version", "compiled_date", "is_client", "is_web", "is_online", "is_jlceda_pro"]) {
    await check("eda_project_read", `env(${envQuery})`, { session: sid, action: "env", envQuery });
  }
  for (const [conversion, value, expected] of [
    ["mm_to_mil", 2.54, 100],
    ["mil_to_mm", 100, 2.54],
    ["inch_to_mm", 1, 25.4],
    ["mm_to_inch", 25.4, 1],
    ["inch_to_mil", 1, 1000],
    ["mil_to_inch", 1000, 1],
  ]) {
    await check(
      "eda_project_read",
      `unit_convert(${conversion})`,
      { session: sid, action: "unit_convert", conversion, value },
      (r) => !r.isError && Math.abs(Number(r.parsed.data) - expected) < 0.01,
    );
  }

  // 2. Host FS read/write guards (when JLCEDA_ALLOWED_HOST_DIR is configured)
  if (allowedHostDir) {
    await check("eda_fs_read", "documents_path", { session: sid, action: "documents_path" });
    await check("eda_fs_read", "eda_path", { session: sid, action: "eda_path" });
    await check("eda_fs_read", "list", { session: sid, action: "list", path: allowedHostDir });
    await check("eda_fs_read", "libraries_paths", { session: sid, action: "libraries_paths" }, (r) =>
      mode === "OFFLINE" ? !r.isError : limitIf(r, ["非全离线客户端环境"]),
    );
    await check("eda_fs_read", "projects_paths", { session: sid, action: "projects_paths" }, (r) =>
      mode !== "ONLINE" ? !r.isError : limitIf(r, ["非半、全离线客户端环境"]),
    );
    await check(
      "eda_export_save",
      "deny_exe",
      { session: sid, directory: allowedHostDir, fileName: "blocked.exe", contentText: "x" },
      (r) => r.isError && r.parsed.code === "path_denied",
    );
    if (allowMutate) {
      const tmpName = `__jlceda_typed_mcp_smoke_${Date.now()}__.json`;
      const tmpPath = path.join(allowedHostDir, tmpName);
      await check(
        "eda_export_save",
        "save_json",
        { session: sid, directory: allowedHostDir, fileName: tmpName, contentText: '{"smoke":true}' },
        (r) => !r.isError && r.parsed.data?.saved === true,
      );
      await check("eda_fs_read", "exists", { session: sid, action: "exists", path: tmpPath }, (r) => !r.isError && r.parsed.data === true);
      await check("eda_fs_read", "read", { session: sid, action: "read", path: tmpPath });
      await check("eda_diagnostics", "format_validate", { action: "format_validate", file: tmpPath });
      console.log(`NOTE | Delete temporary file if present: ${tmpPath}`);
    }
  }

  // 3. Library read
  await check("eda_lib_read", "list", { session: sid, action: "list" });
  const devRes = await check("eda_lib_read", "search_device", { session: sid, action: "search_device", params: ["10k"] });
  const firstDev = Array.isArray(devRes.parsed?.data) ? devRes.parsed.data[0] : undefined;
  if (firstDev?.supplierId) {
    await check("eda_lib_read", "get_by_lcsc", { session: sid, action: "get_by_lcsc", params: [firstDev.supplierId] });
  }
  const symRes = await check("eda_lib_read", "search_symbol", { session: sid, action: "search_symbol", params: ["R"] });
  const firstSym = Array.isArray(symRes.parsed?.data) ? symRes.parsed.data[0] : undefined;
  if (firstSym?.uuid && firstSym?.libraryUuid) {
    for (const action of ["symbol_get", "symbol_source", "symbol_geometry"]) {
      await check("eda_lib_read", action, { session: sid, action, params: [firstSym.uuid, firstSym.libraryUuid] });
    }
    await check("eda_lib_read", "symbol_render", {
      session: sid,
      action: "symbol_render",
      params: [{ symbolUuid: firstSym.uuid, libraryUuid: firstSym.libraryUuid }],
    });
  }
  const fpRes = await check("eda_lib_read", "search_footprint", { session: sid, action: "search_footprint", params: ["0603"] });
  const firstFp = Array.isArray(fpRes.parsed?.data) ? fpRes.parsed.data[0] : undefined;
  if (firstFp?.uuid && firstFp?.libraryUuid) {
    for (const action of ["footprint_get", "footprint_source", "footprint_geometry"]) {
      await check("eda_lib_read", action, { session: sid, action, params: [firstFp.uuid, firstFp.libraryUuid] });
    }
    await check("eda_lib_read", "footprint_render", {
      session: sid,
      action: "footprint_render",
      params: [{ footprintUuid: firstFp.uuid, libraryUuid: firstFp.libraryUuid }],
    });
  }
  for (const action of ["search_cbb", "search_3d_model", "search_sim_model", "search_panel"]) {
    await check("eda_lib_read", action, { session: sid, action, params: [""] });
  }

  // 4. Account / UI / raw JS guard / CLI lifecycle read-safe probes (do not print raw auth/user payloads)
  for (const [branch, args] of [
    ["auth_status", { action: "auth_status" }],
    ["user_info", { action: "user_info", session: sid }],
  ]) {
    try {
      const r = await run("eda_account_env", args);
      record("eda_account_env", branch, r.isError ? "FAIL" : "PASS", summarizeKeys(r));
    } catch (err) {
      record("eda_account_env", branch, "FAIL", err instanceof Error ? err.message : String(err));
    }
  }
  await check("eda_raw_invoke", "benign", {
    session: sid,
    acknowledgeNotASandbox: true,
    code: "return await eda.sys_Environment.getEditorCurrentVersion();",
  });
  await check(
    "eda_raw_invoke",
    "block_fetch",
    { session: sid, acknowledgeNotASandbox: true, code: 'return await fetch("https://a.test");' },
    (r) => r.isError && String(r.parsed.message).includes("js-guard"),
  );
  await check("eda_cli_lifecycle", "activate", { action: "activate", input: { session: sid } });

  // 5. Optional reversible mutating checks on an open DISPOSABLE project
  if (allowMutate) {
    let tmpSchUuid;
    let tmpPageUuid;
    let tmpPcbUuid;
    let tmpBoardUuid;
    try {
      const tmpSch = await check("eda_project_create", "schematic", { session: sid, kind: "schematic", params: [] });
      tmpSchUuid = tmpSch.parsed?.data;
      const tmpPage = tmpSchUuid
        ? await check("eda_project_create", "schematic_page", { session: sid, kind: "schematic_page", params: [tmpSchUuid] })
        : null;
      tmpPageUuid = tmpPage?.parsed?.data;
      const tmpPcb = await check("eda_project_create", "pcb", { session: sid, kind: "pcb", params: [] });
      tmpPcbUuid = tmpPcb.parsed?.data;
      const tmpBoard = tmpSchUuid && tmpPcbUuid
        ? await check("eda_project_create", "board", { session: sid, kind: "board", params: [tmpSchUuid, tmpPcbUuid] })
        : null;
      tmpBoardUuid = tmpBoard?.parsed?.data;

      if (tmpPageUuid) {
        await check("eda_editor_open", "document(sch)", { session: sid, kind: "document", params: [tmpPageUuid] });
        const w = await check("eda_sch_edit", "create(wire)", { session: sid, action: "create", kind: "wire", params: [[100, 100, 200, 100], "N1"] });
        const wid = getPrimId(w.parsed?.data);
        if (wid) {
          await check("eda_sch_read", "wires(primitiveIds)", { session: sid, action: "wires", primitiveIds: [wid] });
          await check("eda_sch_edit", "delete(wire)", { session: sid, action: "delete", kind: "wire", primitiveId: wid });
        }
        await check("eda_sch_read", "overlaps", { session: sid, action: "overlaps" });
        await check("eda_sch_edit", "save", { session: sid, action: "save" });
      }

      if (tmpPcbUuid) {
        await check("eda_editor_open", "document(pcb)", { session: sid, kind: "document", params: [tmpPcbUuid] });
        for (const action of ["layers", "stackup", "drc_check", "drc_current_rule_name", "drc_net_classes", "drc_diff_pairs", "drc_equal_length_groups", "drc_pad_pair_groups", "ratlines", "canvas_origin", "filter_config", "dfm_availability"]) {
          await check("eda_pcb_read", action, { session: sid, action });
        }
        await check("eda_pcb_read", "dfm_check", { session: sid, action: "dfm_check" }, (r) =>
          limitIf(r, ["私有化构建", "DFM"]),
        );
        await check("eda_pcb_read", "dfm_rules", { session: sid, action: "dfm_rules" }, (r) =>
          limitIf(r, ["私有化构建", "DFM"]),
        );

        // Verify polygon hydration fix for fill / polyline / region
        for (const [kind, params, modProps] of [
          ["fill", [1, ["R", 500, 900, 200, 120, 0, 0], "", 0, 10, false], { lineWidth: 12 }],
          ["polyline", ["", 1, [500, 1100, "L", 700, 1100, 700, 1200], 10, false], { lineWidth: 12 }],
          ["region", [1, ["R", 500, 1300, 200, 120, 0, 0]], { lineWidth: 2 }],
        ]) {
          const cr = await check("eda_pcb_primitive", `create(${kind})`, { session: sid, action: "create", kind, params });
          const pid = getPrimId(cr.parsed?.data);
          if (pid) {
            await check("eda_pcb_primitive", `modify(${kind})`, { session: sid, action: "modify", kind, primitiveId: pid, properties: modProps });
            await check("eda_pcb_primitive", `delete(${kind})`, { session: sid, action: "delete", kind, primitiveId: pid });
          }
        }

        await check("eda_pcb_doc_edit", "save", { session: sid, action: "save" });
      }
    } finally {
      // Required delete order: board BEFORE pcb/schematic.
      // Never delete an open offline project directory on disk before closing its tabs.
      if (tmpBoardUuid) await check("eda_project_delete", "board", { session: sid, kind: "board", params: [String(tmpBoardUuid)] });
      if (tmpPcbUuid) await check("eda_pcb_delete", "delete_pcb", { session: sid, action: "delete_pcb", params: [tmpPcbUuid] });
      if (tmpPageUuid) await check("eda_sch_delete", "schematic_page", { session: sid, kind: "schematic_page", params: [tmpPageUuid] });
      if (tmpSchUuid) await check("eda_sch_delete", "schematic", { session: sid, kind: "schematic", params: [tmpSchUuid] });
    }
  }
} finally {
  await adapter.close();
  const passed = results.filter((r) => r.status === "PASS").length;
  const limits = results.filter((r) => r.status === "EXPECTED_LIMIT").length;
  const failed = results.filter((r) => r.status === "FAIL").length;
  const serializedResults = JSON.stringify({ passed, limits, failed, unknownHits: unknownLines.length, results }, null, 2);
  const leaked = Boolean(
    token &&
      (auditLines.some((l) => l.includes(token)) ||
        unknownLines.some((l) => l.includes(token)) ||
        serializedResults.includes(token)),
  );
  const outFile = process.env.JLCEDA_REPORT_PATH?.trim();
  if (outFile) {
    try {
      const resolvedOut = path.resolve(outFile);
      fs.mkdirSync(path.dirname(resolvedOut), { recursive: true, mode: 0o700 });
      fs.writeFileSync(
        resolvedOut,
        JSON.stringify({ passed, limits, failed, unknownHits: unknownLines.length, leaked, results }, null, 2),
        { encoding: "utf8", mode: 0o600 },
      );
    } catch (err) {
      console.error(`WARNING: Failed to write report file: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  console.log(`\n=== SUMMARY: ${passed} PASS, ${limits} EXPECTED_LIMIT, ${failed} FAIL, UNKNOWN_HITS=${unknownLines.length}, TOKEN_LEAKED=${leaked} ===`);
  if (failed > 0 || leaked) {
    process.exitCode = 1;
  }
}

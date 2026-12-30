import { describe, expect, it } from "vitest";
import { lookupEdaMethodCapability, resolveCapabilities } from "@jlceda-typed-mcp/core";
import { AuditLogger } from "../src/audit.js";
import { CliAdapter, type McpToolCaller, type McpToolCallResponse } from "../src/adapters/cli-adapter.js";
import { STATIC_EDA_STUBS } from "../src/adapters/stubs.js";

function jsonResp(payload: unknown): McpToolCallResponse {
  return { content: [{ type: "text", text: JSON.stringify(payload) }] };
}

describe("STATIC_EDA_STUBS integrity", () => {
  it("contains only valid 4.1.148 catalog methods with zero dynamic eda[...] dispatch", () => {
    const entries = Object.entries(STATIC_EDA_STUBS);
    expect(entries.length).toBeGreaterThan(50);

    for (const [key, stub] of entries) {
      const [ns, method] = key.split(".") as [string, string];
      const cap = lookupEdaMethodCapability(ns, method);
      expect(cap, `Stub ${key} must exist in 4.1.148 catalog`).not.toBeNull();
      expect(stub, `Stub ${key} must reference literal eda.${key}`).toContain(`eda.${key}`);
      expect(stub).not.toContain("eda[");
    }
  });
});

describe("CliAdapter security invariants", () => {
  it("enforces fail-closed origin==='user', sticky 'cli' origin, and zero free-JS interpolation", async () => {
    const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
    let sessionListEntries: Array<{ sessionId: string; renderId: number; origin: string }> = [
      { sessionId: "sess-user-1", renderId: 101, origin: "user" },
      { sessionId: "sess-cli-2", renderId: 102, origin: "cli" },
    ];

    const fakeCaller: McpToolCaller = {
      async callTool(name, args) {
        calls.push({ name, args });
        if (name === "lceda-pro.call" && args.path === "session.list") {
          return jsonResp({ ok: true, data: sessionListEntries });
        }
        if (name === "lceda-pro.call" && args.path === "invoke") {
          return jsonResp({ ok: true, data: { primitiveId: "p1" } });
        }
        return jsonResp({ ok: true, data: {} });
      },
      async close() {},
    };

    const unknownHits: string[] = [];
    const audit = new AuditLogger({ unknownHitSink: { writeLine: (l) => unknownHits.push(l) } });
    const adapter = new CliAdapter({
      capabilities: resolveCapabilities("standard"),
      audit,
      caller: fakeCaller,
      sessionListTtlMs: 0, // always refresh to test sticky cli behavior
    });

    // 1. User session succeeds with exact frozen stub & zero interpolation
    const injectedPayload = `"; process.exit(1); //`;
    const okRes = await adapter.invokeEda(
      "sch_PrimitiveText",
      "create",
      { params: [injectedPayload, 10, 20] },
      { session: "sess-user-1", mutating: true, requireUserSession: true },
    );
    expect(okRes).toEqual({ ok: true, data: { primitiveId: "p1" } });

    const invokeCall = calls.find((c) => c.args.path === "invoke");
    expect(invokeCall).toBeDefined();
    const invokeInput = invokeCall!.args.input as Record<string, unknown>;
    expect(invokeInput.session).toBe("sess-user-1");
    expect(invokeInput.extUuid).toBe("eda");
    expect(invokeInput.fn).toBe("run");
    expect(invokeInput.code).toBe(STATIC_EDA_STUBS["sch_PrimitiveText.create"]);
    expect(String(invokeInput.code)).not.toContain("process.exit");
    expect(invokeInput.args).toEqual({ params: [injectedPayload, 10, 20] });
    expect("codeFile" in invokeInput).toBe(false);

    // 2. CLI session is rejected
    const cliDeny = await adapter.invokeEda(
      "sch_Document",
      "save",
      { params: [] },
      { session: "sess-cli-2", mutating: true, requireUserSession: true },
    );
    expect(cliDeny).toMatchObject({ ok: false, code: "session_not_user" });

    // 3. Sticky 'cli' entry stays rejected even if a later session.list claims 'user'
    sessionListEntries = [{ sessionId: "sess-cli-2", renderId: 102, origin: "user" }];
    const stickyDeny = await adapter.invokeEda(
      "sch_Document",
      "save",
      { params: [] },
      { session: "sess-cli-2", mutating: true, requireUserSession: true },
    );
    expect(stickyDeny).toMatchObject({ ok: false, code: "session_not_user" });

    // 4. Unknown session rejected
    const missingDeny = await adapter.invokeEda(
      "sch_Document",
      "save",
      { params: [] },
      { session: "sess-missing", mutating: true, requireUserSession: true },
    );
    expect(missingDeny).toMatchObject({ ok: false, code: "session_not_user" });

    // 5. Direct callCli('invoke') blocked and logged as unknown hit
    const rawInvokeDeny = await adapter.callCli("invoke", { code: "1+1" });
    expect(rawInvokeDeny).toMatchObject({ ok: false, code: "unknown_surface" });
    expect(unknownHits.length).toBe(1);
  });

  it("returns commitUnknown=true and readbackRequired=true when a mutating call times out", async () => {
    const fakeCaller: McpToolCaller = {
      async callTool(_name, args) {
        if (args.path === "session.list") {
          return jsonResp({ ok: true, data: [{ sessionId: "u1", renderId: 1, origin: "user" }] });
        }
        throw new Error("Request timed out after 5000ms");
      },
      async close() {},
    };

    const auditLines: string[] = [];
    const adapter = new CliAdapter({
      capabilities: resolveCapabilities("standard"),
      audit: new AuditLogger({ auditSink: { writeLine: (l) => auditLines.push(l) } }),
      caller: fakeCaller,
    });

    const res = await adapter.invokeEda(
      "pcb_Document",
      "save",
      { params: [] },
      { session: "u1", mutating: true, requireUserSession: true },
    );
    expect(res).toMatchObject({
      ok: false,
      commitUnknown: true,
      readbackRequired: true,
      operation: "eda:pcb_Document.save",
      session: "u1",
    });
    expect(auditLines.some((l) => l.includes('"commit_unknown"'))).toBe(true);
  });

  it("blocks disabled capabilities and unknown methods before touching upstream", async () => {
    let touched = false;
    const fakeCaller: McpToolCaller = {
      async callTool() {
        touched = true;
        return jsonResp({ ok: true, data: null });
      },
      async close() {},
    };

    const unknownHits: string[] = [];
    const adapter = new CliAdapter({
      capabilities: resolveCapabilities("review"),
      audit: new AuditLogger({ unknownHitSink: { writeLine: (l) => unknownHits.push(l) } }),
      caller: fakeCaller,
    });

    const orderDeny = await adapter.invokeEda("pcb_ManufactureData", "placePcbOrder", { params: [] });
    expect(orderDeny).toMatchObject({ ok: false, code: "capability_disabled", capability: "commerce.order" });

    const editDeny = await adapter.invokeEda("pcb_Document", "save", { params: [] }, { session: "u1", mutating: true });
    expect(editDeny).toMatchObject({ ok: false, code: "capability_disabled", capability: "design.pcb_edit" });

    const unknownDeny = await adapter.invokeEda("sys_Fake", "boom", { params: [] });
    expect(unknownDeny).toMatchObject({ ok: false, code: "unknown_surface" });
    expect(touched).toBe(false);
    expect(unknownHits).toHaveLength(1);
  });

  it("SAVE_FILE_STUB enforces filename-guard parity (trailing dots/spaces, reserved names, extensions, directory checks)", async () => {
    const { STATIC_EDA_STUBS } = await import("../src/adapters/stubs.js");
    const stub = STATIC_EDA_STUBS["sys_FileSystem.saveFileToFileSystem"]!;
    const runStub = async (args: Record<string, unknown>) => {
      let savedDir: string | undefined;
      const fn = new Function("eda", "__CLI__", `return (async () => { ${stub} })();`);
      const eda = {
        sys_FileSystem: {
          saveFileToFileSystem: async (dir: string) => {
            savedDir = dir;
            return true;
          },
        },
      };
      await fn(eda, { args });
      return savedDir;
    };

    for (const bad of [
      { directory: "C:/exports", fileName: "evil.exe.", contentText: "x" },
      { directory: "C:/exports", fileName: "evil.exe ", contentText: "x" },
      { directory: "C:/exports", fileName: "run.scr", contentText: "x" },
      { directory: "C:/exports", fileName: "tool.py", contentText: "x" },
      { directory: "C:/exports", fileName: "app.exe.config", contentText: "x" },
      { directory: "C:/exports", fileName: "libfoo.so.1", contentText: "x" },
      { directory: "C:/exports", fileName: "authorized_keys", contentText: "x" },
      { directory: "C:/exports", fileName: ".env.production", contentText: "x" },
      { directory: "C:/exports", fileName: "report~.csv", contentText: "x" },
      { directory: "C:/exports", fileName: "CON.txt", contentText: "x" },
      { directory: "C:/exports/.ssh", fileName: "ok.csv", contentText: "x" },
      { directory: "\\\\server\\share", fileName: "ok.csv", contentText: "x" },
      { directory: "/\\server\\share", fileName: "ok.csv", contentText: "x" },
      { directory: "C:/~user/exports", fileName: "ok.csv", contentText: "x" },
      { directory: "relative/dir", fileName: "ok.csv", contentText: "x" },
      { directory: "C:/exports/foo:bar", fileName: "ok.csv", contentText: "x" },
      { directory: "C:/Users/PROGRA~1", fileName: "ok.csv", contentText: "x" },
    ]) {
      await expect(runStub(bad), JSON.stringify(bad)).rejects.toThrow(/Invalid (?:directory|fileName)/);
    }
    expect(await runStub({ directory: "C:\\exports\\", fileName: "bom.csv", contentText: "a,b" })).toBe("C:/exports/");
  });
});

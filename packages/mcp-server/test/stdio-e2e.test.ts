import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { describe, expect, it } from "vitest";

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const SERVER_ENTRY = path.resolve(TEST_DIR, "..", "dist", "server.js");

describe("Compiled server child-process E2E", () => {
  it("runs strict preset over real stdio subprocess and returns empty tools list", async () => {
    const stderrChunks: string[] = [];
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [SERVER_ENTRY, "--transport", "stdio", "--preset", "strict"],
      stderr: "pipe",
    });
    transport.stderr?.on("data", (chunk) => stderrChunks.push(String(chunk)));
    const client = new Client({ name: "e2e-strict", version: "0.0.1" });
    await client.connect(transport);
    try {
      const list = await client.listTools();
      expect(list.tools).toEqual([]);
      const call = await client.callTool({ name: "eda_docs", arguments: { action: "help" } });
      expect(call.isError).toBe(true);
      expect(stderrChunks.join("")).toContain("CLI mode does not listen on the .eext WebSocket bridge port");
    } finally {
      await client.close();
    }
  });

  it("runs review preset over real stdio subprocess and exposes only read-only tools", async () => {
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [SERVER_ENTRY, "--transport", "stdio", "--preset", "review"],
    });
    const client = new Client({ name: "e2e-review", version: "0.0.1" });
    await client.connect(transport);
    try {
      const list = await client.listTools();
      const names = list.tools.map((t) => t.name);
      expect(names).toHaveLength(7);
      expect(names).toContain("eda_docs");
      expect(names).toContain("eda_lib_read");
      expect(names).toContain("eda_pcb_read");
      expect(names).not.toContain("eda_pcb_delete");
      expect(names).not.toContain("eda_raw_invoke");
      expect(names).not.toContain("eda_export_save");
    } finally {
      await client.close();
    }
  });

  it("exits non-zero cleanly when HTTP mode lacks Bearer token or binds 0.0.0.0", () => {
    const noToken = spawnSync(process.execPath, [SERVER_ENTRY, "--transport", "http"], {
      env: { ...process.env, JLCEDA_TYPED_MCP_TOKEN: "" },
      encoding: "utf8",
      timeout: 10_000,
    });
    expect(noToken.status).toBe(1);
    expect(noToken.stderr).toContain("auth token (Bearer)");

    const badHost = spawnSync(process.execPath, [SERVER_ENTRY, "--transport", "http", "--host", "0.0.0.0"], {
      env: { ...process.env, JLCEDA_TYPED_MCP_TOKEN: "tok" },
      encoding: "utf8",
      timeout: 10_000,
    });
    expect(badHost.status).toBe(1);
    expect(badHost.stderr).toContain("non-loopback");
  });
});

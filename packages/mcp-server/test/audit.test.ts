import { describe, expect, it } from "vitest";
import { AuditLogger, redactString, redactValue } from "../src/audit.js";

describe("AuditLogger redaction", () => {
  it("redacts Bearer tokens and sensitive URL query params", () => {
    expect(redactString("Authorization: Bearer super-secret-tok.123")).toBe("Authorization: Bearer [REDACTED]");
    expect(redactString("https://example.com/mcp?token=abc&foo=bar&api_key=xyz&cookie=sid")).toBe(
      "https://example.com/mcp?token=[REDACTED]&foo=bar&api_key=[REDACTED]&cookie=[REDACTED]",
    );
  });

  it("recursively redacts sensitive keys, truncates large strings, and handles circular objects", () => {
    const huge = "A".repeat(4000);
    const input: Record<string, unknown> = {
      authorization: "Bearer secret",
      nested: {
        api_key: "sk-123",
        sessionToken: "sess-secret",
        note: "normal text with Bearer inline-tok",
        huge,
      },
    };
    input.self = input;

    const out = redactValue(input) as Record<string, unknown>;
    expect(out.authorization).toBe("[REDACTED]");
    expect(out.self).toBe("[CIRCULAR]");
    const nested = out.nested as Record<string, unknown>;
    expect(nested.api_key).toBe("[REDACTED]");
    expect(nested.sessionToken).toBe("[REDACTED]");
    expect(nested.note).toBe("normal text with Bearer [REDACTED]");
    expect(String(nested.huge)).toContain("[truncated 4000 chars]");
  });

  it("writes redacted JSONL to audit and unknown-hit sinks", () => {
    const auditLines: string[] = [];
    const unknownLines: string[] = [];
    const logger = new AuditLogger({
      auditSink: { writeLine: (l) => auditLines.push(l) },
      unknownHitSink: { writeLine: (l) => unknownLines.push(l) },
    });

    logger.log({
      event: "tool_call",
      tool: "eda_project_read",
      outcome: "ok",
      args: { token: "my-secret", url: "http://127.0.0.1/?auth=hidden123&client_secret=cs999" },
    });
    logger.logUnknownHit({
      surfaceKey: "eda:sys_Fake.run",
      source: "adapter",
      reason: "unknown_surface",
    });

    expect(auditLines).toHaveLength(1);
    expect(auditLines[0]).not.toContain("my-secret");
    expect(auditLines[0]).not.toContain("hidden123");
    expect(auditLines[0]).not.toContain("cs999");
    const parsedAudit = JSON.parse(auditLines[0]!) as Record<string, unknown>;
    expect(parsedAudit.event).toBe("tool_call");

    expect(unknownLines).toHaveLength(1);
    const parsedUnknown = JSON.parse(unknownLines[0]!) as Record<string, unknown>;
    expect(parsedUnknown.surfaceKey).toBe("eda:sys_Fake.run");
  });

  it("redacts expanded sensitive keys, binary views, DAG shares without false circularity, and __proto__", () => {
    const shared = { label: "ok" };
    const input = JSON.parse(
      '{"__proto__":{"polluted":true},"private_key":"pk","passphrase":"pp","contentText":"secret-body","contentBase64":"AAAA","pwd":"pw"}',
    ) as Record<string, unknown>;
    input.a = shared;
    input.b = shared;
    input.buf = new Uint8Array([1, 2, 3, 4]);

    const out = redactValue(input) as Record<string, unknown>;
    expect(Object.getPrototypeOf(out)).toBeNull();
    expect(out.private_key).toBe("[REDACTED]");
    expect(out.passphrase).toBe("[REDACTED]");
    expect(out.contentText).toBe("[REDACTED]");
    expect(out.contentBase64).toBe("[REDACTED]");
    expect(out.pwd).toBe("[REDACTED]");
    expect(out.buf).toBe("[BINARY 4 bytes]");
    expect(out.a).toEqual({ label: "ok" });
    expect(out.b).toEqual({ label: "ok" });
  });
});

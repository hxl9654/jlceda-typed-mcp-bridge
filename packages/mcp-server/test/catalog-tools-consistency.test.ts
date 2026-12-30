import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { lookupEdaMethodCapability } from "@jlceda-typed-mcp/core";
import { STATIC_EDA_STUBS } from "../src/adapters/stubs.js";
import { ALL_TOOLS } from "../src/tools/index.js";

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const TOOLS_DIR = path.resolve(TEST_DIR, "..", "src", "tools");

describe("Tool / stub / catalog static consistency", () => {
  it("contains exactly 29 unique consolidated tools with zero commerce.order tools", () => {
    const names = ALL_TOOLS.map((t) => t.name);
    expect(new Set(names).size).toBe(names.length);
    expect(names).toHaveLength(29);
    expect(ALL_TOOLS.filter((t) => t.capability === "commerce.order")).toEqual([]);
  });

  it("verifies every explicit invokeEda('ns', 'method') literal and ['ns', 'method'] map tuple in tools/*.ts exists in stubs & 4.1.148 catalog", () => {
    const files = fs.readdirSync(TOOLS_DIR).filter((f) => f.endsWith(".ts"));
    const callRe = /invokeEda\(\s*"([A-Za-z0-9_]+)"\s*,\s*"([A-Za-z0-9_]+)"/g;
    const tupleRe = /\[\s*"((?:dmt|lib|pcb|pnl|sch|sys)_[A-Za-z0-9_]+)"\s*,\s*"([A-Za-z0-9_]+)"\s*\]/g;
    const checked: string[] = [];

    for (const file of files) {
      const content = fs.readFileSync(path.join(TOOLS_DIR, file), "utf8");
      for (const re of [callRe, tupleRe]) {
        let m: RegExpExecArray | null;
        while ((m = re.exec(content)) !== null) {
          const key = `${m[1]}.${m[2]}`;
          checked.push(key);
          expect(lookupEdaMethodCapability(m[1]!, m[2]!), `${file}: ${key} must exist in 4.1.148 catalog`).not.toBeNull();
          expect(Object.hasOwn(STATIC_EDA_STUBS, key), `${file}: ${key} must exist in STATIC_EDA_STUBS`).toBe(true);
        }
      }
    }

    expect(checked.length).toBeGreaterThan(50);
  });

  it("verifies every stub in STATIC_EDA_STUBS matches its owning capability and has zero dynamic eda[...] access", () => {
    for (const [key, stub] of Object.entries(STATIC_EDA_STUBS)) {
      const [ns, method] = key.split(".") as [string, string];
      expect(lookupEdaMethodCapability(ns, method), key).not.toBeNull();
      expect(stub).toContain(`eda.${key}`);
      expect(stub).not.toMatch(/eda\s*\[/);
      expect(stub).not.toMatch(/\beval\s*\(/);
      expect(stub).not.toMatch(/\bnew\s+(?:Async)?Function\b/);
    }
  });
});

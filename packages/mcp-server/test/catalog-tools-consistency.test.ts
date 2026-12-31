import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { lookupEdaMethodCapability } from "@jlceda-typed-mcp/core";
import { PREVIEW_PRO_API_METHODS } from "../../core/src/preview-methods.js";
import catalogJson from "../../core/data/eda-api-catalog.json" with { type: "json" };
import { PREVIEW_EDA_STUBS } from "../src/adapters/stubs-preview.js";
import { STATIC_EDA_STUBS } from "../src/adapters/stubs.js";
import { ALL_TOOLS } from "../src/tools/index.js";

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const TOOLS_DIR = path.resolve(TEST_DIR, "..", "src", "tools");
const RAW_CATALOG_KEYS = new Set(
  Object.entries((catalogJson as { namespaces: Record<string, string[]> }).namespaces).flatMap(
    ([ns, methods]) => methods.map((m) => `${ns}.${m}`),
  ),
);
const SUPPLEMENTAL_NON_PREVIEW_KEYS = new Set(["lib_Classification.deleteClassification"]);

describe("Tool / stub / catalog static consistency", () => {
  it("contains exactly 29 unique consolidated tools with zero commerce.order tools", () => {
    const names = ALL_TOOLS.map((t) => t.name);
    expect(new Set(names).size).toBe(names.length);
    expect(names).toHaveLength(29);
    expect(ALL_TOOLS.filter((t) => t.capability === "commerce.order")).toEqual([]);
  });

  it("enforces exact PREVIEW_PRO_API_METHODS === PREVIEW_EDA_STUBS parity and disjointness from 4.1.148 catalog", () => {
    const previewMetaKeys = Object.keys(PREVIEW_PRO_API_METHODS).sort();
    const previewStubKeys = Object.keys(PREVIEW_EDA_STUBS).sort();
    const nonPreviewStubKeys = Object.keys(STATIC_EDA_STUBS)
      .filter((k) => !Object.hasOwn(PREVIEW_EDA_STUBS, k))
      .sort();

    expect(previewStubKeys).toEqual(previewMetaKeys);
    for (const key of previewStubKeys) {
      expect(RAW_CATALOG_KEYS.has(key), `${key} must be absent from raw 4.1.148 catalog`).toBe(false);
      expect(Object.hasOwn(STATIC_EDA_STUBS, key), `${key} must be merged into STATIC_EDA_STUBS`).toBe(true);
    }
    for (const key of nonPreviewStubKeys) {
      expect(
        RAW_CATALOG_KEYS.has(key) || SUPPLEMENTAL_NON_PREVIEW_KEYS.has(key),
        `Non-preview stub ${key} must exist in raw 4.1.148 catalog`,
      ).toBe(true);
    }
  });

  it("verifies every explicit invokeEda('ns', 'method') literal, ['ns', 'method'] map tuple, and single-string map in tools/*.ts exists in stubs & catalog", () => {
    const files = fs.readdirSync(TOOLS_DIR).filter((f) => f.endsWith(".ts"));
    const callRe = /invokeEda\(\s*"([A-Za-z0-9_]+)"\s*,\s*"([A-Za-z0-9_]+)"/g;
    const tupleRe = /\[\s*"((?:dmt|lib|pcb|pnl|sch|sys)_[A-Za-z0-9_]+)"\s*,\s*"([A-Za-z0-9_]+)"\s*\]/g;
    const singleMapNs: Readonly<Record<string, string>> = {
      ENV_MAP: "sys_Environment",
      UNIT_MAP: "sys_Unit",
      PCB_LAYER_MAP: "pcb_Layer",
      PCB_DRC_EDIT_MAP: "pcb_Drc",
    };
    const checked: string[] = [];
    const referencedPairs = new Set<string>();

    const checkPair = (file: string, ns: string, method: string): void => {
      const key = `${ns}.${method}`;
      checked.push(key);
      referencedPairs.add(key);
      const resolvedCap = lookupEdaMethodCapability(ns, method);
      expect(resolvedCap, `${file}: ${key} must exist in catalog/preview`).not.toBeNull();
      expect(Object.hasOwn(STATIC_EDA_STUBS, key), `${file}: ${key} must exist in STATIC_EDA_STUBS`).toBe(true);
      if (Object.hasOwn(PREVIEW_PRO_API_METHODS, key)) {
        expect(resolvedCap, `${file}: preview ${key} capability mismatch`).toBe(PREVIEW_PRO_API_METHODS[key]);
      } else if (!SUPPLEMENTAL_NON_PREVIEW_KEYS.has(key)) {
        expect(RAW_CATALOG_KEYS.has(key), `${file}: non-preview ${key} must exist in raw 4.1.148 catalog`).toBe(true);
      }
    };

    for (const file of files) {
      const content = fs.readFileSync(path.join(TOOLS_DIR, file), "utf8");
      for (const re of [callRe, tupleRe]) {
        let m: RegExpExecArray | null;
        while ((m = re.exec(content)) !== null) checkPair(file, m[1]!, m[2]!);
      }
      for (const [mapName, ns] of Object.entries(singleMapNs)) {
        const block = new RegExp(`const\\s+${mapName}[^=]*=\\s*\\{([\\s\\S]*?)\\};`).exec(content);
        if (!block) continue;
        const valRe = /:\s*"([A-Za-z0-9_]+)"/g;
        let m: RegExpExecArray | null;
        while ((m = valRe.exec(block[1]!)) !== null) checkPair(file, ns, m[1]!);
      }
      for (const [mapName, skipped] of [
        ["SCH_NS_MAP", new Set(["sch_PrimitiveAttribute.create", "sch_PrimitiveAttribute.delete"])],
        ["PCB_NS_MAP", new Set(["pcb_PrimitivePoured.create", "pcb_PrimitivePoured.modify", "pcb_PrimitiveAttribute.create"])],
      ] as const) {
        const block = new RegExp(`const\\s+${mapName}[^=]*=\\s*\\{([\\s\\S]*?)\\};`).exec(content);
        if (!block) continue;
        const valRe = /:\s*"((?:pcb|sch)_Primitive[A-Za-z0-9_]+)"/g;
        let m: RegExpExecArray | null;
        while ((m = valRe.exec(block[1]!)) !== null) {
          const ns = m[1]!;
          for (const method of ["create", "modify", "delete"]) {
            if (!skipped.has(`${ns}.${method}`)) checkPair(file, ns, method);
          }
        }
      }
    }

    expect(checked.length).toBeGreaterThan(200);

    // Account for the 4 intentional dynamic-ternary dispatch sites in info.ts, system.ts, design-read.ts, and host-fs.ts
    for (const [ns, method] of [...referencedPairs].map((k) => k.split(".") as [string, string])) {
      if (method === "getAll" && /^(?:pcb|sch)_Primitive[A-Z]/.test(ns)) {
        referencedPairs.add(`${ns}.get`);
      }
    }
    const ternarySources: Array<[string, string[]]> = [
      ["info.ts", ["sys_Log.find", "sys_Log.sort"]],
      ["system.ts", ["pcb_ManufactureData.deleteBomTemplate", "sch_ManufactureData.deleteBomTemplate"]],
      [
        "host-fs.ts",
        [
          "sys_FileSystem.listFilesOfFileSystem",
          "sys_FileSystem.existsPathInFileSystem",
          "sys_FileSystem.readFileFromFileSystem",
          "sys_FileSystem.getDocumentsPath",
          "sys_FileSystem.getEdaPath",
          "sys_FileSystem.getLibrariesPaths",
          "sys_FileSystem.getProjectsPaths",
        ],
      ],
    ];
    for (const [fileName, pairs] of ternarySources) {
      const src = fs.readFileSync(path.join(TOOLS_DIR, fileName), "utf8");
      for (const k of pairs) {
        const [ns, method] = k.split(".") as [string, string];
        if (src.includes(`"${ns}"`) && src.includes(`"${method}"`)) {
          referencedPairs.add(k);
        }
      }
    }

    // Every stub in STATIC_EDA_STUBS must be matched by a real tool call site (zero dead stubs)
    const orphans = Object.keys(STATIC_EDA_STUBS).filter((k) => !referencedPairs.has(k));
    expect(orphans).toEqual([]);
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

  it("enforces read/write symmetry across all registered PCB and SCH primitive namespaces", () => {
    const keys = Object.keys(STATIC_EDA_STUBS);
    const primNamespaces = new Set(
      keys
        .map((k) => k.split(".")[0]!)
        .filter((ns) => /^(?:pcb|sch)_Primitive[A-Z]/.test(ns)),
    );
    const noCreate = new Set(["pcb_PrimitivePoured", "pcb_PrimitiveAttribute", "sch_PrimitiveAttribute"]);
    const noModify = new Set(["pcb_PrimitivePoured"]);
    const noDelete = new Set(["sch_PrimitiveAttribute"]);

    for (const ns of [...primNamespaces].sort()) {
      expect(Object.hasOwn(STATIC_EDA_STUBS, `${ns}.get`), `${ns}.get missing`).toBe(true);
      expect(Object.hasOwn(STATIC_EDA_STUBS, `${ns}.getAll`), `${ns}.getAll missing`).toBe(true);
      if (!noDelete.has(ns)) {
        expect(Object.hasOwn(STATIC_EDA_STUBS, `${ns}.delete`), `${ns}.delete missing`).toBe(true);
      }
      if (!noModify.has(ns)) {
        expect(Object.hasOwn(STATIC_EDA_STUBS, `${ns}.modify`), `${ns}.modify missing`).toBe(true);
      }
      if (!noCreate.has(ns)) {
        expect(Object.hasOwn(STATIC_EDA_STUBS, `${ns}.create`), `${ns}.create missing`).toBe(true);
      }
    }
    expect(Object.hasOwn(STATIC_EDA_STUBS, "pcb_PrimitivePoured.create")).toBe(false);
    expect(Object.hasOwn(STATIC_EDA_STUBS, "pcb_PrimitivePoured.modify")).toBe(false);
    expect(Object.hasOwn(STATIC_EDA_STUBS, "pcb_PrimitiveAttribute.create")).toBe(false);
    expect(Object.hasOwn(STATIC_EDA_STUBS, "sch_PrimitiveAttribute.create")).toBe(false);
    expect(Object.hasOwn(STATIC_EDA_STUBS, "sch_PrimitiveAttribute.delete")).toBe(false);
  });
});

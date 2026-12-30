import { describe, expect, it } from "vitest";
import {
  CAPABILITY_IDS,
  CAPABILITY_REGISTRY,
  COMMERCE_ORDER_METHODS,
  EDA_API_CATALOG,
  LAYER1_META_TOOLS,
  LAYER2_CLI_SUBCOMMANDS,
  evaluateSurface,
  listAllCatalogMethods,
  listEnabledCapabilities,
  listExplicitMethodRules,
  listNamespaceDefaultRules,
  lookupEdaMethodCapability,
  resolveCapabilities,
} from "../src/index.js";

describe("Capability registry & presets", () => {
  it("defines exactly 28 unique switches across Domains 0-7", () => {
    expect(CAPABILITY_IDS).toHaveLength(28);
    expect(new Set(CAPABILITY_IDS).size).toBe(28);
    expect(Object.keys(CAPABILITY_REGISTRY).sort()).toEqual([...CAPABILITY_IDS].sort());
  });

  it("matches documented presets exactly", () => {
    const review = resolveCapabilities("review");
    const standard = resolveCapabilities("standard");
    const strict = resolveCapabilities("strict");

    expect(listEnabledCapabilities(review).sort()).toEqual(["design.read", "info.diagnostics", "info.docs"]);
    expect(listEnabledCapabilities(standard).sort()).toEqual([
      "design.pcb_edit",
      "design.project_create",
      "design.read",
      "design.sch_edit",
      "info.diagnostics",
      "info.docs",
    ]);
    expect(listEnabledCapabilities(strict)).toEqual([]);
  });

  it("automatically disables purely CLI-only switches in ext adapter mode", () => {
    const state = resolveCapabilities(
      "strict",
      { "escape.cli_lifecycle": true, "escape.ext_invoke": true, "design.read": true },
      "ext",
    );
    expect(state.flags["escape.cli_lifecycle"]).toBe(false);
    expect(state.flags["escape.ext_invoke"]).toBe(false);
    expect(state.flags["design.read"]).toBe(true);
    expect(evaluateSurface(state, { kind: "cli", path: "open" })).toMatchObject({
      allowed: false,
      reason: "cli_only_in_ext_mode",
    });
    expect(evaluateSurface(state, { kind: "cli", path: "session.close" })).toMatchObject({
      allowed: false,
      reason: "cli_only_in_ext_mode",
    });
  });

  it("rejects unknown capability IDs in overrides", () => {
    expect(() => resolveCapabilities("standard", { "bogus.switch": true } as never)).toThrow(/Unknown capability ID/);
    expect(() => resolveCapabilities("standard", {}, "EXT" as never)).toThrow(/Unknown adapter mode/);
    expect(Object.isFrozen(CAPABILITY_REGISTRY["escape.cli_lifecycle"])).toBe(true);
    expect(Object.isFrozen(LAYER1_META_TOOLS["lceda-pro.help"])).toBe(true);
    expect(Object.isFrozen(LAYER2_CLI_SUBCOMMANDS["open"])).toBe(true);
  });

  it("enforces node budget, plain objects, and explicit __proto__ rejection in SafeParamValue/CapabilityOverridesSchema", async () => {
    const { CapabilityOverridesSchema, SafePropertiesRecord, isSafeJsonValue } = await import("../src/index.js");
    // Diamond DAG exceeding 20,000 visited nodes
    let dag: unknown = { leaf: 1 };
    for (let i = 0; i < 15; i++) dag = [dag, dag];
    expect(isSafeJsonValue(dag).ok).toBe(false);
    expect(isSafeJsonValue(new Date()).ok).toBe(false);
    expect(CapabilityOverridesSchema.safeParse(JSON.parse('{"__proto__":true}')).success).toBe(false);
    expect(SafePropertiesRecord.safeParse(JSON.parse('{"__proto__":{"a":1}}')).success).toBe(false);
    let getterCalled = false;
    const withGetter = Object.defineProperty({}, "x", {
      enumerable: true,
      get() {
        getterCalled = true;
        return 1;
      },
    });
    expect(isSafeJsonValue(withGetter).ok).toBe(false);
    expect(getterCalled).toBe(false);
  });
});

describe("100% classification matrix (Layer 1, Layer 2, Layer 3)", () => {
  it("loads the verified JLCEDA Pro 4.1.148 catalog (109 namespaces / 820 methods)", () => {
    expect(EDA_API_CATALOG.source_version).toBe("4.1.148");
    expect(EDA_API_CATALOG.namespace_count).toBe(109);
    expect(EDA_API_CATALOG.method_count).toBe(820);
    expect(EDA_API_CATALOG.domain_summary).toEqual({
      dmt: { namespaces: 11, methods: 93 },
      lib: { namespaces: 10, methods: 78 },
      pcb: { namespaces: 27, methods: 294 },
      pnl: { namespaces: 1, methods: 1 },
      sch: { namespaces: 30, methods: 162 },
      sys: { namespaces: 30, methods: 192 },
    });
  });

  it("maps all 3 Layer 1 meta-tools and all 19 Layer 2 CLI paths uniquely", () => {
    expect(Object.keys(LAYER1_META_TOOLS)).toHaveLength(3);
    expect(Object.keys(LAYER2_CLI_SUBCOMMANDS)).toHaveLength(19);

    const allEnabled = resolveCapabilities(
      "strict",
      Object.fromEntries(CAPABILITY_IDS.map((id) => [id, true])),
      "cli",
    );

    expect(evaluateSurface(allEnabled, { kind: "meta_tool", name: "lceda-pro.help" }).allowed).toBe(true);
    expect(evaluateSurface(allEnabled, { kind: "meta_tool", name: "lceda-pro.discover" }).allowed).toBe(true);
    expect(evaluateSurface(allEnabled, { kind: "meta_tool", name: "lceda-pro.call" })).toMatchObject({
      allowed: false,
      reason: "unknown_surface",
      recordUnknownHit: true,
    });
    expect(evaluateSurface(allEnabled, { kind: "meta_tool", name: "lceda-pro.call", cliPath: "doctor" })).toMatchObject({
      allowed: true,
      capability: "info.diagnostics",
    });

    for (const [subPath, entry] of Object.entries(LAYER2_CLI_SUBCOMMANDS)) {
      if (entry === "dispatch_invoke") continue;
      const decision = evaluateSurface(allEnabled, { kind: "cli", path: subPath });
      expect(decision, `CLI path ${subPath}`).toMatchObject({
        allowed: true,
        capability: entry.capability,
        cliOnly: true,
      });
    }
  });

  it("classifies 100% of eda-api-catalog.json methods with 0 gaps and 0 rule overlaps", () => {
    const allMethods = listAllCatalogMethods();
    expect(allMethods).toHaveLength(820);

    const unclassified: string[] = [];
    for (const { namespace, method, fullName } of allMethods) {
      const cap = lookupEdaMethodCapability(namespace, method);
      if (!cap) {
        unclassified.push(fullName);
      } else {
        expect(CAPABILITY_IDS).toContain(cap);
      }
    }
    expect(unclassified).toEqual([]);

    // Ensure no explicit method rule points to a stale/non-existent catalog entry
    const catalogSet = new Set(allMethods.map((m) => m.fullName));
    const staleExplicit = listExplicitMethodRules().filter((full) => !catalogSet.has(full));
    expect(staleExplicit).toEqual([]);

    // Ensure no namespace default rule points to a non-existent namespace
    const staleNs = listNamespaceDefaultRules().filter((ns) => !Object.hasOwn(EDA_API_CATALOG.namespaces, ns));
    expect(staleNs).toEqual([]);
  });

  it("maps all 13 order methods to commerce.order and blocks them under all presets", () => {
    expect(COMMERCE_ORDER_METHODS).toHaveLength(13);
    for (const preset of ["review", "standard", "strict"] as const) {
      const state = resolveCapabilities(preset);
      for (const fullName of COMMERCE_ORDER_METHODS) {
        const [ns, method] = fullName.split(".") as [string, string];
        expect(lookupEdaMethodCapability(ns, method)).toBe("commerce.order");
        expect(evaluateSurface(state, { kind: "eda_method", namespace: ns, method })).toMatchObject({
          allowed: false,
          reason: "capability_disabled",
          capability: "commerce.order",
          recordUnknownHit: false,
        });
      }
    }
  });

  it("fails closed with recordUnknownHit on unknown surfaces, prototype keys, and non-eda invoke", () => {
    const state = resolveCapabilities("standard");

    for (const target of [
      { kind: "eda_method" as const, namespace: "sys_Unknown", method: "run" },
      { kind: "eda_method" as const, namespace: "dmt_Project", method: "nonExistent" },
      { kind: "eda_method" as const, namespace: "__proto__", method: "polluted" },
      { kind: "eda_method" as const, namespace: "dmt_Project", method: "constructor" },
      { kind: "cli" as const, path: "secret.exec" },
      { kind: "cli" as const, path: "invoke" },
      { kind: "meta_tool" as const, name: "lceda-pro.evil" },
    ]) {
      expect(evaluateSurface(state, target)).toMatchObject({
        allowed: false,
        reason: "unknown_surface",
        recordUnknownHit: true,
      });
    }

    expect(evaluateSurface(state, { kind: "cli", path: "invoke", extUuid: "third-party-ext" })).toMatchObject({
      allowed: false,
      reason: "capability_disabled",
      capability: "escape.ext_invoke",
    });

    expect(evaluateSurface(state, { kind: "cli", path: "invoke", extUuid: "eda", rawCode: true })).toMatchObject({
      allowed: false,
      reason: "capability_disabled",
      capability: "escape.raw_invoke",
    });

    // Combined extUuid + rawCode requires BOTH capabilities
    const extOnly = resolveCapabilities("strict", { "escape.ext_invoke": true }, "cli");
    expect(evaluateSurface(extOnly, { kind: "cli", path: "invoke", extUuid: "other-ext", rawCode: true })).toMatchObject({
      allowed: false,
      reason: "capability_disabled",
      capability: "escape.raw_invoke",
    });
    const rawOnly = resolveCapabilities("strict", { "escape.raw_invoke": true }, "cli");
    expect(evaluateSurface(rawOnly, { kind: "cli", path: "invoke", extUuid: "other-ext", rawCode: true })).toMatchObject({
      allowed: false,
      reason: "capability_disabled",
      capability: "escape.ext_invoke",
    });
    expect(evaluateSurface(state, { kind: "cli", path: "invoke", extUuid: "   " })).toMatchObject({
      allowed: false,
      reason: "unknown_surface",
      recordUnknownHit: true,
    });

    // Supplemental runtime-verified method absent from doc.api@4.1.148 snapshot
    expect(lookupEdaMethodCapability("lib_Classification", "deleteClassification")).toBe("design.lib_delete");
  });
});

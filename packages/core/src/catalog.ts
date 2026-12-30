import fs from "node:fs";
import type { CapabilityId, CapabilityState } from "./capabilities.js";
import {
  COMMERCE_ORDER_METHODS,
  LAYER1_META_TOOLS,
  LAYER2_CLI_SUBCOMMANDS,
  evaluateSurfaceInCatalog,
  listExplicitMethodRules,
  listNamespaceDefaultRules,
  lookupMethodInCatalog,
  type ClassificationEntry,
  type DomainSummaryEntry,
  type EdaApiCatalogData,
  type SurfaceDecision,
  type SurfaceTarget,
} from "./catalog-engine.js";

export {
  COMMERCE_ORDER_METHODS,
  LAYER1_META_TOOLS,
  LAYER2_CLI_SUBCOMMANDS,
  evaluateSurfaceInCatalog,
  listExplicitMethodRules,
  listNamespaceDefaultRules,
  lookupMethodInCatalog,
  type ClassificationEntry,
  type DomainSummaryEntry,
  type EdaApiCatalogData,
  type SurfaceDecision,
  type SurfaceTarget,
};

const CATALOG_PATH = new URL("../data/eda-api-catalog.json", import.meta.url);

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value)) {
      deepFreeze((value as Record<string, unknown>)[key]);
    }
  }
  return value;
}

function loadCatalog(): EdaApiCatalogData {
  const raw = fs.readFileSync(CATALOG_PATH, "utf8");
  const parsed = JSON.parse(raw) as EdaApiCatalogData;
  if (
    !parsed ||
    typeof parsed !== "object" ||
    Array.isArray(parsed) ||
    parsed.schema_version !== 1 ||
    !parsed.namespaces ||
    typeof parsed.namespaces !== "object" ||
    Array.isArray(parsed.namespaces)
  ) {
    throw new Error("Invalid eda-api-catalog.json");
  }
  for (const [ns, methods] of Object.entries(parsed.namespaces)) {
    if (!Array.isArray(methods) || methods.some((m) => typeof m !== "string")) {
      throw new Error(`Invalid eda-api-catalog.json namespace entry: ${ns}`);
    }
  }
  return deepFreeze(parsed);
}

export const EDA_API_CATALOG: EdaApiCatalogData = loadCatalog();

export function listAllCatalogMethods(): Array<{ namespace: string; method: string; fullName: string }> {
  const result: Array<{ namespace: string; method: string; fullName: string }> = [];
  for (const [namespace, methods] of Object.entries(EDA_API_CATALOG.namespaces)) {
    for (const method of methods) {
      result.push({ namespace, method, fullName: `${namespace}.${method}` });
    }
  }
  return result;
}

export function lookupEdaMethodCapability(namespace: string, method: string): CapabilityId | null {
  return lookupMethodInCatalog(EDA_API_CATALOG, namespace, method);
}

export function evaluateSurface(state: CapabilityState, target: SurfaceTarget): SurfaceDecision {
  return evaluateSurfaceInCatalog(EDA_API_CATALOG, state, target);
}

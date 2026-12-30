import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

export interface DomainSummaryEntry {
  namespaces: number;
  methods: number;
}

export interface EdaApiCatalog {
  schema_version: 1;
  source: "doc.api" | "@jlceda/pro-api-types";
  source_version: string;
  namespace_count: number;
  method_count: number;
  domain_summary: Record<string, DomainSummaryEntry>;
  namespaces: Record<string, string[]>;
}

export interface MethodSignatureSummary {
  name: string;
  parameters: Array<{ name: string; optional: boolean; type: string }>;
  returnType: string;
  jsDocSummary?: string;
}

export interface SignaturesReport {
  source: "@jlceda/pro-api-types";
  source_version: string;
  namespace_count: number;
  method_count: number;
  type_count: number;
  namespaces: Record<string, MethodSignatureSummary[]>;
}

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(SCRIPT_DIR, "..");
const DEFAULT_OUT = path.join(REPO_ROOT, "packages", "core", "data", "eda-api-catalog.json");

const FORBIDDEN_KEYS = new Set(["__proto__", "prototype", "constructor"]);
const SAFE_IDENT_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

function assertNotFlag(val: string | undefined, flag: string): string {
  if (!val || val.startsWith("--")) {
    throw new Error(`Missing or invalid path after ${flag}`);
  }
  return val;
}

function parseArgs(argv: string[]): {
  fromDocApi?: string;
  fromTypes: boolean;
  dumpSignatures?: string;
  out: string;
  check: boolean;
} {
  let fromDocApi: string | undefined;
  let fromTypes = false;
  let dumpSignatures: string | undefined;
  let out = DEFAULT_OUT;
  let check = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--from-doc-api") {
      fromDocApi = assertNotFlag(argv[++i], "--from-doc-api");
    } else if (arg === "--from-types") {
      fromTypes = true;
    } else if (arg === "--dump-signatures") {
      dumpSignatures = assertNotFlag(argv[++i], "--dump-signatures");
    } else if (arg === "--out") {
      out = path.resolve(assertNotFlag(argv[++i], "--out"));
    } else if (arg === "--check") {
      check = true;
    } else {
      throw new Error(`Unknown CLI argument: ${arg}`);
    }
  }

  return {
    ...(fromDocApi !== undefined ? { fromDocApi } : {}),
    fromTypes,
    ...(dumpSignatures !== undefined ? { dumpSignatures } : {}),
    out,
    check,
  };
}

function buildCatalog(
  source: EdaApiCatalog["source"],
  sourceVersion: string,
  rawNamespaces: Record<string, string[]>,
): EdaApiCatalog {
  const sortedNsNames = Object.keys(rawNamespaces)
    .filter((ns) => !FORBIDDEN_KEYS.has(ns) && SAFE_IDENT_RE.test(ns))
    .sort((a, b) => a.localeCompare(b, "en"));
  const namespaces = Object.create(null) as Record<string, string[]>;
  const domainSummary = Object.create(null) as Record<string, DomainSummaryEntry>;
  let methodCount = 0;

  for (const ns of sortedNsNames) {
    const list = (rawNamespaces[ns] ?? []).filter((m) => !FORBIDDEN_KEYS.has(m) && SAFE_IDENT_RE.test(m));
    const uniqueSorted = [...new Set(list)].sort((a, b) => a.localeCompare(b, "en"));
    namespaces[ns] = uniqueSorted;
    methodCount += uniqueSorted.length;

    const prefix = ns.includes("_") ? ns.slice(0, ns.indexOf("_")) : ns;
    const existing = Object.hasOwn(domainSummary, prefix) ? domainSummary[prefix] : undefined;
    const entry = existing ?? { namespaces: 0, methods: 0 };
    entry.namespaces += 1;
    entry.methods += uniqueSorted.length;
    domainSummary[prefix] = entry;
  }

  const sortedDomains = Object.create(null) as Record<string, DomainSummaryEntry>;
  for (const key of Object.keys(domainSummary).sort((a, b) => a.localeCompare(b, "en"))) {
    const entry = domainSummary[key];
    if (entry) sortedDomains[key] = entry;
  }

  return {
    schema_version: 1,
    source,
    source_version: sourceVersion,
    namespace_count: sortedNsNames.length,
    method_count: methodCount,
    domain_summary: sortedDomains,
    namespaces,
  };
}

function loadFromDocApiJson(filePath: string): EdaApiCatalog {
  const rawText = fs.readFileSync(filePath, "utf8").replace(/^\uFEFF/, "");
  const parsed = JSON.parse(rawText) as {
    source_version?: string;
    sourceVersion?: string;
    namespaces?: unknown;
  };

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed) || !parsed.namespaces || typeof parsed.namespaces !== "object" || Array.isArray(parsed.namespaces)) {
    throw new Error(`Invalid doc.api catalog JSON in ${filePath}: missing plain "namespaces" object`);
  }

  const sourceVersion = String(parsed.source_version ?? parsed.sourceVersion ?? "unknown");
  const normalized = Object.create(null) as Record<string, string[]>;

  for (const [ns, value] of Object.entries(parsed.namespaces as Record<string, unknown>)) {
    if (FORBIDDEN_KEYS.has(ns) || !SAFE_IDENT_RE.test(ns)) {
      throw new Error(`Invalid namespace identifier "${ns}"`);
    }
    if (!Array.isArray(value)) {
      throw new Error(`Namespace "${ns}" must map to an array of method names`);
    }
    normalized[ns] = value.map((item) => {
      const methodName =
        typeof item === "string"
          ? item
          : item && typeof item === "object" && "name" in item && typeof item.name === "string"
            ? item.name
            : undefined;
      if (!methodName || FORBIDDEN_KEYS.has(methodName) || !SAFE_IDENT_RE.test(methodName)) {
        throw new Error(`Unsupported or invalid method entry in namespace "${ns}"`);
      }
      return methodName;
    });
  }

  return buildCatalog("doc.api", sourceVersion, normalized);
}

function extractFromProApiTypes(): { catalog: EdaApiCatalog; signatures: SignaturesReport } {
  const pkgDir = path.join(REPO_ROOT, "node_modules", "@jlceda", "pro-api-types");
  const pkgJsonPath = path.join(pkgDir, "package.json");
  if (!fs.existsSync(pkgJsonPath)) {
    throw new Error(`@jlceda/pro-api-types not found at ${pkgDir}. Run pnpm install first.`);
  }
  const pkgJson = JSON.parse(fs.readFileSync(pkgJsonPath, "utf8")) as {
    version: string;
    types?: string;
    typings?: string;
  };
  const entryFile = path.resolve(pkgDir, pkgJson.types ?? pkgJson.typings ?? "index.d.ts");

  const program = ts.createProgram([entryFile], {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.NodeNext,
    moduleResolution: ts.ModuleResolutionKind.NodeNext,
    skipLibCheck: true,
    strict: false,
  });
  const checker = program.getTypeChecker();

  let edaSymbol: ts.Symbol | undefined;
  let typeCount = 0;

  const visit = (node: ts.Node): void => {
    if (
      ts.isInterfaceDeclaration(node) ||
      ts.isTypeAliasDeclaration(node) ||
      ts.isClassDeclaration(node) ||
      ts.isEnumDeclaration(node)
    ) {
      typeCount += 1;
    }
    if (ts.isVariableStatement(node)) {
      for (const decl of node.declarationList.declarations) {
        if (ts.isIdentifier(decl.name) && decl.name.text === "eda") {
          edaSymbol = checker.getSymbolAtLocation(decl.name);
        }
      }
    }
    if (ts.isModuleDeclaration(node) && node.body) {
      ts.forEachChild(node.body, visit);
    }
  };

  const resolvedPkgDir = `${path.resolve(pkgDir)}${path.sep}`;
  for (const sf of program.getSourceFiles()) {
    const resolvedSf = path.resolve(sf.fileName);
    if (!resolvedSf.startsWith(resolvedPkgDir)) continue;
    ts.forEachChild(sf, visit);
  }

  if (!edaSymbol) {
    throw new Error("Could not locate top-level `eda` declaration in @jlceda/pro-api-types");
  }

  const edaType = checker.getTypeOfSymbol(edaSymbol);
  const rawNamespaces: Record<string, string[]> = {};
  const sigNamespaces: Record<string, MethodSignatureSummary[]> = {};
  let totalSigMethods = 0;

  for (const nsProp of edaType.getProperties().sort((a, b) => a.name.localeCompare(b.name, "en"))) {
    const nsName = nsProp.name;
    if (!/^[a-z]+_[A-Za-z0-9_]+$/.test(nsName)) continue;

    const nsType = checker.getTypeOfSymbol(nsProp);
    const methodNames: string[] = [];
    const methodSigs: MethodSignatureSummary[] = [];

    for (const member of nsType.getProperties().sort((a, b) => a.name.localeCompare(b.name, "en"))) {
      if (member.name.startsWith("_")) continue;
      const memberType = checker.getTypeOfSymbol(member);
      const callSigs = memberType.getCallSignatures();
      if (callSigs.length === 0) continue;

      methodNames.push(member.name);
      const sig = callSigs[0];
      if (!sig) continue;
      const parameters = sig.getParameters().map((p) => {
        const decl = p.valueDeclaration;
        const optional =
          (p.flags & ts.SymbolFlags.Optional) !== 0 ||
          (decl !== undefined && ts.isParameter(decl) && (decl.questionToken !== undefined || decl.initializer !== undefined));
        return {
          name: p.name,
          optional,
          type: checker.typeToString(checker.getTypeOfSymbol(p)),
        };
      });
      const jsDoc = ts.displayPartsToString(member.getDocumentationComment(checker)).trim();
      methodSigs.push({
        name: member.name,
        parameters,
        returnType: checker.typeToString(sig.getReturnType()),
        ...(jsDoc ? { jsDocSummary: jsDoc.split(/\r?\n/)[0] ?? "" } : {}),
      });
      totalSigMethods += 1;
    }

    if (methodNames.length > 0) {
      rawNamespaces[nsName] = methodNames;
      sigNamespaces[nsName] = methodSigs;
    }
  }

  return {
    catalog: buildCatalog("@jlceda/pro-api-types", pkgJson.version, rawNamespaces),
    signatures: {
      source: "@jlceda/pro-api-types",
      source_version: pkgJson.version,
      namespace_count: Object.keys(sigNamespaces).length,
      method_count: totalSigMethods,
      type_count: typeCount,
      namespaces: sigNamespaces,
    },
  };
}

function serialize(value: unknown): string {
  return JSON.stringify(value, null, 2) + "\n";
}

function main(): void {
  const args = parseArgs(process.argv.slice(2));

  if (args.check) {
    if (!fs.existsSync(args.out)) {
      throw new Error(`Catalog file missing: ${args.out}`);
    }
    const existingText = fs.readFileSync(args.out, "utf8");
    const existing = JSON.parse(existingText) as EdaApiCatalog;
    const recomputed = buildCatalog(existing.source, existing.source_version, existing.namespaces);
    const expectedText = serialize(recomputed);
    if (existingText.replace(/\r\n/g, "\n") !== expectedText) {
      throw new Error(`Catalog drift detected in ${args.out}. Run pnpm catalog:generate to normalize.`);
    }
    console.log(
      `[OK] Catalog verified: source=${recomputed.source}@${recomputed.source_version} namespaces=${recomputed.namespace_count} methods=${recomputed.method_count}`,
    );
    return;
  }

  let catalog: EdaApiCatalog | undefined;
  if (args.dumpSignatures) {
    const extracted = extractFromProApiTypes();
    const sigOut = path.resolve(args.dumpSignatures);
    fs.mkdirSync(path.dirname(sigOut), { recursive: true });
    fs.writeFileSync(sigOut, serialize(extracted.signatures), "utf8");
    console.log(
      `[OK] Signatures written to ${sigOut} (${extracted.signatures.namespace_count} namespaces / ${extracted.signatures.method_count} methods / ${extracted.signatures.type_count} types)`,
    );
    if (args.fromTypes && !args.fromDocApi) {
      catalog = extracted.catalog;
    }
  }
  if (args.fromDocApi) {
    catalog = loadFromDocApiJson(path.resolve(args.fromDocApi));
  } else if (args.fromTypes && !catalog) {
    catalog = extractFromProApiTypes().catalog;
  }
  if (!catalog) {
    if (args.dumpSignatures) return;
    throw new Error("Specify --from-doc-api <path>, --from-types, --dump-signatures <path>, or --check");
  }

  fs.mkdirSync(path.dirname(args.out), { recursive: true });
  fs.writeFileSync(args.out, serialize(catalog), "utf8");
  console.log(
    `[OK] Catalog written to ${args.out}: source=${catalog.source}@${catalog.source_version} namespaces=${catalog.namespace_count} methods=${catalog.method_count}`,
  );
}

main();

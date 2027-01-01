import crypto from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const EXT_ROOT = path.resolve(SCRIPT_DIR, "..");
const REPO_ROOT = path.resolve(EXT_ROOT, "..", "..");
const DIST_DIR = path.join(EXT_ROOT, "dist");
const BUILD_DIR = path.join(EXT_ROOT, "build");
const BUNDLE_ONLY = process.argv.includes("--bundle-only");
const IS_SMOKE = process.argv.includes("--smoke");
const IS_MANUAL = process.argv.includes("--manual");
const WITH_SERVER_BUNDLE = process.argv.includes("--with-server-bundle");
const DEFAULT_SMOKE_UUID = "a19d3e5b7c2f4810b6d4e2a8c3f19075";
const DEFAULT_MANUAL_UUID = "e4b7c2d9f1a64830b5e8d1c7a2f94618";
type BuildProfile = "release" | "smoke" | "manual";
const BUILD_PROFILE: BuildProfile = IS_SMOKE ? "smoke" : IS_MANUAL ? "manual" : "release";
const PROFILE_META = {
  release: { suffix: "", menuIdSuffix: "", menuLabel: "", displayLabel: "", distSubdir: "", stageSubdir: "stage", settingsTopic: "jlceda-typed-mcp.settings" },
  smoke: { suffix: "-smoke", menuIdSuffix: "Smoke", menuLabel: "（测试版）", displayLabel: "（自动化测试版）", distSubdir: "smoke-dist", stageSubdir: "stage-smoke", settingsTopic: "jlceda-typed-mcp-smoke.settings" },
  manual: { suffix: "-manual", menuIdSuffix: "Manual", menuLabel: "（人工测试版）", displayLabel: "（人工测试版）", distSubdir: "manual-dist", stageSubdir: "stage-manual", settingsTopic: "jlceda-typed-mcp-manual.settings" },
} as const;
const SERVER_BUNDLE_ASSET_REL = "assets/jlceda-typed-mcp-server.zip";

function getFlagValue(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  if (idx === -1) return undefined;
  const val = process.argv[idx + 1];
  if (!val || val.startsWith("--")) {
    throw new Error(`Missing value after ${flag}`);
  }
  return val;
}

export interface ExtensionManifest {
  name: string;
  uuid: string;
  displayName?: string;
  version: string;
  publisher?: unknown;
  repository?: {
    type?: unknown;
    url?: unknown;
  };
  categories?: unknown;
  images?: {
    logo?: unknown;
    banner?: unknown;
    [key: string]: unknown;
  };
  entry?: unknown;
  license?: unknown;
  description?: unknown;
  headerMenus?: Record<
    string,
    Array<{
      id: string;
      title: string;
      menuItems?: Array<Record<string, unknown>>;
      [key: string]: unknown;
    }>
  >;
  [key: string]: unknown;
}

const MAX_LOGO_BYTES = 5 * 1024 * 1024;
const MIN_LOGO_PX = 200;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function resolveInsideStage(stageDir: string, relPath: string, label: string): string {
  const root = path.resolve(stageDir);
  const target = path.resolve(root, relPath);
  const prefix = root.endsWith(path.sep) ? root : `${root}${path.sep}`;
  if (!target.startsWith(prefix)) {
    throw new Error(`${label} escapes package directory: ${relPath}`);
  }
  return target;
}

export function validateStagedPackage(stageDir: string, manifest: ExtensionManifest): void {
  for (const field of ["name", "uuid", "displayName", "description", "version", "publisher", "license", "entry"] as const) {
    const val = manifest[field];
    if (typeof val !== "string" || val.trim().length === 0) {
      throw new Error(`extension.json missing required non-empty string field "${field}"`);
    }
  }
  if (!/^[a-f0-9]{32}$/i.test(manifest.uuid)) {
    throw new Error(`extension.json "uuid" must be 32 hex chars: ${manifest.uuid}`);
  }
  if (
    !manifest.repository ||
    typeof manifest.repository !== "object" ||
    typeof manifest.repository.type !== "string" ||
    manifest.repository.type.trim().length === 0 ||
    typeof manifest.repository.url !== "string"
  ) {
    throw new Error('extension.json must include "repository": { "type": string, "url": string }');
  }
  const hasCategories =
    (typeof manifest.categories === "string" && manifest.categories.trim().length > 0) ||
    (Array.isArray(manifest.categories) &&
      manifest.categories.length > 0 &&
      manifest.categories.every((c) => typeof c === "string" && c.trim().length > 0));
  if (!hasCategories) {
    throw new Error('extension.json must include at least one non-empty "categories" value');
  }

  const entryRel = String(manifest.entry);
  const entryCandidate = resolveInsideStage(stageDir, entryRel, "entry");
  const entryFile = fs.existsSync(entryCandidate) && fs.statSync(entryCandidate).isFile()
    ? entryCandidate
    : resolveInsideStage(stageDir, `${entryRel}.js`, "entry");
  if (!fs.existsSync(entryFile) || !fs.statSync(entryFile).isFile() || fs.statSync(entryFile).size === 0) {
    throw new Error(`extension.json entry file missing or empty: ${entryRel}`);
  }

  const logoRel = manifest.images?.logo;
  if (typeof logoRel !== "string" || logoRel.trim().length === 0) {
    throw new Error('extension.json must include "images.logo"');
  }
  const logoPath = resolveInsideStage(stageDir, logoRel, "images.logo");
  if (!fs.existsSync(logoPath) || !fs.statSync(logoPath).isFile()) {
    throw new Error(`Logo file not found: ${logoRel}`);
  }
  const ext = path.extname(logoPath).toLowerCase();
  if (ext !== ".png" && ext !== ".jpg" && ext !== ".jpeg") {
    throw new Error(`Logo must be PNG or JPEG: ${logoRel}`);
  }
  const logoBuf = fs.readFileSync(logoPath);
  if (logoBuf.byteLength === 0 || logoBuf.byteLength > MAX_LOGO_BYTES) {
    throw new Error(`Logo size out of bounds (1..${MAX_LOGO_BYTES} bytes): ${logoBuf.byteLength}`);
  }
  if (ext === ".png") {
    if (
      logoBuf.byteLength < 24 ||
      !logoBuf.subarray(0, 8).equals(PNG_SIGNATURE) ||
      logoBuf.readUInt32BE(8) !== 13 ||
      logoBuf.subarray(12, 16).toString("ascii") !== "IHDR"
    ) {
      throw new Error(`Invalid PNG header/IHDR in logo: ${logoRel}`);
    }
    const width = logoBuf.readUInt32BE(16);
    const height = logoBuf.readUInt32BE(20);
    if (width < MIN_LOGO_PX || height < MIN_LOGO_PX) {
      throw new Error(`Logo resolution must be at least ${MIN_LOGO_PX}x${MIN_LOGO_PX} (got ${width}x${height})`);
    }
  } else {
    if (logoBuf.byteLength < 3 || logoBuf[0] !== 0xff || logoBuf[1] !== 0xd8 || logoBuf[2] !== 0xff) {
      throw new Error(`Invalid JPEG magic header in logo: ${logoRel}`);
    }
    let offset = 2;
    let jpegDims: { width: number; height: number } | undefined;
    while (offset + 4 < logoBuf.byteLength && logoBuf[offset] === 0xff) {
      while (offset < logoBuf.byteLength && logoBuf[offset] === 0xff) offset += 1;
      if (offset >= logoBuf.byteLength) break;
      const marker = logoBuf[offset]!;
      offset += 1;
      if (marker === 0xda || marker === 0xd9) break;
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        continue;
      }
      if (offset + 2 > logoBuf.byteLength) break;
      const segLen = logoBuf.readUInt16BE(offset);
      if (segLen < 2 || offset + segLen > logoBuf.byteLength) break;
      if (
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf)
      ) {
        if (segLen >= 7 && offset + 7 <= logoBuf.byteLength) {
          jpegDims = { height: logoBuf.readUInt16BE(offset + 3), width: logoBuf.readUInt16BE(offset + 5) };
        }
        break;
      }
      offset += segLen;
    }
    if (!jpegDims || jpegDims.width < MIN_LOGO_PX || jpegDims.height < MIN_LOGO_PX) {
      throw new Error(
        `JPEG logo resolution must be at least ${MIN_LOGO_PX}x${MIN_LOGO_PX} (got ${jpegDims ? `${jpegDims.width}x${jpegDims.height}` : "unreadable"})`,
      );
    }
  }
  if (manifest.images?.banner !== undefined) {
    if (typeof manifest.images.banner !== "string" || manifest.images.banner.trim().length === 0) {
      throw new Error('extension.json "images.banner" must be a non-empty string when set');
    }
    const bannerRel = manifest.images.banner;
    const bannerPath = resolveInsideStage(stageDir, bannerRel, "images.banner");
    if (!fs.existsSync(bannerPath) || !fs.statSync(bannerPath).isFile()) {
      throw new Error(`Banner file not found: ${bannerRel}`);
    }
    const bannerExt = path.extname(bannerPath).toLowerCase();
    if (bannerExt !== ".jpg" && bannerExt !== ".jpeg" && bannerExt !== ".png") {
      throw new Error(`Banner must be JPEG or PNG: ${bannerRel}`);
    }
    const bannerBuf = fs.readFileSync(bannerPath);
    const bannerSize = bannerBuf.byteLength;
    if (bannerSize === 0 || bannerSize > MAX_LOGO_BYTES) {
      throw new Error(`Banner size out of bounds (1..${MAX_LOGO_BYTES} bytes): ${bannerSize}`);
    }
    const isPng =
      bannerBuf.byteLength >= 24 &&
      bannerBuf.subarray(0, 8).equals(PNG_SIGNATURE) &&
      bannerBuf.readUInt32BE(8) === 13 &&
      bannerBuf.subarray(12, 16).toString("ascii") === "IHDR";
    const isJpeg = bannerBuf.byteLength >= 3 && bannerBuf[0] === 0xff && bannerBuf[1] === 0xd8 && bannerBuf[2] === 0xff;
    if ((bannerExt === ".png" && !isPng) || ((bannerExt === ".jpg" || bannerExt === ".jpeg") && !isJpeg)) {
      throw new Error(`Invalid image magic header in banner: ${bannerRel}`);
    }
  }
  const settingsHtmlPath = path.join(stageDir, "iframe", "settings.html");
  if (!fs.existsSync(settingsHtmlPath) || fs.statSync(settingsHtmlPath).size === 0) {
    throw new Error("Missing required iframe/settings.html in package");
  }
  if (fs.existsSync(path.join(stageDir, "iframe", "src"))) {
    throw new Error("Raw iframe/src directory must not be included in packaged .eext");
  }
  for (const requiredDoc of ["README.md", "CHANGELOG.md", "LICENSE", "LICENSE-MITNC-1.0", "LICENSE-AGPL-3.0-or-later"]) {
    const docPath = path.join(stageDir, requiredDoc);
    if (!fs.existsSync(docPath) || fs.statSync(docPath).size === 0) {
      throw new Error(`Missing required package document: ${requiredDoc}`);
    }
  }
}

export interface BuildManifestOptions {
  profile?: BuildProfile;
  publisherOverride?: string;
  profileUuid?: string;
}

export function buildEffectiveManifest(raw: ExtensionManifest, opts?: BuildManifestOptions): ExtensionManifest {
  const profile = opts?.profile ?? BUILD_PROFILE;
  const publisherOverride = opts !== undefined ? opts.publisherOverride : getFlagValue("--publisher");
  let baseManifest = raw;
  if (publisherOverride !== undefined) {
    const trimmed = publisherOverride.trim();
    if (!trimmed) {
      throw new Error("--publisher must be a non-empty string");
    }
    baseManifest = { ...raw, publisher: trimmed };
  }
  if (profile === "release") {
    return baseManifest;
  }
  const meta = PROFILE_META[profile];
  const uuidFlag = profile === "smoke" ? "--smoke-uuid" : "--manual-uuid";
  const defaultUuid = profile === "smoke" ? DEFAULT_SMOKE_UUID : DEFAULT_MANUAL_UUID;
  const otherDefaultUuid = profile === "smoke" ? DEFAULT_MANUAL_UUID : DEFAULT_SMOKE_UUID;
  const otherLabel = profile === "smoke" ? "manual" : "smoke";
  // Note: only default smoke/manual/release UUIDs are cross-checked here;
  // custom UUID overrides must be kept distinct manually.
  const rawUuid = opts !== undefined ? opts.profileUuid : getFlagValue(uuidFlag);
  const profileUuid = rawUuid?.trim() || defaultUuid;
  if (!/^[a-f0-9]{32}$/i.test(profileUuid)) {
    throw new Error(`Invalid ${uuidFlag} (expected 32 hex chars): ${profileUuid}`);
  }
  if (profileUuid.toLowerCase() === String(baseManifest.uuid).toLowerCase()) {
    throw new Error(`${profile} UUID must differ from release extension UUID so both can coexist.`);
  }
  if (profileUuid.toLowerCase() === otherDefaultUuid.toLowerCase()) {
    throw new Error(`${profile} UUID must differ from default ${otherLabel} UUID so all three can coexist.`);
  }

  const nextMenus: ExtensionManifest["headerMenus"] = {};
  if (baseManifest.headerMenus && typeof baseManifest.headerMenus === "object") {
    for (const [scope, groups] of Object.entries(baseManifest.headerMenus)) {
      nextMenus[scope] = groups.map((group) => ({
        ...group,
        id: `${group.id}${meta.menuIdSuffix}`,
        title: `${group.title}${meta.menuLabel}`,
        ...(Array.isArray(group.menuItems)
          ? {
              menuItems: group.menuItems.map((item) => ({
                ...item,
                ...(typeof item.id === "string" ? { id: `${item.id}${meta.menuIdSuffix}` } : {}),
              })),
            }
          : {}),
      }));
    }
  }

  return {
    ...baseManifest,
    name: `${baseManifest.name}${meta.suffix}`,
    uuid: profileUuid.toLowerCase(),
    displayName: `${baseManifest.displayName ?? baseManifest.name}${meta.displayLabel}`,
    ...(baseManifest.headerMenus ? { headerMenus: nextMenus } : {}),
  };
}

function assertNoSymlinks(dir: string): void {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isSymbolicLink()) {
      throw new Error(`Unexpected symlink in package stage: ${full}`);
    }
    if (entry.isDirectory()) {
      assertNoSymlinks(full);
    }
  }
}

function stripUnneededRuntimeFiles(dir: string): void {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory() && entry.name === ".bin" && path.basename(dir) === "node_modules") {
      fs.rmSync(full, { recursive: true, force: true });
      continue;
    }
    if (entry.isSymbolicLink()) {
      throw new Error(`Unexpected symlink in embedded server bundle: ${full}`);
    }
    if (entry.isDirectory()) {
      stripUnneededRuntimeFiles(full);
    } else if (
      /\.(?:d\.(?:ts|mts|cts)(?:\.map)?|(?:js|mjs|cjs)\.map)$/i.test(entry.name)
    ) {
      fs.rmSync(full, { force: true });
    }
  }
}

function createZipFromDir(sourceDir: string, outZipPath: string): void {
  fs.rmSync(outZipPath, { force: true });
  if (process.platform === "win32") {
    // Pass paths via environment variables (zero shell/quote interpolation), fail on errors, and write UTF-8 POSIX '/' entry names.
    const psScript = [
      "$ErrorActionPreference = 'Stop'",
      "Add-Type -AssemblyName System.IO.Compression",
      "Add-Type -AssemblyName System.IO.Compression.FileSystem",
      "$root = [System.IO.Path]::GetFullPath($env:JLCEDA_ZIP_SRC)",
      "$zip = [System.IO.Compression.ZipFile]::Open($env:JLCEDA_ZIP_OUT, [System.IO.Compression.ZipArchiveMode]::Create, [System.Text.Encoding]::UTF8)",
      "try {",
      "  Get-ChildItem -LiteralPath $root -Recurse -File | ForEach-Object {",
      "    $rel = $_.FullName.Substring($root.Length).TrimStart('\\', '/').Replace('\\', '/')",
      "    [void][System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $_.FullName, $rel, [System.IO.Compression.CompressionLevel]::Optimal)",
      "  }",
      "} finally { $zip.Dispose() }",
    ].join("; ");
    execFileSync("powershell", ["-NoProfile", "-Command", psScript], {
      stdio: "inherit",
      env: { ...process.env, JLCEDA_ZIP_SRC: sourceDir, JLCEDA_ZIP_OUT: outZipPath },
    });
  } else {
    try {
      execFileSync("zip", ["-r", outZipPath, ".", "-x", "*/.*", ".*"], { cwd: sourceDir, stdio: "inherit" });
    } catch (err) {
      const e = err as NodeJS.ErrnoException;
      if (e.code === "ENOENT") {
        throw new Error("Missing 'zip' CLI utility required to build .eext packages on POSIX platforms.");
      }
      throw err;
    }
  }
}

const PNPM_BIN_NAMES = new Set(["pnpm", "pnpm.js", "pnpm.cjs", "pnpm.mjs", "pnpm.cmd", "pnpm.bat", "pnpm.exe"]);

function hasCmdMetachar(value: string): boolean {
  return /[&|<>^%!()\r\n\0"]/.test(value);
}

function quoteCmdArg(arg: string): string {
  if (!/[\s;,=]/.test(arg)) return arg;
  return `"${arg.replace(/\\+$/g, (m) => m + m)}"`;
}

function runWin32Cmd(cmdLine: string): void {
  const res = spawnSync("cmd.exe", ["/d", "/s", "/c", `"${cmdLine}"`], {
    cwd: REPO_ROOT,
    stdio: "inherit",
    windowsVerbatimArguments: true,
  });
  if (res.error) throw res.error;
  if (res.status !== 0) {
    throw new Error(`cmd.exe exited with code ${res.status ?? res.signal ?? "unknown"}`);
  }
}

function runPnpmDeploy(deployArgs: string[]): void {
  const npmExecPath = process.env.npm_execpath;
  if (npmExecPath && fs.existsSync(npmExecPath) && PNPM_BIN_NAMES.has(path.basename(npmExecPath).toLowerCase())) {
    if (/\.(?:c|m)?js$/i.test(npmExecPath)) {
      execFileSync(process.execPath, [npmExecPath, ...deployArgs], { cwd: REPO_ROOT, stdio: "inherit" });
      return;
    }
    if (process.platform === "win32" && /\.(?:cmd|bat)$/i.test(npmExecPath)) {
      if (hasCmdMetachar(npmExecPath) || deployArgs.some(hasCmdMetachar)) {
        throw new Error("Refusing to invoke cmd.exe with metacharacters in pnpm path or deploy arguments.");
      }
      // Wrap the whole /c command line in an extra pair of quotes with windowsVerbatimArguments
      // so cmd.exe does not strip quotes from spaced npmExecPath or stageDir.
      runWin32Cmd([quoteCmdArg(npmExecPath), ...deployArgs.map(quoteCmdArg)].join(" "));
      return;
    }
    execFileSync(npmExecPath, deployArgs, { cwd: REPO_ROOT, stdio: "inherit" });
    return;
  }
  if (process.platform === "win32") {
    try {
      execFileSync("pnpm.exe", deployArgs, { cwd: REPO_ROOT, stdio: "inherit" });
      return;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
    }
    if (deployArgs.some(hasCmdMetachar)) {
      throw new Error("Refusing to invoke cmd.exe with metacharacters in deploy arguments.");
    }
    runWin32Cmd(["pnpm.cmd", ...deployArgs.map(quoteCmdArg)].join(" "));
    return;
  }
  execFileSync("pnpm", deployArgs, { cwd: REPO_ROOT, stdio: "inherit" });
}

const SETTINGS_CSS_PLACEHOLDER = "/*__JLCEDA_SETTINGS_CSS__*/";
const SETTINGS_JS_PLACEHOLDER = "/*__JLCEDA_SETTINGS_JS__*/";
const SETTINGS_JS_FILES = [
  "settings-copy.js",
  "settings-url-preview.js",
  "settings-caps-modal.js",
  "settings-app.js",
] as const;

function countOccurrences(haystack: string, needle: string): number {
  let count = 0;
  let offset = 0;
  while (true) {
    const idx = haystack.indexOf(needle, offset);
    if (idx === -1) return count;
    count += 1;
    offset = idx + needle.length;
  }
}

export function assembleSettingsHtml(iframeSrcDir: string = path.join(EXT_ROOT, "iframe", "src")): string {
  let dirStat: fs.Stats;
  try {
    dirStat = fs.lstatSync(iframeSrcDir);
  } catch {
    throw new Error(`Missing required iframe source directory: ${iframeSrcDir}`);
  }
  if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) {
    throw new Error(`iframe source path must be a regular directory (no symlinks): ${iframeSrcDir}`);
  }
  const readLf = (fileName: string): string => {
    const full = path.join(iframeSrcDir, fileName);
    let fileStat: fs.Stats;
    try {
      fileStat = fs.lstatSync(full);
    } catch {
      throw new Error(`Missing required iframe source file: ${full}`);
    }
    if (fileStat.isSymbolicLink() || !fileStat.isFile()) {
      throw new Error(`iframe source file must be a regular file (no symlinks): ${full}`);
    }
    return fs.readFileSync(full, "utf8").replace(/\r\n?/g, "\n").replace(/\n+$/, "");
  };

  const template = readLf("settings.template.html") + "\n";
  const css = readLf("settings.css");
  const cssCount = countOccurrences(template, SETTINGS_CSS_PLACEHOLDER);
  const jsCount = countOccurrences(template, SETTINGS_JS_PLACEHOLDER);
  if (cssCount !== 1 || jsCount !== 1) {
    throw new Error(
      `Expected exactly 1 CSS and 1 JS placeholder in settings.template.html (got css=${cssCount}, js=${jsCount})`,
    );
  }
  if (
    /<\/?style\b/i.test(css) ||
    css.includes(SETTINGS_CSS_PLACEHOLDER) ||
    css.includes(SETTINGS_JS_PLACEHOLDER)
  ) {
    throw new Error("settings.css contains forbidden style tag or template placeholder");
  }

  const jsParts: string[] = [];
  for (const fileName of SETTINGS_JS_FILES) {
    const part = readLf(fileName);
    if (
      /<\/?script\b/i.test(part) ||
      part.includes(SETTINGS_CSS_PLACEHOLDER) ||
      part.includes(SETTINGS_JS_PLACEHOLDER)
    ) {
      throw new Error(`${fileName} contains forbidden script tag or template placeholder`);
    }
    jsParts.push(part);
  }

  const wrappedJs = `    (function () {\n${jsParts.join("\n\n")}\n    })();`;
  const assembled = template
    .replace(SETTINGS_CSS_PLACEHOLDER, () => css)
    .replace(SETTINGS_JS_PLACEHOLDER, () => wrappedJs);
  if (assembled.includes(SETTINGS_CSS_PLACEHOLDER) || assembled.includes(SETTINGS_JS_PLACEHOLDER)) {
    throw new Error("Assembled iframe/settings.html still contains unresolved placeholders");
  }
  return assembled;
}

export function transformSettingsHtml(htmlContent: string, settingsTopic: string): { html: string; scriptHash: string } {
  if (!htmlContent.includes("__JLCEDA_SETTINGS_TOPIC__")) {
    throw new Error("iframe/settings.html missing __JLCEDA_SETTINGS_TOPIC__ placeholder");
  }
  // Normalize CRLF -> LF before hashing so the CSP SHA-256 matches HTML5/Chromium preprocessing on Windows.
  let finalHtml = htmlContent.replace(/\r\n?/g, "\n").replaceAll("__JLCEDA_SETTINGS_TOPIC__", () => settingsTopic);
  // Ensure there is exactly one inline <script> block with no attributes or nested/variant tags.
  const openScriptTags = finalHtml.match(/<script\b/gi) ?? [];
  const closeScriptTags = finalHtml.match(/<\/script\b/gi) ?? [];
  const exactCloseScriptTags = finalHtml.match(/<\/script>/gi) ?? [];
  if (openScriptTags.length !== 1 || closeScriptTags.length !== 1 || exactCloseScriptTags.length !== 1) {
    throw new Error(
      `Expected exactly 1 <script> block in iframe/settings.html (found open=${openScriptTags.length}, close=${closeScriptTags.length}, exactClose=${exactCloseScriptTags.length})`,
    );
  }
  const scriptMatch = /<script>([\s\S]*?)<\/script>/.exec(finalHtml);
  if (!scriptMatch) {
    throw new Error("iframe/settings.html missing plain inline <script>...</script> block");
  }
  const cspMetaTags = finalHtml.match(/http-equiv\s*=\s*["']?Content-Security-Policy/gi) ?? [];
  if (cspMetaTags.length !== 1) {
    throw new Error(`Expected exactly 1 Content-Security-Policy meta tag in iframe/settings.html (found ${cspMetaTags.length})`);
  }
  const metaMatch = /<meta\s+http-equiv="Content-Security-Policy"\s+content="([^"]*)"\s*\/?>/i.exec(finalHtml);
  if (!metaMatch || !/script-src\s+'unsafe-inline'/i.test(metaMatch[1]!)) {
    throw new Error("iframe/settings.html missing expected CSP meta tag with script-src 'unsafe-inline'");
  }
  const scriptHash = crypto.createHash("sha256").update(scriptMatch[1]!, "utf8").digest("base64");
  const updatedContent = metaMatch[1]!.replace(/script-src\s+'unsafe-inline'/i, `script-src 'sha256-${scriptHash}'`);
  if (/script-src[^;]*unsafe-inline/i.test(updatedContent)) {
    throw new Error("Failed to replace all script-src 'unsafe-inline' directives in CSP meta tag");
  }
  finalHtml = finalHtml.replace(metaMatch[0], () => metaMatch[0].replace(metaMatch[1]!, () => updatedContent));
  return { html: finalHtml, scriptHash };
}

function copyRequiredRegularFile(src: string, dst: string, label: string): void {
  let st: fs.Stats;
  try {
    st = fs.lstatSync(src);
  } catch {
    throw new Error(`Missing required ${label}: ${src}`);
  }
  if (st.isSymbolicLink() || !st.isFile() || st.size === 0) {
    throw new Error(`Required ${label} must be a non-empty regular file: ${src}`);
  }
  fs.copyFileSync(src, dst);
}

function buildEmbeddedServerZip(version: string, outZipPath: string): void {
  const srvRoot = path.join(BUILD_DIR, "server-bundle-stage");
  const prefix = `jlceda-typed-mcp-server_v${version}`;
  const stageDir = path.join(srvRoot, prefix);
  fs.rmSync(srvRoot, { recursive: true, force: true });
  fs.mkdirSync(srvRoot, { recursive: true });
  try {
    const deployArgs = [
      "--config.node-linker=hoisted",
      "--filter",
      "@jlceda-typed-mcp/mcp-server",
      "deploy",
      "--prod",
      stageDir,
    ];
    runPnpmDeploy(deployArgs);
    const serverEntry = path.join(stageDir, "dist", "server.js");
    let entryStat: fs.Stats;
    try {
      entryStat = fs.lstatSync(serverEntry);
    } catch {
      throw new Error(`Missing built mcp-server entrypoint in deploy stage: ${serverEntry} (run mcp-server build first)`);
    }
    if (entryStat.isSymbolicLink() || !entryStat.isFile() || entryStat.size === 0) {
      throw new Error(`Built mcp-server entrypoint must be a non-empty regular file: ${serverEntry}`);
    }
    fs.rmSync(path.join(stageDir, "node_modules", ".bin"), { recursive: true, force: true });
    fs.rmSync(path.join(stageDir, "pnpm-lock.yaml"), { force: true });
    fs.rmSync(path.join(stageDir, "pnpm-workspace.yaml"), { force: true });
    for (const docFile of ["README.md", "README.en.md", "LICENSE", "LICENSE-MITNC-1.0", "LICENSE-AGPL-3.0-or-later"]) {
      copyRequiredRegularFile(
        path.join(REPO_ROOT, docFile),
        path.join(stageDir, docFile),
        "file for embedded server bundle",
      );
    }
    const docsSrc = path.join(REPO_ROOT, "docs");
    let docsStat: fs.Stats | undefined;
    try {
      docsStat = fs.lstatSync(docsSrc);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
    }
    if (docsStat) {
      if (docsStat.isSymbolicLink() || !docsStat.isDirectory()) {
        throw new Error(`docs path must be a regular directory (no symlinks): ${docsSrc}`);
      }
      fs.cpSync(docsSrc, path.join(stageDir, "docs"), { recursive: true });
    }
    const quickStartText = [
      `jlceda-typed-mcp-server v${version} 快速开始`,
      "======================================",
      "",
      "说明：本转接程序是 Node.js 服务（没有 .exe，也不是双击运行的程序），需要本机已安装 Node.js >= 22.12.0。",
      "入口文件：dist/server.js",
      "",
      "最省事的用法：直接把下面整段提示词复制给你的 AI 编程助手（Cursor / Claude Code / Cline 等），让它帮你自动配置。",
      "",
      "---------------- 复制下面整段发给 AI ----------------",
      "请帮我自动配置 jlceda-typed-mcp（嘉立创 EDA 专业版扩展桥接模式），按顺序完成以下操作：",
      "1. 检查本机 Node.js 版本（执行 node -v），必须 >= 22.12.0；若未安装或版本过低，请先停下来指导我安装。",
      `2. 确认 jlceda-typed-mcp-server_v${version} 已解压到稳定目录，并确认其中 dist/server.js 存在；如果没找到该压缩包或目录，请立即停下来提示我在嘉立创 EDA 的「MCP 桥接 → 设置面板...」中点击「导出转接程序 (.zip)」，或从 https://github.com/hxl9654/jlceda-typed-mcp-bridge/releases 下载对应版本后告诉你路径。`,
      "3. 用加密随机方式生成一个 >= 16 位（建议 32 位十六进制）的连接口令（例如运行：node -e \"console.log(require('node:crypto').randomBytes(16).toString('hex'))\"）；不要把口令提交到 Git。",
      "4. 把下面的 MCP 服务配置写入你的客户端配置文件（替换 <绝对路径> 与 <生成的口令>；Windows 路径请用正斜杠 / 或双反斜杠 \\\\），并重新加载该 MCP 服务：",
      `   服务名："jlceda-typed-ext"`,
      `   command: "node"`,
      `   args: ["<绝对路径>/jlceda-typed-mcp-server_v${version}/dist/server.js", "--transport", "stdio", "--adapter", "ext", "--ext-host", "127.0.0.1", "--ext-port", "8765", "--preset", "review"]`,
      `   env: { "JLCEDA_EXT_BRIDGE_TOKEN": "<生成的口令>" }`,
      "   （默认保持只读模式，不要擅自开启删除/下单等高危能力；如需开启，需同时调整服务端 --preset / overrides 与插件面板「第 3 步」开关。）",
      "5. 完成后请直接告诉我服务地址（ws://127.0.0.1:8765/bridge/ws）和刚才生成的口令，我去嘉立创 EDA 的「MCP 桥接 → 设置面板...」里填入并点击“连接 AI 助手”。",
      "   若在网页版（pro.lceda.cn）点击连接时浏览器弹出“允许访问本地网络/回环设备”，请提醒我点击“允许”。",
      "-----------------------------------------------------",
      "",
      "详细文档与免责声明请见 README.md。",
      "",
    ].join("\n");
    fs.writeFileSync(path.join(stageDir, "快速开始.txt"), quickStartText, "utf8");
    stripUnneededRuntimeFiles(stageDir);
    fs.mkdirSync(path.dirname(outZipPath), { recursive: true });
    createZipFromDir(srvRoot, outZipPath);
    const size = fs.statSync(outZipPath).size;
    console.log(`[OK] Embedded server bundle ${SERVER_BUNDLE_ASSET_REL} (${size} bytes)`);
  } finally {
    fs.rmSync(srvRoot, { recursive: true, force: true });
  }
}

async function main(): Promise<void> {
  if (IS_SMOKE && IS_MANUAL) {
    throw new Error("--smoke and --manual cannot be used together.");
  }
  if (!IS_SMOKE && process.argv.includes("--smoke-uuid")) {
    throw new Error("--smoke-uuid can only be used together with --smoke.");
  }
  if (!IS_MANUAL && process.argv.includes("--manual-uuid")) {
    throw new Error("--manual-uuid can only be used together with --manual.");
  }
  if (BUNDLE_ONLY && process.argv.includes("--publisher")) {
    throw new Error("--publisher cannot be combined with --bundle-only.");
  }
  const cliPublisher = getFlagValue("--publisher");
  if (cliPublisher !== undefined && !cliPublisher.trim()) {
    throw new Error("--publisher must be a non-empty string");
  }
  // Manual test builds intentionally allow --with-server-bundle so testers can export/run the embedded server directly.
  if (IS_SMOKE && WITH_SERVER_BUNDLE) {
    throw new Error("--with-server-bundle cannot be combined with --smoke.");
  }
  const meta = PROFILE_META[BUILD_PROFILE];
  const rawManifest = JSON.parse(fs.readFileSync(path.join(EXT_ROOT, "extension.json"), "utf8")) as ExtensionManifest;
  const safeIdRe = /^[A-Za-z0-9._-]+$/;
  const safeNameRe = /^[a-z0-9-]{5,30}$/;
  if (
    typeof rawManifest.name !== "string" ||
    !safeNameRe.test(rawManifest.name) ||
    (BUILD_PROFILE !== "release" && !safeNameRe.test(`${rawManifest.name}${meta.suffix}`))
  ) {
    throw new Error(`Invalid extension manifest name (or ${BUILD_PROFILE} suffix exceeds 30 chars): ${String(rawManifest.name)}`);
  }
  if (typeof rawManifest.uuid !== "string" || !/^[a-f0-9]{32}$/i.test(rawManifest.uuid)) {
    throw new Error(`Invalid extension manifest uuid: ${String(rawManifest.uuid)}`);
  }
  if (
    typeof rawManifest.version !== "string" ||
    !safeIdRe.test(rawManifest.version) ||
    rawManifest.version === "." ||
    rawManifest.version === ".."
  ) {
    throw new Error(`Invalid extension manifest version: ${String(rawManifest.version)}`);
  }
  const outDistDir = BUILD_PROFILE === "release" ? DIST_DIR : path.join(BUILD_DIR, meta.distSubdir);
  fs.mkdirSync(outDistDir, { recursive: true });
  const outJs = path.join(outDistDir, "index.js");

  await build({
    entryPoints: [path.join(EXT_ROOT, "src", "index.ts")],
    bundle: true,
    // Official EasyEDA Pro extension runtime expects IIFE + globalName `edaEsbuildExportName`
    // (no CommonJS `module`/`exports` exists in the editor sandbox).
    format: "iife",
    globalName: "edaEsbuildExportName",
    platform: "browser",
    target: "es2022",
    treeShaking: true,
    ignoreAnnotations: true,
    outfile: outJs,
    sourcemap: false,
    minify: false,
    define: {
      __JLCEDA_BUILD_PROFILE__: JSON.stringify(BUILD_PROFILE),
      __JLCEDA_SMOKE_BUILD__: BUILD_PROFILE === "smoke" ? "true" : "false",
      __JLCEDA_EXT_VERSION__: JSON.stringify(String(rawManifest.version ?? "0.0.0")),
    },
    logLevel: "info",
  });

  if (BUNDLE_ONLY) {
    console.log(`[OK] Bundled ${outJs}`);
    return;
  }

  const manifest = buildEffectiveManifest(rawManifest);
  if (
    typeof manifest.name !== "string" ||
    !safeNameRe.test(manifest.name) ||
    typeof manifest.version !== "string" ||
    !safeIdRe.test(manifest.version) ||
    manifest.version === "." ||
    manifest.version === ".."
  ) {
    throw new Error(
      `Invalid extension manifest name/version (name must match /^[a-z0-9-]{5,30}$/): ${String(manifest.name)} / ${String(manifest.version)}`,
    );
  }

  const stageDir = path.join(BUILD_DIR, meta.stageSubdir);
  const outEext = path.join(BUILD_DIR, `${manifest.name}_v${manifest.version}.eext`);
  const zipTmp = `${outEext}.zip`;

  try {
    fs.rmSync(stageDir, { recursive: true, force: true });
    fs.mkdirSync(path.join(stageDir, "dist"), { recursive: true });

    fs.writeFileSync(path.join(stageDir, "extension.json"), `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
    fs.copyFileSync(outJs, path.join(stageDir, "dist", "index.js"));
    const imagesSrc = path.join(EXT_ROOT, "images");
    if (fs.existsSync(imagesSrc)) {
      fs.cpSync(imagesSrc, path.join(stageDir, "images"), { recursive: true });
    }
    const iframeSrcDir = path.join(EXT_ROOT, "iframe", "src");
    if (!fs.existsSync(iframeSrcDir)) {
      throw new Error(`Missing required iframe source directory: ${iframeSrcDir}`);
    }
    const stagedIframeDir = path.join(stageDir, "iframe");
    fs.mkdirSync(stagedIframeDir, { recursive: true });
    const settingsTopic = meta.settingsTopic;
    const assembledHtml = assembleSettingsHtml(iframeSrcDir);
    const { html } = transformSettingsHtml(assembledHtml, settingsTopic);
    fs.writeFileSync(path.join(stagedIframeDir, "settings.html"), html, "utf8");
    for (const extDocFile of ["README.md", "CHANGELOG.md"]) {
      copyRequiredRegularFile(
        path.join(EXT_ROOT, extDocFile),
        path.join(stageDir, extDocFile),
        "extension document",
      );
    }
    for (const docFile of ["LICENSE", "LICENSE-MITNC-1.0", "LICENSE-AGPL-3.0-or-later"]) {
      copyRequiredRegularFile(
        path.join(REPO_ROOT, docFile),
        path.join(stageDir, docFile),
        "license file for extension package",
      );
    }
    if (WITH_SERVER_BUNDLE) {
      buildEmbeddedServerZip(manifest.version, path.join(stageDir, SERVER_BUNDLE_ASSET_REL));
    }
    assertNoSymlinks(stageDir);
    validateStagedPackage(stageDir, manifest);
    if (WITH_SERVER_BUNDLE && !fs.existsSync(path.join(stageDir, SERVER_BUNDLE_ASSET_REL))) {
      throw new Error(`Missing embedded server bundle: ${SERVER_BUNDLE_ASSET_REL}`);
    }

    fs.rmSync(outEext, { force: true });
    fs.rmSync(zipTmp, { force: true });
    createZipFromDir(stageDir, zipTmp);
    fs.renameSync(zipTmp, outEext);

    console.log(`[OK] Packaged ${outEext} (profile=${BUILD_PROFILE}, name=${manifest.name}, uuid=${manifest.uuid}, withServer=${WITH_SERVER_BUNDLE})`);
  } finally {
    fs.rmSync(stageDir, { recursive: true, force: true });
    fs.rmSync(zipTmp, { force: true });
    if (BUILD_PROFILE !== "release" && !BUNDLE_ONLY) {
      fs.rmSync(outDistDir, { recursive: true, force: true });
    }
  }
}

function isDirectRun(): boolean {
  if (typeof process.argv[1] !== "string") return false;
  try {
    const a = fs.realpathSync(path.resolve(process.argv[1]));
    const b = fs.realpathSync(path.resolve(fileURLToPath(import.meta.url)));
    return process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b;
  } catch {
    const a = path.resolve(process.argv[1]);
    const b = path.resolve(fileURLToPath(import.meta.url));
    return process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b;
  }
}
if (isDirectRun()) {
  main().catch((err: unknown) => {
    console.error(err);
    process.exit(1);
  });
}

/**
 * Browser-safe filename, extension, payload-limit, and raw path syntax guards shared between
 * the MCP server (`path-guard.ts`, `server.ts`, `ext-adapter.ts`) and the EDA extension (`dispatcher.ts`).
 */

/** Shared payload bounds so HTTP, WS bridge, dispatcher, and Zod schemas stay aligned. */
export const MAX_BINARY_PAYLOAD_BYTES = 10 * 1024 * 1024;
export const MAX_BASE64_PAYLOAD_CHARS = Math.ceil((MAX_BINARY_PAYLOAD_BYTES * 4) / 3) + 4;
export const MAX_TEXT_PAYLOAD_CHARS = 10 * 1024 * 1024;
export const MAX_TRANSPORT_BODY_BYTES = 16 * 1024 * 1024;

export const STRICT_BASE64_RE = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
const SAFE_MIME_TYPE_RE = /^[a-z0-9][a-z0-9!#$&^_.+-]{0,63}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,63}(?:\s*;\s*charset=[a-z0-9._-]{1,32})?$/i;

export function isValidBase64(value: string): boolean {
  return value.length <= MAX_BASE64_PAYLOAD_CHARS && STRICT_BASE64_RE.test(value);
}

export function isSafeMimeType(value: string): boolean {
  return SAFE_MIME_TYPE_RE.test(value.trim());
}

/**
 * Dangerous executable, script, installer, macro, active web, bytecode, native module,
 * and extension suffixes rejected for file writes.
 */
export const DENIED_WRITE_EXTENSIONS: ReadonlySet<string> = new Set([
  // Windows executables, drivers, images
  ".exe", ".com", ".dll", ".sys", ".drv", ".ocx", ".cpl", ".scr", ".pif", ".efi", ".mui",
  // Windows installers, shortcuts, config, Office add-ins
  ".msi", ".msp", ".mst", ".msix", ".appx", ".appxbundle", ".appref-ms", ".inf", ".reg", ".lnk", ".url",
  ".scf", ".library-ms", ".searchconnector-ms", ".settingcontent-ms", ".theme", ".deskthemepack",
  ".chm", ".hlp", ".diagcab", ".application", ".manifest", ".xll", ".xlam", ".wll", ".gadget",
  // Windows scripts & script hosts
  ".bat", ".cmd", ".ps1", ".ps2", ".psm1", ".psd1", ".ps1xml", ".ps2xml", ".psc1", ".psc2", ".cdxml",
  ".msh", ".msh1", ".msh2", ".mshxml", ".msh1xml", ".msh2xml",
  ".vbs", ".vb", ".vbe", ".vbscript", ".js", ".jse", ".jsx", ".mjs", ".cjs", ".ts", ".tsx", ".mts", ".cts",
  ".ws", ".wsf", ".wsh", ".hta", ".sct", ".wsc",
  // Cross-platform scripts, launchers, bytecode & native modules
  ".sh", ".bash", ".zsh", ".fish", ".ksh", ".csh", ".tcsh", ".command", ".desktop", ".local",
  ".py", ".pyw", ".pyc", ".pyd", ".pyz", ".pth",
  ".rb", ".pl", ".php", ".lua", ".go", ".rs", ".jar", ".jnlp", ".class",
  ".wasm", ".node", ".so", ".dylib",
  // Active web / macro documents (.html/.htm/.svg are flagged for review instead)
  ".xhtml", ".mht", ".mhtml", ".xsl", ".xslt", ".svgz",
  ".docm", ".xlsm", ".pptm", ".dotm", ".xltm", ".potm", ".ppam",
  // JLCEDA extension package
  ".eext",
]);

/** High-risk dotfiles and sensitive filenames rejected for writes regardless of extension parsing. */
export const DENIED_WRITE_BASENAMES: ReadonlySet<string> = new Set([
  ".bashrc",
  ".bash_profile",
  ".bash_login",
  ".bash_logout",
  ".bash_aliases",
  ".profile",
  ".zshrc",
  ".zshenv",
  ".zprofile",
  ".zlogin",
  ".zlogout",
  ".xinitrc",
  ".xsession",
  ".npmrc",
  ".yarnrc",
  ".yarnrc.yml",
  ".pypirc",
  ".gitconfig",
  ".gitattributes",
  ".gitmodules",
  ".netrc",
  ".env",
  ".envrc",
  ".htaccess",
  ".htpasswd",
  "authorized_keys",
]);

/** Sensitive parent directory segments rejected for extension-side / write checks. */
export const SENSITIVE_PARENT_DIRS: ReadonlySet<string> = new Set([
  ".ssh",
  ".git",
  ".gnupg",
  ".aws",
  ".kube",
]);

/** Extensions that are permitted inside allowed dirs but require an optional review hook. */
export const REVIEW_WRITE_EXTENSIONS: ReadonlySet<string> = new Set([".html", ".htm", ".svg"]);

const VERSIONED_SO_RE = /\.so\.\d+(?:\.\d+)*$/i;
const EXE_CONFIG_RE = /\.exe\.config$/i;

// C0 controls, DEL, C1 controls, Arabic Letter Mark, zero-width / word-joiner / BOM / soft hyphen, and bidi controls.
const CONTROL_CHAR_RE = /[\x00-\x1f\x7f-\x9f\u00ad\u061c\u200b-\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff]/;
const INVALID_SEGMENT_CHAR_RE = /[*?<>|"]/;
const SHORT_83_RE = /~\d/;
const DRIVE_REL_RE = /^[A-Za-z]:[^\\/]/;
const DRIVE_PREFIX_RE = /^[A-Za-z]:[\\/]/;
const PATH_TRAV_SEG_RE = /(?:^|[\\/])\.\.(?:[\\/]|$)/;
const WINDOWS_RESERVED_NAME_RE =
  /^(?:CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|CLOCK\$|COM[0-9\u00b9\u00b2\u00b3]|LPT[0-9\u00b9\u00b2\u00b3]) *(?:\..*)?$/i;
const MAX_BASENAME_UTF8_BYTES = 255;

const utf8Encoder = new TextEncoder();

export type PathViolationCode =
  | "empty_allowed_dirs"
  | "empty_path"
  | "control_char"
  | "unc_or_device_path"
  | "drive_relative_path"
  | "relative_path"
  | "path_traversal"
  | "ntfs_ads_or_colon"
  | "short_8_3_or_tilde"
  | "invalid_char"
  | "trailing_dot_or_space"
  | "reserved_device_name"
  | "invalid_basename"
  | "outside_allowed_host_dirs"
  | "symlink_escape"
  | "denied_extension"
  | "sensitive_parent_dir"
  | "extension_not_allowed";

function extractBasename(rawPath: string): string {
  const normalized = rawPath.replace(/\\/g, "/");
  const trimmed = normalized.replace(/\/+$/, "");
  if (!trimmed) return "";
  const slash = trimmed.lastIndexOf("/");
  return slash === -1 ? trimmed : trimmed.slice(slash + 1);
}

export function isAbsoluteHostPath(rawPath: string, isWin?: boolean): boolean {
  if (typeof rawPath !== "string" || !rawPath) return false;
  if (isWin === true) return DRIVE_PREFIX_RE.test(rawPath);
  if (isWin === false) return rawPath.startsWith("/");
  return DRIVE_PREFIX_RE.test(rawPath) || rawPath.startsWith("/");
}

export function hasSensitiveParentDir(rawPath: string): string | undefined {
  const normalized = rawPath.replace(/\\/g, "/");
  const parts = normalized.split("/").filter((s) => s.length > 0);
  // Inspect all segments (excluding optional drive prefix like "C:").
  for (let i = 0; i < parts.length; i++) {
    const seg = parts[i]!.toLowerCase();
    if (SENSITIVE_PARENT_DIRS.has(seg)) {
      return parts[i]!;
    }
  }
  return undefined;
}

export function extractCleanExtension(rawPath: string): string {
  const base = extractBasename(rawPath).replace(/[. ]+$/, "");
  if (!base || base === ".") return "";
  const dot = base.lastIndexOf(".");
  if (dot <= 0 || dot === base.length - 1) return "";
  return base.slice(dot).toLowerCase();
}

export function isReviewWriteFilename(rawPath: string): boolean {
  const base = extractBasename(rawPath).replace(/[. ]+$/, "");
  const lowerBase = base.toLowerCase();
  const ext = extractCleanExtension(rawPath);
  return (ext !== "" && REVIEW_WRITE_EXTENSIONS.has(ext)) || (lowerBase.startsWith(".") && REVIEW_WRITE_EXTENSIONS.has(lowerBase));
}

export function checkDeniedWriteFilename(rawPath: string): { denied: boolean; extension: string; reason?: string } {
  const base = extractBasename(rawPath).replace(/[. ]+$/, "");
  const lowerBase = base.toLowerCase();
  const extension = extractCleanExtension(rawPath);

  if (extension && DENIED_WRITE_EXTENSIONS.has(extension)) {
    return {
      denied: true,
      extension,
      reason: `Writing file extension "${extension}" is forbidden`,
    };
  }
  if (VERSIONED_SO_RE.test(lowerBase) || EXE_CONFIG_RE.test(lowerBase)) {
    return {
      denied: true,
      extension,
      reason: `Writing executable/native library config "${base}" is forbidden`,
    };
  }
  // Catch dotfiles named after a denied extension (e.g. ".exe", ".sh", ".eext")
  if (lowerBase.startsWith(".") && DENIED_WRITE_EXTENSIONS.has(lowerBase)) {
    return {
      denied: true,
      extension: lowerBase,
      reason: `Writing dotfile "${base}" matching denied extension is forbidden`,
    };
  }
  if (DENIED_WRITE_BASENAMES.has(lowerBase) || lowerBase.startsWith(".env.")) {
    return {
      denied: true,
      extension,
      reason: `Writing sensitive dotfile "${base}" is forbidden`,
    };
  }
  return { denied: false, extension };
}

export function validateCleanBasename(
  name: string,
): { ok: true; name: string } | { ok: false; code: PathViolationCode; message: string } {
  if (typeof name !== "string" || !name || name === "." || name === "..") {
    return { ok: false, code: "invalid_basename", message: "Basename must be a non-empty string and not '.' or '..'" };
  }
  if (utf8Encoder.encode(name).byteLength > MAX_BASENAME_UTF8_BYTES) {
    return { ok: false, code: "invalid_basename", message: `Basename exceeds ${MAX_BASENAME_UTF8_BYTES} UTF-8 bytes` };
  }
  if (CONTROL_CHAR_RE.test(name)) {
    return { ok: false, code: "control_char", message: "Basename contains control or invisible/bidirectional characters" };
  }
  if (name.includes("/") || name.includes("\\")) {
    return { ok: false, code: "invalid_basename", message: "Basename must not contain path separators" };
  }
  if (name.includes(":")) {
    return { ok: false, code: "ntfs_ads_or_colon", message: "Basename must not contain ':' (NTFS ADS)" };
  }
  if (name.includes("~") || SHORT_83_RE.test(name)) {
    return { ok: false, code: "short_8_3_or_tilde", message: "Basename must not contain '~' (8.3 short name)" };
  }
  if (INVALID_SEGMENT_CHAR_RE.test(name)) {
    return { ok: false, code: "invalid_char", message: "Basename contains wildcard or reserved characters" };
  }
  if (/[. ]$/.test(name)) {
    return { ok: false, code: "trailing_dot_or_space", message: "Basename must not end with '.' or space" };
  }
  if (WINDOWS_RESERVED_NAME_RE.test(name)) {
    return { ok: false, code: "reserved_device_name", message: `Basename uses reserved Windows device name: ${name}` };
  }
  return { ok: true, name };
}

export function precheckRawPathSyntax(
  raw: string,
): { ok: true } | { ok: false; code: PathViolationCode; message: string } {
  if (typeof raw !== "string" || !raw || raw.trim() === "") {
    return { ok: false, code: "empty_path", message: "Path must not be empty" };
  }
  if (CONTROL_CHAR_RE.test(raw)) {
    return { ok: false, code: "control_char", message: "Path contains null byte, control, or invisible/bidirectional character" };
  }
  if (
    raw.startsWith("\\\\") ||
    raw.startsWith("//") ||
    raw.startsWith("\\/") ||
    raw.startsWith("/\\")
  ) {
    return { ok: false, code: "unc_or_device_path", message: "UNC and Windows device paths are forbidden" };
  }
  if (raw.startsWith("\\")) {
    return { ok: false, code: "relative_path", message: "Root-relative backslash paths (e.g. \\foo) are forbidden" };
  }
  if (DRIVE_REL_RE.test(raw)) {
    return { ok: false, code: "drive_relative_path", message: "Drive-relative paths (e.g. C:foo) are forbidden" };
  }
  if (PATH_TRAV_SEG_RE.test(raw)) {
    return { ok: false, code: "path_traversal", message: "Parent directory traversal ('..') is forbidden" };
  }

  const colonIdx = raw.indexOf(":");
  if (colonIdx !== -1) {
    const validDriveColon = colonIdx === 1 && DRIVE_PREFIX_RE.test(raw) && raw.indexOf(":", 2) === -1;
    if (!validDriveColon) {
      return { ok: false, code: "ntfs_ads_or_colon", message: "NTFS alternate data streams or unexpected ':' are forbidden" };
    }
  }

  const withoutDrive = DRIVE_PREFIX_RE.test(raw) ? raw.slice(3) : raw.replace(/^[\\/]+/, "");
  const segments = withoutDrive.split(/[\\/]+/).filter((s) => s.length > 0);

  for (const seg of segments) {
    if (seg === "..") {
      return { ok: false, code: "path_traversal", message: "Parent directory traversal ('..') is forbidden" };
    }
    if (seg.includes("~") || SHORT_83_RE.test(seg)) {
      return { ok: false, code: "short_8_3_or_tilde", message: `Path segment contains '~' (8.3 short name rejected): ${seg}` };
    }
    if (INVALID_SEGMENT_CHAR_RE.test(seg)) {
      return { ok: false, code: "invalid_char", message: `Path segment contains invalid/wildcard character: ${seg}` };
    }
    if (/[. ]$/.test(seg) && seg !== ".") {
      return { ok: false, code: "trailing_dot_or_space", message: `Path segment must not end with '.' or space: ${seg}` };
    }
    if (WINDOWS_RESERVED_NAME_RE.test(seg)) {
      return { ok: false, code: "reserved_device_name", message: `Path segment uses reserved Windows device name: ${seg}` };
    }
  }

  return { ok: true };
}

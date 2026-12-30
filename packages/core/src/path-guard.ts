import fs from "node:fs";
import path from "node:path";
import {
  DENIED_WRITE_BASENAMES,
  DENIED_WRITE_EXTENSIONS,
  MAX_BASE64_PAYLOAD_CHARS,
  MAX_BINARY_PAYLOAD_BYTES,
  MAX_TEXT_PAYLOAD_CHARS,
  MAX_TRANSPORT_BODY_BYTES,
  REVIEW_WRITE_EXTENSIONS,
  SENSITIVE_PARENT_DIRS,
  checkDeniedWriteFilename,
  extractCleanExtension,
  hasSensitiveParentDir,
  isAbsoluteHostPath,
  isReviewWriteFilename,
  isSafeMimeType,
  isValidBase64,
  precheckRawPathSyntax,
  validateCleanBasename,
  type PathViolationCode,
} from "./filename-guard.js";

export {
  DENIED_WRITE_BASENAMES,
  DENIED_WRITE_EXTENSIONS,
  MAX_BASE64_PAYLOAD_CHARS,
  MAX_BINARY_PAYLOAD_BYTES,
  MAX_TEXT_PAYLOAD_CHARS,
  MAX_TRANSPORT_BODY_BYTES,
  REVIEW_WRITE_EXTENSIONS,
  SENSITIVE_PARENT_DIRS,
  checkDeniedWriteFilename,
  extractCleanExtension,
  hasSensitiveParentDir,
  isAbsoluteHostPath,
  isReviewWriteFilename,
  isSafeMimeType,
  isValidBase64,
  precheckRawPathSyntax,
  validateCleanBasename,
  type PathViolationCode,
};

export interface PathGuardOptions {
  readonly allowedHostDirs: readonly string[];
  readonly mode?: "read" | "write";
  readonly allowedExtensions?: readonly string[];
  readonly platform?: NodeJS.Platform;
  readonly checkSymlinks?: boolean;
  readonly requireAbsolute?: boolean;
}

export type PathGuardResult =
  | {
      readonly ok: true;
      readonly resolvedPath: string;
      readonly matchedRoot: string;
      readonly extension: string;
      readonly reviewRequired: boolean;
    }
  | {
      readonly ok: false;
      readonly code: PathViolationCode;
      readonly message: string;
    };

function getErrnoCode(err: unknown): string | undefined {
  if (err && typeof err === "object" && "code" in err && typeof (err as { code?: unknown }).code === "string") {
    return (err as { code: string }).code;
  }
  return undefined;
}

function realpathWithNearestAncestor(targetPath: string, pathImpl: typeof path.win32 | typeof path.posix): string {
  const abs = pathImpl.resolve(targetPath);
  const missingParts: string[] = [];
  let cursor = abs;

  while (true) {
    try {
      const real = fs.realpathSync.native(cursor);
      return missingParts.length > 0 ? pathImpl.join(real, ...missingParts.reverse()) : real;
    } catch (err) {
      const code = getErrnoCode(err);
      if (code !== "ENOENT" && code !== "ENOTDIR") {
        throw err;
      }
      // Distinguish a genuinely missing path segment from a dangling symlink/junction.
      let existsAsLink = false;
      try {
        fs.lstatSync(cursor);
        existsAsLink = true;
      } catch (lstatErr) {
        const lstatCode = getErrnoCode(lstatErr);
        if (lstatCode !== "ENOENT" && lstatCode !== "ENOTDIR") {
          throw lstatErr;
        }
      }
      if (existsAsLink) {
        const linkErr = new Error(`Dangling symlink or junction rejected: ${cursor}`);
        (linkErr as NodeJS.ErrnoException).code = "ELOOP";
        throw linkErr;
      }
      const parent = pathImpl.dirname(cursor);
      if (parent === cursor) {
        throw err;
      }
      missingParts.push(pathImpl.basename(cursor));
      cursor = parent;
    }
  }
}

function normalizeForCompare(p: string, isWin: boolean): string {
  const normalized = p.replace(/\\/g, "/").replace(/\/+$/, "");
  return isWin ? normalized.toLowerCase() : normalized;
}

function isBareRoot(normalized: string, isWin: boolean): boolean {
  if (!normalized) return true;
  return isWin && /^[a-z]:$/.test(normalized);
}

function isContained(candidate: string, root: string, isWin: boolean): boolean {
  const c = normalizeForCompare(candidate, isWin);
  const r = normalizeForCompare(root, isWin);
  if (isBareRoot(r, isWin)) return false;
  return c === r || c.startsWith(`${r}/`);
}

export function validateHostPath(rawPath: string, options: PathGuardOptions): PathGuardResult {
  const platform = options.platform ?? process.platform;
  const isWin = platform === "win32";
  const pathImpl = isWin ? path.win32 : path.posix;
  const mode = options.mode ?? "write";
  const checkSymlinks = options.checkSymlinks ?? true;
  const requireAbsolute = options.requireAbsolute ?? true;

  if (options.allowedHostDirs.length === 0) {
    return { ok: false, code: "empty_allowed_dirs", message: "allowedHostDirs is empty (fail-closed)" };
  }

  const precheck = precheckRawPathSyntax(rawPath);
  if (!precheck.ok) {
    return precheck;
  }

  if (requireAbsolute && !isAbsoluteHostPath(rawPath, isWin)) {
    return { ok: false, code: "relative_path", message: "Path must be absolute" };
  }

  const validRoots: Array<{ lexical: string; real: string }> = [];
  for (const dir of options.allowedHostDirs) {
    const dirCheck = precheckRawPathSyntax(dir);
    if (!dirCheck.ok) continue;
    if (requireAbsolute && !isAbsoluteHostPath(dir, isWin)) continue;
    const lexical = pathImpl.resolve(dir);
    if (isBareRoot(normalizeForCompare(lexical, isWin), isWin)) continue;
    try {
      const real = checkSymlinks ? realpathWithNearestAncestor(lexical, pathImpl) : lexical;
      if (!precheckRawPathSyntax(real).ok) continue;
      if (isBareRoot(normalizeForCompare(real, isWin), isWin)) continue;
      validRoots.push({ lexical, real });
    } catch {
      // Skip unusable or dangling allowedHostDirs entries (fail-closed if none remain).
      continue;
    }
  }
  if (validRoots.length === 0) {
    return { ok: false, code: "empty_allowed_dirs", message: "No valid allowedHostDirs configured (fail-closed)" };
  }

  const lexicalResolved = pathImpl.resolve(rawPath);
  const matchedLexical = validRoots.some((r) => isContained(lexicalResolved, r.lexical, isWin));

  let finalResolved: string;
  try {
    finalResolved = checkSymlinks ? realpathWithNearestAncestor(lexicalResolved, pathImpl) : lexicalResolved;
  } catch (err) {
    const code = getErrnoCode(err);
    return {
      ok: false,
      code: "symlink_escape",
      message: `Unable to resolve path safely (${code ?? "error"}): dangling symlink, loop, or access failure`,
    };
  }

  // Re-validate resolved target (catches mapped drives resolving to UNC or symlinks to 8.3/reserved names).
  const resolvedCheck = precheckRawPathSyntax(finalResolved);
  if (!resolvedCheck.ok) {
    return resolvedCheck;
  }

  const matchedRealRoot = validRoots.find((r) => isContained(finalResolved, r.real, isWin))?.real;
  if (!matchedRealRoot) {
    if (matchedLexical && checkSymlinks) {
      return {
        ok: false,
        code: "symlink_escape",
        message: "Resolved path escapes allowedHostDirs via symlink or junction",
      };
    }
    return {
      ok: false,
      code: "outside_allowed_host_dirs",
      message: "Path is outside configured allowedHostDirs",
    };
  }

  const baseName = pathImpl.basename(finalResolved);
  if (baseName) {
    const baseLen = Buffer.byteLength(baseName, "utf8");
    if (baseLen > 255) {
      return { ok: false, code: "invalid_basename", message: "Resolved basename exceeds 255 UTF-8 bytes" };
    }
  }

  const resolvedWriteCheck = checkDeniedWriteFilename(finalResolved);
  const rawWriteCheck = checkDeniedWriteFilename(rawPath);
  const extension = resolvedWriteCheck.extension;
  if (mode === "write") {
    const sensitiveParent = hasSensitiveParentDir(rawPath) ?? hasSensitiveParentDir(finalResolved);
    if (sensitiveParent) {
      return {
        ok: false,
        code: "sensitive_parent_dir",
        message: `Writing inside sensitive directory "${sensitiveParent}" is forbidden`,
      };
    }
    if (rawWriteCheck.denied) {
      return {
        ok: false,
        code: "denied_extension",
        message: rawWriteCheck.reason ?? `Writing file "${pathImpl.basename(rawPath)}" is forbidden`,
      };
    }
    if (resolvedWriteCheck.denied) {
      return {
        ok: false,
        code: "denied_extension",
        message: resolvedWriteCheck.reason ?? `Writing file "${baseName}" is forbidden`,
      };
    }
  }
  if (options.allowedExtensions && options.allowedExtensions.length > 0) {
    const normalizedAllowed = new Set(options.allowedExtensions.map((e) => e.toLowerCase()));
    if (!extension || !normalizedAllowed.has(extension)) {
      return {
        ok: false,
        code: "extension_not_allowed",
        message: `File extension "${extension || "(none)"}" is not in allowedExtensions`,
      };
    }
  }

  return {
    ok: true,
    resolvedPath: finalResolved,
    matchedRoot: matchedRealRoot,
    extension,
    reviewRequired: mode === "write" && (isReviewWriteFilename(rawPath) || isReviewWriteFilename(finalResolved)),
  };
}

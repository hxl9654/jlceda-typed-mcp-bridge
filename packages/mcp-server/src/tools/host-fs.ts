import path from "node:path";
import {
  ExportSaveInputSchema,
  MAX_BASE64_PAYLOAD_CHARS,
  MAX_TEXT_PAYLOAD_CHARS,
  checkDeniedWriteFilename,
  hasSensitiveParentDir,
  isValidBase64,
  precheckRawPathSyntax,
  validateCleanBasename,
  validateHostPath,
} from "@jlceda-typed-mcp/core";
import { z } from "zod";
import { fromAdapterResult, jsonError, jsonOk, type RegisteredToolDef } from "./types.js";

const FsReadShape = {
  session: z.string().min(1).max(128),
  action: z.enum(["list", "exists", "read", "documents_path", "eda_path", "libraries_paths", "projects_paths"]),
  path: z.string().min(1).max(1024).optional(),
  timeoutMs: z.number().int().min(1000).max(120_000).optional(),
};
const FsReadSchema = z.object(FsReadShape);

const ExportSaveRawShape = {
  session: z.string().min(1).max(128),
  action: z.enum(["save", "mkdir"]).optional(),
  directory: z.string().min(1).max(1024),
  fileName: z.string().min(1).max(255).optional(),
  contentBase64: z.string().max(MAX_BASE64_PAYLOAD_CHARS).optional(),
  contentText: z.string().max(MAX_TEXT_PAYLOAD_CHARS).optional(),
  timeoutMs: z.number().int().min(1000).max(120_000).optional(),
};

const ExportSaveOrMkdirSchema = z
  .object(ExportSaveRawShape)
  .superRefine((val, ctx) => {
    if (val.action === "mkdir") {
      for (const extra of ["fileName", "contentBase64", "contentText"] as const) {
        if (val[extra] !== undefined) {
          ctx.addIssue({ code: "custom", message: `${extra} is not allowed for action="mkdir"`, path: [extra] });
        }
      }
      return;
    }
    const parsed = ExportSaveInputSchema.safeParse(val);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        ctx.addIssue({ code: "custom", message: issue.message, path: issue.path });
      }
    }
  });

function readOpts(input: Record<string, unknown>): { session: string; requireUserSession: true; timeoutMs?: number } {
  return {
    session: String(input.session).trim(),
    requireUserSession: true,
    ...(typeof input.timeoutMs === "number" ? { timeoutMs: input.timeoutMs } : {}),
  };
}

export const HOST_FS_TOOLS: readonly RegisteredToolDef[] = [
  {
    name: "eda_fs_read",
    description:
      "List, check, or read host files strictly inside configured allowedHostDirs (opt-in host.fs_read_allowlist). Note: documents_path/eda_path/libraries_paths/projects_paths disclose editor host directory paths (still require non-empty allowedHostDirs).",
    capability: "host.fs_read_allowlist",
    mutating: false,
    inputShape: FsReadShape,
    inputSchema: FsReadSchema,
    handler: async (input, ctx) => {
      const action = String(input.action);
      if (action === "documents_path" || action === "eda_path" || action === "libraries_paths" || action === "projects_paths") {
        if (ctx.allowedHostDirs.length === 0) {
          return jsonError({ ok: false, code: "path_denied", message: "allowedHostDirs is empty (fail-closed)" });
        }
        const method =
          action === "documents_path"
            ? "getDocumentsPath"
            : action === "eda_path"
              ? "getEdaPath"
              : action === "libraries_paths"
                ? "getLibrariesPaths"
                : "getProjectsPaths";
        return fromAdapterResult(await ctx.adapter.invokeEda("sys_FileSystem", method, { params: [] }, readOpts(input)));
      }

      const rawPath = typeof input.path === "string" ? input.path : "";
      const check = validateHostPath(rawPath, { allowedHostDirs: ctx.allowedHostDirs, mode: "read" });
      if (!check.ok) {
        return jsonError({ ok: false, code: "path_denied", message: `Read path denied (${check.code}): ${check.message}` });
      }
      if (action === "read") {
        const sensitiveParent = hasSensitiveParentDir(rawPath) ?? hasSensitiveParentDir(check.resolvedPath);
        if (sensitiveParent) {
          return jsonError({
            ok: false,
            code: "path_denied",
            message: `Reading inside sensitive directory "${sensitiveParent}" is forbidden`,
          });
        }
        const dotCheck = checkDeniedWriteFilename(check.resolvedPath);
        if (dotCheck.denied && (path.basename(check.resolvedPath).startsWith(".") || path.basename(check.resolvedPath).toLowerCase() === "authorized_keys")) {
          return jsonError({
            ok: false,
            code: "path_denied",
            message: `Reading sensitive dotfile/key file is forbidden`,
          });
        }
      }
      const method =
        action === "list" ? "listFilesOfFileSystem" : action === "exists" ? "existsPathInFileSystem" : "readFileFromFileSystem";
      // JLCEDA Pro 4.1.148 sys_FileSystem expects forward-slash paths.
      const normalizedPath = check.resolvedPath.replace(/\\/g, "/");
      return fromAdapterResult(await ctx.adapter.invokeEda("sys_FileSystem", method, { params: [normalizedPath] }, readOpts(input)));
    },
  },
  {
    name: "eda_export_save",
    description:
      "Persist an export file (action='save', default) or create a subdirectory (action='mkdir' -> sys_FileSystem.createDirectoryInFileSystem) strictly inside configured allowedHostDirs with clean basename, symlink/ADS/8.3/UNC checks, and denied-extension blocking (opt-in host.fs_write_allowlist). Note: cross-process TOCTOU limits apply; .html/.htm/.svg return reviewRequired=true.",
    capability: "host.fs_write_allowlist",
    mutating: true,
    inputShape: ExportSaveRawShape,
    inputSchema: ExportSaveOrMkdirSchema,
    handler: async (input, ctx) => {
      if (input.action === "mkdir") {
        const directory = String(input.directory);
        const dirSyntax = precheckRawPathSyntax(directory);
        if (!dirSyntax.ok) {
          return jsonError({ ok: false, code: "path_denied", message: `Directory denied (${dirSyntax.code}): ${dirSyntax.message}` });
        }
        const sensitiveParent = hasSensitiveParentDir(directory);
        if (sensitiveParent) {
          return jsonError({ ok: false, code: "path_denied", message: `Directory inside sensitive "${sensitiveParent}" is forbidden` });
        }
        const dirGuard = validateHostPath(directory, { allowedHostDirs: ctx.allowedHostDirs, mode: "read" });
        if (!dirGuard.ok) {
          return jsonError({ ok: false, code: "path_denied", message: `Directory denied (${dirGuard.code}): ${dirGuard.message}` });
        }
        const resolvedSensitive = hasSensitiveParentDir(dirGuard.resolvedPath);
        if (resolvedSensitive) {
          return jsonError({ ok: false, code: "path_denied", message: `Directory inside sensitive "${resolvedSensitive}" is forbidden` });
        }
        const dirPosix = `${dirGuard.resolvedPath.replace(/\\/g, "/").replace(/\/+$/, "")}/`;
        const res = await ctx.adapter.invokeEda(
          "sys_FileSystem",
          "createDirectoryInFileSystem",
          { params: [dirPosix] },
          {
            session: String(input.session).trim(),
            mutating: true,
            requireUserSession: true,
            ...(typeof input.timeoutMs === "number" ? { timeoutMs: input.timeoutMs } : {}),
          },
        );
        return res.ok ? jsonOk({ created: res.data, resolvedPath: dirGuard.resolvedPath }) : fromAdapterResult(res);
      }

      const fileName = String(input.fileName);
      const baseCheck = validateCleanBasename(fileName);
      if (!baseCheck.ok) {
        return jsonError({
          ok: false,
          code: "path_denied",
          message: `Invalid fileName (${baseCheck.code}): ${baseCheck.message}`,
        });
      }

      if (typeof input.contentBase64 === "string" && !isValidBase64(input.contentBase64)) {
        return jsonError({
          ok: false,
          code: "invalid_input",
          message: "contentBase64 must be valid strict Base64 within payload limits",
        });
      }

      const directory = String(input.directory);
      const dirSyntax = precheckRawPathSyntax(directory);
      if (!dirSyntax.ok) {
        return jsonError({
          ok: false,
          code: "path_denied",
          message: `Export directory denied (${dirSyntax.code}): ${dirSyntax.message}`,
        });
      }
      const dirGuard = validateHostPath(directory, {
        allowedHostDirs: ctx.allowedHostDirs,
        mode: "read",
      });
      if (!dirGuard.ok) {
        return jsonError({
          ok: false,
          code: "path_denied",
          message: `Export directory denied (${dirGuard.code}): ${dirGuard.message}`,
        });
      }
      const candidatePath = path.join(dirGuard.resolvedPath, baseCheck.name);
      const guard = validateHostPath(candidatePath, {
        allowedHostDirs: ctx.allowedHostDirs,
        mode: "write",
        ...(ctx.allowedWriteExtensions ? { allowedExtensions: ctx.allowedWriteExtensions } : {}),
      });
      if (!guard.ok) {
        return jsonError({
          ok: false,
          code: "path_denied",
          message: `Export path denied (${guard.code}): ${guard.message}`,
        });
      }

      // JLCEDA Pro 4.1.148 requires forward slashes and a trailing '/' for directory URIs
      // in sys_FileSystem.saveFileToFileSystem (backslashes silently return false).
      const dirPosix = path.dirname(guard.resolvedPath).replace(/\\/g, "/").replace(/\/+$/, "");
      const invokeArgs: Record<string, unknown> = {
        directory: `${dirPosix}/`,
        fileName: path.basename(guard.resolvedPath),
      };
      if (typeof input.contentBase64 === "string") {
        invokeArgs.contentBase64 = input.contentBase64;
      } else if (typeof input.contentText === "string") {
        invokeArgs.contentText = input.contentText;
      }

      const res = await ctx.adapter.invokeEda("sys_FileSystem", "saveFileToFileSystem", invokeArgs, {
        session: String(input.session).trim(),
        mutating: true,
        requireUserSession: true,
        ...(typeof input.timeoutMs === "number" ? { timeoutMs: input.timeoutMs } : {}),
      });

      if (!res.ok) {
        return fromAdapterResult(res, { reviewRequired: guard.reviewRequired });
      }

      return jsonOk({
        saved: res.data,
        resolvedPath: guard.resolvedPath,
        extension: guard.extension,
        reviewRequired: guard.reviewRequired,
      });
    },
  },
];

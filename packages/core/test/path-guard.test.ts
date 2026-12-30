import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { validateCleanBasename, validateHostPath } from "../src/path-guard.js";

describe("validateCleanBasename", () => {
  it("accepts normal export filenames", () => {
    expect(validateCleanBasename("board_v1.2-gerber.zip")).toEqual({ ok: true, name: "board_v1.2-gerber.zip" });
    expect(validateCleanBasename("bom.csv")).toEqual({ ok: true, name: "bom.csv" });
  });

  it.each([
    "",
    ".",
    "..",
    "sub/file.csv",
    "sub\\file.csv",
    "bom.csv:hidden",
    "PROGRA~1",
    "file~1.txt",
    "wild*.csv",
    "query?.csv",
    "bad\0.csv",
    "trailing.",
    "trailing ",
    "CON.txt",
    "nul",
    "COM1.csv",
    "LPT9",
  ])("rejects unsafe basename %j", (name) => {
    expect(validateCleanBasename(name).ok).toBe(false);
  });
});

describe("validateHostPath", () => {
  let tempRoot: string;
  let allowedDir: string;
  let outsideDir: string;

  beforeEach(() => {
    // Resolve Windows 8.3 short temp paths (e.g. RUNNER~1 on GitHub Actions) to canonical long names
    // without weakening validateHostPath's 8.3 short-name rejection.
    tempRoot = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "jlceda-pg-")));
    allowedDir = path.join(tempRoot, "allowed");
    outsideDir = path.join(tempRoot, "allowed2"); // also tests prefix confusion
    fs.mkdirSync(allowedDir, { recursive: true });
    fs.mkdirSync(outsideDir, { recursive: true });
  });

  afterEach(() => {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  it("fails closed when allowedHostDirs is empty", () => {
    const res = validateHostPath(path.join(allowedDir, "a.json"), { allowedHostDirs: [] });
    expect(res).toMatchObject({ ok: false, code: "empty_allowed_dirs" });
  });

  it("allows safe writes inside allowedHostDirs and flags review extensions", () => {
    const csvRes = validateHostPath(path.join(allowedDir, "sub", "bom.csv"), { allowedHostDirs: [allowedDir] });
    expect(csvRes).toMatchObject({ ok: true, extension: ".csv", reviewRequired: false });

    for (const ext of [".html", ".htm", ".svg"]) {
      const res = validateHostPath(path.join(allowedDir, `report${ext}`), { allowedHostDirs: [allowedDir] });
      expect(res).toMatchObject({ ok: true, extension: ext, reviewRequired: true });
    }
  });

  it("prevents prefix confusion (allowed vs allowed2)", () => {
    const res = validateHostPath(path.join(outsideDir, "bom.csv"), { allowedHostDirs: [allowedDir] });
    expect(res).toMatchObject({ ok: false, code: "outside_allowed_host_dirs" });
  });

  it.each([
    ["traversal", () => `${allowedDir}${path.sep}..${path.sep}allowed2${path.sep}bom.csv`, "path_traversal"],
    ["UNC path", () => "\\\\evil-server\\share\\bom.csv", "unc_or_device_path"],
    ["device prefix", () => "\\\\?\\C:\\temp\\bom.csv", "unc_or_device_path"],
    ["forward UNC", () => "//evil-server/share/bom.csv", "unc_or_device_path"],
    ["NTFS ADS", () => path.join(allowedDir, "bom.csv:stream"), "ntfs_ads_or_colon"],
    ["8.3 short name", () => path.join(allowedDir, "EXPORT~1", "bom.csv"), "short_8_3_or_tilde"],
    ["wildcard", () => path.join(allowedDir, "*.csv"), "invalid_char"],
    ["control char", () => path.join(allowedDir, "bom\n.csv"), "control_char"],
    ["reserved device", () => path.join(allowedDir, "CON.csv"), "reserved_device_name"],
    ["trailing dot", () => path.join(allowedDir, "bom.exe."), "trailing_dot_or_space"],
  ] as const)("rejects %s", (_label, makePath, expectedCode) => {
    const res = validateHostPath(makePath(), { allowedHostDirs: [allowedDir] });
    expect(res).toMatchObject({ ok: false, code: expectedCode });
  });

  it("blocks drive-relative paths on Windows", () => {
    const res = validateHostPath("C:relative.csv", { allowedHostDirs: ["C:\\exports"], platform: "win32", checkSymlinks: false });
    expect(res).toMatchObject({ ok: false, code: "drive_relative_path" });
  });

  it.each([".exe", ".dll", ".bat", ".cmd", ".ps1", ".vbs", ".js", ".mjs", ".eext", ".xhtml", ".docm", ".wasm", ".lnk", ".svgz"])(
    "blocks denied write extension %s",
    (ext) => {
      const res = validateHostPath(path.join(allowedDir, `payload${ext}`), { allowedHostDirs: [allowedDir], mode: "write" });
      expect(res).toMatchObject({ ok: false, code: "denied_extension" });
    },
  );

  it("blocks symlink/junction escape outside allowedHostDirs", () => {
    const linkPath = path.join(allowedDir, "escape-link");
    fs.symlinkSync(outsideDir, linkPath, process.platform === "win32" ? "junction" : "dir");
    const res = validateHostPath(path.join(linkPath, "secret.csv"), { allowedHostDirs: [allowedDir] });
    expect(res).toMatchObject({ ok: false, code: "symlink_escape" });
  });

  it("blocks dangling symlinks/junctions instead of walking past them", () => {
    const missingOutside = path.join(outsideDir, "nonexistent-target");
    const dangling = path.join(allowedDir, "dangling-link");
    fs.symlinkSync(missingOutside, dangling, process.platform === "win32" ? "junction" : "dir");
    const res = validateHostPath(path.join(dangling, "payload.csv"), { allowedHostDirs: [allowedDir] });
    expect(res).toMatchObject({ ok: false, code: "symlink_escape" });
  });

  it("rejects mixed-slash UNC prefixes, relative paths, reserved names, dotfiles, and enforces allowedExtensions on read", () => {
    expect(validateHostPath("\\/evil/share/a.csv", { allowedHostDirs: [allowedDir] })).toMatchObject({
      ok: false,
      code: "unc_or_device_path",
    });
    expect(validateHostPath("/\\evil/share/a.csv", { allowedHostDirs: [allowedDir] })).toMatchObject({
      ok: false,
      code: "unc_or_device_path",
    });
    expect(validateHostPath("relative/a.csv", { allowedHostDirs: [allowedDir] })).toMatchObject({
      ok: false,
      code: "relative_path",
    });
    expect(validateHostPath(path.join(allowedDir, "CONIN$.csv"), { allowedHostDirs: [allowedDir] })).toMatchObject({
      ok: false,
      code: "reserved_device_name",
    });
    expect(validateHostPath(path.join(allowedDir, "COM0.txt"), { allowedHostDirs: [allowedDir] })).toMatchObject({
      ok: false,
      code: "reserved_device_name",
    });
    for (const dotfile of [".exe", ".sh", ".eext", ".bashrc", ".npmrc", ".env", ".env.local", ".htaccess"]) {
      expect(validateHostPath(path.join(allowedDir, dotfile), { allowedHostDirs: [allowedDir], mode: "write" })).toMatchObject({
        ok: false,
        code: "denied_extension",
      });
    }
    for (const ext of [".desktop", ".command", ".vb", ".ws", ".pth"]) {
      expect(validateHostPath(path.join(allowedDir, `x${ext}`), { allowedHostDirs: [allowedDir], mode: "write" })).toMatchObject({
        ok: false,
        code: "denied_extension",
      });
    }
    expect(
      validateHostPath(path.join(allowedDir, "secret.txt"), {
        allowedHostDirs: [allowedDir],
        mode: "read",
        allowedExtensions: [".csv"],
      }),
    ).toMatchObject({ ok: false, code: "extension_not_allowed" });
    expect(validateCleanBasename("a\u202eb.csv")).toMatchObject({ ok: false, code: "control_char" });
    expect(validateCleanBasename("a\u061cb.csv")).toMatchObject({ ok: false, code: "control_char" });
    expect(validateCleanBasename("a\ufeffb.csv")).toMatchObject({ ok: false, code: "control_char" });
    expect(validateCleanBasename("foo.exe\u200b")).toMatchObject({ ok: false, code: "control_char" });
    expect(validateCleanBasename("CON .txt")).toMatchObject({ ok: false, code: "reserved_device_name" });
    expect(validateCleanBasename("COM\u00b9.txt")).toMatchObject({ ok: false, code: "reserved_device_name" });
    expect(validateCleanBasename("a".repeat(256))).toMatchObject({ ok: false, code: "invalid_basename" });

    for (const extra of [".envrc", ".appref-ms", "libfoo.so.1", "app.exe.config", "authorized_keys", ".gitmodules"]) {
      expect(validateHostPath(path.join(allowedDir, extra), { allowedHostDirs: [allowedDir], mode: "write" })).toMatchObject({
        ok: false,
        code: "denied_extension",
      });
    }
    expect(validateHostPath(path.join(allowedDir, ".ssh", "config"), { allowedHostDirs: [allowedDir], mode: "write" })).toMatchObject({
      ok: false,
      code: "sensitive_parent_dir",
    });
    expect(validateHostPath(path.join(allowedDir, ".html"), { allowedHostDirs: [allowedDir], mode: "write" })).toMatchObject({
      ok: true,
      reviewRequired: true,
    });
    expect(validateHostPath("C:\\Windows\\foo.csv", { allowedHostDirs: ["C:\\"], platform: "win32", checkSymlinks: false })).toMatchObject({
      ok: false,
      code: "empty_allowed_dirs",
    });
    expect(validateHostPath("\\Windows\\System32\\a.csv", { allowedHostDirs: ["C:\\exports"], platform: "win32", checkSymlinks: false })).toMatchObject({
      ok: false,
      code: "relative_path",
    });
  });

  it("blocks writing via symlink named with a denied extension even when target is .txt", () => {
    const safeTarget = path.join(allowedDir, "safe.txt");
    fs.writeFileSync(safeTarget, "ok", "utf8");
    const linkExe = path.join(allowedDir, "link.exe");
    try {
      fs.symlinkSync(safeTarget, linkExe, "file");
      expect(validateHostPath(linkExe, { allowedHostDirs: [allowedDir], mode: "write" })).toMatchObject({
        ok: false,
        code: "denied_extension",
      });
    } catch {
      // On unprivileged Windows hosts without Developer Mode, file symlinks may throw EPERM.
    }
  });
});

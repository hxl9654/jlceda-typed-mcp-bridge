/**
 * Static defense-in-depth scanner for opt-in `escape.raw_invoke`.
 *
 * IMPORTANT SECURITY DISCLAIMER:
 * Static JavaScript inspection is NOT a formal or hard sandbox and cannot
 * guarantee prevention of every possible obfuscation, runtime indirection,
 * aliasing, destructuring, or engine-level bypass. Keep `escape.raw_invoke`
 * disabled unless strictly necessary, and combine with OS-level isolation.
 */

import type { CapabilityState } from "./capabilities.js";
import { evaluateSurface } from "./catalog.js";

export const DEFAULT_MAX_RAW_JS_BYTES = 65_536;

export const BLOCKED_JS_IDENTIFIERS: ReadonlySet<string> = new Set([
  // A1: Electron / Preload / Internal bridges / Node runtime
  "electronAPI", "__CLI__", "__CLI_PUSH__", "_EXTAPI_CLI_COMMAND_SPACE_",
  "ipcRenderer", "ipcMain", "contextBridge", "electron", "isElectron",
  "nodeIntegration", "webFrame", "desktopCapturer", "getDesktopSources",
  "getEnv", "openWindow", "openWindowSelf", "focusWindow", "getWinId",
  "require", "module", "exports", "process", "Buffer", "global", "__dirname", "__filename",
  "child_process", "worker_threads", "inspector", "perf_hooks", "v8",
  "ctypes", "ffi", "koffi",
  // A2: Window / DOM / Auth / Storage
  "globalThis", "window", "defaultView", "ownerDocument", "contentWindow",
  "contentDocument", "windowProxy", "document", "cookie", "cookieStore",
  "localStorage", "sessionStorage", "indexedDB", "caches", "CacheStorage",
  "credentials", "FederatedCredential", "PasswordCredential", "PublicKeyCredential",
  "openDatabase", "webkitStorageInfo", "navigator", "chrome", "clientInformation",
  "clipboard", "Clipboard", "gClipboard", "serviceWorker", "getSelection",
  // A3: Active networking & cross-origin channels
  "fetch", "XMLHttpRequest", "WebSocket", "EventSource", "sendBeacon",
  "RTCPeerConnection", "RTCDataChannel", "WebTransport", "importScripts",
  "Worker", "SharedWorker", "ServiceWorker", "AudioWorklet", "Worklet",
  "BroadcastChannel", "MessageChannel", "MessagePort", "postMessage",
  "crossOriginIsolated", "sys_ClientUrl", "sys_WebSocket", "sys_Window", "sys_IFrame",
  "Image", "FontFace", "Audio",
  // A4: Dynamic execution / prototype escape / DOM injection / obfuscation
  "eval", "Function", "AsyncFunction", "GeneratorFunction", "AsyncGeneratorFunction",
  "setTimeout", "setInterval", "setImmediate", "queueMicrotask", "requestAnimationFrame",
  "constructor", "__proto__", "prototype",
  "getPrototypeOf", "setPrototypeOf", "defineProperty", "defineProperties",
  "getOwnPropertyDescriptor", "getOwnPropertyDescriptors",
  "getOwnPropertyNames", "getOwnPropertySymbols",
  "Reflect", "Proxy", "with", "arguments", "callee", "caller",
  "SharedArrayBuffer", "Atomics", "WebAssembly",
  "innerHTML", "outerHTML", "insertAdjacentHTML", "writeln",
  "createElement", "setAttribute", "srcdoc", "appendChild", "replaceChildren",
  "fromCharCode", "fromCodePoint", "atob", "btoa", "unescape",
  "decodeURI", "decodeURIComponent", "escape", "TextDecoder",
  // A5: Non-drawing editor system APIs
  "sys_Storage", "sys_ExternalApi", "insertScriptToDialog", "createDesignPortal",
  "sys_HeaderMenu", "sys_RightClickMenu", "sys_ShortcutKey", "sys_MessageBus",
  // Dynamic module loading
  "import",
]);

const AMBIGUOUS_GLOBALS: ReadonlySet<string> = new Set([
  "top", "parent", "self", "frames", "opener", "location", "history", "performance",
]);

const DANGEROUS_AMBIGUOUS_MEMBERS: ReadonlySet<string> = new Set([
  "href", "assign", "replace", "reload", "origin", "search", "hash", "pathname",
  "protocol", "hostname", "host", "port", "name",
  "pushState", "replaceState", "go", "back", "forward",
  "postMessage", "open", "close", "eval", "Function",
  "document", "window", "globalThis", "electronAPI",
  "localStorage", "sessionStorage", "indexedDB", "cookie",
  "fetch", "WebSocket", "XMLHttpRequest", "frames",
  "parent", "top", "self", "opener", "__proto__",
  "constructor", "getEntries", "getEntriesByType",
]);

const DYNAMIC_SUBSCRIPT_PROTECTED_ROOTS: ReadonlySet<string> = new Set([
  "eda", "globalThis", "window", "self", "top", "parent", "frames", "opener",
  "location", "history", "performance", "this", "__CLI__",
]);

const FORBIDDEN_SUBSCRIPT_STRINGS: ReadonlySet<string> = new Set(["constructor", "__proto__", "prototype"]);

const PRIVATE_IPV4_RE = /\b(?:10\.\d{1,3}\.\d{1,3}\.\d{1,3}|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|127\.\d{1,3}\.\d{1,3}\.\d{1,3}|169\.254\.\d{1,3}\.\d{1,3}|0\.\d{1,3}\.\d{1,3}\.\d{1,3})\b/;
// Shortened IPv4 (127.1), octal IPv4 (0177.0.0.1), partial-hex IPv4 (0x7f.0.0.1), decimal IPv4 after scheme/authority (http://2130706433).
const ENCODED_IPV4_RE = /(?:\/\/(?:0x[0-9a-f]+|0[0-7]+)(?:\.(?:0x[0-9a-f]+|\d+)){0,3}|\/\/\d{1,3}\.\d{1,3}(?:[:/?#]|$)|\/\/\d{8,10}(?:[:/?#]|$)|\b0177\.\d{1,3}\.\d{1,3}\.\d{1,3}\b|\b0x7f\.\d{1,3}\.\d{1,3}\.\d{1,3}\b)/i;
const ALT_HOST_RE = /(?:\[(?:[0-9a-f:]*::0*:?1|::1?|(?:0*:){7}0*1|::ffff:[^\]\s]+|(?:0*:){5}ffff:[^\]\s]+|fe[89ab][0-9a-f]:[^\]\s]*|f[cd][0-9a-f]{2}:[^\]\s]*)\]|::ffff:|(?:^|[^a-z0-9_-])localhost\.?(?:$|[^a-z0-9_.-])|\b0x[0-9a-f]{8}\b|\.(?:nip|sslip)\.io\b)/i;
const BAD_SCHEME_RE = /\b(?:file|ws|wss|ftp|sftp|smb|gopher):\/|\b(?:javascript|vbscript|blob|chrome|chrome-extension|electron|devtools|view-source):|\bdata:\S/i;
const NODE_SCHEME_RE = /\bnode:[a-z0-9_/-]+/i;
const PATH_TRAV_RE = /(?:^|[\\/])\.\.(?:[\\/]|$)/;
const UNICODE_OR_HEX_ESC_RE = /\\u(?:\{[0-9a-fA-F]+\}|[0-9a-fA-F]{4})|\\x[0-9a-fA-F]{2}/;
const OCTAL_ESC_RE = /\\[0-7]{1,3}/;
const LINE_CONTINUATION_RE = /\\(?:\r\n|[\r\n\u2028\u2029])/g;
const CONTROL_CHAR_RE = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/;
const UNICODE_WHITESPACE_RE = /^[\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000\ufeff]$/;
const MAX_TEMPLATE_DEPTH = 64;

const REGEX_PRECEDING_KEYWORDS: ReadonlySet<string> = new Set([
  "return", "throw", "case", "delete", "void", "typeof", "yield", "await",
  "in", "instanceof", "new", "of", "do", "else",
]);
const REGEX_PRECEDING_PUNCT: ReadonlySet<string> = new Set([
  "(", "[", "{", ",", ";", ":", "?", "=", "!", "&", "|", "^", "~", "+", "-", "*", "%", "<", ">", "=>", "?.",
]);

interface JsToken {
  kind: "ident" | "string" | "punct" | "number" | "regex";
  val: string;
}

export interface JsGuardOptions {
  readonly maxBytes?: number;
  readonly capabilities?: CapabilityState;
}

export interface JsGuardViolation {
  readonly rule: string;
  readonly detail: string;
}

export type JsGuardResult =
  | { readonly ok: true; readonly notASandbox: true; readonly bytes: number }
  | { readonly ok: false; readonly notASandbox: true; readonly violations: readonly JsGuardViolation[] };

function isIdentStart(ch: string): boolean {
  return (ch >= "a" && ch <= "z") || (ch >= "A" && ch <= "Z") || ch === "_" || ch === "$";
}

function isIdentPart(ch: string): boolean {
  return isIdentStart(ch) || (ch >= "0" && ch <= "9");
}

function isDigit(ch: string): boolean {
  return ch >= "0" && ch <= "9";
}

function isWhitespace(ch: string): boolean {
  return (
    ch === " " ||
    ch === "\t" ||
    ch === "\r" ||
    ch === "\n" ||
    ch === "\v" ||
    ch === "\f" ||
    ch === "\u2028" ||
    ch === "\u2029" ||
    UNICODE_WHITESPACE_RE.test(ch)
  );
}

function canStartRegex(tokens: readonly JsToken[]): boolean {
  if (tokens.length === 0) return true;
  const prev = tokens[tokens.length - 1]!;
  if (prev.kind === "punct") {
    return REGEX_PRECEDING_PUNCT.has(prev.val);
  }
  if (prev.kind === "ident") {
    return REGEX_PRECEDING_KEYWORDS.has(prev.val);
  }
  return false;
}

function tokenizeJs(code: string, violations: JsGuardViolation[]): JsToken[] {
  const tokens: JsToken[] = [];
  let i = 0;
  const n = code.length;
  // Stack of brace depths for active template literal `${ ... }` interpolations.
  const templateBraceStack: number[] = [];
  let mode: "code" | "template" = "code";
  let templateChunk = "";

  while (i < n) {
    const ch = code[i]!;

    if (mode === "template") {
      if (ch === "\\" && i + 1 < n) {
        templateChunk += ch + code[i + 1]!;
        i += 2;
        continue;
      }
      if (ch === "`") {
        if (templateChunk) {
          tokens.push({ kind: "string", val: templateChunk });
          templateChunk = "";
        }
        i += 1;
        mode = "code";
        continue;
      }
      if (ch === "$" && code[i + 1] === "{") {
        if (templateChunk) {
          tokens.push({ kind: "string", val: templateChunk });
          templateChunk = "";
        }
        if (templateBraceStack.length >= MAX_TEMPLATE_DEPTH) {
          violations.push({ rule: "template_nesting_limit", detail: "Template literal nesting exceeds limit" });
          break;
        }
        templateBraceStack.push(1);
        i += 2;
        mode = "code";
        continue;
      }
      templateChunk += ch;
      i += 1;
      continue;
    }

    // All ECMAScript whitespace (including NBSP, BOM, ideographic spaces)
    if (isWhitespace(ch)) {
      i += 1;
      continue;
    }

    // Line comment (terminates on LF, CR, LS, PS)
    if (ch === "/" && code[i + 1] === "/") {
      i += 2;
      while (i < n) {
        const c = code[i]!;
        if (c === "\n" || c === "\r" || c === "\u2028" || c === "\u2029") break;
        i += 1;
      }
      continue;
    }

    // Block comment
    if (ch === "/" && code[i + 1] === "*") {
      i += 2;
      while (i < n && !(code[i] === "*" && code[i + 1] === "/")) i += 1;
      if (i >= n) {
        violations.push({ rule: "unterminated_comment", detail: "Unterminated block comment" });
        break;
      }
      i += 2;
      continue;
    }

    // Context-aware regex literal (prevents quotes/backticks/comments/braces inside /.../ from desyncing lexer)
    if (ch === "/" && canStartRegex(tokens)) {
      i += 1;
      let inCharClass = false;
      let buf = "";
      let closed = false;
      while (i < n) {
        const c = code[i]!;
        if (c === "\n" || c === "\r" || c === "\u2028" || c === "\u2029") {
          break;
        }
        if (c === "\\" && i + 1 < n) {
          buf += c + code[i + 1]!;
          i += 2;
          continue;
        }
        if (c === "[") {
          inCharClass = true;
        } else if (c === "]" && inCharClass) {
          inCharClass = false;
        } else if (c === "/" && !inCharClass) {
          i += 1;
          closed = true;
          break;
        }
        buf += c;
        i += 1;
      }
      if (!closed) {
        violations.push({ rule: "unterminated_regex", detail: "Unterminated regex literal" });
        break;
      }
      while (i < n && isIdentPart(code[i]!)) {
        i += 1;
      }
      tokens.push({ kind: "regex", val: buf });
      continue;
    }

    // Quoted string literal
    if (ch === "'" || ch === '"') {
      const quote = ch;
      i += 1;
      let buf = "";
      while (i < n && code[i] !== quote) {
        if (code[i] === "\\" && i + 1 < n) {
          buf += code[i]! + code[i + 1]!;
          i += 2;
          continue;
        }
        buf += code[i]!;
        i += 1;
      }
      if (i >= n) {
        violations.push({ rule: "unterminated_string", detail: "Unterminated string literal" });
        break;
      }
      i += 1;
      tokens.push({ kind: "string", val: buf });
      continue;
    }

    // Template literal start
    if (ch === "`") {
      i += 1;
      templateChunk = "";
      mode = "template";
      continue;
    }

    // Track braces when inside a template literal `${ ... }` expression
    if (templateBraceStack.length > 0) {
      if (ch === "{") {
        templateBraceStack[templateBraceStack.length - 1]! += 1;
        tokens.push({ kind: "punct", val: ch });
        i += 1;
        continue;
      }
      if (ch === "}") {
        const top = templateBraceStack[templateBraceStack.length - 1]! - 1;
        if (top === 0) {
          templateBraceStack.pop();
          templateChunk = "";
          i += 1;
          mode = "template";
          continue;
        }
        templateBraceStack[templateBraceStack.length - 1] = top;
        tokens.push({ kind: "punct", val: ch });
        i += 1;
        continue;
      }
    }

    // Unicode escape outside strings (e.g., \u0065val)
    if (ch === "\\") {
      violations.push({ rule: "escape_obfuscation", detail: "Backslash escape outside string literal" });
      i += 1;
      continue;
    }

    // Identifier
    if (isIdentStart(ch)) {
      const start = i;
      i += 1;
      while (i < n && isIdentPart(code[i]!)) i += 1;
      tokens.push({ kind: "ident", val: code.slice(start, i) });
      continue;
    }

    // Number (do not swallow member-access dots like `1..constructor` or `1.constructor`)
    if (isDigit(ch)) {
      const start = i;
      if (
        ch === "0" &&
        (code[i + 1] === "x" || code[i + 1] === "X" || code[i + 1] === "b" || code[i + 1] === "B" || code[i + 1] === "o" || code[i + 1] === "O")
      ) {
        i += 2;
        while (i < n && (isIdentPart(code[i]!) || code[i] === "_")) i += 1;
        tokens.push({ kind: "number", val: code.slice(start, i) });
        continue;
      }
      i += 1;
      while (i < n && (isDigit(code[i]!) || code[i] === "_")) i += 1;
      if (i < n && code[i] === "." && i + 1 < n && isDigit(code[i + 1]!)) {
        i += 1;
        while (i < n && (isDigit(code[i]!) || code[i] === "_")) i += 1;
      }
      if (i < n && (code[i] === "e" || code[i] === "E")) {
        let j = i + 1;
        if (j < n && (code[j] === "+" || code[j] === "-")) j += 1;
        if (j < n && isDigit(code[j]!)) {
          i = j + 1;
          while (i < n && (isDigit(code[i]!) || code[i] === "_")) i += 1;
        }
      }
      if (i < n && code[i] === "n") i += 1;
      tokens.push({ kind: "number", val: code.slice(start, i) });
      continue;
    }

    // Multi-char punctuation needed for regex/operator disambiguation
    if (ch === "?" && code[i + 1] === ".") {
      tokens.push({ kind: "punct", val: "?." });
      i += 2;
      continue;
    }
    if (ch === "=" && code[i + 1] === ">") {
      tokens.push({ kind: "punct", val: "=>" });
      i += 2;
      continue;
    }

    tokens.push({ kind: "punct", val: ch });
    i += 1;
  }

  if (mode === "template" || templateBraceStack.length > 0) {
    violations.push({ rule: "unterminated_template", detail: "Unterminated template literal or interpolation" });
  }

  return tokens;
}

function checkStringLiteral(val: string, violations: JsGuardViolation[]): void {
  if (UNICODE_OR_HEX_ESC_RE.test(val) || OCTAL_ESC_RE.test(val)) {
    violations.push({ rule: "escape_obfuscation", detail: `Encoded escape sequence in string literal: ${val.slice(0, 32)}` });
  }
  const collapsed = val.replace(LINE_CONTINUATION_RE, "");
  const urlNormalized = collapsed.replace(/[\t\r\n]/g, "");

  if (PRIVATE_IPV4_RE.test(urlNormalized) || ENCODED_IPV4_RE.test(urlNormalized)) {
    violations.push({ rule: "private_ip_literal", detail: "Private, loopback, or obfuscated IPv4 literal is blocked" });
  }
  if (ALT_HOST_RE.test(urlNormalized)) {
    violations.push({ rule: "loopback_or_alt_host", detail: "Loopback/link-local/alt-host literal is blocked" });
  }
  if (BAD_SCHEME_RE.test(urlNormalized)) {
    violations.push({ rule: "forbidden_url_scheme", detail: "Forbidden URL scheme in string literal" });
  }
  if (NODE_SCHEME_RE.test(urlNormalized)) {
    violations.push({ rule: "node_scheme", detail: "node: specifier is blocked" });
  }
  if (PATH_TRAV_RE.test(collapsed)) {
    violations.push({ rule: "path_traversal", detail: "Path traversal segment ('..') in string literal" });
  }
  if (
    collapsed.startsWith("\\\\") ||
    collapsed.startsWith("\\/") ||
    collapsed.startsWith("/\\") ||
    (collapsed.startsWith("//") && collapsed.length > 2 && collapsed[2] !== "/")
  ) {
    violations.push({ rule: "unc_path", detail: "UNC path literal is blocked" });
  }
}

export function scanRawJsCode(code: string, options: JsGuardOptions = {}): JsGuardResult {
  if (typeof code !== "string") {
    return { ok: false, notASandbox: true, violations: [{ rule: "invalid_type", detail: "Code must be a string" }] };
  }
  const rawMaxBytes = options.maxBytes ?? DEFAULT_MAX_RAW_JS_BYTES;
  const maxBytes = Number.isFinite(rawMaxBytes) && rawMaxBytes > 0 ? rawMaxBytes : DEFAULT_MAX_RAW_JS_BYTES;
  const bytes = Buffer.byteLength(code, "utf8");
  const violations: JsGuardViolation[] = [];

  if (!code.trim()) {
    return { ok: false, notASandbox: true, violations: [{ rule: "empty_code", detail: "Code must not be empty" }] };
  }
  if (bytes > maxBytes) {
    return {
      ok: false,
      notASandbox: true,
      violations: [{ rule: "code_too_large", detail: `Code size (${bytes} bytes) exceeds limit (${maxBytes} bytes)` }],
    };
  }
  if (CONTROL_CHAR_RE.test(code)) {
    violations.push({ rule: "control_char", detail: "Control characters or null byte detected" });
  }

  const tokens = tokenizeJs(code, violations);

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i]!;

    if (tok.kind === "string") {
      checkStringLiteral(tok.val, violations);
      // Block bracket prototype/constructor escapes like []["constructor"] or ""["__proto__"]
      if (
        FORBIDDEN_SUBSCRIPT_STRINGS.has(tok.val) &&
        tokens[i - 1]?.kind === "punct" &&
        tokens[i - 1]?.val === "["
      ) {
        violations.push({ rule: "blocked_identifier", detail: `Forbidden subscript property: ["${tok.val}"]` });
      }
      continue;
    }

    if (tok.kind !== "ident") continue;

    // 1. Hard-blocked identifiers (A1-A5 + dynamic import)
    if (BLOCKED_JS_IDENTIFIERS.has(tok.val)) {
      violations.push({ rule: "blocked_identifier", detail: `Blocked identifier: ${tok.val}` });
      continue;
    }

    const next1 = tokens[i + 1];
    const next2 = tokens[i + 2];

    // 2. Direct assignment to `location` (navigation primitive)
    if (tok.val === "location" && next1?.kind === "punct" && next1.val === "=") {
      violations.push({ rule: "ambiguous_global_chain", detail: "Direct assignment to location is blocked" });
      continue;
    }

    // 3. Dynamic bracket subscript on protected roots (e.g., eda["sys_ClientUrl"], eda?.["x"], this[k])
    if (
      DYNAMIC_SUBSCRIPT_PROTECTED_ROOTS.has(tok.val) &&
      ((next1?.kind === "punct" && next1.val === "[") ||
        (next1?.kind === "punct" && next1.val === "?." && next2?.kind === "punct" && next2.val === "["))
    ) {
      violations.push({ rule: "dynamic_subscript", detail: `Bracket property access on protected root: ${tok.val}[...]` });
      continue;
    }

    // Also block eda.<ns>[...] and eda?.<ns>?.[..] bracket access
    if (
      tok.val === "eda" &&
      next1?.kind === "punct" &&
      (next1.val === "." || next1.val === "?.") &&
      next2?.kind === "ident" &&
      ((tokens[i + 3]?.kind === "punct" && tokens[i + 3]?.val === "[") ||
        (tokens[i + 3]?.kind === "punct" &&
          tokens[i + 3]?.val === "?." &&
          tokens[i + 4]?.kind === "punct" &&
          tokens[i + 4]?.val === "["))
    ) {
      violations.push({ rule: "dynamic_subscript", detail: `Bracket property access on eda.${next2.val}[...]` });
      continue;
    }

    // 4. Ambiguous globals paired with dangerous members (allows bare `top`, `parent`, `self`)
    if (
      AMBIGUOUS_GLOBALS.has(tok.val) &&
      next1?.kind === "punct" &&
      (next1.val === "." || next1.val === "?.") &&
      next2?.kind === "ident" &&
      DANGEROUS_AMBIGUOUS_MEMBERS.has(next2.val)
    ) {
      violations.push({ rule: "ambiguous_global_chain", detail: `Dangerous member access: ${tok.val}.${next2.val}` });
      continue;
    }

    // 5. Static capability check for explicit `eda.<ns>.<method>` references
    if (
      options.capabilities &&
      tok.val === "eda" &&
      next1?.kind === "punct" &&
      (next1.val === "." || next1.val === "?.") &&
      next2?.kind === "ident"
    ) {
      const next3 = tokens[i + 3];
      const next4 = tokens[i + 4];
      if (next3?.kind === "punct" && (next3.val === "." || next3.val === "?.") && next4?.kind === "ident") {
        const dec = evaluateSurface(options.capabilities, {
          kind: "eda_method",
          namespace: next2.val,
          method: next4.val,
        });
        if (!dec.allowed) {
          violations.push({
            rule: "capability_denied_in_code",
            detail: `${dec.surfaceKey} denied (${dec.reason})`,
          });
        }
      }
    }
  }

  if (violations.length > 0) {
    return { ok: false, notASandbox: true, violations };
  }
  return { ok: true, notASandbox: true, bytes };
}

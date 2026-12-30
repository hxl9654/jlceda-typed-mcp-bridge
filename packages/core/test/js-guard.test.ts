import { describe, expect, it } from "vitest";
import { resolveCapabilities } from "../src/capabilities.js";
import { scanRawJsCode } from "../src/js-guard.js";

describe("js-guard defense-in-depth scanner (NOT a sandbox)", () => {
  it("allows benign EDA calls and common PCB variable names (net, path, top, parent)", () => {
    const code = `
      // Ignore fake eval() and fetch() inside line comments
      /* Block comment mentioning electronAPI and window.cookie */
      const net = "GND";
      const path = "signal_layer";
      const top = 1;
      const parent = "U1";
      const lines = await eda.pcb_PrimitiveLine.getAll(net);
      return { count: lines.length, path, top, parent };
    `;
    const res = scanRawJsCode(code, { capabilities: resolveCapabilities("review") });
    expect(res).toMatchObject({ ok: true, notASandbox: true });
  });

  it.each([
    ["eval", `return eval("1+1");`],
    ["Function", `return new Function("return 1")();`],
    ["globalThis", `return globalThis.process;`],
    ["electronAPI", `return electronAPI.getEnv();`],
    ["process", `return process.env;`],
    ["require", `const fs = require("fs");`],
    ["fetch", `return await fetch("https://example.com");`],
    ["WebSocket", `new WebSocket("wss://example.com");`],
    ["document.cookie", `return document.cookie;`],
    ["localStorage", `return localStorage.getItem("k");`],
    ["constructor escape", `return ({}).constructor;`],
    ["__proto__", `const o = {}; o.__proto__.x = 1;`],
    ["dynamic import", `await import("node:fs");`],
    ["eda bracket access", `return eda["sys_ClientUrl"];`],
    ["eda.ns bracket access", `return eda.pcb_ManufactureData["placePcbOrder"]();`],
    ["this bracket access", `return this["eval"];`],
    ["unicode escape ident", `return \\u0065val("1");`],
    ["hex escape string", `return "\\x65val";`],
    ["template interpolation bypass", "return `${eval(1)}`;"],
    ["ambiguous global chain", `return location.href;`],
    ["self.postMessage", `self.postMessage("x");`],
    ["private IPv4", `const u = "http://192.168.1.1/admin";`],
    ["loopback IP", `const u = "http://127.0.0.1:8080";`],
    ["localhost", `const u = "http://localhost:3000";`],
    ["file scheme", `const u = "file:///etc/passwd";`],
    ["node scheme", `const u = "node:child_process";`],
    ["data URI", `const u = "data:text/html,<script>alert(1)</script>";`],
    ["path traversal", `const p = "../secret.txt";`],
    ["UNC path", `const p = "\\\\\\\\server\\\\share\\\\a";`],
    ["sys_ClientUrl", `eda.sys_ClientUrl.request("https://a.test");`],
    ["sys_ExternalApi", `eda.sys_ExternalApi.register("x", "y", () => {});`],
    ["createDesignPortal", `eda.sys_Dialog.createDesignPortal({});`],
    ["atob obfuscation", `return atob("YWJj");`],
    ["fromCharCode", `return String.fromCharCode(65);`],
    ["control char", "const a = 1;\x00return a;"],
    ["unterminated comment", "/* oops"],
    ["unterminated string", "const s = 'oops"],
    ["unterminated template", "const s = `oops"],
    ["nested template bypass", "const s = `${`inner ${eval(1)}`}`;"],
    ["template brace inside string", "const s = `${\"}\"} ${eval(1)}`;"],
    ["LS line comment break", "// safe\u2028eval(1)"],
    ["PS line comment break", "// safe\u2029eval(1)"],
    ["number double-dot constructor", "return 1..constructor;"],
    ["optional chaining bracket on eda", 'return eda?.["sys_ClientUrl"];'],
    ["optional chaining bracket on eda.ns", 'return eda.pcb_ManufactureData?.["placePcbOrder"]();'],
    ["location bracket access", 'return location["href"];'],
    ["setTimeout", "setTimeout(() => {}, 10);"],
    ["setInterval", "setInterval(() => {}, 10);"],
    ["__CLI__", "return __CLI__.call;"],
    ["btoa", 'return btoa("x");'],
    ["Image exfil", "new Image();"],
    ["CGNAT IPv4", 'const u = "http://100.64.0.1";'],
    ["0.0.0.0/8 IPv4", 'const u = "http://0.1.2.3";'],
    ["localhost trailing dot", 'const u = "http://localhost.:3000";'],
    ["mixed-slash UNC", 'const p = "\\\\/server/share/a";'],
    ["bidi control char", "const a = 1;\u202ereturn a;"],
    ["regex single quote desync", `const r = /'/; eval("1+1"); const s = /'/;`],
    ["regex double quote desync", `const r = /"/; fetch("https://example.com"); const s = /"/;`],
    ["regex backtick desync", "const r = /`/; eval('1+1'); const s = /`/;"],
    ["regex block comment desync", `const r = /[/*]/; eval("1+1"); const s = /[*/]/;`],
    ["regex line comment desync", `const r = /[//]/; eval("1+1");`],
    ["regex brace in template", "const s = `${/{/}`; eval('1+1'); const t = `${/}/}`;"],
    ["unterminated regex", "const r = /abc"],
    ["NBSP eda bracket", "return eda\u00a0['sys_ClientUrl'];"],
    ["BOM location member", "return location\ufeff.href;"],
    ["octal escape", `const k = "\\145\\166\\141\\154";`],
    ["line continuation file scheme", 'const u = "fi\\\nle:///etc/passwd";'],
    ["tab inside scheme", 'const u = "file\t:///etc/passwd";'],
    ["file single slash", 'const u = "file:/etc/passwd";'],
    ["data text base64", 'const u = "data:text;base64,YWJj";'],
    ["decimal IPv4", 'const u = "http://2130706433/";'],
    ["octal IPv4", 'const u = "http://0177.0.0.1/";'],
    ["short IPv4", 'const u = "http://127.1/";'],
    ["partial hex IPv4", 'const u = "http://0x7f.0.0.1/";'],
    ["subdomain localhost", 'const u = "http://sub.localhost:3000/";'],
    ["IPv6 fe80", 'const u = "http://[fe80::1]/";'],
    ["location assign", 'location = "https://evil.example";'],
    ["location search", "return location.search;"],
    ["self.name", "self.name = 'secret';"],
    ["array constructor subscript", 'return []["constructor"];'],
  ])("blocks adversarial payload: %s", (_label, payload) => {
    const res = scanRawJsCode(payload);
    expect(res.ok).toBe(false);
    expect(res.notASandbox).toBe(true);
  });

  it("enforces maxBytes limit and capability checks on eda.<ns>.<method> calls", () => {
    expect(scanRawJsCode("const x = '" + "a".repeat(200) + "';", { maxBytes: 100 }).ok).toBe(false);

    const reviewCaps = resolveCapabilities("review");
    const deniedOrder = scanRawJsCode(`return await eda.pcb_ManufactureData.placePcbOrder();`, {
      capabilities: reviewCaps,
    });
    expect(deniedOrder.ok).toBe(false);
    if (!deniedOrder.ok) {
      expect(deniedOrder.violations.some((v) => v.rule === "capability_denied_in_code")).toBe(true);
    }

    const deniedEdit = scanRawJsCode(`return await eda.pcb_Document.save();`, {
      capabilities: reviewCaps,
    });
    expect(deniedEdit.ok).toBe(false);
  });
});

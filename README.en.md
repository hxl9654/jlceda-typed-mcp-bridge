# `jlceda-typed-mcp`

[中文文档](README.md) | **English**

A **capability-gated, strongly typed MCP toolchain** for **JLCEDA Pro / EasyEDA Pro**, supporting both the official desktop CLI (`lceda-pro --mcp`) and an offline `.eext` extension WebSocket bridge under one unified permission model.

> **🤖 AI-Generated Project Notice**: This project was largely generated and refactored with AI coding assistants (including implementation code, tests, and documentation), supplemented by automated checks and limited live testing. Although structured around the intended requirements, it may still contain undetected defects, edge-case gaps, or security vulnerabilities, and it has not undergone a comprehensive independent security audit or professional electrical engineering review. It is provided **"AS IS"**; please inspect the code and validate its security, stability, and suitability in your own environment before using it with important designs or systems. Neither the author, maintainers, nor any AI provider assumes liability for any data loss, security issues, design errors, or system problems arising from its use.

> **Important Disclaimer**: This software is provided **"AS IS"**, without warranty of any kind, express or implied, including but not limited to merchantability, fitness for a particular purpose, accuracy, completeness, reliability, security, or non-infringement. **This project is not a formally verified security sandbox and cannot guarantee complete protection against data loss, corrupted design files, unintended edits, prompt injection, unauthorized access, or software defects.** Always maintain independent backups, apply OS-level isolation, and perform qualified engineering review before using this toolchain with important designs, proprietary assets, or manufacturing outputs. See [docs/SECURITY.md](docs/SECURITY.md) for detailed boundaries and residual risks.

---

## Key Capabilities

- **Dual Interchangeable Adapters (shared policy engine)**:
  - **Official CLI adapter (`--adapter cli`, default)**: connects to `lceda-pro --mcp` over `stdio` or HTTP.
  - **`.eext` extension adapter (`--adapter ext`)**: connects over an authenticated loopback WebSocket bridge (`packages/eda-extension`), re-enforcing the same 28-switch policy inside the editor (works on desktop editions and supported browser editions where `sys_FileSystem` is unavailable).
- **Unified 28-Switch Model (Domains 0–7)**: three built-in presets (`review`, `standard`, `strict`). Disabled switches are omitted from `tools/list` and blocked before touching either adapter. Unknown surfaces fail closed and are logged to an unknown-hit JSONL file.
- **No Free-JS Interpolation on Typed Tools**: all typed tools accept Zod-validated JSON parameters only. The CLI adapter uses frozen literal call stubs with `__CLI__.args`; the `.eext` extension uses a fixed method dispatch map (no `eval` or `new Function`).
- **Loopback + Mandatory Authentication**: HTTP MCP mode and the `.eext` WebSocket bridge refuse non-loopback bind hosts and require a non-empty auth token.
- **Redacted JSONL Audit Logs**: best-effort redaction of sensitive key names, `Bearer` tokens, and sensitive URL query parameters (heuristic redaction cannot guarantee catching every custom secret format).

> **Scope & Safety Note**: No automated ordering tool is exposed (`commerce.order` stays disabled by default). The optional `eda_raw_invoke` tool (`escape.raw_invoke`) is disabled by default, CLI-only, requires `acknowledgeNotASandbox: true`, and passes code through static `js-guard` checks (**defense-in-depth only, not a hard sandbox**). Do not expose this service directly to the public internet.

---

## Disclaimers & Prerequisites

1. **Unofficial Project**: `jlceda-typed-mcp` is an independent project and is not affiliated with, endorsed by, sponsored by, or guaranteed by JLCPCB, LCSC, JLCEDA Pro, or EasyEDA Pro.
2. **No Engineering or Manufacturing Guarantee**: Outputs from schematic/PCB edits, netlists, DRC, DFM, or exports depend on upstream client versions, rules, and AI model behavior. All designs and fabrication files must be independently reviewed by a qualified engineer before prototyping or production.
3. **No Absolute Security Guarantee**: Actual security depends heavily on your OS permissions, network boundaries, outer gateway/proxy, and AI client approval policies.
4. **Upstream Compatibility**: The catalog baseline targets JLCEDA Pro `4.1.148` (`109` namespaces / `820` direct methods). Other releases may differ in available APIs, parameter tuples, or return shapes.
5. **Uncertain Write Outcomes (`commitUnknown`)**: Timeouts or disconnects during mutating operations return `commitUnknown: true` and `readbackRequired: true`. Read back state and verify before retrying writes.
6. **Not Legal or Compliance Advice**: License summaries and security guidance are informational only and do not constitute legal advice or compliance certification.

---

## Requirements & Build

- **Node.js**: `>= 22.12.0`
- **pnpm**: matching `packageManager` in `package.json`
- **JLCEDA Pro / EasyEDA Pro**: desktop client with `--mcp` support (CLI adapter) or extension manager with external interactions enabled (`.eext` adapter)

```bash
pnpm install
pnpm build
pnpm typecheck
pnpm lint
pnpm catalog:check
pnpm test

# Optional: build marketplace-ready .eext package
pnpm --filter @jlceda-typed-mcp/eda-extension package
# Optional: build coexisting smoke-test .eext (separate name/UUID/menus/storage keys)
pnpm --filter @jlceda-typed-mcp/eda-extension package:smoke
```

Packaged extensions are written to `packages/eda-extension/build/jlceda-typed-mcp-bridge_v0.1.1.eext` (and `jlceda-typed-mcp-bridge-smoke_v0.1.1.eext` for smoke tests).

### Prebuilt Release Bundles (No Build Required)

To run without installing `pnpm` or compiling from source, download the prebuilt artifacts from [GitHub Releases](https://github.com/hxl9654/jlceda-typed-mcp-bridge/releases/tag/v0.1.1) (**Node.js `>= 22.12.0`** required):

- **MCP server**: `jlceda-typed-mcp-server_v0.1.1.zip` (Windows) or `jlceda-typed-mcp-server_v0.1.1.tar.gz` (Linux / macOS) — symlink-free bundle containing `dist/`, production `node_modules/`, docs, and license files.
- **`.eext` extension**: `jlceda-typed-mcp-bridge_v0.1.1.eext` (needed only for `--adapter ext`).
- **Checksums**: `SHA256SUMS.txt`.

```bash
# Linux / macOS: verify, extract, and run
sha256sum -c --ignore-missing SHA256SUMS.txt
tar -xzf jlceda-typed-mcp-server_v0.1.1.tar.gz
cd jlceda-typed-mcp-server_v0.1.1
node dist/server.js --transport stdio --preset review --cli-mcp-url "http://127.0.0.1:<port>/mcp"
```

```powershell
# Windows (PowerShell): compare hashes against SHA256SUMS.txt, extract, and run
Get-FileHash .\jlceda-typed-mcp-server_v0.1.1.zip -Algorithm SHA256
Expand-Archive .\jlceda-typed-mcp-server_v0.1.1.zip -DestinationPath .\jlceda-typed-mcp-server
cd .\jlceda-typed-mcp-server\jlceda-typed-mcp-server_v0.1.1
node dist/server.js --transport stdio --preset review --cli-path "C:\Program Files\lceda-pro\lceda-pro.exe"
```

---

## Quick Start

### CLI Adapter (`stdio`, default)

```bash
node packages/mcp-server/dist/server.js \
  --transport stdio \
  --preset review \
  --cli-path "C:\Program Files\lceda-pro\lceda-pro.exe" \
  --allowed-dir "C:\Users\<user>\Documents\LCEDA-Pro" \
  --audit-log "C:\Users\<user>\.jlceda-typed-mcp\audit.jsonl" \
  --unknown-log "C:\Users\<user>\.jlceda-typed-mcp\unknown-hits.jsonl"
```

### Generic MCP Client Config (`mcpServers`)

For `stdio`-capable MCP clients such as Cursor or VS Code (point `args[0]` to `dist/server.js` inside the extracted release bundle, or `packages/mcp-server/dist/server.js` from a source build; for `--adapter ext`, add `"--adapter", "ext"` and pass `JLCEDA_EXT_BRIDGE_TOKEN` in `env`):

```json
{
  "mcpServers": {
    "jlceda-typed": {
      "command": "node",
      "args": [
        "C:\\path\\to\\jlceda-typed-mcp-server_v0.1.1\\dist\\server.js",
        "--transport", "stdio",
        "--preset", "review",
        "--cli-path", "C:\\Program Files\\lceda-pro\\lceda-pro.exe",
        "--allowed-dir", "C:\\Users\\<user>\\Documents\\LCEDA-Pro",
        "--audit-log", "C:\\Users\\<user>\\.jlceda-typed-mcp\\audit.jsonl",
        "--unknown-log", "C:\\Users\\<user>\\.jlceda-typed-mcp\\unknown-hits.jsonl"
      ],
      "env": {
        "JLCEDA_CLI_MCP_TOKEN": "<upstream token if using --cli-mcp-url; omit otherwise>"
      }
    }
  }
}
```

> Do not commit client config files containing real tokens to version control.

### Loopback Streamable HTTP Mode

```bash
export JLCEDA_TYPED_MCP_TOKEN="<strong-random-token>"
node packages/mcp-server/dist/server.js \
  --transport http \
  --host 127.0.0.1 \
  --port 3781 \
  --preset review \
  --cli-path "C:\Program Files\lceda-pro\lceda-pro.exe"
```

Include `Authorization: Bearer <token>` on every request.

### `.eext` Extension Adapter

```bash
export JLCEDA_EXT_BRIDGE_TOKEN="<bridge-token>"
node packages/mcp-server/dist/server.js \
  --transport stdio \
  --adapter ext \
  --ext-host 127.0.0.1 \
  --ext-port 8765 \
  --preset review
```

> **Desktop quick tip**: If you only use JLCEDA Pro desktop and do not need the in-editor 28-switch panel, use `--adapter cli` directly — **no `.eext` extension and no bridge token required** (AI still sees only typed tools, never raw JS). **The two modes are mutually exclusive**: `--adapter cli` does not start the WebSocket bridge port (default `8765`), so the `.eext` plugin cannot connect while the server is running in CLI mode — switch to `--adapter ext` when using the plugin.

Import `jlceda-typed-mcp-bridge_v0.1.1.eext` inside JLCEDA Pro, enable **"Allow external interactions"** (required) and **"Show in header menu"** (recommended; otherwise the menu sits under Advanced). Open **`MCP 桥接 → 设置面板...`** (auto-opens once on first install; `1160×740` two-column panel) to export the embedded server zip (`package:with-server` builds), copy the AI setup prompt / `mcpServers` JSON, save the loopback URL separately from permission presets/switches (default `review`), then click **`连接 AI 助手`** and enter the `>= 16`-char token (**memory-only by default**). Optionally, on a personal machine, you may explicitly enable **"记住口令"** (3-second risk confirmation modal; if already connected, saves the verified active session token immediately, otherwise defers saving until the next `auth_ok`; stores the token in plaintext under the separate `sys_Storage` key `jlceda-typed-mcp.saved-token` — note that upstream docs do not clarify whether `sys_Storage` syncs to cloud accounts or config exports, and you can delete it anytime via **"清除已保存口令"**) and separately opt in to **"启动时自动连接"** (silent, jittered, multi-instance-safe). Disconnecting keeps a remembered token intact until cleared. To allow write/high-risk operations, both the server `--preset`/`overrides` and the extension Step 3 switches must permit them. Preview APIs (`preview_*`, 41 methods declared in `@jlceda/pro-api-types` but absent from `doc.api@4.1.148`) are gated behind an independent default-off `allowPreview` switch (`--allow-preview` / `"allowPreview": true` on the server AND **"允许预览接口"** in Step 3 of the extension) in addition to their capability switch, returning `preview_disabled` otherwise. Verified on desktop `4.1.148` and web `https://pro.lceda.cn/editor` in Chrome & Firefox (Edge expected compatible, untested; **Safari is unsupported** because WebKit blocks `https://` → `ws://127.0.0.1` — on macOS use Chrome, Edge, or the desktop client). In browser editions where `sys_FileSystem` is absent, use `eda_export_read` to retrieve Base64/Blob exports; on desktop with `host.fs_write_allowlist` and `allowedHostDirs`, `eda_export_save` also supports `action="mkdir"` inside the allowlist.

By default the loopback WebSocket bridge accepts missing `Origin`, loopback `http:`/`https:` origins, and the exact verified desktop editor origin `https://pro.lceda.cn` (while the HTTP MCP server stays strictly loopback-only). Override `adapter.extAllowedOrigins` in your config file to replace this list — e.g. `[]` for loopback/missing `Origin` only, or `["https://pro.easyeda.com"]` for EasyEDA Pro international editions.

All 29 domain-scoped top-level tools maintain a strict `1 tool = 1 capability` mapping (`review`: 7 tools, `standard`: 15 tools, all enabled: 29 tools) covering **546** non-preview JLCEDA Pro `4.1.148` methods plus **41** independently gated `preview_*` methods (**587** total).

---

## Presets & Documentation

| Preset | Enabled Switches | Scope |
| --- | --- | --- |
| `review` | 3 | `info.docs`, `info.diagnostics`, `design.read` |
| `standard` *(default)* | 6 | Domains 0–2 (`review` + `design.sch_edit`, `design.pcb_edit`, `design.project_create`) |
| `strict` | 0 | All switches disabled (`tools/list` returns `[]`) |

- Full 28-switch matrix & surface inventory: [docs/CAPABILITIES.md](docs/CAPABILITIES.md)
- Architecture & repository layout: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- Known upstream limits & sandbox notes: [docs/KNOWN_ISSUES.md](docs/KNOWN_ISSUES.md)
- Security boundaries, residual risks & disclaimers: [docs/SECURITY.md](docs/SECURITY.md)

> Note: `eda_diagnostics(action="format_validate")` and `eda_cli_lifecycle(action="open")` (when given path arguments) additionally require `host.fs_read_allowlist` and a non-empty `allowedHostDirs`. Because `escape.raw_invoke` and `info.docs` have `cliScope: "shared"`, their tools may still appear in `tools/list` when enabled in `ext` mode, but every invocation is refused with `cli_only_in_ext_mode`. Config files are strictly validated (unknown keys fail startup), HTTP/bridge auth tokens must be at least 16 characters, and some edit/rule tools pass ordered positional `params` tuples directly to upstream EDA APIs (consult `eda_docs(action="api")` or `@jlceda/pro-api-types`).

---

## License

Dual-licensed under `LicenseRef-MITNC-1.0 OR AGPL-3.0-or-later`:

- [LICENSE](LICENSE) — dual-license choice notice
- [LICENSE-MITNC-1.0](LICENSE-MITNC-1.0) — verbatim `MIT + NO CLAUDE License (MITNC-1.0)` (`v1.0`)
- [LICENSE-AGPL-3.0-or-later](LICENSE-AGPL-3.0-or-later) — verbatim GNU AGPL v3.0 or later text

Recipients may elect either license and comply with all terms of the chosen license.

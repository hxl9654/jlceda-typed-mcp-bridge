# `jlceda-typed-mcp`

**中文** | [English](README.en.md)

让 AI 助手安全操作 **嘉立创 EDA 专业版 / EasyEDA Pro（JLCEDA Pro）** 的配套工具：默认只读、按功能分开关、默认禁止自动下单，同时支持官方桌面命令行（`lceda-pro --mcp`）与可视化扩展插件（`.eext`）两种接入方式。

> **🤖 AI 辅助/生成项目声明**：本项目主要由 AI 编程助手生成与重构（包括架构代码、测试用例及部分文档），并辅以自动化检查与有限环境下的实机验证。尽管相关代码已按预期目标进行结构化编写，仍可能包含未发现的逻辑缺陷、边界遗漏或安全隐患，且不代表经过全面的人工代码审计、安全认证或专业电子工程评审。本项目按“现状（AS IS）”提供；在部署至实际环境或接触重要工程数据前，请您自行复核代码并验证其安全性、稳定性与适用性。作者、维护者及 AI 服务提供方均不对因使用或依赖本项目而导致的任何数据丢失、安全漏洞、设计错误或系统问题承担责任。

> **重要免责声明**：本项目按“现状（AS IS）”提供，不附带任何明示或默示的担保，包括但不限于适销性、特定用途适用性、准确性、完整性、持续可用性、安全性及不侵权担保。**本项目不是经过形式化验证的安全沙盒，也不能保证完全防止数据丢失、设计文件损坏、误操作、提示词注入、未授权访问或潜在漏洞。**在将本工具连接至包含重要工程数据、商业机密或生产制造文件的环境之前，请务必做好独立备份、权限隔离与人工复核，并参阅 [安全边界与免责说明](docs/SECURITY.md)。

---

## 目录

- [免责声明与使用前提](#免责声明与使用前提)
- [功能概览](#功能概览)
- [环境要求与安装](#环境要求与安装)
- [快速开始（CLI 适配器）](#快速开始cli-适配器)
- [使用 `.eext` 扩展适配器](#使用-eext-扩展适配器)
- [配置说明](#配置说明)
- [预设与能力开关](#预设与能力开关)
- [已提供的强类型工具（29 个域级工具）](#已提供的强类型工具29-个域级工具)
- [常见问题与故障排查](#常见问题与故障排查)
- [许可证与第三方声明](#许可证与第三方声明)

---

## 免责声明与使用前提

在安装、配置或使用本项目前，请仔细阅读并充分理解以下提示：

1. **非官方项目声明**：`jlceda-typed-mcp` 为独立项目，与嘉立创（JLCPCB / LCSC）、JLCEDA Pro、EasyEDA Pro 及其关联方**不存在**官方隶属、背书、赞助或担保关系。相关名称与商标归各自权利人所有。
2. **不保证设计准确性或可制造性**：原理图/PCB 编辑、网表提取、DRC 与 DFM 检查等输出仍取决于上游客户端版本、文档状态、规则配置及所接入 AI 模型的推理结果。**在打样、贴片、采购或投入生产前，所有设计变更与制造文件均应由具备相应资质的工程师独立复核与确认。**本项目及所接入的 AI 模型不构成专业电子工程建议或制造合格保证。
3. **不构成绝对安全保证**：尽管本项目提供能力开关矩阵、默认拒绝（Fail-Closed）机制、静态调用桩 / 固定分发映射、宿主路径校验及鉴权控制等纵深防御设计，但实际安全性仍高度依赖于您的操作系统配置、账户权限、网络边界、外层网关以及 AI 客户端的审批策略。
4. **上游兼容性**：API 目录基线基于 JLCEDA Pro `4.1.148`（`109` 个命名空间 / `820` 个直接方法）。不同版本的上游客户端可能存在接口差异、参数变动或不可用情况；某些能力（例如精细 DRC、DFM、叠层、飞线查询等）仅在受支持的版本与授权模式中可用。
5. **不确定写入状态（`commitUnknown`）**：对设计文档或文件系统的写操作可能因超时、断线或客户端异常而处于结果未知状态。当返回 `commitUnknown: true` 与 `readbackRequired: true` 时，请**先回读状态并人工核对**，避免盲目重试导致重复创建或覆盖冲突。
6. **数据备份与责任限制**：在启用任何写操作或文件导出能力前，建议先对工程文件进行版本控制或离线备份。在适用法律允许的最大范围内，作者与贡献者不对因使用或无法使用本项目而引发的任何直接、间接、附带、特殊或后果性损失承担责任。
7. **非法律与合规意见**：本文档中的许可证说明、安全建议与配置示例仅供一般参考，不构成法律意见或合规认证。商业部署、数据合规与安全审计需求请咨询相应专业人士。

---

## 功能概览

- **双适配器架构（共享同一权限引擎）**：
  - **官方 CLI 适配器（`--adapter cli`，默认）**：通过 `stdio` 或 HTTP 连接桌面客户端内置的 `lceda-pro --mcp`。
  - **`.eext` 扩展适配器（`--adapter ext`）**：通过强制鉴权的本地回环 WebSocket 桥接插件（`packages/eda-extension`），在编辑器内部执行与服务端一致的 28 开关策略校验；适用于桌面版及部分支持扩展的浏览器版环境。
- **统一权限管控**：Domains 0–7 共 **28 个能力开关** 与 3 个预设（`review`、`standard`、`strict`）。未启用的开关所对应工具不会出现在 `tools/list` 中，直接调用也会被拦截；未知表面默认拒绝并写入未知命中日志。
- **零自由 JS 执行（首批工具）**：首批强类型工具仅接受经 Zod 校验的结构化 JSON 参数，不向用户输入开放自由 `code` 字段；CLI 适配器采用冻结静态字面量调用桩 + `__CLI__.args`，扩展端采用固定方法分发表（零 `eval` / `new Function`）。
- **本地回环与强制鉴权**：独立 HTTP MCP 服务与 `.eext` WebSocket 桥接默认仅允许绑定回环地址（`127.0.0.1`、`::1` 或 `localhost`），且必须配置令牌。
- **脱敏审计日志**：支持 JSONL 格式的审计日志与未知命中日志，尽力对常见敏感字段、`Bearer` 令牌与 URL 查询参数进行脱敏（启发式脱敏不能保证识别所有自定义格式的秘密信息）。

> **重要范围与安全说明**：本工具不提供自动下单工具（`commerce.order` 默认关闭）；可选的自由 JS 逃生口（`eda_raw_invoke` / `escape.raw_invoke`）默认关闭且仅限 CLI 模式，启用时仍须显式传入 `acknowledgeNotASandbox: true` 并通过静态 `js-guard` 检查（**静态检查并非形式化硬沙盒**）。本工具不建议直接暴露于公网；如需远程访问，建议置于负责 TLS、身份认证与人工审批的独立网关之后。

---

## 环境要求与安装

- **Node.js**：`>= 22.12.0`
- **pnpm**：推荐使用与 `package.json` 中 `packageManager` 一致的版本
- **JLCEDA Pro / EasyEDA Pro**：
  - 使用 CLI 适配器时，需安装支持 `--mcp` 的桌面客户端；
  - 使用 `.eext` 扩展适配器时，需在客户端扩展管理器中安装插件并允许外部交互权限。

```powershell
# 安装依赖并构建全部包
pnpm install
pnpm build

# 可选：生成 .eext 扩展安装包
pnpm --filter @jlceda-typed-mcp/eda-extension package
# 可选：生成可与正式版共存的独立自动化冒烟测试包（独立名称/UUID/菜单/存储键）
pnpm --filter @jlceda-typed-mcp/eda-extension package:smoke
```

打包产物位于 `packages/eda-extension/build/jlceda-typed-mcp-bridge_v0.1.1.eext`（冒烟测试包为 `jlceda-typed-mcp-bridge-smoke_v0.1.1.eext`）。

### 免构建使用（GitHub Release 预构建包）

如果不想在本地安装 `pnpm` 或编译源码，可直接前往 [GitHub Releases](https://github.com/hxl9654/jlceda-typed-mcp-bridge/releases/tag/v0.1.1) 下载预构建产物（仅需 **Node.js `>= 22.12.0`**）：

- **MCP 服务端**：`jlceda-typed-mcp-server_v0.1.1.zip`（Windows 推荐）或 `jlceda-typed-mcp-server_v0.1.1.tar.gz`（Linux / macOS 推荐）——无符号链接，已包含运行时依赖、`dist/`、文档与许可证。
- **`.eext` 扩展**：`jlceda-typed-mcp-bridge_v0.1.1.eext`（仅使用 `--adapter ext` 时需要）。
- **校验文件**：`SHA256SUMS.txt`。

下载后建议先校验完整性再解压运行：

```powershell
# PowerShell（Windows）逐个核对哈希，应与 SHA256SUMS.txt 中对应行一致
Get-FileHash .\jlceda-typed-mcp-server_v0.1.1.zip -Algorithm SHA256
Get-FileHash .\jlceda-typed-mcp-bridge_v0.1.1.eext -Algorithm SHA256

# 解压后直接启动（把下面源码示例中的 packages/mcp-server/dist/server.js 替换为 dist/server.js 即可）
Expand-Archive .\jlceda-typed-mcp-server_v0.1.1.zip -DestinationPath .\jlceda-typed-mcp-server
cd .\jlceda-typed-mcp-server\jlceda-typed-mcp-server_v0.1.1
node dist/server.js --transport stdio --preset review --cli-path "C:\Program Files\lceda-pro\lceda-pro.exe"
```

```bash
# Linux / macOS 校验与解压
sha256sum -c --ignore-missing SHA256SUMS.txt
tar -xzf jlceda-typed-mcp-server_v0.1.1.tar.gz
cd jlceda-typed-mcp-server_v0.1.1
node dist/server.js --transport stdio --preset review --cli-mcp-url "http://127.0.0.1:<port>/mcp"
```

---

## 快速开始（CLI 适配器）

> **建议**：首次使用时优先选用只读预设 `--preset review`，确认行为符合预期后再按需启用编辑或写入能力。

### `stdio` 模式（默认，适合本地 MCP 客户端）

```powershell
node packages/mcp-server/dist/server.js `
  --transport stdio `
  --preset review `
  --cli-path "C:\Program Files\lceda-pro\lceda-pro.exe" `
  --allowed-dir "C:\Users\<user>\Documents\LCEDA-Pro" `
  --audit-log "C:\Users\<user>\.jlceda-typed-mcp\audit.jsonl" `
  --unknown-log "C:\Users\<user>\.jlceda-typed-mcp\unknown-hits.jsonl"
```

若官方 `lceda-pro --mcp` 已以 HTTP 模式运行：

```powershell
$env:JLCEDA_CLI_MCP_TOKEN = "<上游 MCP 令牌>"
node packages/mcp-server/dist/server.js `
  --transport stdio `
  --preset review `
  --cli-mcp-url "http://127.0.0.1:<port>/mcp"
```

### 通用 MCP 客户端配置示例（`mcpServers`）

适用于 Cursor、VS Code 等支持标准 `stdio` MCP 的客户端（使用预构建包时将 `args[0]` 指向解压后的 `dist/server.js` 绝对路径即可；如需 `--adapter ext`，可追加 `"--adapter", "ext"` 并在 `env` 中传入 `JLCEDA_EXT_BRIDGE_TOKEN`）：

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
        "JLCEDA_CLI_MCP_TOKEN": "<如使用 --cli-mcp-url 则填写上游令牌，否则可省略>"
      }
    }
  }
}
```

> 请勿将包含真实令牌的客户端配置文件提交至版本控制仓库。

### 回环 Streamable HTTP 模式

```powershell
$env:JLCEDA_TYPED_MCP_TOKEN = "<足够强度的随机令牌>"
node packages/mcp-server/dist/server.js `
  --transport http `
  --host 127.0.0.1 `
  --port 3781 `
  --preset review `
  --cli-path "C:\Program Files\lceda-pro\lceda-pro.exe"
```

客户端请求须携带请求头：`Authorization: Bearer <你的令牌>`。

---

## 使用 `.eext` 扩展适配器

> **桌面版快速提示**：如果你只使用桌面客户端且不需要在编辑器面板里手动管理 28 项双层开关，可直接走上方的 `--adapter cli` 模式——**免装插件、免输口令**（AI 同样只看到强类型工具，看不到任意 JS）。**两种模式互斥**：`--adapter cli` 不会启动 WebSocket 桥接端口（默认 `8765`），处于 CLI 模式时 `.eext` 插件无法连接；网页版（Chrome / Firefox）或需要编辑器内双层开关时请改用 `--adapter ext`。

1. **启动 MCP 服务端（桥接模式）**：

   ```powershell
   $env:JLCEDA_EXT_BRIDGE_TOKEN = "<至少 16 位的随机口令>"
   node packages/mcp-server/dist/server.js `
     --transport stdio `
     --adapter ext `
     --ext-host 127.0.0.1 `
     --ext-port 8765 `
     --preset review
   ```

2. **在 JLCEDA Pro 中安装与连接**：
   - 在扩展管理器中导入 `jlceda-typed-mcp-bridge_v0.1.1.eext`（**必须勾选「允许外部交互」**，**建议勾选「显示在顶部菜单」**，否则菜单会收纳在「高级」下）；
   - 打开顶部菜单 `MCP 桥接 → 设置面板...`（首次安装会自动弹出一次），左侧第 1 步可导出内置转接程序（`package:with-server` 构建）并一键复制完整 AI 接入提示词或 `mcpServers` JSON，左侧第 2 步单独配置并保存本机地址（默认 `ws://127.0.0.1:8765/bridge/ws`），右侧第 3 步单独配置 **权限预设**（默认 `只读` / `review`）与 28 项功能开关；
   - 点击 **`连接 AI 助手`**（或顶部菜单 `连接 AI 助手`），输入与 `JLCEDA_EXT_BRIDGE_TOKEN` 一致的口令（≥ 16 位，**默认仅驻留内存**；如需免重填，可在设置面板显式勾选「记住口令」并通过 3 秒风险确认弹窗，以明文单独存入 `sys_Storage` 的 `jlceda-typed-mcp.saved-token` 键——若当前已连接且已通过校验会立即保存当前会话口令，否则将在下次 `auth_ok` 握手成功后保存；官方未明确账号登录后是否云同步，请勿用于公用电脑，可随时点「清除已保存口令」删除；开启后再按需手动勾选「启动时自动连接」）；如需让 AI 执行写操作或高危操作，**需同时放开服务端 `--preset`/`overrides` 与插件面板第 3 步开关**。
   - **预览接口独立门禁（`allowPreview` / `preview_*`）**：41 个声明于 `@jlceda/pro-api-types` 但未在 `doc.api@4.1.148` 收录的方法统一以 `preview_` 前缀暴露（标记 `[preview]`），默认关闭；需同时开启服务端 `--allow-preview`（或 JSON 配置 `"allowPreview": true`）与对应能力开关（`.eext` 模式下还须在第 3 步勾选「允许预览接口」），否则返回 `preview_disabled`。
   - **网页版兼容性**：已在 Chrome 与 Firefox 的 `https://pro.lceda.cn/editor`（`V4.1.148`）完成连接、绘图与全量制造文件导出实测；Edge 理论兼容（未实机测）；**Safari 不支持**（WebKit 拦截 `https://` → 明文 `ws://127.0.0.1`，macOS 请改用 Chrome / Edge 或桌面客户端）。

3. **`.eext` 模式与浏览器版差异说明**：
   - `[CLI-only]` 开关及命令（如 `lceda-pro.help`、`lceda-pro.discover`、`session.list`、`open`、`stop`、`extension.*`、`escape.ext_invoke`）在 `.eext` 模式下自动停用；
   - **浏览器版限制**：浏览器版环境不提供宿主文件系统 API（`sys_FileSystem`），涉及磁盘读写的调用（如 `eda_export_save`）会被拒绝并返回说明，请改用 `eda_export_read` 获取 Base64 / Blob 数据；
   - 桌面版如需启用 `eda_export_save`，仍须同时开启 `host.fs_write_allowlist` 并配置非空的 `allowedHostDirs`。

---

## 配置说明

配置合并顺序：**默认值 → JSON 配置文件（`--config`）→ 环境变量 → CLI 参数**（注：显式传入 `--cli-mcp-url` 或 `JLCEDA_CLI_MCP_URL` 时会强制将 `adapter.mode` 切换为 `http`；配置文件采用严格校验，未知字段会拒绝启动）。

```json
{
  "preset": "review",
  "allowPreview": false,
  "overrides": {
    "host.fs_write_allowlist": false
  },
  "transport": "stdio",
  "http": {
    "host": "127.0.0.1",
    "port": 3781,
    "path": "/mcp",
    "tokenFile": "C:\\Users\\<user>\\.jlceda-typed-mcp\\http.token"
  },
  "adapter": {
    "type": "cli",
    "mode": "http",
    "mcpUrl": "http://127.0.0.1:<port>/mcp",
    "upstreamTokenFile": "C:\\Users\\<user>\\.jlceda-typed-mcp\\upstream.token",
    "allowNonLoopbackUpstream": false,
    "allowNonUserSessions": false,
    "requestTimeoutMs": 30000,
    "sessionListTtlMs": 60000,
    "extHost": "127.0.0.1",
    "extPort": 8765,
    "extPath": "/bridge/ws",
    "extAllowedOrigins": ["https://pro.lceda.cn"],
    "extTokenFile": "C:\\Users\\<user>\\.jlceda-typed-mcp\\ext.token"
  },
  "allowedHostDirs": [
    "C:\\Users\\<user>\\Documents\\LCEDA-Pro"
  ],
  "auditLogPath": "C:\\Users\\<user>\\.jlceda-typed-mcp\\audit.jsonl",
  "unknownHitLogPath": "C:\\Users\\<user>\\.jlceda-typed-mcp\\unknown-hits.jsonl"
}
```

| CLI 参数 | 环境变量 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `--config <path>` | `JLCEDA_TYPED_MCP_CONFIG` | 无 | JSON 配置文件路径 |
| `--transport <stdio\|http>` | — | `stdio` | MCP 服务端传输模式 |
| `--adapter <cli\|ext>` | — | `cli` | 执行适配器类型 |
| `--preset <review\|standard\|strict>` | — | `standard` | 能力预设 |
| `--allow-preview` | — | `false` | 开启 `preview_*` 预览接口独立门禁（仍须同时开启对应能力开关） |
| `--host <addr>` | — | `127.0.0.1` | HTTP 绑定地址（仅允许回环） |
| `--port <num>` | — | `3781` | HTTP 监听端口 |
| `--ext-host <addr>` | — | `127.0.0.1` | `.eext` WebSocket 桥接绑定地址（仅允许回环） |
| `--ext-port <num>` | — | `8765` | `.eext` WebSocket 桥接端口 |
| `--allowed-dir <dir>` | — | `[]` | 宿主文件白名单根目录（可重复指定；留空时默认拒绝写盘与路径校验） |
| `--audit-log <path>` | — | 无 | 脱敏 JSONL 审计日志路径 |
| `--unknown-log <path>` | — | 无 | 未知表面命中日志路径 |
| `--cli-path <exe>` | `JLCEDA_CLI_PATH` | `lceda-pro` | 官方桌面 CLI 可执行文件路径 |
| `--cli-mcp-url <url>` | `JLCEDA_CLI_MCP_URL` | 无 | 上游 `lceda-pro --mcp http` 地址（默认仅允许回环） |
| — | `JLCEDA_TYPED_MCP_TOKEN` | 无 | HTTP 传输强制鉴权令牌 |
| — | `JLCEDA_CLI_MCP_TOKEN` | 无 | 上游 HTTP MCP 鉴权令牌 |
| — | `JLCEDA_EXT_BRIDGE_TOKEN` | 无 | `.eext` 桥接强制鉴权令牌 |

> **跨主机上游提示**：若上游 `lceda-pro --mcp` 运行在另一台主机，需在配置中显式设置 `"allowNonLoopbackUpstream": true`，并自行负责防火墙、链路保护与访问控制。在明文 `http://` 或未受控网络中启用该选项可能带来凭据或设计数据泄露风险。

---

## 预设与能力开关

| 预设 | 启用开关数 | 包含范围 | 参考场景 |
| --- | --- | --- | --- |
| `review` | 3 | `info.docs`、`info.diagnostics`、`design.read` | 只读评审、网表/DRC/DFM 查询、截图与内存导出 |
| `standard`（默认） | 6 | 上述 3 项 + `design.sch_edit`、`design.pcb_edit`、`design.project_create` | 常规画图与编辑（不含写盘、删除、导入、下单或逃生口） |
| `strict` | 0 | 全部关闭（`tools/list` 返回 `[]`） | 按需逐项显式开启 |

- 完整 28 个开关定义见 [CAPABILITIES.md](docs/CAPABILITIES.md)，架构设计见 [ARCHITECTURE.md](docs/ARCHITECTURE.md)，安全边界见 [SECURITY.md](docs/SECURITY.md)，已实测的上游限制见 [KNOWN_ISSUES.md](docs/KNOWN_ISSUES.md)。
- 配置文件 `overrides` 若包含未知开关 ID，服务会拒绝启动。
- 即使在 `standard` 预设下，若需落盘保存导出文件，仍须显式启用 `host.fs_write_allowlist` 并配置 `allowedHostDirs`。

---

## 已提供的强类型工具（29 个域级工具）

为避免平铺工具数量膨胀挤占 AI 上下文，本服务采用 **「1 个一级工具 = 1 个能力开关 × 业务域 + 判别式 `action`」** 设计：`review` 预设仅暴露 **7** 个一级工具、`standard` 预设仅暴露 **15** 个、全量开启也仅 **29** 个，却覆盖 **546 个** `4.1.148` 常用方法与 **41 个**独立门禁预览接口（`preview_*`，共 **587** 个）。未开启对应开关的工具不会出现在 `tools/list` 中，直接调用也会被拦截；未开启 `allowPreview` 门禁时调用 `preview_*` 返回 `preview_disabled`。

| 能力开关 | 工具名称 | 性质 | 覆盖动作（`action` / `kind`） |
| --- | --- | --- | --- |
| `info.docs` | `eda_docs` | 只读 | `help`、`discover`、`api`、`external`、`format`（仅 CLI 模式） |
| `info.diagnostics` | `eda_diagnostics` | 只读 | `sessions`、`doctor`、`mode_query`、`functions`、`format_validate`（需同时开启 `host.fs_read_allowlist` 并配置 `allowedHostDirs`）、`log_find`、`log_sort` |
| `design.read` | `eda_project_read` | 只读 | `project`/`boards`/`schematics`/`schematic_pages`/`pcbs`/`panels`/`workspaces`/`current_workspace`/`current_document`/`env`/`unit_convert` |
| `design.read` | `eda_sch_read` | 只读 | 图元、`selected`、`page_info`、`netlist`、`drc_check`、`component_pins`、`component_props`、`component_ids`、`overlaps` |
| `design.read` | `eda_pcb_read` | 只读 | 图元/层/叠层/`selected`/`netlist`/网络全集（长度/颜色/成员）/DRC 检查与规则/网络类/差分对/等长组/PadPair/DFM/飞线/自动任务状态与日志/区域图元查询 |
| `design.read` | `eda_lib_read` | 只读 | 库列表、8 类检索，以及符号/封装 `get`/`source`/`geometry`/`render`（Base64） |
| `design.read` | `eda_export_read` | 只读 | `screenshot` 及制造/工程/库文件等多类内存导出（含 `preview_*`） |
| `design.sch_edit` | `eda_sch_edit` | 写 | 12 类图元与器件 `create`/`modify`/单图元 `delete`（`attribute` 仅支持 `modify`）、`create_component`、`create_net_label`、`create_net_flag`、`create_net_port`、`create_short_circuit_flag`、`save` |
| `design.pcb_edit` | `eda_pcb_primitive` | 写 | 15 类 PCB 图元 `create`/`modify`/单图元 `delete`（含 `component`/`pour`/`dimension`/`image`/`object` 等；`poured` 仅支持 `delete`，`attribute` 仅支持 `modify`/`delete`） |
| `design.pcb_edit` | `eda_pcb_layer` | 写 | 图层 `add_custom`/`modify`/`lock`/`unlock`/`set_visible`/`set_invisible` |
| `design.pcb_edit` | `eda_pcb_drc_edit` | 写 | 网络类、差分对、等长组、PadPair 组及 DRC 规则创建/修改/保存（不含 `delete*`/`remove*`） |
| `design.pcb_edit` | `eda_pcb_doc_edit` | 写 | 命令组事务（`begin`/`commit`/`rollback`/`undo`/`redo`）、网络色/高亮/选择、自动任务/扇出启停取消、`save` |
| `design.project_create` | `eda_project_create` | 写 | 创建工程、目录、板子、原理图、页面、PCB、拼板 |
| `design.project_create` | `eda_editor_open` | 视图 | 打开文档、库文档、2D/3D PCB 预览 |
| `design.project_create` | `eda_lib_create` | 写 | 创建符号、封装、器件库条目 |
| `design.sch_delete` | `eda_sch_delete` | 高危写 | 删除原理图或原理图页面（默认关闭） |
| `design.pcb_delete` | `eda_pcb_delete` | 高危写 | 删除 PCB/拼板、清空布线、删层、删除/移除 DRC 规则与各类网络组（默认关闭） |
| `design.lib_delete` | `eda_lib_delete` | 高危写 | 删除符号、封装、器件或分类（默认关闭） |
| `design.project_delete` | `eda_project_delete` | 高危写 | 删除工程、目录或板子（默认关闭） |
| `design.project_manage` | `eda_project_manage` | 高危写 | 复制/移动工程、协作模式、切换工作区（默认关闭） |
| `design.source_import` | `eda_source_import` | 高危写 | 设置网表或导入 SCH/PCB 变更（默认关闭） |
| `design.bom_template` | `eda_bom_template_delete` | 高危写 | 删除 BOM 模板（默认关闭） |
| `design.session_destroy` | `eda_document_close` | 高危写 | 关闭打开的文档标签页（默认关闭） |
| `host.fs_read_allowlist` | `eda_fs_read` | 读 | 白名单目录内枚举/存在性/读取（正斜杠规范化；拒绝敏感目录与敏感 dotfiles）及路径查询（`documents_path`/`eda_path`/`libraries_paths`/`projects_paths` 会返回宿主路径信息，默认关闭） |
| `host.fs_write_allowlist` | `eda_export_save` | 写 | 经路径、敏感父目录与后缀校验后写入 `allowedHostDirs` 目录内（正斜杠目录 URI，单次载荷上限 10 MiB；支持 `action="mkdir"` 创建白名单内目录，默认关闭） |
| `host.account_env_logs` | `eda_account_env` | 写（含只读查询） | 查询 `auth.status`（脱敏）/用户信息（需 user 会话）或清空日志（默认关闭） |
| `ui.dialogs` | `eda_ui_notify` | 写（UI 交互） | 显示 Toast 提示或信息框（剥离控制/双向字符，需 user 会话，默认关闭） |
| `escape.cli_lifecycle` | `eda_cli_lifecycle` | 高危 | CLI 生命周期控制：`open`（含路径参数时另需 `host.fs_read_allowlist` 与白名单校验）/`mode_switch`（枚举校验，且用户 GUI 会话被上游锁定时返回 `MODE_SWITCH_LOCKED`）/`activate`/`stop`（默认关闭，仅 CLI） |
| `escape.raw_invoke` | `eda_raw_invoke` | 逃生口 | 可选自由 JS 通道，配套静态 `js-guard`（非硬沙盒；默认关闭，仅 CLI，需 `acknowledgeNotASandbox: true`） |

> 注：部分编辑/规则类工具使用有序位置数组 `params`（`JsonVal[]`）透传至上游 EDA API，参数顺序需以 `eda_docs(action="api")` 或 `@jlceda/pro-api-types` 签名为准。

---

## 常见问题与故障排查

1. **HTTP 或 `.eext` 桥接拒绝启动**  
   这两种服务均强制仅绑定回环地址且必须配置令牌，请检查 `--host`/`--ext-host` 与对应环境变量（`JLCEDA_TYPED_MCP_TOKEN` / `JLCEDA_EXT_BRIDGE_TOKEN`）。
2. **`eda_export_save` 报 `empty_allowed_dirs` 或 `path_denied`**  
   请确认已配置合法的 `allowedHostDirs`，且目标文件名不含路径分隔符、`:`、`~`、通配符、Windows 保留设备名或高危脚本/可执行后缀，并且路径未通过符号链接或 Junction 指向白名单之外。
3. **写操作返回 `session_not_user`（CLI 模式）**  
   为降低误操作非用户窗口的风险，默认强制校验目标会话存在且 `origin === "user"`。请先通过 `eda_diagnostics(action="sessions")` 核对目标会话 ID；仅在充分评估风险后才考虑修改 `allowNonUserSessions`。
4. **写操作返回 `commitUnknown: true`**  
   表明请求在执行期间超时或断开连接，系统无法确定变更是否已提交。请先通过只读工具回读状态并人工核对，避免重复写入。
5. **`.html` / `.htm` / `.svg` 返回 `reviewRequired: true`**  
   这类文件在部分查看器中可能存在主动内容风险，标记仅作提醒，工具本身不对文件内容执行安全清洗。建议结合隔离环境或无脚本查看器核查。
6. **`.eext` 浏览器版无法保存文件到本地路径**  
   浏览器版不具备 `sys_FileSystem` 接口，请改用 `eda_export_read` 获取内存 Base64 / Blob 数据并由外层应用按需保存。
7. **`.eext` 插件点击连接一直连不上**  
   请确认转接程序是以 `--adapter ext` 启动，且地址、端口（默认 `8765`）与口令一致；**`--adapter cli` 模式不会监听 WebSocket 桥接端口**，与 `.eext` 插件互斥，CLI 模式下插件一定无法连接。

---

## 许可证与第三方声明

本项目采用 SPDX 双许可：`LicenseRef-MITNC-1.0 OR AGPL-3.0-or-later`。

- [LICENSE](LICENSE)：双许可说明及 `OR` 任选语义概述。
- [LICENSE-MITNC-1.0](LICENSE-MITNC-1.0)：`MIT + NO CLAUDE License (MITNC-1.0)` 原文（`v1.0`）。
- [LICENSE-AGPL-3.0-or-later](LICENSE-AGPL-3.0-or-later)：GNU Affero General Public License v3.0 或更高版本原文。

接收方可在二者之中任选其一并完整遵守相应条款。本节说明仅供参考，具体权利与义务以许可证原文及专业法律意见为准。

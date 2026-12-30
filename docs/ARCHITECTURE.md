# 架构与设计说明

> **免责声明**：本文档描述 `jlceda-typed-mcp` 的软件架构与设计取舍，仅供技术参考，不构成安全性、合规性或适用性担保。相关风险边界请参阅 [SECURITY.md](SECURITY.md)。

---

## 1. 定位与差异化

`jlceda-typed-mcp` 是面向 **JLCEDA Pro / EasyEDA Pro** 的强类型、能力门控 MCP 工具链，提供两种可互换的执行适配器：

1. **官方 CLI MCP 适配器（`packages/mcp-server` → `CliAdapter`）**：连接桌面客户端内置 `lceda-pro --mcp`（`stdio` 或 HTTP），无需安装编辑器内插件。
2. **`.eext` 扩展适配器（`packages/eda-extension` + `ExtAdapter`）**：通过强制首帧鉴权的本地回环 WebSocket 桥接在编辑器内直接调用类型化接口，同时执行相同的 28 开关策略校验。

### 与同类项目的公开对比参考（截至 2026-12，仅供参考）

| 项目 | 许可 / 来源 | 架构与工具形态 | 权限模型（公开信息） | 本项目侧重点 |
| --- | --- | --- | --- | --- |
| `hs150521/JLCEDA-MCP-Community` | `Apache-2.0` (`v2.4.0`) | Node STDIO ↔ WS `127.0.0.1:8765` ↔ `.eext`；58 工具 | 可选令牌（默认无鉴权）；`api_invoke` 仅拦截原型键 | 统一 28 开关威胁域门控 + 官方 CLI 双适配器 |
| `lyq11/yuanlitu-mcp-service-public` | 闭源二进制 (`v0.1.35`) | Windows `.exe` ↔ WS ↔ `.eext`；仅原理图 | README 声明白名单 RPC（二进制未审计） | 开源/源可用、跨平台源码、覆盖原理图/PCB/库/工程 |
| `easyeda/eext-run-api-gateway` | `Apache-2.0` (`v2.1.1`) | `bridge.mjs` ↔ `.eext`；13 工具 | 令牌 + `autoPair`；README 明确不做审批/权限控制 | 默认拒绝 + 强类型 Schema + 路径/扩展名校验 |
| `yuki-z1/pinbridge-eda` | `MIT` (`v0.3.1`) | Python 离线 `.eprj3`/`.epro2` 分析 + `.eext` | 只读分析与输出目录隔离 | 与本工具互补（离线网表/固件核验） |

> 注：上述第三方项目的版本、许可与功能描述基于整理时的公开资料，可能已随后续发布发生变化，请以各自官方仓库为准。

---

## 2. 仓库结构（TypeScript Monorepo）

```text
jlceda-typed-mcp/
├── .github/workflows/
│   └── ci.yml                      # CI：build / typecheck / lint / catalog:check / test / .eext 打包
├── docs/
│   ├── ARCHITECTURE.md             # 本文档
│   ├── CAPABILITIES.md             # 28 开关完整矩阵、Presets 与官方表面清单
│   ├── KNOWN_ISSUES.md             # 已实测的上游限制与沙盒环境注意事项
│   └── SECURITY.md                 # 安全边界、残余风险与免责声明
├── packages/
│   ├── core/                       # 浏览器安全策略核心 + Node 目录与路径守卫 + 共享 Schema
│   │   ├── data/
│   │   │   └── eda-api-catalog.json
│   │   └── src/
│   │       ├── capabilities.ts     # 28 开关与 3 预设唯一事实源（无 Node 依赖）
│   │       ├── catalog-engine.ts   # 纯逻辑互斥分类引擎（无 Node 依赖）
│   │       ├── catalog.ts          # Node 目录加载封装
│   │       ├── browser.ts          # 浏览器 / .eext 专用入口
│   │       ├── filename-guard.ts   # 浏览器安全文件名、扩展名、载荷上限、dotfile 与路径语法守卫
│   │       ├── json-guard.ts       # 浏览器安全 JSON 深度/键数/节点预算/原型键校验
│   │       ├── path-guard.ts       # 宿主路径、悬空/越界符号链接、解析后复检与后缀校验
│   │       ├── js-guard.ts         # 可选 escape.raw_invoke 静态纵深防御（非硬沙盒）
│   │       └── schemas/index.ts    # 共享 Zod Schema 与错误/不确定状态信封
│   ├── mcp-server/                 # 独立 MCP Server（stdio + 回环 Streamable HTTP）
│   │   └── src/
│   │       ├── adapters/
│   │       │   ├── adapter.ts      # 统一 EdaAdapter 接口
│   │       │   ├── stubs.ts        # 冻结静态字面量 JS 调用桩表
│   │       │   ├── cli-adapter.ts  # 官方 lceda-pro --mcp 适配器
│   │       │   └── ext-adapter.ts  # .eext 回环 WebSocket 桥接适配器
│   │       ├── tools/              # 按能力域组织的强类型工具注册
│   │       ├── audit.ts            # 脱敏 JSONL 审计与未知命中日志
│   │       ├── config.ts           # 配置加载与强制安全约束
│   │       └── server.ts           # stdio / HTTP 服务入口
│   └── eda-extension/              # 可打包为 .eext 的编辑器扩展
│       ├── extension.json
│       ├── scripts/package-eext.ts
│       └── src/
│           ├── dispatcher.ts       # 编辑器内 28 开关校验与固定分发表（零 eval）
│           └── index.ts            # 扩展菜单、WS 连接与可选 sys_ExternalApi 注册
├── scripts/
│   ├── README.md                   # 脚本说明
│   ├── generate-catalog.ts         # doc.api 归一化、签名提取与漂移校验
│   ├── live-smoke.mjs              # 29 工具 CLI 适配器实机冒烟脚本
│   ├── live-ext-ws-smoke.mjs       # .eext 回环 WS 桥接实机冒烟脚本
│   └── start-http.ps1              # 回环 HTTP 服务启动脚本
├── LICENSE
├── LICENSE-MITNC-1.0
├── LICENSE-AGPL-3.0-or-later
└── README.md
```

---

## 3. 数据流与边界分层

```mermaid
flowchart LR
    Client["MCP 客户端 / 外层代理"] -->|"stdio 或回环 HTTP + Bearer"| Server["packages/mcp-server"]
    Server --> Core["@jlceda-typed-mcp/core 策略引擎"]
    Server --> Tools["强类型工具（禁用项不暴露）"]
    Tools --> Cli["CliAdapter（静态桩 + __CLI__.args + origin 校验）"]
    Tools --> Ext["ExtAdapter（回环 WS + 首帧鉴权）"]
    Cli --> LCEDA["lceda-pro --mcp"]
    Ext --> Eext["packages/eda-extension（编辑器内二次门控）"]
    Eext --> EDA["eda.* API"]
    Server --> Audit["脱敏 JSONL / 未知命中日志"]
```

- **外层网关组合**：当需要将服务暴露至远程环境时，建议在前端部署独立代理层以承接 OAuth 2.1、TLS、反向隧道、人工审批 Web UI 及 `.html`/`.htm`/`.svg` 多模型内容审查。
- **可选 `escape.raw_invoke` 与 `js-guard.ts`**：用于覆盖极少数尚未强类型封装的实例方法场景；即使显式启用，也必须同时传入确认参数并通过 `js-guard.ts` 静态检查。**静态 JS 检查并非形式化强沙盒**，默认始终关闭。

---

## 4. 已实测的上游兼容性与运行约束（`JLCEDA Pro 4.1.148`）

以下行为已在实机验证（仅供参考，上游版本升级后可能变化）：

- **宿主路径分隔符**：`sys_FileSystem` 在 Windows 下传入反斜杠 `\` 会静默返回 `false`；工具层已统一规范化为正斜杠 `/`（目录末尾补 `/`）。
- **PCB 多边形图元参数**：`pcb_PrimitiveFill/Polyline/Region.create` 不接受纯 JSON 数组；`stubs.ts` 与 `dispatcher.ts` 已自动通过 `pcb_MathPolygon.createPolygon` 还原实例。
- **板子删除顺序**：`dmt_Board.deleteBoard` 须在 `deletePcb` / `deleteSchematic` 之前调用，否则上游返回 `false`。
- **运行模式限制**：
  - 无切换运行模式的 `eda.*` API；仅 CLI `mode.switch` 支持按会话切换，且 GUI 用户窗口被锁定（`MODE_SWITCH_LOCKED`）。
  - `sys_FileSystem.getProjectsPaths` 仅在 `HALF_OFFLINE` / `OFFLINE` 可用；`getLibrariesPaths` 仅在 `OFFLINE` 可用。
  - 标为 `@internal` 的 `dmt_Project` 6 个方法（`deleteProject`、`copyProject`、`moveProject`、`modifyProjectCollaborationMode`、`modifyProjectFriendlyName`、`modifyProjectDescription`）在公版 `ONLINE`、`HALF_OFFLINE`、`OFFLINE` 及双协作团队间均返回 `false`/`undefined`。
- **DFM 与 `doc.external`**：`pcb_Dfm.checkDfm` / `getDfmRules` 仅私有化企业构建可用（公版返回 `NOT_PRIVATE`）；`doc.external` 在 `4.1.148` 即使通过 `sys_ExternalApi.register` 注册后仍返回 `COMMAND_SPACE_NOT_READY`。
- **大板导出与预览限制**：复杂 PCB 调用 `pcb_ManufactureData.get3DFile` 可能触发上游 8 MB `RESULT_TOO_LARGE`；`openPcb3DPreview` 在大板上可能超出默认请求超时预算。
- 已知上游限制与沙盒隔离注意事项请参阅 [KNOWN_ISSUES.md](KNOWN_ISSUES.md)。
- **双会话场景**：同时存在用户窗口与无头 CLI 会话时，调用读写工具建议显式传入 `session`（源自 `eda_diagnostics(action="sessions")`）。

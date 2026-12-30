# 能力开关矩阵与官方表面清单

> 本文档记录 `jlceda-typed-mcp` 的统一能力模型、Presets 预设、官方表面清点基线以及工程安全不变量。所有运行时判定均以 `packages/core/src/capabilities.ts`、`packages/core/src/catalog-engine.ts` 与 `packages/core/data/eda-api-catalog.json` 为唯一事实源。
>
> **说明**：以下接口分类基于 JLCEDA Pro `4.1.148` 导出目录整理，仅供技术参考；上游版本更新后可能出现新增、变更或废弃方法，请务必结合自动化矩阵测试复核。

---

## 1. 官方三层表面清点（`JLCEDA Pro 4.1.148`）

1. **Layer 1 — 官方 MCP 元工具（3 个）**：
   - `lceda-pro.help`（只读命令树与输入 Schema）→ `info.docs`
   - `lceda-pro.discover`（只读关键词检索命令）→ `info.docs`
   - `lceda-pro.call`（唯一执行入口，按 Layer 2 `path` 二次分类，绝不绕过）
2. **Layer 2 — 官方 CLI 子命令路径（19 条）**：
   - 只读（9）：`doctor`、`session.list`、`auth.status`、`mode.query`、`functions`、`doc.api`、`doc.external`、`doc.format`、`format.validate`
   - 生命周期/会话（6）：`activate`、`open`、`stop`、`mode.switch`、`session.close`、`session.abort`
   - 扩展管理（3）：`extension.install`、`extension.uninstall`、`extension.set-status`
   - 执行（1）：`invoke`
3. **Layer 3 — `invoke` 内部表面**：
   - **`eda.*` 静态服务 API**：**109 个命名空间 / 820 个直接方法**（`dmt`: 11/93、`lib`: 10/78、`pcb`: 27/294、`pnl`: 1/1、`sch`: 30/162、`sys`: 30/192）。
   - **实例方法说明**：官方 `doc.api` 仅列出顶层静态服务方法；类型包中额外存在返回对象/图元上的实例方法（如 `getState_*`、`setState_*`、`done()`、`delete()`）。
   - **其他扩展（`extUuid != "eda"`）**：通过 `sys_ExternalApi.register` 暴露的内置或第三方扩展函数 → `escape.ext_invoke`。
   - **宿主 JS 运行时全局对象**：如 `globalThis`、`electronAPI`、`require`、`process`、`fetch`、`WebSocket`、`XMLHttpRequest`、`document.cookie`、`localStorage`、`indexedDB`、`eval`、`Function` 等（仅可能在显式启用 `escape.raw_invoke` 时被触及）。

---

## 2. 预设（Presets）

| 预设 | 启用开关 | 数量 | 适用参考场景 |
| --- | --- | --- | --- |
| `review` | `info.docs`、`info.diagnostics`、`design.read` | 3 | 只读设计评审、网表/DRC/DFM 查询、截图与内存导出 |
| `standard`（默认） | Domains 0–2（`info.docs`、`info.diagnostics`、`design.read`、`design.sch_edit`、`design.pcb_edit`、`design.project_create`） | 6 | 常规原理图/PCB 编辑与工程创建（不含写盘、删除、导入、下单与逃生口） |
| `strict` | 无（全部关闭，`tools/list` 返回 `[]`） | 0 | 显式逐项放权 |

---

## 3. 完整开关矩阵（Domains 0–7，共 28 个开关）

设计不变量：
- 每一项 Layer 1 元工具、Layer 2 CLI 路径、Layer 3 `eda.<ns>.<method>`、跨扩展调用与自由 JS 逃生口均映射至**唯一**开关 ID。
- 未知命名空间、未知方法、未知 CLI 子命令及原型链键名（`__proto__`、`prototype`、`constructor`）默认 **Fail-Closed 拒绝**并记录未知命中日志。
- 开关为 `false` 时，对应工具从 `tools/list` 省略，直接调用亦在触碰适配器前被拦截。
- 纯 `[CLI-only]` 开关与表面在 `.eext` 适配器模式下自动停用。

### Domain 0 — 只读信息与诊断
| 开关 ID | 默认 | 作用域 | 覆盖范围 |
| --- | --- | --- | --- |
| `info.docs` | `true` | `shared` | `lceda-pro.help`、`lceda-pro.discover`、`doc.api`、`doc.external`、`doc.format`、`sys_Help.help` |
| `info.diagnostics` | `true` | `shared` | `doctor`、`session.list`、`mode.query`、`functions`、`format.validate`（在 `eda_diagnostics` 中还需同时开启 `host.fs_read_allowlist` 并配置 `allowedHostDirs`）、`sys_Log.find`、`sys_Log.sort`（不含账户登录态） |

### Domain 1 — 设计读取与检视
| 开关 ID | 默认 | 作用域 | 覆盖范围 |
| --- | --- | --- | --- |
| `design.read` | `true` | `shared` | `dmt_*`、`lib_*`、`sch_*`、`pcb_*` 的只读查询、网表、DRC/DFM（注：`pcb_Dfm.checkDfm` / `getDfmRules` 仅私有化企业构建可用，公版返回 `NOT_PRIVATE`）、截图、高亮/缩放、**内存** `get*File` 导出（写盘需另开 `host.fs_write_allowlist`），以及 `sys_Math`、`sys_Unit`、`sys_Tool`、`sys_FormatConversion`、非敏感 `sys_Environment`/`sys_FileManager`/`sys_I18n` 读取 |

### Domain 2 — 常规设计编辑
| 开关 ID | 默认 | 作用域 | 覆盖范围 |
| --- | --- | --- | --- |
| `design.sch_edit` | `true` | `shared` | `sch_Primitive*` 增改与单图元删除、`sch_Source*`（不含 `addCbbCircuitFromFile`/`addCbbSymbolFromFile`）、`sch_Document.save`/`autoLayout`/`autoRouting`、`sch_SimulationEngine.pushData`、`sch_Utils` |
| `design.pcb_edit` | `true` | `shared` | `pcb_Primitive*` 增改与单图元删除、`pcb_Layer` 增改锁显隐（不含 `removeLayer`）、`pcb_Drc` 规则增改保存（不含 `delete*`/`remove*`）、`pcb_Document` 编辑与保存（不含 `clearRouting`/`import*`）、`pcb_3DPreview`、`pcb_RayTracerEngine`（不含 `importPackage`）、`pnl_Document.save`、`pcb_Net.setNetColor` |
| `design.project_create` | `true` | `shared` | 创建/重命名工程、目录、板子、原理图、页面、PCB、拼板与库条目；打开文档/预览/分屏（不含删除、`updateDocumentSource`、`registerExtendLibrary`） |

### Domain 3 — 高危破坏与覆盖操作
| 开关 ID | 默认 | 作用域 | 覆盖范围 |
| --- | --- | --- | --- |
| `design.sch_delete` | `false` | `shared` | `dmt_Schematic.deleteSchematic`、`deleteSchematicPage` |
| `design.pcb_delete` | `false` | `shared` | `dmt_Pcb.deletePcb`、`dmt_Panel.deletePanel`、`pcb_Document.clearRouting`、`pcb_Layer.removeLayer`、`pcb_Drc.delete*`/`remove*`（8 个） |
| `design.lib_delete` | `false` | `shared` | `lib_*.delete`、`lib_Classification.deleteByIndex`/`deleteByUuid` 以及实测补充方法 `lib_Classification.deleteClassification` |
| `design.project_delete` | `false` | `shared` | `dmt_Project.deleteProject`、`dmt_Folder.deleteFolder`、`dmt_Board.deleteBoard` |
| `design.project_manage` | `false` | `shared` | 工程/目录复制移动、协作模式、切换工作区、`sys_Environment.setKeepProjectHasOnlyOneBoard` |
| `design.source_import` | `false` | `shared` | 覆写源码、导入库/工程/网表/变更/自动布局布线/DXF/PDF 配置/光追包/CBB 文件 |
| `design.bom_template` | `false` | `shared` | `pcb_ManufactureData`/`sch_ManufactureData` 的 `uploadBomTemplateFile`、`deleteBomTemplate` |
| `design.session_destroy` | `false` | `mixed` | `[CLI-only]` `session.close`、`session.abort`；以及 `dmt_EditorControl.closeDocument` |

### Domain 4 — 商业下单
| 开关 ID | 默认 | 作用域 | 覆盖范围 |
| --- | --- | --- | --- |
| `commerce.order` | `false` | `shared` | 全部 **13 个**下单及下单 URL 方法（`sch_ManufactureData` 4 个、`pcb_ManufactureData` 9 个） |

### Domain 5 — 宿主机文件系统、账户与环境
| 开关 ID | 默认 | 作用域 | 覆盖范围 |
| --- | --- | --- | --- |
| `host.fs_read_allowlist` | `false` | `shared` | `sys_FileSystem` 白名单目录内枚举/读取与路径查询（7 个方法） |
| `host.fs_write_allowlist` | `false` | `shared` | `sys_FileSystem.createDirectoryInFileSystem`、`saveFileToFileSystem`（严格限制在 `allowedHostDirs` 内） |
| `host.fs_dialog` | `false` | `shared` | 原生文件/目录选择及保存对话框（4 个方法） |
| `host.fs_outside` | `false` | `shared` | 白名单外读写及 `sys_FileSystem.deleteFileInFileSystem` |
| `host.account_env_logs` | `false` | `mixed` | `[CLI-only]` `auth.status`；`sys_Environment.getUserInfo`、`sys_Log.add`/`export`/`clear`、`sys_Setting.restoreDefault` |

### Domain 6 — 编辑器 UI、事件与扩展
| 开关 ID | 默认 | 作用域 | 覆盖范围 |
| --- | --- | --- | --- |
| `ui.dialogs` | `false` | `shared` | 弹窗、消息框、Toast、进度条、面板控制 |
| `ui.editor_hooks` | `false` | `shared` | 菜单、快捷键、字体、多语言导入与监听、存储、消息总线、事件、定时器 |
| `ui.extensions` | `false` | `mixed` | `[CLI-only]` `extension.install`/`uninstall`/`set-status`；`lib_LibrariesList.registerExtendLibrary`、`sys_FileSystem.getExtensionFile` |

### Domain 7 — 逃生口
| 开关 ID | 默认 | 作用域 | 覆盖范围 |
| --- | --- | --- | --- |
| `escape.network` | `false` | `shared` | `sys_ClientUrl`、`sys_WebSocket`、`sys_Window`、`sys_IFrame`、`sys_ExternalApi`、`createObjectURL`、`revokeObjectURL` |
| `escape.ui_script` | `false` | `shared` | `sys_Dialog.createDesignPortal`、`insertScriptToDialog` |
| `escape.cli_lifecycle` | `false` | `cli-only` | `[CLI-only]` `open`、`mode.switch`、`activate`、`stop` |
| `escape.ext_invoke` | `false` | `cli-only` | `[CLI-only]` `invoke` 且 `extUuid != "eda"` |
| `escape.raw_invoke` | `false` | `shared` | 可选自由 JS 通道（配套静态 `js-guard` 纵深防御，**非硬沙盒**；默认关闭且需显式确认参数；当前实现仅限 CLI 适配器，`.eext` 模式恒拒绝） |

---

## 4. 核心工程与安全不变量

1. **零自由 JS 字符串拼接**：强类型工具仅经 `__CLI__.args`（或扩展端直接函数参数）传递已校验 JSON，禁止拼接进 JS 源码。
2. **Fail-Closed 会话目标校验（CLI 适配器）**：写操作与会话敏感操作先经 `session.list` 校验目标会话存在且 `origin === "user"`；`allowNonUserSessions` 默认关闭（`false`），仅在显式开启时允许对 `origin="cli"` 会话执行写操作。
3. **严格宿主路径校验**：拒绝 `..`、UNC/设备路径、盘符相对路径、NTFS ADS、8.3 短名、通配符/控制字符、保留设备名、前缀混淆、符号链接/Junction 逃逸及高危后缀。
4. **回环默认 + 强制鉴权**：HTTP MCP 与 `.eext` WebSocket 桥接默认仅绑定回环地址，强制令牌校验并脱敏日志。
5. **类型化 `commitUnknown` 语义**：写操作超时或断线时显式返回 `commitUnknown: true` 与 `readbackRequired: true`，避免盲目重试。
6. **外层网关可组合性**：本核心专注于 EDA 强类型化与能力门控；OAuth 2.1、公网 TLS、反向隧道、AI 内容审查、人工审批 Web UI 等交由外层网关承担。

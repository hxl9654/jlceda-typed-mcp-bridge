# 更新日志

本文件记录 `AI 助手桥接 (jlceda-typed-mcp)` 扩展的版本更新。

## [0.1.2] - 2026-12-31

### 变更
- **满足扩展市场审核要求**：移除 `extension.json` 中的 `images.banner` 并删除横幅图片（避免横幅底图与扩展名文字颜色冲突）；修改 `publisher` 元数据（不包含官方标识）。
- **版本对齐与隔离测试构建**：全仓库版本号对齐至 `0.1.2`，并包含独立的 `manual` 人工测试版构建配置（`package:manual`）。

## [0.1.1] - 2026-12-31

### 新增
- **可选「记住连接口令」与「启动时自动连接」（均默认关闭）**：设置面板第 2 步新增默认关闭的「记住口令（明文，仅限个人电脑）」开关（须经 **3 秒倒计时风险确认弹窗**，口令单独存放在 `sys_Storage` 独立键 `jlceda-typed-mcp.saved-token`；若当前已连接且已通过校验则立即保存当前会话口令，否则仅在下次 `auth_ok` 握手成功后串行写入，永不持久化未校验口令，永不通过 `get_state` / `showBridgeStatus` 泄露）、独立的「启动时自动连接」开关（需在开启记住口令后手动勾选，启动后随机抖动延迟并避让已连接的兄弟扩展上下文，失败静默不弹窗）及「清除已保存口令」按钮；「断开连接」仅断会话清内存、保留已记住口令。
- **强化桌面版 CLI 分流引导**：在扩展描述、设置面板第 1 步提示条与中英文文档中明确标注「只用桌面版可免装本插件、无需口令，直接走 `--adapter cli`」，并完整说明 `sys_Storage` 明文保存及云同步不确定风险。
- **补齐 PCB 器件移动/放置接口**：在 `stubs.ts`、`dispatcher.ts` 与 `eda_pcb_primitive`（`kind: "component"`）中补齐 `pcb_PrimitiveComponent.create`、`modify`、`delete`（归属 `design.pcb_edit`），并在 `eda_source_import` / `eda_project_manage` 描述中显式标注 `importChanges` 与 `toggleToWorkspace`。
- **全量补齐高价值强类型 API 缺口并加装防漏校验**：在保持 29 个合并工具不变的前提下，拆分 `stubs-helpers.ts`/`stubs-extra.ts` 与 `dispatcher-helpers.ts`/`dispatcher-extra.ts`，补齐两批高频读写、导出、比对与编辑接口（覆盖全部 1–6 类可安全暴露项：PCB 覆铜/层数/板型/原点/飞线/自动布局布线/`Poured`/`Attribute`/`Dimension`/`Image`/`Object`/`pnl_Document.save`、PCB/SCH 图元读写对称、`getPrimitivesBBox`、`waitForReady`、`waitForAllDocsConsistent`、`getElementsInRegion`、`renderRegion`、`lib_Device.get`/`batchSearchDevices`/`searchByProperties`、`sch_PrimitiveAttribute.createNetLabel`、制造/归档/工程源文件导出 `getExportDocumentFile`/`getManufactureData`/`getInteractiveBomFile`/`getDsnFile`/`get3DShellFile`/`.epro`/`.elibz`、官方 `sys_Tool.*Comparison`、选择/缩放/标记/坐标换算/3D 相机/环境与单位、安全 `sch_Source*`/CBB 操作，以及受白名单与敏感路径双重约束（含 `resolvedPath` 软链接防护）的 `eda_export_save(action="mkdir")`），并在 `catalog-tools-consistency.test.ts` 新增图元读写对称性与死 stub 校验。
- **新增 Preview 预览接口隔离层与独立门禁（`allowPreview` + `preview_*`）**：新增 `preview-methods.ts` / `stubs-preview.ts` / `dispatcher-preview.ts`，收录 41 个 `@jlceda/pro-api-types` 有声明但 `doc.api@4.1.148` 未收录的高价值方法（`sch_Net`、`sch_SourceDrc`、`sch_SourceNet`、`sch_SourceNetlist`、`sch_PrimitiveGenericPort`、`dmt_Source{Board,Pcb,Project,Schematic}`、`sys_DeviceStandardization`、`pnl_{Drc,Layer,ManufactureData,Primitive}`），统一以 `preview_*` 前缀和 `[preview]` 描述标注；**默认关闭独立 `allowPreview` 门禁**（服务端配置 `allowPreview: true` / `--allow-preview`，扩展端第 3 步独立开关「允许预览接口」），须与对应能力开关**同时开启（AND）**才允许调用，否则返回 `preview_disabled`。
- **README 补齐 3 张高清功能演示截图**：在 `packages/eda-extension/images/` 新增 `demo-settings.png`、`demo-safety-modals.png` 与 `demo-ai-workflow.png` 并嵌入 `README.md`，同时补充 `involved_teams`/`version_gte`/`pcb_ibom` 上游行为说明。

### 安全与稳定性修复
- **口令持久化与设置面板竞态加固**：`auth_ok` 写入已记住口令改为进入 `runSerializedConfigWrite` 并二次校验连接代次与 `rememberToken`，防止覆盖 `clear_saved_token`；`set_token_options` 不再持久化未校验的输入口令（仅在已连接时保存当前会话口令）；回滚与部分失败返回最新 `state`；禁用 `rememberToken` 时清理空闲内存口令；补充残留口令提示；手动连接/断开或收到对端 `disconnect` 时取消待触发的 `autoConnectTimer`；修复 `allowPreviewToggle` 代次竞态、禁用状态与断开提示文案，以及 `applyState` 覆盖 `skip*` 字段、`isConfirmingCritical` 守卫与 `DENY_REASON_ZH.preview_disabled`。
- **路径与参数边界加固**：`pcb_PrimitiveImage.create` 在 CLI 与扩展端均切换为 `createComplexPolygon`（支持多孔复合多边形）；`dmt_SourceProject.virtualOpenProject` 的 `cPath` 双端补齐 `host.fs_read_allowlist`、≤1024 字符、语法、敏感目录及敏感 dotfile 校验；`sys_FileSystem.createDirectoryInFileSystem` 与 `saveFileToFileSystem` 拒绝超长路径、裸根目录与点号等效根路径并规范化为尾斜杠 POSIX 路径；`eda_export_save(action="mkdir")` 拒绝多余字段；`eda_sch_edit` 拒绝 `kind="attribute"` 的 `create`/`delete` 并移除对应不可达死 stub（非预览方法数 `546`，加 `41` 个预览接口共 `587`）；`design-read` 中有副作用的 `action`（含 `drc_check` 且 `userInterface=true`）强制要求用户会话，`eda_export_read` 校验 `params` 文件名基名并放行 BOM 模板名、`fm_project_file_by_uuid` 拒绝无 `projectUuid` 文件名；`cli-adapter`/`ext-adapter`/`dispatcher`/`denials.ts` 统一 `preview_disabled` 的 `hasStub`/`hasHandler` 与 `!isCritical` 提示守卫。
- **第 3 步权限热生效与界面精简**：已连接状态下修改权限预设、单项开关或「允许预览接口」时，在目标地址一致且 `readConfigStrict()` 校验通过后原地热替换分发器（零断连），读取异常或与持久化配置不一致时安全断开（fail-closed）；重复 `auth_ok` 帧不再重复弹窗或写入；「允许预览接口」开关移至第 3 步最底部并标注「需与上方对应权限同时开启」；第 1 步桌面 CLI 提示折叠为单行 `<details>`（悬停提示、展开含命令说明、文档链接与 `--adapter cli`/`ext` 互斥说明）；连接失败提示与中英文 README 亦明确标注 CLI 模式不监听 WebSocket 桥接端口（默认 `8765`），CLI 启动时并在 `stderr` 输出互斥提醒；异步连接/认证失败（`auth_error`、发送认证帧失败、握手超时与连接超时）通过仅内存的固定中文 `lastConnectError` 随 `get_state` 透传至设置面板立即停轮询展示（不透传服务端任意文本/不泄露口令）；保存/重置反馈精简为「权限设置已保存。」与「已恢复已保存预设的默认开关。」，并同步更新 `demo-settings.png` 与 `demo-safety-modals.png`。
- **明确区分策略拦截来源（`deniedBy`）**：`cli-adapter`、`ext-adapter`、`dispatcher`、`tools/{info,project,system}` 与 `server.ts` 统一前缀（`Server policy denied ...` / `In-editor extension policy denied ...`）并附加 `details.deniedBy`（`"server"` / `"extension"`，网页版 `sys_FileSystem` 平台能力限制不混入 `deniedBy`）；`.eext` 服务端拦截时不再引导查看扩展面板，扩展端拦截时采用条件表述（经由 MCP 服务端调用时已通过服务端策略）；`preview_disabled` 按当前能力实际状态区分是否需同时开启对应能力，并将非 `critical` 提示语气统一为 `ask the user to enable ... if intended`。

## [0.1.0] - 2026-12-30

### 新增
- **首个正式可用版本**：通过本机回环 WebSocket 桥接让 AI 助手安全调用嘉立创 EDA 专业版功能（查电路、看 DRC/DFM、辅助画图、导出生产文件等），覆盖桌面版 `V4.1.148` 及 Chrome / Firefox 网页版 `https://pro.lceda.cn/editor`（Edge 预期兼容但未实测，**Safari 不支持**）。
- **宽屏双栏可视化设置面板（`1160×740`）**：左栏第 1 步展示 5 步 AI 接入提示词（含缺失包指引、IPv6 兼容与 `mcpServers` 折叠区）及一键导出内置转接程序；左栏第 2 步单独配置本机地址、连接/断开并展示可折叠「最近拦截记录（仅内存最多 20 条 + 一键定位开关 + 可选 toast 开关）」；右栏第 3 步吸顶工具栏管理 **权限预设**（默认 `只读（默认）`）、**保存权限设置**、**恢复默认** 及 28 项中文独立开关，默认禁止所有自动下单操作，保存含极高风险项时弹出 **3 秒倒计时二次确认弹窗**（含焦点锁定、`Escape` 取消与防重入快照）。
- **独立地址与权限保存 + 首次安装引导**：拆分 `save_url` 与 `save_permissions`，避免保存地址时误提交未确认的权限开关；仅在首次安装时自动弹出一次设置面板；支持在未连接前无副作用提前探测「允许外部交互」权限并展示红色告警条与「重新检测」按钮。
- **可选内置转接程序打包**：新增 `package:with-server` 打包模式，将无软链接、无 `.bin`/`.d.ts`/`.map` 且附带 `快速开始.txt` 的 `jlceda-typed-mcp-server_v0.1.0.zip` 内置到 `assets/`，支持面板一键导出（桌面版与 Chrome/Firefox 网页版均适用）。
- **完整中文界面、菜单与商店素材**：顶栏菜单精简为 4 项（`设置面板...`、`连接 AI 助手`、`断开连接`、`查看状态`），对齐官方 SDK IIFE 打包格式与 `blank` 空白视图菜单，补齐 `dmt_Project.openProject`、`512×512` 图标、`1280×540` 横幅图、使用说明与双许可证文件；并提供与正式版可共存的独立自动化测试冒烟包配置（独立名称、UUID、菜单、存储与通信频道）。

### 兼容性与安全
- 优先读取词法作用域注入的 `eda` 对象（兼容嘉立创 EDA 专业版 `4.1.148`），`isLoopbackWsUrl` 与设置面板预览不依赖全局 `URL`，受控原型链查找不依赖全局 `Function`/`Reflect` 且止步于根原型之前（含跨 realm 根原型删属性防护）。
- 多扩展上下文共享 `sys_MessageBus` 时通过独立 `ctrl-bus` 模块（`(ts, seq, origin)` 单调时钟、快照区分、重入守卫）与按实例隔离的 `INSTANCE_WS_ID` 同步连接状态与拦截记录，不误关对端连接、不在单上下文 `deactivate()` 时销毁共享总线。
- 设置面板 CSP 启用 `base-uri 'none'; form-action 'none';`，打包时将 `script-src` 锁定为内联脚本精确 SHA-256 哈希；仅允许不含凭据/查询参数/片段的本机回环地址，口令仅存内存，拦截记录不落盘、不记录调用参数与口令，并封堵通过保存地址绕过 3 秒极高风险确认弹窗的路径。

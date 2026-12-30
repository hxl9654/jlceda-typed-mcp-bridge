# 已知问题与上游限制（Known Issues）

> **免责声明**：以下记录基于 `JLCEDA Pro 4.1.148`（公版桌面端）在 `ONLINE`、`HALF_OFFLINE` 与 `OFFLINE` 三种模式下的实机测试现象整理，仅供排查参考；上游版本更新后行为可能发生变化。

## 1. 上游 / 公版客户端限制（非本仓库缺陷）

| 项目 / 工具分支 | 现象 | 说明 |
| --- | --- | --- |
| `eda_pcb_read(dfm_check / dfm_rules)` | 返回 `EXECUTION_ERROR: DFM 仅在私有化构建可用` | `dfm_availability` 在公版返回 `reason: "NOT_PRIVATE"`，仅私有化企业构建可用。 |
| `eda_docs(external)` | 返回 `COMMAND_SPACE_NOT_READY: _EXTAPI_CLI_COMMAND_SPACE_.help is not available in this render` | 在 `ONLINE`、`HALF_OFFLINE` 与 `OFFLINE` 三模式及调用 `eda.sys_ExternalApi.register(...)` 后均复现，属 `4.1.148` 渲染端缺口。 |
| `dmt_Project.deleteProject` / `copyProject` / `moveProject` / `modifyProjectCollaborationMode` / `modifyProjectFriendlyName` / `modifyProjectDescription` | 返回 `false` / `undefined`（`null`） | 均在 `@jlceda/pro-api-types@0.4.34` 中标注 `@internal`；在公版 `4.1.148`（含 `ONLINE`、`HALF_OFFLINE`、`OFFLINE` 及两个独立协作团队之间，工程打开或关闭状态）均返回 `false` / `undefined`。 |
| `dmt_Team.getAllInvolvedTeamInfo` | 抛出 `TypeError: Cannot read properties of undefined (reading 'map')` | `@jlceda/pro-api-types@0.4.34` 示例亦标注当前版本内部缺陷，请改用 `dmt_Team.getAllTeamsInfo`。 |
| `eda_sch_edit(create(attribute))` | 返回 `null`（`undefined`） | 与 `@jlceda/pro-api-types@0.4.34` 签名一致，不支持通过该入口直接创建独立属性图元；对应 `delete(attribute)` 无有效创建产物可供删除。 |
| `eda_bom_template_delete(sch)` | 上传测试模板后带/不带 `.xlsx` 后缀删除均返回 `false` | PCB 侧 `eda_bom_template_delete(pcb)` 实测返回 `true`；原理图侧 `deleteBomTemplate` 在 `4.1.148` 存在兼容性限制（上传后 `getBomTemplates()` 未见自定义项）。 |
| `eda_lib_delete(classification_uuid)` | 传入 `getAllClassificationTree` 返回的 `uuid`（实为路径数组 JSON 字符串）返回 `false` | `4.1.148` 个人库 `getClassificationTree` 未返回独立 `uuid` 字段；请改用 **`eda_lib_delete(kind="classification")`**（底层 `lib_Classification.deleteClassification`，按 `[libraryUuid, libraryType, classificationNames]` 删除，实测返回 `true`）。 |
| 离线 `createFolder` / `move_project_to_folder` 时序 | 离线 `createFolder` 报 `[object Object]`；在线连续调用 `move_project_to_folder` 可能返回 `false` | 离线本地目录型 team UUID 不支持云端团队目录创建；在线多团队下 `createFolder`/`modifyFolderName`/`moveFolderToFolder`/`moveProjectToFolder`/`deleteFolder` 均实测通过（连续操作间建议调用 `dmt_Project.waitForReady()`）。 |
| `eda_fs_read(libraries_paths / projects_paths)` | 在线模式报错拒绝 | `projects_paths` 仅 `HALF_OFFLINE` / `OFFLINE` 可用；`libraries_paths` 仅 `OFFLINE` 可用。 |
| `eda_export_read(pcb_3d)` / `eda_editor_open(pcb_3d_preview)` | 复杂大板分别触发 8 MB `RESULT_TOO_LARGE` / 请求超时 | 小尺寸 PCB 均已实测通过；大板导出建议改用编辑器本地导出，或适当调大 `requestTimeoutMs`。 |
| `SYS_IFrame.isIFrameAlreadyExist` | 在 `4.1.148` 上对刚打开的弹窗（裸 ID 与 `<uuid>.<id>`，等待 800 ms 后）仍返回 `false` | `openSettingsPanel` 改为先调用 `openIFrame`，返回 `false` 时再调用 `showIFrame` 唤起已有窗口。 |
| 扩展运行时 `eda` 作用域与打包格式 | 扩展沙盒中 `typeof globalThis.eda === "undefined"`（`eda` 为词法绑定），且无 CommonJS `module`/`exports` | 扩展打包必须使用官方 IIFE 格式（`format: "iife"`、`globalName: "edaEsbuildExportName"`），并优先读取词法作用域中的 `eda` 再回退 `globalThis.eda`。 |
| 扩展沙盒 `URL` 与类原型方法（网页版 `4.1.148` 实测） | `new URL("ws://127.0.0.1:...")` 在沙盒内校验失败；`Object.hasOwn(mod, method)` 对挂在类原型上的 API 方法返回 `false` | `isLoopbackWsUrl` 与 `settings.html` 地址解析均已改为不依赖全局 `URL` 的严格解析；`dispatcher.ts` 已在冻结白名单与禁用键校验后受控查找类原型方法（止步于 `Object.prototype` / `Function.prototype` 之前）。 |
| `SYS_MessageBus.rpcService` 状态读取偶发交替（网页版 `4.1.148` 实测） | 底层 WebSocket 持续保持连接（零 `WS_CLOSE`）期间，连续点击「刷新」可能交替显示已连接/未连接 | 因 `activate()` 与菜单入口若分处不同脚本上下文会注册两个同名 `rpcService` 监听；已移除 `activate()` 中的提前注册，仅在 `openSettingsPanel()` 首次打开时懒注册，并在 `deactivate()` 中清理私有消息总线。 |
| 网页版导出内置 zip 控制台告警（`4.1.148` 实测） | 点击导出后 Chrome 实际完成字节级完整下载，但控制台出现两条未捕获 Promise 拒绝告警 | 疑似宿主 `SYS_FileSystem.saveFile` 内部行为，暂未影响文件完整性；如遇导出失败可改从 GitHub Releases 下载。 |
| 制造文件导出扩展名与空原理图 BOM（网页版 `4.1.148` 实测） | 传入带后缀 `fileName`（如 `foo.pdf` / `foo.net`）会被上游二次拼接成 `foo.pdf.pdf` / `foo.net.enet`；`pcb_pick_and_place` 传 `.csv` 实际返回 XLSX；无器件空白原理图的 `sch_bom` 返回 4 字节 `"null"` | 建议 `fileName` 传无后缀基名，解析制造文件时优先以返回的 `mimeType` 与文件头为准。 |

## 2. 运行环境与沙盒隔离注意事项

- **不要在项目仍打开时删除本地离线工程目录**：在 `OFFLINE` / `HALF_OFFLINE` 模式下若从外部删除仍处于打开状态的工程目录，编辑器会持续产生 `ENOENT` 日志，并可能触发默认定位在「文档」目录的原生文件选择框。
- **沙盒或受限权限下默认目录无权限弹窗**：若在操作系统隔离环境或沙盒中仅放行了应用子目录而未放行父级用户文档目录，任何触发默认定位到父级文档目录的原生文件对话框都会提示无权限或请求提权。**请保持拒绝提权**，并在手动选择路径时直接选择已放行的专用子目录；自动化测试也应严格将 `allowedHostDirs` 限定在该子目录内，并在删除临时离线工程前先关闭对应工程标签页。
- **双会话场景**：同时存在用户 GUI 窗口与 CLI 无头会话时，调用读写工具建议显式传入 `session`（来自 `eda_diagnostics(action="sessions")`）。

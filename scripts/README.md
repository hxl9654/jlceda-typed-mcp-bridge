# 脚本说明

> **免责声明**：本目录测试脚本用于连接真实的 JLCEDA Pro 桌面客户端执行集成冒烟验证。使用 `--mutate` 前请务必确认当前打开的是**一次性测试工程**，切勿对生产或重要设计工程运行写测试。所有地址、令牌与路径均通过环境变量传入，禁止提交凭据到仓库。

- **`scripts/e2e-ext-bundle.mjs`**：无需实机、可直接在 CI 运行的编译产物 E2E 回归（需先运行 `pnpm build`，再执行 `pnpm test:e2e-bundle`）：在模拟 JLCEDA Pro 沙箱（仅词法作用域 `eda`、屏蔽全局 `URL`/`Function`/`eval`/`Reflect`、ES6 类原型方法、`Origin: https://pro.lceda.cn`）中加载真实 `packages/eda-extension/dist/index.js`，与真实编译的 `packages/mcp-server/dist/server.js` stdio MCP 进程联调 9 项流程（首装弹窗、权限探测、回环校验、握手不泄密、读/画/存、插件端拦截提示与工具面校验）。
- **`scripts/live-smoke.mjs`**：覆盖 29 个领域工具的 CLI 适配器实机冒烟测试（默认只读，不启用 `commerce.order` 与 `host.fs_outside`，但会启用 `host.account_env_logs`、`escape.cli_lifecycle`（调用 `activate` 聚焦窗口）与 `escape.raw_invoke`（只读探针 + 拦截测试）；输出与报告文件均经脱敏处理，报告写入权限 `0o600`；加 `--mutate` 可在当前打开的测试工程中执行可逆读写、多边形还原与 `try/finally` 清理；目标非回环地址时须显式传 `--allow-non-loopback`）。
  - 必需环境变量：`JLCEDA_CLI_MCP_URL`
  - 可选环境变量：`JLCEDA_CLI_MCP_TOKEN` / `JLCEDA_CLI_MCP_TOKEN_FILE`、`JLCEDA_ALLOWED_HOST_DIR`、`JLCEDA_TEST_TIMEOUT_MS`、`JLCEDA_REPORT_PATH`
- **`scripts/live-ext-ws-smoke.mjs`**：`.eext` 扩展回环 WebSocket 双向桥接实机冒烟测试（使用注入的 3 方法轻量处理器实测 `WsExtBridgeServer`/`ExtAdapter` 链路，而非交互式 `connectBridge` 弹窗；校验 `JLCEDA_EEXT_UUID` 为 32 位十六进制，并在 `finally` 中按顺序回滚外部交互权限、禁用与卸载；目标非回环地址时须显式传 `--allow-non-loopback`）。
  - **与正式版共存**：请先运行 `pnpm --filter @jlceda-typed-mcp/eda-extension package:smoke` 生成独立冒烟包 **`jlceda-typed-mcp-bridge-smoke_v0.1.0.eext`**（独立名称、显示名、菜单 ID/标题、WebSocket ID、存储键、外部 API 命名空间及默认 UUID **`a19d3e5b7c2f4810b6d4e2a8c3f19075`**）。脚本默认使用该冒烟 UUID，并**无条件拒绝**操作正式版 UUID（`7c4e9b2a1d8f4063a5c2e7b194d6f803`）或任何已安装的同 UUID 插件（如需换 ID，打包时传 `--smoke-uuid <32-hex>`）。
  - 必需环境变量：`JLCEDA_CLI_MCP_URL`、`JLCEDA_EEXT_REMOTE_PATH`
  - 可选环境变量：`JLCEDA_CLI_MCP_TOKEN` / `JLCEDA_CLI_MCP_TOKEN_FILE`、`JLCEDA_BRIDGE_PORT`、`JLCEDA_EEXT_UUID`
- **`scripts/start-http.ps1`**：以回环 HTTP 模式启动已构建的服务端（默认读取仓库根目录下已忽略的 `config.local.json`，可通过 `-ConfigPath` 指定，始终附加 `--transport http` 并通过 `Push-Location`/`Pop-Location` 保护调用目录）。如在受限策略的 Windows 环境运行，请显式指定 `pwsh -ExecutionPolicy Bypass -File scripts/start-http.ps1`。
- **`scripts/generate-catalog.ts`**：`doc.api` 归一化、签名提取与漂移校验。

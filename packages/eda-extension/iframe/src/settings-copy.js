      const RPC_TOPIC = "__JLCEDA_SETTINGS_TOPIC__";
      const TOKEN_PLACEHOLDER = "<请替换为至少16位的随机口令>";
      const DOMAIN_LABELS = {
        0: "第 0 组 — 查文档与诊断信息（只读）",
        1: "第 1 组 — 查看电路与检查（只读）",
        2: "第 2 组 — 常规画图与改板",
        3: "第 3 组 — 高风险删除、导入与工程管理",
        4: "第 4 组 — 真实下单（默认关闭，防误花钱）",
        5: "第 5 组 — 电脑文件读写、账号与日志",
        6: "第 6 组 — 软件界面与插件管理",
        7: "第 7 组 — 开发者高级通道（默认关闭）"
      };
      const RISK_LABELS = {
        low: "低风险",
        medium: "中风险",
        high: "高风险",
        critical: "极高风险"
      };
      const PRESET_NAMES_ZH = {
        review: "只读",
        standard: "常规编辑",
        strict: "全部关闭"
      };
      const CAP_TEXT_ZH = {
        "info.docs": ["查阅官方帮助与接口文档", "只看帮助说明和参数列表，不改任何工程。"],
        "info.diagnostics": ["查看软件状态与日志", "查询运行环境、打开的窗口、在线/离线模式及筛选日志。"],
        "design.read": ["只读检查工程与图纸", "读工程结构、网表、DRC/DFM、截图，以及在内存里导出 BOM/Gerber。"],
        "design.sch_edit": ["编辑原理图", "放置/修改/删除单个导线或元器件，保存原理图（不支持直接导入文件覆盖）。"],
        "design.pcb_edit": ["编辑 PCB 与拼板", "放线、过孔、焊盘、铺铜、改图层与规则、自动布线及保存（不含清空布线或删规则）。"],
        "design.project_create": ["新建工程与文档", "新建工程、文件夹、原理图、PCB、板框、库条目及打开标签页。"],
        "design.sch_delete": ["删除原理图或图页", "直接删除整张原理图或图页（不可轻易恢复）。"],
        "design.pcb_delete": ["删除 PCB、图层或规则", "删除整块 PCB、拼板、图层、清空全部布线或删除 DRC 规则/网络类。"],
        "design.lib_delete": ["删除元件库内容", "删除库里的器件、符号、封装、3D 模型或分类。"],
        "design.project_delete": ["删除工程、文件夹或板子", "删除整个工程、文件夹或板级关联。"],
        "design.project_manage": ["移动/复制工程与协作设置", "复制/移动工程、改协作模式或切换工作区。"],
        "design.source_import": ["导入文件或覆盖源码", "用外部文件或网表直接覆盖图纸、库源码或变更同步。"],
        "design.bom_template": ["管理 BOM 模板", "上传或删除 BOM 导出模板文件。"],
        "design.session_destroy": ["关闭窗口/文档标签", "关闭编辑器中打开的文档标签（命令行模式下还可终止会话）。"],
        "commerce.order": ["自动下单 / 生成下单链接", "生成真实 PCB、元器件、SMT、3D 外壳订单或打开下单页，可能产生真实费用！"],
        "host.fs_read_allowlist": ["读取白名单目录文件", "仅允许在预先指定的文件夹内查看和读取文件。"],
        "host.fs_write_allowlist": ["保存文件到白名单目录", "仅允许把导出结果保存到预先指定的文件夹内（拒绝危险脚本后缀）。"],
        "host.fs_dialog": ["弹出电脑文件选择框", "调起系统“打开/保存文件”对话框。"],
        "host.fs_outside": ["访问白名单外的文件", "读写或删除指定目录以外的电脑文件（极高风险，慎开）。"],
        "host.account_env_logs": ["查看账号与清空日志", "读取当前账号信息、导出或清空软件日志、恢复默认设置。"],
        "ui.dialogs": ["弹窗与提示消息", "显示提示条、信息框、进度条或控制面板显隐。"],
        "ui.editor_hooks": ["修改界面菜单与事件", "操作菜单、快捷键、字体、存储、定时器与内部消息。"],
        "ui.extensions": ["管理其他扩展插件", "安装/卸载/启停其他插件或挂载外部元件库（极高风险）。"],
        "escape.network": ["联网通信与外部窗口", "发起网络请求、打开网页、自定义窗口或注册外部接口。"],
        "escape.ui_script": ["向弹窗注入脚本", "打开设计门户或向对话框注入脚本（极高风险）。"],
        "escape.cli_lifecycle": ["启停软件与切换模式", "打开/关闭嘉立创 EDA 进程、聚焦窗口、切换在线/离线模式。"],
        "escape.ext_invoke": ["调用其他插件的函数", "通过命令行调用其他已安装扩展注册的方法。"],
        "escape.raw_invoke": ["自由脚本直通通道", "直接执行自定义 JavaScript（静态检查不是保险箱，仅高级用户使用）。"]
      };
      const EXT_MODE_UNSUPPORTED_CAPS = new Set([
        "info.docs",
        "commerce.order",
        "host.fs_dialog",
        "host.fs_outside",
        "ui.editor_hooks",
        "ui.extensions",
        "escape.network",
        "escape.ui_script",
        "escape.raw_invoke",
      ]);
      const DENY_REASON_ZH = {
        capability_disabled: "未开启授权",
        preview_disabled: "未开启预览接口门禁",
        unknown_surface: "不在允许清单内",
        browser_fs_unsupported: "网页版不支持本地文件",
        path_denied: "路径被安全策略拒绝"
      };

      const LOOPBACK_WS_URL_RE = /^(ws|wss):\/\/(\[[0-9a-fA-F:]+\]|[A-Za-z0-9.-]+)(?::([0-9]{1,5}))?(\/[^?#\\\s]*)?$/i;

      const parseLoopbackUrl = (rawUrl) => {
        const s = String(rawUrl || "");
        if (!s || s.length > 256 || /[@?#%\\]/.test(s)) return null;
        for (let i = 0; i < s.length; i += 1) {
          const code = s.charCodeAt(i);
          if (
            code <= 0x20 ||
            (code >= 0x7f && code <= 0x9f) ||
            code === 0x00ad ||
            code === 0x061c ||
            (code >= 0x200b && code <= 0x200f) ||
            (code >= 0x202a && code <= 0x202e) ||
            code === 0x2060 ||
            (code >= 0x2066 && code <= 0x2069) ||
            code === 0xfeff
          ) {
            return null;
          }
        }
        const m = LOOPBACK_WS_URL_RE.exec(s);
        if (!m) return null;
        const protocol = m[1].toLowerCase();
        const rawHost = m[2].toLowerCase();
        const host = rawHost.startsWith("[") && rawHost.endsWith("]") ? rawHost.slice(1, -1) : rawHost;
        if (host !== "127.0.0.1" && host !== "::1" && host !== "localhost") return null;
        const portStr = m[3];
        let port = protocol === "wss" ? "443" : "80";
        if (portStr !== undefined) {
          if (portStr.length > 1 && portStr.startsWith("0")) return null;
          const n = Number(portStr);
          if (!Number.isInteger(n) || n < 1 || n > 65535) return null;
          port = String(n);
        }
        const rawPath = m[4] || "";
        if (rawPath && (rawPath.includes("//") || rawPath.split("/").some((seg) => seg === ".." || seg === "."))) {
          return null;
        }
        const urlPath = rawPath || "/bridge/ws";
        const hostForUrl = host.includes(":") ? "[" + host + "]" : host;
        return {
          protocol,
          host,
          port,
          path: urlPath,
          pathOmitted: !rawPath,
          normalizedUrl: protocol + "://" + hostForUrl + (portStr !== undefined ? ":" + port : "") + urlPath,
        };
      };

      const safeVersion = (raw) => {
        const v = String(raw || "").trim();
        return /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(v) ? v : "0.1.2";
      };

      const safePreset = (raw) => (raw === "standard" || raw === "strict" ? raw : "review");

      const buildMcpConfigJson = () => {
        const version = safeVersion(currentState && currentState.version);
        const parsed = parseLoopbackUrl(el("bridgeUrl").value.trim()) || { host: "127.0.0.1", port: "8765" };
        const preset = safePreset(el("presetSelect").value);
        const config = {
          mcpServers: {
            "jlceda-typed-ext": {
              command: "node",
              args: [
                "<解压路径>/jlceda-typed-mcp-server_v" + version + "/dist/server.js",
                "--transport",
                "stdio",
                "--adapter",
                "ext",
                "--ext-host",
                parsed.host,
                "--ext-port",
                parsed.port,
                "--preset",
                preset
              ],
              env: {
                JLCEDA_EXT_BRIDGE_TOKEN: TOKEN_PLACEHOLDER
              }
            }
          }
        };
        return JSON.stringify(config, null, 2);
      };

      const buildAiPrompt = () => {
        const version = safeVersion(currentState && currentState.version);
        const parsed = parseLoopbackUrl(el("bridgeUrl").value.trim());
        const bridgeUrl = parsed ? parsed.normalizedUrl : "ws://127.0.0.1:8765/bridge/ws";
        const jsonBlock = buildMcpConfigJson();
        return (
          "请帮我自动配置 jlceda-typed-mcp（嘉立创 EDA 专业版扩展桥接模式），按顺序完成以下操作：\n" +
          "1. 检查本机 Node.js 版本（执行 node -v），必须 >= 22.12.0；若未安装或版本过低，请先停下来指导我安装。\n" +
          "2. 帮我找到并解压 jlceda-typed-mcp-server_v" + version + ".zip（通常在系统“下载 / Downloads”目录，解压到一个稳定目录，不要放在临时目录），确认其中 dist/server.js 存在。如果没找到该压缩包或目录，请立即停下来提示我：在嘉立创 EDA 的「MCP 桥接 → 设置面板...」中点击「导出转接程序 (.zip)」，或从 https://github.com/hxl9654/jlceda-typed-mcp-bridge/releases 下载对应版本后告诉我路径。\n" +
          "3. 用加密随机方式生成一个 >= 16 位（建议 32 位十六进制）的连接口令（例如运行：node -e \"console.log(require('node:crypto').randomBytes(16).toString('hex'))\"）；不要把口令提交到 Git 或写进项目仓库。\n" +
          "4. 把下面的 MCP 服务配置写入你的客户端配置文件（替换 <解压路径> 与占位口令；Windows 路径请用正斜杠 / 或双反斜杠 \\\\，避免 JSON 解析报错），然后重新加载/连接该 MCP 服务：\n" +
          jsonBlock + "\n" +
          "   （提示：若在国际版 https://pro.easyeda.com 下使用，还需在 config JSON 中配置 adapter.extAllowedOrigins 并在 args 里加上 --config <配置文件路径>；默认保持当前模式，不要擅自开启删除/下单等高危能力——如需开启，需同时调整服务端 --preset / overrides 与插件面板「第 3 步」开关。）\n" +
          "5. 完成后请直接告诉我这两项（注意不要写入仓库），我去嘉立创 EDA 的「MCP 桥接 → 设置面板...」里粘贴并点“连接 AI 助手”：\n" +
          "   - 服务地址：" + bridgeUrl + "\n" +
          "   - 连接口令：<你刚才生成的口令>\n" +
          "   - 若我在网页版（pro.lceda.cn）点击连接时浏览器弹出“允许访问本地网络/回环设备”提示，请提醒我点“允许”。"
        );
      };

      const normalizeOverridesForPreset = (preset, rawOv, caps) => {
        const out = {};
        if (!rawOv || typeof rawOv !== "object" || !Array.isArray(caps)) return out;
        for (const cap of caps) {
          if (cap.cliScope === "cli-only" || EXT_MODE_UNSUPPORTED_CAPS.has(cap.id)) continue;
          if (cap.id === "__proto__" || cap.id === "constructor" || cap.id === "prototype") continue;
          if (!Object.prototype.hasOwnProperty.call(rawOv, cap.id)) continue;
          const baseVal = computeEffective(preset, {}, cap);
          const val = Boolean(rawOv[cap.id]);
          if (val !== baseVal) out[cap.id] = val;
        }
        return out;
      };

      const updateConfigPreview = () => {
        const parsed = parseLoopbackUrl(el("bridgeUrl").value.trim());
        const warnings = [];
        if (!parsed) {
          warnings.push("提示：当前填写的服务地址不是有效的本机回环 ws:// / wss:// 地址，下方预览已临时按 ws://127.0.0.1:8765/bridge/ws 展示。");
        } else {
          if (parsed.pathOmitted) {
            warnings.push("提示：地址未填路径，保存后请补全为 " + parsed.normalizedUrl + "（转接程序默认监听 /bridge/ws）。");
          } else if (parsed.path !== "/bridge/ws") {
            warnings.push("提示：当前使用自定义路径 " + parsed.path + "，命令行无 --ext-path 参数，需在 --config JSON 中配置 adapter.extPath。");
          }
          if (parsed.protocol === "wss") {
            warnings.push("提示：转接程序默认仅监听明文 ws://；使用 wss:// 时需自备本机 TLS 代理。");
          }
        }
        const selectedPreset = safePreset(el("presetSelect").value);
        if (currentState && Array.isArray(currentState.capabilities)) {
          if (selectedPreset !== safePreset(currentState.configuredPreset)) {
            warnings.push("提示：权限预设尚未保存，下方预览按当前选择生成。");
          } else {
            const uiOv = buildOverridesFromUi(selectedPreset);
            const normSavedOv = normalizeOverridesForPreset(selectedPreset, currentState.overrides, currentState.capabilities);
            const uiKeys = Object.keys(uiOv).sort();
            const savedKeys = Object.keys(normSavedOv).sort();
            const diff =
              uiKeys.length !== savedKeys.length ||
              uiKeys.some((k, i) => k !== savedKeys[i] || Boolean(uiOv[k]) !== Boolean(normSavedOv[k]));
            if (diff) {
              warnings.push("提示：单项开关改动尚未保存，请点击右侧「保存权限设置」。");
            } else if (savedKeys.length > 0) {
              warnings.push("提示：当前插件已启用自定义单项开关，服务端若未放行对应能力仍会拦截。");
            }
          }
        }
        el("previewWarn").textContent = warnings.join(" ");
        el("aiPromptPreview").value = buildAiPrompt();
        el("mcpConfigPreview").value = buildMcpConfigJson();
      };

      const copyText = async (text, okLabel) => {
        try {
          if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
            await navigator.clipboard.writeText(text);
            setFeedback(okLabel, "ok", "setupFeedback");
            return;
          }
        } catch {
          // Fallback to execCommand below
        }
        let area = null;
        const prevFocus = document.activeElement;
        try {
          area = document.createElement("textarea");
          area.value = text;
          area.setAttribute("readonly", "");
          area.style.position = "fixed";
          area.style.opacity = "0";
          document.body.appendChild(area);
          area.focus();
          area.select();
          const copied = document.execCommand("copy");
          if (copied) {
            setFeedback(okLabel, "ok", "setupFeedback");
          } else {
            setFeedback("浏览器拒绝了自动复制，请手动选中上方文本框内容复制。", "err", "setupFeedback");
          }
        } catch {
          setFeedback("复制失败，请手动选中上方文本框内容复制。", "err", "setupFeedback");
        } finally {
          if (area && area.parentNode) {
            try { area.parentNode.removeChild(area); } catch {}
          }
          if (prevFocus && prevFocus.isConnected && typeof prevFocus.focus === "function") {
            try { prevFocus.focus(); } catch {}
          }
        }
      };

      const computeEffective = (preset, overrides, cap) => {
        if (cap.cliScope === "cli-only") return false;
        if (overrides && Object.prototype.hasOwnProperty.call(overrides, cap.id)) {
          return Boolean(overrides[cap.id]);
        }
        if (preset === "strict") return false;
        if (preset === "review") return cap.domain === 0 || cap.domain === 1;
        return Boolean(cap.defaultEnabled);
      };

      const buildOverridesFromUi = (presetArg) => {
        const preset = safePreset(presetArg !== undefined ? presetArg : el("presetSelect").value);
        const out = {};
        if (!currentState || !Array.isArray(currentState.capabilities)) return out;
        for (const cap of currentState.capabilities) {
          if (cap.cliScope === "cli-only" || EXT_MODE_UNSUPPORTED_CAPS.has(cap.id)) continue;
          if (cap.id === "__proto__" || cap.id === "constructor" || cap.id === "prototype") continue;
          const cb = checkboxMap.get(cap.id);
          if (!cb) continue;
          const baseVal = computeEffective(preset, {}, cap);
          if (cb.checked !== baseVal) {
            out[cap.id] = cb.checked;
          }
        }
        return out;
      };

      let overridesDraft = {};
      let lastDraftPreset = null;

      const updateCapSummary = () => {
        if (!currentState || !Array.isArray(currentState.capabilities)) return;
        let enabledCount = 0;
        for (const cap of currentState.capabilities) {
          const cb = checkboxMap.get(cap.id);
          if (cb && !cb.disabled && cb.checked) enabledCount += 1;
        }
        el("capSummary").textContent = "当前开启：" + enabledCount + " / " + currentState.capabilities.length;
      };

      const renderCaps = (state) => {
        const container = el("capContainer");
        container.textContent = "";
        checkboxMap.clear();
        const preset = safePreset(el("presetSelect").value);
        const byDomain = new Map();
        for (const cap of state.capabilities || []) {
          if (!byDomain.has(cap.domain)) byDomain.set(cap.domain, []);
          byDomain.get(cap.domain).push(cap);
        }
        let enabledCount = 0;
        for (const domain of Array.from(byDomain.keys()).sort((a, b) => a - b)) {
          const title = document.createElement("div");
          title.className = "group-title";
          title.textContent = own(DOMAIN_LABELS, domain) || ("第 " + domain + " 组");
          container.appendChild(title);

          for (const cap of byDomain.get(domain)) {
            const zh = own(CAP_TEXT_ZH, cap.id);
            const row = document.createElement("label");
            row.className = "cap-item";
            row.setAttribute("data-cap-id", cap.id);
            const cb = document.createElement("input");
            cb.type = "checkbox";
            const isCliOnly = cap.cliScope === "cli-only";
            const isExtUnsupported = EXT_MODE_UNSUPPORTED_CAPS.has(cap.id);
            const eff = isCliOnly || isExtUnsupported ? false : computeEffective(preset, state.overrides || {}, cap);
            cb.checked = eff;
            cb.disabled = isCliOnly || isExtUnsupported;
            if (eff) enabledCount += 1;
            checkboxMap.set(cap.id, cb);

            const meta = document.createElement("div");
            meta.className = "cap-meta";
            const line1 = document.createElement("div");
            const nameSpan = document.createElement("strong");
            nameSpan.textContent = zh ? zh[0] : cap.id;
            line1.appendChild(nameSpan);

            const risk = document.createElement("span");
            risk.className = "badge " + (own(RISK_LABELS, cap.riskLevel) ? cap.riskLevel : "low");
            risk.textContent = own(RISK_LABELS, cap.riskLevel) || cap.riskLevel;
            line1.appendChild(risk);

            if (isCliOnly) {
              const cliBadge = document.createElement("span");
              cliBadge.className = "badge cli";
              cliBadge.textContent = "仅桌面命令行可用";
              line1.appendChild(cliBadge);
            } else if (EXT_MODE_UNSUPPORTED_CAPS.has(cap.id)) {
              const extNoteBadge = document.createElement("span");
              extNoteBadge.className = "badge cli";
              extNoteBadge.textContent = "扩展模式下暂不可用";
              line1.appendChild(extNoteBadge);
            }

            const idSpan = document.createElement("span");
            idSpan.className = "badge cap-id";
            idSpan.textContent = cap.id;
            line1.appendChild(idSpan);

            const desc = document.createElement("div");
            desc.className = "cap-desc";
            desc.textContent = zh ? zh[1] : cap.description;

            cb.addEventListener("change", () => {
              updateCapSummary();
              updateConfigPreview();
            });
            meta.appendChild(line1);
            meta.appendChild(desc);
            row.appendChild(cb);
            row.appendChild(meta);
            container.appendChild(row);
          }
        }
        el("capSummary").textContent = "当前开启：" + enabledCount + " / " + (state.capabilities || []).length;
      };

      let lastConfirmedNotifyOnDeny = true;
      const updateLiveStatus = (state, opts) => {
        if (!state) return;
        const skipDenials = Boolean(opts && typeof opts.myDenialsGen === "number" && opts.myDenialsGen !== denialsGen);
        const skipNotifyToggle = Boolean(opts && typeof opts.myNotifyGen === "number" && opts.myNotifyGen !== notifyToggleGen);
        const patch = {
          instanceId: state.instanceId,
          connected: state.connected,
          activeUrl: state.activeUrl,
          activePreset: state.activePreset,
          externalInteraction: state.externalInteraction,
          environment: state.environment,
          version: state.version,
        };
        if (!skipDenials) patch.recentDenials = state.recentDenials;
        if (!skipNotifyToggle) patch.notifyOnDeny = state.notifyOnDeny;
        currentState = Object.assign({}, currentState || {}, patch);
        el("statusDot").className = state.connected ? "status-dot on" : "status-dot";
        const activePresetKey = state.activePreset || state.configuredPreset;
        const activePresetLabel = own(PRESET_NAMES_ZH, activePresetKey) || activePresetKey;
        const capsForNorm = Array.isArray(state.capabilities)
          ? state.capabilities
          : (currentState && Array.isArray(currentState.capabilities) ? currentState.capabilities : []);
        const hasOverrides = Object.keys(normalizeOverridesForPreset(safePreset(activePresetKey), state.overrides, capsForNorm)).length > 0;
        el("statusText").textContent = state.connected
          ? "已连接：" + (state.activeUrl || state.configuredUrl) + "（" + activePresetLabel + (hasOverrides ? " + 自定义开关" : "") + "）"
          : "未连接";
        el("statusText").title = state.instanceId ? "扩展实例 #" + state.instanceId : "";
        if (state.environment) {
          el("envText").textContent =
            (state.environment.isWeb ? "网页版" : "桌面版") +
            " · " + (state.environment.hasFileSystem ? "支持本地文件" : "仅网页内存模式") +
            (state.environment.editorVersion ? " · v" + state.environment.editorVersion : "");
        } else {
          el("envText").textContent = "";
        }
        const perm = state.externalInteraction;
        el("permBanner").className = perm === false ? "perm-banner show" : "perm-banner";
        el("permBadge").className = perm === true ? "perm-badge show" : "perm-badge";
        el("permFallbackNote").textContent =
          perm === null
            ? "提示：连接前请确认已勾选「允许外部交互」；连接后自动刷新状态。"
            : "连接后自动刷新状态。";
        if (!skipDenials) {
          renderDenials(state.recentDenials || []);
        }
        if (!skipNotifyToggle && typeof state.notifyOnDeny === "boolean") {
          lastConfirmedNotifyOnDeny = state.notifyOnDeny;
          el("notifyOnDenyToggle").checked = state.notifyOnDeny;
        }
      };

      let focusHighlightTimer = null;
      const focusCapability = (capId) => {
        const cb = checkboxMap.get(capId);
        const target = cb ? cb.closest(".cap-item") : null;
        if (!target) return;
        target.scrollIntoView({ behavior: "smooth", block: "center" });
        target.classList.remove("highlight");
        void target.offsetWidth;
        target.classList.add("highlight");
        if (focusHighlightTimer) clearTimeout(focusHighlightTimer);
        focusHighlightTimer = setTimeout(() => {
          focusHighlightTimer = null;
          target.classList.remove("highlight");
        }, 2200);
      };

      const renderDenials = (list) => {
        const arr = Array.isArray(list) ? list : [];
        el("denialsSummary").textContent = "最近拦截记录（" + arr.length + "）";
        const box = el("denialsList");
        box.textContent = "";
        if (arr.length === 0) {
          const empty = document.createElement("div");
          empty.className = "note";
          empty.style.margin = "2px 0";
          empty.textContent = "暂无插件端拦截记录。若服务端预设已提前拦下请求，AI 也会收到授权指引。";
          box.appendChild(empty);
          return;
        }
        for (const item of arr) {
          const row = document.createElement("div");
          row.className = "denial-item";
          const meta = document.createElement("div");
          meta.className = "meta";
          const capZhPair = item.capability ? own(CAP_TEXT_ZH, item.capability) : undefined;
          const capZh = capZhPair ? capZhPair[0] : "";
          const reason = own(DENY_REASON_ZH, item.code) || item.code;
          meta.textContent = "[" + (item.time || "--:--:--") + "] " + (capZh ? capZh + "（" + item.capability + "）" : item.surface) + " — " + reason;
          row.appendChild(meta);
          if (item.capability && capZhPair && checkboxMap.has(item.capability)) {
            const btn = document.createElement("button");
            btn.type = "button";
            btn.className = "subtle";
            btn.textContent = "定位开关";
            btn.addEventListener("click", () => focusCapability(item.capability));
            row.appendChild(btn);
          }
          box.appendChild(row);
        }
      };

      let criticalTimer = null;
      let isConfirmingCritical = false;
      const getEnabledCriticalCaps = () => {
        const out = [];
        if (!currentState || !Array.isArray(currentState.capabilities)) return out;
        for (const cap of currentState.capabilities) {
          if (cap.cliScope === "cli-only" || cap.riskLevel !== "critical" || EXT_MODE_UNSUPPORTED_CAPS.has(cap.id)) continue;
          const cb = checkboxMap.get(cap.id);
          if (cb && cb.checked) out.push(cap);
        }
        return out;
      };

      const setBackgroundInert = (inert) => {
        for (const node of [document.querySelector("header"), el("permBanner"), document.querySelector("main")]) {
          if (!node) continue;
          if (inert) {
            node.setAttribute("inert", "");
            node.setAttribute("aria-hidden", "true");
          } else {
            node.removeAttribute("inert");
            node.removeAttribute("aria-hidden");
          }
        }
      };

      const confirmCriticalSave = (criticalCaps) => {
        if (isConfirmingCritical) return Promise.resolve(false);
        isConfirmingCritical = true;
        return new Promise((resolve) => {
          const modal = el("criticalModal");
          const list = el("criticalModalList");
          const okBtn = el("criticalConfirmBtn");
          const cancelBtn = el("criticalCancelBtn");
          const prevFocus = document.activeElement;
          list.textContent = "";
          for (const cap of criticalCaps) {
            const zh = own(CAP_TEXT_ZH, cap.id);
            const li = document.createElement("li");
            const name = document.createElement("strong");
            name.textContent = (zh ? zh[0] : cap.id) + " ";
            const badge = document.createElement("span");
            badge.className = "badge critical";
            badge.textContent = "极高风险";
            const idBadge = document.createElement("span");
            idBadge.className = "badge cap-id";
            idBadge.textContent = cap.id;
            const desc = document.createElement("div");
            desc.className = "note";
            desc.textContent = zh ? zh[1] : cap.description;
            li.appendChild(name);
            li.appendChild(badge);
            li.appendChild(idBadge);
            li.appendChild(desc);
            list.appendChild(li);
          }
          let left = 3;
          okBtn.disabled = true;
          okBtn.textContent = "确认开启（" + left + "s）";
          el("saveCapsBtn").disabled = true;
          setBackgroundInert(true);
          if (criticalTimer) clearInterval(criticalTimer);

          const onKeyDown = (ev) => {
            if (ev.key === "Escape") {
              ev.preventDefault();
              cleanup(false);
              return;
            }
            if (ev.key === "Tab") {
              const focusables = okBtn.disabled ? [cancelBtn] : [cancelBtn, okBtn];
              const idx = focusables.indexOf(document.activeElement);
              if (ev.shiftKey) {
                ev.preventDefault();
                focusables[(idx <= 0 ? focusables.length : idx) - 1].focus();
              } else {
                ev.preventDefault();
                focusables[(idx + 1) % focusables.length].focus();
              }
            }
          };

          const cleanup = (accepted) => {
            if (criticalTimer) {
              clearInterval(criticalTimer);
              criticalTimer = null;
            }
            document.removeEventListener("keydown", onKeyDown, true);
            okBtn.onclick = null;
            cancelBtn.onclick = null;
            modal.className = "modal-backdrop";
            setBackgroundInert(false);
            el("saveCapsBtn").disabled = false;
            isConfirmingCritical = false;
            if (prevFocus && prevFocus.isConnected && typeof prevFocus.focus === "function") {
              try { prevFocus.focus(); } catch {}
            } else {
              try { el("saveCapsBtn").focus(); } catch {}
            }
            resolve(accepted);
          };

          criticalTimer = setInterval(() => {
            left -= 1;
            if (left <= 0) {
              clearInterval(criticalTimer);
              criticalTimer = null;
              okBtn.disabled = false;
              okBtn.textContent = "确认开启";
            } else {
              okBtn.textContent = "确认开启（" + left + "s）";
            }
          }, 1000);
          okBtn.onclick = () => cleanup(true);
          cancelBtn.onclick = () => cleanup(false);
          document.addEventListener("keydown", onKeyDown, true);
          modal.className = "modal-backdrop show";
          cancelBtn.focus();
        });
      };

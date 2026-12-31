      let currentState = null;
      const checkboxMap = new Map();

      const el = (id) => document.getElementById(id);
      const feedbackTimers = new Map();
      const setFeedback = (msg, kind, targetId, autoClearMs) => {
        const id = targetId || "feedback";
        const prev = feedbackTimers.get(id);
        if (prev) {
          clearTimeout(prev);
          feedbackTimers.delete(id);
        }
        const node = el(id);
        node.textContent = msg || "";
        node.className = kind ? "status-msg " + kind : "status-msg";
        const delay = typeof autoClearMs === "number" ? autoClearMs : (msg && kind !== "err" ? 3500 : 0);
        if (delay > 0) {
          feedbackTimers.set(
            id,
            setTimeout(() => {
              feedbackTimers.delete(id);
              node.textContent = "";
              node.className = "status-msg";
            }, delay),
          );
        }
      };

      const resolveEda = () => {
        try {
          if (typeof eda !== "undefined" && eda) return eda;
        } catch {
          // Ignore ReferenceError if lexical `eda` is absent
        }
        if (globalThis.eda) return globalThis.eda;
        try {
          if (globalThis.parent && globalThis.parent !== globalThis && globalThis.parent.eda) {
            return globalThis.parent.eda;
          }
        } catch {
          // Cross-origin parent access blocked
        }
        return undefined;
      };

      const callRpc = async (payload, timeoutMs = 15000) => {
        const edaObj = resolveEda();
        const api = edaObj && edaObj.sys_MessageBus;
        if (!api || typeof api.rpcCall !== "function") {
          throw new Error("当前编辑器版本不支持扩展私有消息总线，请重新打开设置面板。");
        }
        return await api.rpcCall(RPC_TOPIC, payload, timeoutMs);
      };

      const own = (map, key) => (map && Object.prototype.hasOwnProperty.call(map, key) ? map[key] : undefined);

      const snapGens = () => ({ myDenialsGen: denialsGen, myNotifyGen: notifyToggleGen, myPreviewGen: previewToggleGen, myTokenOptsGen: tokenOptsGen });
      const applyTokState = (s, gens, myGen) => {
        if (!s) return;
        if (myGen === syncGen) updateLiveStatus(s, gens);
        else { const p = Object.assign({}, currentState || {}, { rememberToken: Boolean(s.rememberToken), autoConnect: Boolean(s.autoConnect), hasSavedToken: Boolean(s.hasSavedToken) }); currentState = p; updateTokenPersistenceUi(p); }
        tokenOptsGen += 1;
      };
      const applyState = (state, opts) => {
        const prev = currentState;
        currentState = Object.assign({}, state, prev ? {
          recentDenials: prev.recentDenials,
          notifyOnDeny: typeof prev.notifyOnDeny === "boolean" ? prev.notifyOnDeny : state.notifyOnDeny,
          allowPreview: typeof prev.allowPreview === "boolean" ? prev.allowPreview : state.allowPreview,
          rememberToken: typeof prev.rememberToken === "boolean" ? prev.rememberToken : state.rememberToken,
          autoConnect: typeof prev.autoConnect === "boolean" ? prev.autoConnect : state.autoConnect,
          hasSavedToken: typeof prev.hasSavedToken === "boolean" ? prev.hasSavedToken : state.hasSavedToken,
          hasMemoryToken: typeof prev.hasMemoryToken === "boolean" ? prev.hasMemoryToken : state.hasMemoryToken,
        } : {});
        const keepUrl = Boolean(opts && opts.preserveUrlInput);
        if (!keepUrl) el("bridgeUrl").value = state.configuredUrl || "";
        el("presetSelect").value = safePreset(state.configuredPreset);
        overridesDraft = {};
        overridesDraft[safePreset(state.configuredPreset)] = Object.assign({}, state.overrides || {});
        lastDraftPreset = safePreset(state.configuredPreset);
        updateLiveStatus(state, opts);
        renderCaps(state);
        updateConfigPreview();
      };

      const refresh = async () => {
        const myGen = syncGen;
        const gens = snapGens();
        const initUrlDraft = el("bridgeUrl").value;
        const res = await callRpc({ action: "get_state" });
        if (myGen !== syncGen) return;
        if (!res || !res.ok) {
          throw new Error((res && res.error) || "无法读取扩展状态");
        }
        const preserveUrlInput = el("bridgeUrl").value !== initUrlDraft;
        applyState(res.state, Object.assign({}, gens, { preserveUrlInput }));
      };

      let syncGen = 0;
      let urlWriteGen = 0;
      let permWriteGen = 0;
      let connectPollTimer = null;
      let connectDeadlineTimer = null;
      let liveSyncInFlight = false;
      const stopConnectPoll = () => {
        if (connectPollTimer) {
          clearInterval(connectPollTimer);
          connectPollTimer = null;
        }
        if (connectDeadlineTimer) {
          clearTimeout(connectDeadlineTimer);
          connectDeadlineTimer = null;
        }
      };
      const setPermControlsDisabled = (disabled) => {
        el("presetSelect").disabled = disabled;
        const capById = new Map();
        if (currentState && Array.isArray(currentState.capabilities)) {
          for (const c of currentState.capabilities) capById.set(c.id, c);
        }
        for (const [capId, cb] of checkboxMap.entries()) {
          const cap = capById.get(capId);
          if (!cap || cap.cliScope === "cli-only" || EXT_MODE_UNSUPPORTED_CAPS.has(cap.id)) {
            cb.disabled = true;
          } else {
            cb.disabled = disabled;
          }
        }
      };
      let denialsGen = 0;
      let clearDenialsInFlight = false;
      let saveUrlInFlight = false;
      let saveCapsInFlight = false;
      let connectInFlight = false;
      let disconnectInFlight = false;
      let resetInFlight = false;
      let refreshInFlight = false;
      let recheckInFlight = false;
      let notifyToggleGen = 0;
      let previewToggleGen = 0;
      let previewToggleInFlight = false;
      let tokenOptsGen = 0;
      let tokenOptsInFlight = false;
      let clearSavedTokenInFlight = false;

      const startConnectPoll = () => {
        stopConnectPoll();
        const myGen = ++syncGen;
        const pollStartedAt = Date.now();
        let attempts = 0;
        let pollInFlight = false;
        const myDeadlineTimer = setTimeout(() => {
          if (myGen !== syncGen || isConfirmingCritical) {
            if (connectDeadlineTimer === myDeadlineTimer) {
              connectDeadlineTimer = null;
            }
            return;
          }
          stopConnectPoll();
          syncGen += 1;
          setFeedback("暂未连上，请确认转接程序已以 --adapter ext 模式启动（--adapter cli 模式不监听桥接端口，本插件连不上）、地址和口令一致。", "err");
        }, 20000);
        connectDeadlineTimer = myDeadlineTimer;
        const myTimer = setInterval(async () => {
          if (myGen !== syncGen) {
            clearInterval(myTimer);
            if (connectPollTimer === myTimer) {
              connectPollTimer = null;
            }
            return;
          }
          if (Date.now() - pollStartedAt >= 20000 && !isConfirmingCritical) {
            stopConnectPoll();
            syncGen += 1;
            setFeedback("暂未连上，请确认转接程序已以 --adapter ext 模式启动（--adapter cli 模式不监听桥接端口，本插件连不上）、地址和口令一致。", "err");
            return;
          }
          if (pollInFlight || isConfirmingCritical) return;
          pollInFlight = true;
          attempts += 1;
          const gens = snapGens();
          try {
            const res = await callRpc({ action: "get_state" });
            if (myGen !== syncGen) return;
            if (res && res.ok && res.state) {
              updateLiveStatus(res.state, gens);
              if (res.state.connected) {
                stopConnectPoll();
                setFeedback("已成功连接 AI 助手。", "ok");
                return;
              }
              if (res.state.externalInteraction === false) {
                stopConnectPoll();
                setFeedback("未开启「允许外部交互」权限，请先在扩展管理器勾选后再试。", "err");
                return;
              }
              if (typeof res.state.lastConnectError === "string" && res.state.lastConnectError) {
                stopConnectPoll();
                setFeedback(res.state.lastConnectError, "err");
                return;
              }
            }
          } catch {
            // Keep retrying briefly
          } finally {
            pollInFlight = false;
          }
          if (myGen === syncGen && attempts >= 30) {
            stopConnectPoll();
            setFeedback("暂未连上，请确认转接程序已以 --adapter ext 模式启动（--adapter cli 模式不监听桥接端口，本插件连不上）、地址和口令一致。", "err");
          }
        }, 400);
        connectPollTimer = myTimer;
      };

      // Non-destructive background status sync so users don't have to spam "刷新".
      const liveSyncTimer = setInterval(async () => {
        if (connectPollTimer || liveSyncInFlight || isConfirmingCritical) return;
        liveSyncInFlight = true;
        const myGen = syncGen;
        const gens = snapGens();
        try {
          const res = await callRpc({ action: "get_state" });
          if (myGen !== syncGen) return;
          if (res && res.ok && res.state) {
            updateLiveStatus(res.state, gens);
          }
        } catch {
          // Ignore transient polling failures
        } finally {
          liveSyncInFlight = false;
        }
      }, 2500);
      const cleanupPanelTimers = (ev) => {
        if (ev && ev.persisted) return;
        syncGen += 1;
        stopConnectPoll();
        clearInterval(liveSyncTimer);
        if (criticalTimer) {
          clearInterval(criticalTimer);
          criticalTimer = null;
        }
        if (focusHighlightTimer) {
          clearTimeout(focusHighlightTimer);
          focusHighlightTimer = null;
        }
        setBackgroundInert(false);
        for (const t of feedbackTimers.values()) clearTimeout(t);
        feedbackTimers.clear();
      };
      window.addEventListener("pagehide", cleanupPanelTimers);

      el("bridgeUrl").addEventListener("input", updateConfigPreview);
      el("presetSelect").addEventListener("change", () => {
        if (!currentState || !Array.isArray(currentState.capabilities)) {
          updateConfigPreview();
          return;
        }
        if (lastDraftPreset) {
          overridesDraft[lastDraftPreset] = buildOverridesFromUi(lastDraftPreset);
        }
        const nextPreset = safePreset(el("presetSelect").value);
        lastDraftPreset = nextPreset;
        const remembered = own(overridesDraft, nextPreset) || {};
        renderCaps(Object.assign({}, currentState, { overrides: remembered }));
        updateConfigPreview();
      });

      el("saveBtn").addEventListener("click", async () => {
        if (isConfirmingCritical || saveUrlInFlight) return;
        saveUrlInFlight = true;
        el("saveBtn").disabled = true;
        const myGen = syncGen;
        const myUrlWriteGen = ++urlWriteGen;
        const gens = snapGens();
        try {
          const bridgeUrl = el("bridgeUrl").value.trim();
          const res = await callRpc({ action: "save_url", bridgeUrl });
          if (myUrlWriteGen !== urlWriteGen) return;
          if (!res || !res.ok) {
            if (myGen === syncGen) setFeedback((res && res.error) || "保存地址失败", "err");
            return;
          }
          currentState = Object.assign({}, currentState || {}, { configuredUrl: res.state.configuredUrl });
          if (el("bridgeUrl").value.trim() === bridgeUrl) {
            el("bridgeUrl").value = res.state.configuredUrl || "";
          }
          if (myGen === syncGen) {
            stopConnectPoll();
            syncGen += 1;
            updateLiveStatus(res.state, gens);
            setFeedback("地址已保存（如地址有变动已安全断开旧连接）。", "ok");
          }
          updateConfigPreview();
        } catch (err) {
          if (myGen === syncGen) {
            setFeedback(err && err.message ? err.message : String(err), "err");
          }
        } finally {
          saveUrlInFlight = false;
          el("saveBtn").disabled = false;
        }
      });

      el("saveCapsBtn").addEventListener("click", async () => {
        if (isConfirmingCritical || saveCapsInFlight || resetInFlight || refreshInFlight) return;
        if (!currentState || !Array.isArray(currentState.capabilities)) {
          setFeedback("尚未读取到当前权限状态，请先点击刷新重试。", "err", "capFeedback");
          return;
        }
        const snapshotPreset = safePreset(el("presetSelect").value);
        const snapshotOverrides = buildOverridesFromUi(snapshotPreset);
        const criticalCaps = getEnabledCriticalCaps();
        if (criticalCaps.length > 0) {
          const accepted = await confirmCriticalSave(criticalCaps);
          if (!accepted) {
            setFeedback("已取消保存，极高风险开关未生效。", "", "capFeedback");
            return;
          }
          if (saveCapsInFlight || resetInFlight || refreshInFlight || !currentState || !Array.isArray(currentState.capabilities)) {
            return;
          }
        }
        saveCapsInFlight = true;
        el("saveCapsBtn").disabled = true;
        setPermControlsDisabled(true);
        const myGen = syncGen;
        const myPermWriteGen = ++permWriteGen;
        const gens = snapGens();
        try {
          const res = await callRpc({
            action: "save_permissions",
            preset: snapshotPreset,
            overrides: snapshotOverrides,
          });
          if (myPermWriteGen !== permWriteGen) return;
          if (!res || !res.ok) {
            if (myGen === syncGen) setFeedback((res && res.error) || "保存权限设置失败", "err", "capFeedback");
            return;
          }
          currentState = Object.assign({}, currentState || {}, {
            configuredPreset: res.state.configuredPreset,
            overrides: res.state.overrides,
          });
          overridesDraft = {};
          overridesDraft[safePreset(res.state.configuredPreset)] = Object.assign({}, res.state.overrides || {});
          lastDraftPreset = safePreset(res.state.configuredPreset);
          el("presetSelect").value = safePreset(res.state.configuredPreset);
          if (myGen === syncGen) {
            stopConnectPoll();
            syncGen += 1;
            updateLiveStatus(res.state, gens);
          }
          renderCaps(res.state);
          updateConfigPreview();
          setFeedback("权限设置已保存。", "ok", "capFeedback");
        } catch (err) {
          if (myGen === syncGen) {
            setFeedback(err && err.message ? err.message : String(err), "err", "capFeedback");
          }
        } finally {
          saveCapsInFlight = false;
          el("saveCapsBtn").disabled = false;
          setPermControlsDisabled(false);
        }
      });

      el("notifyOnDenyToggle").addEventListener("change", async () => {
        if (isConfirmingCritical) { el("notifyOnDenyToggle").checked = lastConfirmedNotifyOnDeny; return; }
        const myGen = syncGen;
        const myToggleGen = ++notifyToggleGen;
        const gens = snapGens();
        const nextVal = el("notifyOnDenyToggle").checked;
        try {
          const res = await callRpc({ action: "set_notify_on_deny", notifyOnDeny: nextVal });
          if (myToggleGen !== notifyToggleGen) return;
          if (!res || !res.ok) { el("notifyOnDenyToggle").checked = lastConfirmedNotifyOnDeny; return setFeedback((res && res.error) || "保存提示开关失败", "err"); }
          const v = res.state && typeof res.state.notifyOnDeny === "boolean" ? res.state.notifyOnDeny : nextVal;
          if (myGen === syncGen) updateLiveStatus(res.state, gens);
          else { lastConfirmedNotifyOnDeny = v; el("notifyOnDenyToggle").checked = v; if (currentState) currentState.notifyOnDeny = v; }
          notifyToggleGen += 1;
        } catch (err) {
          if (myToggleGen !== notifyToggleGen) return;
          el("notifyOnDenyToggle").checked = lastConfirmedNotifyOnDeny;
          setFeedback(err && err.message ? err.message : String(err), "err");
        }
      });

      el("allowPreviewToggle").addEventListener("change", async () => {
        if (isConfirmingCritical || previewToggleInFlight) {
          el("allowPreviewToggle").checked = lastConfirmedAllowPreview;
          return;
        }
        previewToggleInFlight = true;
        el("allowPreviewToggle").disabled = true;
        const myGen = syncGen;
        const myPreviewGen = ++previewToggleGen;
        const gens = snapGens();
        const nextVal = el("allowPreviewToggle").checked;
        const wasConnected = Boolean(currentState && currentState.connected);
        try {
          const res = await callRpc({ action: "set_preview", allowPreview: nextVal });
          if (myPreviewGen !== previewToggleGen) return;
          if (!res || !res.ok) {
            el("allowPreviewToggle").checked = lastConfirmedAllowPreview;
            if (res && res.state && myGen === syncGen) updateLiveStatus(res.state, gens);
            previewToggleGen += 1;
            return setFeedback((res && res.error) || "保存预览接口开关失败", "err", "capFeedback");
          }
          const confirmed = res.state && typeof res.state.allowPreview === "boolean" ? res.state.allowPreview : nextVal;
          lastConfirmedAllowPreview = confirmed;
          el("allowPreviewToggle").checked = confirmed;
          if (currentState) currentState.allowPreview = confirmed;
          else currentState = { allowPreview: confirmed };
          let dropped = false;
          let stayedOn = false;
          if (myGen === syncGen) { stopConnectPoll(); syncGen += 1; updateLiveStatus(res.state, gens); previewToggleGen += 1; dropped = wasConnected && res.state && !res.state.connected; stayedOn = wasConnected && res.state && res.state.connected; }
          else { previewToggleGen += 1; }
          const tail = dropped ? "；旧连接已安全断开" : (stayedOn ? "；已立即生效" : "");
          setFeedback(confirmed ? "已开启预览接口门禁（需与上方对应权限同时开启" + tail + "）。" : "已关闭预览接口门禁" + (tail ? "（" + tail.slice(1) + "）。" : "。"), "ok", "capFeedback");
        } catch (err) {
          if (myPreviewGen !== previewToggleGen) return;
          el("allowPreviewToggle").checked = lastConfirmedAllowPreview;
          setFeedback(err && err.message ? err.message : String(err), "err", "capFeedback");
        } finally {
          previewToggleInFlight = false;
          el("allowPreviewToggle").disabled = false;
        }
      });

      el("rememberTokenToggle").addEventListener("change", async () => {
        if (isConfirmingCritical || tokenOptsInFlight || clearSavedTokenInFlight) {
          el("rememberTokenToggle").checked = lastConfirmedRememberToken;
          return;
        }
        const wantRemember = el("rememberTokenToggle").checked;
        if (wantRemember) {
          const accepted = await confirmRememberToken();
          if (!accepted || tokenOptsInFlight || clearSavedTokenInFlight) {
            el("rememberTokenToggle").checked = lastConfirmedRememberToken;
            if (!accepted) setFeedback("已取消开启记住口令，口令仍仅保存在内存中。", "");
            return;
          }
        }
        tokenOptsInFlight = true;
        el("rememberTokenToggle").disabled = true;
        el("autoConnectToggle").disabled = true;
        const myGen = syncGen;
        const myTokenGen = ++tokenOptsGen;
        const gens = snapGens();
        try {
          const payload = wantRemember
            ? { action: "set_token_options", rememberToken: true, autoConnect: false, confirmRisk: true }
            : { action: "set_token_options", rememberToken: false, autoConnect: false };
          const res = await callRpc(payload);
          if (myTokenGen !== tokenOptsGen) return;
          if (!res || !res.ok) {
            if (res && res.state) applyTokState(res.state, gens, myGen);
            else { el("rememberTokenToggle").checked = lastConfirmedRememberToken; el("autoConnectToggle").checked = lastConfirmedAutoConnect; }
            return setFeedback((res && res.error) || "保存记住口令设置失败", "err");
          }
          applyTokState(res.state, gens, myGen);
          if (wantRemember) {
            setFeedback(
              res.tokenSavedNow
                ? "已开启记住口令并将当前已验证口令明文保存到本机扩展配置（自动连接仍需手动勾选）。"
                : "已开启记住口令；成功连接一次后将自动保存到本机（自动连接仍需手动勾选）。",
              "ok",
            );
          } else {
            setFeedback("已关闭记住口令，并清除已保存口令与自动连接。", "ok");
          }
        } catch (err) {
          if (myTokenGen !== tokenOptsGen) return;
          el("rememberTokenToggle").checked = lastConfirmedRememberToken;
          el("autoConnectToggle").checked = lastConfirmedAutoConnect;
          setFeedback(err && err.message ? err.message : String(err), "err");
        } finally {
          tokenOptsInFlight = false;
          el("rememberTokenToggle").disabled = false;
          el("autoConnectToggle").disabled = !lastConfirmedRememberToken;
        }
      });

      el("autoConnectToggle").addEventListener("change", async () => {
        if (isConfirmingCritical || tokenOptsInFlight || clearSavedTokenInFlight || !lastConfirmedRememberToken) {
          el("autoConnectToggle").checked = lastConfirmedAutoConnect;
          return;
        }
        const nextAuto = el("autoConnectToggle").checked;
        tokenOptsInFlight = true;
        el("autoConnectToggle").disabled = true;
        const myGen = syncGen;
        const myTokenGen = ++tokenOptsGen;
        const gens = snapGens();
        try {
          const res = await callRpc({ action: "set_token_options", rememberToken: true, autoConnect: nextAuto });
          if (myTokenGen !== tokenOptsGen) return;
          if (!res || !res.ok) {
            if (res && res.state) applyTokState(res.state, gens, myGen);
            else el("autoConnectToggle").checked = lastConfirmedAutoConnect;
            return setFeedback((res && res.error) || "保存自动连接设置失败", "err");
          }
          applyTokState(res.state, gens, myGen);
          setFeedback(
            nextAuto ? "已开启启动时自动连接（仅静默连接，失败不弹窗）。" : "已关闭启动时自动连接。",
            "ok",
          );
        } catch (err) {
          if (myTokenGen !== tokenOptsGen) return;
          el("autoConnectToggle").checked = lastConfirmedAutoConnect;
          setFeedback(err && err.message ? err.message : String(err), "err");
        } finally {
          tokenOptsInFlight = false;
          el("autoConnectToggle").disabled = !lastConfirmedRememberToken;
        }
      });

      el("clearSavedTokenBtn").addEventListener("click", async () => {
        if (isConfirmingCritical || clearSavedTokenInFlight || tokenOptsInFlight) return;
        clearSavedTokenInFlight = true;
        el("clearSavedTokenBtn").disabled = true;
        const myGen = syncGen;
        const myTokenGen = ++tokenOptsGen;
        const gens = snapGens();
        try {
          const res = await callRpc({ action: "clear_saved_token" });
          if (myTokenGen !== tokenOptsGen) return;
          if (!res || !res.ok) {
            if (res && res.state) applyTokState(res.state, gens, myGen);
            return setFeedback((res && res.error) || "清除已保存口令失败", "err");
          }
          applyTokState(res.state, gens, myGen);
          setFeedback(
            res.keptActiveConnection
              ? "已清除已保存口令并关闭自动连接（当前活动连接未中断，如需断开请点「断开连接」）。"
              : "已清除已保存口令并关闭自动连接。",
            "ok",
          );
        } catch (err) {
          if (myTokenGen !== tokenOptsGen) return;
          setFeedback(err && err.message ? err.message : String(err), "err");
        } finally {
          clearSavedTokenInFlight = false;
          el("clearSavedTokenBtn").disabled = !(currentState && (currentState.hasSavedToken || currentState.rememberToken));
        }
      });

      el("clearDenialsBtn").addEventListener("click", async () => {
        if (isConfirmingCritical || clearDenialsInFlight) return;
        clearDenialsInFlight = true;
        el("clearDenialsBtn").disabled = true;
        try {
          const res = await callRpc({ action: "clear_denials" });
          if (!res || !res.ok) {
            setFeedback((res && res.error) || "清空拦截记录失败", "err");
            return;
          }
          denialsGen += 1;
          const nextList = res.state && Array.isArray(res.state.recentDenials) ? res.state.recentDenials : [];
          if (currentState) currentState.recentDenials = nextList;
          renderDenials(nextList);
        } catch (err) {
          setFeedback(err && err.message ? err.message : String(err), "err");
        } finally {
          clearDenialsInFlight = false;
          el("clearDenialsBtn").disabled = false;
        }
      });

      el("connectBtn").addEventListener("click", async () => {
        if (isConfirmingCritical || connectInFlight) return;
        const enteredUrl = el("bridgeUrl").value.trim();
        if (!enteredUrl) {
          setFeedback("请先填写本机服务地址。", "err");
          return;
        }
        connectInFlight = true;
        el("connectBtn").disabled = true;
        stopConnectPoll();
        const myConnectGen = ++syncGen;
        let inUrlSave = false;
        let myUrlWriteGen = urlWriteGen;
        try {
          if (!currentState || enteredUrl !== currentState.configuredUrl) {
            myUrlWriteGen = ++urlWriteGen;
            inUrlSave = true;
            const gens = snapGens();
            const urlRes = await callRpc({ action: "save_url", bridgeUrl: enteredUrl });
            inUrlSave = false;
            if (myConnectGen !== syncGen || myUrlWriteGen !== urlWriteGen) return;
            if (!urlRes || !urlRes.ok) {
              setFeedback((urlRes && urlRes.error) || "服务地址无效，未发起连接", "err");
              return;
            }
            currentState = Object.assign({}, currentState || {}, { configuredUrl: urlRes.state.configuredUrl });
            if (el("bridgeUrl").value.trim() === enteredUrl) {
              el("bridgeUrl").value = urlRes.state.configuredUrl || "";
            }
            updateLiveStatus(urlRes.state, gens);
            updateConfigPreview();
          }
          const tokInput = el("tokenInput");
          const token = tokInput.value.trim();
          tokInput.value = "";
          const gens = snapGens();
          const res = await callRpc(
            { action: "connect", ...(token ? { token } : {}) },
            token ? 15000 : 60000,
          );
          if (myConnectGen !== syncGen) return;
          if (res && res.state) updateLiveStatus(res.state, gens);
          if (!res || !res.ok) {
            setFeedback((res && res.error) || "连接发起失败", "err");
            return;
          }
          if (res.state && res.state.connected) {
            setFeedback("已成功连接 AI 助手。", "ok");
          } else {
            setFeedback("正在连接 AI 助手，状态将自动刷新...", "ok", "feedback", 0);
            startConnectPoll();
          }
        } catch (err) {
          if (inUrlSave && myUrlWriteGen !== urlWriteGen) return;
          if (myConnectGen === syncGen) {
            setFeedback(err && err.message ? err.message : String(err), "err");
          }
        } finally {
          connectInFlight = false;
          el("connectBtn").disabled = false;
        }
      });

      el("disconnectBtn").addEventListener("click", async () => {
        if (isConfirmingCritical || disconnectInFlight) return;
        disconnectInFlight = true;
        el("disconnectBtn").disabled = true;
        stopConnectPoll();
        const myDisconnectGen = ++syncGen;
        try {
          const gens = snapGens();
          el("tokenInput").value = "";
          const res = await callRpc({ action: "disconnect" });
          if (myDisconnectGen !== syncGen) return;
          if (!res || !res.ok) {
            setFeedback((res && res.error) || "断开失败", "err");
            return;
          }
          updateLiveStatus(res.state, gens);
          setFeedback(
            res.state && res.state.hasSavedToken
              ? "已断开连接（已保留本机记住的口令；如需彻底删除请点「清除已保存口令」）。"
              : "已断开连接并清空内存口令。",
            "ok",
          );
        } catch (err) {
          if (myDisconnectGen === syncGen) {
            setFeedback(err && err.message ? err.message : String(err), "err");
          }
        } finally {
          disconnectInFlight = false;
          el("disconnectBtn").disabled = false;
        }
      });

      el("resetBtn").addEventListener("click", async () => {
        if (isConfirmingCritical || resetInFlight || saveCapsInFlight || refreshInFlight) return;
        if (!currentState || !Array.isArray(currentState.capabilities)) {
          setFeedback("尚未读取到当前权限状态，请先点击刷新重试。", "err", "capFeedback");
          return;
        }
        resetInFlight = true;
        el("resetBtn").disabled = true;
        setPermControlsDisabled(true);
        const myGen = syncGen;
        const myPermWriteGen = ++permWriteGen;
        const gens = snapGens();
        try {
          const res = await callRpc({ action: "reset_overrides" });
          if (myPermWriteGen !== permWriteGen) return;
          if (!res || !res.ok) {
            if (myGen === syncGen) setFeedback((res && res.error) || "重置失败", "err", "capFeedback");
            return;
          }
          currentState = Object.assign({}, currentState || {}, {
            configuredPreset: res.state.configuredPreset,
            overrides: res.state.overrides,
          });
          overridesDraft = {};
          overridesDraft[safePreset(res.state.configuredPreset)] = {};
          lastDraftPreset = safePreset(res.state.configuredPreset);
          el("presetSelect").value = safePreset(res.state.configuredPreset);
          if (myGen === syncGen) {
            stopConnectPoll();
            syncGen += 1;
            updateLiveStatus(res.state, gens);
          }
          renderCaps(res.state);
          updateConfigPreview();
          setFeedback("已恢复已保存预设的默认开关。", "ok", "capFeedback");
        } catch (err) {
          if (myGen === syncGen) {
            setFeedback(err && err.message ? err.message : String(err), "err", "capFeedback");
          }
        } finally {
          resetInFlight = false;
          el("resetBtn").disabled = false;
          setPermControlsDisabled(false);
        }
      });

      el("refreshBtn").addEventListener("click", async () => {
        if (isConfirmingCritical || refreshInFlight || saveCapsInFlight || resetInFlight) return;
        refreshInFlight = true;
        el("refreshBtn").disabled = true;
        const myGen = syncGen;
        try {
          if (!currentState || !Array.isArray(currentState.capabilities)) {
            await refresh();
            if (myGen === syncGen) setFeedback("状态已刷新。", "ok");
            return;
          }
          const gens = snapGens();
          const res = await callRpc({ action: "get_state" });
          if (myGen !== syncGen) return;
          if (!res || !res.ok) throw new Error((res && res.error) || "无法读取扩展状态");
          applyState(res.state, gens);
          setFeedback("状态已刷新。", "ok");
        } catch (err) {
          if (myGen === syncGen) {
            setFeedback(err && err.message ? err.message : String(err), "err");
          }
        } finally {
          refreshInFlight = false;
          el("refreshBtn").disabled = false;
        }
      });

      el("recheckPermBtn").addEventListener("click", async () => {
        if (isConfirmingCritical || recheckInFlight) return;
        recheckInFlight = true;
        el("recheckPermBtn").disabled = true;
        const myGen = syncGen;
        try {
          const gens = snapGens();
          const res = await callRpc({ action: "get_state" });
          if (myGen !== syncGen) return;
          if (!res || !res.ok) throw new Error((res && res.error) || "检测失败");
          updateLiveStatus(res.state, gens);
          if (res.state.externalInteraction === true) {
            setFeedback("已检测到「允许外部交互」已开启，可以点击「连接 AI 助手」。", "ok");
          } else if (res.state.externalInteraction === false) {
            setFeedback("仍未开启「允许外部交互」，请在扩展管理器中勾选后重试。", "err");
          } else {
            setFeedback("当前版本无法提前探测，请直接尝试点击「连接 AI 助手」。", "ok");
          }
        } catch (err) {
          if (myGen === syncGen) {
            setFeedback(err && err.message ? err.message : String(err), "err");
          }
        } finally {
          recheckInFlight = false;
          el("recheckPermBtn").disabled = false;
        }
      });

      el("copyConfigBtn").addEventListener("click", () => {
        void copyText(buildMcpConfigJson(), "已复制 mcpServers JSON（口令保持占位符）。");
      });

      el("copyPromptBtn").addEventListener("click", () => {
        void copyText(buildAiPrompt(), "已复制给 AI 的接入提示词。");
      });

      let exportInFlight = false;
      el("exportBundleBtn").addEventListener("click", async () => {
        if (isConfirmingCritical || exportInFlight) return;
        exportInFlight = true;
        el("exportBundleBtn").disabled = true;
        try {
          const res = await callRpc({ action: "export_server_bundle" }, 120000);
          if (!res || !res.ok) {
            setFeedback((res && res.error) || "导出失败", "err", "setupFeedback");
            return;
          }
          setFeedback("已触发导出：" + (res.fileName || "转接程序.zip") + "，解压后配合上方配置即可使用。", "ok", "setupFeedback");
        } catch (err) {
          setFeedback(err && err.message ? err.message : String(err), "err", "setupFeedback");
        } finally {
          exportInFlight = false;
          el("exportBundleBtn").disabled = false;
        }
      });

      refresh().catch((err) => {
        if (syncGen > 0) return;
        el("statusText").textContent = "初始化失败";
        setFeedback(err && err.message ? err.message : String(err), "err");
      });

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { EdaLike } from "../src/dispatcher.js";
import {
  connectBridge,
  configureBridge,
  deactivate,
  disconnectBridge,
  openSettingsPanel,
} from "../src/index.js";
import { createFakeEda } from "./helpers/fake-eda.js";

describe("eda-extension settings RPC and denials", () => {
  let fake: ReturnType<typeof createFakeEda>;

  beforeEach(() => {
    fake = createFakeEda();
    (globalThis as { eda?: EdaLike }).eda = fake.eda;
  });

  afterEach(() => {
    deactivate();
    delete (globalThis as { eda?: EdaLike }).eda;
    vi.restoreAllMocks();
  });

  it("opens settings iframe panel on private message bus and enforces config/token hygiene", async () => {
    await openSettingsPanel();
    expect(fake.getPrivateBusCreated()).toBe(1);
    expect(fake.iframes.get("jlceda-typed-mcp-settings")?.file).toBe("/iframe/settings.html");

    const rpc = fake.rpcServices.get("jlceda-typed-mcp.settings");
    expect(rpc).toBeTypeOf("function");

    // Reopening shows existing iframe instead of recreating
    await openSettingsPanel();
    expect(fake.iframes.size).toBe(1);

    // Rejects non-loopback URL and invalid preset
    expect(await rpc!({ action: "save_config", bridgeUrl: "ws://evil.example:8765/bridge/ws", preset: "review", overrides: {} })).toMatchObject({
      ok: false,
    });
    expect(await rpc!({ action: "save_config", bridgeUrl: "ws://127.0.0.1:8765/bridge/ws", preset: "admin", overrides: {} })).toMatchObject({
      ok: false,
    });

    // Sanitizes __proto__ and unknown override keys, persists valid ones
    const badOverrides = JSON.parse('{"__proto__":{"polluted":true},"fake.cap":true,"commerce.order":true}');
    const saved = (await rpc!({
      action: "save_config",
      bridgeUrl: "ws://127.0.0.1:8766/bridge/ws",
      preset: "review",
      overrides: badOverrides,
    })) as { ok: boolean; state: { configuredUrl: string; overrides: Record<string, boolean>; capabilities: unknown[] } };
    expect(saved.ok).toBe(true);
    expect(saved.state.configuredUrl).toBe("ws://127.0.0.1:8766/bridge/ws");
    expect(saved.state.overrides).toEqual({ "commerce.order": true });
    expect(saved.state.capabilities).toHaveLength(28);

    // When external interactions are disabled (register throws), RPC returns ok:false with clear guidance
    fake.setWsRegisterThrow(new Error("External interaction disabled"));
    const deniedConn = (await rpc!({ action: "connect", token: "ext-perm-check-token-123456" })) as { ok: boolean; error?: string };
    expect(deniedConn.ok).toBe(false);
    expect(deniedConn.error).toContain("允许外部交互");
    fake.setWsRegisterThrow(undefined);

    // Connect with ephemeral token; get_state must NEVER expose the token
    const preSt = (await rpc!({ action: "get_state" })) as {
      ok: boolean;
      state: { environment?: { isWeb: boolean; hasFileSystem: boolean; editorVersion?: string } | null };
    };
    expect(preSt.ok).toBe(true);
    expect(preSt.state.environment).toEqual({ isWeb: false, hasFileSystem: true, editorVersion: "4.1.148" });
    const secret = "ephemeral-panel-token-123456";
    const conn = (await rpc!({ action: "connect", token: secret })) as { ok: boolean; state: unknown };
    expect(conn.ok).toBe(true);
    expect(JSON.stringify(conn.state)).not.toContain(secret);
    const st = (await rpc!({ action: "get_state" })) as { ok: boolean; state: unknown };
    expect(JSON.stringify(st.state)).not.toContain(secret);

    // Reset overrides clears stored overrides and disconnects active socket
    const reset = (await rpc!({ action: "reset_overrides" })) as { ok: boolean; state: { overrides: Record<string, boolean> } };
    expect(reset.ok).toBe(true);
    expect(reset.state.overrides).toEqual({});
    expect(fake.closed.some((c) => c.reason === "reconfigured")).toBe(true);

    // Export server bundle gracefully fails when asset is absent, succeeds when present
    expect(await rpc!({ action: "export_server_bundle" })).toMatchObject({ ok: false });
    const savedFiles: Array<{ name?: string; size: number }> = [];
    fake.eda.sys_FileSystem!.getExtensionFile = async (uri: string) =>
      uri === "assets/jlceda-typed-mcp-server.zip" ? new File(["zip-bytes"], "server.zip") : undefined;
    fake.eda.sys_FileSystem!.saveFile = async (data: Blob, fileName?: string) => {
      savedFiles.push({ ...(fileName !== undefined ? { name: fileName } : {}), size: data.size });
    };
    expect(await rpc!({ action: "export_server_bundle" })).toMatchObject({
      ok: true,
      fileName: "jlceda-typed-mcp-server_v0.1.0.zip",
      size: 9,
    });
    expect(savedFiles).toHaveLength(1);

    // Close & deactivate tear down iframe cleanly
    expect(await rpc!({ action: "close" })).toEqual({ ok: true });
    expect(fake.iframes.size).toBe(0);
    await openSettingsPanel();
    expect(fake.iframes.size).toBe(1);
    deactivate();
    expect(fake.iframes.size).toBe(0);
    // Shared private message bus must NOT be torn down by a single context's deactivate().
    expect(fake.getPrivateBusRemoved()).toBe(0);
  });

  it("records denied in-editor invocations in memory, emits optional toast, and supports clearing", async () => {
    await openSettingsPanel();
    const rpc = fake.rpcServices.get("jlceda-typed-mcp.settings")!;
    await rpc({ action: "save_config", bridgeUrl: "ws://127.0.0.1:8765/bridge/ws", preset: "review", overrides: {} });
    await connectBridge("deny-log-token-12345678");
    const sock = fake.sockets[fake.sockets.length - 1]!;
    sock.onOpen();
    await sock.onMessage({ data: JSON.stringify({ type: "auth_ok" }) } as MessageEvent);

    // Send a denied mutating invoke containing sensitive dummy arg to verify args are never logged
    await sock.onMessage({
      data: JSON.stringify({
        type: "invoke",
        id: "deny-1",
        namespace: "pcb_ManufactureData",
        method: "placePcbOrder",
        args: { params: ["SECRET_ARG_NEVER_LOG"] },
      }),
    } as MessageEvent);

    const st1 = (await rpc({ action: "get_state" })) as {
      ok: boolean;
      state: { notifyOnDeny: boolean; recentDenials: Array<{ surface: string; capability?: string; code: string }> };
    };
    expect(st1.state.notifyOnDeny).toBe(true);
    expect(st1.state.recentDenials).toHaveLength(1);
    expect(st1.state.recentDenials[0]).toMatchObject({
      surface: "pcb_ManufactureData.placePcbOrder",
      capability: "commerce.order",
      code: "capability_disabled",
    });
    expect(JSON.stringify(st1.state.recentDenials)).not.toContain("SECRET_ARG_NEVER_LOG");
    expect(fake.toasts.some((t) => t.includes("极高风险") && t.includes("commerce.order"))).toBe(true);
    expect(fake.toasts.some((t) => t.includes("commerce.order") && t.includes("按需开启"))).toBe(false);

    // Non-critical denial still nudges user toward settings panel
    fake.eda.pcb_Document = { save: async () => true };
    await sock.onMessage({
      data: JSON.stringify({
        type: "invoke",
        id: "deny-2",
        namespace: "pcb_Document",
        method: "save",
        args: { params: [] },
      }),
    } as MessageEvent);
    expect(fake.toasts.some((t) => t.includes("需授权 design.pcb_edit") && t.includes("按需开启"))).toBe(true);

    // Disable notifyOnDeny, clear cooldown first, and verify subsequent denied invoke emits NO toast
    const toggled = (await rpc({ action: "set_notify_on_deny", notifyOnDeny: false })) as {
      ok: boolean;
      state: { notifyOnDeny: boolean };
    };
    expect(toggled.state.notifyOnDeny).toBe(false);
    await rpc({ action: "clear_denials" });
    const toastCountBeforeSilentDeny = fake.toasts.length;
    await sock.onMessage({
      data: JSON.stringify({
        type: "invoke",
        id: "deny-silent",
        namespace: "pcb_ManufactureData",
        method: "placePcbOrder",
        args: { params: [] },
      }),
    } as MessageEvent);
    expect(fake.toasts).toHaveLength(toastCountBeforeSilentDeny);
    const cleared = (await rpc({ action: "clear_denials" })) as {
      ok: boolean;
      state: { recentDenials: unknown[] };
    };
    expect(cleared.state.recentDenials).toHaveLength(0);
  });

  it("isolates save_url from save_permissions, preserves omitted overrides, and validates notifyOnDeny", async () => {
    await openSettingsPanel();
    const rpc = fake.rpcServices.get("jlceda-typed-mcp.settings")!;

    const init = (await rpc({
      action: "save_config",
      bridgeUrl: "ws://127.0.0.1:8765/bridge/ws",
      preset: "standard",
      overrides: { "design.pcb_delete": true },
      notifyOnDeny: false,
    })) as { ok: boolean; state: Record<string, unknown> };
    expect(init.ok).toBe(true);

    // save_url MUST ignore extra permission/notify fields
    const afterUrl = (await rpc({
      action: "save_url",
      bridgeUrl: "ws://127.0.0.1:8777/bridge/ws",
      preset: "strict",
      overrides: {},
      notifyOnDeny: true,
    })) as {
      ok: boolean;
      state: { configuredUrl: string; configuredPreset: string; overrides: Record<string, boolean>; notifyOnDeny: boolean };
    };
    expect(afterUrl.ok).toBe(true);
    expect(afterUrl.state.configuredUrl).toBe("ws://127.0.0.1:8777/bridge/ws");
    expect(afterUrl.state.configuredPreset).toBe("standard");
    expect(afterUrl.state.overrides).toEqual({ "design.pcb_delete": true });
    expect(afterUrl.state.notifyOnDeny).toBe(false);

    // Connect, then saving identical URL must NOT drop/orphan the active socket
    await connectBridge("keep-alive-token-123456");
    const sock = fake.sockets[fake.sockets.length - 1]!;
    sock.onOpen();
    await sock.onMessage({ data: JSON.stringify({ type: "auth_ok" }) } as MessageEvent);
    const sameUrl = (await rpc({ action: "save_url", bridgeUrl: "ws://127.0.0.1:8777/bridge/ws" })) as {
      ok: boolean;
      state: { connected: boolean; activeUrl: string | null };
    };
    expect(sameUrl.ok).toBe(true);
    expect(sameUrl.state.connected).toBe(true);
    await sock.onMessage({
      data: JSON.stringify({ type: "invoke", id: "after-noop-save", namespace: "dmt_Project", method: "getCurrentProjectInfo", args: {} }),
    } as MessageEvent);
    expect(fake.sent.some((m) => JSON.parse(m.raw).id === "after-noop-save")).toBe(true);

    // save_permissions MUST ignore bridgeUrl and preserve overrides when omitted
    const permKeep = (await rpc({
      action: "save_permissions",
      bridgeUrl: "ws://127.0.0.1:9999/bridge/ws",
      preset: "review",
    })) as { ok: boolean; state: { configuredUrl: string; configuredPreset: string; overrides: Record<string, boolean> } };
    expect(permKeep.ok).toBe(true);
    expect(permKeep.state.configuredUrl).toBe("ws://127.0.0.1:8777/bridge/ws");
    expect(permKeep.state.configuredPreset).toBe("review");
    expect(permKeep.state.overrides).toEqual({ "design.pcb_delete": true });
    expect(fake.closed.some((c) => c.reason === "reconfigured")).toBe(true);

    // save_permissions with overrides: null clears overrides
    const permClear = (await rpc({
      action: "save_permissions",
      preset: "review",
      overrides: null,
    })) as { ok: boolean; state: { overrides: Record<string, boolean> } };
    expect(permClear.ok).toBe(true);
    expect(permClear.state.overrides).toEqual({});

    // save_config with omitted overrides preserves existing overrides
    await rpc({
      action: "save_permissions",
      preset: "review",
      overrides: { "design.sch_delete": true },
    });
    const cfgKeep = (await rpc({
      action: "save_config",
      bridgeUrl: "ws://127.0.0.1:8765/bridge/ws",
      preset: "review",
    })) as { ok: boolean; state: { overrides: Record<string, boolean> } };
    expect(cfgKeep.ok).toBe(true);
    expect(cfgKeep.state.overrides).toEqual({ "design.sch_delete": true });

    // Malformed non-plain-object overrides MUST be rejected instead of wiping existing overrides
    expect(await rpc({ action: "save_permissions", preset: "review", overrides: "bad" })).toMatchObject({ ok: false });
    expect(await rpc({ action: "save_permissions", preset: "review", overrides: [] })).toMatchObject({ ok: false });
    expect(await rpc({ action: "save_permissions", preset: "review", overrides: new Date() })).toMatchObject({ ok: false });
    expect(await rpc({ action: "save_permissions", preset: "review", overrides: new Map() })).toMatchObject({ ok: false });
    expect(((await rpc({ action: "get_state" })) as { state: { overrides: Record<string, boolean> } }).state.overrides).toEqual({
      "design.sch_delete": true,
    });

    // Async persistConfig returning false or rejecting MUST surface ok: false
    fake.setStorageSetImpl(async () => false);
    expect(await rpc({ action: "save_url", bridgeUrl: "ws://127.0.0.1:8788/bridge/ws" })).toMatchObject({ ok: false });
    fake.setStorageSetImpl(async () => {
      throw new Error("storage write rejected");
    });
    expect(await rpc({ action: "save_permissions", preset: "strict", overrides: {} })).toMatchObject({ ok: false });
    fake.setStorageSetImpl(undefined);

    // set_notify_on_deny strictly requires boolean
    expect(await rpc({ action: "set_notify_on_deny", notifyOnDeny: "false" })).toMatchObject({ ok: false });
    expect(((await rpc({ action: "get_state" })) as { state: { notifyOnDeny: boolean } }).state.notifyOnDeny).toBe(false);

    // configureBridge preserves notifyOnDeny: false and uses official 7-arg showInputDialog signature
    fake.dialogCalls.length = 0;
    fake.dialogQueue.push("ws://127.0.0.1:8765/bridge/ws", "strict");
    await configureBridge();
    expect(fake.dialogCalls[0]).toMatchObject({ title: "配置本机服务地址", type: "text", value: "ws://127.0.0.1:8765/bridge/ws" });
    expect(fake.dialogCalls[1]).toMatchObject({ title: "配置权限预设", type: "text", value: "review" });
    expect((fake.storage.get("jlceda-typed-mcp.bridge-config") as { notifyOnDeny: boolean }).notifyOnDeny).toBe(false);

    // save_permissions with overrides: {} clears overrides and disconnects active socket when overrides change
    await rpc({ action: "save_permissions", preset: "review", overrides: { "design.pcb_edit": true } });
    await connectBridge("ov-change-token-123456");
    const ovSock = fake.sockets[fake.sockets.length - 1]!;
    ovSock.onOpen();
    await ovSock.onMessage({ data: JSON.stringify({ type: "auth_ok" }) } as MessageEvent);
    const closedBeforeOv = fake.closed.length;
    const permEmptyObj = (await rpc({
      action: "save_permissions",
      preset: "review",
      overrides: {},
    })) as { ok: boolean; state: { overrides: Record<string, boolean>; connected: boolean } };
    expect(permEmptyObj.ok).toBe(true);
    expect(permEmptyObj.state.overrides).toEqual({});
    expect(permEmptyObj.state.connected).toBe(false);
    expect(fake.closed.length).toBeGreaterThan(closedBeforeOv);

    // connect RPC rejects short token (< 16 chars)
    expect(await rpc({ action: "connect", token: "too-short" })).toMatchObject({ ok: false });

    // saveFile returning false or throwing surfaces ok: false in export_server_bundle
    fake.eda.sys_FileSystem!.getExtensionFile = async (uri: string) =>
      uri === "assets/jlceda-typed-mcp-server.zip" ? new File(["zip-bytes"], "server.zip") : undefined;
    fake.eda.sys_FileSystem!.saveFile = async () => false;
    expect(await rpc({ action: "export_server_bundle" })).toMatchObject({ ok: false });
    fake.eda.sys_FileSystem!.saveFile = async () => {
      throw new Error("save boom");
    };
    expect(await rpc({ action: "export_server_bundle" })).toMatchObject({ ok: false });
  });

  it("caps denials at 20, preserves cooldown at LRU cap 64, sanitizes control chars, and drops post-disconnect denials", async () => {
    fake.storage.set("jlceda-typed-mcp.bridge-config", {
      bridgeUrl: "ws://127.0.0.1:8765/bridge/ws",
      preset: "review",
      notifyOnDeny: true,
    });
    await openSettingsPanel();
    const rpc = fake.rpcServices.get("jlceda-typed-mcp.settings")!;

    await connectBridge("deny-cap-token-12345678");
    const sock = fake.sockets[fake.sockets.length - 1]!;
    sock.onOpen();
    await sock.onMessage({ data: JSON.stringify({ type: "auth_ok" }) } as MessageEvent);
    const toastBeforeCap = fake.toasts.length;
    for (let i = 0; i < 70; i += 1) {
      await sock.onMessage({
        data: JSON.stringify({
          type: "invoke",
          id: `u-${i}`,
          namespace: `fake_Ns\x07\x1b${i}`,
          method: `badMethod_${"x".repeat(150)}`,
          args: {},
        }),
      } as MessageEvent);
    }
    expect(fake.toasts.length - toastBeforeCap).toBe(70);
    // Key 6 (oldest remaining entry after 70 inserts with cap 64) MUST still be throttled (NO cooldown bypass!)
    const toastBeforeOldestRehit = fake.toasts.length;
    await sock.onMessage({
      data: JSON.stringify({
        type: "invoke",
        id: "u-rehit-6",
        namespace: "fake_Ns\x07\x1b6",
        method: `badMethod_${"x".repeat(150)}`,
        args: {},
      }),
    } as MessageEvent);
    expect(fake.toasts).toHaveLength(toastBeforeOldestRehit);
    // Key 0 was evicted when cap 64 was exceeded, so re-hitting key 0 MUST emit a toast again
    await sock.onMessage({
      data: JSON.stringify({
        type: "invoke",
        id: "u-rehit-0",
        namespace: "fake_Ns\x07\x1b0",
        method: `badMethod_${"x".repeat(150)}`,
        args: {},
      }),
    } as MessageEvent);
    expect(fake.toasts).toHaveLength(toastBeforeOldestRehit + 1);
    const stCap = (await rpc({ action: "get_state" })) as {
      ok: boolean;
      state: { recentDenials: Array<{ surface: string }> };
    };
    expect(stCap.state.recentDenials).toHaveLength(20);
    expect(stCap.state.recentDenials[0]!.surface.length).toBeLessThanOrEqual(128);
    expect(stCap.state.recentDenials[0]!.surface).not.toMatch(/[\x00-\x1f\x7f-\x9f]/);

    // Post-disconnect guard: a genuinely recordable denial (browser_fs_unsupported) finishing after disconnect
    // must NOT record a denial or send a WS frame.
    await rpc({ action: "save_permissions", preset: "review", overrides: { "host.fs_write_allowlist": true } });
    await connectBridge("post-disc-token-12345678");
    const discSock = fake.sockets[fake.sockets.length - 1]!;
    discSock.onOpen();
    await discSock.onMessage({ data: JSON.stringify({ type: "auth_ok" }) } as MessageEvent);
    let rejectSave!: (err: Error) => void;
    const realSaveFs = fake.eda.sys_FileSystem!.saveFileToFileSystem;
    fake.eda.sys_FileSystem!.saveFileToFileSystem = () =>
      new Promise((_resolve, reject) => {
        rejectSave = reject;
      });
    const sentBeforeSlow = fake.sent.length;
    const inflightMsg = discSock.onMessage({
      data: JSON.stringify({
        type: "invoke",
        id: "slow-fs-deny",
        namespace: "sys_FileSystem",
        method: "saveFileToFileSystem",
        args: { directory: "C:/exports", fileName: "a.csv", contentText: "1,2" },
      }),
    } as MessageEvent);
    await rpc({ action: "clear_denials" });
    disconnectBridge();
    rejectSave(new Error("BROWSER_FS_UNSUPPORTED"));
    await inflightMsg;
    fake.eda.sys_FileSystem!.saveFileToFileSystem = realSaveFs;
    expect(fake.sent).toHaveLength(sentBeforeSlow);
    const stAfter = (await rpc({ action: "get_state" })) as {
      ok: boolean;
      state: { recentDenials: unknown[] };
    };
    expect(stAfter.state.recentDenials).toHaveLength(0);
  });

  it("synchronizes connected state and disconnect broadcasts across multiple extension contexts via private message bus", async () => {
    const subscribers = new Map<string, Set<(msg: unknown) => void>>();
    const rpcByInstance = new Map<string, (msg: unknown) => unknown | Promise<unknown>>();
    const attachPubSub = (target: ReturnType<typeof createFakeEda>, label: string) => {
      const bus = target.eda.sys_MessageBus!;
      bus.subscribe = (topic: string, fn: (msg: unknown) => void) => {
        const set = subscribers.get(topic) ?? new Set();
        set.add(fn);
        subscribers.set(topic, set);
        return { cancel: () => set.delete(fn) };
      };
      bus.publish = (topic: string, msg: unknown) => {
        for (const fn of subscribers.get(topic) ?? []) {
          fn(msg);
        }
      };
      bus.rpcService = (_topic: string, fn: (msg: unknown) => unknown | Promise<unknown>) => {
        rpcByInstance.set(label, fn);
      };
    };

    const fakeA = createFakeEda();
    const fakeB = createFakeEda();
    attachPubSub(fakeA, "A");
    attachPubSub(fakeB, "B");

    vi.resetModules();
    (globalThis as { eda?: EdaLike }).eda = fakeA.eda;
    const modA = await import("../src/index.js");
    vi.resetModules();
    (globalThis as { eda?: EdaLike }).eda = fakeB.eda;
    const modB = await import("../src/index.js");

    try {
      (globalThis as { eda?: EdaLike }).eda = fakeA.eda;
      await modA.openSettingsPanel();
      (globalThis as { eda?: EdaLike }).eda = fakeB.eda;
      await modB.openSettingsPanel();

      const rpcA = rpcByInstance.get("A")!;
      const rpcB = rpcByInstance.get("B")!;

      const initA = (await rpcA({ action: "get_state" })) as { state: { instanceId: string; connected: boolean } };
      const initB = (await rpcB({ action: "get_state" })) as { state: { instanceId: string; connected: boolean } };
      expect(initA.state.instanceId).not.toBe(initB.state.instanceId);
      expect(initA.state.connected).toBe(false);
      expect(initB.state.connected).toBe(false);

      // Connect on instance A -> instance B sees connected=true via status_sync
      (globalThis as { eda?: EdaLike }).eda = fakeA.eda;
      await modA.connectBridge("peer-sync-token-123456");
      const sockA = fakeA.sockets[0]!;
      sockA.onOpen();
      await sockA.onMessage({ data: JSON.stringify({ type: "auth_ok" }) } as MessageEvent);

      const stA = (await rpcA({ action: "get_state" })) as { state: { connected: boolean; activeUrl: string | null } };
      const stB = (await rpcB({ action: "get_state" })) as { state: { connected: boolean; activeUrl: string | null } };
      expect(stA.state.connected).toBe(true);
      expect(stB.state.connected).toBe(true);
      expect(stB.state.activeUrl).toBe("ws://127.0.0.1:8765/bridge/ws");

      // Disconnect routed to instance B must close instance A's socket and clear both
      (globalThis as { eda?: EdaLike }).eda = fakeB.eda;
      await rpcB({ action: "disconnect" });
      expect(fakeA.closed.some((c) => c.reason === "user_disconnect")).toBe(true);
      expect(((await rpcA({ action: "get_state" })) as { state: { connected: boolean } }).state.connected).toBe(false);
      expect(((await rpcB({ action: "get_state" })) as { state: { connected: boolean } }).state.connected).toBe(false);

      // Late-joining instance C queries owner A on subscribe, receives state + denials, and can clear_denials + reconfigure_check A
      (globalThis as { eda?: EdaLike }).eda = fakeA.eda;
      await modA.connectBridge("peer-late-token-123456");
      const sockA2 = fakeA.sockets[fakeA.sockets.length - 1]!;
      sockA2.onOpen();
      await sockA2.onMessage({ data: JSON.stringify({ type: "auth_ok" }) } as MessageEvent);
      await sockA2.onMessage({
        data: JSON.stringify({
          type: "invoke",
          id: "deny-peer-1",
          namespace: "pcb_ManufactureData",
          method: "placePcbOrder",
          args: { params: [] },
        }),
      } as MessageEvent);

      const fakeC = createFakeEda();
      attachPubSub(fakeC, "C");
      vi.resetModules();
      (globalThis as { eda?: EdaLike }).eda = fakeC.eda;
      const modC = await import("../src/index.js");
      try {
        await modC.openSettingsPanel();
        const rpcC = rpcByInstance.get("C")!;
        const stC = (await rpcC({ action: "get_state" })) as {
          state: { connected: boolean; activeUrl: string | null; recentDenials: Array<{ capability?: string }> };
        };
        expect(stC.state.connected).toBe(true);
        expect(stC.state.activeUrl).toBe("ws://127.0.0.1:8765/bridge/ws");
        expect(stC.state.recentDenials).toHaveLength(1);
        expect(stC.state.recentDenials[0]?.capability).toBe("commerce.order");

        // clear_denials on C clears owner A too
        await rpcC({ action: "clear_denials" });
        expect(((await rpcA({ action: "get_state" })) as { state: { recentDenials: unknown[] } }).state.recentDenials).toHaveLength(0);

        // Saving a different URL on C disconnects owner A via reconfigure_check with reason "reconfigured"
        const closedBefore = fakeA.closed.length;
        await rpcC({ action: "save_url", bridgeUrl: "ws://127.0.0.1:8799/bridge/ws" });
        expect(fakeA.closed.length).toBeGreaterThan(closedBefore);
        expect(fakeA.closed.slice(closedBefore).some((c) => c.reason === "reconfigured")).toBe(true);
        expect(((await rpcA({ action: "get_state" })) as { state: { connected: boolean } }).state.connected).toBe(false);
        expect(((await rpcC({ action: "get_state" })) as { state: { connected: boolean } }).state.connected).toBe(false);

        // Invalid ts (0 / negative) messages are rejected
        (globalThis as { eda?: EdaLike }).eda = fakeA.eda;
        await modA.connectBridge("peer-ts-token-12345678");
        const sockA3 = fakeA.sockets[fakeA.sockets.length - 1]!;
        sockA3.onOpen();
        await sockA3.onMessage({ data: JSON.stringify({ type: "auth_ok" }) } as MessageEvent);
        fakeA.eda.sys_MessageBus!.publish!("jlceda-typed-mcp.ctrl", { type: "disconnect", origin: "bad-peer", ts: 0 });
        fakeA.eda.sys_MessageBus!.publish!("jlceda-typed-mcp.ctrl", { type: "disconnect", origin: "bad-peer", ts: -1 });
        expect(((await rpcA({ action: "get_state" })) as { state: { connected: boolean } }).state.connected).toBe(true);

        // Deactivating C must NOT remove the shared private bus or disconnect owner A, and MUST unsubscribe C
        const subCountBefore = subscribers.get("jlceda-typed-mcp.ctrl")?.size ?? 0;
        (globalThis as { eda?: EdaLike }).eda = fakeC.eda;
        modC.deactivate();
        expect(fakeC.getPrivateBusRemoved()).toBe(0);
        expect(subscribers.get("jlceda-typed-mcp.ctrl")?.size ?? 0).toBeLessThan(subCountBefore);
        expect(((await rpcA({ action: "get_state" })) as { state: { connected: boolean } }).state.connected).toBe(true);
      } finally {
        (globalThis as { eda?: EdaLike }).eda = fakeC.eda;
        modC.deactivate();
      }
    } finally {
      (globalThis as { eda?: EdaLike }).eda = fakeA.eda;
      modA.deactivate();
      (globalThis as { eda?: EdaLike }).eda = fakeB.eda;
      modB.deactivate();
      vi.resetModules();
    }
  });

  it("hardens H1/M1/M2/M4/M5/M6/L3/L4/L6 multi-instance edge cases", async () => {
    // M6 + L3: recordDenial returns boolean; replaceRecentDenials sanitizes, caps, validates time, and bounds scan
    const denialsMod = await import("../src/denials.js");
    denialsMod.clearDenials();
    expect(denialsMod.recordDenial(fake.eda, "sys.foo", "execution_error", undefined, false)).toBe(false);
    expect(denialsMod.recordDenial(fake.eda, "pcb_ManufactureData.placePcbOrder", "capability_disabled", "commerce.order", false)).toBe(true);
    expect(denialsMod.getRecentDenials()).toHaveLength(1);
    const hugeInvalid = new Array(500).fill({ code: "execution_error", surface: "bad" });
    denialsMod.replaceRecentDenials(hugeInvalid);
    expect(denialsMod.getRecentDenials()).toHaveLength(0);
    denialsMod.replaceRecentDenials([
      {
        code: "capability_disabled",
        surface: "sch.draw\x00\u202eX",
        capability: "not.a.cap",
        time: "not-a-time",
        extra: "secret-leak",
      },
      { code: "capability_disabled", surface: "dmt.read", capability: "design.read", time: "12:34:56" },
      { code: "capability_disabled", surface: "dmt.min_time", time: "00:00:00" },
      { code: "capability_disabled", surface: "dmt.max_time", time: "23:59:59" },
      { code: "capability_disabled", surface: "dmt.bad_24", time: "24:00:00" },
      { code: "capability_disabled", surface: "dmt.bad_min", time: "23:60:00" },
      { code: "capability_disabled", surface: "dmt.bad_sec", time: "23:59:60" },
      { code: "capability_disabled", surface: "dmt.bad_time", time: "99:99:99" },
    ]);
    const sanitized = denialsMod.getRecentDenials();
    expect(sanitized).toHaveLength(8);
    expect(sanitized[0]).toEqual({ time: "--:--:--", surface: "sch.drawX", code: "capability_disabled" });
    expect(sanitized[1]).toEqual({ time: "12:34:56", surface: "dmt.read", capability: "design.read", code: "capability_disabled" });
    expect(sanitized[2]).toEqual({ time: "00:00:00", surface: "dmt.min_time", code: "capability_disabled" });
    expect(sanitized[3]).toEqual({ time: "23:59:59", surface: "dmt.max_time", code: "capability_disabled" });
    expect(sanitized[4]).toEqual({ time: "--:--:--", surface: "dmt.bad_24", code: "capability_disabled" });
    expect(sanitized[5]).toEqual({ time: "--:--:--", surface: "dmt.bad_min", code: "capability_disabled" });
    expect(sanitized[6]).toEqual({ time: "--:--:--", surface: "dmt.bad_sec", code: "capability_disabled" });
    expect(sanitized[7]).toEqual({ time: "--:--:--", surface: "dmt.bad_time", code: "capability_disabled" });
    denialsMod.clearDenials();

    // L4: generateInstanceId fallback without globalThis.crypto produces random leading 6-char prefixes
    const origCrypto = (globalThis as { crypto?: unknown }).crypto;
    Object.defineProperty(globalThis, "crypto", { value: undefined, configurable: true, writable: true });
    try {
      vi.resetModules();
      const rt1 = await import("../src/runtime.js");
      vi.resetModules();
      const rt2 = await import("../src/runtime.js");
      expect(rt1.INSTANCE_ID.slice(0, 6)).not.toBe(rt2.INSTANCE_ID.slice(0, 6));
      expect(rt1.INSTANCE_WS_ID).not.toBe(rt2.INSTANCE_WS_ID);
    } finally {
      Object.defineProperty(globalThis, "crypto", { value: origCrypto, configurable: true, writable: true });
      vi.resetModules();
    }

    // H1/M1/M2/M4/M5/L6: two sibling contexts sharing pub/sub bus
    const subscribers = new Map<string, Set<(msg: unknown) => void>>();
    const rpcByInstance = new Map<string, (msg: unknown) => unknown | Promise<unknown>>();
    const attachPubSub = (target: ReturnType<typeof createFakeEda>, label: string) => {
      const bus = target.eda.sys_MessageBus!;
      bus.subscribe = (topic: string, fn: (msg: unknown) => void) => {
        const set = subscribers.get(topic) ?? new Set();
        set.add(fn);
        subscribers.set(topic, set);
        return { cancel: () => set.delete(fn) };
      };
      bus.publish = (topic: string, msg: unknown) => {
        for (const fn of [...(subscribers.get(topic) ?? [])]) fn(msg);
      };
      bus.rpcService = (_topic: string, fn: (msg: unknown) => unknown | Promise<unknown>) => {
        rpcByInstance.set(label, fn);
      };
    };
    const fakeA = createFakeEda();
    const fakeB = createFakeEda();
    attachPubSub(fakeA, "A");
    attachPubSub(fakeB, "B");

    vi.resetModules();
    (globalThis as { eda?: EdaLike }).eda = fakeA.eda;
    const modA = await import("../src/index.js");
    vi.resetModules();
    (globalThis as { eda?: EdaLike }).eda = fakeB.eda;
    const modB = await import("../src/index.js");
    try {
      (globalThis as { eda?: EdaLike }).eda = fakeA.eda;
      await modA.openSettingsPanel();
      (globalThis as { eda?: EdaLike }).eda = fakeB.eda;
      await modB.openSettingsPanel();
      const rpcA = rpcByInstance.get("A")!;
      const rpcB = rpcByInstance.get("B")!;

      // Owner A connects and records a denial
      (globalThis as { eda?: EdaLike }).eda = fakeA.eda;
      await modA.connectBridge("owner-a-token-123456");
      const sockA = fakeA.sockets[0]!;
      sockA.onOpen();
      await sockA.onMessage({ data: JSON.stringify({ type: "auth_ok" }) } as MessageEvent);
      await sockA.onMessage({
        data: JSON.stringify({
          type: "invoke",
          id: "d-1",
          namespace: "pcb_ManufactureData",
          method: "placePcbOrder",
          args: { params: [] },
        }),
      } as MessageEvent);
      expect(((await rpcB({ action: "get_state" })) as { state: { recentDenials: unknown[] } }).state.recentDenials).toHaveLength(1);

      // H1: Peer B starting connect (before auth_ok) must NOT close owner A or use A's WS_ID
      const closedABefore = fakeA.closed.length;
      const closedBBefore = fakeB.closed.length;
      (globalThis as { eda?: EdaLike }).eda = fakeB.eda;
      await modB.connectBridge("peer-b-token-123456");
      const sockB = fakeB.sockets[0]!;
      expect(sockB.id).not.toBe(sockA.id);
      expect(fakeA.closed.length).toBe(closedABefore);
      // Auth failure on B leaves A healthy
      await sockB.onMessage({ data: JSON.stringify({ type: "auth_error" }) } as MessageEvent);
      expect(((await rpcA({ action: "get_state" })) as { state: { connected: boolean } }).state.connected).toBe(true);
      expect(fakeB.closed.length).toBeGreaterThan(closedBBefore);

      // M2 & M4: skew-boundary status_query, malformed reconfigure_check, invalid status_sync, non-boolean connected
      const now = Date.now();
      fakeA.eda.sys_MessageBus!.publish!("jlceda-typed-mcp.ctrl", { type: "status_query", origin: "skew", afterTs: now + 60_000 });
      fakeA.eda.sys_MessageBus!.publish!("jlceda-typed-mcp.ctrl", {
        type: "reconfigure_check",
        origin: "bad",
        ts: now + 5_000,
        bridgeUrl: "ws://evil.example/ws",
        preset: "review",
        overridesKey: "",
      });
      fakeA.eda.sys_MessageBus!.publish!("jlceda-typed-mcp.ctrl", {
        type: "status_sync",
        origin: "bad",
        ts: now + 6_000,
        connected: true,
        activeUrl: "ws://evil.example/ws",
        activePreset: "review",
        activeOverridesKey: "",
      });
      fakeB.eda.sys_MessageBus!.publish!("jlceda-typed-mcp.ctrl", {
        type: "status_sync",
        origin: "bad",
        ts: now + 7_000,
        connected: "yes",
      });
      expect(((await rpcA({ action: "get_state" })) as { state: { connected: boolean } }).state.connected).toBe(true);
      expect(((await rpcB({ action: "get_state" })) as { state: { connected: boolean } }).state.connected).toBe(true);

      // Valid disconnect right after malformed high-ts messages MUST still be accepted (clock was NOT poisoned)
      (globalThis as { eda?: EdaLike }).eda = fakeB.eda;
      await rpcB({ action: "disconnect" });
      expect(((await rpcA({ action: "get_state" })) as { state: { connected: boolean } }).state.connected).toBe(false);

      // M1: Owner A reconnect failing via register() throw clears peer B's connected=true
      (globalThis as { eda?: EdaLike }).eda = fakeA.eda;
      await modA.connectBridge("owner-a-reconnect-123456");
      const sockA2 = fakeA.sockets[fakeA.sockets.length - 1]!;
      sockA2.onOpen();
      await sockA2.onMessage({ data: JSON.stringify({ type: "auth_ok" }) } as MessageEvent);
      expect(((await rpcB({ action: "get_state" })) as { state: { connected: boolean } }).state.connected).toBe(true);
      fakeA.setWsRegisterThrow(new Error("boom"));
      await modA.connectBridge("owner-a-fail-123456");
      fakeA.setWsRegisterThrow(undefined);
      expect(((await rpcA({ action: "get_state" })) as { state: { connected: boolean } }).state.connected).toBe(false);
      expect(((await rpcB({ action: "get_state" })) as { state: { connected: boolean } }).state.connected).toBe(false);

      // L6: B connecting with empty local denials does NOT wipe A's denial history
      expect(((await rpcA({ action: "get_state" })) as { state: { recentDenials: unknown[] } }).state.recentDenials).toHaveLength(1);
      (globalThis as { eda?: EdaLike }).eda = fakeB.eda;
      await modB.connectBridge("owner-b-wins-123456");
      const sockB2 = fakeB.sockets[fakeB.sockets.length - 1]!;
      sockB2.onOpen();
      await sockB2.onMessage({ data: JSON.stringify({ type: "auth_ok" }) } as MessageEvent);
      expect(((await rpcA({ action: "get_state" })) as { state: { connected: boolean; recentDenials: unknown[] } }).state.recentDenials).toHaveLength(1);
      expect(((await rpcA({ action: "get_state" })) as { state: { connected: boolean } }).state.connected).toBe(true);

      // 8e5f2da M2: snapshot reply to status_query must NOT abort peer A's in-flight handshake
      (globalThis as { eda?: EdaLike }).eda = fakeA.eda;
      await modA.connectBridge("peer-a-pending-123456");
      const sockAPending = fakeA.sockets[fakeA.sockets.length - 1]!;
      const closedAPendingBefore = fakeA.closed.length;
      let m2SnapshotSeen = false;
      const origPubB = fakeB.eda.sys_MessageBus!.publish!;
      fakeB.eda.sys_MessageBus!.publish = (topic: string, msg: unknown) => {
        if (topic === "jlceda-typed-mcp.ctrl" && msg && typeof msg === "object" && (msg as { isSnapshot?: boolean }).isSnapshot === true) {
          m2SnapshotSeen = true;
        }
        origPubB(topic, msg);
      };
      try {
        fakeB.eda.sys_MessageBus!.publish!("jlceda-typed-mcp.ctrl", {
          type: "status_query",
          origin: "late-observer",
          afterTs: 0,
        });
      } finally {
        fakeB.eda.sys_MessageBus!.publish = origPubB;
      }
      expect(m2SnapshotSeen).toBe(true);
      expect(fakeA.closed.length).toBe(closedAPendingBefore);
      // L6: keepPendingHandshake preserves owner B's peerBridgeState (connected=true) while A's handshake is pending
      expect(((await rpcA({ action: "get_state" })) as { state: { connected: boolean } }).state.connected).toBe(true);
      sockAPending.onOpen();
      await sockAPending.onMessage({ data: JSON.stringify({ type: "auth_ok" }) } as MessageEvent);
      expect(((await rpcA({ action: "get_state" })) as { state: { connected: boolean } }).state.connected).toBe(true);
      expect(((await rpcB({ action: "get_state" })) as { state: { connected: boolean } }).state.connected).toBe(true);

      // 8e5f2da M1: overlapping reconnect on owner A immediately clears both A and peer B
      (globalThis as { eda?: EdaLike }).eda = fakeA.eda;
      await modA.connectBridge("owner-a-overlap-1-123456");
      expect(((await rpcA({ action: "get_state" })) as { state: { connected: boolean } }).state.connected).toBe(false);
      expect(((await rpcB({ action: "get_state" })) as { state: { connected: boolean } }).state.connected).toBe(false);

      // d37cc3b M1: synchronous re-entrant disconnectBridge() inside status_sync(false) cancels reconnect cleanly without registering a socket
      const sockAOverlap = fakeA.sockets[fakeA.sockets.length - 1]!;
      sockAOverlap.onOpen();
      await sockAOverlap.onMessage({ data: JSON.stringify({ type: "auth_ok" }) } as MessageEvent);
      const origPubA = fakeA.eda.sys_MessageBus!.publish!;
      const socketsBeforeReentry = fakeA.sockets.length;
      let triggeredReentry = false;
      fakeA.eda.sys_MessageBus!.publish = (topic: string, msg: unknown) => {
        origPubA(topic, msg);
        if (
          !triggeredReentry &&
          topic === "jlceda-typed-mcp.ctrl" &&
          msg &&
          typeof msg === "object" &&
          (msg as { type?: string; connected?: boolean }).type === "status_sync" &&
          (msg as { connected?: boolean }).connected === false
        ) {
          triggeredReentry = true;
          modA.disconnectBridge();
        }
      };
      try {
        await modA.connectBridge("owner-a-reentry-123456");
      } finally {
        fakeA.eda.sys_MessageBus!.publish = origPubA;
      }
      expect(triggeredReentry).toBe(true);
      expect(fakeA.sockets.length).toBe(socketsBeforeReentry);
      expect(((await rpcA({ action: "get_state" })) as { state: { connected: boolean } }).state.connected).toBe(false);

      // d37cc3b M2: (ts, seq) clock accepts exact MAX_CTRL_SKEW_MS (10s) boundary and replies with seq >= 1 without pushing ts to +10_001
      await modA.connectBridge("owner-a-seq-123456");
      const sockASeq = fakeA.sockets[fakeA.sockets.length - 1]!;
      sockASeq.onOpen();
      await sockASeq.onMessage({ data: JSON.stringify({ type: "auth_ok" }) } as MessageEvent);
      const publishedByA: Array<{ ts?: number; seq?: number; isSnapshot?: boolean }> = [];
      const origPubSeq = fakeA.eda.sys_MessageBus!.publish!;
      fakeA.eda.sys_MessageBus!.publish = (topic: string, msg: unknown) => {
        if (topic === "jlceda-typed-mcp.ctrl" && msg && typeof msg === "object") {
          publishedByA.push(msg as { ts?: number; seq?: number; isSnapshot?: boolean });
        }
        origPubSeq(topic, msg);
      };
      const fakeObs = createFakeEda();
      let obsHandler: ((msg: unknown) => void) | undefined;
      fakeObs.eda.sys_MessageBus!.subscribe = (_topic: string, fn: (msg: unknown) => void) => {
        obsHandler = fn;
        return { cancel: () => { obsHandler = undefined; } };
      };
      fakeObs.eda.sys_MessageBus!.rpcService = (_t: string, fn: (m: unknown) => unknown | Promise<unknown>) => {
        rpcByInstance.set("OBS", fn);
      };
      vi.resetModules();
      (globalThis as { eda?: EdaLike }).eda = fakeObs.eda;
      const modObs = await import("../src/index.js");
      vi.useFakeTimers();
      try {
        const frozenNow = Date.now();
        vi.setSystemTime(frozenNow);
        await modObs.openSettingsPanel();
        const rpcObs = rpcByInstance.get("OBS")!;
        expect(((await rpcObs({ action: "get_state" })) as { state: { connected: boolean } }).state.connected).toBe(false);
        // Reject messages strictly beyond MAX_CTRL_SKEW_MS (10_001ms)
        obsHandler?.({
          type: "status_sync",
          origin: "too-far-future",
          ts: frozenNow + 10_001,
          connected: true,
          activeUrl: "ws://127.0.0.1:8765/bridge/ws",
          activePreset: "review",
          activeOverridesKey: "",
        });
        expect(((await rpcObs({ action: "get_state" })) as { state: { connected: boolean } }).state.connected).toBe(false);
        // Exact boundary +10_000ms status_query emits ts === frozenNow + 10_000 with seq >= 1 and is accepted by fakeObs
        fakeA.eda.sys_MessageBus!.publish!("jlceda-typed-mcp.ctrl", {
          type: "status_query",
          origin: "skew-observer",
          afterTs: frozenNow + 10_000,
          afterSeq: 0,
        });
        const skewReply = publishedByA.find((m) => m.isSnapshot === true);
        expect(skewReply?.ts).toBe(frozenNow + 10_000);
        expect(skewReply?.seq).toBeGreaterThanOrEqual(1);
        obsHandler?.(skewReply);
        expect(((await rpcObs({ action: "get_state" })) as { state: { connected: boolean } }).state.connected).toBe(true);
      } finally {
        vi.useRealTimers();
        fakeA.eda.sys_MessageBus!.publish = origPubSeq;
        (globalThis as { eda?: EdaLike }).eda = fakeObs.eda;
        modObs.deactivate();
      }
    } finally {
      (globalThis as { eda?: EdaLike }).eda = fakeA.eda;
      modA.deactivate();
      (globalThis as { eda?: EdaLike }).eda = fakeB.eda;
      modB.deactivate();
      vi.resetModules();
    }

    // Direct L1/L6 unit test: publishCtrl throw rollback, re-entrancy seq guard, onStatusQuery throw rollback, parseCtrlSeq & MAX_CTRL_SEQ rollover
    vi.resetModules();
    const ctrlMod = await import("../src/ctrl-bus.js");
    const fakeL1 = createFakeEda();
    let capturedL1Cb: ((msg: unknown) => void) | undefined;
    let pubMode: "throw" | "reenter_then_throw" | "ok" = "throw";
    let queryThrow = false;
    const publishedL1: Array<{ ts?: number; seq?: number }> = [];
    const seenEvents: string[] = [];
    fakeL1.eda.sys_MessageBus!.subscribe = (_t: string, fn: (m: unknown) => void) => {
      capturedL1Cb = fn;
      return { cancel: () => {} };
    };
    fakeL1.eda.sys_MessageBus!.publish = (_t: string, m: unknown) => {
      if (pubMode === "throw") throw new Error("bus down");
      if (pubMode === "reenter_then_throw") {
        pubMode = "ok";
        ctrlMod.publishCtrl(fakeL1.eda, { type: "clear_denials" });
        throw new Error("outer failed after inner succeeded");
      }
      if (m && typeof m === "object") publishedL1.push(m as { ts?: number; seq?: number });
    };
    vi.useFakeTimers();
    try {
      const tL1 = Date.now();
      vi.setSystemTime(tL1);
      ctrlMod.ensureCtrlSubscribed(fakeL1.eda, {
        onStatusQuery: () => {
          if (queryThrow) throw new Error("handler boom");
          ctrlMod.publishCtrl(fakeL1.eda, { type: "status_sync", connected: false });
        },
        onEvent: (_eda, ev) => seenEvents.push(ev.type),
      });
      // publishCtrl throwing inside status_query restores clock
      capturedL1Cb?.({ type: "status_query", origin: "l1-query", afterTs: tL1 + 8_000 });
      // onStatusQuery throwing directly also restores clock (try/finally)
      queryThrow = true;
      capturedL1Cb?.({ type: "status_query", origin: "l1-query-throw", afterTs: tL1 + 8_500 });
      queryThrow = false;
      pubMode = "ok";
      capturedL1Cb?.({ type: "clear_denials", origin: "l1-clear", ts: tL1 + 5_000 });
      // Invalid seq values and status_query with afterSeq >= MAX_CTRL_SEQ are rejected
      for (const badSeq of [ctrlMod.MAX_CTRL_SEQ + 1, -1, 1.5, null, "1", Number.NaN]) {
        capturedL1Cb?.({ type: "clear_denials", origin: "l1-bad-seq", ts: tL1 + 6_000, seq: badSeq });
      }
      capturedL1Cb?.({ type: "status_query", origin: "l1-max-seq", afterTs: tL1 + 6_000, afterSeq: ctrlMod.MAX_CTRL_SEQ });
      // Owner replied on its existing clock (tL1 + 5_000, seq 1) instead of jumping to tL1 + 6_001
      expect(publishedL1).toHaveLength(1);
      expect(publishedL1[0]?.ts).toBe(tL1 + 5_000);
      expect(publishedL1[0]?.seq).toBe(1);
      // Re-entrant outer throwing publish runs at (tL1 + 5_000, seq 2); inner succeeds at (tL1 + 5_000, seq 3).
      // Outer throw must NOT roll back past seq 3, so a peer message at (tL1 + 5_000, seq 2) is dropped.
      publishedL1.length = 0;
      pubMode = "reenter_then_throw";
      ctrlMod.publishCtrl(fakeL1.eda, { type: "clear_denials" });
      expect(publishedL1).toHaveLength(1);
      expect(publishedL1[0]?.ts).toBe(tL1 + 5_000);
      expect(publishedL1[0]?.seq).toBe(3);
      capturedL1Cb?.({ type: "clear_denials", origin: "l1-stale-seq", ts: tL1 + 5_000, seq: 2 });
      // Rollover check: normal event at MAX_CTRL_SEQ rolls next publishCtrl to (ts + 1, seq 0)
      pubMode = "ok";
      publishedL1.length = 0;
      capturedL1Cb?.({ type: "denials_sync", origin: "l1-roll", ts: tL1 + 7_000, seq: ctrlMod.MAX_CTRL_SEQ, denials: [] });
      ctrlMod.publishCtrl(fakeL1.eda, { type: "clear_denials" });
      expect(seenEvents).toEqual(["clear_denials", "denials_sync"]);
      expect(publishedL1).toHaveLength(1);
      expect(publishedL1[0]?.ts).toBe(tL1 + 7_001);
      expect(publishedL1[0]?.seq).toBe(0);
    } finally {
      ctrlMod.cancelCtrlBusTask();
      vi.useRealTimers();
    }

    // M5: subscribe() returning undefined latches once without duplicate listener leaks
    let subCalls = 0;
    const fakeNoHandle = createFakeEda();
    fakeNoHandle.eda.sys_MessageBus!.subscribe = () => {
      subCalls += 1;
      return undefined;
    };
    vi.resetModules();
    (globalThis as { eda?: EdaLike }).eda = fakeNoHandle.eda;
    const modNoHandle = await import("../src/index.js");
    try {
      modNoHandle.activate();
      modNoHandle.showBridgeStatus();
      await modNoHandle.connectBridge("short");
      modNoHandle.disconnectBridge();
      expect(subCalls).toBe(1);
    } finally {
      modNoHandle.deactivate();
      vi.resetModules();
    }
  });
});

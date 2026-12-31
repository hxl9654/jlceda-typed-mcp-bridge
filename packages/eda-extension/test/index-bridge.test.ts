import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { EdaLike } from "../src/dispatcher.js";
import {
  activate,
  connectBridge,
  configureBridge,
  deactivate,
  disconnectBridge,
  isLoopbackWsUrl,
  openSettingsPanel,
  registerExternalApi,
  showBridgeStatus,
} from "../src/index.js";
import { createFakeEda } from "./helpers/fake-eda.js";

describe("eda-extension index bridge state machine", () => {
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

  it("refuses non-loopback or tokenized WS URLs in connectBridge and configureBridge", async () => {
    expect(isLoopbackWsUrl("ws://127.0.0.1:8765/bridge/ws")).toBe(true);
    expect(isLoopbackWsUrl("ws://127.0.0.1:8765/bridge/ws?token=leak")).toBe(false);

    fake.storage.set("jlceda-typed-mcp.bridge-config", {
      bridgeUrl: "ws://example.com:8765/bridge/ws",
      preset: "review",
    });
    await connectBridge("valid-token-123456");
    expect(fake.sockets).toHaveLength(0);
    expect(fake.toasts.some((t) => t.includes("已拒绝"))).toBe(true);

    fake.dialogQueue.push("ws://user:pass@127.0.0.1:8765/bridge/ws");
    await configureBridge();
    expect((fake.storage.get("jlceda-typed-mcp.bridge-config") as { bridgeUrl: string }).bridgeUrl).toBe(
      "ws://example.com:8765/bridge/ws",
    );
  });

  it("handles auth handshake, pre-auth invoke block, auth_ok dispatch, auth_error reset, and register throw", async () => {
    // Empty dialog cancels cleanly
    await connectBridge();
    expect(fake.sockets).toHaveLength(0);

    // Sync register throw leaves state clean
    fake.setWsRegisterThrow(new Error("register boom"));
    await connectBridge("tok-1234567890123456");
    expect(fake.toasts.some((t) => t.includes("初始化失败"))).toBe(true);
    fake.setWsRegisterThrow(undefined);

    // Valid connect
    await connectBridge("tok-1234567890123456");
    expect(fake.sockets).toHaveLength(1);
    const sock1 = fake.sockets[0]!;
    sock1.onOpen();
    expect(fake.sent).toHaveLength(1);
    expect(JSON.parse(fake.sent[0]!.raw)).toMatchObject({ type: "auth", token: "tok-1234567890123456" });

    // Invoke before auth_ok is ignored
    await sock1.onMessage({
      data: JSON.stringify({ type: "invoke", id: "pre", namespace: "dmt_Project", method: "getCurrentProjectInfo", args: {} }),
    } as MessageEvent);
    expect(fake.sent).toHaveLength(1);

    // auth_ok enables dispatch
    await sock1.onMessage({ data: JSON.stringify({ type: "auth_ok" }) } as MessageEvent);
    await sock1.onMessage({
      data: JSON.stringify({ type: "invoke", id: "i1", namespace: "dmt_Project", method: "getCurrentProjectInfo", args: {} }),
    } as MessageEvent);
    expect(fake.sent).toHaveLength(2);
    expect(JSON.parse(fake.sent[1]!.raw)).toEqual({
      type: "result",
      id: "i1",
      ok: true,
      data: { friendlyName: "DemoProject" },
    });

    // BigInt serialization error sends NO WS frame and does NOT drop healthy connection
    const sentBeforeBig = fake.sent.length;
    fake.eda.dmt_Project!.getCurrentProjectInfo = async () => ({ big: 1n });
    await sock1.onMessage({
      data: JSON.stringify({ type: "invoke", id: "big1", namespace: "dmt_Project", method: "getCurrentProjectInfo", args: {} }),
    } as MessageEvent);
    expect(fake.sent).toHaveLength(sentBeforeBig);
    showBridgeStatus();
    expect(fake.infoBoxes[fake.infoBoxes.length - 1]!.msg).toContain("连接状态：已连接");

    // auth_error closes socket & clears state
    await sock1.onMessage({ data: JSON.stringify({ type: "auth_error" }) } as MessageEvent);
    expect(fake.closed.some((c) => c.reason === "auth_failed")).toBe(true);
    showBridgeStatus();
    expect(fake.infoBoxes[fake.infoBoxes.length - 1]!.msg).toContain("连接状态：未连接");
  });

  it("drops stale socket events via connectionGen and isolates registerExternalApi from WS bridge", async () => {
    await connectBridge("tok-first-12345678");
    const sock1 = fake.sockets[0]!;
    sock1.onOpen();
    await sock1.onMessage({ data: JSON.stringify({ type: "auth_ok" }) } as MessageEvent);

    // Calling registerExternalApi must NOT break active WS dispatch
    registerExternalApi("review");
    expect(fake.externalApis.has("jlceda-typed-mcp.dispatch")).toBe(true);
    await sock1.onMessage({
      data: JSON.stringify({ type: "invoke", id: "ws-after-ext", namespace: "dmt_Project", method: "getCurrentProjectInfo", args: {} }),
    } as MessageEvent);
    expect(fake.sent.some((m) => JSON.parse(m.raw).id === "ws-after-ext")).toBe(true);

    // Reconnecting supersedes sock1: stale sock1 callbacks must be ignored
    await connectBridge("tok-second-12345678");
    const sock2 = fake.sockets[1]!;
    expect(fake.closed.some((c) => c.reason === "reconnecting")).toBe(true);
    const sentBefore = fake.sent.length;
    sock1.onOpen();
    await sock1.onMessage({
      data: JSON.stringify({ type: "invoke", id: "stale-msg", namespace: "dmt_Project", method: "getCurrentProjectInfo", args: {} }),
    } as MessageEvent);
    expect(fake.sent).toHaveLength(sentBefore);

    // configureBridge: cancelling preset dialog leaves config untouched and keeps sock2 state
    sock2.onOpen();
    await sock2.onMessage({ data: JSON.stringify({ type: "auth_ok" }) } as MessageEvent);
    fake.dialogQueue.push("ws://127.0.0.1:9999/bridge/ws", undefined);
    await configureBridge();
    expect(fake.storage.has("jlceda-typed-mcp.bridge-config")).toBe(false);

    // configureBridge: changing only preset hot-applies strict policy without disconnecting active socket
    fake.dialogQueue.push("ws://127.0.0.1:8765/bridge/ws", "strict");
    await configureBridge();
    expect(fake.closed.some((c) => c.reason === "reconfigured")).toBe(false);
    expect((fake.storage.get("jlceda-typed-mcp.bridge-config") as { preset: string }).preset).toBe("strict");
    await sock2.onMessage({
      data: JSON.stringify({ type: "invoke", id: "strict-check", namespace: "dmt_Project", method: "getCurrentProjectInfo", args: {} }),
    } as MessageEvent);
    expect(JSON.parse(fake.sent.at(-1)!.raw)).toMatchObject({ id: "strict-check", ok: false, error: { code: "capability_disabled" } });

    // send throw resets state & closes socket
    await connectBridge("tok-third-123456789");
    const sock3 = fake.sockets[2]!;
    fake.setWsSendThrow(new Error("broken"));
    sock3.onOpen();
    expect(fake.closed.some((c) => c.reason === "send_failed")).toBe(true);
    fake.setWsSendThrow(undefined);

    // deactivate still unregisters external API even if socket close throws
    fake.setWsCloseThrow(new Error("close boom"));
    deactivate();
    expect(fake.externalApis.size).toBe(0);
    fake.setWsCloseThrow(undefined);

    // disconnectBridge resets state cleanly
    await connectBridge("tok-fourth-12345678");
    disconnectBridge();
    expect(fake.closed.some((c) => c.reason === "user_disconnect")).toBe(true);
  });

  it("validates loopback WebSocket URLs strictly even when global URL is unavailable", () => {
    vi.stubGlobal("URL", undefined);
    try {
      expect(isLoopbackWsUrl("ws://127.0.0.1:8765/bridge/ws")).toBe(true);
      expect(isLoopbackWsUrl("ws://127.0.0.1:18765/bridge/ws")).toBe(true);
      expect(isLoopbackWsUrl("WS://localhost:8765/bridge/ws")).toBe(true);
      expect(isLoopbackWsUrl("wss://[::1]:8765/bridge/ws")).toBe(true);
      expect(isLoopbackWsUrl("ws://127.0.0.1/bridge/ws")).toBe(true);
      expect(isLoopbackWsUrl("http://127.0.0.1:8765/bridge/ws")).toBe(false);
      expect(isLoopbackWsUrl("ws://127.0.0.1:0/bridge/ws")).toBe(false);
      expect(isLoopbackWsUrl("ws://127.0.0.1:65536/bridge/ws")).toBe(false);
      expect(isLoopbackWsUrl("ws://127.0.0.1:08765/bridge/ws")).toBe(false);
      expect(isLoopbackWsUrl("ws://user@127.0.0.1:8765/bridge/ws")).toBe(false);
      expect(isLoopbackWsUrl("ws://127.0.0.1:8765/bridge/ws?a=1")).toBe(false);
      expect(isLoopbackWsUrl("ws://127.0.0.1:8765/bridge/ws#frag")).toBe(false);
      expect(isLoopbackWsUrl("ws://127%2e0%2e0%2e1:8765/bridge/ws")).toBe(false);
      expect(isLoopbackWsUrl("ws://192.168.1.1:8765/bridge/ws")).toBe(false);
      expect(isLoopbackWsUrl("ws://127.0.0.1.evil.com:8765/bridge/ws")).toBe(false);
      expect(isLoopbackWsUrl("ws://127.0.0.1:8765\\@evil.com")).toBe(false);
      expect(isLoopbackWsUrl("ws://localhost.:8765/bridge/ws")).toBe(false);
      expect(isLoopbackWsUrl("ws://2130706433:8765/bridge/ws")).toBe(false);
      expect(isLoopbackWsUrl("ws://0x7f000001:8765/bridge/ws")).toBe(false);
      expect(isLoopbackWsUrl("ws://0177.0.0.1:8765/bridge/ws")).toBe(false);
      expect(isLoopbackWsUrl("ws://[::01]:8765/bridge/ws")).toBe(false);
      expect(isLoopbackWsUrl("ws://[0:0:0:0:0:0:0:1]:8765/bridge/ws")).toBe(false);
      expect(isLoopbackWsUrl("ws://127.0.0.1:/bridge/ws")).toBe(false);
      expect(isLoopbackWsUrl(`ws://127.0.0.1:8765/${"a".repeat(250)}`)).toBe(false);
      expect(isLoopbackWsUrl("ws://127.0.0.1:8765/bridge\x85ws")).toBe(false);
      expect(isLoopbackWsUrl("ws://127.0.0.1:8765/bridge\u202ews")).toBe(false);
      expect(isLoopbackWsUrl("ws://127.0.0.1:8765/bridge\u2066ws")).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("auto-opens settings panel silently only on first install and still probes disabled external interaction", async () => {
    vi.useFakeTimers();
    try {
      // First install: opens silently and records onboarding flag
      activate();
      await vi.advanceTimersByTimeAsync(900);
      expect(fake.iframes.size).toBe(1);
      expect(fake.storage.get("jlceda-typed-mcp.onboarding-shown")).toBe(true);
      deactivate();
      expect(fake.iframes.size).toBe(0);

      // Already onboarded + permission probe passes: stays quiet
      activate();
      await vi.advanceTimersByTimeAsync(900);
      expect(fake.iframes.size).toBe(0);

      // Already onboarded + external interaction disabled: does NOT auto-open again,
      // but opening the panel still reports externalInteraction=false via probe
      fake.setWsCloseThrow(new Error("需要启用外部交互权限"));
      activate();
      await vi.advanceTimersByTimeAsync(900);
      expect(fake.iframes.size).toBe(0);
      await openSettingsPanel();
      expect(fake.iframes.size).toBe(1);
      const rpc = fake.rpcServices.get("jlceda-typed-mcp.settings");
      const st = (await rpc!({ action: "get_state" })) as { ok: boolean; state: { externalInteraction: boolean | null } };
      expect(st.ok).toBe(true);
      expect(st.state.externalInteraction).toBe(false);
      fake.setWsCloseThrow(undefined);
    } finally {
      vi.useRealTimers();
    }
  });

  it("handles mid-dialog config changes, tokenized URL redaction, handshake timeout, and failed onboarding", async () => {
    // Tokenized rejected URL must NOT echo token in error/toast
    fake.storage.set("jlceda-typed-mcp.bridge-config", {
      bridgeUrl: "ws://evil.example:8765/bridge/ws?token=supersecret999",
      preset: "review",
    });
    await connectBridge("tok-redact-12345678");
    expect(fake.toasts.every((t) => !t.includes("supersecret999"))).toBe(true);

    // Reset to valid URL and test mid-dialog config change race using official 7-arg callback signature
    fake.storage.set("jlceda-typed-mcp.bridge-config", {
      bridgeUrl: "ws://127.0.0.1:8765/bridge/ws",
      preset: "review",
    });
    let resolveDialog!: (val: string) => void;
    const tokenDialogTypes: Array<string | undefined> = [];
    fake.eda.sys_Dialog!.showInputDialog = (
      _before?: string,
      _after?: string,
      _title?: string,
      type?: string,
      _val?: string,
      _other?: unknown,
      cb?: (v: unknown) => void,
    ) => {
      tokenDialogTypes.push(type);
      resolveDialog = (val: string) => cb?.(val);
    };
    const pendingConnect = connectBridge();
    expect(tokenDialogTypes[0]).toBe("password");
    fake.storage.set("jlceda-typed-mcp.bridge-config", {
      bridgeUrl: "ws://127.0.0.1:9876/bridge/ws",
      preset: "review",
    });
    resolveDialog("dialog-race-token-123456");
    await pendingConnect;
    expect(fake.sockets[fake.sockets.length - 1]?.url).toBe("ws://127.0.0.1:9876/bridge/ws");

    // H1 regression: submitting a short token while already connected MUST NOT brick active connection!
    const liveSock = fake.sockets[fake.sockets.length - 1]!;
    liveSock.onOpen();
    await liveSock.onMessage({ data: JSON.stringify({ type: "auth_ok" }) } as MessageEvent);
    await connectBridge("short");
    await liveSock.onMessage({
      data: JSON.stringify({ type: "invoke", id: "still-alive", namespace: "dmt_Project", method: "getCurrentProjectInfo", args: {} }),
    } as MessageEvent);
    expect(fake.sent.some((m) => JSON.parse(m.raw).id === "still-alive")).toBe(true);

    // Mid-dialog change to non-loopback URL must refuse (clear sessionToken via disconnect first so dialog opens)
    disconnectBridge();
    fake.storage.set("jlceda-typed-mcp.bridge-config", {
      bridgeUrl: "ws://127.0.0.1:8765/bridge/ws",
      preset: "review",
    });
    const beforeCount = fake.sockets.length;
    const pendingBad = connectBridge();
    fake.storage.set("jlceda-typed-mcp.bridge-config", {
      bridgeUrl: "ws://evil.example:8765/bridge/ws",
      preset: "review",
    });
    resolveDialog("dialog-race-token-654321");
    await pendingBad;
    expect(fake.sockets).toHaveLength(beforeCount);

    // Overlapping connectBridge() cancels the stale first dialog via dialogGen
    let resolveFirst!: (val: string) => void;
    let resolveSecond!: (val: string) => void;
    let dialogIdx = 0;
    fake.storage.set("jlceda-typed-mcp.bridge-config", {
      bridgeUrl: "ws://127.0.0.1:8765/bridge/ws",
      preset: "review",
    });
    fake.eda.sys_Dialog!.showInputDialog = (
      _b?: string,
      _a?: string,
      _t?: string,
      _ty?: string,
      _v?: string,
      _o?: unknown,
      cb?: (v: unknown) => void,
    ) => {
      dialogIdx += 1;
      if (dialogIdx === 1) resolveFirst = (val) => cb?.(val);
      else resolveSecond = (val) => cb?.(val);
    };
    const p1 = connectBridge();
    const p2 = connectBridge();
    resolveSecond("second-dialog-token-12345");
    await p2;
    const countAfterSecond = fake.sockets.length;
    resolveFirst("first-stale-token-123456");
    await p1;
    expect(fake.sockets).toHaveLength(countAfterSecond);

    // Handshake timeout resets state and clears sessionToken even if onConnected never fires
    vi.useFakeTimers();
    try {
      await connectBridge("timeout-no-open-12345678");
      await vi.advanceTimersByTimeAsync(10_500);
      expect(fake.closed.some((c) => c.reason === "auth_timeout")).toBe(true);
      showBridgeStatus();
      expect(fake.infoBoxes[fake.infoBoxes.length - 1]!.msg).toContain("连接状态：未连接");
    } finally {
      vi.useRealTimers();
    }

    // activate() must NOT set ONBOARDING_KEY if openIFrame fails
    deactivate();
    fake.storage.delete("jlceda-typed-mcp.onboarding-shown");
    vi.useFakeTimers();
    try {
      fake.setOpenIFrameImpl(async () => false);
      activate();
      await vi.advanceTimersByTimeAsync(900);
      expect(fake.storage.get("jlceda-typed-mcp.onboarding-shown")).toBeUndefined();
      fake.setOpenIFrameImpl(undefined);
    } finally {
      vi.useRealTimers();
    }

    // deactivate() with missing global eda must not throw
    delete (globalThis as { eda?: EdaLike }).eda;
    expect(() => deactivate()).not.toThrow();
  });
});

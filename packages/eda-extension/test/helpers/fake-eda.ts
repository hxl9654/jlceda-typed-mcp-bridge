import type { EdaLike } from "../../src/dispatcher.js";

export interface FakeSocketCall {
  id: string;
  url: string;
  onMessage: (event: MessageEvent) => void | Promise<void>;
  onOpen: () => void;
}

export function createFakeEda() {
  const storage = new Map<string, unknown>();
  const sent: Array<{ id: string; raw: string }> = [];
  const closed: Array<{ id: string; code?: number; reason?: string }> = [];
  const toasts: string[] = [];
  const infoBoxes: Array<{ msg: string; title?: string }> = [];
  const sockets: FakeSocketCall[] = [];
  const externalApis = new Map<string, (...args: unknown[]) => unknown>();
  const dialogQueue: Array<string | undefined> = [];
  const dialogCalls: Array<{ before?: string; after?: string; title?: string; type?: string; value?: string }> = [];
  const rpcServices = new Map<string, (msg: unknown) => unknown | Promise<unknown>>();
  const iframes = new Map<string, { file: string; width?: number; height?: number; visible: boolean }>();
  let privateBusCreated = 0;
  let privateBusRemoved = 0;
  let storageSetImpl: ((key: string, val: unknown) => Promise<boolean> | boolean | void) | undefined;
  let storageDeleteImpl: ((key: string) => Promise<boolean> | boolean | void) | undefined;
  let wsRegisterThrow: Error | undefined;
  let wsSendThrow: Error | undefined;
  let wsCloseThrow: Error | undefined;
  let openIFrameImpl:
    | ((file: string, width?: number, height?: number, id?: string) => Promise<boolean>)
    | undefined;

  const eda: EdaLike = {
    sys_Storage: {
      getExtensionUserConfig: (key: string) => storage.get(key),
      setExtensionUserConfig: async (key: string, val: unknown) => {
        if (storageSetImpl) return await storageSetImpl(key, val);
        storage.set(key, val);
        return true;
      },
      deleteExtensionUserConfig: async (key: string) => {
        if (storageDeleteImpl) return await storageDeleteImpl(key);
        storage.delete(key);
        return true;
      },
    },
    sys_Dialog: {
      showInputDialog: (
        beforeContent?: string,
        afterContent?: string,
        title?: string,
        type?: string,
        value?: string,
        _other?: unknown,
        callbackFn?: (v: unknown) => void,
      ) => {
        dialogCalls.push({
          ...(beforeContent !== undefined ? { before: beforeContent } : {}),
          ...(afterContent !== undefined ? { after: afterContent } : {}),
          ...(title !== undefined ? { title } : {}),
          ...(type !== undefined ? { type } : {}),
          ...(value !== undefined ? { value } : {}),
        });
        const next = dialogQueue.shift();
        if (typeof callbackFn === "function") {
          callbackFn(next);
        }
      },
    },
    sys_ToastMessage: {
      showMessage: (msg: string) => {
        toasts.push(msg);
      },
    },
    sys_MessageBox: {
      showInformationMessage: (msg: string, title?: string) => {
        infoBoxes.push({ msg, ...(title !== undefined ? { title } : {}) });
      },
    },
    sys_Environment: {
      isWeb: () => false,
      getEditorCurrentVersion: () => "4.1.148",
    },
    sys_FileSystem: {
      saveFileToFileSystem: async () => true,
      readFileFromFileSystem: async () => new Blob(["ok"]),
      getExtensionFile: async () => undefined,
      saveFile: async () => undefined,
    },
    sys_WebSocket: {
      register: (id: string, url: string, onMessage: FakeSocketCall["onMessage"], onOpen: () => void) => {
        if (wsRegisterThrow) throw wsRegisterThrow;
        sockets.push({ id, url, onMessage, onOpen });
      },
      send: (id: string, raw: string) => {
        if (wsSendThrow) throw wsSendThrow;
        sent.push({ id, raw });
      },
      close: (id: string, code?: number, reason?: string) => {
        if (wsCloseThrow) throw wsCloseThrow;
        closed.push({ id, ...(code !== undefined ? { code } : {}), ...(reason !== undefined ? { reason } : {}) });
      },
    },
    sys_ExternalApi: {
      register: (ns: string, name: string, fn: (...args: unknown[]) => unknown) => {
        externalApis.set(`${ns}.${name}`, fn);
      },
      unregister: (ns: string, name: string) => {
        externalApis.delete(`${ns}.${name}`);
      },
    },
    sys_MessageBus: {
      createPrivateMessageBus: () => {
        privateBusCreated += 1;
      },
      removePrivateMessageBus: () => {
        privateBusRemoved += 1;
      },
      rpcService: (topic: string, fn: (msg: unknown) => unknown | Promise<unknown>) => {
        rpcServices.set(topic, fn);
      },
    },
    sys_IFrame: {
      isIFrameAlreadyExist: async (id: string) => iframes.has(id),
      openIFrame: async (file: string, width?: number, height?: number, id?: string) => {
        if (openIFrameImpl) return openIFrameImpl(file, width, height, id);
        if (id && iframes.has(id)) return false;
        if (id) {
          iframes.set(id, {
            file,
            visible: true,
            ...(width !== undefined ? { width } : {}),
            ...(height !== undefined ? { height } : {}),
          });
        }
        return true;
      },
      showIFrame: async (id: string) => {
        const entry = iframes.get(id);
        if (!entry) return false;
        entry.visible = true;
        return true;
      },
      closeIFrame: async (id?: string) => {
        if (!id) {
          iframes.clear();
          return true;
        }
        return iframes.delete(id);
      },
    },
    dmt_Project: {
      getCurrentProjectInfo: async () => ({ friendlyName: "DemoProject" }),
    },
  };

  return {
    eda,
    storage,
    sent,
    closed,
    toasts,
    infoBoxes,
    sockets,
    externalApis,
    dialogQueue,
    dialogCalls,
    rpcServices,
    iframes,
    setStorageSetImpl: (fn?: typeof storageSetImpl) => {
      storageSetImpl = fn;
    },
    setStorageDeleteImpl: (fn?: typeof storageDeleteImpl) => {
      storageDeleteImpl = fn;
    },
    getPrivateBusCreated: () => privateBusCreated,
    getPrivateBusRemoved: () => privateBusRemoved,
    setOpenIFrameImpl: (fn?: typeof openIFrameImpl) => {
      openIFrameImpl = fn;
    },
    setWsRegisterThrow: (err?: Error) => {
      wsRegisterThrow = err;
    },
    setWsSendThrow: (err?: Error) => {
      wsSendThrow = err;
    },
    setWsCloseThrow: (err?: Error) => {
      wsCloseThrow = err;
    },
  };
}

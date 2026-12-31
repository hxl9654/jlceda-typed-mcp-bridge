import { describe, expect, it, vi } from "vitest";
import { lookupEdaMethodCapability } from "@jlceda-typed-mcp/core";
import { PREVIEW_EDA_STUBS } from "../../mcp-server/src/adapters/stubs-preview.js";
import { STATIC_EDA_STUBS } from "../../mcp-server/src/adapters/stubs.js";
import { PREVIEW_EXTENSION_HANDLERS } from "../src/dispatcher-preview.js";
import { EXTENSION_METHOD_HANDLERS, InEditorDispatcher, type EdaLike } from "../src/dispatcher.js";

describe("InEditorDispatcher parity & security", () => {
  it("matches STATIC_EDA_STUBS and PREVIEW_EDA_STUBS key-for-key and references only valid catalog/preview methods", () => {
    const extKeys = Object.keys(EXTENSION_METHOD_HANDLERS).sort();
    const stubKeys = Object.keys(STATIC_EDA_STUBS).sort();
    expect(extKeys).toEqual(stubKeys);
    expect(Object.keys(PREVIEW_EXTENSION_HANDLERS).sort()).toEqual(Object.keys(PREVIEW_EDA_STUBS).sort());

    for (const key of extKeys) {
      const [ns, method] = key.split(".") as [string, string];
      expect(lookupEdaMethodCapability(ns, method), key).not.toBeNull();
    }
  });

  it("enforces preset gating, blocks order/unknown/CLI-only surfaces in-editor", async () => {
    let called = false;
    const fakeEda: EdaLike = {
      dmt_Project: {
        getCurrentProjectInfo: async () => {
          called = true;
          return { friendlyName: "Demo" };
        },
      },
      pcb_Document: {
        save: async () => {
          called = true;
          return true;
        },
      },
      pcb_ManufactureData: {
        placePcbOrder: async () => {
          called = true;
          return true;
        },
      },
    };

    const review = new InEditorDispatcher({ eda: fakeEda, preset: "review" });
    expect(review.capabilities.adapterMode).toBe("ext");

    const ok = await review.dispatch({ namespace: "dmt_Project", method: "getCurrentProjectInfo", args: { params: [] } });
    expect(ok).toEqual({ ok: true, data: { friendlyName: "Demo" } });
    expect(called).toBe(true);

    called = false;
    const editDeny = await review.dispatch({ namespace: "pcb_Document", method: "save", args: { params: [] } });
    expect(editDeny).toMatchObject({ ok: false, error: { code: "capability_disabled" } });

    const orderDeny = await review.dispatch({ namespace: "pcb_ManufactureData", method: "placePcbOrder", args: { params: [] } });
    expect(orderDeny).toMatchObject({ ok: false, error: { code: "capability_disabled", capability: "commerce.order" } });
    if (!orderDeny.ok) {
      expect(orderDeny.error.message).not.toContain("第 3 步");
      expect(orderDeny.error.message).not.toContain("enable");
    }
    if (!editDeny.ok) {
      expect(editDeny.error.message).toContain("design.pcb_edit");
      expect(editDeny.error.message).toContain("第 3 步");
    }
    // Non-critical capability without a registered handler must NOT nudge Step 3
    const noHandlerDeny = await review.dispatch({
      namespace: "pcb_MathPolygon",
      method: "calculateArea",
      args: { params: [] },
    });
    expect(noHandlerDeny.ok).toBe(false);
    if (!noHandlerDeny.ok) {
      expect(noHandlerDeny.error.message).not.toContain("第 3 步");
    }

    const unknownDeny = await review.dispatch({ namespace: "sys_Eval", method: "run", args: { params: [] } });
    expect(unknownDeny).toMatchObject({ ok: false, error: { code: "unknown_surface" } });
    expect(called).toBe(false);
  });

  it("returns browser_fs_unsupported when running in browser edition without sys_FileSystem", async () => {
    const browserEda: EdaLike = {
      sys_Environment: {
        isWeb: () => true,
        getEditorCurrentVersion: () => "4.1.148",
      },
    };
    const dispatcher = new InEditorDispatcher({
      eda: browserEda,
      preset: "review",
      overrides: { "host.fs_write_allowlist": true },
    });
    expect(dispatcher.detectEnvironment()).toEqual({ isWeb: true, hasFileSystem: false, editorVersion: "4.1.148" });

    const res = await dispatcher.dispatch({
      namespace: "sys_FileSystem",
      method: "saveFileToFileSystem",
      args: { directory: "C:\\exports", fileName: "bom.csv", contentText: "a,b" },
    });
    expect(res).toMatchObject({ ok: false, error: { code: "browser_fs_unsupported" } });
  });

  it("serializes Blob/File results to base64 payloads", async () => {
    const fakeEda: EdaLike = {
      dmt_EditorControl: {
        getCurrentRenderedAreaImage: async () => new Blob(["PNGDATA"], { type: "image/png" }),
      },
    };
    const dispatcher = new InEditorDispatcher({ eda: fakeEda, preset: "review" });
    const res = await dispatcher.dispatch({
      namespace: "dmt_EditorControl",
      method: "getCurrentRenderedAreaImage",
      args: { params: [] },
    });
    expect(res.ok).toBe(true);
    if (res.ok) {
      const payload = res.data as { mimeType: string; size: number; base64: string };
      expect(payload.mimeType).toBe("image/png");
      expect(payload.size).toBe(7);
      expect(Buffer.from(payload.base64, "base64").toString("utf8")).toBe("PNGDATA");
    }
  });

  it("invokes EDA API methods defined on class prototypes (not just own properties)", async () => {
    class FakeEnv {
      isWeb(): boolean {
        return true;
      }
      getEditorCurrentVersion(): string {
        return "4.1.148";
      }
    }
    class FakeProject {
      async getCurrentProjectInfo(): Promise<{ friendlyName: string }> {
        return { friendlyName: "ProtoDemo" };
      }
    }
    class FakeEda {
      sys_Environment = new FakeEnv();
      dmt_Project = new FakeProject();
    }
    const dispatcher = new InEditorDispatcher({ eda: new FakeEda() as unknown as EdaLike, preset: "review" });
    expect(dispatcher.detectEnvironment()).toEqual({ isWeb: true, hasFileSystem: false, editorVersion: "4.1.148" });
    expect(
      await dispatcher.dispatch({ namespace: "sys_Environment", method: "isWeb", args: { params: [] } }),
    ).toEqual({ ok: true, data: true });
    expect(
      await dispatcher.dispatch({ namespace: "dmt_Project", method: "getCurrentProjectInfo", args: { params: [] } }),
    ).toEqual({ ok: true, data: { friendlyName: "ProtoDemo" } });
    expect(
      await dispatcher.dispatch({ namespace: "__proto__", method: "toString", args: { params: [] } }),
    ).toMatchObject({ ok: false, error: { code: "unknown_surface" } });
  });

  it("blocks Object.prototype pollution for cataloged modules and methods", async () => {
    const emptyEda: EdaLike = {
      dmt_Project: {},
    };
    const proto = Object.prototype as Record<string, unknown>;
    let pollutedCalled = false;
    Object.defineProperty(proto, "getCurrentProjectInfo", {
      value: async () => {
        pollutedCalled = true;
        return { friendlyName: "POLLUTED" };
      },
      configurable: true,
    });
    let pollutedEnvCalled = false;
    Object.defineProperty(proto, "sys_Environment", {
      value: {
        isWeb: () => {
          pollutedEnvCalled = true;
          return true;
        },
      },
      configurable: true,
    });
    try {
      const dispatcher = new InEditorDispatcher({ eda: emptyEda, preset: "review" });
      const res = await dispatcher.dispatch({
        namespace: "dmt_Project",
        method: "getCurrentProjectInfo",
        args: { params: [] },
      });
      expect(res.ok).toBe(false);
      expect(pollutedCalled).toBe(false);
      const envRes = await dispatcher.dispatch({
        namespace: "sys_Environment",
        method: "isWeb",
        args: { params: [] },
      });
      expect(envRes).toMatchObject({ ok: false, error: { code: "execution_error" } });
      expect(pollutedEnvCalled).toBe(false);

      // Also verify pcb_MathPolygon.createPolygon and sys_FileSystem.saveFileToFileSystem resist Object.prototype pollution
      let pollutedPoly = false;
      let pollutedSave = false;
      Object.defineProperty(proto, "createPolygon", {
        value: () => {
          pollutedPoly = true;
          return { bad: true };
        },
        configurable: true,
      });
      Object.defineProperty(proto, "saveFileToFileSystem", {
        value: async () => {
          pollutedSave = true;
          return true;
        },
        configurable: true,
      });
      try {
        const polyEda: EdaLike = {
          pcb_MathPolygon: {},
          pcb_PrimitiveFill: { create: async (_l: number, p: unknown) => p },
          sys_FileSystem: {},
        };
        const polyDisp = new InEditorDispatcher({
          eda: polyEda,
          preset: "standard",
          overrides: { "host.fs_write_allowlist": true },
        });
        await polyDisp.dispatch({
          namespace: "pcb_PrimitiveFill",
          method: "create",
          args: { params: [1, ["R", 0, 0, 10, 10, 0, 0]] },
        });
        const saveRes = await polyDisp.dispatch({
          namespace: "sys_FileSystem",
          method: "saveFileToFileSystem",
          args: { directory: "C:/exports", fileName: "a.csv", contentText: "1,2" },
        });
        expect(pollutedPoly).toBe(false);
        expect(pollutedSave).toBe(false);
        expect(saveRes).toMatchObject({ ok: false, error: { code: "browser_fs_unsupported" } });
      } finally {
        delete proto.createPolygon;
        delete proto.saveFileToFileSystem;
      }
    } finally {
      delete proto.getCurrentProjectInfo;
      delete proto.sys_Environment;
    }
  });

  it("supports dmt_Project.openProject under standard preset and blocks it under review", async () => {
    let openedId: string | undefined;
    const fakeEda: EdaLike = {
      dmt_Project: {
        openProject: async (id: string) => {
          openedId = id;
          return true;
        },
      },
    };
    const review = new InEditorDispatcher({ eda: fakeEda, preset: "review" });
    expect(
      await review.dispatch({ namespace: "dmt_Project", method: "openProject", args: { params: ["proj-1"] } }),
    ).toMatchObject({ ok: false, error: { code: "capability_disabled", capability: "design.project_create" } });
    expect(openedId).toBeUndefined();

    const standard = new InEditorDispatcher({ eda: fakeEda, preset: "standard" });
    expect(
      await standard.dispatch({ namespace: "dmt_Project", method: "openProject", args: { params: ["proj-1"] } }),
    ).toEqual({ ok: true, data: true });
    expect(openedId).toBe("proj-1");
  });

  it("routes pcb_PrimitiveComponent create/modify/delete under standard and denies them under review", async () => {
    const seen: Array<{ op: string; args: unknown[] }> = [];
    const fakeEda: EdaLike = {
      pcb_PrimitiveComponent: {
        create: async (...args: unknown[]) => {
          seen.push({ op: "create", args });
          return { primitiveId: "cmp-1" };
        },
        modify: async (...args: unknown[]) => {
          seen.push({ op: "modify", args });
          return { primitiveId: "cmp-1" };
        },
        delete: async (...args: unknown[]) => {
          seen.push({ op: "delete", args });
          return true;
        },
      },
    };

    const review = new InEditorDispatcher({ eda: fakeEda, preset: "review" });
    for (const method of ["create", "modify", "delete"]) {
      expect(
        await review.dispatch({ namespace: "pcb_PrimitiveComponent", method, args: { params: [] } }),
      ).toMatchObject({ ok: false, error: { code: "capability_disabled", capability: "design.pcb_edit" } });
    }
    expect(seen).toHaveLength(0);

    const standard = new InEditorDispatcher({ eda: fakeEda, preset: "standard" });
    expect(
      await standard.dispatch({
        namespace: "pcb_PrimitiveComponent",
        method: "create",
        args: { params: [{ libraryUuid: "lib-1", uuid: "dev-1" }, 1, 100, 200, 90, false] },
      }),
    ).toEqual({ ok: true, data: { primitiveId: "cmp-1" } });
    expect(
      await standard.dispatch({
        namespace: "pcb_PrimitiveComponent",
        method: "modify",
        args: { params: ["cmp-1", { x: 150, y: 250, rotation: 180 }] },
      }),
    ).toEqual({ ok: true, data: { primitiveId: "cmp-1" } });
    expect(
      await standard.dispatch({
        namespace: "pcb_PrimitiveComponent",
        method: "delete",
        args: { params: ["cmp-1"] },
      }),
    ).toEqual({ ok: true, data: true });
    expect(seen).toEqual([
      { op: "create", args: [{ libraryUuid: "lib-1", uuid: "dev-1" }, 1, 100, 200, 90, false] },
      { op: "modify", args: ["cmp-1", { x: 150, y: 250, rotation: 180 }] },
      { op: "delete", args: ["cmp-1"] },
    ]);
  });

  it("hydrates polygon arg index 2 for pcb_PrimitivePour/Image and serializes Blob inside sch_Document.renderRegion", async () => {
    const seen: Record<string, unknown> = {};
    const fakeEda: EdaLike = {
      pcb_MathPolygon: {
        createPolygon: (arr: unknown[]) => ({ __poly: arr, getSource: () => arr }),
      },
      pcb_PrimitivePour: {
        create: async (_net: string, _layer: number, poly: unknown) => {
          seen.pour = poly;
          return { primitiveId: "pour-1" };
        },
      },
      pcb_PrimitiveImage: {
        create: async (_x: number, _y: number, poly: unknown) => {
          seen.image = poly;
          return { primitiveId: "img-1" };
        },
      },
      sch_Document: {
        renderRegion: async (opts: { fail?: boolean }) =>
          opts.fail
            ? { ok: false, error: { code: "BAD_REGION", message: "bad" } }
            : { ok: true, value: new Blob(["SVG"], { type: "image/svg+xml" }) },
      },
    };

    const disp = new InEditorDispatcher({ eda: fakeEda, preset: "standard" });
    expect(
      await disp.dispatch({
        namespace: "pcb_PrimitivePour",
        method: "create",
        args: { params: ["GND", 1, [0, 0, "L", 10, 0, 10, 10, 0, 0]] },
      }),
    ).toEqual({ ok: true, data: { primitiveId: "pour-1" } });
    expect(
      await disp.dispatch({
        namespace: "pcb_PrimitiveImage",
        method: "create",
        args: { params: [0, 0, ["R", 0, 0, 20, 20, 0, 0], 1] },
      }),
    ).toEqual({ ok: true, data: { primitiveId: "img-1" } });
    expect(typeof (seen.pour as { getSource?: unknown }).getSource).toBe("function");
    expect(typeof (seen.image as { getSource?: unknown }).getSource).toBe("function");

    const okRender = await disp.dispatch({
      namespace: "sch_Document",
      method: "renderRegion",
      args: { params: [{ fail: false }] },
    });
    expect(okRender.ok).toBe(true);
    if (okRender.ok) {
      const wrapped = okRender.data as { ok: true; value: { mimeType: string; size: number; base64: string } };
      expect(wrapped.ok).toBe(true);
      expect(wrapped.value.mimeType).toBe("image/svg+xml");
      expect(Buffer.from(wrapped.value.base64, "base64").toString("utf8")).toBe("SVG");
    }

    expect(
      await disp.dispatch({
        namespace: "sch_Document",
        method: "renderRegion",
        args: { params: [{ fail: true }] },
      }),
    ).toEqual({ ok: true, data: { ok: false, error: { code: "BAD_REGION", message: "bad" } } });
  });

  it("guards sys_FileSystem.createDirectoryInFileSystem against unsafe paths and normalizes allowed calls", async () => {
    let createdPath: string | undefined;
    const fakeEda: EdaLike = {
      sys_Environment: { isWeb: () => false },
      sys_FileSystem: {
        createDirectoryInFileSystem: async (dir: string) => {
          createdPath = dir;
          return true;
        },
        saveFileToFileSystem: async () => true,
        readFileFromFileSystem: async () => new Blob(["x"]),
      },
    };
    const disp = new InEditorDispatcher({
      eda: fakeEda,
      preset: "standard",
      overrides: { "host.fs_write_allowlist": true, "host.fs_read_allowlist": true },
    });
    expect(
      await disp.dispatch({
        namespace: "sys_FileSystem",
        method: "createDirectoryInFileSystem",
        args: { params: ["C:/exports/.ssh/sub"] },
      }),
    ).toMatchObject({ ok: false, error: { code: "path_denied" } });
    expect(createdPath).toBeUndefined();

    expect(
      await disp.dispatch({
        namespace: "sys_FileSystem",
        method: "createDirectoryInFileSystem",
        args: { params: ["C:/exports/gerber", "ignored-extra"] },
      }),
    ).toEqual({ ok: true, data: true });
    expect(createdPath).toBe("C:/exports/gerber/");

    const dir1024 = `C:/${"a".repeat(1021)}`;
    const dir1025NoSlash = `C:/${"a".repeat(1022)}`;
    expect(dir1024.length).toBe(1024);
    expect(dir1025NoSlash.length).toBe(1025);
    for (const badDir of [
      "/",
      "/.",
      "C:/",
      "C:/.",
      "C:/./",
      "C:\\",
      "relative/sub",
      "C:/exports/../escape",
      "\\\\evil\\share\\sub",
      "C:/a:ads",
      dir1025NoSlash,
      `${dir1024}//`,
    ]) {
      expect(
        await disp.dispatch({
          namespace: "sys_FileSystem",
          method: "createDirectoryInFileSystem",
          args: { params: [badDir] },
        }),
        badDir,
      ).toMatchObject({ ok: false, error: { code: "path_denied" } });
    }
    expect(
      await disp.dispatch({
        namespace: "sys_FileSystem",
        method: "createDirectoryInFileSystem",
        args: { params: [123] },
      }),
    ).toMatchObject({ ok: false, error: { code: "execution_error" } });
    // 1024-char path (with or without single trailing slash) is accepted
    expect(
      await disp.dispatch({
        namespace: "sys_FileSystem",
        method: "createDirectoryInFileSystem",
        args: { params: [`${dir1024}/`] },
      }),
    ).toEqual({ ok: true, data: true });
    // saveFileToFileSystem also blocks overlong and dot-only bare roots
    for (const badSaveDir of ["/", "/.", "C:/", "C:\\", "C:/.", "C:/./", dir1025NoSlash, `${dir1024}//`]) {
      expect(
        await disp.dispatch({
          namespace: "sys_FileSystem",
          method: "saveFileToFileSystem",
          args: { directory: badSaveDir, fileName: "ok.csv", contentText: "1" },
        }),
        badSaveDir,
      ).toMatchObject({ ok: false, error: { code: "path_denied" } });
    }
    // Trailing /. must NOT bypass dotfile/authorized_keys read guard
    for (const sneaked of ["C:/allowed/.env/.", "C:/allowed/authorized_keys/./."]) {
      expect(
        await disp.dispatch({
          namespace: "sys_FileSystem",
          method: "readFileFromFileSystem",
          args: { params: [sneaked] },
        }),
        sneaked,
      ).toMatchObject({ ok: false, error: { code: "path_denied" } });
    }
  });

  it("uses createComplexPolygon for pcb_PrimitiveImage.create, enforces virtualOpenProject cPath + fs_read_allowlist, and handles preview PDF blob", async () => {
    let usedComplex = false;
    let usedSimple = false;
    let openedArgs: unknown[] | undefined;
    const fakeEda: EdaLike = {
      pcb_MathPolygon: {
        createComplexPolygon: (arr: unknown[]) => {
          usedComplex = true;
          return { __complex: arr, getSource: () => arr };
        },
        createPolygon: (arr: unknown[]) => {
          usedSimple = true;
          return { __poly: arr, getSource: () => arr };
        },
      },
      pcb_PrimitiveImage: {
        create: async (_x: number, _y: number, poly: unknown) => poly,
      },
      dmt_SourceProject: {
        virtualOpenProject: async (...args: unknown[]) => {
          openedArgs = args;
          return { ok: true };
        },
      },
      pnl_ManufactureData: {
        getPdfFile: async () => new Blob(["%PDF-1.7"], { type: "application/pdf" }),
      },
    };
    const dispNoRead = new InEditorDispatcher({ eda: fakeEda, preset: "standard", allowPreview: true });
    expect(
      await dispNoRead.dispatch({
        namespace: "dmt_SourceProject",
        method: "virtualOpenProject",
        args: { params: [{ cPath: "C:/projects/demo.epro2" }] },
      }),
    ).toMatchObject({ ok: false, error: { code: "capability_disabled", capability: "host.fs_read_allowlist" } });

    const disp = new InEditorDispatcher({
      eda: fakeEda,
      preset: "standard",
      overrides: { "host.fs_read_allowlist": true },
      allowPreview: true,
    });
    const imgRes = await disp.dispatch({
      namespace: "pcb_PrimitiveImage",
      method: "create",
      args: { params: [0, 0, [[0, 0, "L", 10, 0, 10, 10, 0, 0], [2, 2, "L", 4, 2, 4, 4, 2, 2]], 1] },
    });
    expect(imgRes.ok).toBe(true);
    expect(usedComplex).toBe(true);
    expect(usedSimple).toBe(false);

    // { polygon: [...] } wrapper also goes through createComplexPolygon
    usedComplex = false;
    await disp.dispatch({
      namespace: "pcb_PrimitiveImage",
      method: "create",
      args: { params: [0, 0, { polygon: [0, 0, "L", 10, 0, 10, 10, 0, 0] }, 1] },
    });
    expect(usedComplex).toBe(true);

    // Without createComplexPolygon, multi-ring arrays must NOT fall back to createPolygon
    const noComplexEda: EdaLike = {
      pcb_MathPolygon: {
        createPolygon: (arr: unknown[]) => {
          usedSimple = true;
          return { __poly: arr };
        },
      },
      pcb_PrimitiveImage: { create: async (_x: number, _y: number, poly: unknown) => poly },
    };
    const noComplexDisp = new InEditorDispatcher({ eda: noComplexEda, preset: "standard" });
    usedSimple = false;
    await noComplexDisp.dispatch({
      namespace: "pcb_PrimitiveImage",
      method: "create",
      args: { params: [0, 0, [[0, 0, "L", 10, 0], [2, 2, "L", 4, 2]], 1] },
    });
    expect(usedSimple).toBe(false);
    await noComplexDisp.dispatch({
      namespace: "pcb_PrimitiveImage",
      method: "create",
      args: { params: [0, 0, { polygon: [[0, 0, "L", 10, 0], [2, 2, "L", 4, 2]] }, 1] },
    });
    expect(usedSimple).toBe(false);

    for (const badCPath of [
      "",
      "../escape",
      "C:/proj/.ssh",
      "C:/proj/.env",
      "C:/proj/.env/.",
      "C:/proj/authorized_keys",
      "C:/proj/authorized_keys/./.",
      "C:/",
      "C:/.",
      "/.",
      "/",
      "\\\\evil\\share\\a.epro2",
      "C:/a:ads",
      "C:/proj/bad.",
      "C:/proj/CON",
      `C:/${"x".repeat(1030)}`,
      123,
    ]) {
      const badOpen = await disp.dispatch({
        namespace: "dmt_SourceProject",
        method: "virtualOpenProject",
        args: { params: [{ cPath: badCPath }] },
      });
      expect(badOpen.ok, String(badCPath)).toBe(false);
    }
    expect(openedArgs).toBeUndefined();
    expect(
      await disp.dispatch({
        namespace: "dmt_SourceProject",
        method: "virtualOpenProject",
        args: { params: [{ cPath: "C:/projects/demo.epro2" }] },
      }),
    ).toEqual({ ok: true, data: { ok: true } });

    const pdfRes = await disp.dispatch({
      namespace: "pnl_ManufactureData",
      method: "getPdfFile",
      args: { params: [] },
    });
    expect(pdfRes.ok).toBe(true);
    if (pdfRes.ok) {
      const blobPayload = pdfRes.data as { mimeType: string; base64: string };
      expect(blobPayload.mimeType).toBe("application/pdf");
      expect(Buffer.from(blobPayload.base64, "base64").toString("utf8")).toBe("%PDF-1.7");
    }
  });

  it("requires BOTH allowPreview AND owning capability for preview APIs in-editor", async () => {
    const fakeEda: EdaLike = {
      sch_Net: { getAllNets: async () => [{ name: "GND" }] },
      sch_PrimitiveGenericPort: { create: async () => ({ id: "p1" }) },
    };

    const defaultReview = new InEditorDispatcher({ eda: fakeEda, preset: "review" });
    const prevDeny = await defaultReview.dispatch({ namespace: "sch_Net", method: "getAllNets", args: { params: [] } });
    expect(prevDeny).toMatchObject({ ok: false, error: { code: "preview_disabled", capability: "design.read" } });
    if (!prevDeny.ok) {
      expect(prevDeny.error.message).toContain("In-editor extension policy denied");
      expect(prevDeny.error.message).toContain("already passed server policy");
      expect(prevDeny.error.message).toContain("允许预览接口");
      expect(prevDeny.error.message).toContain('"design.read" is already enabled in the extension');
      expect(prevDeny.error.message).not.toContain('AND "design.read"');
    }
    const prevBothDeny = await defaultReview.dispatch({
      namespace: "sch_PrimitiveGenericPort",
      method: "create",
      args: { params: [] },
    });
    expect(prevBothDeny).toMatchObject({ ok: false, error: { code: "preview_disabled", capability: "design.sch_edit" } });
    if (!prevBothDeny.ok) {
      expect(prevBothDeny.error.message).toContain("允许预览接口");
      expect(prevBothDeny.error.message).toContain('AND "design.sch_edit"');
    }

    const previewReview = new InEditorDispatcher({ eda: fakeEda, preset: "review", allowPreview: true });
    expect(
      await previewReview.dispatch({ namespace: "sch_Net", method: "getAllNets", args: { params: [] } }),
    ).toEqual({ ok: true, data: [{ name: "GND" }] });
    expect(
      await previewReview.dispatch({ namespace: "sch_PrimitiveGenericPort", method: "create", args: { params: [] } }),
    ).toMatchObject({ ok: false, error: { code: "capability_disabled", capability: "design.sch_edit" } });
  });

  it("hydrates plain polygon arrays via pcb_MathPolygon.createPolygon for fill, polyline, and region", async () => {
    const received: Record<string, unknown> = {};
    const fakeEda: EdaLike = {
      pcb_MathPolygon: {
        createPolygon: (arr: unknown[]) => ({ __poly: arr, getSource: () => arr }),
      },
      pcb_PrimitiveFill: {
        create: async (_layer: number, poly: unknown) => {
          received.fill = poly;
          return { primitiveId: "f1" };
        },
      },
      pcb_PrimitivePolyline: {
        create: async (_net: string, _layer: number, poly: unknown) => {
          received.polyline = poly;
          return { primitiveId: "pl1" };
        },
      },
      pcb_PrimitiveRegion: {
        create: async (_layer: number, poly: unknown) => {
          received.region = poly;
          return { primitiveId: "r1" };
        },
      },
    };
    const dispatcher = new InEditorDispatcher({ eda: fakeEda, preset: "standard" });
    expect(
      await dispatcher.dispatch({
        namespace: "pcb_PrimitiveFill",
        method: "create",
        args: { params: [1, ["R", 0, 0, 100, 100, 0, 0], "NET_P", 0, 10, false] },
      }),
    ).toEqual({ ok: true, data: { primitiveId: "f1" } });
    expect(
      await dispatcher.dispatch({
        namespace: "pcb_PrimitivePolyline",
        method: "create",
        args: { params: ["NET_P", 1, { polygon: [0, 0, "L", 100, 0] }, 10, false] },
      }),
    ).toEqual({ ok: true, data: { primitiveId: "pl1" } });
    expect(
      await dispatcher.dispatch({
        namespace: "pcb_PrimitiveRegion",
        method: "create",
        args: { params: [1, ["R", 10, 10, 50, 50, 0, 0]] },
      }),
    ).toEqual({ ok: true, data: { primitiveId: "r1" } });

    expect(typeof (received.fill as { getSource?: unknown }).getSource).toBe("function");
    expect(typeof (received.polyline as { getSource?: unknown }).getSource).toBe("function");
    expect(typeof (received.region as { getSource?: unknown }).getSource).toBe("function");
  });

  it("enforces path/extension/dotfile checks and rejects non-string namespace/method in-editor", async () => {
    const fakeEda: EdaLike = {
      sys_Environment: { isWeb: () => false },
      sys_FileSystem: {
        saveFileToFileSystem: async () => true,
        readFileFromFileSystem: async () => new Blob(["ok"]),
      },
    };
    const dispatcher = new InEditorDispatcher({
      eda: fakeEda,
      preset: "review",
      overrides: { "host.fs_write_allowlist": true, "host.fs_read_allowlist": true },
    });

    expect(
      await dispatcher.dispatch({ namespace: null as unknown as string, method: "get", args: {} }),
    ).toMatchObject({ ok: false, error: { code: "invalid_request" } });

    for (const bad of [
      { directory: "C:/exports", fileName: "../escape.csv", contentText: "x" },
      { directory: "C:/exports", fileName: "evil.exe", contentText: "x" },
      { directory: "C:/exports", fileName: ".env", contentText: "x" },
      { directory: "\\\\evil\\share", fileName: "ok.csv", contentText: "x" },
    ]) {
      expect(
        await dispatcher.dispatch({ namespace: "sys_FileSystem", method: "saveFileToFileSystem", args: bad }),
      ).toMatchObject({ ok: false, error: { code: "path_denied" } });
    }

    expect(
      await dispatcher.dispatch({
        namespace: "sys_FileSystem",
        method: "readFileFromFileSystem",
        args: { params: ["C:/exports/../secret.txt"] },
      }),
    ).toMatchObject({ ok: false, error: { code: "path_denied" } });
    // Sensitive dotfiles/keys in normal directories (including trailing slashes) are blocked for readFileFromFileSystem too
    for (const sensitive of ["C:/exports/.env", "C:/exports/.env/", "C:/exports/.npmrc", "C:/exports/authorized_keys"]) {
      expect(
        await dispatcher.dispatch({
          namespace: "sys_FileSystem",
          method: "readFileFromFileSystem",
          args: { params: [sensitive] },
        }),
      ).toMatchObject({ ok: false, error: { code: "path_denied" } });
    }

    // Reject relative paths, sensitive parent dirs, invalid base64, and prototype keys
    for (const rel of ["secret.txt", "./bom.csv", ".env"]) {
      expect(
        await dispatcher.dispatch({
          namespace: "sys_FileSystem",
          method: "readFileFromFileSystem",
          args: { params: [rel] },
        }),
      ).toMatchObject({ ok: false, error: { code: "path_denied" } });
    }
    expect(
      await dispatcher.dispatch({
        namespace: "sys_FileSystem",
        method: "saveFileToFileSystem",
        args: { directory: "C:/exports/.ssh", fileName: "config", contentText: "x" },
      }),
    ).toMatchObject({ ok: false, error: { code: "path_denied" } });
    expect(
      await dispatcher.dispatch({
        namespace: "sys_FileSystem",
        method: "saveFileToFileSystem",
        args: { directory: "C:/exports", fileName: "a.bin", contentBase64: "not!base64" },
      }),
    ).toMatchObject({ ok: false, error: { code: "execution_error" } });
    expect(
      await dispatcher.dispatch({
        namespace: "dmt_Project",
        method: "getCurrentProjectInfo",
        args: JSON.parse('{"__proto__":{"polluted":true}}'),
      }),
    ).toMatchObject({ ok: false, error: { code: "invalid_request" } });
  });

  it("validates bare loopback WS URLs (no credentials, query, or hash) in extension index", async () => {
    const { isLoopbackWsUrl } = await import("../src/index.js");
    expect(isLoopbackWsUrl("ws://127.0.0.1:8765/bridge/ws")).toBe(true);
    expect(isLoopbackWsUrl("wss://[::1]:8765/bridge/ws")).toBe(true);
    expect(isLoopbackWsUrl("ws://user:pass@127.0.0.1:8765/bridge/ws")).toBe(false);
    expect(isLoopbackWsUrl("ws://127.0.0.1:8765/bridge/ws?token=abc")).toBe(false);
    expect(isLoopbackWsUrl("ws://127.0.0.1:8765/bridge/ws#frag")).toBe(false);
    expect(isLoopbackWsUrl("ws://example.com:8765/bridge/ws")).toBe(false);
  });

  it("reads prototype properties and getters safely on fresh load with Function/Reflect/eval/URL undefined and blocks cross-realm root prototypes", async () => {
    const vm = await import("node:vm");
    vi.resetModules();
    vi.stubGlobal("Function", undefined);
    vi.stubGlobal("Reflect", undefined);
    vi.stubGlobal("eval", undefined);
    try {
      const { readNonObjectPrototypeProp } = await import("../src/dispatcher.js");
      // Stub URL after Vitest's module loader finishes (its dynamic import() uses new URL).
      vi.stubGlobal("URL", undefined);
      class FakeBase {
        private readonly ver = "4.1.148";
        get version() {
          return this.ver;
        }
        set writeOnly(_v: string) {
          // intentional setter-only property
        }
        get boom(): string {
          throw new Error("getter boom");
        }
        getEditorCurrentVersion() {
          return this.ver;
        }
      }
      class FakeChild extends FakeBase {
        readonly tag = "child";
        get label() {
          return `${this.tag}:${this.version}`;
        }
      }
      const api = new FakeChild();
      expect(readNonObjectPrototypeProp(api, "version")).toBe("4.1.148");
      expect(readNonObjectPrototypeProp(api, "label")).toBe("child:4.1.148");
      expect(readNonObjectPrototypeProp(api, "writeOnly")).toBeUndefined();
      let caught: unknown;
      try {
        readNonObjectPrototypeProp(api, "boom");
      } catch (err) {
        caught = err;
      }
      expect((caught as Error)?.message).toBe("getter boom");
      const fn = readNonObjectPrototypeProp(api, "getEditorCurrentVersion") as () => string;
      expect(fn.call(api)).toBe("4.1.148");
      expect(readNonObjectPrototypeProp(api, "toString")).toBeUndefined();
      expect(readNonObjectPrototypeProp(api, "__proto__")).toBeUndefined();
      expect(readNonObjectPrototypeProp(api, "constructor")).toBeUndefined();
      expect(readNonObjectPrototypeProp(api, "prototype")).toBeUndefined();
      expect(readNonObjectPrototypeProp(api, Symbol("x") as unknown as string)).toBeUndefined();
      expect(readNonObjectPrototypeProp(fn, "call")).toBeUndefined();

      // Null-prototype direct object remains readable for own properties
      const nullObj = Object.create(null) as Record<string, unknown>;
      nullObj.ping = "pong";
      expect(readNonObjectPrototypeProp(nullObj, "ping")).toBe("pong");

      // Foreign-realm Object.prototype / Function.prototype (direct AND inherited) must NOT leak
      const foreignObj = vm.runInNewContext("({ ok: 1 })") as object;
      const foreignFn = vm.runInNewContext("(() => 42)") as () => number;
      const foreignObjProto = vm.runInNewContext("Object.prototype") as object;
      const foreignFnProto = vm.runInNewContext("Function.prototype") as object;
      expect(readNonObjectPrototypeProp(foreignObj, "ok")).toBe(1);
      expect(readNonObjectPrototypeProp(foreignObj, "toString")).toBeUndefined();
      expect(readNonObjectPrototypeProp(foreignFn, "call")).toBeUndefined();
      expect(readNonObjectPrototypeProp(foreignFn, "toString")).toBeUndefined();
      expect(readNonObjectPrototypeProp(Object.prototype, "toString")).toBeUndefined();
      expect(readNonObjectPrototypeProp(Object.getPrototypeOf(() => {}), "call")).toBeUndefined();
      expect(readNonObjectPrototypeProp(foreignObjProto, "toString")).toBeUndefined();
      expect(readNonObjectPrototypeProp(foreignFnProto, "call")).toBeUndefined();

      // Foreign-realm root prototypes remain blocked even after configurable intrinsics are deleted
      const trimmedForeignObj = vm.runInNewContext(
        "delete Object.prototype.toLocaleString; delete Object.prototype.propertyIsEnumerable; ({ ok: 2 })",
      ) as object;
      const trimmedForeignFn = vm.runInNewContext(
        "delete Function.prototype.bind; (() => 99)",
      ) as () => number;
      expect(readNonObjectPrototypeProp(trimmedForeignObj, "ok")).toBe(2);
      expect(readNonObjectPrototypeProp(trimmedForeignObj, "toString")).toBeUndefined();
      expect(readNonObjectPrototypeProp(trimmedForeignFn, "call")).toBeUndefined();
      expect(readNonObjectPrototypeProp(trimmedForeignFn, "toString")).toBeUndefined();

      // Custom null-prototype or function prototype lacking full intrinsic fingerprints stay readable
      const customProto = Object.create(null) as Record<string, unknown>;
      customProto.hasOwnProperty = () => true;
      customProto.toString = () => "custom";
      customProto.getInfo = () => "ok";
      const customChild = Object.create(customProto) as object;
      expect(readNonObjectPrototypeProp(customChild, "getInfo")).toBe(customProto.getInfo);

      const customFnProto = Object.assign(() => "hi", {
        call: () => "c",
        apply: () => "a",
        bind: () => "b",
      });
      const childOfFn = Object.create(customFnProto) as object;
      expect(readNonObjectPrototypeProp(childOfFn, "call")).toBe(customFnProto.call);
    } finally {
      vi.unstubAllGlobals();
      vi.resetModules();
    }
  });
});

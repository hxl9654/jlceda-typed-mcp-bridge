import type { CapabilityId } from "./capabilities.js";

type AssignAllFn = (ns: string, methods: readonly string[], cap: CapabilityId) => void;

export function assignDesignAndPcbRules(assignAll: AssignAllFn): void {
  assignAll("dmt_Board", ["getAllBoardsInfo", "getBoardInfo", "getCurrentBoardInfo"], "design.read");
  assignAll("dmt_Board", ["copyBoard", "createBoard", "modifyBoardName"], "design.project_create");
  assignAll("dmt_Board", ["deleteBoard"], "design.project_delete");

  assignAll(
    "dmt_EditorControl",
    [
      "generateIndicatorMarkers",
      "getCurrentRenderedAreaImage",
      "getDocumentReadyState",
      "getSplitScreenIdByTabId",
      "getSplitScreenTree",
      "getTabsBySplitScreenId",
      "removeIndicatorMarkers",
      "waitForDocumentReady",
      "zoomTo",
      "zoomToAllPrimitives",
      "zoomToRegion",
      "zoomToSelectedPrimitives",
    ],
    "design.read",
  );
  assignAll(
    "dmt_EditorControl",
    [
      "activateDocument",
      "activateSplitScreen",
      "createSplitScreen",
      "mergeAllDocumentFromSplitScreen",
      "moveDocumentToSplitScreen",
      "openDocument",
      "openLibraryDocument",
      "openPcb2DPreview",
      "openPcb3DPreview",
      "tileAllDocumentToSplitScreen",
    ],
    "design.project_create",
  );
  assignAll("dmt_EditorControl", ["closeDocument"], "design.session_destroy");

  assignAll("dmt_Folder", ["getAllFoldersUuid", "getFolderInfo"], "design.read");
  assignAll("dmt_Folder", ["createFolder", "modifyFolderDescription", "modifyFolderName"], "design.project_create");
  assignAll("dmt_Folder", ["moveFolderToFolder"], "design.project_manage");
  assignAll("dmt_Folder", ["deleteFolder"], "design.project_delete");

  assignAll("dmt_Panel", ["getAllPanelsInfo", "getCurrentPanelInfo", "getPanelInfo"], "design.read");
  assignAll("dmt_Panel", ["copyPanel", "createPanel", "modifyPanelName"], "design.project_create");
  assignAll("dmt_Panel", ["deletePanel"], "design.pcb_delete");

  assignAll("dmt_Pcb", ["getAllPcbsInfo", "getCurrentPcbInfo", "getPcbInfo"], "design.read");
  assignAll("dmt_Pcb", ["copyPcb", "createPcb", "modifyPcbName"], "design.project_create");
  assignAll("dmt_Pcb", ["deletePcb"], "design.pcb_delete");

  assignAll(
    "dmt_Project",
    ["getAllProjectsUuid", "getCurrentProjectInfo", "getProjectInfo", "getReadyState", "waitForReady"],
    "design.read",
  );
  assignAll(
    "dmt_Project",
    ["createProject", "openProject", "modifyProjectDescription", "modifyProjectFriendlyName"],
    "design.project_create",
  );
  assignAll(
    "dmt_Project",
    ["copyProject", "moveProject", "moveProjectToFolder", "modifyProjectCollaborationMode"],
    "design.project_manage",
  );
  assignAll("dmt_Project", ["deleteProject"], "design.project_delete");

  assignAll(
    "dmt_Schematic",
    [
      "getAllSchematicPagesInfo",
      "getAllSchematicsInfo",
      "getCurrentSchematicAllSchematicPagesInfo",
      "getCurrentSchematicInfo",
      "getCurrentSchematicPageInfo",
      "getSchematicInfo",
      "getSchematicPageInfo",
    ],
    "design.read",
  );
  assignAll(
    "dmt_Schematic",
    [
      "copySchematic",
      "copySchematicPage",
      "createSchematic",
      "createSchematicPage",
      "modifySchematicName",
      "modifySchematicPageName",
      "modifySchematicPageTitleBlock",
      "reorderSchematicPages",
    ],
    "design.project_create",
  );
  assignAll("dmt_Schematic", ["deleteSchematic", "deleteSchematicPage"], "design.sch_delete");

  assignAll("dmt_Workspace", ["getAllWorkspacesInfo", "getCurrentWorkspaceInfo", "getWorkspaceTree"], "design.read");
  assignAll("dmt_Workspace", ["toggleToWorkspace"], "design.project_manage");

  for (const ns of ["lib_3DModel", "lib_SimulationModel"]) {
    assignAll(ns, ["get", "search"], "design.read");
    assignAll(ns, ["copy", "create", "modify"], "design.project_create");
    assignAll(ns, ["delete"], "design.lib_delete");
  }

  assignAll("lib_Cbb", ["get", "search"], "design.read");
  assignAll("lib_Cbb", ["copy", "create", "modify", "openProjectInEditor", "openSymbolInEditor"], "design.project_create");
  assignAll("lib_Cbb", ["delete"], "design.lib_delete");

  assignAll("lib_Classification", ["getAllClassificationTree", "getIndexByName", "getNameByIndex", "getNameByUuid"], "design.read");
  assignAll("lib_Classification", ["createPrimary", "createSecondary"], "design.project_create");
  assignAll("lib_Classification", ["deleteByIndex", "deleteByUuid"], "design.lib_delete");

  assignAll("lib_Device", ["batchSearchDevices", "get", "getByLcscIds", "search", "searchByProperties"], "design.read");
  assignAll("lib_Device", ["copy", "create", "modify"], "design.project_create");
  assignAll("lib_Device", ["delete"], "design.lib_delete");

  assignAll("lib_Footprint", ["get", "getDocumentSource", "getGeometry", "getRenderImage", "search", "searchByProperties"], "design.read");
  assignAll("lib_Footprint", ["copy", "create", "generateFootprintByWizard", "modify", "openInEditor"], "design.project_create");
  assignAll("lib_Footprint", ["delete"], "design.lib_delete");
  assignAll("lib_Footprint", ["updateDocumentSource"], "design.source_import");

  assignAll(
    "lib_LibrariesList",
    [
      "getAllLibrariesList",
      "getFavoriteLibraryUuid",
      "getLibrariesReadyState",
      "getPersonalLibraryUuid",
      "getProjectLibraryUuid",
      "getSystemLibraryUuid",
    ],
    "design.read",
  );
  assignAll("lib_LibrariesList", ["registerExtendLibrary"], "ui.extensions");

  assignAll("lib_PanelLibrary", ["get", "search"], "design.read");
  assignAll("lib_PanelLibrary", ["copy", "create", "modify", "openInEditor"], "design.project_create");
  assignAll("lib_PanelLibrary", ["delete"], "design.lib_delete");

  assignAll("lib_Symbol", ["get", "getDocumentSource", "getGeometry", "getRenderImage", "search", "searchByProperties"], "design.read");
  assignAll("lib_Symbol", ["copy", "create", "generateSymbolByWizard", "modify", "openInEditor"], "design.project_create");
  assignAll("lib_Symbol", ["delete"], "design.lib_delete");
  assignAll("lib_Symbol", ["updateDocumentSource"], "design.source_import");

  assignAll("pcb_3DPreview", ["getCamera", "getEngineInfo"], "design.read");
  assignAll("pcb_3DPreview", ["setCamera"], "design.pcb_edit");

  assignAll(
    "pcb_Document",
    [
      "convertCanvasOriginToDataOrigin",
      "convertDataOriginToCanvasOrigin",
      "getAutoJobLog",
      "getAutoJobStatus",
      "getCalculatingRatlineStatus",
      "getCanvasOrigin",
      "getCurrentFilterConfiguration",
      "getPrimitiveAtPoint",
      "getPrimitivesInRegion",
      "getRatlines",
      "navigateToCoordinates",
      "navigateToRegion",
      "zoomToBoardOutline",
    ],
    "design.read",
  );
  assignAll(
    "pcb_Document",
    [
      "autoLayout",
      "autoRouting",
      "beginCommandGroup",
      "cancelAutoJob",
      "commitCommandGroup",
      "fanout",
      "redoLastCommandGroup",
      "rollbackCommandGroup",
      "save",
      "setCanvasOrigin",
      "startAutoLayout",
      "startAutoRouting",
      "startCalculatingRatline",
      "stopCalculatingRatline",
      "undoLastCommandGroup",
    ],
    "design.pcb_edit",
  );
  assignAll("pcb_Document", ["clearRouting"], "design.pcb_delete");
  assignAll(
    "pcb_Document",
    ["importAutoLayoutJsonFile", "importAutoRouteJsonFile", "importAutoRouteSesFile", "importChanges"],
    "design.source_import",
  );

  assignAll(
    "pcb_Drc",
    [
      "check",
      "checkDetailed",
      "getAllDifferentialPairs",
      "getAllEqualLengthNetGroups",
      "getAllNetClasses",
      "getAllPadPairGroups",
      "getAllRuleConfigurations",
      "getCurrentRuleConfiguration",
      "getCurrentRuleConfigurationName",
      "getDefaultRuleConfigurationName",
      "getDrcResult",
      "getNetByNetRules",
      "getNetRules",
      "getPadPairGroupMinWireLength",
      "getRegionRules",
      "getRuleConfiguration",
    ],
    "design.read",
  );
  assignAll(
    "pcb_Drc",
    [
      "addNetToEqualLengthNetGroup",
      "addNetToNetClass",
      "addPadPairToPadPairGroup",
      "createDifferentialPair",
      "createEqualLengthNetGroup",
      "createNetClass",
      "createPadPairGroup",
      "modifyDifferentialPairName",
      "modifyDifferentialPairNegativeNet",
      "modifyDifferentialPairPositiveNet",
      "modifyEqualLengthNetGroupName",
      "modifyNetClassName",
      "modifyPadPairGroupName",
      "overwriteCurrentRuleConfiguration",
      "overwriteNetByNetRules",
      "overwriteNetRules",
      "overwriteRegionRules",
      "renameRuleConfiguration",
      "saveRuleConfiguration",
      "setAsDefaultRuleConfiguration",
    ],
    "design.pcb_edit",
  );
  assignAll(
    "pcb_Drc",
    [
      "deleteDifferentialPair",
      "deleteEqualLengthNetGroup",
      "deleteNetClass",
      "deletePadPairGroup",
      "deleteRuleConfiguration",
      "removeNetFromEqualLengthNetGroup",
      "removeNetFromNetClass",
      "removePadPairFromPadPairGroup",
    ],
    "design.pcb_delete",
  );

  assignAll("pcb_Layer", ["getAllLayers", "getStackup", "selectLayer"], "design.read");
  assignAll(
    "pcb_Layer",
    [
      "addCustomLayer",
      "lockLayer",
      "modifyLayer",
      "setInactiveLayerDisplayMode",
      "setInactiveLayerTransparency",
      "setLayerColorConfiguration",
      "setLayerInvisible",
      "setLayerVisible",
      "setPcbType",
      "setTheNumberOfCopperLayers",
      "unlockLayer",
    ],
    "design.pcb_edit",
  );
  assignAll("pcb_Layer", ["removeLayer"], "design.pcb_delete");

  assignAll(
    "pcb_ManufactureData",
    [
      "get3DFile",
      "get3DShellFile",
      "getAltiumDesignerFile",
      "getAutoLayoutJsonFile",
      "getAutoRouteJsonFile",
      "getAutoRouteJsonFileForJRouter",
      "getBomFile",
      "getBomTemplateFile",
      "getBomTemplates",
      "getDisaFootprintFile",
      "getDsnFile",
      "getDxfConfigFile",
      "getDxfFile",
      "getFlyingProbeTestFile",
      "getGerberFile",
      "getIdxFile",
      "getInteractiveBomFile",
      "getIpc2581CFile",
      "getIpcD356AFile",
      "getManufactureData",
      "getNetlistFile",
      "getOpenDatabaseDoublePlusFile",
      "getPadsFile",
      "getPcbInfoFile",
      "getPdfConfigFile",
      "getPdfFile",
      "getPickAndPlaceFile",
      "getTestPointFile",
    ],
    "design.read",
  );
  assignAll("pcb_ManufactureData", ["deleteBomTemplate", "uploadBomTemplateFile"], "design.bom_template");
  assignAll("pcb_ManufactureData", ["importDxfConfigFile", "importPdfConfigFile"], "design.source_import");
  assignAll(
    "pcb_ManufactureData",
    [
      "get3DShellOrderUrl",
      "getComponentsOrderUrl",
      "getLayoutOrderUrl",
      "getPcbOrderUrl",
      "getSmtComponentsOrderUrl",
      "place3DShellOrder",
      "placeComponentsOrder",
      "placePcbOrder",
      "placeSmtComponentsOrder",
    ],
    "commerce.order",
  );

  assignAll(
    "pcb_Net",
    [
      "getAllNetName",
      "getAllNets",
      "getAllNetsName",
      "getAllPrimitivesByNet",
      "getNet",
      "getNetColor",
      "getNetLength",
      "getNetlist",
      "highlightNet",
      "selectNet",
      "unhighlightAllNets",
      "unhighlightNet",
      "unselectAllNets",
      "unselectNet",
    ],
    "design.read",
  );
  assignAll("pcb_Net", ["setNetColor"], "design.pcb_edit");
  assignAll("pcb_Net", ["setNetlist"], "design.source_import");

  const pcbPrimitiveStandard = [
    "pcb_PrimitiveArc",
    "pcb_PrimitiveAttribute",
    "pcb_PrimitiveDimension",
    "pcb_PrimitiveFill",
    "pcb_PrimitiveImage",
    "pcb_PrimitiveLine",
    "pcb_PrimitiveObject",
    "pcb_PrimitivePad",
    "pcb_PrimitivePolyline",
    "pcb_PrimitivePoured",
    "pcb_PrimitiveRegion",
    "pcb_PrimitiveString",
    "pcb_PrimitiveVia",
  ];
  for (const ns of pcbPrimitiveStandard) {
    assignAll(ns, ["get", "getAll", "getAllPrimitiveId"], "design.read");
    assignAll(ns, ["create", "delete", "modify"], "design.pcb_edit");
  }
  assignAll(
    "pcb_PrimitiveComponent",
    ["get", "getAll", "getAllPinsByPrimitiveId", "getAllPrimitiveId", "getAllPropertyNames"],
    "design.read",
  );
  assignAll(
    "pcb_PrimitiveComponent",
    ["create", "delete", "modify", "placeComponentWithMouse", "placeFootprintWithMouse"],
    "design.pcb_edit",
  );
  assignAll("pcb_PrimitivePour", ["get", "getAll", "getAllPrimitiveId"], "design.read");
  assignAll(
    "pcb_PrimitivePour",
    ["create", "delete", "modify", "rebuildAllCopperRegions", "rebuildCopperRegionsByLayer"],
    "design.pcb_edit",
  );

  assignAll(
    "pcb_RayTracerEngine",
    ["exportImage", "exportPackage", "getMaterials", "getRenderConfigurations", "getSceneElements"],
    "design.read",
  );
  assignAll(
    "pcb_RayTracerEngine",
    [
      "addSceneElement",
      "dispose",
      "init",
      "pauseRender",
      "removeSceneElement",
      "resumeRender",
      "setMaterial",
      "setRenderConfigurations",
      "setSceneElementTransform",
    ],
    "design.pcb_edit",
  );
  assignAll("pcb_RayTracerEngine", ["importPackage"], "design.source_import");
}

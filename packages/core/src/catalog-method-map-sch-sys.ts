import type { CapabilityId } from "./capabilities.js";

type AssignAllFn = (ns: string, methods: readonly string[], cap: CapabilityId) => void;

export function assignSchAndSysRules(assignAll: AssignAllFn): void {
  assignAll("sch_Document", ["checkComponentOverlaps", "getElementsInRegion", "renderRegion", "waitForAllDocsConsistent"], "design.read");
  assignAll("sch_Document", ["autoLayout", "autoRouting", "save"], "design.sch_edit");
  assignAll("sch_Document", ["importChanges"], "design.source_import");

  assignAll(
    "sch_ManufactureData",
    [
      "getAltiumDesignerFile",
      "getAssemblyVariantsConfigs",
      "getBomFile",
      "getBomTemplateFile",
      "getBomTemplates",
      "getDisaSymbolFile",
      "getExportDocumentFile",
      "getNetlistFile",
      "getPngFile",
      "getSimulationNetlistFile",
      "getSvgFile",
    ],
    "design.read",
  );
  assignAll("sch_ManufactureData", ["deleteBomTemplate", "uploadBomTemplateFile"], "design.bom_template");
  assignAll(
    "sch_ManufactureData",
    ["getComponentsOrderUrl", "getSmtComponentsOrderUrl", "placeComponentsOrder", "placeSmtComponentsOrder"],
    "commerce.order",
  );

  assignAll("sch_Netlist", ["getNetlist"], "design.read");
  assignAll("sch_Netlist", ["setNetlist"], "design.source_import");

  const schPrimitiveStandard = [
    "sch_PrimitiveArc",
    "sch_PrimitiveBus",
    "sch_PrimitiveCircle",
    "sch_PrimitiveObject",
    "sch_PrimitivePin",
    "sch_PrimitivePolygon",
    "sch_PrimitiveRectangle",
    "sch_PrimitiveText",
    "sch_PrimitiveWire",
  ];
  for (const ns of schPrimitiveStandard) {
    assignAll(ns, ["get", "getAll", "getAllPrimitiveId"], "design.read");
    assignAll(ns, ["create", "delete", "modify"], "design.sch_edit");
  }
  assignAll("sch_PrimitiveAttribute", ["get", "getAll", "getAllPrimitiveId"], "design.read");
  assignAll("sch_PrimitiveAttribute", ["create", "createNetLabel", "delete", "modify"], "design.sch_edit");
  assignAll(
    "sch_PrimitiveComponent",
    ["get", "getAll", "getAllPinsByPrimitiveId", "getAllPrimitiveId", "getAllPropertyNames"],
    "design.read",
  );
  assignAll(
    "sch_PrimitiveComponent",
    [
      "create",
      "createCbbSymbol",
      "createNetFlag",
      "createNetPort",
      "createShortCircuitFlag",
      "delete",
      "modify",
      "placeCbbSchematicPage",
      "placeComponentWithMouse",
      "placeSymbolWithMouse",
      "setNetFlagComponentUuid_AnalogGround",
      "setNetFlagComponentUuid_Ground",
      "setNetFlagComponentUuid_Power",
      "setNetFlagComponentUuid_ProtectGround",
      "setNetPortComponentUuid_BI",
      "setNetPortComponentUuid_IN",
      "setNetPortComponentUuid_OUT",
    ],
    "design.sch_edit",
  );

  assignAll("sch_SourceDocument", ["getFunctionGroups", "getPersistState", "waitForPersistReady"], "design.read");
  assignAll("sch_SourceDocument", ["removeFunctionGroup", "transformFunctionGroup"], "design.sch_edit");

  assignAll("sch_SourcePin", ["getGeometry"], "design.read");
  assignAll("sch_SourcePin", ["setNoConnect"], "design.sch_edit");

  assignAll("sch_SourcePrimitiveComponent", ["get"], "design.read");
  assignAll(
    "sch_SourcePrimitiveComponent",
    ["add", "addNetFlag", "remove", "removeNetFlag", "replace", "update", "updateAttribute"],
    "design.sch_edit",
  );
  assignAll("sch_SourcePrimitiveComponent", ["addCbbCircuitFromFile", "addCbbSymbolFromFile"], "design.source_import");

  assignAll(
    "sys_Dialog",
    ["showConfirmationMessage", "showInformationMessage", "showInputDialog", "showSelectDialog"],
    "ui.dialogs",
  );
  assignAll("sys_Dialog", ["createDesignPortal", "insertScriptToDialog"], "escape.ui_script");

  assignAll(
    "sys_Environment",
    [
      "getEditorCompliedDate",
      "getEditorCurrentVersion",
      "isClient",
      "isEasyEDAProEdition",
      "isEditorCurrentVersionGreaterThanOrEqual",
      "isEditorCurrentVersionLessThanOrEqual",
      "isHalfOfflineMode",
      "isJLCEDAProEdition",
      "isOfflineMode",
      "isOnlineMode",
      "isProPrivateEdition",
      "isWeb",
    ],
    "design.read",
  );
  assignAll("sys_Environment", ["getUserInfo"], "host.account_env_logs");
  assignAll("sys_Environment", ["setKeepProjectHasOnlyOneBoard"], "design.project_manage");

  assignAll(
    "sys_FileManager",
    [
      "extractLibInfo",
      "extractProjectInfo",
      "getCbbFileByCbbUuid",
      "getDeviceFileByDeviceUuid",
      "getDocumentFile",
      "getDocumentFootprintSources",
      "getDocumentSource",
      "getFootprintFileByFootprintUuid",
      "getPanelLibraryFileByPanelLibraryUuid",
      "getProjectFile",
      "getProjectFileByProjectUuid",
      "getSchematicFile",
      "getSymbolFileBySymbolUuid",
    ],
    "design.read",
  );
  assignAll("sys_FileManager", ["importLibrary", "importProjectByProjectFile", "setDocumentSource"], "design.source_import");

  assignAll(
    "sys_FileSystem",
    [
      "existsPathInFileSystem",
      "getDocumentsPath",
      "getEdaPath",
      "getLibrariesPaths",
      "getProjectsPaths",
      "listFilesOfFileSystem",
      "readFileFromFileSystem",
    ],
    "host.fs_read_allowlist",
  );
  assignAll("sys_FileSystem", ["createDirectoryInFileSystem", "saveFileToFileSystem"], "host.fs_write_allowlist");
  assignAll(
    "sys_FileSystem",
    ["openReadFileDialog", "openReadFilePathDialog", "openReadFolderPathDialog", "saveFile"],
    "host.fs_dialog",
  );
  assignAll("sys_FileSystem", ["deleteFileInFileSystem"], "host.fs_outside");
  assignAll("sys_FileSystem", ["getExtensionFile"], "ui.extensions");
  assignAll("sys_FileSystem", ["createObjectURL", "revokeObjectURL"], "escape.network");

  assignAll("sys_I18n", ["getAllSupportedLanguages", "getCurrentLanguage", "isLanguageSupported", "text"], "design.read");
  assignAll(
    "sys_I18n",
    [
      "addLanguageChangedEventListener",
      "importMultilingual",
      "importMultilingualLanguage",
      "importMultilingualNamespace",
      "isEventListenerAlreadyExist",
      "removeEventListener",
    ],
    "ui.editor_hooks",
  );

  assignAll("sys_Log", ["find", "sort"], "info.diagnostics");
  assignAll("sys_Log", ["add", "clear", "export"], "host.account_env_logs");

  assignAll("sys_Setting", ["restoreDefault"], "host.account_env_logs");
}

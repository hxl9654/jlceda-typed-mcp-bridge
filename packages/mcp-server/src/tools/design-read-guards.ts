export const MUTATING_PROJECT_READ_ACTIONS = new Set([
  "zoom_to",
  "zoom_to_all",
  "zoom_to_region",
  "zoom_to_selected",
  "generate_markers",
  "remove_markers",
]);

export const MUTATING_SCH_READ_ACTIONS = new Set(["clear_selected", "select_primitives", "cross_probe_select"]);

export const MUTATING_PCB_READ_ACTIONS = new Set([
  "zoom_board_outline",
  "navigate_coords",
  "navigate_region",
  "select_layer",
  "preview_panel_select_layer",
  "clear_selected",
  "select_primitives",
  "cross_probe_select",
  "cross_probe_select_obj",
]);

export const EXPORT_FILENAME_INDEX: Readonly<Record<string, number>> = {
  sch_bom: 0, sch_netlist: 0, sch_svg: 0, sch_png: 0, sch_document_file: 0,
  sch_sim_netlist: 0, sch_disa_symbol: 0,
  pcb_gerber: 0, pcb_bom: 0, pcb_netlist: 0, pcb_pdf: 0, pcb_dxf: 0,
  pcb_pick_and_place: 0, pcb_3d: 0, pcb_ibom: 0, pcb_dsn: 0, pcb_3d_shell: 0,
  pcb_altium: 0, pcb_ipc2581c: 0, pcb_ipc_d356a: 0, pcb_info_file: 0,
  pcb_auto_layout_json: 0, pcb_auto_route_json: 0,
  pcb_auto_route_jrouter: 0, pcb_disa_footprint: 0, pcb_dxf_config: 0,
  pcb_pdf_config: 0, pcb_flying_probe: 0, pcb_test_point: 0, pcb_idx: 0,
  pcb_odbpp: 0, pcb_pads: 0, fm_document_file: 0, fm_project_file: 0,
  fm_project_file_by_uuid: 1, fm_schematic_file: 0, preview_panel_pdf: 0,
};

export function uiMutOpts(input: Record<string, unknown>): {
  session: string;
  mutating: true;
  requireUserSession: true;
  timeoutMs?: number;
} | null {
  const session = typeof input.session === "string" ? input.session.trim() : "";
  if (!session) return null;
  return {
    session,
    mutating: true,
    requireUserSession: true,
    ...(typeof input.timeoutMs === "number" ? { timeoutMs: input.timeoutMs } : {}),
  };
}

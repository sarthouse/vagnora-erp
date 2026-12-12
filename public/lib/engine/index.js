/**
 * Punto de entrada unificado de los motores visuales (View Engine Suite).
 */
export { mountFormFields } from './formEngine.js';
export { mountMultiSelect, mountCombobox } from '../autocomplete.js';
export {
  renderDataTable,
  attachBulkSelection,
  observeTableBulkSelection,
} from './tableEngine.js';
export { renderSpreadsheetTable, mountGoogleSheet } from './sheetEngine.js';
export {
  renderKpiStrip,
  renderFilterBar,
  renderViewSwitcher,
  persistedViewMode,
  savePersistedViewMode,
  mountPageView,
} from './layoutEngine.js';
export {
  renderGroupedList,
  renderHierarchyTree,
  renderKanbanBoard,
  renderGanttChart,
} from './viewsEngine.js';
export { renderMatrixTable } from './matrixEngine.js';
export { renderComboFlowChart, renderGroupedBarsChart } from './chartEngine.js';
export { mountDetailView } from './detailEngine.js';
export { mountViewSchema, mountEntityView, parseEntityUrlState, buildEntityUrlSearch } from './viewEngine.js';
export {
  createModal,
  showAlertModal,
  showConfirmModal,
  showPromptModal,
  showFormModal,
} from './modalEngine.js';
export {
  registerTour,
  startTour,
  stopActiveTour,
  openTourCenter,
  maybePromptWelcomeTour,
  listAvailableTours,
  resetAllTours,
} from './tourEngine.js';
export { mountRichEditor, normalizeAlignment } from './richEditorEngine.js';
export { mountBlockEditor } from './blockEditorEngine.js';
export { renderCalendarView } from './calendarEngine.js';

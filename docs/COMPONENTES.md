# Biblioteca de componentes UI — Vagnora ERP

> Catálogo vivo de los componentes visuales del ERP: qué existe, dónde vive y cuándo usarlo.
> **Regla de oro:** ningún componente nuevo se inventa en una vista — se busca acá primero; si falta, se crea en `public/lib/engine/` o `public/styles/` (tokens + `components.css`/`controls.css`) y se suma a este catálogo. Ver `DEVELOPMENT_RULES.md` §16 (vistas por metadata) y §8 (motores agnósticos).

## Estructura (capas)

| Capa | Dónde | Qué contiene |
| :--- | :--- | :--- |
| Tokens | `public/styles/tokens.css` | Colores, tipografía (`--fs-*`), espaciado (`--sp-*`), densidad única compacta (`--control-height`, `--cell-*`), radios, sombras, z-index |
| Componentes CSS | `public/styles/components.css` · `controls.css` | Botones, badges, tarjetas, tablas, pills, inputs/selects/combos |
| Motores JS | `public/lib/engine/` | Render de página, tabla, formulario, ficha, hoja, gráficos, modales, autocompletadores |
| Utilidades compartidas | `public/lib/format.js` · `icons.js` · `api.js` | Formato de valores, íconos por `renderActionBtn`, HTTP/toast |

## Controles y acciones

| Componente | Uso / API | Notas |
| :--- | :--- | :--- |
| Botón | `.btn` · `.btn-primary` (una por pantalla) · `.btn-secondary` · `.btn-danger` · `.btn-sm` · `.btn-icon` (`-primary/-success/-danger`) | Estados `:hover/:active/:disabled` y foco visible globales. Íconos solo vía `renderActionBtn({icon,title,attrs})` (siempre con `title`/`aria-label`); acciones principales con texto |
| Pills de filtro | `.pill-group` + `.pill` (vía `renderFilterBar`) | Alto = `--control-height`, alineadas con inputs de la misma fila |
| Badge de estado | `.badge` + tonos (`-confirmado/-info/-ok/-parcial/-warn/-cancelado/-danger/-mutado`) vía `badgeForEstado` / `badgeForTipo` | `inline-flex` con `nowrap` (alínea centrado en filas); nunca colores ad-hoc por vista. **En tablas sin pill:** el badge no lleva fondo propio y la **celda entera** se tiñe con el fondo del tono (`td:has(.badge-…)`) — el texto conserva el color oscuro del tono para lectura |
| Filas de tabla | `.data-table tbody tr` | Hover suave, fila con foco interno (`:focus-within`) y fila seleccionada (`.row-selected`, vía bulk selection) |
| Selector de estado enumerable corto | `<select class="input-sm" data-no-search>` | En celdas/tablas: sin buscador (un solo borde, valor visible); buscador solo en selects largos o formularios |
| Autocompletador | `mountCombobox` / `mountMultiSelect` (`public/lib/autocomplete.js`) | Búsqueda con scoring, teclado, creación rápida inyectada; `enhanceSelect` (auto-aplicado por el router) convierte selects comunes — el borde lo lleva solo el input interno (`.combo-wrap.input-sm` sin borde) |
| Inputs/selects/textarea | Estilo global en `controls.css` | Alto `--control-height`; hover con borde más oscuro, foco con anillo azul, disabled atenuado, placeholder atenuado; en `.ve-doc-sheet`/`.form-grid` versión subrayada |
| Ayuda de campo | `help:` en la metadata del campo (formularios, fichas y encabezados de tabla) | Ícono `?` junto al label con tooltip propio (`data-help`, `public/lib/tooltip.js`: burbuja fija, sin `title` nativo; visible con hover o foco). Texto corto en lenguaje simple; `helpVisible: true` lo muestra además como texto bajo el campo |
| Select nativo | Chevron propio por SVG (`select:not([multiple])` en `controls.css`) | Mismo chevron que el combo enhanced (`.combo-from-select::after`); los `multiple` conservan apariencia nativa |
| Buscador | `input[type="search"].ve-search` | Ícono de lupa a la izquierda y × de limpieza estilizada (`::-webkit-search-cancel-button`) |
| Checkbox / Radio | Propios (`engines.css` / `controls.css`) | 16px, borde token, hover azul, marcado con tilde SVG (checkbox) o punto central (radio), `indeterminate`, foco con `--focus-ring`, disabled atenuado. El checkbox queda para **opción múltiple** (elegir columnas, permisos, ítems) |
| Switch (toggle) | `.switch-field` (`components.css`) | Reemplaza al checkbox para **booleanos on/off**: track 44×24 pill con thumb de 18px (accent al activar), foco visible 2px, disabled atenuado. Lo usan el motor de formularios (`type: 'checkbox'` en `formEngine`/`viewEngine`), preferencias de Mensajes y toggles de Configuración (S3, logística) |
| Campo de fila editable | `mountRowFieldSelect` (`autocomplete.js`) + `.row-field-btn` | Badge con el valor + chevron; al clic abre combobox propio (menú estilizado) y restaura el badge al elegir/cancelar. Para enums cortos editables en tablas (ej. Estado en Tareas/Mi Día) en vez de `<select>` nativo |

## Estructura de pantalla

| Componente | Uso / API | Notas |
| :--- | :--- | :--- |
| Página | `mountPageView` (layoutEngine) | Cabecera, acciones, KPIs y solapas estándar; prohibido armar `<div class="page-header">` a mano |
| Vista por entidad | `mountEntityView` (viewEngine) | Definición por metadata: datasource, filtros, KPIs y modos (solo vistas alternativas; alta/edición = ruta de detalle) — estándar §16 |
| Ficha de documento | `mountDetailView` + `mountViewSchema` | Dos contenedores de igual alto: ficha —header siempre visible, stepper de estados, botones inteligentes, solapas propias— y lateral Actividad y tareas (ver fila siguiente); sin KPIs |
| Panel lateral de actividad | Lateral de `mountDetailView` + `renderMetaPanel` (`public/lib/metaPanel.js`) | Se monta solo cuando la ficha declara `meta` (salvo `metaLateral: false`): auditoría siempre visible, tareas vinculadas integradas, compositor único Nota interna/Mensaje al equipo y línea de tiempo filtrable por tipo junto al título. Toggle «Actividad y tareas» con contador (`ve-meta-count`) y estado persistido; cajón superpuesto en móvil. Modo `compacto` para el lateral |
| Selector de fecha y hora | `mountDateTimePicker` (`public/lib/datetimePicker.js`) | Reemplaza al nativo `datetime-local`: grilla mensual, hora/minuto y período, estilos por tokens en ambos temas, volteo según espacio. El valor vive en un input oculto como hora pared en la zona configurada; respeta `hora_24` y `zona_horaria` de Parámetros técnicos vía `format.js`. Lo usan Conversaciones (programar) y `mountFormFields` |
| Tarjeta | `.card` + `.card-header` + `.card-body` | Hijos directos `h2/h3/p/pre` tienen respiro lateral global; no pegar texto a los bordes |
| Solapas | `.ve-detail-tabs` / `.ve-detail-tab` | Activa en azul de acción (nunca rojo: `--color-accent` es danger) |
| Selector de modo | `renderViewSwitcher` (layoutEngine) | Lista/Kanban/Gantt/Calendario/Árbol/Mosaicos; preferencia persistida con `persistedViewMode`/`savePersistedViewMode` |
| KPI strip | `renderKpiStrip` | Solo en listados/dashboards; nunca en fichas ni conteos que duplican la tabla |
| Tabla de datos | `renderDataTable` (tableEngine) | Orden, agrupamiento, selección masiva, export CSV, selector de columnas persistido, **ancho de columnas persistido** (`resizable`, default activo) y anchos por definición (`width`/`minWidth` en la columna; el ancho guardado por el usuario gana). Restaurar desde el selector de columnas |
| Hoja editable | `renderSpreadsheetTable` / `mountGoogleSheet` (sheetEngine) | Alta/edición inline tipo planilla (ABM simples y líneas de documento). Excepciones documentadas: mini-tablas de analítica `readOnly` compactas bajo gráficos (Woo/MeLi/MP), padrón SICOSS de empleados (carga masiva inline) y editores de chips agrupados de Variantes/Unidades (vía `renderDataTable` a medida) |
| Gráficos | `renderComboFlowChart`, `renderGroupedBarsChart` (chartEngine) | Ejes/etiquetas vía configuración; thinning automático |
| Vistas especiales | `renderKanbanBoard`, `renderGanttChart`, `renderCalendarView`, `renderHierarchyTree`, `renderGroupedList`, `renderMatrixTable` (viewsEngine/calendar/matrix) | Solo con datos reales de fechas/estados/jerarquía. `renderHierarchyTree`: búsqueda con ancestros + match resaltado, estado expandido/colapsado persistido por usuario (`persistKey`), expandir/colapsar todo, contador de nodos visibles, navegación por teclado (`role=tree`, roving tabindex, flechas/Enter) y alta de hijo inline vía `onAddChild` |
| Modales | `createModal`, `showFormModal`, `showConfirmModal`, `showAlertModal` (modalEngine) | Prohibidos `alert/confirm` nativos y modales ad-hoc |
| Editor de texto/bloques | `mountRichEditor`, `mountBlockEditor` | HTML enriquecido siempre sanitizado (`sanitizeRichHtml`) |

## Convenciones

- **Tokens siempre:** colores, tamaños y espaciados salen de `tokens.css` (`var(--color-*)`, `--fs-*`, `--sp-*`); prohibido hardcodear colores o `style="..."` inline en vistas.
- **Sin estilos sueltos:** clases en `components.css`/`controls.css`/`engines.css` por familia; utilidades `sx-*` solo generadas por el codemod existente, no nuevas a mano.
- **Accesibilidad:** foco visible global, `title`+`aria-label` en botones de ícono, errores de carga visibles (toast o estado con Reintentar, nunca `catch` silencioso).
- **Lenguaje simple en pantalla:** nada de jerga técnica ni referencias a archivos de entorno (ver DEVELOPMENT_RULES §14).

## Deuda / backlog del catálogo
- Unificar el render de campos: `showFormModal` ya delega en `mountFormFields`, pero la hoja de `mountViewSchema` tiene su propio renderer de campos en paralelo. Paso concreto: extender `mountFormFields` con modo solo-lectura y tipo `custom`, y hacer que la hoja delegue ahí (roadmap §3, fase d).
- Mosaicos de Archivos como modo nuevo del selector (roadmap §5): mismo datasource que la lista, tarjetas con miniatura/ícono y Detalle con visor.
- Alias legacy `comercial.*`: retirado de manifiestos, tours, rutas y UI; queda solo el shim de compatibilidad en `hasPermission` (`authService.js` + `app.js`) para claves/grupos viejos — retirar en un paso posterior cuando ningún dato lo necesite. Los nombres muertos `configuracion.*` ya fueron eliminados de los manifiestos.

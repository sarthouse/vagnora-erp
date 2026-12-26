# Sistema de temas, tokens y auditoría visual

> Resumen operativo del sistema de diseño del frontend (`public/`). La
> implementación vive en `public/styles/tokens.css`; este documento no
> reemplaza al código, solo fija las reglas para trabajar sobre él.

## Capas en `tokens.css`

1. **Paleta base** (`--color-*`): valores crudos de claro/oscuro de marca.
   No se consume directamente en componentes nuevos; es la materia prima
   de la capa siguiente. El shell navy (`--color-primary` + tokens
   `--glass-*` del topbar/sidebar) es constante de marca en ambos temas.
2. **Semánticos de tema** (`--surface*`, `--text-*`, `--border*`,
   `--accent*`, `--success*/--warn*/--danger*/--info*`, `--input-*`,
   `--table-*`, `--sheet-*`, `--editor-*`, `--overlay`, `--shadow-*`,
   `--scrollbar-*`, `--chart-1..8`): se definen en `:root` con los valores
   claros y se remapean **solo ellos** en `[data-theme="dark"]`.
   Los componentes deben consumir esta capa.
3. **Contenido y papel (no son tema)**: `--swatch-*` (colores de celda
   elegibles por el usuario en la hoja) y `--doc-paper-*` (previsualización
   de documento/PDF) se definen solo en `:root` y **no se remapean** en
   oscuro, a propósito.
4. **Compatibilidad**: aliases legados (`--muted`, `--surface-2`,
   `--bg-soft`) apuntan a la capa semántica; no usarlos en código nuevo.

La escala de capas (`--z-sticky/topbar/drawer/palette/modal/tour/dropdown`,
`--z-popover` como alias) es la única vía para `z-index` en CSS nuevo.

## El toggle de tema

- `index.html` aplica `data-theme` antes del primer paint: lee
  `localStorage.theme` y, si no existe, `prefers-color-scheme`. Sin
  parpadeo de tema equivocado al cargar.
- El menú de usuario del shell tiene el control **Tema oscuro/Tema claro**
  (`aria-pressed`), que alterna el atributo y persiste la elección.
- `color-scheme: light|dark` se declara en `:root` y en `[data-theme="dark"]`
  para que los widgets nativos (scrollbars, controles) sigan al tema.

## Reglas para UI nueva

- Consumir **tokens semánticos**; nunca hex/`rgb()`/`rgba()` fuera de
  `tokens.css` (salvo las excepciones de abajo).
- Radio y sombras por token (`--radius*`, `--shadow-*`), no valores sueltos.
- Nada de `style="…"` en templates salvo ancho/alto puntual justificado;
  preferir clases en CSS.
- `!important` solo para patrones `[hidden]` / sr-only ya establecidos.
- Los colores de **contenido** que elige el usuario (celdas, textos) van
  en variables `--swatch-*`, no en semánticos de tema.

## Excepciones light-only por diseño

| Qué | Dónde | Por qué queda claro siempre |
|---|---|---|
| Exportación de rango a PNG/PDF | `public/lib/engine/sheetExport.js` | Es un documento exportado (papel/pantalla ajena), no la UI |
| HTML imprimible de receta | `public/modules/mrp/views/recetaDetalleView.js` | Replica el papel |
| Hoja documental | `.ve-doc-sheet` con `--doc-paper-bg/text` | Previsualización de impresión/PDF |
| Paleta de celda elegible | `--swatch-*` en `tokens.css` + los 10 hex de pickers en `public/lib/engine/sheetEngine.js` | Son colores de contenido que elige el usuario; invertirlos rompería el dato |

## Auditoría visual

```bash
npm run ui:audit     # conteos: hex/rgb fuera de tokens, z-index literales,
                     # !important, border-radius en px, style= inline,
                     # clases sx-* huérfanas, cobertura var() por CSS y
                     # accesibilidad (foco visible, outline sin reemplazo,
                     # img sin alt, trap de foco en modales, contraste).
npm run ui:screens   # por archivo de public/modules/: motores consumidos,
                     # clasificación (§16 declarativa / custom / exenta)
                     # y patrones locales detectados (badges, toolbars,
                     # empty-states, chips, cards, style inline).
```

Ambos modos aceptan `-- --json` para procesar la salida. El script
(`scripts/uiAudit.mjs`) es de solo lectura y no bloquea el merge: es una
herramienta de medición para comparar antes/después de cada pasada visual.
Las excepciones de color están listadas en el propio script
(`EXCEPCIONES_COLOR`): si una pantalla nueva necesita un color fijo
justificado, se documenta ahí con su motivo, no se esconde.

## Estado al implementar este documento (Fases 0–4)

- CSS fuera de `tokens.css` en **0 hex y 0 rgb/rgba** (medido por
  `ui:audit`); los únicos literales que quedan en `public/` están en los
  archivos exceptuados de arriba.
- Deuda conocida y medida: `border-radius:<px>` literales y
  `!important` no legítimos (conteos en el reporte de `ui:audit`), y
  vistas custom anteriores al estándar de metadata (§16) listadas por
  `ui:screens` como "custom sobre motores".

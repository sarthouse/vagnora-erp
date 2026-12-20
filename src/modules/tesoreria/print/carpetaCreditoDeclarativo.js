/**
 * Carpeta de crédito bancaria como spec declarativo: carátula + checklist
 * de documentación. Los ítems sin guardar se completan con el checklist
 * bancario estándar desde el servicio.
 */
export function specCarpetaCredito(detalle = {}, emp = {}) {
  void emp;
  const carpeta = detalle.carpeta || {};
  const items = Array.isArray(detalle.items) ? detalle.items : [];
  const listos = items.filter((it) => it.estado === 'Listo').length;
  return {
    formato: 'A4',
    encabezado: { tipo: 'empresa', titulo: 'CARPETA DE CRÉDITO' },
    contraparte: null,
    bloques: [
      {
        tipo: 'seccion',
        titulo: 'Carátula',
        lineas: [
          { label: 'Carpeta', valor: carpeta.nombre || '-' },
          { label: 'Código', valor: carpeta.codigo || '-' },
          { label: 'Estado', valor: carpeta.estado || '-' },
          { label: 'Documentación', valor: `${listos}/${items.length} ítems listos` },
        ],
      },
      {
        tipo: 'tabla',
        columnas: [
          { clave: 'descripcion', label: 'Documento', ancho: 80 },
          { clave: 'estado', label: 'Estado', ancho: 30 },
          { clave: 'documento_ref', label: 'Referencia', ancho: 70 },
        ],
        filas: items.map((it) => ({
          descripcion: it.descripcion || it.tipo || '-',
          estado: it.estado || '-',
          documento_ref: it.documento_ref || '-',
        })),
      },
    ],
    codigoBarras: null,
    anulado: false,
  };
}

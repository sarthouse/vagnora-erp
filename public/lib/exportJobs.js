import { api, toast } from './api.js';

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

/**
 * Crea una exportación en segundo plano, espera a que termine y abre la
 * descarga. Los trabajos grandes no bloquean la pantalla ni vencen por
 * timeout del servidor.
 */
export async function descargarExportacion(tipo, parametros = {}) {
  toast('Preparando la exportación en segundo plano...');
  const creado = await api('/api/exportaciones', {
    method: 'POST',
    body: JSON.stringify({ tipo, parametros }),
  });
  const jobId = creado?.id;
  if (!jobId) throw new Error('No se pudo crear la exportación.');
  for (let intento = 0; intento < 150; intento++) {
    await sleep(2000);
    const actual = await api(`/api/exportaciones/${jobId}`);
    if (actual?.estado === 'Listo') {
      window.open(`/api/exportaciones/${jobId}/descargar`, '_blank');
      return actual;
    }
    if (actual?.estado === 'Error') {
      throw new Error(actual.error_msg || 'La exportación falló.');
    }
    if (actual?.estado === 'Cancelado') {
      throw new Error('La exportación fue cancelada.');
    }
  }
  throw new Error('La exportación está tardando más de lo previsto. Revisá el historial de exportaciones.');
}

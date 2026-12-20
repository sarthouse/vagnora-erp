/**
 * Import dinámico memoizado: reemplaza las promesas ad-hoc que cada
 * servicio guardaba en campos privados (`_wooModuloPromesa`, etc.) para
 * esquivar ciclos de imports. El loader se ejecuta una sola vez.
 *
 * @param {() => Promise<object>} loader Ej: () => import('./modulo.js')
 * @returns {() => Promise<object>}
 */
export function lazyLoader(loader) {
  let promesa = null;
  return () => {
    if (!promesa) promesa = loader();
    return promesa;
  };
}

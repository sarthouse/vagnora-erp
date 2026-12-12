# Primera implementación — Guía de puesta en marcha

> English version: [FIRST_IMPLEMENTATION.md](FIRST_IMPLEMENTATION.md)
>
> Esta guía lleva una instalación recién clonada hasta la primera operación completa (venta cobrada y compra pagada), con el orden sugerido y los atajos útiles del día a día. Las reglas normativas de desarrollo viven en [`DEVELOPMENT_RULES.md`](DEVELOPMENT_RULES.md); el detalle funcional, en [`FLUJOS_FUNCIONALES.md`](FLUJOS_FUNCIONALES.md).

## 1. Requisitos e instalación

- **Node.js 22.5+ o 24 LTS** (usa `node:sqlite` nativo). Sin dependencias npm: no hay `npm install` que correr.
- Clonar el repo y preparar el entorno:

```bash
cp .env.example .env   # en Windows: Copy-Item .env.example .env
npm start              # http://localhost:3000
```

- En `.env`, cambiar obligatoriamente `SECRET_TOKEN` y `DB_MASTER_KEY` (valores largos y aleatorios). Opcional: `PORT`, `ALLOWED_HOSTS`, `COOKIE_SECURE=true` detrás de HTTPS, `DEMO_MODE=true` para el modo demo aislado por visitante.
- **Primer arranque:** como no hay usuarios, la pantalla de acceso muestra el **asistente de configuración**: creás el usuario administrador (usuario, nombre, email, clave). Esa cuenta queda como administradora total.
- **Modo demo:** `npm run demo` levanta una base de ejemplo (`admin` / `admin123`) para explorar sin cargar datos reales.

## 2. Orden sugerido de carga inicial

1. **Empresa y fiscales:** en *Ajustes de Empresa* completá razón social, CUIT y condición frente al IVA. En *Comprobantes y Secuencias*, los puntos de venta y las secuencias (internas y fiscales) que vas a usar, y el plan de cuentas inicial (plantillas Responsable Inscripto / Monotributo / Exento).
2. **Usuarios y permisos:** creá grupos por rol antes de dar de alta personas. Ya vienen presets útiles — *Vendedor* (cobra pero no anula ni liquida), *Tesorería* (cobra y paga), *Depósito*, *Contador*, *RRHH*, etc. Recordá que anular ventas/compras, liquidar comisiones/sueldos, ajustar stock y cerrar ejercicios tienen **permisos finos** separados: `editar` solo ya no alcanza para esas acciones.
3. **Estructura de inventario:** categorías, unidades, variantes y ubicaciones (con su código, ej. `DEP-CENTRAL`) — todo se carga en grilla, sin formularios intermedios.
4. **Catálogo:** plantillas de producto (con su proveedor por defecto y tarifas), variantes con SKU y código de barras (se puede generar el EAN-13 desde la misma ficha), precios y stock mínimo.
5. **Stock inicial:** con el botón *Ajustar / Cargar Stock* en Existencias (motivo obligatorio; canaliza por operaciones de stock, nunca tocando saldos a mano). Si el producto requiere lote, la carga ya lo pide.
6. **Contactos:** clientes, proveedores y talleres en un único padrón; a cada cliente le podés asignar vendedor y comisionista externos (de ahí salen las comisiones automáticas).
7. **Condiciones comerciales:** listas de precios, términos y métodos de pago.

## 3. Primer circuito completo

1. **Compra:** orden de compra → recepción (operación de stock) → factura del proveedor → pago en Tesorería. La recepción actualiza stock, costos y asientos sola.
2. **Venta:** presupuesto o venta directa → líneas (buscá por nombre, SKU o **escaneando el código de barras**) → confirmar (reserva/asiento/CMV automáticos) → entrega → cobro (multimétodo, con retenciones y cargos si aplica).
3. **Impresión:** comprobante, remito, ticket y etiquetas salen de los botones de cada ficha/lista; el visor se abre dentro de la app.
4. **Cierre del día:** caja/banco conciliados en *Tesorería → Conciliación* (importar extracto y conciliar; el auto-match por monto/fecha ayuda).

## 4. Integraciones: cómo implementarlas

- **AFIP/ARCA (facturación electrónica):** primero en **homologación**. En *Facturación Electrónica* generás el CSR, lo asociás en el portal de ARCA como intermediario, descargás el certificado, y lo subís junto con la clave privada. Configurás puntos de venta/CAI y emitís una factura de prueba. Recién después pasás a producción. Útil: *Mis Comprobantes* importa el CSV/XLSX de ARCA para compras recibidas, y el padrón de CUIT completa datos del cliente.
- **WooCommerce:** en *Canales Online → WooCommerce* creás la tienda (URL + Consumer Key/Secret con permisos de lectura/escritura de la API REST), elegís qué estados de pedido importan como venta, definís el corte histórico y sincronizás catálogo, clientes y pedidos (el stock se publica solo post-commit, sin abrir puertos).
- **Mercado Libre:** creás la aplicación en Mercado Libre, cargás App ID/Secret, y conectás la cuenta por OAuth desde *Canales Online → Mercado Libre*. Activá primero el **modo prueba** y el corte histórico para ver el flujo sin vender; después publicás/sincronizás y el disponible publicado es siempre el real (físico − reservado).
- **Mercado Pago:** las credenciales viven en la base (nunca en `.env`), por cuenta, en *Canales Online → Mercado Pago*. De ahí salen el extracto, los pagos espejo clasificados por rubro y el **link de cobro online** (Checkout Pro) que se genera desde la pestaña Cobros de cada venta con saldo.
- **Correo, API y Webhooks:** en *Sistema → REST API y Webhooks* creás claves API con permisos acotados por operación y suscripciones a eventos firmados (HMAC). El SMTP se configura en *Ajustes de Empresa* (credenciales en la base, enmascaradas).
- **Lector de códigos de barras e impresoras:** cualquier lector USB/Bluetooth HID funciona sin instalar nada. Botón de **escaneo** en la barra superior (resuelve producto/ubicación/ticket en cualquier pantalla) y escaneo ambiente en POS, Operaciones y documentos. Impresoras térmicas: ZPL/TSPL por red (puerto 9100) o PDF desde *Configuración de impresión*; las etiquetas usan el código de barras del producto o, si no tiene, su SKU/código interno.
- **Multi-tienda / multi-cuenta:** WooCommerce, Mercado Libre y Mercado Pago admiten varias tiendas/cuentas por empresa, con una principal por defecto; cada sincronización respeta la tienda elegida.

## 5. Tips del día a día

- **Ctrl+K** abre el buscador global: pantallas, módulos y **productos por código de barras/SKU/nombre**.
- La **densidad es única compacta** (ya no hay toggle): controles y filas pensados para densidad de datos.
- En tablas, arrastrá el borde de un encabezado para ajustar el ancho: **se guarda solo** (restaurar desde el selector de columnas).
- Los filtros, la búsqueda y el modo de vista quedan en la **URL**: recargar o compartir el enlace restaura exactamente lo que se veía.
- **Backups:** la base es un archivo SQLite en `db/` — respaldalo copiándolo con el servidor detenido (o desde *Bases de Datos*, con clave maestra). Multi-empresa dentro de una base ≠ multi-base: lo segundo es para separar instancias completas.
- **Tras actualizar código:** reiniciá el servidor (el backend cachea módulos) y hacé hard refresh (`Ctrl+Shift+R`).
- **Salud del proyecto:** `npm run check` corre auditorías de arquitectura/seguridad y la suite completa de tests (254) antes de cerrar un cambio.

## 6. Problemas frecuentes

| Síntoma | Causa probable / solución |
|---|---|
| La pantalla pide login siempre | Cookie bloqueada: revisá `ALLOWED_HOSTS` y probá en `localhost` |
| «Sin conexión con el servidor» | Servidor apagado o puerto ocupado (`PORT` en `.env`) |
| Cambios de backend no se reflejan | Hay que reiniciar `npm start` (los módulos se cachean al arrancar) |
| Cambios de frontend no se reflejan | Hard refresh; si persiste, borrá la caché del navegador para `localhost:3000` |
| Botón de PDF no abre nada | El navegador bloqueó el popup: el visor interno ya no depende de ventanas nuevas; si persiste, probá permitir popups para el sitio |
| «Módulo deshabilitado» | La app está apagada en *Aplicaciones y Módulos* para esta base: activala ahí |
| Error `database is locked` | Otra instancia escribiendo: una sola instancia del servidor por base |

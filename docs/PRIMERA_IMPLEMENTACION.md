# Primera implementación — Guía de puesta en marcha

> Esta guía te lleva desde la instalación recién hecha hasta tu primera operación completa (venta cobrada y compra pagada), con el orden sugerido y los atajos útiles del día a día. Las reglas normativas de desarrollo viven en [`DEVELOPMENT_RULES.md`](DEVELOPMENT_RULES.md); el detalle funcional, en [`FLUJOS_FUNCIONALES.md`](FLUJOS_FUNCIONALES.md).

## Antes de empezar: qué vas a lograr

Esta guía tiene un objetivo concreto y chico: **terminar con tu primera venta cobrada y tu primera compra pagada, con el stock y la caja cuadrando solos.** El orden sugerido abajo produce ese resultado; todo lo demás (tienda online, producción avanzada, sueldos) se suma después, cuando lo necesites. El porqué y los beneficios de trabajar así están contados en lenguaje simple en [Objetivo de Vagnora](README.md).

Tené presentes dos cosas:

- **Para usar Vagnora no hace falta saber programar.** El trabajo diario —vender, cobrar, cargar compras, mirar stock— se hace desde las pantallas, con botones. El único momento "técnico" es esta primera instalación, que se hace una sola vez; si nunca instalaste un programa parecido, conviene hacerla acompañado de alguien con experiencia o seguir esta guía tal cual, paso a paso.
- **Podés probarlo antes de instalar nada.** La demo pública (enlazada en la [página inicial](README.md)) muestra el sistema andando con datos de ejemplo: si ahí el circuito venta → cobro → stock te cierra, esta instalación es para vos.

El orden completo, en una imagen:

1. **Instalar** (la única parte técnica, una sola vez) → 2. **Cargar lo básico** (tu empresa, tus productos, tu stock inicial y tus clientes) → 3. **Hacer tu primera compra y tu primera venta** → recién ahí, tienda online, producción y todo el resto.

## 1. Requisitos e instalación (la parte técnica, una sola vez)

> Si los términos de esta sección te suenan a chino, no es un problema de este paso: es vocabulario de instalación. Saltá directo al comando copiable de abajo, y al primer arranque el propio sistema te guía con su asistente de configuración en pantalla.

- **Node.js 22.5+ o 24 LTS** (usa `node:sqlite` nativo). Sin dependencias npm: no hay `npm install` que correr.
- Clonar el repo y preparar el entorno:

```bash
npm start              # http://localhost:3000
```

- Al primer arranque se genera el `.env` solo: trae el `SECRET_TOKEN` activo (ya generado) y el resto de las variables **comentadas con su descripción**. Descomentá y completá lo que necesites —en especial `DB_MASTER_KEY` (valor largo y aleatorio)—. Opcional: `PORT`, `ALLOWED_HOSTS`, `COOKIE_SECURE=true` detrás de HTTPS.
- **Primer arranque:** como no hay usuarios, la pantalla de acceso muestra el **asistente de configuración inicial**, en 4 pasos: tu cuenta administradora (usuario, nombre, email, clave); los datos de la empresa (razón social, nombre de fantasía, CUIT y condición frente al IVA); el **rubro** —un preset que suma las unidades, categorías y etapas de producción de tu industria y recomienda módulos—; y los **módulos opcionales** a activar (por ejemplo, podés apagar Producción/MRP si no fabricás; se cambian cuando quieras desde Configuración → Apps). Al terminar, la base ya trae sembrados el plan de cuentas, las jurisdicciones, los tipos de comprobante ARCA con su numeración y los grupos de permisos. Al ser administradora, al segundo ingreso el sistema le exige activar la **verificación en dos pasos** (código temporal de una app authenticator, desde el menú de usuario → Seguridad); en `NODE_ENV=production` el registro público de cuentas está cerrado salvo que se habilite `ALLOW_REGISTRATION=true`.
- **Modo demo — dos variantes, no confundir:**
  - `npm run demo`: levanta una **base de ejemplo local** (`admin` / `admin123`) para explorar el sistema sin datos reales. Es tu instancia, con tus cambios demo.
  - `DEMO_MODE=true` en el `.env`: habilita el botón **Probar Demo Aislada** de la pantalla de acceso, pensado para la demo pública: cada visitante recibe una base efímera propia clonada de la demo (`DEMO_TTL_HOURS` de vigencia y `DEMO_MAX_INSTANCES` de cupo, con limpieza automática). Nunca se usa en producción: si `DEMO_MODE` está encendido, cualquiera puede crear sesiones demo.

## 2. Orden sugerido de carga inicial

1. **Empresa y fiscales:** en *Ajustes de Empresa* completá razón social, CUIT y condición frente al IVA. En *Comprobantes y Secuencias*, los puntos de venta y las secuencias (internas y fiscales) que vas a usar, y el plan de cuentas inicial (plantillas Responsable Inscripto / Monotributo / Exento).
2. **Preset por rubro y apps:** en *Configuración → Rubros y presets* elegí el rubro (genérico, calzado, gráfica, textil, carpintería o servicio técnico): agrega unidades, categorías, atributos/variantes, etapas de MRP y apps recomendadas sin borrar lo que ya existe, y es idempotente. Después, en *Aplicaciones y Módulos*, prendé solo las apps que vas a usar (POS, Flotas, Casos, Legal, canales): lo apagado deja de mostrarse en el menú y sus rutas responden 404.
3. **Usuarios y permisos:** creá grupos por rol antes de dar de alta personas. Ya vienen presets útiles — *Vendedor* (cobra pero no anula ni liquida), *Tesorería* (cobra y paga), *Depósito*, *Contador*, *RRHH*, etc. Recordá que anular ventas/compras, liquidar comisiones/sueldos, ajustar stock y cerrar ejercicios tienen **permisos finos** separados: `editar` solo ya no alcanza para esas acciones.
3. **Estructura de inventario:** categorías, unidades, variantes y ubicaciones (con su código, ej. `DEP-CENTRAL`) — todo se carga en grilla, sin formularios intermedios.
4. **Catálogo:** plantillas de producto (con su proveedor por defecto y tarifas), variantes con SKU y código de barras (se puede generar el EAN-13 desde la misma ficha), precios y stock mínimo.
5. **Stock inicial:** con el botón *Ajustar / Cargar Stock* en Existencias (motivo obligatorio; canaliza por operaciones de stock, nunca tocando saldos a mano). Si el producto requiere lote, la carga ya lo pide. **Hacelo con las integraciones apagadas o sin publicar stock**: si el canal ya está sincronizando, cada carga publica el disponible en la tienda.
6. **Contactos:** clientes, proveedores y talleres en un único padrón; a cada cliente le podés asignar vendedor y comisionista externos (de ahí salen las comisiones automáticas).
7. **Condiciones comerciales:** listas de precios, términos y métodos de pago.

### Importación masiva (CSV / JSON)

Si venís de otro sistema, no cargues todo a mano: en *Configuración → Importación y Exportación* hay plantillas CSV y de intercambio JSON por entidad. Orden recomendado: **categorías → contactos → productos → recetas**. El plan de cuentas sale de la plantilla fiscal (paso 1); si importás el tuyo, va por JSON.

- **Contactos (CSV o JSON):** descargá la plantilla, completá una fila por cliente/proveedor/taller (`nombre` es obligatorio; `contacto_padre` + `tipo_contacto` crean subcontactos como facturación/entrega). En JSON la entidad es `contactos` y soporta *dry-run* y *upsert*.
- **Productos (CSV o JSON):** plantillas con variantes, SKU, costo, precio, stock inicial, proveedor/código de proveedor y lead time. Los proveedores se resuelven por nombre, así que importá contactos **antes** que productos.
- **Recetas de producción (CSV o JSON):** cada fila es una línea de insumo con su etapa; las filas con igual `plantilla_codigo` + `receta_nombre` se agrupan en una receta. Los insumos se buscan por SKU o nombre, por eso los productos van primero.
- **Plan de cuentas (JSON):** entidad `cuentas_contables` del intercambio JSON (categorías, variantes y demás entidades también están ahí). Con *dry-run* ves el resultado antes de aplicar.

## 3. Primer circuito completo

**POS en el mostrador:** cada cajero abre **su propia sesión** (nunca se hereda la caja de otro usuario; el supervisor ve las sesiones abiertas de todos). Los tickets vendidos sin factura fiscal quedan en la **cola de pendientes de CAE** visible en la cabecera, con reintento por comprobante. Podés configurar recargos/bonificaciones por medio de pago y el paso de redondeo de vuelto en *Configuración*; la venta sin stock se resuelve por producto (ficha: Heredar/Permitir/Bloquear) > canal > empresa. Sin conexión, la venta se guarda en la **cola offline** local (ticket provisional «Pendiente de sincronizar») y se sincroniza sola al volver la red, sin duplicar gracias al `client_tx_id`.

**Flotas y logística:** cargá vehículos con vencimientos de VTV/seguro/ruta (aparecen en el Calendario), armá la hoja de ruta del día agregando paradas desde remitos (heredan dirección y coordenadas del cliente) y navegá cada parada con Google Maps/Waze. Los contactos se pueden geocodificar manualmente (Nominatim) desde su ficha. Para seguimiento postal, el botón «Seguir envío» resuelve el tracking del transportista desde el código; las credenciales de Correo Argentino/Andreani viven cifradas en *Configuración → Logística*.

**RRHH de punta a punta:** Reclutamiento (vacantes y postulantes por etapa, con conversión a empleado en un clic) → legajo y licencias → liquidación mensual → al egresar: baja explícita con fecha y causal, telegramas/cartas documento respaldados en la solapa «Comunicaciones», liquidación final (SAC proporcional, vacaciones, integración del mes de despido, preaviso, Art. 245 con tope/Vizzoti si está configurado) y checklist de egreso (baja ARCA, pago en 4 días hábiles y certificado Art. 80 en 30 días corridos, ambos con alerta en el Calendario).


**Proyectos (planificación y seguimiento):** las tareas se organizan en Kanban con arrastrar y soltar, subtareas, dependencias, **etiquetas** filtrables y **checklist liviano** dentro de cada tarea. Cada proyecto admite **miembros con rol** (responsable, colaborador u observador) y el filtro «Mis proyectos»; los hitos pueden ser **sprints** con fecha de inicio y avance propio. El **timer en vivo** de una tarea registra minutos en `tarea_tiempos` al detenerlo, y los documentos del workspace aceptan **importar/exportar Markdown** (.md) sin perder el formato HTML interno.

**Herramientas crediticias (Tesorería):** los cheques en cartera y emitidos (incluidos eCheqs) vencen en el **Calendario** y en el flujo proyectado. En *Tesorería → Préstamos* cargás un préstamo tomado (acreedor, capital, interés total, cantidad de cuotas y fecha de la primera): el sistema genera las **cuotas mensuales** automáticamente (la última absorbe el redondeo), las proyecta en calendario y flujo como egresos, y al pagar la última el préstamo queda cancelado. Para una solicitud bancaria, creá un **expediente** en Proyectos → Expedientes, generá su **checklist de carpeta de crédito** (balance, estado de resultados, libro IVA, flujo de caja, estatuto y constancias) y imprimí la carátula + checklist en PDF desde *Tesorería → Préstamos → Carpetas de crédito*.

**Reloj de fichaje (kiosco):** en la ficha del empleado cargás un **PIN** (se guarda hasheado, nunca visible), la **hora de entrada esperada** y la **tolerancia en minutos**. En una tablet o PC de planta abrís `/fichaje` (pantalla completa, sin sesión): el operario ingresa legajo o CUIL + PIN y registra entrada, salida o pausa; el empleado dado de baja no puede fichar. El reporte de **control horario** (PDF o CSV) se exporta desde la solapa Fichajes del legajo: primera entrada, última salida, pausas, horas trabajadas y **llegadas tarde** contra la hora esperada más la tolerancia.

1. **Compra:** orden de compra → recepción (operación de stock) → factura del proveedor → pago en Tesorería. La recepción actualiza stock, costos y asientos sola.
2. **Venta:** presupuesto o venta directa → líneas (buscá por nombre, SKU o **escaneando el código de barras**) → confirmar (reserva/asiento/CMV automáticos) → entrega → cobro (multimétodo, con retenciones y cargos si aplica).
3. **Impresión:** comprobante, remito, ticket y etiquetas salen de los botones de cada ficha/lista. El PDF se abre en una **pestaña nueva** (sin blob ni visor interno, regla del motor único de impresión); las **ticketeras térmicas** imprimen por el spool con estado honesto (si no hay impresora, el trabajo queda en Error con el motivo, nunca como «completado» falso), con encoding **CP850** para acentos/ñ y ancho dinámico **58/80 mm** según la impresora configurada.
4. **Cierre del día:** caja/banco conciliados en *Tesorería → Conciliación* (importar extracto y conciliar; el auto-match por monto/fecha ayuda).

## 4. Integraciones: cómo implementarlas

- **AFIP/ARCA (facturación electrónica):** trabajá siempre en dos tandas —**homologación primero, producción después**— porque cada ambiente lleva su propio certificado. Servicios a habilitar en el portal de ARCA (*Administración de Relaciones de Clave Fiscal*, como intermediario de tu CUIT): **WSAA** (autenticación), **WSFEv1** (comprobantes electrónicos); opcionales: **WSCDC** (constatar comprobantes recibidos), **Padrón A5** (consultar padrón de CUIT) y **FCE** (solo facturas de crédito MiPyME).
  - **Homologación:** en *Facturación Electrónica → Certificados X.509* elegí entorno **Homologación**, generá el CSR (Common Name = vagnora), presentá la solicitud en el portal de ARCA (ambiente de homologación), descargá el certificado y subilo (.crt/.pem) en la misma pantalla —la clave privada queda generada y guardada en la base al crear el CSR—. Probá la conexión WSAA/WSFEv1, configurá puntos de venta/CAI y emití una factura de prueba: en homologación el CAE no tiene validez fiscal.
  - **Producción:** repetí el trámite completo con entorno **Producción**: **nuevo CSR** (el de homologación no sirve), nueva solicitud en el portal de ARCA con tu CUIT real, nuevo certificado y nueva asociación de WSAA/WSFEv1 como intermediario. Subí el certificado de producción, configurá los puntos de venta/CAI de producción y constatá emitiendo una factura real de monto bajo; verificala en *Mis Comprobantes* de ARCA.
  - **Errores típicos:** mezclar ambientes (certificado de homologación contra producción, o viceversa), no asociar el servicio en el portal, certificado vencido (la pantalla avisa cuando vence en menos de 30 días y se muestra en rojo si ya venció: hay que renovar el CSR/certificado) y CUIT sin el servicio habilitado. Útil: *Mis Comprobantes* importa el CSV/XLSX de ARCA para compras recibidas, y el padrón de CUIT completa datos del cliente.
  - **Paso a paso completo del portal** (adherir servicios, subir el CSR, descargar el `.crt`, autorizar el alias como computador fiscal, punto de venta de web service y errores típicos): ver la subsección «AFIP/ARCA: certificado digital paso a paso» en la guía de integraciones (`INTEGRACIONES.md`).
- **WooCommerce — primera configuración, en este orden:**
  1. **Estructura y catálogo primero:** categorías, unidades y ubicaciones, y los productos —nativos por CSV **o** importados desde WooCommerce, no ambos para el mismo producto (se resuelven por vínculo/SKU y podés duplicar).
  2. **Tienda:** en *Canales Online → WooCommerce* creás la tienda (URL + Consumer Key/Secret de la API REST con lectura/escritura), elegís diario de venta, ubicación de stock y listas, qué estados de pedido importan como venta y la **fecha de corte histórico** (abajo). Probá la conexión antes de seguir.
  3. **Importar espejo:** clientes, productos, cupones y métodos (envío/pago). La importación trae espejos y crea productos locales sin stock; no mueve inventario.
  4. **Vincular:** cada publicación/variante de Woo se vincula a un producto del ERP (en *Productos* de la tienda, botón vincular; el vínculo es por tienda + ítem + variación y se guarda aunque importes de nuevo). Sin vínculo, la orden crea la venta pero queda marcada «requiere vincular producto» y no descuenta stock de un producto real.
  5. **Cupones, envíos y pagos:** importar cupones/métodos crea **espejos de Woo**, no copia comerciales: los cupones locales (*Ventas → Envíos, Cupones y Recargos*) se crean aparte si los vas a usar fuera de Woo —en la venta importada el descuento queda como línea igual—, los métodos de envío se mapean ahí (*Envíos y Pagos*) a un producto/servicio local opcional, y cada gateway se mapea a método de pago + cuenta para el cobro automático. Los recargos tampoco se importan como maestros: los `fee_lines` de la orden entran como línea de recargo en la venta.
  6. **Recién ahí:** cargás el stock inicial, con la sincronización de stock apagada o la tienda inactiva, revisás, y después activás polling y publicación de stock/precios. El stock se publica solo post-commit, sin abrir puertos.
  - **Primer pedido de punta a punta:** con el polling activo (o el webhook configurado), hacé una compra de prueba en tu tienda. El pedido entra solo a la solapa Pedidos con su cliente resuelto (sin duplicar fichas entre canales) y su estado de facturación; si está en un estado todavía no facturable y activaste «Reservar stock al ingresar», el stock queda reservado sin crear venta (insignia «Reservado»). Abrí el detalle y tocá **Crear venta…**: revisás entrega inmediata o Presupuesto, cobro y cuenta, y depósito de entrega antes de confirmar; la venta nace con su cobro automático si hay cuenta mapeada. Después, el barrido diario es el filtro **«Sin facturar»** de la grilla. Si una venta se anula, «Marcar no facturado» desvincula el pedido para re-facturarlo.
  - **Dos empresas, una misma tienda:** si los pedidos por transferencia los factura una empresa y los de checkout otra, agrupá ambas tiendas en una **tienda global** (botón «Agrupar tiendas actuales en una global» en Configuración): la conexión, el polling y el webhook quedan únicos, cada pedido se despacha a la empresa dueña de su método de pago, y solo un perfil publica stock y precios. Antes de agrupar, dejá en cada perfil solo los métodos que factura esa empresa.
- **Mercado Libre - primera configuración, en este orden:**
  1. Creás la aplicación en Mercado Libre, cargás App ID/Secret y conectás la cuenta por OAuth desde *Canales Online → Mercado Libre*. Elegí diario, ubicación, lista de precios y cuenta/método de cobro.
  2. Activá primero el **modo prueba** y la **fecha de corte histórico**: las órdenes anteriores al corte quedan solo como espejo de consulta (sin venta, cobro ni stock).
  3. Importá publicaciones y **vinculalas** a productos del ERP (por ítem/variación de la tienda; el vínculo manda sobre el SKU). Sin vínculo, la orden pagada crea la venta pero queda marcada para vincular y no reserva contra un producto real.
  4. Con el stock inicial ya cargado y revisado, apagá el modo prueba y activá el polling. El disponible publicado es siempre el real (físico − reservado).
- **Mercado Pago:** las credenciales viven en la base (nunca en `.env`), por cuenta, en *Canales Online → Mercado Pago*. Vinculá la cuenta de tesorería (billetera MP) y el método de pago: de ahí salen el extracto, los pagos espejo clasificados por rubro y el **link de cobro online** (Checkout Pro) que se genera desde la pestaña Cobros de cada venta con saldo.
- **Corte histórico y stock inicial (WooCommerce y Mercado Libre):** el corte es una fecha: todo pedido/orden anterior se guarda como espejo histórico —sirve para analítica y clientes— pero **no crea venta, cobro, reserva ni movimientos de stock**. Por eso el orden seguro es: ① estructura y catálogo, ② vincular publicaciones, ③ cargar el stock inicial con polling y publicación de stock **apagados**, ④ recién entonces activar la integración. Si cargás stock con el canal activo, cada ajuste publica el disponible en la tienda al instante: es lo correcto si el ERP va a ser la fuente de verdad, pero te pisa el stock que hoy tenga el canal. Y dos prohibiciones: nunca cargar stock inicial mientras se importa el histórico, ni importar productos nativos y del canal para el mismo SKU.
- **Correo, API y Webhooks:** en *Configuración → REST API y Webhooks* creás claves API con permisos acotados por operación y suscripciones a eventos firmados (HMAC). El SMTP se configura en *Ajustes de Empresa* (credenciales en la base, enmascaradas); las plantillas, firmas y el registro de correos enviados están en *Configuración → Correo*, y desde la ficha de un contacto podés enviarle un correo con el botón **Enviar correo**.
- **Lector de códigos de barras e impresoras:** cualquier lector USB/Bluetooth HID funciona sin instalar nada. Botón de **escaneo** en la barra superior (resuelve producto/ubicación/ticket en cualquier pantalla) y escaneo ambiente en POS, Operaciones y documentos. Impresoras térmicas: ZPL/TSPL por red (puerto 9100) o PDF desde *Configuración de impresión*; las etiquetas usan el código de barras del producto o, si no tiene, su SKU/código interno.
- **Multi-tienda / multi-cuenta:** WooCommerce, Mercado Libre y Mercado Pago admiten varias tiendas/cuentas por empresa, con una principal por defecto; cada sincronización respeta la tienda elegida.

## 5. Tips del día a día

- **Ctrl+K** abre el buscador global: pantallas, módulos y **productos por código de barras/SKU/nombre**.
- La **densidad es única compacta** (ya no hay toggle): controles y filas pensados para densidad de datos.
- En tablas, arrastrá el borde de un encabezado para ajustar el ancho: **se guarda solo** (restaurar desde el selector de columnas).
- Los filtros, la búsqueda y el modo de vista quedan en la **URL**: recargar o compartir el enlace restaura exactamente lo que se veía.
- **Backups:** la base es un archivo SQLite en `db/` — respaldalo copiándolo con el servidor detenido (o desde *Bases de Datos*, con clave maestra). Multi-empresa dentro de una base ≠ multi-base: lo segundo es para separar instancias completas.
- **Tras actualizar código:** reiniciá el servidor (el backend cachea módulos) y hacé hard refresh (`Ctrl+Shift+R`).
- **Salud del proyecto:** `npm run check` corre auditorías de arquitectura/seguridad y la suite completa de tests antes de cerrar un cambio. La versión vigente de esta guía corresponde a **v0.8.5** en adelante, incluidas las mejoras de Proyectos, las herramientas crediticias, el reloj de fichaje, la verificación en dos pasos y el fichaje automático opcional al iniciar sesión.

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

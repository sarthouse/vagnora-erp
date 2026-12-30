# Manual de usuario

Guía práctica por módulo, con pasos numerados y capturas reales de la pantalla (datos ficticios de demo). Para la puesta en marcha completa, ver [Primera implementación](PRIMERA_IMPLEMENTACION.md).

## Cómo entrar

El acceso es con usuario y contraseña. Si tu empresa trabaja con más de una base de datos, el selector de empresa de la barra superior permite cambiar entre ellas sin salir de tu sesión.

- Escribí tu usuario y contraseña en la pantalla de acceso.
- **Verificación en dos pasos (2FA)**: si la tenés activa, después de la contraseña el sistema pide el código de 6 dígitos de tu app authenticator —o uno de tus códigos de recuperación— antes de abrir la sesión. Se activa desde el menú de tu usuario (arriba a la derecha) → **Seguridad**: escaneás el QR con el authenticator, confirmás con el primer código y guardás los 10 códigos de recuperación en un lugar seguro (se muestran una sola vez). Para administradores es obligatoria: sin activarla, el sistema solo deja entrar a configurarla. Si perdés el authenticator y los códigos, un administrador puede resetearla desde tu ficha de usuario.
- Si es tu primer ingreso, podés crear la cuenta desde la solapa Registrarse: el sistema reutiliza o crea tu ficha de contacto automáticamente.
- ¿Olvidaste la contraseña? El enlace «Olvidé mi contraseña» envía un recupero válido por 30 minutos.
- Una vez adentro, la barra superior muestra el selector de módulos a la izquierda, el logo al centro y a la derecha solo íconos: buscador, campana de avisos, tema y tu usuario. Cada módulo abre sus pantallas en desplegables; en pantallas chicas la navegación se guarda en el menú hamburguesa.

> Sin sesión iniciada no se muestra ninguna navegación: ni módulos, ni buscador, ni escaneo, ni tutoriales. Es a propósito.

## Panel general

El resumen del día a día: ventas, cobros, pagos, caja disponible y alertas de stock, con el período ajustable arriba a la derecha.

![Panel general con indicadores del período, evolución de ventas y cobros, y alertas operativas.](assets/manual/dashboard.png)

- Usá los botones de período —hoy, últimos 7 días, este mes, este año o histórico— o el rango desde/hasta.
- Los accesos directos de arriba a la derecha crean venta, compra u orden sin pasar por los listados.
- **Panel lateral en las fichas**: al abrir un registro, el lateral derecho muestra su actividad —auditoría siempre visible, tareas vinculadas, notas, conversación del registro y adjuntos— sin cambiar de solapa. El botón «Actividad y tareas» del encabezado lo despliega o lo cierra, y recuerda tu elección; en pantallas chicas se abre como cajón superpuesto. El compositor del panel es único: elegís destino —Nota interna o Mensaje al equipo— y escribís ahí.

## Ventas

Registro de comprobantes de venta, presupuestos y notas de crédito o débito, con su cobranza asociada.

![Listado de ventas con totales confirmados, cobrado y saldo pendiente por comprobante.](assets/manual/ventas.png)

- **Nueva venta** abre el documento: elegí cliente, tipo de comprobante y cargá las líneas. El precio sale de la lista del cliente cuando corresponde.
- Guardá en borrador para revisar, o confirmá para que impacte en stock y en la cuenta corriente.
- Desde la ficha se cobra el saldo, se imprime el PDF y se anula o se emite la nota de crédito asociada.
- **Facturar una venta interna**: desde la ficha, desde el botón de la fila en el listado o tildando varias y usando **Facturar seleccionadas**, se emite la factura fiscal con CAE sin duplicar stock, asiento ni cobro (quedan los de la venta interna). Al facturar elegís la fecha de emisión: la de hoy, la fecha original de cada venta interna o una fecha para todas; esa fecha es la que se emite ante ARCA. ARCA solo acepta retroactividad de hasta 5 días corridos en productos y 10 en servicios: fuera de esa ventana el sistema avisa y bloquea antes de pedir el CAE.
- **Si se corta la respuesta de ARCA**: al solicitar el CAE el sistema consulta el comprobante en ARCA y recupera el código si se había autorizado; también podés reconciliar a mano con **Recuperar CAE de ARCA** en la ficha.
- **Exportación**: los comprobantes tipo E se autorizan por WSFEX. En la ficha cargás concepto ARCA (productos/servicios con sus fechas), fecha de pago para servicios, y para bienes permiso de embarque, destino e Incoterm.
- **Contingencia CAEA**: con la característica «Contingencia CAEA» activada y un punto de venta marcado como CAEA, podés solicitar el código anticipado del período (Fiscal) y emitir **con CAEA** desde la ficha cuando ARCA no responde; al cerrar el período se informan los comprobantes emitidos o el sin movimiento.
- El buscador filtra por número, cliente y observaciones; el filtro de estado y el rango de fechas viven en la misma barra.

## Punto de venta (POS)

La pantalla operativa de mostrador: sesión de caja abierta, escaneo o búsqueda de productos, cliente y cobro multipago en una sola vista, pensada para teclado y lector de códigos.

![POS con sesión de caja abierta: búsqueda por código, cliente, comprobante y medio de pago.](assets/manual/pos.png)

- Abrí la sesión desde **Sesiones** eligiendo la caja y el fondo inicial; queda una sola sesión abierta por cuenta.
- Escaneá o buscá productos —tecla F2—: se agregan al ticket con su stock al momento.
- Elegí cliente y comprobante con F6 y F7, el medio de pago con F8 y la cuenta destino. El vuelto se calcula solo.
- **Cobrar y Confirmar** con F9 registra la venta, baja el stock y, si lo activás, pide el CAE de AFIP en el momento.
- Ingresos y retiros de efectivo con F4; al cerrar la caja con F12 queda el arqueo de la sesión.

## Compras

Facturas de proveedor y órdenes de compra. La orden precede a la factura: se emite, el proveedor entrega y la factura se registra contra esa orden.

![Listado de compras con su saldo pendiente de pago.](assets/manual/compras.png)

- Creá la orden de compra con proveedor, líneas y fecha de entrega estimada. Las cantidades se normalizan solas al mínimo y múltiplo de la tarifa del proveedor. Si configuraste un **monto de aprobación** (Configuración), las órdenes que lo superan quedan *Pendientes de Aprobación* hasta que las envíe un usuario con el permiso «Compras · Aprobar órdenes». Y desde el **pronóstico de ventas** (Flujo de Stock) podés generar la orden de compra en borrador con la cantidad sugerida y el proveedor habitual, en un click.
- Al recibir la factura del proveedor, registrala contra la orden: las líneas traen la presentación elegida si era compra por caja o pack.
- Al confirmar con recepción inmediata, el stock ingresa en unidades base y el último costo queda por unidad, nunca por paquete.
- El pago se registra desde la ficha de la compra o desde Tesorería.
- **Si sos monotributista y comprás como consumidor final** (ticket B/C sin crédito fiscal): cargá el precio neto más la alícuota como siempre; el asiento manda **todo el total al gasto** (el IVA no computable es costo), sin línea de crédito fiscal fantasma. Lo mismo aplica al revés en tus ventas: el ingreso queda por el total cobrado.

## Productos e inventario

El catálogo vive en plantillas —productos con variantes— y el stock se controla por ubicación y lote.

![Catálogo de productos agrupado por plantilla, con costo, precio y stock.](assets/manual/productos.png)

- Cada plantilla define tipo, unidad, costo, precio, proveedor habitual y si se fabrica, se compra y se vende.
- **Borrador automático en formularios**: en las pantallas habilitadas (por ejemplo, Plantillas), lo que vas tipeando se guarda solo en este navegador; si se corta la luz o cerrás sin querer, al volver la pantalla te ofrece recuperar esos cambios o descartarlos y empezar limpio. El borrador se borra al guardar la ficha y vence a los 7 días.
- Las variantes son los productos concretos —talle, color o medida— y llevan su propio SKU, código de barras, costo y precio.
- El botón **Ajustar stock** abre el asistente de ajuste: por diferencia que ingresa o egresa, o por cantidad contada, que calcula la diferencia contra el stock en sistema de la ubicación.
- El **Conteo cíclico** (botón en Existencias) es el circuito guiado: congela una foto del teórico por ubicación/lote, cargás lo contado línea por línea y recién al **aprobar** se ajusta el stock por las diferencias — operar durante el conteo no corrompe el resultado.

![Conteo cíclico guiado: foto del teórico al iniciar, carga línea por línea y ajuste recién al aprobar.](assets/manual/conteo-ciclico.png)
- El menú de Inventario se ordena en tres grupos: **Catálogo** (Productos, Edición masiva y Configuración de catálogo, cuyas cuatro pantallas se enlazan con una tira interna), **Stock** (Existencias, Operaciones y Flotas) y **Reportes** (Cuadro de stock, Flujo de Stock, Kardex, Trazabilidad, Rutas de stock y Costos consolidados).
- La **edición masiva** cambia precio y costo de muchas variantes a la vez: filtrás, seleccionás (la selección se conserva entre filtros), elegís campo y modo (porcentaje o importe fijo) y aplicás desde una vista previa editable que no guarda nada hasta confirmar.
- El **Cuadro de stock** resume existencias por categoría en dos modos: **Lista** por ítem y variante, y **Matriz por talles** con semáforo por celda (verde con stock, amarillo en o bajo el mínimo, rojo agotado) y atajos para mostrar en camino y tope de preventa. Cada cuadro se copia como imagen.
- **Costos consolidados** (en Reportes) compara la rentabilidad por canal y cantidad de cuotas: precio, deducciones (IIBB, comisión, financiación, adquisición, envío y gestión), costo del producto y margen por variante, agrupado por modelo con su promedio. El modo **Matriz por talles** muestra el margen de cada modelo por talle con el mismo semáforo de umbrales, y cada matriz se copia como imagen.

## Operaciones de stock

Recepciones, entregas, traslados, remitos a taller y ajustes conviven acá. Toda operación nace en borrador y confirma recién cuando se confirma el documento.

![Listado de operaciones con su tipo, estado y documento de origen.](assets/manual/operaciones.png)

- Creá la operación con tipo, ubicaciones y líneas. En borrador podés agregar ítems desde la propia ficha con **+ Agregar ítem**.
- Al confirmar se puede procesar una cantidad parcial: el saldo queda en un borrador nuevo por el resto.
- La solapa **Envío** guarda tipo de envío, transportista, detalle, código de seguimiento e **Incoterm**.
- Anular una operación confirmada revierte sus movimientos, las series asociadas y su asiento contable (la valuación de la recepción o el costo de la entrega).
- Al confirmar una recepción de compra, la mercadería queda valuada en el activo (Bienes de Cambio) al costo de ingreso; al entregar una venta, ese costo pasa a gasto (Costo de Mercadería Vendida). Por eso el saldo de Bienes de Cambio coincide siempre con el stock valorizado.

## Flujos de stock y de caja

Dos tableros de proyección: qué va a entrar y salir de los depósitos, y qué va a entrar y salir de la caja en las próximas semanas.

![Flujo de stock por producto: stock actual, entradas y salidas proyectadas, y saldo futuro.](assets/manual/flujo-stock.png)

- El flujo de stock cruza existencias, reservas de producción, recepciones en borrador y órdenes de compra en curso para anticipar quiebres. Sus solapas son Matriz de Flujo, Saldos por Producto (con filtro de solo quiebres), Curva de Stock y Pronóstico de ventas.
- El **pronóstico** promedia las últimas 12 semanas de ventas confirmadas (con filtro por canal), corrige la velocidad por los días sin stock cuando hay foto diaria suficiente —y excluye la semana de spike promocional— y sugiere qué producir por variante según cobertura objetivo, lead time, disponible, en camino y múltiplo de lote; desde ahí se crea la orden borrador. La misma pantalla muestra los lead times reales por taller y por etapa.
- Desde el flujo se disparan las compras de reposición contra la tarifa del proveedor, con mínimo y múltiplo ya normalizados.
- El **flujo de caja** suma la solapa **Cronograma de caja**: cada movimiento proyectado por fecha (contacto, concepto, ingreso, egreso y saldo acumulado, con el saldo negativo en rojo y los vencidos marcados), filtrable por estado y copiable como imagen.
- Los indicadores de la parte superior se calculan sobre los **últimos 90 días**: **Cobranza (DSO)** = días que tarda en promedio en cobrarse una venta; **Pago (DPO)** = días que tardás en pagar una compra; **Stock (DIO)** = días que la mercadería promedio queda en depósito antes de venderse; y **Ciclo de caja** = DIO + DSO − DPO (los días que tu dinero queda inmovilizado entre pagar y cobrar). Cada tarjeta muestra además la **rotación** del rubro (cuántas veces gira en el período) y el saldo promedio usado.

## Producción

Recetas con insumos por coeficiente y etapas encadenadas, pedidos que explotan insumos, y órdenes de producción con consumo real por lote. El **requerimiento** es el documento que pide producir un modelo: su ficha compara lo requerido contra lo pendiente por variante, con código y producto en columnas separadas y el PDF trae ese detalle más los insumos con su código, para entregar en el taller o en compras. Al cargarlo, las cantidades por variante se ajustan con los botones −/+ de la columna Acciones o con las flechas ↑/↓ del teclado (suben y bajan el valor, sin cambiar de fila); esas flechas funcionan igual en cualquier cantidad o importe editable de una grilla. La tabla **Detalle vs Pendiente** de la ficha se puede copiar como imagen o como texto con los botones sobre la tabla, para compartirla por WhatsApp o pegarla en otra planilla.
- **Seguimiento de producción** (Producción → Seguimiento): centros de trabajo con su capacidad diaria y la carga contra capacidad, cumplimiento y calidad de fábricas, flujo por etapa con lead times por proveedor, producción mensual por fábrica y rendimiento del personal. Antes vivía dentro de Abastecimiento; esa pantalla conserva solo lo de compras (requerimientos consolidados, por etapa y reposición por stock mínimo).

![Órdenes de producción con su estado y avance por etapas.](assets/manual/ordenes.png)

- Definí la receta una vez: insumos, coeficientes y etapas con su taller y costo por unidad.
- El pedido genera la orden y su cronograma de etapas, con la tarifa del taller congelada al iniciar. Desde su ficha podés **repartir el pendiente entre varias órdenes chicas** (botón «Repartir en órdenes»): cada tarea se lleva una cantidad por variante, su taller y su lote (por defecto el código de la orden, con sufijo si hay reparto), y al ingresar el producto terminado el stock entra agrupado por ese lote. El modal muestra las variantes en columnas (solo el valor del atributo, ej. el talle) y las tareas en filas, con los totales por columna al pie. El requerimiento es el plan maestro y nunca lleva sufijo: el sufijo es del código de cada orden. El máximo por tarea que sugiere el modal es orientativo: ajustalo según la capacidad diaria del centro de trabajo de cada taller. Cada etapa de la receta declara su centro de trabajo (sector interno o taller) y ese centro viaja como foto a la orden: la carga de cada centro se calcula desde esa asignación, y una etapa interna sin centro queda visible como sin asignar en vez de imputarse a otro sector. Al generar requerimientos desde la curva podés partir cada modelo en lotes de un máximo de pares (con vista previa); al lanzar el primer lote, la compra automática suma lo que necesitan los lotes hermanos y los marca como comprados, sin duplicar. Los códigos llevan el año (`REQ-2026-000001`, `OP-2026-00001`) y las órdenes repartidas comparten el número con sufijo de tarea (`-A`, `-B`). El avance del requerimiento se deriva de lo que ingresaron sus órdenes (En Producción → Entrega Parcial → Entregado): no hay un registro de entregas aparte, el ingreso de cada orden es la fuente del pendiente.
- Al asignar un taller a una etapa (al crear la orden o al reasignarla), el sistema le genera su enlace al portal de trabajo y emite el aviso para que llegue por tópicos de Conversaciones, Slack, webhooks o correo automático (con el enlace incluido, si activás un envío con plantilla para ese evento).
- Desde la ficha de un **presupuesto** podés **generar los requerimientos de la curva** (un borrador por modelo, con su lista de insumos) indicando fecha, fecha estimada de entrega y taller por defecto.
- La solapa **Insumos a Comprar** muestra, por insumo, el requerido exacto, el stock disponible en el depósito central y lo que falta; «Lote de compra» es la cantidad en la presentación del proveedor sin descontar stock. Marcar un insumo como **Comprado** (ya encargado por fuera del sistema) evita que al lanzar la orden se le genere la orden de compra automática por el faltante. Si un insumo no tiene proveedor asignado, al lanzar nace una orden de compra en borrador con «Proveedor a definir»: hay que asignarle el proveedor real en su ficha antes de poder enviarla. La lista viene ordenada por etapa de la receta: cada insumo figura en la etapa que lo consume, con su tilde Comprado por etapa. Tildando líneas podés copiarlas como texto o imagen (nombre, requerido con unidad, precio y subtotal), exportarlas en CSV, y elegir qué columnas mostrar con el botón **Columnas** (el orden y la visibilidad se recuerdan por tabla).
- La solapa **Insumos** de la orden permite tildar líneas para copiarlas como texto o imagen (producto, requerido con unidad, proveedor y stock actual), exportarlas en CSV y elegir qué columnas mostrar desde el ícono del encabezado.
- El facón sale con remito de insumos al taller, se consume lo enviado y se recepciona con control de cantidad presentada, rechazada y merma.
- El taller ve solo lo suyo en **Mi taller** o por el enlace externo, sin usuario.
- El cronograma de abastecimiento cruza faltantes, plazos de entrega y stock mínimo para sugerir compras.

## Proyectos

Planificación del trabajo por proyecto: tablero Kanban, cronograma Gantt, documentos y registro de horas, todo en la misma ficha.

![Listado de proyectos con avance, tareas atrasadas y horas reales contra estimadas.](assets/manual/proyectos.png)

- Las tareas se ven en lista, **Kanban** o **Gantt**, con subtareas, dependencias, **etiquetas** filtrables y un **checklist liviano** dentro de cada tarea.
- El proyecto admite **miembros con rol** (responsable, colaborador u observador) y el filtro «Mis proyectos» muestra solo los propios.
- Los **hitos** pueden ser también **sprints** con fecha de inicio y avance propio.
- El **timer en vivo** de una tarea registra los minutos al detenerlo; las horas facturables se convierten en venta con tarifa manual o de convenio.
- Los documentos aceptan **importar y exportar Markdown** (.md), y los contratos y recibos se firman electrónicamente.
- **Presupuesto vs. real**: con el **centro de costo** cargado en la ficha, el resumen «Presupuesto vs. real» compara lo presupuestado por ese centro contra lo asentado en Contabilidad con el mismo centro, en el rango de fechas del proyecto.
- **Plantillas de proyecto**: una estructura tipo (hitos con sus tareas y documentos base, con fechas relativas al inicio) se instancia en un clic desde un proyecto nuevo; todo nace editable.
- **Tareas que se repiten**: una tarea con recurrencia diaria, semanal o mensual crea sola su próxima ocurrencia al completarse (con el checklist limpio); limpiar la recurrencia pausa la serie.
- **Resumen automático**: como tipo de envío programado, el proyecto puede mandar por correo su avance, los vencimientos de las próximas semanas y el presupuesto vs. real, con la frecuencia que elijas.

## Tesorería

Cuentas, cobros, pagos, cheques, conciliación bancaria y proyección de flujo de caja. Cada cuenta muestra su subcuenta del plan contable, que es su código visible en listados y selectores.

![Cuentas de tesorería con saldo actual conciliado por partida doble.](assets/manual/tesoreria.png)

- Creá cobros y pagos eligiendo cuenta, método y, para cheques, los datos del cheque: sin número y vencimiento no se imputa contra el banco.
- Las transferencias entre cuentas propias se registran como movimientos internos y quedan conciliadas.
- En Conciliación, el sistema sugiere contrapartidas por monto, fecha y texto, con opción de conciliación parcial.
- La cartera muestra saldos por contacto con antigüedad y promesas de pago. Abajo, **Cobranza automática**: recordatorios escalonados (primer aviso, segundo aviso, aviso final) a clientes con deuda vencida, por SMS y/o email según los interruptores de Proveedores transaccionales — una promesa de pago vigente los pausa y cada gestión queda registrada. Corren solos a diario o con el botón «Enviar recordatorios ahora».
- **Pagos sin proveedor (gastos operativos)**: en *Nuevo Pago* dejá “Proveedor / Taller” vacío y elegí la **cuenta contable de gasto**; el centro de costo (con sugerencias de los ya usados) alimenta el presupuesto por centro de costo. La categoría se autocompleta desde la cuenta elegida.
- **VEP de impuestos**: en el mismo formulario, la sección de VEP guarda **número de volante, período (AAAA-MM) y jurisdicción** (útil para IIBB de Convenio Multilateral, provinciales y tasas municipales: un pago por jurisdicción). Para depositar retenciones ya devengadas elegí la **cuenta pasiva a cancelar** (ej. Retenciones y Percepciones a Depositar) en vez de una de gasto. En el **monotributo** podés desglosar impuesto integrado, jubilación y obra social: si cargás los tres montos, deben sumar el total del VEP. El sistema registra el volante generado en ARCA/banco; no lo genera por vos.

## Herramientas crediticias

Cheques, préstamos y carpeta bancaria dentro de Tesorería, con vencimientos visibles en el Calendario unificado y en el flujo de caja proyectado.

![Préstamos tomados con sus cuotas y carpetas de crédito sobre expedientes.](assets/manual/prestamos.png)

- Los cheques **en cartera** y **emitidos** (incluidos eCheqs) vencen en el Calendario y alimentan el flujo proyectado.
- Al crear un **préstamo** (acreedor, capital, interés, cantidad de cuotas y primera cuota) el sistema genera las **cuotas mensuales** automáticamente: la última absorbe el redondeo.
- Cada cuota se marca pagada desde la ficha del préstamo; las pendientes aparecen en el Calendario y como egresos del flujo. Al pagar la última, el préstamo queda cancelado.
- La **carpeta de crédito** se arma sobre un expediente: checklist bancario (balance, estado de resultados, libro IVA, flujo de caja, estatuto y constancias) e impresión de la carátula en PDF.

## Contabilidad

Partida doble completa: los documentos operativos generan sus asientos solos y los movimientos manuales se cargan contra el plan de cuentas. **Para el cierre mensual paso a paso y qué exportar, ver [Para contadores](CONTADORES.md).**

![Libro Diario: asientos automáticos de ventas, compras, caja y banco, y asientos manuales del diario general.](assets/manual/contabilidad.png)

- Cada venta, compra, cobro y pago confirmado genera su asiento con las cuentas que correspondan; nada se duplica en planillas.
- El Mayor por cuenta muestra el corrido completo, y el Balance de sumas y saldos resume el período con centros de costo.
- Las cuentas de tesorería imputan contra su subcuenta propia: el código del plan es el código visible en listados y selectores.
- Los cierres mensuales y de ejercicio bloquean la carga en períodos ya cerrados.
- Un asiento confirmado no se edita ni se borra: para corregirlo se lo revierte con un contra-asiento, y el libro guarda una cadena de control que permite detectar cualquier manipulación posterior.
- El libro diario se puede exportar en texto plano (un asiento por bloque, con totales que cuadran contra el Mayor) para auditarlo fuera del sistema.
- Al cerrar un ejercicio, el saldo de apertura del siguiente es exactamente el cierre anterior: el sistema lo verifica solo y avisa en la salud operativa si algo no cuadra (asientos descuadrados, movimientos en períodos cerrados o saldos que no cumplen las condiciones configuradas).
- **Recurrentes y Presupuestos** (menú Configuración): las **plantillas recurrentes** generan solas el borrador del asiento cada mes el día indicado (alquiler, servicios, sueldos) para revisar y confirmar en el Libro Diario (botón Confirmar en la fila del borrador); al guardarlas también alimentan la proyección del flujo de caja. Si activás **pago automático** en la plantilla (con su cuenta de tesorería de origen), al confirmar se crea el pago solo cancelando la cuenta por pagar que acredita el asiento — las líneas deben acreditar esa cuenta por pagar. Los **presupuestos por centro de costo** se comparan contra el real devengado (incluye los pagos directos con centro de costo) mostrando la desviación del período; con un umbral de alerta cargado (ej. 20%), las filas que lo superan se marcan y el estado operativo avisa solo.
- La solapa **Retenciones sufridas** lista, por impuesto, las percepciones sufridas en compras y retenciones sufridas en ventas del período, con régimen y jurisdicción: es el insumo computable para tus liquidaciones. Los anticipos de Ganancias se cargan como VEP contra la cuenta *Anticipos de Ganancias* de la plantilla Responsable Inscripto.
- **Activos fijos (Bienes de Uso)**: la amortización mensual corre sola —el worker amortiza el mes anterior y al cerrar un mes se deprecia antes de cerrar, una sola vez por bien y período—. La **baja por venta** (precio + cliente comprador en el modal de baja) genera el comprobante de venta asociado y asienta el resultado contra el valor neto contable; el cobro se registra luego en Tesorería. El botón de **revalúo** lleva el valor neto al monto indicado con un asiento nuevo (a la Reserva por Revalúo si sube, a resultado si baja), sin tocar la historia ya contabilizada: la constancia queda en la ficha del bien.
- **Estados contables (en Cierres)**: el **Estado de Flujo de Efectivo** (método directo: entradas y salidas operativas, de inversión y de financiación, con conciliación contra caja y bancos) y el **Estado de Cambios en el Patrimonio** del período elegido, sobre el mismo libro. En la misma pantalla, el **Calendario Fiscal**: cargás los vencimientos del año por impuesto y terminación de CUIT y el sistema avisa en el estado operativo los que vencen en los próximos 7 días.

![Recurrentes y Presupuestos: plantillas con generación de borradores, presupuesto por centro de costo y retenciones sufridas.](assets/manual/contabilidad-planificacion.png)

## Nómina

Legajos, liquidaciones y licencias con el convenio CCT como fuente única de escalas y categorías.

![Padrón de empleados: legajo automático, CUIL, sector, CBU y cuenta de sueldos.](assets/manual/empleados.png)

- El alta de empleado crea solo su contacto persona y lo vincula al legajo: el empleado es también un contacto del padrón único.
- Cada legajo guarda convenio y categoría CCT; el básico se valida contra la escala vigente a la fecha de ingreso.
- La liquidación reúne conceptos remunerativos y no remunerativos, descuentos y contribuciones, y al confirmarse genera el recibo en PDF y el asiento.

## Kiosco de fichaje y control horario

Reloj de planta sin sesión: en una tablet o PC se abre la pantalla de fichaje y cada operario registra su entrada o salida con legajo o CUIL + PIN personal.

![Pantalla pública de fichaje: identificador, PIN, tipo de movimiento y teclado numérico.](assets/manual/fichaje.png)

- En la **ficha del empleado** se cargan el **PIN** (se guarda hasheado, nunca visible), la **hora de entrada esperada** y la **tolerancia** en minutos.
- En `/fichaje` el operario ingresa legajo o CUIL + PIN y elige entrada, salida o pausa. El empleado dado de baja no puede fichar.
- Quien trabaja con usuario del sistema también puede fichar desde el botón de la barra superior o desde Mi Portal. Opcionalmente, en Parámetros técnicos → Recursos humanos se puede activar que el inicio de sesión registre la entrada automáticamente: ficha solo si todavía no hay una jornada abierta (nunca duplica una entrada de kiosco o botón) y queda registrada con origen «inicio de sesión»; la salida y las pausas siempre se marcan a mano.
- El **reporte de control horario** (PDF o CSV, desde la solapa Fichajes del legajo) muestra primera entrada, última salida, pausas, horas trabajadas y **llegadas tarde** contra la hora esperada más la tolerancia.

## Contactos

Clientes, proveedores y talleres en un solo padrón. Un mismo contacto puede cumplir más de un rol; las marcas se cargan en su ficha.

![Padrón de contactos con rol, documento y saldos.](assets/manual/contactos.png)

- La ficha reúne identificación, domicilio, facturación, datos bancarios y roles.
- Desde la ficha se comparten los enlaces del portal: documento puntual, portal completo del contacto y, para talleres, el enlace de trabajo.
- La cuenta corriente del contacto se imprime en PDF desde su ficha.

## Correo

Plantillas con variables, firmas, envío SMTP a contactos o emails sueltos, adjuntos del servidor o nuevos, y registro completo de envíos con reintentos.

![Pantalla de correo con plantillas, firmas y registro de envíos.](assets/manual/correo.png)

- Creá plantillas con variables como `{{contacto.nombre}}` y una firma predeterminada por empresa.
- El botón **+ Nuevo correo** abre la composición en pantalla completa: se puede guardar como borrador y enviar más tarde desde la solapa Borradores.
- Si un envío falla, queda registrado con sus adjuntos y se reintenta con retroceso programado, manual o desde la propia pantalla.
- Los documentos se adjuntan generados al vuelo, sin guardarlos antes como archivo.

## Mi portal

El espacio del contacto autenticado: solo se accede con el permiso portal.acceder y todo se acota al contacto vinculado a tu usuario.

![Mi portal con documentos, datos propios, cuenta corriente, archivos, proyectos y tareas.](assets/manual/mi-portal.png)

- **Mis documentos**: ventas, compras, trabajos, cobros, pagos y operaciones del contacto, cada uno con su PDF. Las URLs usan el número visible del comprobante, no el id interno.
- **Editar mis datos**: la misma ficha de contactos, con los datos bancarios en su sección. Lo fiscal —CUIT y condición IVA— no se toca desde acá.
- **Cuenta corriente**: el estado de cuenta como cliente y como proveedor, con descarga en PDF.
- **Mis archivos**: los adjuntos de tu ficha, tus carpetas y expedientes y tus proyectos, con subida, renombre y borrado. La búsqueda encuentra también **por contenido** (el texto de PDFs y documentos se extrae solo, sin OCR), cada archivo guarda su **historial de versiones** al reemplazarse (con descarga y restauración), y se puede organizar con **favoritos y etiquetas** y compartir con un **link que vence** y cuenta accesos.
- **Mis proyectos y Mis tareas**: lo asignado a tu contacto, y las tareas se gestionan en pantalla propia.
- Si además sos empleado, aparecen tu **legajo** con convenio y categoría CCT, tus **liquidaciones** con el recibo en PDF y la solicitud de **licencias** —vacaciones, ausencias justificadas, médicas o permisos— que nace pendiente de aprobación de RRHH.

> Sin cuenta, un cliente igual puede ver un documento o todo su portal con el enlace por token que se comparte desde la ficha del documento o del contacto. No expone ninguna navegación interna.

## Canales de venta

WooCommerce, Mercado Libre y Mercado Pago se operan desde el módulo Canales Online, con analítica, pedidos, publicaciones y configuración por canal.

![WooCommerce: analítica de facturación, pedidos, productos vinculados, cupones y envíos.](assets/manual/woocommerce.png)

- Configurá cada canal en su solapa Configuración: URL de la tienda o cuenta, credenciales y mapeos de precio, stock y cobros. Las claves quedan guardadas en la base, nunca en archivos sueltos.
- Publicá y vinculá productos: cada publicación de la tienda se vincula a un producto del ERP por tienda, así el mismo producto puede tener publicaciones distintas en cada canal y tienda.
- Los pedidos pagos entran solos con su cliente, y se convierten en venta y cobro. El stock se publica con debounce y el backorder respeta la configuración del producto. En los listados de pedidos/órdenes, la columna de facturación distingue **Facturada** de **Sin facturar** (con su estado de entrega), y la píldora «Sin facturar» filtra solo los pendientes — distinto del estado de sincronización del espejo.
- **Detalle del pedido:** el botón de detalle abre la ficha completa del pedido en su propia página (`/woo/pedidos/:id`): resumen con enlace a la venta y el cobro, cambio de estado con sus acciones, ítems con su vínculo, notas de WooCommerce y los metadatos técnicos colapsados al pie. La URL identifica el pedido dentro de la base y la empresa de tu sesión, igual que las demás fichas del sistema.
- **Categorías de WooCommerce:** se importan como espejo propio (con jerarquía y conteo de productos) desde la solapa Envíos y Pagos → Categorías WooCommerce, y cada una se puede **mapear a una categoría del ERP**. Ese mapeo alimenta todo: el filtro por categoría ERP en la analítica y en el asistente de curva de producción, la búsqueda y el filtro por categoría en Productos WooCommerce, y la categoría con la que nace la plantilla al importar un producto nuevo desde la tienda (sin mapeo, se usa el nombre de la categoría Woo). Las categorías de cada producto quedan normalizadas en su ficha de espejo, no solo en datos crudos.
- **Analítica de productos y curva de producción:** en la solapa Analítica, el Top de Productos y Variantes se puede filtrar por búsqueda (SKU o nombre) y por **categoría de WooCommerce** —esos filtros acotan el ranking y el asistente, sin cambiar los KPIs del período—. Debajo, el **asistente de curva de producción** es solo un informe: muestra por variante vinculada las unidades vendidas en los últimos 30, 60, 90 y 180 días, la velocidad diaria de la ventana que elijas, el stock disponible y en camino, y una cantidad sugerida para cubrir los días de cobertura que indiques (descuenta disponible y en camino). No crea requerimientos: sirve para decidir si conviene cargar una curva en Producción, y se exporta a CSV. Métodos de envío, Provincias y Cupones usados van cada uno en su propia tarjeta.

**Reserva al ingresar:** con la opción activa en la tienda, un pedido que todavía no se puede facturar (por ejemplo, pago pendiente) reserva el stock del depósito apenas entra, sin crear la venta: se ve con la insignia «Reservado» y se libera sola al facturar o cancelar (o a mano desde el detalle con «Liberar reserva»).

**Crear la venta revisando antes:** el botón «Crear venta…» del detalle abre una revisión corta (entrega inmediata o venta en Presupuesto, cobro y su cuenta, depósito de entrega) y recién ahí crea. Desde la grilla, la acción «Crear ventas de la selección» factura varios pedidos elegidos y reporta los omitidos uno por uno. Si una venta se anula, «Marcar no facturado» desvincula el pedido para volver a facturarlo.

**Pedidos de venta internos:** en el menú Comprobantes está «Pedidos de venta», para cargar pedidos a mano (cliente, depósito, etiqueta y líneas). Al crear, el stock queda reservado. Desde el detalle se genera el **remito** (parcial o total, mueve el stock) y la **facturación** parcial por línea —sin entrega inmediata el stock sale por el remito; con entrega inmediata sale por la venta—, además de duplicar, cerrar/reabrir, anular y armar el mail al cliente. Cuando todo está facturado y remitido, el pedido se cierra solo.

![Pedidos de venta internos: lista con estado, pendientes de facturar/remitir y total, y detalle con remito y facturación parcial por línea.](assets/manual/pedidos-venta.png)

**Una tienda WooCommerce para varias empresas:** si dos empresas venden en la misma tienda, se crea **una** tienda global (Configuración de WooCommerce → agrupar/migrar) y cada empresa conserva su perfil con sus métodos de pago: la ingesta es única, cada pedido se despacha a la empresa dueña de su método y factura con su CUIT, y solo un perfil publica el stock y los precios en la tienda. Los pedidos anteriores a la fecha de corte quedan como histórico (sin venta); con el botón **Crear ventas históricas** en el listado de pedidos/órdenes se crean en lote las que están en estado facturable (con vista previa y reporte de omitidas — cancelados, mock o sin datos crudos no se convierten), sin emitir comprobantes fiscales en lote: la factura de cada venta se genera desde Ventas como siempre.
- **Un mismo cliente en varios canales no se duplica**: al importar, el cliente se reconoce por su documento o su correo aunque en cada canal tenga otro identificador.
- **WooCommerce — documento del cliente**: en *Avanzado* configurás qué campos de tu tienda traen el documento y su tipo. Los **dígitos mandan**: 11 dígitos es CUIT/CUIL y 7-8 dígitos es DNI (siempre Consumidor Final), declare lo que declare el tipo. Si activás **“Validar CUIT en padrón ARCA”** (requiere la relación de Constancia de Inscripción en ARCA), la condición frente al IVA se contrasta con el padrón oficial; si el servicio no responde, el pedido igual entra con lo declarado. Solo los estados **Procesando, Completado, En espera y Pendiente de pago** pueden crear venta/factura: un pedido cancelado, reembolsado, fallido, en papelera o borrador se guarda como pendiente sin facturar. Además, en la configuración de la tienda podés limitar los **métodos de pago que factura esa tienda** (ids de gateway separados por coma, ej. `bacs, mercadopago`; vacío = todos): el resto queda pendiente con el motivo. Así, dos empresas vendiendo en la misma tienda facturan cada una lo suyo (transferencias una, checkout la otra), cada una con su punto de venta.
- En Mercado Pago, cada pago se concilia contra su venta o su orden de WooCommerce y las comisiones quedan clasificadas por rubro contable.
- Con una dirección pública (HTTPS), los tres canales pueden avisar en el acto: Mercado Pago notifica cada pago del link de cobro, Mercado Libre anticipa pedidos y preguntas, y WooCommerce avisa cada pedido creado o actualizado. Los avisos llegan firmados y se validan antes de procesarse; la sincronización periódica sigue corriendo como respaldo por si un aviso se pierde.

## Catálogo público y rutas de stock

Dos piezas cortas: la tienda pública por enlace y los movimientos automáticos entre depósitos.

![Catálogo público por slug: productos publicados, sin costo ni stock exacto, con pedido de presupuesto.](assets/manual/catalogo.png)

- El **catálogo público** se comparte como `/catalogo/<tu-tienda>`: muestra solo los productos marcados como publicados, nunca el costo ni el stock exacto, y el pedido crea un presupuesto en tu empresa.
- Las **rutas de stock push/pull** (en Inventario) mueven mercadería entre ubicaciones según reglas: aceptación automática o manual, control de calidad (QC) que nunca auto-confirma, reposición por stock mínimo y ventana horaria, siempre con guarda anti-bucle.

## Conversaciones

Mensajería interna del equipo: mensajes directos, canales, notas para mí y un bot de consultas rápidas. Cada persona ve solo lo que le toca: directos entre los dos participantes y canales donde es miembro.

![Conversaciones con canales, directos, bot y notas para mí.](assets/manual/conversaciones.png)

- **Rutas directas**: `/mensajes/<usuario>` abre el directo con esa persona, `/mensajes/me` abre tus notas, `/mensajes/bot` abre el bot, `/mensajes/canal/<id>` un canal y `/mensajes/<id>` el canal con ese número. Al moverte, la dirección se actualiza sola para compartirla.
- **Notas para mí**: tu espacio fijo arriba de las conversaciones, sin notificaciones hacia vos mismo, ideal para escribirte cosas y recordatorios.
- **Canales**: la empresa siempre tiene los canales **principal** y **avisos** para todos, y podés crear los tuyos con integrantes. Desde la información del canal se edita nombre y descripción, se transfiere la propiedad y se sale del canal; solo el creador puede quitar a otros integrantes.
- **Al escribir**: Enter envía y Ctrl+Enter hace línea nueva por defecto para todos —invertible en Preferencias—; ↑ con la caja vacía edita tu último mensaje. Los botones hacen una sola cosa cada uno: emojis, adjuntar, respuestas rápidas, encuesta y programar; el micrófono ocupa el lugar de Enviar sin texto y el avión de papel solo aparece cuando hay contenido. El botón **Aa** despliega una mini-barra de formato (negrita, cursiva, tachado, código, cita, lista y enlace) que se aplica sobre el texto seleccionado sin perderlo; el mismo formato está al editar un mensaje.
- **Borradores**: lo que escribís en un chat se guarda solo aunque cambies de conversación y vuelve cuando regresás; al enviar, se borra.
- **IA en el hilo** (si la IA del bot está activada): en el encabezado de la conversación, **Resumir** muestra una síntesis de los últimos mensajes y **Sugerir respuesta** precarga un borrador editable en el composer — nunca se envía nada solo, y la IA solo recibe los últimos 50 mensajes (sin adjuntos).
- **Respuestas rápidas y comandos**: el botón del rayito ⚡ abre solo tus **respuestas rápidas** (guardadas por usuario, también aparecen al tipear `/`). Los comandos del composer son `/canal`, `/buscar`, `/ir`, `/tarea`, `/llamar`, `/video`, `/estado` e `/ia`, y se ven todos en el mismo menú al tipear `/`. Escribir `/ayuda` no envía nada: abre ese menú de comandos. Con `/tarea <título> @<usuario>` creás una tarea asignada a esa persona desde cualquier conversación; sin `@` queda para vos. El bot no crea tareas, solo las lista.
- **Vagnora Bot**: por directo responde `stock <término>`, `ventas`, `caja`, `compras`, `resumen`, `vencimientos`, `stock bajo`, `casos`, `tareas`, `en linea`, `hora` y `ayuda` —en su DM también funcionan con barra (`/stock …`, `/resumen`, `/grafico flujo`…), y el desplegable los sugiere al tipear `/`—. Cada comando pide el mismo permiso que su pantalla: sin permiso, el bot lo avisa en vez de mostrar el dato. Con `reporte <nombre>` y `tablero <nombre>` ejecuta informes guardados (Reportes a medida / Tableros) y contesta con el resumen y el gráfico. Si la IA del bot está activada (ver «IA del bot» en Integraciones), `ia <pregunta>` responde en lenguaje natural consultando herramientas de solo lectura —stock, ventas del período, saldo de caja, vencimientos, órdenes activas, resumen de hoy— siempre con tu permiso y solo con los datos que devuelve la consulta. Además, en un canal responde comandos escritos al principio del mensaje con `@vagnora.bot` —por ejemplo una búsqueda, la agenda o el gráfico de flujo— y contesta en el mismo canal. Avisa las cuotas de suscripciones en el canal del sistema y te manda los recordatorios vencidos.
- **En cada mensaje**: responder citado —tocar la cita salta al mensaje original—, reaccionar con el botón de emoji al pasar el mouse, fijar, recordarme en un menú rápido con atajos de tiempo, copiar, reenviar a contactos o canales eligiendo destino, y selección múltiple para copiar, reenviar o eliminar en bloque. Editar solo dentro de la hora de enviado, con historial; lo eliminado va a la Papelera y se puede restaurar. El mismo menú se abre con clic derecho en cualquier parte de la fila del mensaje, y Escape cierra los menús y limpia la selección. La flecha redonda centrada en el hilo baja al último mensaje cuando estás leyendo arriba.
- **Vistos y conteos**: el hilo agrupa por día con separadores —Hoy, Ayer, el día de semana reciente o la fecha—; cada mensaje muestra su hora con sombra para leerse sobre cualquier fondo y, en los tuyos, si fue visto y a qué hora se editó cuando aplica. El lateral indica el total de mensajes de cada conversación. La Papelera guarda tus eliminados con botón de restaurar.
- **Buscador por conversación**: la lupa del encabezado busca dentro del hilo con sintaxis `desde:`, `hasta:`, `de:` y `tipo:` —texto, imagen, audio, documento o enlace— combinables con texto libre. El buscador global acepta la misma sintaxis.
- **Buscar en todo**: la caja “Buscar mensajes en todo…” de la lista busca en el cuerpo de los mensajes de todas tus conversaciones al tipear (mínimo 2 caracteres); Enter busca al instante y la ✕ vuelve a la lista. Cada resultado abre la conversación en ese mensaje.
- **Campana de la barra superior**: abre un menú flotante de notificaciones sin salir de la pantalla donde estás, con filtros Todas, No leídas y Leídas, botón × para descartar cada aviso, «Marcar todas como leídas» y acceso a la bandeja completa. El contador cuenta notificaciones sin leer. Al tocar una, se marca leída y navega a su conversación.
- **Solapas**: Bandeja de entradas —con filtros Todas, Menciones, Llamadas, Recordatorios y Directos; si te mencionan a vos o a `@todos`, el mensaje queda destacado y la mención resaltada; el clic navega al contexto—, Papelera, Programados —con cancelación— y Preferencias. Las tres pantallas comparten el mismo estilo de títulos, descripciones y filas.
- **Preferencias**: avisos por correo y por menciones, vista previa de enlaces, Enter envía, marcado como leído automático al abrir —apagado deja el botón «Marcar como leído» en el encabezado—, avisos de escritorio y sonido, mostrar hora y vistos, fondo del chat —Ninguno, Trama por defecto, Rayas, Cuadros, Lunares, Olas, Rombos, Color o Imagen; el color de la paleta se combina con el patrón elegido, y la imagen subida se oscurece con el control de opacidad— y **Tópicos del sistema**: suscripción a eventos —venta confirmada, cierre de caja, error de respaldo, error de emisión fiscal, pago en revisión, caso cerrado y más— con destino a tu directo del bot o a un canal elegido.
- **Multimedia**: los videos de YouTube muestran primero su miniatura y reproducen al hacer clic; si el video no permite embeber, queda como tarjeta enlazada. Las vistas previas de enlaces se cargan en segundo plano y muestran imagen grande, título, descripción y dominio, también al escribir. Tocá cualquier imagen o video para abrir el visor a pantalla completa, con navegación entre los medios de la conversación, descarga y guardado como sticker. La información de la conversación incluye la galería de adjuntos.
- **Stickers**: cada usuario guarda los suyos —no se comparten— comprimidos a 512 px. Se crean desde una imagen, se guardan desde cualquier imagen recibida y se envían desde el panel de emojis.
- **Presencia y mi información**: tu estado —Disponible, Ocupado, Ausente— se elige en la barra inferior. El comando `/estado <texto>` (ej. `/estado hola, como va`) cambia tu **texto libre de presencia** (máx. 60 caracteres; `/estado` solo lo limpia), que se ve junto a tu etiqueta en la lista, el encabezado y tu ficha —no cambia el selector de presencia—. El punto verde indica una conexión abierta ahora mismo en Conversaciones (se actualiza al entrar y salir, sin esperar); quien no tiene la pantalla abierta figura «No disponible», conservando su última conexión como dato informativo. Tocando tu avatar ves tu ficha: usuario, correo, empresa, grupo, rol y última conexión. El comando `en linea` del bot usa la misma conexión en vivo.
- **Llamadas y reuniones**: voz y video 1 a 1 desde el encabezado, en un panel flotante sobre el chat con temporizador —podés seguir conversando mientras—, controles de micrófono, cámara y compartir pantalla, y registro de cada llamada en la información de la conversación. En los canales, los botones de voz y video inician una **reunión grupal nativa** entre los miembros conectados —los demás reciben la invitación en el momento—; todo es WebRTC dentro del propio sistema, sin servicios externos. El servidor TURN propio se configura por variables de entorno (`TURN_URLS`, `TURN_USERNAME`, `TURN_CREDENTIAL`; ver `.env.example`).
- Los mensajes y adjuntos quedan guardados en el servidor de tu empresa: no hay cifrado de punta a punta, el acceso directo nunca pide permisos de ubicación, cámara o micrófono solo se solicitan al grabar o llamar.

## Importación y exportación

Desde **Integraciones → Importación y Exportación** cargás catálogos completos —contactos, productos, recetas, categorías, variantes y plan de cuentas— en CSV, XLSX o JSON, y descargás plantillas y respaldos de la estructura elegida.

- **Previsualizar y simular**: antes de importar, el botón corre una simulación sin guardar nada y muestra en la misma pantalla el resumen —cuántas filas crearían, actualizarían u omitirían y cuántas dan error—, las columnas detectadas, las que faltan de la plantilla, las obligatorias ausentes y las no reconocidas, que se ignoran.
- **Errores por fila**: la tabla de muestra marca en cada fila el motivo del error, y debajo queda la lista completa para corregir el archivo y volver a previsualizar.
- **Valores por defecto**: elegís una columna y un valor —por ejemplo, `condicion_iva = Consumidor Final`— y se aplica a las celdas vacías o faltantes al previsualizar y al importar. Se pueden cargar varios y quitarlos con la ×.
- **Importar**: recién ahí se guarda todo, en forma atómica: si una fila falla, no entra nada. El resultado se muestra como resumen legible con los errores, no como texto técnico.

## Legal y societario

En **Legal** llevás las sociedades, los expedientes (juicios, concursos, quiebras y administrativos) con sus movimientos y vencimientos, y los documentos cifrados en la bóveda (estatutos, actas, contratos y presentaciones, con acceso privado por usuario o grupo). También están los domicilios fiscales electrónicos (con revisión periódica), las intimaciones con su plazo y descargo, y los planes de pago con sus cuotas.

![Legal: sociedades, expedientes, documentos cifrados, DFE e intimaciones, con las pestañas societaria, de comunicaciones y de concursos.](assets/manual/legal.png)

- **Societario y libros**: por sociedad cargás el libro de participaciones (acciones o cuotas, con el % de capital siempre actualizado y los movimientos —emisión, transferencia entre titulares, prenda o embargo— asentados con fecha e instrumento), los borradores legales generados desde plantilla con los datos de la sociedad y los socios ya cargados (se aprueban antes de asentarse), y los libros societarios (actas de asamblea, de directorio y de sindicatura) con folio correlativo: lo asentado no se borra, solo se anula con fundamento y el folio se conserva. Los datos de rúbrica del registro se anotan en cada libro.
- **Comunicaciones**: registro de comunicaciones a socios y de publicaciones/registrales (edictos, convocatorias, trámites ante el registro) con canal, destinatarios, fecha límite y constancia; las vencidas aparecen alertadas. El sistema registra y avisa; no publica por vos.
- **Concursos y actuaciones**: en un expediente de concurso o quiebra cargás el detalle concursal (juzgado, síndico, fechas de edictos, verificación y exclusividad) y tus créditos verificados con su estado; y en actuaciones registrás peritos, inspecciones y sindicatura con plazo, informe y honorarios.

## Configuración

Datos de la empresa, facturación electrónica, comprobantes y secuencias, correo saliente y aplicaciones activas.

![Configuración de empresa con sus solapas de datos fiscales, correo y numeración.](assets/manual/configuracion.png)

- Los certificados de ARCA y la llave privada viven en el servidor: trabajando en local o por VPN no hay exposición pública de ese material.
- La numeración interna sale de la tabla de secuencias, re-sincronizada contra ARCA al emitir cada comprobante fiscal.
- El correo saliente se configura acá: servidor SMTP, remitente y prueba de envío.
- **Reportes a medida y envíos programados**: en la solapa **Reportes a medida** armás consultas sobre ventas, compras o stock (columnas, filtros, una o dos agrupaciones y agregados, sin escribir SQL), las guardás y las exportás en CSV o PDF. En **Tableros e informes** componés pantallas con esos reportes y, abajo, programás envíos por correo —el resumen del dueño (ventas, caja, cheques por vencer, stock crítico y pendientes), un tablero o un reporte— en horario y frecuencia diaria, semanal o mensual; cada envío queda registrado en Correo y, sin SMTP configurado, queda asentado con el motivo.
- En Parámetros técnicos → Formatos numéricos elegís el formato de fecha de todo el sistema —`dd/mm/aaaa` o `dd/mm/aa`— junto a los decimales de montos, cantidades y porcentajes.
- En el mismo grupo se define el **formato de hora** —24 horas por defecto, o 12 horas con a. m. y p. m.— y la **zona horaria** —Buenos Aires por defecto—. Los selectores de fecha y hora de todo el sistema muestran y guardan la hora en esa zona, con el formato elegido.
- En el mismo grupo se define el **tamaño máximo de adjuntos** en MB (1 a 100, por defecto 10): aplica en Conversaciones, en los adjuntos de cada registro, en Mis archivos, en el correo saliente y en las imágenes de los editores.
- En el grupo **Recursos humanos** de Parámetros técnicos se activa el fichaje automático de entrada al iniciar sesión (apagado por defecto).
- La lista de **Usuarios** muestra el **último acceso** de cada cuenta, y la ficha de cada usuario tiene una solapa **Accesos** con el historial completo de ingresos, códigos 2FA y demás eventos de seguridad, incluida la opción de resetear el 2FA si la persona perdió el authenticator.
- En la ficha de cada usuario, el campo **Empresas habilitadas** define entre qué empresas puede cambiar esa persona desde el selector superior. Solo un administrador puede modificar esa selección. Los administradores ven todas las empresas activas sin importar la selección.
- Solo un administrador puede asignar el grupo **Administrador** a un usuario o crear grupos con privilegios de administrador. El grupo **Administración** trae los permisos operativos completos —incluidos facturación electrónica y configuración del sistema— sin gestión de usuarios.
- Si un usuario perdió su app authenticator, un administrador puede ver y copiar su **secreto 2FA** desde la ficha (botón «Ver secreto 2FA», pidiendo su propia contraseña) y la vista queda registrada en la auditoría de esa persona. Los códigos de recuperación no se pueden mostrar —solo regenerarlos desde la cuenta del usuario—; si tampoco sirven, el administrador puede resetear el 2FA para que lo reactive.
- Cada empresa conserva un certificado de ARCA por ambiente: lo generado en **Homologación** no pisa lo de **Producción** y viceversa. La pantalla muestra el titular, el emisor y el vencimiento del certificado cargado, y permite descargarlo. La clave privada nunca se muestra ni se descarga.
- **Operaciones delicadas piden reconfirmar tu contraseña**: anular una venta, compra, cobro, pago o liquidación; cerrar o reabrir un mes o ejercicio; aplicar la plantilla del plan de cuentas; amortizar, revaluar o dar de baja un activo; restaurar un respaldo; resetear el 2FA de otra persona; y todo lo que toca credenciales (canales, certificados, claves API, webhooks). El sistema te la pide en el momento (con límite de intentos); el permiso fino de tu rol sigue siendo necesario además de la contraseña.
- **Ensayos de recuperación automáticos**: una vez al mes el sistema restaura solo el último respaldo en una base temporal, verifica que abra bien y borra la temporal, dejando la evidencia asentada. Si un ensayo vence o falla, el estado operativo lo marca como alerta. Desde **Configuración → Backups** podés forzar un ensayo en el acto con «Forzar ensayo ahora» (pide reconfirmar tu contraseña) y ver el historial de ensayos con fecha, resultado y detalle. El historial de cambios de cada documento lleva además una cadena de control: si alguien altera una fila vieja por fuera del sistema, la verificación lo detecta.
- **Instancias de base de datos** (Administración → Instancias de Base de Datos, con clave maestra): cada base se lista por su nombre lógico. En una instalación SQLite el nombre lleva el sufijo `.sqlite` y la descarga baja ese archivo; en una instalación PostgreSQL el nombre va sin sufijo y la descarga baja un volcado `.sql` para restaurar en otro Postgres. Crear, duplicar y borrar funcionan igual en ambos motores.

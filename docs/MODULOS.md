# Recorrido rápido por módulos

> Qué hace cada parte de Vagnora y para qué te sirve en tu negocio, antes que cómo está hecha por dentro. Para qué sirve, qué cambia y cómo se compara con otras opciones está en [¿Para qué sirve Vagnora?](README.md). Para la puesta en marcha paso a paso, ver [Primera implementación](PRIMERA_IMPLEMENTACION.md); para el detalle pantalla por pantalla, [Manual de usuario](MANUAL.md); el detalle técnico (códigos y nombres internos) está en [Specs técnicas](SPECS_TECNICAS.md).

## Ventas, POS y catálogo público

- **Presupuestos y ventas**: armás un presupuesto, lo convertís en venta y facturás con ARCA. Al confirmar, queda una copia guardada tal cual se vendió, que no se puede cambiar después (para corregir, se anula y se hace de nuevo).
- **POS en el mostrador**: cada cajero abre su propia caja, escanea o busca los productos, cobra con uno o varios medios de pago y el vuelto se calcula solo. Si se corta internet, la venta queda guardada y se sube sola al volver la conexión, sin duplicarse; los tickets que aún necesitan número fiscal quedan visibles para reintentar.
- **Catálogo público**: una página simple con los productos que vos elegís publicar —sin mostrar costo ni stock exacto— desde la que el visitante pide un presupuesto que te llega ya creado en tu empresa.
- **Comisiones**: las de vendedores y comisionistas se calculan solas según el plan de cada uno (por monto vendido, por total cobrado o por margen) y se liquidan al cobrar.
- **Cupones, recargos y envíos**: podés aplicar cupones de descuento, recargar o descontar según el medio de pago y elegir qué métodos de envío y de pago usa cada canal (mostrador o tienda). Se cargan una vez y se aplican solos cuando vendés.
- **Pedidos de venta internos**: pedidos cargados a mano, con reserva de stock al crearlos. Se pueden entregar y facturar por partes, duplicar, cerrar, reabrir y avisar al cliente por correo.
- **Tienda online unificada**: los pedidos de WooCommerce y Mercado Libre entran solos al sistema y se convierten en venta después de revisar entrega, cobro y depósito (uno por uno o en lote). Una misma tienda puede vender para dos empresas, y cada una factura lo suyo.

## Compras, contactos y CRM

- **Compras**: orden de compra, recepción de la mercadería y factura del proveedor, con el stock y el costo actualizados solos al recibir. Las compras grandes pueden pedir aprobación de alguien autorizado, el pronóstico de ventas sugiere qué comprar y las facturas recibidas en ARCA se pueden traer y convertir en compra en un paso.
- **Contactos**: un solo lugar para clientes, proveedores y talleres. Aunque una misma persona compre por la tienda online y en el mostrador, no se duplica. Cada cliente guarda su lista de precios, su plazo de pago y su vendedor.
- **Atención al cliente (CRM)**: los mensajes de WhatsApp, Telegram y correo llegan a una bandeja común, con respuestas rápidas y borradores guardados por conversación. El asistente interno puede resumir un hilo o sugerir una respuesta si activás la ayuda con IA, siempre con tu permiso. Los reclamos y casos de soporte se siguen desde un portal para el cliente.
- **Casos y servicio técnico**: cuando un cliente reclama por una compra (el producto falla, viene roto o hay que repararlo), abrís un caso, lo seguís hasta cerrarlo y queda el historial completo. El cliente puede ver el avance desde su portal, sin tener que llamar para preguntar.

## Inventario, MRP y rutas de stock

- **Stock por movimientos**: el stock no se tipea a mano: entra y sale por operaciones registradas, así siempre se sabe qué hay, dónde está y quién lo movió. Los productos por lote salen primero por vencimiento o por orden de ingreso, según elijas, y cada lote conserva su costo real. Los productos con número de serie quedan identificados uno por uno para la garantía.
- **Producción por etapas**: cada modelo se fabrica siguiendo su receta (qué insumos lleva y en qué orden). Si una etapa va a un taller externo, sale con remito, tiene la tarifa pactada guardada y vuelve con control de lo presentado, lo rechazado y la merma; el taller avisa cuando termina y nada se da por bueno sin tu recepción. Para trabajos con un taller externo que lo requieren, existe además una opción avanzada apagada por defecto: la orden queda firmada digitalmente y el pago de cada etapa puede quedar garantizado hasta recibirla conforme. No viene activada: se prende solo para pruebas puntuales con un taller.
- **Movimientos automáticos entre depósitos**: reglas que vos definís para mover mercadería de un depósito a otro (por ejemplo, reponer lo que bajó del mínimo), con horarios permitidos y control de calidad que nunca se aprueba solo. El sistema evita que la mercadería vaya y vuelva en círculo.
- **Conteo de stock guiado**: se toma una foto de lo que el sistema cree que hay, cargás lo que contaste depósito por depósito y el stock se ajusta recién cuando aprobás el conteo, sin que el trabajo del momento arruine el resultado.
- **Flotas y hojas de ruta**: vehículos y transportistas con sus vencimientos en el calendario y la hoja de ruta del día armada desde los remitos.
- **Etiquetas para productos y bultos**: imprimís etiquetas con código de barras, precio o datos del producto para la góndola, los bultos y los envíos. Si una impresora no responde, el trabajo queda marcado con el error en vez de figurar como impreso.

## Tesorería, contabilidad y crédito

- **Caja, bancos y contabilidad**: cada venta, compra, cobro y pago confirmado genera solo su asiento contable. Incluye libro IVA, balances, conciliación con el extracto del banco y el mayor por cuenta y por área de gasto.
- **Cheques**: los de terceros, los propios y los electrónicos (eCheq) vencen en el calendario común y ya aparecen en la proyección de caja.
- **Préstamos tomados**: al cargar a quién se le debe, el monto, el interés y la cantidad de cuotas, las cuotas mensuales se generan solas, vencen en el calendario y en el flujo de caja, y el préstamo se cierra al pagar la última.
- **Carpeta para pedir crédito**: sobre un expediente se arma la lista de papeles que pide el banco (balance, estado de resultados, libro IVA, flujo de caja, estatuto y constancias) y se imprime la carátula en PDF.
- **Estados contables**: de dónde entró y salió la plata, cómo cambió el patrimonio y el resumen del ejercicio, siempre sobre los mismos asientos de todos los días.
- **Presupuesto y calendario fiscal**: lo planeado por área de gasto contra lo real, con alerta cuando un desvío supera el porcentaje que vos fijes, y los vencimientos de impuestos por terminación de CUIT.
- **Cobranza automática**: recordatorios escalonados por correo o SMS a clientes con deuda vencida. Si el cliente promete una fecha de pago, los recordatorios se pausan y cada gestión queda registrada.
- **Bienes de uso**: máquinas, muebles y equipos con su valor actualizado cada mes de forma automática, y su baja por venta con el comprobante correspondiente.
- **Números que no se pueden pisar**: un asiento ya confirmado no se edita ni se borra (se lo revierte), los meses cerrados quedan bloqueados y, si alguien tocara un registro viejo por fuera del sistema, se detecta. Antes de cada actualización importante se hace una copia verificada de tus datos.

## RRHH, nómina y kiosco

- **Legajos y sueldos**: cada empleado tiene su ficha con convenio y categoría, licencias, anticipos y alertas de ausencias. La liquidación genera el recibo del empleado y su asiento contable, y el egreso se liquida con su liquidación final.
- **Fichaje en planta**: en una tablet o computadora de planta, cada operario registra su entrada, salida o pausa con su legajo o CUIL y su clave personal, sin necesidad de tener usuario en el sistema.
- **Control horario**: reporte en PDF o archivo de planilla con la primera entrada, la última salida, las pausas, las horas trabajadas y las llegadas tarde de cada empleado.

## Proyectos y expedientes

- **Tablero de tareas**: las tareas se ven como tarjetas que se mueven entre columnas (pendiente, en curso, terminada), con subtareas, tareas que esperan a otra para empezar, etiquetas para filtrar y una lista de control dentro de cada tarea.
- **Quién hace qué en cada proyecto**: cada proyecto tiene miembros con rol (responsable, colaborador u observador) y un filtro para ver solo los proyectos propios.
- **Hitos, cronogramas y horas**: fechas y avances en un cronograma visual, registro de horas por tarea con un cronómetro en vivo y paso de las horas trabajadas a la facturación.
- **Documentos del proyecto**: documentos y carpetas (expedientes) dentro del proyecto, importación y exportación en formato de texto plano (.md) sin perder el formato, y firma electrónica de contratos y recibos.
- **Presupuesto contra gasto real**: la ficha del proyecto compara lo presupuestado para su área contra lo efectivamente asentado, sin tener que ir a otra pantalla.
- **Plantillas de proyecto**: una estructura tipo (hitos, tareas y documentos) que se puede reutilizar para no armar cada proyecto de cero; todo nace editable.
- **Tareas que se repiten y resumen automático**: una tarea diaria, semanal o mensual crea sola su próxima vez al completarse, y el proyecto puede enviar por correo su avance y sus próximos vencimientos.

## Legal, portal e integraciones

- **Portal del cliente**: cada cliente o proveedor puede ver sus comprobantes, su cuenta corriente y sus documentos con su propio acceso, y también a través de un enlace que solo abre ese documento puntual. Nada de la navegación interna queda expuesto.
- **Sociedades y expedientes legales**: libro de socios con sus movimientos y participación, comunicaciones y publicaciones con vencimiento, concursos y quiebras con sus etapas y créditos verificados, y libros de actas cuyos folios no se pueden borrar.
- **Documentos privados**: archivos guardados con clave (solo los abre quien tiene permiso), con sus versiones anteriores recuperables y aviso automático cuando un contrato está por vencer.
- **Archivos que se pueden buscar por contenido**: la búsqueda encuentra texto dentro de PDFs y documentos sin cargarlo a mano; los archivos se pueden marcar como favoritos, etiquetar y compartir con enlaces que vencen y registran quién entró.
- **Conversaciones del equipo**: mensajes directos, canales, notas personales, un bot de consultas rápidas, llamadas y reuniones dentro del propio sistema y mensajes programados.
- **Conexión con otros programas**: otros sistemas pueden consultar y cargar datos con una clave por empresa y permisos limitados, y recibir avisos automáticos cuando pasa algo (una venta, un cierre de caja…). El detalle para quien programa está en [API pública](API_PUBLICA.md).
- **Tiendas y pagos online**: WooCommerce, Mercado Libre y Mercado Pago se configuran una vez y sus claves quedan guardadas protegidas en tu base, nunca en archivos sueltos.
- **Correo y avisos automáticos**: plantillas con firmas, envío programado de resúmenes y reportes, avisos a Slack y mensajes SMS, con registro de cada envío y reintentos si algo falla.
- **Carga masiva de datos**: para pasar desde otro sistema sin tipear todo a mano. Antes de guardar nada, el sistema muestra una vista previa: cuántas filas entrarían, cuáles darían error y por qué, fila por fila.
- **Usuarios, empresas y configuración**: cada persona entra con su usuario y ve solo las pantallas de su trabajo —un vendedor cobra, pero no anula ventas ni liquida sueldos— y las cuentas administradoras piden además un código de una app del teléfono al entrar. Si manejás más de una empresa, cambiás de una a otra desde arriba sin salir de tu sesión; los datos fiscales de la empresa, sus puntos de venta y la numeración de comprobantes se cargan una vez en Configuración y los usa todo el sistema.
- **Panel del dueño, reportes y copias de seguridad**: resumen del día y del período, reportes guardados que se envían solos por correo, alertas de vencimientos y desvíos, y copias de seguridad programadas que se prueban restaurando de verdad, para saber que el día que hagan falta van a funcionar.

**Por dónde empezar según tu caso:** si fabricás o vendés algo con variantes (talles, colores, modelos), empezá por [Vagnora para tu industria](PRESENTACIONES.md), donde tu rubro ya trae las etapas, categorías y unidades típicas listas; si es tu primera instalación, seguí [Primera implementación](PRIMERA_IMPLEMENTACION.md); si ya lo estás usando, el detalle de cada pantalla está en el [Manual de usuario](MANUAL.md).

# Para contadores — cierre mensual y fiscal

Guía práctica en orden de trabajo: qué revisar, qué exportar y qué cerrar cada mes. El detalle pantalla por pantalla vive en el [Manual de usuario](MANUAL.md) (secciones [Tesorería](MANUAL.md#tesorería), [Contabilidad](MANUAL.md#contabilidad), [Nómina](MANUAL.md#nómina) y [Configuración](MANUAL.md#configuración)); esta guía no lo repite: lo ordena como checklist de cierre.

## Antes de empezar

- **Tu acceso:** el grupo **Contador** viene prearmado (ver [Primera implementación](PRIMERA_IMPLEMENTACION.md), paso de usuarios y permisos). Las acciones sensibles —anular comprobantes, liquidar sueldos, cerrar un mes o ejercicio— tienen permisos finos separados del permiso general de edición, y además piden **reconfirmar tu contraseña** en el momento.
- **La empresa correcta:** si trabajás con más de una empresa, cambiala desde el selector de la barra superior antes de operar: todo lo que cargues o exportes es de la empresa activa.
- **Las cuentas administradoras** exigen verificación en dos pasos (código de una app de autenticación); activala desde el menú de tu usuario → **Seguridad** si tu cuenta lo pide.

## Checklist de cierre mensual

Seguí este orden. Cada paso enlaza a su detalle en el Manual.

1. **Conciliá caja y bancos.** En Tesorería → Conciliación, el sistema sugiere contrapartidas por monto, fecha y texto (admite conciliación parcial). Cheques en cartera y emitidos (incluidos eCheqs) y cuotas de préstamos ya vencen en el Calendario y en el flujo proyectado: revisá ahí que no falte ningún vencimiento del mes.
2. **Confirmá los asientos recurrentes.** Las plantillas recurrentes (alquiler, servicios, sueldos) generan solas el borrador cada mes: revisalo y confirmalo en el **Libro Diario** (botón Confirmar en la fila). Si la plantilla tiene pago automático, al confirmar nace también el pago cancelando la cuenta por pagar que acredita el asiento.
3. **Dejá correr las amortizaciones.** Los bienes de uso se deprecian solos: el sistema amortiza el mes anterior y, al cerrar un mes, deprecia antes de cerrar (una sola vez por bien y período). No cargues amortización manual en paralelo.
4. **Cuadrá el stock con Bienes de Cambio.** Las recepciones valúan la mercadería al costo de ingreso y las entregas la llevan a Costo de Mercadería Vendida, así que el saldo de Bienes de Cambio coincide siempre con el stock valorizado. Si hiciste un **conteo cíclico**, aprobalo antes del cierre: recién al aprobar se ajusta el stock por las diferencias.
5. **Revisá retenciones y anticipos.** La solapa **Retenciones sufridas** lista, por impuesto, régimen y jurisdicción, las percepciones sufridas en compras y las retenciones sufridas en ventas del período: es tu insumo computable para las liquidaciones. Los anticipos de Ganancias se cargan como VEP contra la cuenta *Anticipos de Ganancias* de la plantilla Responsable Inscripto.
6. **Miré la salud operativa antes de cerrar.** El estado operativo avisa solo si hay asientos descuadrados, movimientos en períodos cerrados o saldos que no cumplen las condiciones configuradas, y los desvíos de presupuesto por centro de costo que superan tu umbral. Cerrar con esas alertas vivas deja el problema adentro del período cerrado.
7. **Cerrá el mes.** El cierre mensual (y el de ejercicio) bloquea la carga en ese período. Un asiento confirmado no se edita ni se borra: se lo corrige con un **contra-asiento**. Al cerrar un ejercicio, el sistema verifica que el saldo de apertura del siguiente sea exactamente el cierre anterior.

## Qué exportar para el estudio

| Qué | Dónde | Para qué |
|---|---|---|
| Libro Diario en texto plano | Contabilidad | Un asiento por bloque, con totales que cuadran contra el Mayor: es la exportación para auditar fuera del sistema |
| Mayor por cuenta y Balance de sumas y saldos | Contabilidad | Corrido completo por cuenta y resumen del período, con centros de costo |
| Libro IVA y retenciones sufridas | Contabilidad | Liquidaciones del período, con régimen y jurisdicción |
| Estado de Flujo de Efectivo y Cambios en el Patrimonio | Cierres → Estados Contables | Método directo, conciliado contra caja y bancos, sobre el mismo libro |
| Calendario Fiscal | Cierres (misma pantalla) | Vencimientos por impuesto y terminación de CUIT; el sistema avisa los que vencen en los próximos 7 días |
| Carátula y checklist de carpeta de crédito (PDF) | Tesorería → Préstamos | Balance, estado de resultados, Libro IVA, flujo de caja, estatuto y constancias |
| LSD consolidado, papel de trabajo F.931 y archivo bancario de sueldos | Nómina / detalle de liquidación | Declaraciones y pago de haberes del período |
| Verificación y exportación de auditoría | Configuración (ver [Seguridad operativa](SEGURIDAD_OPERATIVA.md)) | La cadena hash detecta si alguien alteró un registro histórico por fuera del sistema |

## Fiscal del día a día

- **Certificado ARCA por ambiente:** homologación y producción son trámites separados, cada uno con su certificado, su clave y su punto de venta de web service; el de un ambiente no sirve en el otro. El paso a paso completo (CSR, relaciones en el portal de ARCA, errores típicos) está en [Primera implementación](PRIMERA_IMPLEMENTACION.md), sección de integraciones, y la matriz emisor/receptor por condición frente al IVA en [Specs técnicas](SPECS_TECNICAS.md).
- **VEP de impuestos:** en Tesorería → Nuevo Pago, la sección de VEP guarda número de volante, período (AAAA-MM) y jurisdicción (un pago por jurisdicción). El sistema **registra** el volante generado en ARCA/banco; no lo genera por vos. Para monotributo podés desglosar impuesto integrado, jubilación y obra social: si cargás los tres montos, deben sumar el total del VEP. Para depositar retenciones ya devengadas, elegí la cuenta pasiva a cancelar en vez de una de gasto.
- **Monotributista comprando como consumidor final:** si cargás un ticket B/C sin crédito fiscal, el asiento manda **todo el total al gasto** (el IVA no computable es costo), sin línea de crédito fiscal fantasma. Es el mismo criterio en espejo para tus ventas como monotributista. Ver [Compras](MANUAL.md#compras) en el Manual.
- **Errores de emisión fiscal:** quedan registrados y se avisan (incluso por Slack si está configurado), así un CAE rechazado no pasa desapercibido en el cierre.

## Lo que el sistema no hace (y requiere tu criterio)

- **No genera el VEP** ni ninguna declaración: registra volantes, retenciones y vencimientos para que las liquides vos con tus sistemas habituales.
- **Estados contables normativos avanzados** —reexpresión por inflación (RECPAM), valor neto de realización de inventarios, provisiones (incobrables, vacaciones) e impuesto diferido— están en el [Roadmap](ROADMAP_Y_SPECS_PENDIENTES.md) como trabajo que **requiere validación de un contador matriculado por cliente** antes de automatizar asientos. Lo que hoy sale son el Estado de Flujo de Efectivo y el de Cambios en el Patrimonio sobre el libro diario.
- **La homologación fiscal real** (certificado de producción en una empresa real) es el paso que separa la puesta en marcha de la emisión fiscal verdadera: hasta completarla, no se emiten comprobantes fiscales reales.

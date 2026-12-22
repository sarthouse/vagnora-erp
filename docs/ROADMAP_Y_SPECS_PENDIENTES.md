# Roadmap y Especificaciones Técnicas Pendientes — Vagnora ERP

> Especificaciones accionables para las próximas implementaciones, contrastadas contra el estado real del código (`src/`, `public/`, `tests/`).
> Lo ya completado vive en [COMPLETADOS.md](COMPLETADOS.md) (changelog de una línea por ítem); este documento conserva solo trabajo pendiente.
> La numeración de secciones es correlativa sobre lo pendiente (renumerada el 2026-12-22 al pasar los ítems cerrados a COMPLETADOS.md); las referencias cruzadas de COMPLETADOS usan la numeración vigente al cierre de cada ítem. El orden de ejecución recomendado es la tabla siguiente, no la numeración.
> La sección 1 no es trabajo pendiente: son decisiones vigentes que conviene leer primero al implementar canales.

### Orden de trabajo recomendado

| Orden | Ítem | Tamaño | Depende de |
|---|---|---:|---|

| — | §3 Bandeja de entrada (recepción de correo) | L | Solo si se pide |
| — | §2 (homologación real) | — | Depende del certificado del operador |
| — | §4 (separación frontend/backend) | — | Decisión posterior de diseño; no bloquea nada del roadmap |
| — | §5 (integración con un sistema externo de manufactura) y §6 (evaluación PostgreSQL) | — | Decisiones de arquitectura condicionales: no forkar Vagnora; Postgres solo ante escalado multi-instancia |
| — | §7 (confianza verificable: diligencia del taller, comunicaciones fehacientes y cupo progresivo) | M | Fases 1/2/2b hechas; Fase 3 solo con contraparte real; el módulo fiduciario sigue apagado por defecto |
| — | §8 (pronóstico segmentado por canal, des-censurado, con sugerencia y orden borrador) | S | En curso: canal + velocidad des-censurada; lead time por etapa resta |
| — | §9 (garantías con plazo por producto y cambio guiado desde el caso) | S/M | La base existe (series con `garantia_hasta`, Casos, NC desde venta); solo faltan plazo, alertas y la acción de cambio |
| — | §10 (absorción de conceptos del sistema externo de manufactura: demanda des-censurada, scorecard de fábricas, preventa acotada) | M | Solo conceptos y patrones sobre el ERP propio (§5); nunca fork ni código compartido |

> Completados y retirados de esta tabla en renumeraciones sucesivas (detalle en [COMPLETADOS.md](COMPLETADOS.md), con la numeración vigente al cierre de cada ítem). La tabla queda sin filas de código pendientes: lo que resta vive en las filas condicionales de arriba (credenciales/contratos externos y decisiones de arquitectura).

> Los tamaños S/M/L/XL son estimaciones gruesas de planificación, no compromisos.

## 1. Decisiones vigentes de canales — referencia para quien implementa (no es trabajo pendiente)



- Diario **interno por defecto** en canales (fiscal solo a propósito, sabiendo que el CAE se emite después; el import saltea el gate con `validar_fiscal:false`); **predatación permitida dentro de períodos abiertos** (los cierres contables bloquean; fiscales con fecha real de emisión); conversión interno→fiscal solo en Borrador/Presupuesto (una venta interna confirmada se fiscaliza con comprobante nuevo vinculado, no renumerando); numeración interna por tabla `secuencias` y fiscal re-sincronizada contra AFIP (`FECompUltimoAutorizado`) al emitir.

---

---

---

## 2. Homologación ARCA / AFIP en Producción — [PENDIENTE CERT REAL]



### Pendiente
- Validar el flujo completo con certificados reales de Homologación/Producción en `empresa_config` y `afipService.js` (el alta/renovación real en el portal de ARCA es acción del operador).
- Renovación automática de Ticket de Acceso (`WSAA`) ante vencimiento contra el servicio real.

> Completado en mocks (matriz de comprobantes, alertas de vencimiento y Mis Comprobantes recibidos): detalle en [COMPLETADOS.md](COMPLETADOS.md).

---

---

---

## 3. Correo — expansiones pendientes (`base-correo`) — [PENDIENTE PARCIAL]


El dominio de envío está cerrado y registrado en COMPLETADOS. Quedan las expansiones:

- **Más eventos automáticos**: sumar eventos a los bindings (vencimientos AFIP/de stock, avisos de RRHH) y destinatarios `responsable` según el caso.
- **Remitente por envío**: `from` elegible por envio cuando el SMTP lo permite.

5. **Bandeja de entrada (recepción de correo) — solo si se pide, por fases:** hoy el dominio solo envía (SMTP propio sobre sockets TLS, credenciales cifradas con `cryptoVault`, HTML saliente sin sanitizar porque lo firma el usuario). Recibir suma protocolo, parseo MIME, carpetas y superficie de ataque nueva; se ataca en tres fases:
   - **Principio rector — bandeja integrada acotada, no un cliente de correo completo:** el ERP no reemplaza Outlook/Gmail como cliente diario de cada usuario (eso exige búsqueda global, reglas, múltiples cuentas por persona, notificaciones push y mantenimiento permanente, sin aportar al negocio). Lo que se construye es una bandeja mínima y contextual sobre el buzón que el cliente ya tiene, vía IMAP: listar/buscar/leer/responder lo sincronizado y, sobre todo, ver el correo en su contexto (timeline del contacto, oportunidad y legajo). El buzón del proveedor sigue siendo el dueño de carpetas, spam y cuota; el ERP es espejo de lectura con acciones acotadas.
   - **Fase A — Importación manual y webhook de proveedor:** parser `.eml` para adjuntar un correo puntual a un contacto/oportunidad, y webhook de inbound-parse (Brevo/SendGrid) con firma HMAC verificada y endpoint público opt-in. Cero credenciales de buzón guardadas en esta fase.
   - **Fase B — Sincronización IMAP de solo lectura:** cliente IMAP propio sin dependencias —mismo criterio que el SMTP actual— contra el buzón que el cliente ya tiene (Google/Microsoft/hosting), para que el filtrado antispam lo siga haciendo el proveedor. Seguridad: TLS obligatorio sin downgrade (`rejectUnauthorized`), credencial cifrada con `cryptoVault`, HTML entrante siempre por `sanitizeRichHtml`, adjuntos con tope de tamaño y tipos permitidos guardados como archivos del sistema (nunca ejecutados), deduplicación por `Message-ID` + UID por carpeta, y ventana de sincronización acotada (últimos N días) para no traer el buzón entero.
   - **Carpetas:** espejo de lectura primero (INBOX + carpetas elegidas mapeadas a una carpeta local del correo); `UIDVALIDITY` distinto fuerza resincronización limpia. Recién en una fase posterior, sincronización bidireccional acotada: flag «leído» y copia a Enviados al enviar; mover/borrar remoto nunca por defecto.
   - **Recepción limpia por diseño (nunca espejo total del buzón):** lo sincronizado cae primero en una **zona de recepción separada** (`mail_entrantes`), no directo a timelines ni a interacciones. Un correo recién llega a la timeline del contacto/oportunidad cuando se lo vincula —automáticamente si el remitente matchea un contacto del padrón, o a mano desde la bandeja «sin vincular»—. Por defecto se sincronizan solo las carpetas elegidas (INBOX por defecto; categorías tipo Promociones/Social fuera), con ventana de días y tope de mensajes por corrida configurables. Lo masivo/automático (newsletters, notificaciones, `List-Unsubscribe`/`Precedence: bulk`) se descarta por regla contando el descarte, sin guardar el cuerpo. Lo sin vincular tiene retención acotada con purga automática: lo que nadie vincula, desaparece a los N días que se configuren. Nunca se crea un contacto ni una oportunidad desde un entrante sin confirmación.
   - **Contactos:** el entrante se vincula por email normalizado contra el padrón (con sugerencia visible, no creación silenciosa); si no hay contacto, queda en una bandeja de «sin vincular» para asignarlo a mano o crear la ficha con la misma lógica de dedupe del alta de usuarios.
   - **Fase C — Reglas locales:** filtros simples sobre lo ya sincronizado (dominio remitente → contacto/oportunidad/etiqueta), sin tocar el filtrado antispam del proveedor. Servidor SMTP propio recibiendo en el puerto 25: descartado (reputación, SPF/DKIM/DMARC y rDNS exceden el alcance local-first).
   - **Criterio de aceptación:** un correo real de un buzón de prueba aparece en la timeline del contacto con sus adjuntos abiertos desde Archivos, marcado leído en ambos lados si la fase bidireccional está activa, y ningún adjunto ejecutable llega al disco.
6. **Superficie operativa de correo (sin rediseño de la pantalla de administración):** la pantalla actual en Configuración → Correo (Plantillas, Firmas, Envíos automáticos, Campañas, Envíos y Borradores) queda como administración. Lo que falta es la vista de trabajo diario, hoy enterrada en Configuración bajo permiso de administrador: una bandeja accesible desde el menú principal con los entrantes sin vincular del webhook (hoy `mail_entrantes` no tiene pantalla ni listado), los envíos recientes del usuario y el acceso a redactar. Sin rehacer las tablas existentes: la bandeja nueva consume los mismos servicios y cada solapa de administración sigue donde está.

---

---

## 4. Separación frontend/backend en servicios independientes — [DECISIÓN POSTERIOR DE DISEÑO]



Hoy frontend y backend se despliegan juntos: la SPA se sirve desde el mismo origen que la API. Si algún día se separan en dos servicios, la autenticación máquina-a-máquina ya está resuelta (las API Keys Bearer son independientes del origen y no cambian); lo que hay que redeseñar es solo la **sesión de navegador**:

- Estado actual: cookie de sesión opaca y revocable (`calc_sid`, HttpOnly, `SameSite=Lax`, 30 días, tabla `sesiones`), cookie `calc_db` firmada para la selección de empresa/base, **sin tokens CSRF** (la protección es el mismo origen) y frontend sin build servido desde el backend.
- **Opción recomendada — servicios separados, mismo dominio:** frontend y backend como servicios distintos detrás de un proxy inverso (`/` al frontend, `/api/*` al backend). La cookie sigue siendo first-party, `SameSite=Lax` alcanza y la autenticación no cambia en absoluto. Es la separación de despliegue sin costo de autenticación.
- **Subdominios del mismo dominio registrable (`app.` + `api.`):** la cookie sigue siendo same-site, pero se suma CORS con credenciales y origen explícito (nunca `*`) más un token CSRF (doble-submit o header custom en mutaciones). La sesión opaca revocable se mantiene tal cual.
- **Dominios completamente distintos:** cookie `SameSite=None; Secure`, CORS estricto, CSRF obligatorio, y los enlaces de recupero/portal deben apuntar al origen del frontend (el campo `url_publica` de la empresa, pensado para ejemplos de API, sirve de base).
- **JWT (access + refresh) solo si aparece un cliente no-navegador** (app móvil o terceros embebiendo): a cambio se pierde la revocación inmediata que hoy dan las sesiones en servidor (desactivar usuario o cambiar contraseña corta al instante), salvo blocklist, y aparece el riesgo XSS según dónde se guarde el token.
- **OAuth2/OIDC con proveedor externo solo si se necesita SSO, MFA o login social.** Para integraciones máquina-a-máquina alcanza con las API Keys actuales (expiración, rotación, whitelist de IP y permisos) sin operar un IdP.

Implicancias colaterales al separar: la selección de empresa debería resolverse solo del lado servidor desde la sesión (dejando `?db=` para desarrollo), los PDF/descargas autenticadas por fetch necesitan credenciales CORS cross-origin, y las imágenes públicas subidas siguen funcionando como `<img>` cross-origin sin cambios.

### Criterio para revisitar

- Se implementa cuando el despliegue lo exija (escalar frontend y backend por separado, CDN propio, o un cliente no-navegador), empezando por la opción de proxy mismo dominio.
- Cualquier opción que se elija mantiene la revocación inmediata de sesiones y el modelo de permisos actual; cambiar el tipo de autenticación sin ese requisito no se justifica.


---

---

---

## 5. Integración con un sistema externo de manufactura — [DECISIÓN DE ARQUITECTURA]



Decisión vigente: **no forkear Vagnora ERP** para integrar un sistema externo de manufactura. La integración es desacoplada, reutilizando la superficie pública ya endurecida:

- **API Keys + webhooks HMAC:** el sistema externo consume la API REST v1 con su API key (whitelist de IP, rate-limit 429 con `Retry-After`) y Vagnora le despacha eventos fabriles firmados (órdenes, etapas, remitos de taller) por los webhooks salientes existentes; los reintentos y la cola de entregas ya existen.
- **Módulo `APP` opcional:** si algún día se requiere UI propia dentro del ERP, entra como módulo opcional más en `moduleRegistry` (con su manifiesto, permisos y `routePrefixes`), nunca como bifurcación del código.


### Criterio de aceptación

- Un evento de orden/etapa de Vagnora llega firmado al sistema externo y es verificable por HMAC; sin clave válida, la API responde 401/429 según corresponda.
- Apagar el módulo (o no instalar la integración) no afecta en nada la operación del ERP.

---

---

---

## 6. Escalabilidad / Base de datos: SQLite hoy, PostgreSQL si aparece el disparador — [DECISIÓN POSTERIOR + PLAN DE MIGRACIÓN]



Decisión vigente: **SQLite WAL sigue siendo el estándar local-first** (single-tenant, monolito modular, cero dependencias runtime). La migración a PostgreSQL se evalúa **solo** si aparece un requisito concreto de escalado horizontal multi-instancia o de alta concurrencia de escritura por tenant; en ese caso pesan a favor el RLS nativo por empresa, `JSONB` y `NUMERIC` precisos.

Mientras tanto, se va aislando la sintaxis específica de SQLite en `src/db/` de forma incremental (los servicios hablan con repositorios, no con SQL dialecto), para que esa evaluación —si llega— sea un cambio de capa de persistencia y no una reescritura.

### Criterio para revisitar

- Hay un cliente real que necesita varias instancias concurrentes sobre la misma base, multi-tenancy compartido en una sola base, escritura concurrente sostenida por tenant, volumen que SQLite no absorbe, o exigencia de un cliente. Sin uno de esos motivos, no se justifica migrar: SQLite WAL por instancia cubre la operación local-first actual.

### Plan de migración a PostgreSQL (solo si se cumple el disparador)

### Estado actual y acoplamiento (medido)

- `node:sqlite` síncrono en `src/db/connection.js` (pool por nombre de base, WAL, `busy_timeout`); `BaseRepository` expone API síncrona (`get/all/first/create/update/upsert/transaction/paginate`) consumida en ~1.000 puntos de `src/modules/`.
- DDL generado por `src/core/schemaBuilder.js` (tipos SQLite, `AUTOINCREMENT`, índices, vistas) + `syncModelColumns` al arrancar; migraciones de datos en `src/db/migrations.js` con SQL dialectal (`INSERT OR IGNORE`, `strftime`, `PRAGMA`).
- Gestión de instancias por archivos: `listDatabases`/`duplicateDatabase`/`deleteDatabase` en `dbManagerService.js` copian/borran `<nombre>.sqlite`; el backup descarga el archivo tras `wal_checkpoint`.
- El modelo ya es empresa-scoped (`empresa_id` en las tablas `SCOPED_BY_EMPRESA_MODELS`), lo que habilita tanto DB-por-cliente como base compartida con RLS.

### Fases

0. **Inventario y decisión de tenancy** (spike, días): relevamiento exhaustivo de SQL dialectal (funciones de fecha, `INSERT OR ...`, `PRAGMA`, vistas, columnas generadas) y decisión DB-por-cliente (recomendada: replica 1:1 el modelo actual por archivo, aislamiento total, migración cliente por cliente) vs. base compartida con RLS por `empresa_id` (solo si se apunta a SaaS).
1. **Capa de acceso asíncrona** (la fase gruesa, 3–5 semanas): pool `pg` por tenant con el ALS actual (`runWithDatabase`) llevando el cliente/tx; `BaseRepository` asíncrono (`await` en ~1.000 call sites, transacción = cliente dedicado con BEGIN/COMMIT); `schemaBuilder` emite DDL Postgres (tipos mapeados: `INTEGER`→`bigint GENERATED ALWAYS AS IDENTITY` en PK, `REAL` se mantiene en fase 1, `TEXT` JSON queda texto en fase 1); migraciones portadas una por una conservando idempotencia.
2. **Migración de datos** (1 semana): script SQLite→Postgres leyendo filas con `node:sqlite` y cargando con `COPY`/inserts por lote en orden de dependencias FK, con validación por tabla (conteos, sumas de control en ventas/cobros/asientos, secuencias `(empresa_id, tipo, pv)`), corrida en seco sobre una copia antes del corte.
3. **Equivalencia funcional**: la suite completa corriendo contra Postgres (driver seleccionado por entorno, p. ej. `DB_DRIVER=pg` con una instancia de test efímera); particular atención a reportes pesados (margen, flujo de stock/caja), backups (`pg_dump`/`pg_restore` reemplaza al endpoint de archivo), duplicar/borrar instancias (`CREATE DATABASE` + restore / `DROP DATABASE`) y `EXPLAIN` de las consultas calientes.
4. **Corte y rollback** (por cliente, corte seco): freeze de escritura, migración final, verificación de saldos, deploy con flag PG; rollback = volver el flag a SQLite con el backup previo al corte (sin doble escritura: el período de convivencia es solo de lectura de verificación).
5. **Fase 2 opcional** (post-migración): dinero a `numeric(19,2)`, JSONB donde aplique, RLS si se eligió base compartida, pooler (PgBouncer/Supabase pooler) y PITR.

### Criterio de aceptación

- La suite completa pasa contra Postgres y contra SQLite sin diferencias de resultado (mismos conteos y saldos en los tests de negocio).
- Un cliente real corre una semana completa en Postgres con backups `pg_dump` restaurados y probados en una instancia limpia.
- El rollback queda ensayado: volver a SQLite desde el backup pre-corte sin perder datos posteriores al corte verificados.

### Riesgos

- Regresiones silenciosas por dialecto (fechas, `INSERT OR IGNORE` → `ON CONFLICT`, redondeos de `REAL`).
- Transacciones largas y anidadas en servicios que hoy asumen sincronicidad (workers, confirmaciones de stock, asientos).
- Superficie de instancias múltiple: sesiones, SSE y workers en memoria suponen una sola instancia; Postgres no resuelve eso solo — requiere además revisar el estado en memoria (salas de llamada, locks de polling) antes de cualquier despliegue multi-instancia.

---

---

## 7. Confianza verificable: diligencia del taller, comunicaciones fehacientes y cupo progresivo — [EN CURSO]



Sobre el módulo fiduciario ya implementado (sellos Ed25519, escrow registral por hitos, timelocks, scoring y declaraciones del taller, apagado por defecto), se suman las piezas que le dan valor **sin necesidad de ninguna ley**: la confianza en el taller se construye con historial verificable, no con promesas.

### Fase 1 — Diligencia debida del taller (CDD) y comunicaciones fehacientes (en curso)

- **Diligencia del taller**: checklist por taller con F.931, ART, bancarización (CBU) y constancias, cada ítem con estado y vencimiento. El certificado se calcula: `Vigente` solo si todos los ítems están listos y ninguno vencido; `Vencido` si alguno venció; `Incompleto` si falta documentación. Los vencimientos aparecen en el calendario unificado.
- **Comunicaciones oficiales**: nota a un taller/proveedor con asunto y cuerpo, sellada criptográficamente (mismo motor de sellos), con destinatario, plazo de acuse y acuse registrado desde el portal. Vencido el plazo sin acuse, la comunicación queda `Vencida` por el timelock diario. Reemplaza al «avisado por mensaje» en reclamos formales.

### Fase 2b — Índices económicos y monto de hito indexado (en curso)

- **Tabla genérica de índices** (`indices_economia`): series IPIM, IPC, UVA y BADLAR por fecha, cargadas a mano o por CSV. Es la generalización de `cotizaciones_moneda` (que ya cubre el dólar) para cualquier serie oficial.
- **Hito indexado**: al generar los hitos, el monto se guarda también en unidades indexadas (`monto_uci` + snapshot de serie/fecha/valor). Al liberar, el pago se genera por el equivalente vigente. Sin cotización para la fecha no se libera: nada de fallback silencioso a valor nominal.
- **RECPAM / revalúo de saldos en moneda extranjera**: ítem contable separado (asiento de reexpresión al cierre mensual, RT 6 / IAS 29). No se mezcla con el escrow: se implementa cuando un contador lo pida para una empresa alcanzada por la norma.

### Fase 2 — Cupo progresivo y señales de imposibilidad

- **Cupo operativo por taller**: según el scoring ya calculado, cada taller tiene un máximo de trabajo simultáneo (unidades en etapas no recepcionadas). Asignar por encima avisa (no bloquea) en la orden.
- **Declaración con ubicación**: capturar lat/lng en la declaración del taller y alertar distancias imposibles entre recepciones simultáneas (mismo contacto, dos lugares lejos en minutos).

### Fase 3 — Solo con contraparte real (módulo activo + ente liquidador)

- Pauta de escrow paramétrica por tipo de hito, clearing por lote de pagos a talleres, revocación de certificados de firma si el taller contrafirma, y transmisión al nodo fiduciario por los webhooks existentes.
- Sin contraparte, esta fase no se construye: el escrow sigue siendo registral y el pago lo ejecuta Tesorería.

### Criterio de aceptación

- Con el módulo apagado no se crea ni se muestra nada de esto; con el módulo activo, un taller sin ART vigente se ve `Vencido` en su ficha y en el calendario antes de asignarle la próxima etapa.
- Una comunicación fehaciente queda sellada al enviarse, el taller acusa desde su portal y, sin acuse, el timelock la marca `Vencida` sin intervención manual.

---

---

---
## 8. Pronóstico de ventas segmentado por canal, velocidad des-censurada y sugerencia de producción — [EN CURSO]

El pronóstico actual (`getProyeccionVentas` en `stockProyeccionHelper.js`, solapa del Flujo de Stock) promedia las ventas Confirmada/Entregada de los últimos 12 semanas **sin distinguir canal**: la demanda de WooCommerce queda mezclada con la interna, Mercado Libre y POS, y no sirve para planificar producción según el canal online. Las ventas ya son identificables: `external_source` vale `'woocommerce'`, `'mercadolibre'` o `'pos'` en las importaciones de cada canal y queda vacío en la venta interna/manual (con respaldo en `woo_id`/`meli_order_id`).

### Alcance

- **Filtro por canal en el pronóstico**: parámetro de canal en `GET /api/inventario/proyeccion-ventas` (`todos` por defecto, y `woocommerce`, `mercadolibre`, `pos`, `interna`) y selector en la solapa Pronóstico del Flujo de Stock. Sin filtro, el comportamiento actual no cambia; con filtro, el promedio semanal y la proyección a 4 semanas salen solo de ese canal, por modelo/plantilla. El total «todos» debe seguir siendo la suma de los canales (ventas históricas sin `external_source` cuentan como internas).
- **Velocidad des-censurada**: foto diaria de disponibilidad por producto (`stock_disponibilidad_diaria`, captura al arrancar y al consultar el pronóstico, incluye catch-up del día corriente). Con 14+ días de foto y 7+ vendibles, la velocidad es cantidad vendida en el período fotografiado dividida los días vendibles (no calendario), con nivel de confianza declarado; sin foto suficiente, cae al promedio calendario actual y lo declara en la fila. Spike de promoción: si la última semana concentra la mayor parte de la ventana con precio distinto, se avisa y no se proyecta el pico como tendencia plena.
- **Cantidad sugerida y orden borrador**: por fila, sugerido = velocidad diaria × (días objetivo + lead time) − (disponible + en camino: recepciones de OC pendientes + producción en curso pendiente), redondeado al múltiplo de lote configurable (base 1 por defecto; nunca inventa producción con velocidad cero). Desde la sugerencia se crea la orden de producción en Borrador con esa cantidad para la variante, para revisión humana antes de planificarla.
- **Lead time real por taller y etapa**: `getLeadTimesRealesTaller` hoy promedia todas las etapas del taller juntas; extender la misma estadística (promedio inicio→fin reales, últimos 180 días, mínimo 3 muestras) segmentada por etapa (`orden_etapas.nombre` o `etapa_id`), para que un taller rápido en una operación y lento en otra no quede enmascarado por el promedio.

### Criterio de aceptación

- Elegir WooCommerce en el pronóstico muestra únicamente la demanda de ventas con `external_source = 'woocommerce'` en la ventana; la suma de los canales reproduce exactamente el pronóstico total de hoy para los mismos datos.
- El lead time segmentado muestra el promedio por taller y etapa cuando hay 3 o más muestras, y el taller sin segmentación suficiente sigue apareciendo con su promedio actual.
- Tests: ventas de cada canal (incluida una interna sin origen) con promedios esperados por canal y totales consistentes.
## 9. Cambios y garantías: plazo por producto, alertas y cambio guiado desde el caso — [PENDIENTE S/M]

Estado actual: el módulo **Casos** ya es el sistema de tickets (tipos `garantia`/`rma`/`reparacion`/`mantenimiento`/`soporte`, estados, prioridad, responsable, fecha compromiso al calendario, línea de tiempo, alta del cliente desde Mi portal y evento `caso.cerrado` para correos). Cada serie guarda `garantia_hasta`, cargable al recepcionar y visible en la ficha de la venta. Lo que falta es la gestión:

- **Plazo de garantía por producto**: campo de plazo (meses) en la plantilla/producto; al recepcionar una serie sin `garantia_hasta` cargada a mano, se completa sola con fecha de ingreso + plazo. La carga manual sigue mandando si está presente.
- **Alertas y validación**: al crear un caso de tipo `garantia` o `rma` con serie vinculada, avisar si la garantía está vencida a la fecha (aviso, no bloqueo: el caso puede abrirse igual) y mostrar el vencimiento en la ficha del caso y en el detalle de la venta. Vencimientos próximos de garantía de series vendidas visibles en el calendario unificado o en la ficha del contacto.
- **Matriz destino × resolución con retención QC** (patrón del sistema externo): tres tipos de caso con validación estricta de coherencia — cambio de talle (devuelto a `restock` o `qc_hold` + reemplazo de otra variante), devolución con reintegro (destino `restock`/`qc_hold`/`outlet`/`descarte` + reintegro sin reemplazo) y garantía (nunca directo a stock vendible: `qc_hold`, `retrabajo de fábrica`, `outlet` o `descarte`; resolución reemplazo igual/otro, reparación con retorno o reintegro). Si lo devuelto queda en `qc_hold`, el caso no se cierra hasta resolver el destino final (`resolveQcHold`), que recién ahí mueve stock si va a `restock`. Motivo de garantía cerrado (descosido, rotura de suela, rotura de cuero, despegado, otros con texto obligatorio), código correlativo por tipo, clave de idempotencia y nota en la venta origen con before/after auditado de cada movimiento de stock. La anulación compensa el stock en forma inversa.
- **Cambio guiado desde el caso**: acción «Generar cambio» en un caso de garantía/RMA que arme la operación completa — nota de crédito desde la venta origen por el valor del producto que vuelve (la serie ingresa como `devuelto`), venta nueva por el producto de reemplazo y diferencia de precio a cobrar o a favor — dejando el caso vinculado a ambos comprobantes y su resolución pre-cargada. Sin esta acción, el cambio se sigue haciendo a mano con NC + venta nueva.

### Criterio de aceptación

- Una serie recepcionada de un producto con plazo de 12 meses queda con `garantia_hasta` = ingreso + 12 meses sin carga manual; una fecha cargada a mano no se pisa.
- Abrir un caso de garantía sobre una serie vencida muestra el aviso de vencimiento y registra la fecha de vencimiento en la ficha del caso.
- Desde un caso de garantía se genera el cambio completo (NC + venta de reemplazo vinculadas entre sí y al caso) y la serie devuelta vuelve a stock como `devuelto`, una sola vez por serie.
## 10. Absorción de conceptos del sistema externo de manufactura — [PENDIENTE M]

En el marco de la §5 (no forkear el ERP ni seguirlo como sistema paralelo; absorber conceptos y construir servicio delgado solo si aparece contraparte real), el sistema externo de manufactura que corre sobre WooCommerce resuelve con más profundidad cinco temas que acá están flojos. Se absorben los conceptos sobre las tablas y servicios propios, nunca su código.

### Conceptos a absorber (en orden)

1. **Demanda des-censurada en el pronóstico** (extiende la §8): la velocidad de venta se corrige por los días sin stock — si un producto estuvo en quiebre parte de la ventana, su velocidad real es ventas dividido los días vendibles, no los días calendario. Requiere una foto diaria de disponibilidad por producto (captura al arrancar o al primer acceso del día, con catch-up) de la que salen días vendibles, días en quiebre y nivel de confianza; detección de spikes de promoción para no proyectar un pico como tendencia. La proyección segmentada por canal de la §8 consume esta velocidad corregida.
2. **Scorecard de fábricas por taller**: OTIF desglosado en On-Time % (contra la fecha objetivo inmutable de la etapa: `fecha_fin_est` al crear la orden) e In-Full % (cantidad aceptada sobre objetivo), precisión de curva de talles, First-Pass Yield (aceptada sin rechazo ni retrabajo sobre presentada) y Pareto de fallas de garantía / desvíos atribuido a fábrica y modelo. Extiende el lead time promedio actual (`getLeadTimesRealesTaller`) y convive con el scoring del módulo fiduciario (§7) sin duplicarlo: el scorecard es lectura analítica, el scoring sigue gobernando el cupo.
3. **Tipos de desvío en la recepción de etapa**: clasificar cada unidad rechazada/mermada con un motivo (costura, material, talle, terminación, otros) en la recepción de etapa —incluida la parcial de `cantidad_aceptada`— para alimentar el Pareto del punto anterior y el análisis de fallas de garantía de la §9. La etapa sigue teniendo cantidades totales (aceptada/rechazada/merma); el desvío es el detalle de composición.
4. **Tope de preventa por variante publicado a WooCommerce**: un tope manual por producto/variante (cantidad máxima vendible por encima del stock físico) que la sincronización de WooCommerce suma al disponible publicado, respetando la política de venta sin stock del producto. Sin tope cargado, se publica el disponible real como hoy. La venta que supera físico + tope se sigue rechazando como hoy (no hay sobreventa silenciosa).
5. **Edición masiva con vista previa**: sobre el patrón de previsualización de importaciones, un editor masivo de precios y stock por variante con diff antes/después y advertencias, sin persistir hasta confirmar; la aplicación queda auditada por usuario (mismo registro de auditoría de las demás acciones).

### Qué no se absorbe

- Su arquitectura sobre WordPress/WooCommerce ni su código (conviven por la API pública y los webhooks firmados de la §5, si algún día hay contraparte real).
- El patrón de recepción en dos fases con reintento contra WooCommerce: en este ERP la recepción y el stock viven en el mismo proceso transaccional.
- El modo demo por interceptación de lecturas: la demo actual clona la base y no se toca.

### Criterio de aceptación

- Un producto en quiebre la mitad de la ventana de 12 semanas proyecta con la velocidad de sus días vendibles (mayor que el promedio calendario), con el nivel de confianza visible en la solapa de pronóstico; sin foto de disponibilidad suficiente, cae al promedio actual y lo declara.
- El scorecard por taller muestra OTIF desglosado, In-Full, FPY y los desvíos/garantías más frecuentes con su conteo, saliendo solo de datos cargados (sin muestras, se muestra «sin datos» y no ceros).
- Con tope de preventa cargado, el stock publicado en WooCommerce es físico disponible + tope, y sin tope sigue siendo el disponible real de hoy.

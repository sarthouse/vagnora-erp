# Roadmap y Especificaciones Técnicas Pendientes — Vagnora ERP

> Especificaciones accionables para las próximas implementaciones, contrastadas contra el estado real del código (`src/`, `public/`, `tests/`).
> Lo ya completado vive en [COMPLETADOS.md](COMPLETADOS.md) (changelog de una línea por ítem); este documento conserva solo trabajo pendiente.
> La numeración de secciones es correlativa sobre lo pendiente (renumerada el 2026-12-22 al pasar los ítems cerrados a COMPLETADOS.md); las referencias cruzadas de COMPLETADOS usan la numeración vigente al cierre de cada ítem. El orden de ejecución recomendado es la tabla siguiente, no la numeración.
> La sección 1 no es trabajo pendiente: son decisiones vigentes que conviene leer primero al implementar canales.

### Orden de trabajo recomendado

| Orden | Ítem | Tamaño | Depende de |
|---|---|---:|---|
| 1 | §25 Integridad contable formal P0 (Debe=Haber en DB, candado de períodos, invariantes CI, inalterabilidad de asientos) | M | ✅ Cerrado: triggers + candado total + invariantes CI + hash-chain (homólogo Postgres en §6) |
| 2 | §11 SMS transaccional (adaptador Twilio existente: cola, registro y bindings) | S | ✅ Cerrado: cola, registro, bindings de venta/entrega/MP y vencimientos |
| 3 | §20 GMAO: mantenimiento de máquinas (correctivo/preventivo sobre centros de trabajo) | M | Se apoya en centros de trabajo y etapas MES existentes |
| 4 | §21 BI a medida y envíos programados (resumen semanal al dueño por correo) | M | ✅ Cerrado: envíos por worker + fuente stock + pivote + PDF + bot `reporte/tablero` |
| 5 | §10 QR restante: escaneo por cámara y credencial de kiosco | S/M | Etiquetas/remitos con QR ya hechos; falta la lectura |
| 6 | §17 Observabilidad con SLO y presupuesto de rendimiento por pantalla | S/M | `queryStats`, worker-status y salud ya existen; falta tablero/alertas |
| 7 | §16 Optimización de carga: blobs en MeLi/MP, lazy por pestaña, paginación Woo, `import()` por ruta | S/M | Medición HAR ya hecha; el resto es cableado |
| 8 | §9 Gastos de vehículos y empleados (dimensión en el gasto, bitácora con costo/km, rendiciones) | M | Independiente; reutiliza pagos, compras, anticipos y centro de costo |
| 9 | §13 Circuito requerimiento→orden completo (parciales, snapshot al lanzar, aviso al taller) | M | Taller por defecto y guardia anti-duplicado ya entraron |
| 10 | §15 IA aplicada (sugerir respuesta, resumir hilo; compras desde foto/PDF) | M | Bot v2 con herramientas hecho; quedan CRM/Meli, compras por foto y catálogo |
| 11 | §22 Calidad formal (no conformidades, cuarentena, CAPA, evaluación de proveedores/talleres) | M | QC por etapa ya existe; esto lo formaliza |
| 12 | §23 Activos fijos completo (depreciación automática, bajas, revalúo) | M | ✅ Cerrado: automática por worker + cierre mensual, baja por venta y revalúo con asiento |
| 13 | §26 Estados contables completos y valuaciones normativas (EFE, patrimonio, notas, RECPAM, VNR, previsiones, revalúo ME, impuesto diferido) | M/L | EFE + cambios en el patrimonio hechos; RECPAM/diferido/provisiones requieren contador por cliente |
| 14 | §8 Vistas CRUD a schema declarativo (deuda técnica, una por pantalla) | S/M | Bajo riesgo; sin valor de usuario directo |
| 15 | §19 Privacidad y retención de datos personales (Ley 25.326) | M | Logs ya purgan; falta correo entrante/adjuntos y derechos del titular |
| 16 | §27 Seguridad operativa avanzada (restore drills calendarizados con evidencia, auditoría hash-chain, rotación de secretos) | M | Drills + cadena + CI + runbook hechos; pentest externo es proceso comercial con SaaS |
| 17 | §18 Migraciones versionadas expand–contract (`schema_version`) | M | Habilita cortes seguros de §6 sin downtime |
| 18 | §7 Confianza verificable: fases restantes (cupo progresivo; Fase 3 solo con contraparte real) | M | Fases 1/2/2b hechas; el módulo fiduciario sigue apagado por defecto |
| 19 | §3 Bandeja de correo Fase A (`.eml` + webhook inbound; IMAP recién en Fase B) | L | Solo si se pide; es superficie nueva de ataque a diseñar |
| 20 | §6 Migración a PostgreSQL (fachada síncrona sobre worker, base por cliente, co-ubicación) | L | Spike de inventario hecho; falta medir latencia y el driver |
| 21 | §12 WhatsApp completo + campañas Meta/TikTok (plantillas, recibos, media, CPL/ROAS) | L | Requiere aprobación de apps en Meta y TikTok antes que código |
| 22 | §24 Sincronización multi-sede entre bases | XL | Condicional: es el ítem arquitectónicamente más caro; solo con sucursales reales |
| 23 | §28 Tests sobre la capa ORM: fuera el SQL crudo de las suites | M | Higiene continua; conviene antes de más features de datos |
| 24 | §29 Libro legible, aserciones de balance y recurrentes declarativos | M | Primera tranche hecha (runtime + exportación + recurrentes); reglas automáticas como dato quedan pendientes |
| 25 | §30 Árboles jerárquicos: reparentado drag & drop y escala | M | Base del motor hecha (persistencia, teclado, match); drag & drop con validaciones es lo caro |
| 26 | §32 Tesorería operativa (calendario fiscal, alertas de desvío, pago automático de recurrentes) | S/M | Reusa presupuestos, recurrentes y salud operativa existentes |
| 27 | §33 Compras (aprobación de OC por monto, puente pronóstico→OC) | S/M | Umbrales configurables; el pronóstico ya existe en Flujo de Stock |
| 28 | §34 Cobranza sistemática (recordatorios sobre aging) | M | Reusa SMS (§11), correo y el cuadre/aging ya visibles |
| 29 | §35 Conteo cíclico guiado (snapshot→diferencias→ajuste aprobado) | M | ✅ Cerrado: snapshot→carga→ajuste al aprobar, pantalla propia |
| 30 | §37 Documentos: versionado y vencimientos con alerta (ACL y aprobación después) | S/M | Los datos ya están modelados (estados + `fecha_fin`); falta historial, job y circuito |
| 31 | §36 Proyectos: presupuesto vs. real por centro, plantillas y resumen por proyecto | S/M | Reusa §32 (presupuestos) y §21 (envíos programados) |
| 32 | §38 Archivos: búsqueda de texto en adjuntos (el resto, barato) | M/L | La búsqueda requiere pipeline de extracción en el worker |
| 33 | §39 Conversaciones, llamadas y UI (borradores, salud TURN, IA con contexto, reunión desde calendario) | S/M | Pantalla, fijados, tema oscuro y toasts accesibles ya existen; arranca por quick wins |
| 34 | §40 Tienda WooCommerce global multi-empresa (ingesta única + perfiles por empresa/gateway) | L | Dos monotributos sobre la misma tienda; el filtro por gateway por perfil es el paso previo posible |
| 35 | §41 Pedidos: circuito pedido→reserva→remito→venta (estados separados, reserva al ingresar, generación revisable) | M | El espejo hoy mezcla "sin procesar" con "sin facturar" y reserva recién con la venta |
| — | §2 Homologación ARCA/AFIP real | — | Depende del certificado del operador |
| — | §14 Ubicaciones por empresa | M | Condicional explícito: hoy el stock ya se segrega por empresa |
| — | §31 Tareas periódicas del usuario | S | Condicional: solo con pedido concreto que no cubra §21 |
| — | §4 Separación frontend/backend en servicios | — | Decisión posterior de diseño; no bloquea nada |
| — | §5 Integración con sistema externo de manufactura | — | Decisión de arquitectura condicional: no forkar Vagnora |

> Orden por valor aportado sobre esfuerzo requerido (no por numeración §, que se conserva como identificador estable citado por COMPLETADOS.md, DEVELOPMENT_RULES.md y el código). Los criterios de esta priorización viven en §20 de DEVELOPMENT_RULES. Detalle de los completados en [COMPLETADOS.md](COMPLETADOS.md), con la numeración vigente al cierre de cada ítem.
> Los tamaños S/M/L/XL son estimaciones gruesas de planificación, no compromisos.

## 1. Decisiones vigentes de canales — referencia para quien implementa (no es trabajo pendiente)



- Diario **interno por defecto** en canales (fiscal solo a propósito, sabiendo que el CAE se emite después; el import saltea el gate con `validar_fiscal:false`); **predatación permitida dentro de períodos abiertos** (los cierres contables bloquean; fiscales con fecha real de emisión); conversión interno→fiscal solo en Borrador/Presupuesto (una venta interna confirmada se fiscaliza con comprobante nuevo vinculado, no renumerando); numeración interna por tabla `secuencias` y fiscal re-sincronizada contra AFIP (`FECompUltimoAutorizado`) al emitir.




## 2. Homologación ARCA / AFIP en Producción — [PENDIENTE CERT REAL]



### Pendiente
- Validar el flujo completo con certificados reales de Homologación/Producción en `empresa_config` y `afipService.js` (el alta/renovación real en el portal de ARCA es acción del operador).
- Renovación automática de Ticket de Acceso (`WSAA`) ante vencimiento contra el servicio real.

> Completado en mocks (matriz de comprobantes, alertas de vencimiento y Mis Comprobantes recibidos): detalle en [COMPLETADOS.md](COMPLETADOS.md).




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





## 5. Integración con un sistema externo de manufactura — [DECISIÓN DE ARQUITECTURA]



Decisión vigente: **no forkear Vagnora ERP** para integrar un sistema externo de manufactura. La integración es desacoplada, reutilizando la superficie pública ya endurecida:

- **API Keys + webhooks HMAC:** el sistema externo consume la API REST v1 con su API key (whitelist de IP, rate-limit 429 con `Retry-After`) y Vagnora le despacha eventos fabriles firmados (órdenes, etapas, remitos de taller) por los webhooks salientes existentes; los reintentos y la cola de entregas ya existen.
- **Módulo `APP` opcional:** si algún día se requiere UI propia dentro del ERP, entra como módulo opcional más en `moduleRegistry` (con su manifiesto, permisos y `routePrefixes`), nunca como bifurcación del código.


### Criterio de aceptación

- Un evento de orden/etapa de Vagnora llega firmado al sistema externo y es verificable por HMAC; sin clave válida, la API responde 401/429 según corresponda.
- Apagar el módulo (o no instalar la integración) no afecta en nada la operación del ERP.




## 6. Base de datos: migración a PostgreSQL — bases de planificación — [PLANIFICACIÓN]

**Decisión:** se planifica migrar el motor de base de datos a **PostgreSQL aun sin multi-instancia**. Los motivos son propios de una operación single-tenant/clientes por instancia: concurrencia de escritura real sin `database is locked` (SQLite WAL permite lectores concurrentes pero un solo escritor), analítica pesada (reportes e históricos) con planificador serio, operación madura (PITR, `pg_dump` probado, replicación lógica el día que haga falta) y plataforma futura (multi-tenancy o escala horizontal dejan de ser una reescritura). Esta decisión reemplaza al criterio anterior de «migrar solo ante disparador»; el detalle operativo vive en el plan interno de migración.

El costo dominante no es el driver: la capa de datos actual es **síncrona en todas partes** y el driver `pg` es asíncrono. Por eso la estrategia elegida **no** es propagar `await` por todo el sistema, sino una **fachada síncrona sobre un worker dueño de la conexión** (mailbox con `Atomics.wait`): `BaseRepository` conserva su API síncrona, los servicios, listeners, workers y generadores de PDF no cambian, y el costo se concentra en la capa de conexión. Único quiebre a la regla de cero dependencias runtime: entra el driver `pg`, aceptado explícitamente para esta migración.

### Condiciones previas (no negociables)

- **PostgreSQL convive en la misma máquina/datacenter que la app.** Una consulta hoy tarda microsegundos en proceso; contra un servidor remoto agrega 1–30 ms por roundtrip y degrada cada pantalla. En el hosting compartido actual esto implica VPS con ambos procesos, o un Postgres administrado en la misma región; nunca un Postgres «en la nube lejana» contra la app compartida.
- **Una base por cliente** (instancia) en el primer corte: replica 1:1 el modelo actual por archivo (`CREATE DATABASE` / `DROP DATABASE` reemplazan copiar/borrar el `.sqlite`), aislamiento total y migración cliente por cliente. La base compartida con RLS por `empresa_id` queda para una fase posterior si aparece SaaS multi-tenant real.
- **La suite corre contra ambos motores** antes de cualquier corte: ningún cliente pasa a Postgres sin equivalencia verificada.

### Criterios a cambiar y puertas de calidad

Reglas actuales que esta migración cambia explícitamente:

- **Cero dependencias runtime** → excepción acotada: entra el driver `pg`, pineado a versión exacta, solo para esta migración.
- **Hosting compartido** → VPS o Postgres administrado en la misma región que la app; la co-ubicación es condición previa medida, no preferencia.
- **Backup por copia de archivo** → `pg_dump`/`pg_restore` con restauración probada en instancia limpia y RPO/RTO medibles.
- **Instancias por archivo** → una base por cliente con `CREATE DATABASE`/`DROP DATABASE`, con la misma confirmación destructiva de hoy.
- **Tests con archivo efímero** → instancia Postgres efímera en CI; la suite completa corre contra ambos motores sin diferencias.

Puertas técnicas que se fijan antes de codear la capa de conexión:

- **Latencia:** benchmark de Fase 0 con puerta numérica — ninguna consulta caliente degrada más de ~30% contra SQLite con Postgres co-ubicado; sin ese número, la fase siguiente no arranca.
- **Roundtrips:** auditoría de N+1 calientes y presupuesto de consultas por pantalla (cada roundtrip local y cada cruce al worker suman; los loops existentes se batchifican antes de migrar la consulta).
- **Equivalencia monetaria exacta:** sumas de control por tabla (ventas, cobros, asientos, secuencias por empresa/tipo/punto de venta) con diferencia cero; `REAL` y fechas como texto ISO se conservan en fase 1 para no mezclar dos cambios.
- **Driver y entorno:** versión exacta en el manifiesto, credenciales solo por entorno (`DATABASE_URL`) y nunca en respuestas ni logs.

### Plan de migración a PostgreSQL

### Estado actual y acoplamiento (medido)

- `node:sqlite` síncrono en `src/db/connection.js` (pool por nombre de base, WAL, `busy_timeout`); `BaseRepository` expone API síncrona (`get/all/first/create/update/upsert/transaction/paginate`) consumida en **112 archivos** de `src/` (~3.000 sitios de consulta) y **~170 transacciones** síncronas. Esa sincronicidad es el dato central del plan: la fachada sobre worker existe para no tocarla.
- DDL generado por `src/core/schemaBuilder.js` (tipos SQLite, `AUTOINCREMENT`, índices, vistas) + `syncModelColumns` al arrancar; migraciones de datos en `src/db/migrations.js` con SQL dialectal (`INSERT OR IGNORE`, `strftime`, `PRAGMA`).
- Gestión de instancias por archivos: `listDatabases`/`duplicateDatabase`/`deleteDatabase` en `dbManagerService.js` copian/borran `<nombre>.sqlite`; el backup descarga el archivo tras `wal_checkpoint`.
- El modelo ya es empresa-scoped (`empresa_id` en las tablas `SCOPED_BY_EMPRESA_MODELS`), lo que habilita tanto DB-por-cliente como base compartida con RLS.
- **Inventario dialectal ejecutado (spike Fase 0):** `npm run pg:inventory` (`scripts/pgInventory.mjs`, cero dependencias, solo lectura; `--json` para procesar). Foto inicial del spike: 207 hits (10 en módulos); tras la profundización de la capa repo y la pulida de `migrations.js` bajó a **172 hits**, con `INSERT OR` en **0**, `PRAGMA` de 26 a 14 (quedan conexión/`wal_checkpoint`/rebuild) y `lastInsertRowid` solo en los 3 fallbacks sin PK declarada de la capa repo. `db/migrations.js` concentra 109 por la API `prepare/exec` de los backfills (la absorbe la fachada de conexión de la Fase 1). El paso a `RETURNING <pk declarada>` está en `BaseRepository.create`, `QueryBuilder.insert` y los inserts de migraciones (válido en SQLite y Postgres; PK desde el modelo —ej. `sesiones.token`— y fallback `lastInsertRowid` solo si no hay PK declarada). Lectura: sin ORM, profundizando `BaseRepository`/`QueryBuilder`/`schemaBuilder` (placeholders `$n`, `RETURNING`, upserts y dialecto de fechas en un solo lugar) la migración queda acotada a la capa central, `connection.js` y `migrations.js`.
- **Primera tranche de profundización ejecutada:** `src/db/dialect.js` concentra placeholders y `whereJson` por driver (`DB_DRIVER=sqlite|pg` en `env.js`; `pg` aún no activa la fachada), ambos `_prepare` de la capa repo son el único punto de preparación/traducción, `insertMany` existe en QueryBuilder y en `BaseRepository` (misma preparación que `create`), el scope `archivable` excluye archivadas de las lecturas en las 7 tablas que ya tenían el campo (detalle por `findById` intacto), el upsert es atómico con `ON CONFLICT` cuando el modelo declara la `UNIQUE` coincidente, y `src/db/queryStats.js` mide las ejecuciones (lentas sobre `DB_SLOW_QUERY_MS`). Queda en `migrations.js` el grueso dialectal de backfills y el benchmark con puerta numérica de la Fase 0.

### Fases

0. **Spike de la fachada síncrona** (días): prototipo del worker dueño de la conexión con mailbox (`Atomics.wait`) y transakcji con afinidad de sesión (el worker serializa: una transacción abierta retiene al worker hasta su COMMIT/ROLLBACK, sin llamadas reentrantes desde adentro); medición contra SQLite en las consultas calientes (listados, Kardex, reportes) y decisión de driver (`pg` nativo vs. PGlite embebido si el hosting no admite servidor dedicado). Inventario exhaustivo de SQL dialectal (`INSERT OR ...`, `strftime`, `PRAGMA`, vistas, redondeos de `REAL`).
1. **Capa de conexión** (la fase gruesa): `src/db/` gana un segundo driver seleccionable por entorno (`DB_DRIVER=pg`) detrás de la **misma API síncrona** de `BaseRepository` —sin tocar los ~3.000 call sites—; `schemaBuilder` emite DDL Postgres (tipos mapeados: `INTEGER`→`bigint GENERATED ALWAYS AS IDENTITY` en PK, `REAL` se mantiene en fase 1, `TEXT` JSON queda texto en fase 1); migraciones portadas una por una conservando idempotencia; el ALS actual (`runWithDatabase`) sigue llevando base/empresa, ahora resueltos por el worker.
2. **Migración de datos** (1 semana): script SQLite→Postgres leyendo filas con `node:sqlite` y cargando con `COPY`/inserts por lote en orden de dependencias FK, con validación por tabla (conteos, sumas de control en ventas/cobros/asientos, secuencias `(empresa_id, tipo, pv)`), corrida en seco sobre una copia antes del corte.
3. **Equivalencia funcional**: la suite completa corriendo contra Postgres (instancia de test efímera por entorno `DB_DRIVER=pg`); particular atención a reportes pesados (margen, flujo de stock/caja), backups (`pg_dump`/`pg_restore` reemplaza al endpoint de archivo), duplicar/borrar instancias (`CREATE DATABASE` + restore / `DROP DATABASE`) y `EXPLAIN` de las consultas calientes.
4. **Corte y rollback** (por cliente, corte seco): freeze de escritura, migración final, verificación de saldos, deploy con flag PG; rollback = volver el flag a SQLite con el backup previo al corte (sin doble escritura: el período de convivencia es solo de lectura de verificación).
5. **Fase 2 opcional** (post-migración): dinero a `numeric(19,2)`, JSONB donde aplique, RLS si se apunta a base compartida, pooler (PgBouncer) y PITR.

### Criterio de aceptación

- La suite completa pasa contra Postgres y contra SQLite sin diferencias de resultado (mismos conteos y saldos en los tests de negocio), sin haber cambiado la API síncrona de `BaseRepository` ni los call sites.
- Las consultas calientes en Postgres co-ubicado no degradan frente a SQLite (medición de la fase 0 repetida sobre el cliente migrado).
- Un cliente real corre una semana completa en Postgres con backups `pg_dump` restaurados y probados en una instancia limpia.
- El rollback queda ensayado: volver a SQLite desde el backup pre-corte sin perder datos posteriores al corte verificados.

### Riesgos

- Regresiones silenciosas por dialecto (fechas, `INSERT OR IGNORE` → `ON CONFLICT`, redondeos de `REAL`).
- Transacciones largas y anidadas en servicios que hoy asumen sincronicidad (workers, confirmaciones de stock, asientos): con la fachada, una transacción retiene al único worker; transacciones anidadas exigen savepoints o detección explícita, nunca reentrada.
- Latencia si Postgres no convive con la app (ver condiciones previas): es el riesgo operativo principal del plan y se mide en la fase 0 antes de comprometer el resto.
- Superficie de instancias múltiple: sesiones, SSE y workers en memoria suponen una sola instancia; Postgres no resuelve eso solo — requiere además revisar el estado en memoria (salas de llamada, locks de polling) antes de cualquier despliegue multi-instancia.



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



## 8. Vistas CRUD a schema declarativo — [PENDIENTE S/M]

De 97 vistas, 92 ya pasan por un motor del engine y las 5 restantes son las exentas documentadas (POS, login, catálogo público, firmar y fichaje). Pero solo ~30 son declarativas fuertes (`mountEntityView`/`mountViewSchema`/`mountDetailView`); el resto usa `mountPageView` como carcasa con el cuerpo armado imperativamente. La mayoría de esas híbridas está justificada (Conversaciones, consolas de canal, Cronograma, Flujo de Stock, CRM Pipeline, Costos consolidados, Tablero personalizado: la visualización es el producto) y **no se migran**: sería churn con riesgo de regresión sin beneficio.

Sí son candidatas las pantallas que son CRUD de lista puros con filtros propios, donde el schema de entidad ya resuelve búsqueda, filtros, KPIs, paginación y selección masiva:

- **Casos** (`casosView.js`): hoy lista a mano con filtros tipo/estado/prioridad y KPIs; es el espejo exacto de Contactos. La primera a migrar.
- **Etapas** (`etapasView.js`), **Condiciones comerciales y reglas comerciales** (`condicionesComercialesView.js`, `comercialReglasView.js`), **Activos fijos** (`activosFijosView.js`), **ART** (`artView.js`) y **Categorías de contacto** (`categoriasContactosView.js`): listas CRUD con alta/edición por modal y borrado con guarda, cubiertas por `mountEntityView` + `mountFormFields`.

Cada migración conserva rutas, endpoints, permisos y textos visibles; cambia solo quién arma la pantalla. Se hace una por tanda con verificación en navegador y suite en verde, sin tocar las vistas híbridas justificadas.

### Criterio de aceptación

- Cada pantalla migrada monta con `mountEntityView` (o `mountViewSchema` donde aplique) sin `bodyHtml` imperativo propio para la lista.
- Filtros, KPIs, búsqueda, selección masiva y acciones por fila quedan equivalentes a la versión anterior, verificados en navegador.
- `auditRules` sigue en cero y la suite completa pasa.


## 9. Gastos de vehículos y empleados — [PENDIENTE M]

Hoy no hay carga específica de gastos por vehículo ni por empleado: Flotas registra vehículos (patente, transportista y vencimientos de VTV, seguro y ruta) y hojas de ruta, pero sin combustible, kilómetros ni mantenimiento; un gasto de vehículo se carga como compra al proveedor o pago de Tesorería con `categoria_gasto` en texto libre, identificado solo por el concepto y, si se completa, por el `centro_costo` del asiento. En RRHH existen anticipos de sueldo (con descuento en la liquidación), pero no hay rendición de viáticos ni reintegros: salen como pago genérico o anticipo, sin comprobante rendido ni aprobación. El agrupado contable por centro de costo ya existe y es la base de los reportes.

Alcance:

- **Dimensión en el gasto existente** (sin tabla nueva): `vehiculo_id` y `empleado_id` opcionales en pagos de Tesorería y en compras de gasto. El `centro_costo` del asiento se deriva solo («Vehículo PAT-XXX» / «Empleado LEG-001») para que Contabilidad reporte por centro sin tocarla.
- **Bitácora de vehículo**: cargas de combustible con odómetro y litros (fecha, vehículo, odómetro, litros, monto, proveedor). Con dos lecturas de odómetro salen el costo por kilómetro y el consumo (km/litro); el monto sigue saliendo por la compra/pago vinculado.
- **Rendición de empleado**: tabla `rrhh_rendiciones` (empleado, fecha, concepto, monto, comprobante adjunto reutilizando Mis archivos, estado Pendiente/Aprobada/Rechazada). Al aprobar, crea el pago de Tesorería y, si corresponde, se compensa contra anticipos en la liquidación.
- **Reportes**: costo por vehículo (combustible + peajes + mantenimiento), costo por km y gasto de personal por empleado/categoría en Tesorería y Contabilidad reutilizando el centro de costo existente.

### Criterio de aceptación

- Los campos nuevos son opcionales: todo gasto histórico y todo flujo actual (pago, compra, liquidación) sigue funcionando sin cambios.
- El costo por km se calcula entre dos lecturas de odómetro y cuadra contra las compras/pagos de combustible del período.
- Una rendición aprobada genera un único pago (idempotente ante re-aprobación) y las rechazadas no generan movimiento.
- Los reportes por vehículo y por empleado cuadran contra Tesorería y contra el libro por centro de costo.


## 10. QR: dónde falta y qué se suma — [PENDIENTE S/M]

Hoy el QR existe en cuatro lugares: la factura fiscal con CAE (payload oficial), el sello de firma documental en PDFs firmados, el alta de 2FA (`otpauth://`) y el motor de etiquetas (que lo soporta como tipo de elemento, aunque **ningún preset lo usaba**: el de ubicación se llamaba «QR + Código» y traía solo código de barras).

Alcance:

- **Etiquetas**: QR en los presets de ubicación (código de la ubicación para resolverla al escanear) y quant/bulto trazable; presets nuevos de par de calzado (40×20, un canal) y doble canal 50×30 en 2 columnas; envío ecommerce 100×150 y 100×100 para despacho (canal, orden externa, destinatario completo, transportista, tracking, bultos) alimentados desde la operación de entrega y la venta.
- **Documentos operativos impresos**: QR en remitos (entrega, a taller, recepción) y órdenes con la ficha correspondiente, para escanear el papel en depósito/taller sin tipear el número; recibos de cobro/pago y órdenes de compra/producción en la misma línea.
- **Enlaces a terceros**: QR en los modales de compartir de portal público y firma, para que el cliente escanee en vez de tipear la URL larga.
- **Lectura**: escaneo QR por cámara en la app (hoy el escaneo global es solo lector HID de teclado; la cámara solo se usa para llamadas) y credencial QR/NFC del empleado para el kiosco de fichaje, junto al plan de identificación NFC/RFID.

### Criterio de aceptación

- Los presets con QR imprimen legibles en los tres exportadores (ZPL, TSPL y PDF) y el valor escaneado resuelve la entidad correcta (ubicación, quant, producto).
- Todo documento operativo nuevo con QR abre su ficha al escanearse con el escaneo global.
- Sin regresión: los presets y documentos existentes conservan tamaño, campos y cantidades por copia.


## 11. SMS transaccional (y MMS descartado) — [COMPLETADO]

El envío de SMS está construido a medias: existe el adaptador Twilio (`proveedoresTransaccionalesService.js`, con credenciales cifradas y degradación legible sin configurar) y su pantalla en Integraciones → Proveedores transaccionales, pero **nada llama hoy al adaptador**. MMS se descarta para Argentina: el soporte de los carriers locales vía Twilio es muy limitado, la media exige URL pública (los adjuntos del sistema van autenticados) y cuesta más que el SMS; el reemplazo natural ya existe — WhatsApp (webhook de Meta y links `wa.me`) para foto/documento y el SMS con link al portal público para ver remitos o facturas.

**Avance ✅**: `enviarSms`/`encolarSms` sobre el adaptador existente con normalización E.164 (`normalizarTelefonoE164`: local AR de 10 dígitos → `+54 9…`), cola `sms_salientes` en el worker con tabla `sms_envios` (proveedor, id externo, estado, intentos; reintento solo ante error de red/5xx — 401/403 cortan como `fallido`, sin proveedor queda `omitido` legible) e idempotencia por evento+referencia+teléfono. Bindings opt-in por evento (`sms_eventos_json`, interruptores en Proveedores transaccionales): venta confirmada, venta entregada/despachada y pago MP en revisión — solo encolan, nunca rompen el flujo de origen. **Cierre ✅**: binding de vencimientos (`encolarAvisosVencimientos`, dentro de la misma cola): cheques de terceros en cartera próximos a vencer y facturas por cobrar con saldo, deduplicados por referencia con la fecha de vencimiento para no repetir avisos día a día. Verificado en `tests/smsTransaccional.test.js`.

Alcance:

- **Método de envío y normalización**: `enviarSms()` sobre el adaptador existente, con normalización del teléfono del contacto a formato internacional E.164 (hoy es texto libre).
- **Cola y registro**: cola `sms_salientes` en el worker compartido con reintentos (solo ante error de red o 5xx; 401/403 cortan y se reportan) y tabla de registro por envío (proveedor, id externo, estado), mismo patrón que las notificaciones salientes de Slack.
- **Bindings transaccionales acotados**: venta confirmada/aviso de envío con tracking, vencimientos (cheques y obligaciones) y pago en revisión de Mercado Pago. Mensajes cortos de un segmento (≤160 caracteres), sin marketing.
- **MMS**: no se implementa; el adjunto rico va por WhatsApp o por link al portal en el cuerpo del SMS.

### Criterio de aceptación

- Sin proveedor configurado, todo degrada con el mensaje legible existente y ningún flujo se bloquea.
- Cada envío queda registrado con estado y hora; un evento nunca genera dos SMS ante reintentos del worker.
- Los bindings son opt-in por evento y el costo queda acotado a avisos transaccionales cortos.


## 12. WhatsApp nativo completo y analítica de campañas Meta/TikTok — [PENDIENTE L]

WhatsApp hoy entra y sale: webhook público firmado con deduplicación y atribución Click-to-WhatsApp (`ctwa_clid`, UTM) hacia la Bandeja, y envío por Cloud API como texto libre (con fallback `wa.me` y estado `Uncertain` sin configurar). Falta el paquete nativo completo: **plantillas aprobadas** de utilidad/marketing con variables y botones (Meta solo acepta texto libre dentro de la ventana de 24 h desde el último mensaje del cliente), **recibos de estado** del webhook (`delivered`/`read`/`failed`, hoy ignorados) reflejados en el outbox, **media entrante** descargada y guardada como adjunto (hoy llega como texto `[Imagen]`/`[Audio]`) y **media saliente**. La guía de configuración paso a paso está en [INTEGRACIONES.md](INTEGRACIONES.md#whatsapp--meta-guía-paso-a-paso).

En campañas, el CRM ya captura el extremo final (`utm_*` + `ctwa_clid` por oportunidad y conversión por campaña con leads, ganados, monto y tasa), pero no hay capa de inversión: sin gasto no hay CPL ni ROAS reales. El alcance:

- **Datos**: tablas `campañas_publi` (plataforma Meta/TikTok, cuenta, id externo, nombre, objetivo, estado) y métricas diarias por campaña (impresiones, clics, gasto en su moneda, CTR, CPC, conversiones), credenciales cifradas y sincronización horaria por el worker compartido (las APIs devuelven el día cerrado; nada de tiempo real).
- **Conectores**: Meta Marketing API (insights por campaña y día, token de system user con renovación automática) y TikTok Marketing API (reporte integrado, access/refresh token rotado). Ambos de solo lectura.
- **Cruce**: `utm_campaign` + `ctwa_clid` unen los leads del CRM con la campaña pagadora; el reporte cruza gasto (plataforma) contra ganados y monto ganado (verdad interna: ventas del CRM) para CPL, costo por oportunidad ganada y ROAS por campaña y día, en solapa propia de Analíticas.
- **Requisitos externos**: app de Meta aprobada con `ads_read` y negocio verificado, y app de TikTok aprobada con cuenta publicitaria. Los tiempos los pone la revisión de cada plataforma, no el código; la preparación comercial puede empezar ya (ver guías en INTEGRACIONES.md).

### Criterio de aceptación

- Una plantilla aprobada se envía desde el CRM con variables y el envío queda registrado con su recibo de entrega/lectura cuando Meta lo informa.
- La media entrante se ve y se descarga desde la conversación, sin perder el texto ni la atribución del referral.
- La solapa de campañas muestra por campaña y día el gasto de la plataforma junto a leads, ganados y monto del CRM, con CPL y ROAS que cuadran contra ambas fuentes.
- Sin credenciales (o vencidas), la pantalla degrada con el error legible y la última foto sincronizada, nunca con ceros silenciosos.


## 13. Circuito requerimiento → orden → etapas: arreglos restantes — [PENDIENTE M]

Ya entró la base: el requerimiento tiene taller por defecto (precedencia receta → requerimiento → configuración de etapa al crear la orden), la API valida que el contacto sea taller, hay guardia que impide lanzar una segunda orden sobre el mismo requerimiento, la reasignación de taller recalcula la tarifa snapshot y se bloquea con saldo enviado o compra ya imputada, y la ficha de la orden tiene asignación masiva a etapas sin taller. Queda planificado:

**Estado verificado (2026-12-26):** (a) la **recepción parcial de etapa ya existe** (cantidades aceptada/rechazada/merma acumuladas sin consumir insumos hasta la recepción final, con registro de desvíos) — es distinta de las órdenes parciales contra requerimiento de abajo, que siguen pendientes; (b) la orden tiene `snapshot_json` que se congela al pasar a En Proceso (snapshot de impresión), pero el **recálculo de insumos contra la receta vigente al lanzar** con aviso de diferencia sigue pendiente; (c) al terminar/completar una etapa se crean **tareas internas**, pero el aviso al taller (link de portal + notificación al asignar/reasignar) no existe; (d) el modal previo de lanzamiento y la propagación taller/fecha en presupuesto→curva→requerimientos siguen pendientes.

- **Lanzamiento con paso previo**: «Lanzar Orden de Producción» hoy crea la orden en un clic sin elegir taller, lote ni fecha objetivo. Pasar a un modal previo con esos datos (taller por defecto del requerimiento preseleccionado, fecha de inicio/objetivo editables), reutilizando el alta de orden.
- **Órdenes parciales contra cantidad pendiente**: la guardia actual bloquea cualquier segunda orden; el flujo completo calcula el pendiente (líneas del requerimiento menos órdenes activas ya lanzadas) y permite lanzar parciales hasta agotar la cantidad, con el estado del requerimiento derivado (En Producción → Entrega Parcial → Entregado) sin edición manual.
- **Snapshot de insumos al lanzar**: si la receta cambia después de creado el requerimiento, su snapshot queda viejo hasta editar el pedido. Al lanzar la orden se debe recalcular contra la receta vigente (o avisar la diferencia) y dejar constancia en la orden.
- **Aviso al taller al asignar o reasignar**: generar el enlace de portal de la etapa automáticamente y notificar (correo/tópico) cuando una etapa recibe taller por primera vez o cambia, en línea con las comunicaciones fehacientes de la §7.
- **Flujo presupuesto → curva → requerimientos**: `createPedidosFromCurva` no propaga taller por defecto ni fecha estimada por grupo; alinearlo con el alta manual de requerimiento.

### Criterio de aceptación

- Lanzar una orden parcial dos veces no supera la cantidad del requerimiento, y el estado del requerimiento refleja lo lanzado sin intervención manual.
- La orden lanzada consume insumos de la receta vigente al momento del lanzamiento, con la diferencia visible si el snapshot del requerimiento venía viejo.
- Asignar un taller a una etapa sin taller deja el enlace de portal del taller disponible sin pasos manuales extra.


## 14. Ubicaciones por empresa: segmentar el catálogo de depósitos — [PENDIENTE M · condicional]

**Estado actual:** `ubicaciones` es catálogo compartido (`sharedByEmpresa`, `empresa_id` nullable, `UNIQUE(empresa_id, codigo)`), igual que productos y plan de cuentas. El stock ya queda segregado por empresa en `stock_quants` y `movimientos_stock` (cada empresa consume y exhibe solo sus quants), y los fallbacks por código (`DEP-CENTRAL`, `PROD-TERM`) resuelven sobre ese catálogo único. El `ubicacion_id` del punto de venta se guarda pero ningún flujo lo consume hoy (Ventas usa la ubicación de la venta y el POS la de la sesión de caja).

**Por qué no ahora:** ambas empresas operan del mismo depósito físico y no hay contaminación contable — la segregación ya existe donde importa (el stock). Segmentar obligaría a sembrar el árbol de ubicaciones por cada empresa nueva y a garantizar los fallbacks por código en cada una, sin beneficio actual.

**Disparador para activarlo:** depósitos físicamente separados por sociedad, usuarios de una empresa que no deben ver las ubicaciones de la otra, o una exigencia de custodia separada.

**Trabajo cuando se active:** pasar `ubicaciones` a empresa-scoped (`empresa_id` notNull) con migración que asigna las compartidas a la primera empresa y siembra copia del árbol en cada alta de empresa (`createEmpresa`), incluidos `DEP-CENTRAL`/`PROD-TERM`/`VIRT-*`; el árbol (`parent_id`) queda dentro de la empresa; los fallbacks por código resuelven por empresa sin cambios de firma en los consumidores.

### Criterio de aceptación

- Cada empresa lista y opera solo con sus ubicaciones; el fallback de entrega resuelve `PROD-TERM`/`DEP-CENTRAL` de la empresa activa.
- El stock histórico conserva su empresa (vive en los quants) y no requiere migración de movimientos.
- Una empresa nueva nace con su árbol de ubicaciones sembrado, sin pasos manuales.


## 15. Expansión de IA sobre el motor multi-proveedor — [EN CURSO]

Con `IaService` (Gemini, OpenAI y Claude cifrado por empresa, rate-limit y feature flag) ya operativo como V1 en Conversaciones, los siguientes frentes reutilizan esa misma base manteniendo siempre la regla de **asistente de consulta o borrador** (nunca confirma asientos, CAE ni movimientos de stock de forma autónoma):

**Avance ✅ — Bot v2 (primer bullet, hecho):** `IaService.preguntarConHerramientas` con herramientas de solo lectura provistas por el bot: el modelo elige UNA herramienta en JSON (`stock_producto`, `ventas_periodo`, `saldo_caja`, `vencimientos`, `ordenes_activas`, `resumen_hoy`), el servidor la ejecuta con sus propios permisos (mismo gate que las pantallas) y la segunda llamada redacta **solo con los datos devueltos**; sin herramienta no inventa datos de la empresa. En el mismo paso, los comandos clásicos del bot quedaron gateados por permiso de su pantalla (antes cualquier usuario autenticado podía pedir `caja`/`costos`): `reporte`/`tablero` ya filtraban por fuente. Verificado en `tests/iaService.test.js` y `tests/crmConversaciones.test.js`. Quedan los bullets de CRM/Meli, compras por foto/PDF, catálogo y conciliación.

- **Bot de Conversaciones v2 (consultas de solo lectura)**: exponer herramientas acotadas de solo lectura sobre los servicios del ERP (stock por SKU, ventas del período, saldo de caja, estado de OPs/requerimientos y vencimientos) para responder en lenguaje natural sin memorizar comandos.
- **CRM y Preguntas de Mercado Libre / WhatsApp**: botón *«Sugerir respuesta»* que pre-llena el borrador leyendo los últimos mensajes y el stock/precio real del producto consultado (con envío manual del operador), y botón *«Resumir hilo»* para guardar una nota interna en CRM o Casos/RMA.
- **Carga de Compras desde PDF/foto de factura (Visión multimodo)**: extraer CUIT, tipo/punto de venta/número, fecha, líneas, IVA y percepciones para pre-llenar un borrador de Compra que el usuario revisa y confirma.
- **Catálogo y Canales (WooCommerce / Mercado Libre)**: botón *«Redactar descripción»* en la ficha de plantilla usando sus atributos reales (categoría, variantes, UDM).
- **Conciliación bancaria / MP y analítica MRP**: sugerir `plan_cuenta_id` o categoría de gasto en movimientos sin regla previa, y generar resúmenes bajo demanda en Costos Consolidados y Scorecard de Talleres.

### Criterio de aceptación

- Ningún flujo de IA ejecuta escrituras fiscales, contables o de stock sin confirmación explícita del usuario; toda sugerencia nace como borrador o texto editable.
- Cada frente respeta el aislamiento por empresa, el feature flag de su módulo y el rate-limit por usuario, degradando con mensaje claro cuando la IA está apagada o sin clave.


## 16. Optimización de carga, listados e integraciones — [PENDIENTE M]

Ya se recortaron `raw_json`, `meta_data_json` y `snapshot_json` de los listados que no los consumen en pantalla (`listWooPedidos`, `listWooProductos`, `listWooClientes`, `listWooCupones`, `listMeliPublicaciones`, `listarMovimientos`, `listVentas`, `listCompras`, `listOrdenesCompra`, `listOrdenes`) y se pasó el vínculo inline de productos WooCommerce a actualización en el lugar sin recargar la vista. Quedan pendientes las siguientes mejoras detectadas en el HAR de `/woo` y en la auditoría de módulos:

- **Recorte de blobs en `listMeliOrdenes` y `listarPagos` (MP)**: exponer endpoint de detalle por ID (o proyección mínima para `desgloseImpuestosPago`) para quitar `raw_json` y `billing_info_json` de ambos listados sin romper `meliView.js` ni `mpView.js`. Corregir también `listMeliPublicaciones` para que aplique el filtro `tienda_id` que recibe el wrapper.
- **Carga lazy por pestaña en integraciones (`/woo`, `/mercadolibre`, `/mercadopago`)**: hoy `/woo` dispara 18 llamadas API en paralelo al entrar aunque se vea una sola solapa, y vuelve a dispararlas tras sincronizar. Cargar cada pestaña bajo demanda y evitar recargar catálogos maestros (`ubicaciones`, `diarios`, `terminos-pago`, `metodos-pago`, `cuentas`) al terminar un sync.
- **Paginación real en servidor para `/api/woo/pedidos` y `/api/woo/productos`**: conectar el `limit`/`offset` ya soportado en el backend con búsqueda y paginación en `wooView.js` para no traer todo el histórico en una sola petición.
- **`import()` dinámico por ruta en módulos del frontend**: hoy en `/woo` se descargan vistas no usadas (`configView.js`, `contactosView.js`, `integracionesView.js`) por imports estáticos en `public/modules/*/index.js`. Pasar las vistas pesadas a `import()` por ruta reduce el JS inicial.
- **Cache-busting por prefijo `/v/<buildId>/` en `server.js`**: dado que el proxy/CDN de Hostinger aplica `Cache-Control: public, max-age=604800` a `.js` y `.css`, servir el árbol con prefijo versionado por deploy evita módulos viejos en caché del navegador y permite aprovechar esos 7 días de caché de forma segura.

### Criterio de aceptación

- Ningún listado de integración ni documento ERP devuelve `raw_json`, `billing_info_json` ni `snapshot_json`; esos campos se sirven únicamente en los endpoints de detalle o impresión PDF.
- Abrir `/woo`, `/mercadolibre` o `/mercadopago` solicita únicamente los datos de la pestaña activa y no descarga vistas de otros módulos.
- Tras un deploy con caché CDN activa, el navegador carga automáticamente el árbol JS/CSS nuevo sin requerir *Disable cache* ni `Ctrl + Shift + R`.

## 17. Observabilidad con SLO y presupuesto de rendimiento por pantalla — [PENDIENTE S/M]

Criterio en `DEVELOPMENT_RULES.md` §20. Ya existen salud/umbrales de backups (`backupRestoreService`), estado del worker compartido (`GET /api/sistema/worker-status`) y la instrumentación de consultas (`queryStats` + `DB_SLOW_QUERY_MS`). **Avance (primera tranche):** atraso por cola en `getStatus` (`atrasoSeg`/`atrasoMaxSeg`), `consultas_db` (con ventana de lentas en la última hora) en `worker-status` y en la UI «Cola y salud», umbrales `alerta_cola_atraso_seg`/`alerta_consultas_lentas_hora` en el estado operativo y evento `sistema.alerta` deduplicado por código para avisar por Slack/webhooks. Segunda tranche: **presupuesto por ruta** — el router declarativo etiqueta cada ejecución con `METODO patron` (ALS en `queryStats`), `worker-status` y la UI exponen el top de rutas por consultas/lentas, y hay gate CI del listado de ventas paginado (≤30 consultas, `tests/perfBudget.test.js`). Falta generalizar:

- **Tablero de plataforma**: colas del worker con atraso (encolados más viejos por cola), últimas corridas, lentas de consultas y estado operativo en una sola pantalla de Configuración.
- **Alertas por umbral**: atraso de cola, consultas lentas sostenidas y worker detenido avisan por Slack/correo con la misma regla de umbrales de backups.
- **Presupuesto por pantalla**: roundtrips/consultas por ruta caliente (listados, POS, integraciones) medidos con `queryStats`; puerta en CI solo para los listados calientes ya instrumentados, para no volverla ruido.

### Criterio de aceptación

- Un atraso de cola o una consulta lenta sostenida se ven en el tablero y generan el aviso configurado.
- Abrir una pantalla caliente no supera su presupuesto declarado sin que la revisión lo note (medición antes/después en el PR).

## 18. Migraciones versionadas expand–contract — [PENDIENTE M]

Hoy `syncModelColumns` solo agrega columnas y las transiciones de modelo siguen el protocolo manual de 3 pasos (§15 de DEVELOPMENT_RULES). Para bases vivas (y para el corte a PostgreSQL de §6) hace falta versionado explícito:

- **Tabla `schema_migraciones` por base** (una fila por paso aplicado, con fecha y detalle), creada al arrancar y consultada por el ejecutor de pasos. **Avance:** el registro por paso con atomicidad por savepoint y reporte de fallas ya está implementado (`ejecutarPasoMigracion` + `conTransaccion` en `migrations.js`, con tests sobre bases viejas en `tests/migrationsOldDb.test.js`); falta el protocolo expand–contract para cambios de schema futuros.
- **Expand–contract**: cada cambio va en dos despliegues —primero se expande (columnas/tablas nuevas conviven con las viejas), los datos se backfillean idempotentes, recién después se contrae (se retiran las viejas)—, conservando el patrón actual de backfills guardados que nunca impiden el arranque.
- **Rollback por versión**: el paso de contracción es el único irreversible; antes de él, volver atrás es volver el código.

### Criterio de aceptación

- Toda base declara su versión y el arranque aplica solo las migraciones faltantes, en orden, dentro de una transacción por paso.
- Una base vieja (fixture de versión anterior) llega a la versión actual sin perder datos, verificado en test con ambas versiones conviviendo durante la ventana expand.

## 19. Privacidad y retención de datos personales (Ley 25.326) — [PENDIENTE M]

Los logs ya purgan por antigüedad; el resto de los datos personales hoy no tiene ciclo de vida declarado.

- **Clasificación**: qué tablas guardan datos personales (contactos, empleados/legajos, conversaciones, adjuntos, correo entrante) y con qué finalidad.
- **Retención y purga programada**: plazos por tipo de dato en el worker compartido (correo entrante sin vincular y adjuntos huérfanos primero; logs ya existen), con conteo de lo purgado en el log.
- **Derechos del titular**: exportar los datos de una persona y borrarlos (con las excepciones legales: documentación fiscal/contable y laboral que debe conservarse), dejando constancia en auditoría.

### Criterio de aceptación

- Cada tipo de dato personal tiene plazo declarado y una corrida de purga demostrable en test.
- Exportar/borrar un contacto o empleado produce un paquete descargable y deja solo los datos que la norma obliga a conservar, con el borrado auditado.

## 20. GMAO: mantenimiento de máquinas — [PENDIENTE M]

Encaja directo con los centros de trabajo y las etapas MES que ya existen (una máquina es un centro de trabajo que también se mantiene).

- **Órdenes de tarea de mantenimiento**: correctivo (desde una parada o un aviso) y preventivo (por calendario o por contador de horas/unidades), con responsable, prioridad y estado.
- **Repuestos e insumos**: consumo de repuestos de stock por la orden (salida de inventario como cualquier operación), mano de obra interna o de taller externo.
- **Paradas y disponibilidad**: la máquina registra paradas (programadas y no programadas) que alimentan la capacidad de los centros de trabajo y el rendimiento por etapa.
- **Historial por máquina**: ficha con tareas, repuestos y costos acumulados; vencimientos preventivos al calendario unificado.

### Criterio de aceptación

- Una tarea preventiva vencida aparece en el calendario antes de vencer; al cerrarla, el repuesto usado salió de stock y el costo quedó en la ficha de la máquina.
- Una parada no programada reduce la capacidad disponible del centro en el cronograma sin edición manual.

## 21. BI a medida y envíos programados — [COMPLETADO]

Reusa impresión declarativa, bindings de correo y el worker: es el resumen que el dueño abre el lunes a la mañana sin entrar al sistema. **Avance (MVP):** constructor en Configuración → «Reportes a medida» sobre fuentes ventas/compras con allowlists de campos/operadores/agregados vía `ReportesBiService` (nunca SQL del usuario), agrupación y agregados, definiciones guardadas por empresa (`reportes_guardados`) con ejecución/exportación CSV desde la pantalla. Segunda tranche: **tableros** en `/tableros` (Configuración → Tableros e informes en el menú): tabla `tableros_guardados` con widgets que referencian reportes guardados, visualización tabla/gráfico/KPI, ejecución por widget con error aislado y borrado suave, más el preset «Panel del dueño» (`asegurarPanelDueno`, idempotente: KPIs de ventas del mes/cantidad/ticket, ventas por canal y flujos de 14 días). **Cierre ✅**: envíos programados por worker (`envios_programados` + cola homónima, `EnviosProgramadosService`): resumen del dueño (ventas hoy/7 días, compras, caja y bancos, cheques por vencer, stock crítico y pendientes), un tablero o un reporte guardado, con frecuencia diaria/semanal/mensual y hora elegidas por empresa; cada envío sale por `MailService` (queda registrado como correo más, con PDF y CSV adjuntos en reportes) y sin SMTP degrada asentando `ultimo_estado`/`ultimo_detalle` legibles. Suman la fuente **stock** (`productos`, permiso `inventario.ver`), el **pivote de dos dimensiones** (`agrupar2`) y la **exportación PDF** por el motor declarativo (`POST /api/config/bi/exportar-pdf` y botón en el constructor). El bot de Conversaciones suma `reporte <nombre>` y `tablero <nombre>` (ejecutan lo guardado, texto + SVG). Resto menor sin implementar: las proyecciones de lectura CQRS-lite (tercer bullet de alcance), las fuentes BI `ordenes_produccion` y **eventos** (hoy cronograma/calendario del bot son implementaciones custom, no fuentes genéricas) y los resúmenes IA de §15 en Costos Consolidados/Scorecard cuando exista §22 — no bloquean el criterio de aceptación. Verificado en `tests/enviosProgramados.test.js` y `tests/reportesBi.test.js`.
- **Conexión bot↔BI (analizada 2026-12-26, pendiente de implementar):** el bot de Conversaciones ya manda resúmenes de texto (`resumen`, `caja`, `vencimientos`, `stock bajo`, `cronograma`, `costos`, `agenda`) y gráficos SVG como adjunto (`grafico flujo|costos|cronograma|calendario|cuadro|stock`, con renderers genéricos `_svgBarrasBot({titulo, series})` y `_svgListaBot({titulo, filas})` en `conversacionesService`); el bot de Slack responde solo texto Block Kit (`stock|caja|pendientes`). Plan: comandos `reporte <nombre>` y `tablero <nombre>` en Conversaciones que ejecuten la definición/tablero guardado vía `ReportesBiService` y adjunten el SVG reutilizando esos renderers (categoría = primera columna, series = columnas numéricas; KPI = primer agregado); la programación se suma al slice de envíos de arriba mandando el mensaje del bot a un canal/DM en vez de por correo. Equivalencias directas: `grafico flujo` = reportes de ventas/compras agrupados por fecha; `resumen`/`caja` = widgets KPI. Quedan custom: comparativo de costos (servicio propio, no fuente genérica) y cuadro/resumen de stock hasta que exista la fuente stock; cronograma/calendario requerirían fuentes `ordenes_produccion`/eventos en el catálogo BI.

- **Resumen programado al dueño**: ventas, caja, stock crítico, cheques por vencer y pendientes operativos en un correo (o PDF adjunto) con la frecuencia elegida por empresa.
- **Constructor de reportes a medida**: elegir entidad, columnas, filtros y agrupación sobre los listados existentes, con guardado de vistas y exportación PDF/CSV por el motor declarativo.
- **Proyecciones de lectura (CQRS-lite)**: los agregados pesados (margen por canal, flujo proyectado, antigüedad de saldos) se materializan alimentados por eventos de dominio, sin tocar el modelo transaccional ni meter event sourcing.

### Criterio de aceptación

- El resumen llega en horario y frecuencia configurados, registrado como envío más; sin correo configurado, degrada con el mensaje legible existente.
- Un reporte a medida guarda su definición (filtros/columnas) y exporta el mismo PDF/CSV por el motor declarativo.

## 22. Calidad formal: no conformidades, cuarentena y CAPA — [PENDIENTE M]

El QC por etapa actual valida al recepcionar; falta el circuito de calidad formal que audita una planta. **Base verificada (2026-12-26):** la recepción de etapa ya registra cantidades aceptada/rechazada/merma (incluida la parcial) y desvíos con motivo — es el insumo crudo del puntaje — pero no hay NC, cuarentena, CAPA ni scorecard de proveedor/taller como tales (hay que calcularlo desde rechazos, demoras y retrabajos registrados).

- **No conformidad (NC)**: registro con origen (etapa, recepción, cliente), severidad, disposición (aceptar, retrabajar, rechazar, chatarra) y responsable.
- **Cuarentena de stock**: el lote observado queda bloqueado para entregas hasta su disposición (los quants ya segregan por estado; esto lo gobierna).
- **CAPA**: acción correctiva/preventiva derivada de la NC, con vencimiento y verificación de cierre.
- **Evaluación de proveedores y talleres**: puntaje por recepciones (rechazos, demoras, retrabajos) visible junto al scorecard de talleres existente.

### Criterio de aceptación

- Un lote en cuarentena no se puede entregar ni consumir en producción hasta cerrar su disposición.
- Toda NC severa genera su CAPA con vencimiento visible en el calendario; el proveedor/taller acumula el puntaje desde las recepciones reales.

## 23. Activos fijos completo: depreciación, bajas y revalúo — [COMPLETADO]

Hoy existe el alta/edición de activos fijos; falta el ciclo contable completo.

**Cierre ✅**: depreciación mensual automática por worker (`amortizacion_mensual` → `procesarAmortizacionAutomatica`, amortiza el mes anterior con fecha en su último día; idempotente vía `amortizarPeriodo` y con guarda para no amortizar bienes dados de alta después del período) **e integrada al cierre mensual** (cerrar el mes deprecia antes de cerrar; reabrir y recerrar no duplica). **Baja por venta**: con precio y cliente comprador genera el comprobante de venta interno de contado asociado (FX, precio como neto sin IVA, `activos_fijos.venta_baja_id`) más el asiento de baja contra el valor neto contable — el resultado de la operación es precio − valor neto; el cobro efectivo se registra en Tesorería como cualquier crédito y anular la venta no revierte la baja (queda la constancia en observaciones). **Revalúo**: `revaluarActivo` lleva el valor neto contable al destino indicado con asiento nuevo (`revaluo_activo`): diferencia positiva a la *Reserva por Revalúo* (3.1.03 patrimonio, también en la plantilla RI) y negativa a resultado (5.2.07), sin reescribir amortizaciones ya contabilizadas; la constancia queda en observaciones. UI: modal de baja con precio/comprador y acción de revalúo en la grilla de Activos Fijos. Verificado en `tests/activosFijos.test.js`.

- **Depreciación mensual automática**: asiento mensual por activo según vida útil y método declarados, idempotente por período (re-correr no duplica), integrada al cierre mensual.
- **Bajas**: por venta (con comprobante vinculado), robo, daño o descarte, con su asiento de baja y resultado.
- **Revalúo**: ajuste de valor residual/depreciación acumulada con asiento y constancia, sin reescribir la historia.

### Criterio de aceptación

- Cerrar un mes deprecia una sola vez por activo; reabrir y recerrar no duplica asientos.
- La baja por venta genera la venta de contado asociada y el asiento de baja cuadrado contra el valor residual.

## 24. Sincronización multi-sede entre bases — [PENDIENTE XL · condicional]

Hoy cada sede es una isla (una base por servidor local). Este ítem habilita cadenas donde las sedes deben verse entre sí.

- **Modelo**: una sede publica eventos firmados (venta, compra, movimiento de stock, pago) y las demás los consumen por la API pública con clave + webhooks HMAC ya existentes; ninguna base comparte tablas con otra.
- **Resolución de conflictos**: reglas explícitas por entidad (stock nunca negativo por sincronizar tarde, numeración siempre local, precios/canales con sede dueña).
- **Identidades**: catálogo maestro compartido versionado (productos, listas de precios) publicado por la sede administradora, con aplicación idempotente en las demás.

### Criterio de aceptación

- Una venta confirmada en la sede A se refleja en el stock consolidado de la sede B sin duplicar al reintentar la entrega.
- Apagar la sincronización deja cada sede operando sola, sin pérdida ni bloqueo local.

### Disparador para activarlo

Dos o más sucursales que deban compartir stock/precios en tiempo casi real. Sin ese disparador, el costo arquitectónico no se justifica: el resto del roadmap (§6 incluida la co-ubicación) asume una base por cliente.

## 25. Integridad contable formal (P0, siempre activa) — [COMPLETADO]

**Cierre ✅**: los cuatro bullets de abajo están implementados y verificados en CI, incluido el rechazo a nivel base de datos (test §25 DB por capa ORM: por fuera del servicio de asientos no se puede descuadrar, editar ni borrar líneas/asientos confirmados). Queda solo el homólogo diferido en Postgres (§6, condicional): el trigger/constraint va con la migración de motor.

La base ya es seria (partida doble automática, snapshots inmutables, anulación por contra-asiento, secuencias, cierre mensual/de ejercicio, CAE/QR, Libro IVA, LSD/F.931). Lo que separa «confiamos en el código» de «es imposible registrar descuadrado» es integridad a nivel base de datos y cierre formal. **Nada de esto es habilitable: es invariante para toda empresa.**

Clasificación de todo el frente contable/seguridad (qué va siempre, qué se habilita por empresa y qué es condicional):

| Grupo | Ítems | Criterio |
|---|---|---|
| **Siempre activo (no habilitable)** | Debe=Haber garantizado en DB; candado de períodos cerrados en todo flujo; invariantes contables en CI; inalterabilidad de asientos posted | Si se puede apagar, deja de ser integridad: no se configura |
| **Habilitable por empresa/plan** | Estados contables completos (§26), RECPAM, VNR, previsiones, revalúo ME, impuesto diferido, depreciación (§23), drills/exportación de auditoría (§27) | Depende del régimen y tamaño del cliente (RT simplificada vs. NIIF); se activa por `features_json`/módulo |
| **Condicional/diferido** | NIIF plenas (arrendamientos NIIF 16, ingresos NIF 15, consolidación, propiedad de inversión), valor presente/deterioro fino (NIIF 9) | Solo con perfil NIIF plena o grupo; sin ese cliente no se construye |

- **Debe=Haber en la base** ✅: triggers `trg_asiento_*` instalados en `applySchema` —al confirmar se exige líneas y Debe=Haber (tolerancia 0,005)— y `createAsiento` nace Borrador y confirma al final dentro de su transacción, así el flip valida en DB. En Postgres (§6) va el constraint/trigger diferido homólogo.
- **Candado total de períodos** ✅ (verificado): el chequeo vivía en `createAsiento` (punto único por donde postean todos los flujos: ventas, compras, cobros, pagos, MP, cheques, nómina, activos) y se suma el test de cierre mensual en CI. **Arrastre formal** ✅: el chequeo `arrastre_saldo_inicial` de `verificarInvariantesContables` prueba con dos cierres que las cuentas de resultado llegan al nuevo ejercicio en cero y que Resultado del Ejercicio previo = resultado del cierre anterior (test en CI).
- **Invariantes contables en CI** ✅: `tests/contableInvariants.test.js` cubre Debe=Haber por asiento y por período/empresa, CxC e IVA contra el mayor, hash-chain, arrastre formal y **stock valorizado = Bienes de Cambio** sobre el flujo completo compra→recepción→venta→entrega (la recepción debita Bienes contra Compras vía `valuacion_stock` en `domainEvents`; el CMV acredita por el mismo criterio de costo). Las recepciones históricas previas a la valuación dejan brecha visible en el chequeo `stock_vs_mayor`, sin afirmarse un invariante que no se cumple.
- **Libro diario inalterable** ✅: triggers que impiden editar/borrar líneas de asientos Confirmado, borrar el asiento y regresarlo a Borrador (solo Confirmado→Revertido vía contra-asiento; reabrir un cierre de ejercicio revierte su asiento en vez de borrarlo), **encadenado por hash** de asientos confirmados (`hash_secuencia`/`hash_asiento`/`hash_anterior`, trigger que blinda los campos hash, verificación `verificarCadenaHash` + chequeo `cadena_hash` y línea de cadena en el diario legible). El contenido canonizado excluye `plan_cuenta_id` (el remapeo MP sin tocar importes no altera el contenido económico).

### Criterio de aceptación

- Un `INSERT` crudo descuadrado (fuera de los servicios) es rechazado por la base; un documento con fecha en período cerrado es rechazado por cualquier flujo, incluida la importación.
- Cerrar y reabrir un ejercicio deja saldo inicial idéntico al cierre anterior, verificado por test de invariantes en CI.

## 26. Estados contables completos y valuaciones normativas (habilitable por empresa) — [EN CURSO]

Cada ítem se habilita por empresa según su régimen (RT simplificada de PyME alcanza con el primer grupo; NIIF plenas solo para perfiles que lo exijan). La adopción concreta la valida un contador matriculado por cliente —esto es desarrollo de software, no asesoría contable—.

**Avance ✅ — Presentación base de EECC (primer bullet, hecho):** Estado de Flujo de Efectivo por método directo (`getEstadoFlujoEfectivo`: clasifica cada asiento con efectivo por contraparte —activo no corriente→inversión, patrimonio/pasivo 2.2→financiación, resto→operativo— y concilia saldo inicial + flujo neto = saldo según mayor de caja/bancos) y Estado de Cambios en el Patrimonio (`getEstadoCambiosPatrimonio`: inicial/aumentos/disminuciones/final por cuenta patrimonial + resultado del período), en Cierres → «Estados Contables (§26)» con endpoints `GET /api/contabilidad/eecc/{flujo-efectivo,cambios-patrimonio}`. Son reportes de lectura: con el ítem apagado o sin usarlos, el cierre se comporta igual. Ya hechos antes: depreciación (§23 ✅) y revalúo ME/depreciación de diferencia de cambio (§7 Fase 2b ✅). **Quedan**: notas mínimas/revelaciones, RECPAM integral, VNR de inventarios, provisiones (incobrables/vacaciones/contingencias), impuesto diferido, beneficios a empleados e instrumentos financieros (NIIF 9) — todos requieren criterio/contador por cliente antes de automatizar asientos; los condicionales NIIF plenas siguen diferidos. Verificado en `tests/eecc.test.js`.

- **Presentación de EECC (RT 8/9)**: Estado de Flujo de Efectivo completo, Estado de Cambios en el Patrimonio y notas mínimas a los estados contables, sobre el mismo motor de reportes declarativos del balance/estado de resultados.
- **Inflación (RT 6 / NIC 29)**: reexpresión integral en moneda homogénea (RECPAM) de los EECC cuando el cliente está alcanzado por inflación acumulada; los índices IPIM/IPC/UVA ya existen (§7 Fase 2b).
- **Inventarios (RT 17 / NIC 2)**: test de valor neto realizable con provisión por deterioro/obsolescencia y capitalización de gastos indirectos de producción en el costo.
- **Activos fijos (RT 17 / NIC 16)**: depreciación mensual automática, bajas y deterioro — detalle en §23.
- **Provisiones (RT 23 / NIC 37)**: deudores incobrables, vacaciones devengadas y contingencias, con su asiento mensual tipeado.
- **Moneda extranjera (RT 18 / NIC 21)**: revalúo sistemático de saldos al cierre con diferencia de cambio (las cotizaciones ya existen).
- **Impuesto diferido (NIC 12)**: diferencias temporarias contable vs. impositivo, solo perfiles alcanzados.
- **Beneficios a empleados (NIC 19 / RT 16)**: provisión de vacaciones proporcionales e indemnizaciones devengadas sobre la liquidación existente.
- **Instrumentos financieros (NIIF 9)**: valor presente/descuento y deterioro crediticio de la cartera (cheques/eCheqs y cuentas por cobrar), como profundización del revalúo ME.
- **Revelaciones (NIC 24 / NIC 10)**: partes relacionadas y control de hechos posteriores al cierre, como reporte de notas con respaldo del libro.
- **Solo perfil NIIF plena o grupo**: arrendamientos (NIIF 16), ingresos por contratos (NIF 15), consolidación con eliminaciones entre multi-empresas y propiedades de inversión. Condicionales: sin ese cliente no se construyen.

### Criterio de aceptación

- Con el ítem apagado, el cierre mensual/de ejercicio se comporta exactamente como hoy.
- Cada estado/valuación habilitado cuadra contra el mayor (flujo de efectivo reconcilia caja y bancos; el revalúo ME deja la diferencia de cambio asentada y reversible al tipo siguiente).

## 27. Seguridad operativa avanzada (base siempre activa, drills por plan) — [EN CURSO]

La base de seguridad ya existe (credenciales cifradas en reposo, 2FA obligatorio para admins, ACL por permiso, backups con ensayo de restore verificable, auditorías propias en CI). Falta la capa operativa:

**Avance ✅ — capa operativa hecha**: restore drills calendarizados con evidencia (`restore_drills` + cola mensual del worker + ejecución manual con step-up; drill vencido/fallido alerta en el estado operativo vía `sistema.alerta`), auditoría por entidad con hash-chain verificable y exportable (`GET /api/config/auditoria/{verificar,exportar}`), escaneo de dependencias en CI (`npm audit --audit-level=high` sobre lockfile versionado, repo sin dependencias externas) y runbook de rotación de secretos e incidentes en `docs/SEGURIDAD_OPERATIVA.md`. Queda solo el pentest externo, que es proceso comercial y se agenda con SaaS multi-cliente. Verificado en `tests/backupRecovery.test.js` y `tests/auditoriaCadena.test.js`.

- **Restore drills calendarizados con evidencia**: ensayo periódico programado (cola del worker, mensual por defecto) que restaura el último backup en una base temporal, verifica integridad/conteos y registra evidencia (duración, RPO real, resultado) en una tabla auditable; si el drill vence sin correr, alerta por el estado operativo (§17). Reusa `BackupRestoreService.verificarDesdeBuffer`.
- **Logs de auditoría append-only con hash-chain**: la auditoría por entidad pasa a ser tamper-evident (cada fila encadena el hash de la anterior) y exportable; la inalterabilidad fuerte de asientos cerrados (§25) comparte el patrón.
- **Escaneo en cada merge**: análisis de dependencias y secretos en CI como complemento de `auditRules`/`audit:security`; el pentest externo es proceso comercial (no código) y se agenda cuando haya SaaS.
- **Rotación de secretos e incidentes**: política y runbook documentados (rotación de `SECRET_TOKEN`/`DB_MASTER_KEY` y credenciales de canal, respuesta ante compromiso), requisito para vender SaaS; el software solo expone el estado (diagnóstico de entorno ya existe).

### Criterio de aceptación

- Un drill vencido o fallido aparece como alerta en el estado operativo y en Slack (`sistema.alerta`).
- Alterar una fila histórica de auditoría rompe la cadena y se detecta al verificar/exportar.

## 28. Tests sobre la capa ORM: fuera el SQL crudo de las suites — [EN CURSO]

Criterio en `DEVELOPMENT_RULES.md` §20. Inventario medido (2026-12-26): **15 archivos** de `tests/` usan `prepare`/`exec` contra la conexión. Clasificación y plan por fases:

- **Fase A (hecha):** aserciones y escrituras migrables en `mapeoProductos` (updates legacy vía `QueryBuilder`, `PRAGMA table_info` vía `columnasDeTabla`), `cct` (inserts legacy vía `QueryBuilder.insert`) y `migrationsOldDb` (lecturas/conteos vía repos, existencia vía `existeTabla`). Esos tres archivos ya no tienen `.prepare(`.
- **Fase B (hecha):** migradas las aserciones/escrituras restantes (`secuencias`: insert legacy vía `QueryBuilder`; `smtpAndReauth`: lectura vía repo; `tiposComprobanteNotas`: `PRAGMA` vía `columnasDeTabla`). Tras la fase, `.prepare(` en `tests/` solo aparece en el nombre del propio test de arquitectura.
- **Fase C (hecha):** gate `Regla 1 - ORM Tests` en `auditRules.mjs` — error si un test usa `.prepare(` contra la conexión (los `.exec(` de fixtures DDL quedan permitidos como excepción documentada); el archivo `ormArchitecture.test.js` está exento porque su nombre describe la regla.
- **Excepciones permanentes (justificadas, no migran):** fixtures DDL sobre `DatabaseSync(':memory:')` al testear el propio `QueryBuilder` (`solid`, `repoDeepening`, `perfBudget`, `importExportSearch`); simulación de bases legadas pre-modelo (`ALTER`/`INSERT` legacy en `mapeoProductos`, `cct`, `migrationsOldDb`); verificación de integridad a nivel archivo/DB (`restoreCheck`, `PRAGMA` vía helpers de `dialect.js`, corrupción de ZIPs). **Sin excepción para la lógica de negocio ni para los triggers**: la verificación de `prepare` en tests §25 (rechazo a descuadrar/tocar asientos confirmados) y de la cadena de auditoría (§27) va por `BaseRepository`, la misma capa ORM que producción —los triggers/checks viven en la DB y disparan igual—, así las pruebas corren bajo las mismas condiciones que el sistema real.

### Criterio de aceptación

- Ningún test nuevo abre la conexión para consultar datos de negocio: lee/escribe por servicios, repos o `QueryBuilder`.
- La Fase C deja el gate en verde con la lista de excepciones cerrada y justificada en el script.

## 29. Libro legible, aserciones de balance y recurrentes declarativos — [EN CURSO]

Cuatro ideas de la contabilidad en texto plano, traducidas a este ERP (sin copiar su modelo de archivo único ni su interfaz):

- **Aserciones de balance como invariantes chequeables** ✅: `AsientoService.verificarInvariantesContables` (`GET /api/tesoreria/invariantes-contables`) prueba en runtime que ningún asiento confirmado descuadra y que el período cuadra; las aserciones configurables por empresa (`empresa_config.invariantes_saldo_json`: `{cuenta_codigo, tipo: min|max|igual, valor}`) se evalúan contra el mayor en su naturaleza. Es la versión declarativa y continua de los tests de §25. **Cableado operativo** ✅: el estado operativo (`BackupRestoreService.getEstadoOperativo`) incluye las invariantes en `metricas.invariantes_contables` y las duras (balance, cadena hash, arrastre, aserciones configuradas) disparan `sistema.alerta` deduplicado por código; la brecha `stock_vs_mayor` se muestra sin alertar (deuda histórica conocida).
- **Transacciones automáticas por reglas** (pendiente): hoy los efectos viven en `domainEvents` (código). El paso siguiente es declarar en datos las reglas simples de imputación (categoría → cuenta, canal → cuenta) editables y auditables desde Configuración, manteniendo el motor de eventos como ejecutor.
- **Transacciones periódicas** ✅: plantillas `asientos_recurrentes` (día del mes + líneas) generadas por el worker `asientos_recurrentes` como **borrador revisable** antes de confirmar, idempotentes por período (`ultimo_periodo`). Base para depreciación (§23), provisiones (§26) y sueldos sin lógica repartida en cada servicio. **Pantalla de administración** ✅ (`/contabilidad/planificacion`: alta/edición con editor de líneas, activación y generación manual de vencidos); cada plantilla espeja además su proyección de flujo de caja en Tesorería, sin doble carga.
- **Diario legible y exportable** ✅ (primera forma): `GET /api/tesoreria/diario-legible` exporta el libro en texto plano (un bloque por asiento, Debe/Haber alineados, totales que cuadran contra el mayor) descargable y auditable fuera del sistema. El encadenado por hash de §25/§27 se apoya en esta misma representación.

### Criterio de aceptación

- Una aserción configurada que no cumple aparece en el estado operativo y en `sistema.alerta` sin tocar código.
- El diario exportado de un período totaliza igual que el balance de sumas y saldos del mismo rango.
- Una plantilla recurrente vencida genera exactamente un borrador por período; confirmarlo dos veces es imposible por estado.

**Profundización (análisis incorporado):** el principio organizador es «diario inmutable + cuentas dimensionales + aserciones permanentes», no el formato de texto. Pendientes concretas en este marco:

- **Valuación formal de stock** ✅ (base): la recepción debita Bienes de Cambio contra la cuenta de Compras (asiento `valuacion_stock` desde `domainEvents`, idempotente por operación y revertido al anular), la devolución NC a proveedor y los ajustes ingreso/egreso siguen el mismo puente, y la entrega sigue acreditando por CMV con el mismo criterio de costo (lote/promedio). El chequeo `stock_vs_mayor` suma el subdiario con signo por ubicación (traslado interno netea) y costo espejo del CMV; el flujo completo reconcilia en CI. Pendiente: recepciones históricas sin asiento (brecha visible, no afirmada) y el test de VNR/deterioro de §26 sobre esta base.
- **Dimensiones del asiento:** contacto, centro de costo y cuenta de tesorería ya son campos de la línea; ubicación y lote viven en los movimientos de stock referenciados por la operación. El libro mayor por dimensión (ya existe por centro de costo) es el reporte, sin consultas especiales por módulo. **Avance:** `getMayorPorDimension` + `GET /api/tesoreria/mayor-dimension` (centro de costo, contacto, cuenta de tesorería, cuenta del plan).
- **Cuentas memo / postings virtuales:** reservas de stock (`cantidad_reservada`), cheques en cartera, retenciones sufridas y el puente transitorio de MP ya operan como cuentas de control; formalizar cuáles son memo (informativas, fuera del balance principal) para no contaminar los invariantes. **Avance:** flag `es_memo` en el plan de cuentas; el balance de sumas y saldos (y por derivado el estado de resultados) las excluye, el libro mayor de la cuenta las sigue mostrando. La puente transitoria de MP (1.1.09 y sus subcuentas) ya se crea/asegura como memo en templates y en el servicio de MP.
- **Presupuesto vs. real por centro de costo** ✅: presupuesto mensual cargado como dato (cuenta × centro × período) comparado contra el real de los asientos, con pantalla en `/contabilidad/planificacion` (selector de período, comparativo con desviación y centro de costo combobox sobre los centros reales) y centro de costo también en pagos directos. Pendiente menor: presupuesto anual con prorrateo y alertas por desvío.
- **Arrastre de cierre como invariante:** saldo inicial del ejercicio = cierre anterior, verificado en el cierre de ejercicio (§25) de forma explícita y no solo implícita por la consulta acumulativa. **Avance:** chequeos `arrastre_cierre` y `arrastre_saldo_inicial` en `verificarInvariantesContables` (sin posteos posteriores en el rango cerrado y resultados en cero + Resultado del Ejercicio = cierre anterior al abrir el ejercicio), con test en CI.
- **Dedup de importaciones como regla declarativa** ✅ (base): `clavesExternasService` declara las fuentes (WooCommerce/Mercado Libre → venta por `external_source`+`external_id`, con índice en `ventas`); si el espejo de un canal quedó sin vínculo, la importación recupera la venta por clave sin duplicar venta, cobro ni preventa. MP conserva su dedup propia por transacción (settlement).
- **Cliente único entre canales** ✅: `buscarContactoPorIdentidad` (id externo → CUIT normalizado → email) compartido por Woo y Meli; Meli ganó el match por email que no tenía. La misma persona no se duplica entre canales y el contacto queda con ambos ids externos.
- **Publicación unificada de catálogo** ✅ (base): `publicarProductoEnCanales` (stock + precio a todos los canales habilitados y mapeados, lazy por canal) con endpoint `POST /api/productos/publicar-canales`, debounce para edición masiva y publicación automática al cambiar un precio (`producto.actualizado`). El stock ya se empujaba por evento; ahora el precio tiene el mismo circuito único.
- **Multi-moneda** ✅ (base, cruza con §7 Fase 2b): `previewRevaluoMe`/`ejecutarRevaluoMe` en `contabilidadAvanzadaService` (`GET /api/tesoreria/revaluo-me/preview`, `POST /api/tesoreria/revaluo-me`) revalúan los saldos en moneda origen a la cotización de cierre de la misma serie `cotizaciones_moneda` (homóloga a `indices_economia`; sin cotización vigente no hay fallback a 1, igual que el hito indexado de §7), posteando la diferencia a 4.2.01/5.2.08 con asiento reversible e idempotente por fecha+moneda. El RECPAM integral sigue en §26.

## 30. Árboles jerárquicos: reparentado y escala — [PENDIENTE M]

El motor `renderHierarchyTree` (`public/lib/engine/viewsEngine.js`) ya cubre la base en todos sus usos (plan de cuentas, categorías, ubicaciones): búsqueda con expansión hasta el match y ancestros, persistencia del expandido/colapsado por usuario (`localStorage`, `persistKey`), expandir/colapsar todo con contador de nodos visibles, match resaltado con scroll al primero, teclado con `role=tree`/roving tabindex (↑/↓/→/←/Enter) y foco visible, badge de hijos, alta de hijo inline vía `onAddChild` (conectada en el plan de cuentas con el padre preseleccionado) y saldo consolidado de grupo visible en el plan (desde el balance). Lo que falta, por orden de costo/riesgo:

- **Drag & drop para reparentar** (el ítem caro): arrastrar un nodo sobre otro para cambiar su padre. Requiere en el motor (targets válidos, feedback de drop, teclado alternativo) y en el dominio: validación anticiclo en backend (el árbol es `padre_id`, hoy editable por grilla sin chequeo de ciclos en todos los usos), confirmación explícita si el nodo (o su subárbol) ya tiene movimientos/asientos, y endpoint/servicio de reparentado con auditoría — el `PUT` genérico actual no valida ciclos ni movimientos. Empezar por plan de cuentas (padre_id ya persistido) y validar antes de generalizar a categorías/ubicaciones/recetas.
- **Roll-up en el resto de los árboles**: el plan de cuentas ya muestra el saldo del grupo; categorías/ubicaciones podrían mostrar cantidades agregadas (stock por ubicación padre, costo acumulado en estructuras) reutilizando el mismo patrón del caller (precalcular en el render del nodo, sin tocar el motor).
- **Lazy loading de hijos y virtualización**: solo si un árbol real supera ~1000 nodos o el presupuesto de consultas por ruta (categoría §20) lo marca. Hoy todos los árboles cargan completos (<300 nodos) con re-render O(n) al buscar y toggle nativo sin costo (`<details>`): no pagar la complejidad hasta medirla.

### Criterio de aceptación

- Reparentar un nodo con hijos/movimientos pide confirmación y nunca crea un ciclo (el backend rechaza ancestros como destino).
- El teclado sigue siendo una vía completa de operación del árbol (sin drag obligatorio).
- El roll-up visible se calcula en el caller desde datos ya cargados (sin N+1 ni endpoints nuevos por nodo).

## 31. Tareas periódicas del usuario — [PENDIENTE S · condicional]

Caso futuro registrado a pedido (2026-12-26): tareas de usuario que se repiten solas ("todos los lunes revisá el stock bajo", "el día 5 cargá la plantilla de sueldos"). Hoy **no existe recurrencia de usuario**: las tareas son de un solo vencimiento (`tareas.fecha_vencimiento` + recordatorios), los mensajes programados son one-shot (`mensajes_programados.programado_en`) y lo periódico que ya importa —reportes y resumen— quedó cubierto por los envíos programados de §21. Se difiere a propósito: un RRULE completo (excepciones, fines de semana, feriados) sería sobreingeniería sin un caso concreto que lo pida.

### Disparador para activarlo

Un pedido concreto de un cliente de "avisarme/crearme esto todos los X" que no alcance con un envío programado (§21) ni un recordatorio. Alcance acotado si se activa: frecuencia simple diaria/semanal/mensual con día y hora (mismo patrón que `envios_programados`, sin librería de reglas), la corrida crea la tarea/recordatorio nuevo en vez de reabrir el anterior, y la serie se puede pausar desde la ficha de la tarea.

## 32. Tesorería operativa: calendario fiscal, alertas de presupuesto y pago de recurrentes — [PENDIENTE S/M]

Tres ítems chicos sobre datos e infraestructura que ya existen (presupuestos por centro de costo, recurrentes que devengan, salud operativa con umbrales):

- **Alertas de desvío de presupuesto** ✅: umbral % por presupuesto (`umbral_desvio_pct`, 0 = sin alerta); `detectarDesviosPresupuesto` devuelve las filas que lo superan (endpoint `GET /api/tesoreria/presupuestos-cc/alertas`), el estado operativo las muestra como alerta `presupuesto_desvio` (con emisión `sistema.alerta` deduplicada como el resto) y la pantalla de Presupuestos marca la fila en rojo. Verificado en `tests/alertasPresupuesto.test.js`.
- **Calendario fiscal** ✅: tabla anual editable por empresa (`vencimientos_fiscales`: impuesto, terminación de CUIT, día; upsert por clave) cargada desde Cierres → «Calendario Fiscal»; el checksum contra el CUIT configurado alimenta la alerta `vencimiento_fiscal_proximo` del estado operativo (próximos 7 días) y el listado de próximos 30 días. Sin CUIT o sin tabla cargada degrada en silencio. Verificado en `tests/calendarioFiscal.test.js`.
- **Pago automático de recurrentes** ✅: opción por plantilla (`paga_automaticamente` + cuenta de tesorería de origen + método); al confirmar el borrador se crea el pago debitando la única cuenta por pagar acreditada en el asiento (idempotente por marcador en observaciones; si falla, el asiento queda confirmado y el error vuelve legible como `pago_error`). Incluyó crear lo que faltaba: confirmar borradores no tenía camino (`confirmarAsiento` con el mismo flip/hash-chain de la creación + endpoint `POST /api/tesoreria/asientos/:id/confirmar` + botón en el Libro Diario). Verificado en `tests/pagoRecurrente.test.js`.

### Criterio de aceptación

- Un presupuesto que supera su umbral de desvío aparece como alerta en el estado operativo sin cargar la pantalla de presupuestos.
- Con la tabla fiscal cargada y el CUIT configurado, el vencimiento de esta semana se anuncia solo; sin tabla o sin CUIT, no alerta (degrada en silencio, como el resto de la salud operativa).
- Confirmar un recurrente con pago automático genera un único pago vinculado; sin la opción, el flujo actual no cambia.

## 33. Compras: aprobación de OC por monto y puente pronóstico→OC — [PENDIENTE S/M]

- **Aprobación de orden de compra por monto** ✅: umbral configurable por empresa (`compras_aprobacion_monto`, 0 = desactivado); sobre el umbral, enviar exige el permiso fino `compras.aprobar` (catálogo de permisos) — sin permiso, la orden queda **Pendiente Aprobación** (nuevo estado en la SM) hasta que un aprobador la envíe; convertir a compra también está gateado. Bajo el umbral, el circuito no cambia. Verificado en `tests/aprobacionOc.test.js`.
- **Sugerencia de compra desde el pronóstico** ✅: botón «OC borrador» en Flujo de Stock (pronóstico de ventas) que genera la orden de compra en borrador desde `getProyeccionVentas` con el proveedor elegido (o el habitual de `producto_proveedores` por prioridad), precios de tarifa/costo y origen `pronostico_ventas` — revisable antes de enviar, nunca automática. Endpoint `POST /api/ordenes-compra/desde-pronostico`. Verificado en `tests/puentePronosticoOc.test.js`.

### Criterio de aceptación

- Una OC sobre el umbral no se puede enviar sin un usuario con `compras.aprobar` (ni con el permiso general de compras).
- El borrador generado desde el pronóstico cuadra en cantidades con la proyección del período y queda editable antes de enviar.

## 34. Cobranza sistemática sobre la cartera — [PENDIENTE M]

El aging ya es visible (cuadre contable con antigüedad corriente/1-30/30-60/60-90/+90). Falta la gestión: recordatorios programados al cliente con deuda (email y/o SMS/WhatsApp según canales opt-in ya existentes en §11 y bindings de correo), con frecuencia escalonada por días de mora, registro de cada gestión (canal, fecha, resultado) y corte por monto mínimo o antigüedad para no molestar por saldos menores. Nunca bloquea la operación: es un job del worker con degradación legible si un canal no está configurado.

**Avance ✅ (hecho):** recordatorios escalonados por mora máxima (1-6 días primer aviso, 7-29 segundo, 30+ aviso final) sobre `getCartera`, por SMS (evento `cobranza` opt-in de §11) y/o email (interruptor `cobranza_email_habilitado`), con deduplicación por escalón (una vez por escalón mientras dure la mora), pausa ante promesa de pago vigente y registro en `cobranza_gestiones`; cola diaria `cobranza_recordatorios`, corrida manual desde Tesorería → Cartera y listados `GET /api/tesoreria/cobranza/{cartera,gestiones}`. Queda para después: canal WhatsApp y escalamiento temporal dentro del mismo escalón. Verificado en `tests/cobranza.test.js`.

### Criterio de aceptación

- Un cliente con factura vencida recibe el recordatorio del canal habilitado una sola vez por escalón (sin repetir mientras no cambie el escalón ni se pague).
- Cada envío queda registrado y visible en la ficha/cuenta del cliente; apagar el canal lo detiene sin tocar la cartera.

## 35. Conteo cíclico guiado de inventario — [PENDIENTE M]

Hoy el ajuste de stock es manual y directo. El circuito guiado: **snapshot** de quants por ubicación/lote (o por producto) al iniciar el conteo → carga de cantidades reales (escaneo global reutilizable) → **diferencias** (teórico vs. contado, con foto del momento) → **ajuste aprobado** por un rol con permiso de inventario, que recién ahí mueve stock por operación de ajuste. El snapshot congela el teórico aunque se siga operando: las diferencias se calculan contra la foto y los movimientos posteriores al snapshot se listan aparte para conciliar.

**Avance ✅ (hecho):** `conteoCiclicoService` con snapshot de quants agrupados por producto/ubicación/lote, carga por lote (batch), estado derivado (En conteo → Contado al completar) y aprobación que crea la operación de ajuste agrupada por ubicación recién al aprobar (sin diferencias no hay operación); cancelar no mueve stock. Pantalla propia en `/inventario/conteos-ciclicos`. De paso se corrigió el matching quant↔lote en `upsertQuant`/`assertStockDisponiblePorLote` (un quant con solo etiqueta y `lote_id` nulo no se encontraba tras resolverse el lote). Verificado en `tests/conteoCiclico.test.js`.

### Criterio de aceptación

- Un conteo cerrado no mueve stock hasta su aprobación; aprobado, genera un único ajuste con las diferencias y deja la foto y el conteo como evidencia.
- Operar durante el conteo no corrompe el resultado: lo posterior al snapshot queda visible como movimiento posterior, no como diferencia.

## 36. Proyectos: presupuesto vs. real, plantillas y resumen automático — [PENDIENTE S/M]

**Ya está (verificado):** Kanban/Gantt, hitos, horas con timer, calendario unificado, documentos por proyecto, `presupuesto_monto`/`presupuesto_horas` en el proyecto y panel de rentabilidad. **Falta:**

- **Presupuesto vs. real por proyecto**: conectar el `centro_costo` de los presupuestos (§32) con el proyecto (campo `centro_costo` en `proyectos` o convención código↔centro) y mostrar en la ficha cuánto costó vs. cuánto se presupuestó, en la misma vista que la rentabilidad. Reusa `compararPresupuesto` tal cual.
- **Plantillas de proyecto**: alta desde una estructura tipo (hitos + tareas + documentos base) en vez de armar cada proyecto de cero. No confundir con `documento_plantillas` (plantillas de documento/contrato, que ya existen).
- **Resumen automático por proyecto**: tipo nuevo de envío programado (§21) que manda avance + próximos vencimientos del proyecto al cliente/responsable, con la misma frecuencia/hora elegibles.
- **Tareas periódicas**: ver §31 (condicional); acá solo se activa el disparador concreto si un módulo de seguimiento lo pide.

### Criterio de aceptación

- La ficha del proyecto muestra presupuestado vs. real del centro asociado sin salir a Presupuestos.
- Un proyecto nuevo desde plantilla trae hitos, tareas y documentos base editables, sin tocar la plantilla.
- El resumen por proyecto llega en horario/frecuencia configurados y queda registrado como envío más.

## 37. Documentos: versionado, vencimientos, ACL y aprobación multinivel — [PENDIENTE S/M]

**Ya está (verificado):** carpetas con árbol (`parent_id`), cláusulas, plantillas de documento, contratos con estados `Borrador → En Revisión → Pendiente Firma → Vigente → Por Vencer → Vencido`, `fecha_fin` + `dias_preaviso`, y firma electrónica con tokens. **Falta:**

- **Versionado real**: hoy el adjunto y el `contenido_html` se reemplazan. Historial por documento/adjunto (quién subió qué versión y cuándo, con descarga de versiones anteriores), patrón análogo a los snapshots del resto del sistema. Empezar por `adjuntos` (compartido por todas las entidades) y replicar en `proyecto_documentos` si el modelo lo permite.
- **Vencimientos de contratos con alerta**: job diario que transiciona Vigente→Por Vencer (dentro de `dias_preaviso`)→Vencido y alerta en el estado operativo, mismo patrón que el calendario fiscal (§32). Los datos ya están modelados; falta el job y el aviso.
- **Permisos por carpeta**: ACL propia por carpeta (legales, RRHH) sobre el árbol existente; sin ACL, rige el permiso del módulo como hoy.
- **Aprobación multinivel**: hacer cumplir el circuito Borrador→En Revisión→Pendiente Firma→Vigente con responsables por paso (transiciones gateadas por rol/responsable, no solo el enum).

### Criterio de aceptación

- Subir una versión nueva no destruye la anterior: se puede descargar cualquiera y ver autor/fecha de cada una.
- Un contrato que entra en ventana de preaviso aparece como alerta en el estado operativo sin abrir Contratos.
- Una carpeta con ACL restringida no es visible para usuarios fuera de ella, ni por listado ni por link directo.

## 38. Archivos: búsqueda de texto, organización, links y retención — [PENDIENTE M/L]

**Ya está (verificado):** adjuntos por entidad con galería, Mis archivos, y `portal_enlaces` con token + `expira_at` + revocación para documentos del portal. **Falta:**

- **Búsqueda de texto dentro de adjuntos**: hoy se busca por nombre. Pipeline asíncrono en el worker de extracción de texto (PDF/txt/docx liviano, sin OCR en esta tranche) con índice consultable: encontrar "el que menciona tal cláusula". Es el ítem más caro del grupo — requiere límites de tamaño/tiempo y degradación legible si la extracción falla.
- **Carpetas, etiquetas y favoritos en Mis archivos**: los adjuntos hoy no tienen carpeta propia (las `carpetas` son de expedientes/documentos). Sumar organización personal/global reutilizando el patrón de árbol ya resuelto (§30).
- **Links compartidos con vencimiento para adjuntos**: exponer tokens cortos reutilizando `portal_enlaces` (entidad adjunto) para no adjuntar archivos en cada correo/mensaje, con revocación y conteo de accesos como el portal.
- **Retención/purga**: ver §19 (Ley 25.326) — política por tipo de archivo; no se duplica acá.

### Criterio de aceptación

- Buscar una frase dentro de un PDF adjunto lo encuentra por contenido, no solo por nombre; si la extracción falló, el archivo sigue disponible por nombre.
- Un link compartido vencido o revocado deja de resolver (404 legible), y su uso queda contado.
- Carpetas/etiquetas/favoritos no rompen los adjuntos existentes: lo ya cargado aparece sin organizar hasta que alguien lo clasifica.

## 39. Conversaciones, llamadas y UI general — [EN CURSO]

**Ya existe (verificado, no re-hacer):** compartir pantalla en llamadas (`getDisplayMedia` + tile), barra de fijados visible por canal/DM, tema oscuro con toggle persistido (tokens `[data-theme="dark"]`), toasts con `aria-live`, preferencias de columnas/sort por tabla (`tableKey`), respuestas rápidas como plantillas personales en `localStorage`, y el patrón de árboles con teclado/ARIA de §30 reutilizable.

- **Borradores por conversación persistidos** ✅: el composer guarda el texto por usuario+conversación en `localStorage` al tipear y al cambiar de chat, lo restaura al volver y lo borra al enviar.
- **Salud del TURN** ✅: sonda STUN periódica (cola `turn_salud`, máx. cada 5 min) contra los servidores configurados; si ninguno responde, alerta `turn_caido` en el estado operativo. Sin TURN configurado no alerta. Runbook en `docs/SEGURIDAD_OPERATIVA.md`.
- **Resumir hilo y sugerir respuesta con IA interna** ✅ (§15): botones «Resumir» y «Sugerir respuesta» en el encabezado de canales y DMs; contexto acotado a los últimos 50 mensajes (sin adjuntos) detrás del flag de IA existente, con prompts preparados por tarea (resumir solo lo presente / borrador en primera persona sin inventar datos). El resumen se muestra en modal; la sugerencia precarga el composer como borrador editable — nunca envío automático. El bullet de §15 para CRM/Melí comparte el mecanismo. Verificado en `tests/iaService.test.js` y `tests/crmConversaciones.test.js`.
- **Respuestas rápidas compartidas**: backend con scope personal/equipo (hoy solo `localStorage` por usuario y navegador) + orden por uso reciente al tipear `/`.
- **Hilos en canales**: respuestas agrupadas bajo el mensaje raíz (`responde_a_id` ya existe) con contador y vista de hilo; los canales largos dejan de ser una pila plana de citas.
- **Reunión desde el Calendario**: botón en el evento para iniciar la llamada con los participantes del evento (link interno fijo por evento); recién después, **link para externos sin cuenta** firmado como los tokens del portal (un uso/ventana corta, revocable) — es superficie de seguridad nueva: señalización sin usuario exige diseño aparte.
- **Mano levantada y roster formal en llamada**: pantalla y tiles ya existen; falta el estado de mano y la lista nominal de participantes.
- **Resumen post-reunión con IA**: la **transcripción** es el bloqueo (no hay STT); v1 acotada = resumir el chat de la llamada + notas del evento. Transcripción real queda diferida hasta tener proveedor STT.
- **Bandeja unificada** (WhatsApp/Telegram/email del mismo contacto en un hilo): diferida — puente `crm_mensajes` ↔ `mensajes_internos` por contacto, es el ítem más caro del grupo.
- **UI general**: vistas guardadas nombradas por usuario sobre las preferencias de tabla existentes (v1 en `localStorage`, backend después); skeletons y lazy por pestaña (ya en §16); accesibilidad restante (skip-link, recorrido por teclado de la lista de conversaciones con roving tabindex); panel de inicio configurable reusando tableros BI (§21) como widgets por usuario; modo compacto como preferencia de densidad sobre los tokens (oscuro ya existe).

### Criterio de aceptación

- Escribir en un chat, cambiar a otro y volver restaura el texto; enviarlo lo borra del borrador.
- Con TURN caído y configurado, el estado operativo lo marca; sin TURN configurado, nunca.
- Resumen/sugerencia IA nunca envía sin confirmación explícita y solo corre si la IA está habilitada para la empresa.

## 40. Tienda WooCommerce global multi-empresa (ingesta única + perfiles por empresa) — [PENDIENTE L]

**Caso:** dos monotributos (dos `empresa_id`) facturan sobre **la misma tienda WooCommerce**: los pedidos pagados por transferencia los factura una empresa y los que entran por la pasarela de checkout, la otra. Hoy eso no se puede expresar: `woo_config` es empresa-scoped (cada empresa cargaría la tienda por separado con las mismas credenciales), el espejo `woo_pedidos` vive por empresa, la deduplicación es `(tienda_id, woo_id)` dentro de cada empresa, y el polling corre por empresa — dos perfiles duplicados ingestarían los pedidos dos veces y cada uno vería los pedidos del otro gateway.

**Paso previo implementado ✅**: el filtro por gateway sobre el modelo actual — cada perfil de tienda (por empresa) puede declarar `payment_methods` (ids de gateway de WooCommerce; vacío = todos) y solo factura pedidos con esos métodos, tanto en la creación automática como en el botón manual «Crear venta» y en el bulk de históricos (el resto queda pendiente con el motivo legible). Con la misma tienda cargada en los dos monotributos, cada uno factura solo lo suyo, sin tienda global todavía. La tienda global de abajo sigue siendo el diseño objetivo para una sola ingesta e infraestructura compartida.

**Diseño (dos capas, sin romper el aislamiento):**

- **Tienda global** (nueva tabla `woo_tiendas_globales`, compartida tipo catálogo): solo la conexión — `store_url`, credenciales cifradas, secreto de webhook, activo/polling con su cursor único (`ultimo_sync_pedidos_at`) y las claves de meta del store. Una sola ingesta por tienda física, una sola rotación de credenciales.
- **Perfil por empresa** (nueva tabla `woo_tienda_empresas`, scoped): `tienda_global_id` + `empresa_id` + todo lo que emite esa empresa — `diario_venta_id`, cuenta/método de cobro, `estados_venta`, **`payment_methods`** (gateways permitidos, vacío = todos; ej. `bacs` vs `mercadopago`), `fecha_corte_historico`, `ubicacion_stock_id`, listas de precio y flags de publicación. Validación: dos perfiles activos de la misma tienda global no pueden solapar gateways (error legible al guardar).
- **Espejos**: pedido crudo **global** por `(tienda_global_id, woo_id)` (`woo_pedidos_globales`: status, `payment_method`, totales, billing/shipping, `raw_json`) + puente `woo_pedido_empresas` (`pedido_global_id`, `empresa_id`, `venta_id`, `cobro_id`, `sync_estado`/`sync_error`, único por par). El procesamiento corre **bajo el contexto de la empresa destino** (mismo patrón ALS que `_procesarPollingPorEmpresas`, invertido): contacto, stock, cobro y diario fiscal nacen en esa empresa, con su CUIT en el CAE.
- **Ingesta y webhooks**: polling y webhook son globales (firma única del store); al entrar un pedido se espeja global y se despacha a los perfiles cuyo `payment_methods` matchea y cuyo `estados_venta` incluye el estado. Sin perfil que matchee → espejo global sin venta, con el motivo visible. El histórico previo al corte se espeja sin venta igual que hoy, pero forzable por perfil (bulk de históricos por empresa).
- **Publicación outbound** (precio/stock): sigue siendo por perfil/empresa con sus vínculos de producto; como dos perfiles no pueden publicar el mismo producto en la misma tienda física, se suma marca por perfil (`publica_stock` / `publica_precio`, máximo uno activo por tienda global para cada eje) y el resto publica solo su espejo. Esta fase es la última en migrar.
- **Migración**: agrupar las `woo_config` actuales por (`store_url` + credenciales) en una tienda global; cada fila empresa se convierte en perfil; los espejos existentes enlazan su `venta_id` al puente de su empresa. El modo mock/demo queda por perfil. Los endpoints `/api/woo/*` siguen operando por la empresa actual (listados = espejos globales despachados a esa empresa).

**Fases:** (1) modelo global+perfiles+espejo global/puente con migración de datos; (2) ingesta única (polling+webhook) y despacho por gateway/estado; (3) publicación outbound por perfil y UI de tienda global compartida en Integraciones. El **filtro por gateway sobre el modelo actual** (doble perfil duplicado, sin tienda global) es el paso previo posible si el caso urge antes de la migración.

### Criterio de aceptación

- Un pedido pagado por transferencia genera la venta en la empresa A con su diario/CUIT; uno por checkout, en la B — una sola ingesta de la tienda, sin espejos duplicados por empresa.
- Un gateway sin perfil que lo cubra queda espejado sin venta, con el motivo legible; solapar gateways entre perfiles se rechaza al guardar.
- Credenciales y webhook se rotan una sola vez para toda la tienda; ningún perfil puede leer las claves de otro (la config global exige `sistema.config`).

## 41. Pedidos: circuito pedido → reserva → remito → venta — [PENDIENTE M]

**Referencia de diseño (sin copiar su modelo):** el ERP de referencia separa **pedido** (intención: espejo de la tienda o carga manual; estado del pedido y estado de facturación por separado; reserva de stock opcional al ingresar), **remito** (entrega total o parcial) y **venta** (comprobante: cuenta corriente, stock y asiento). La generación de la venta desde el pedido tiene cuatro caminos —automática por regla, manual revisable, masiva por selección y por lote con rango de fechas— y acciones de fila completas (imprimir, duplicar, cerrar/reabrir, marcar no facturado). Hoy nosotros: el espejo Woo/Meli crea la venta directo al importar si el estado es facturable (sin paso intermedio visible), la reserva nace con la venta confirmada (operación en borrador), y no hay entidad "pedido de venta" interno (el presupuesto salta a venta).

- **Estados separados en los espejos** ✅: `estado_facturacion` (Pendiente/Facturada) y `estado_entrega` derivados al listar Woo/Meli —sin venta o anulada → Pendiente/Sin entrega; Woo mira la operación de entrega confirmada, Melí el estado de envío del espejo—, con filtro `?facturacion=` en ambos listados y píldora «Sin facturar» + columna de estados en la UI. Distinguir "sin procesar" de "sin facturar" deja de depender del `sync_estado`. Verificado en `tests/ventasHistoricas.test.js`.
- **Reserva al ingresar el pedido**: al espejar un pedido elegible (manual u online) reservar el stock en el depósito de la tienda sin crear la venta todavía — registro de reserva visible y anulable, liberada al facturar, remitir, cancelar el pedido o vencer. Hoy entre el ingreso y la facturación el stock se puede sobrevender por otro canal. Diseño a definir: operación de entrega en borrador vinculada al espejo vs. tabla de reservas propia (preferir reutilizar operaciones borrador, que ya reservan).
- **Generación revisable**: modal previo a crear la venta desde un pedido («Asociar y revisar») — cliente y vínculos de producto editables, comprobante/punto de venta, entrega inmediata o no, depósito y cobro (caja/medio) — reutilizando el bulk ya construido para la variante masiva por selección. Hoy el botón crea directo.
- **Pedido de venta interno**: documento propio (carga manual con cliente, depósito de reserva, vendedor, etiqueta y líneas con lista de precio/descuento), con **remito y facturación parciales** por cantidades pendientes, duplicar/cerrar/reabrir y mail. Es distinto de las entregas parciales de producción de §13 (acá es el circuito comercial). Decisión de diseño al implementar: entidad nueva vs. venta en Presupuesto con reserva y entregas parciales vía operaciones.
- **Desvincular venta del pedido** («marcar no facturado»): solo si la venta está anulada, para re-facturar sin duplicar el espejo.
- **Factura fiscal adjunta en Mercado Libre automática**: al emitir el CAE desde una venta de canal Melí, subir el PDF a la orden sin el botón manual (hoy existe subir/bajar manual en el detalle).
- **Importar compras desde ARCA**: puente desde `afip_comprobantes_recibidos` a compra/gasto con mapeo a código de gasto/proveedor (hoy el espejo AFIP existe; falta la conversión en un click, mismo patrón que el bulk de históricos).

### Criterio de aceptación

- Un pedido ingresado sin facturar se distingue en el listado (facturación y entrega por separado) y se puede filtrar: "sin facturar" no muestra los ya facturados.
- Un pedido online reserva stock al ingresar (si la reserva está activa) sin crear venta; al facturarse o cancelarse, la reserva se consume o se libera una sola vez.
- La generación manual abre revisión editable antes de crear; la masiva por selección comparte parámetros y reporta por ítem (como el bulk de históricos).




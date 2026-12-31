# Roadmap y Especificaciones Técnicas Pendientes — Vagnora ERP

> Especificaciones accionables para las próximas implementaciones, contrastadas contra el estado real del código (`src/`, `public/`, `tests/`).
> Lo ya completado vive en [COMPLETADOS.md](COMPLETADOS.md) (changelog de una línea por ítem); este documento conserva solo trabajo pendiente.
> La numeración de secciones es correlativa sobre lo pendiente (renumerada el 2026-12-22 y el 2026-12-28 al pasar los ítems cerrados a COMPLETADOS.md); las referencias cruzadas de COMPLETADOS usan la numeración vigente al cierre de cada ítem. El orden de ejecución recomendado es la tabla siguiente, no la numeración.
> La sección 1 no es trabajo pendiente: son decisiones vigentes que conviene leer primero al implementar canales.

### Orden de trabajo recomendado

| Orden | Ítem | Tamaño | Depende de |
|---|---|---:|---|
| 1 | GMAO: mantenimiento de máquinas (correctivo/preventivo sobre centros de trabajo) | M | Se apoya en centros de trabajo y etapas MES existentes |
| 2 | Firma electrónica en documentos de gestión: orden de compra al enviar/aprobar, cierres contables y pagos sobre umbral (configurable por empresa) | M | Sellos Ed25519 + passkey WebAuthn ya operativos en órdenes de producción/recepciones; falta payload/firma de OC, cierres y pagos |
| 3 | QR restante: escaneo por cámara y credencial de kiosco | S/M | Etiquetas/remitos con QR ya hechos; falta la lectura |
| 4 | Observabilidad con SLO y presupuesto de rendimiento por pantalla | S/M | `queryStats`, worker-status y salud ya existen; falta tablero/alertas |
| 5 | Optimización de carga: blobs en MeLi/MP, lazy por pestaña, paginación Woo, `import()` por ruta | S/M | Medición HAR ya hecha; el resto es cableado |
| 6 | Gastos de vehículos y empleados (dimensión en el gasto, bitácora con costo/km, rendiciones) | M | Independiente; reutiliza pagos, compras, anticipos y centro de costo |
| 7 | IA aplicada (sugerir respuesta, resumir hilo; compras desde foto/PDF) | M | Bot v2 con herramientas e IA en el hilo hechos; quedan CRM/Meli, compras por foto y catálogo |
| 8 | Calidad formal (no conformidades, cuarentena, CAPA, evaluación de proveedores/talleres) | M | QC por etapa ya existe; esto lo formaliza |
| 9 | Estados contables completos y valuaciones normativas (EFE, patrimonio, notas, RECPAM, VNR, previsiones, revalúo ME, impuesto diferido) | M/L | EFE + cambios en el patrimonio hechos; RECPAM/diferido/provisiones requieren contador por cliente |
| 10 | Vistas CRUD a schema declarativo (deuda técnica, una por pantalla) | S/M | Bajo riesgo; sin valor de usuario directo |
| 11 | Privacidad y retención de datos personales (Ley 25.326) | M | Logs ya purgan; falta correo entrante/adjuntos y derechos del titular |
| 12 | Seguridad operativa avanzada (restore drills calendarizados con evidencia, auditoría hash-chain, rotación de secretos) | M | Drills + cadena + CI + runbook hechos; pentest externo es proceso comercial con SaaS |
| 13 | Confianza verificable: fases restantes (cupo progresivo; firma del taller con passkey desde el portal; Fase 3 solo con contraparte real) | M | Fases 1/2/2b hechas y sellos de empresa + firma passkey de usuarios ERP ya implementados; el módulo fiduciario sigue apagado por defecto |
| 14 | Bandeja de correo Fase A (`.eml` + webhook inbound; IMAP recién en Fase B) | L | Solo si se pide; es superficie nueva de ataque a diseñar |
| 15 | Migración a PostgreSQL (corte final Hostinger → Supabase en `PG_DB_MODE=schema`) | S/M | Fases 0–2, motor único PG, modo schema y Track E completados; resta verificar la conversión de la base vieja y ejecutar el corte final |
| 16 | WhatsApp completo + campañas Meta/TikTok (plantillas, recibos, media, inversión publicitaria) | L | Requiere aprobación de apps en Meta y TikTok antes que código |
| 17 | Sincronización multi-sede entre bases | XL | Condicional: es el ítem arquitectónicamente más caro; solo con sucursales reales |
| 18 | Tests sobre la capa ORM: fuera el SQL crudo de las suites | M | Higiene continua; conviene antes de más features de datos |
| 19 | Libro legible, aserciones de balance y recurrentes declarativos | M | Primera tranche hecha (runtime + exportación + recurrentes); reglas automáticas como dato quedan pendientes |
| 20 | Árboles jerárquicos: reparentado drag & drop y escala | M | Base del motor hecha (persistencia, teclado, match); drag & drop con validaciones es lo caro |
| 21 | Cobranza sistemática: diferidos (canal WhatsApp y escalamiento intra-escalón) | S/M | Núcleo escalonado SMS/email ya hecho; quedan los dos diferidos |
| 22 | Archivos: retención y purga de adjuntos | M | Búsqueda por contenido, organización y links ya hechos; falta la política de retención |
| 23 | Conversaciones, llamadas y UI (respuestas compartidas, hilos, reunión desde calendario) | S/M | Borradores, salud TURN e IA en el hilo ya hechos |
| 24 | BI: resto menor (CQRS-lite y fuentes `ordenes_produccion`/eventos) | S/M | Núcleo BI ya cerrado; quedan las proyecciones y las fuentes nuevas |
| 25 | POS: terminales de pago PSP, cupones y lotes de tarjeta | M | Reutiliza `mp_config`/settlements de Mercado Pago; queda sujeto al PSP y la homologación del cliente (MP Point primero, Payway después) |
| 26 | RRHH: departamentos, jerarquías, organigrama imprimible y aprobación de licencias por jefe | M/L | Ambos ejes (departamento y jefe directo) configurables; sin estructura cargada el sistema opera igual que hoy; convive con el `sector` actual sin tocar asiento ni LSD |
| — | Homologación ARCA/AFIP real | — | Depende del certificado del operador |
| — | Ubicaciones por empresa | M | Condicional explícito: hoy el stock ya se segrega por empresa |
| — | Tareas periódicas del usuario | S | Condicional: solo con pedido concreto que no cubra |
| — | Separación frontend/backend en servicios | — | Decisión posterior de diseño; no bloquea nada |
| — | Integración con sistema externo de manufactura | — | Decisión de arquitectura condicional: no forkar Vagnora |

> Orden por valor aportado sobre esfuerzo requerido (no por la numeración de sección, que se conserva como identificador estable). Los criterios de esta priorización viven en DEVELOPMENT_RULES. El detalle de los completados está en [COMPLETADOS.md](COMPLETADOS.md).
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

## 6. Base de datos: migración a PostgreSQL — corte final — [EN CORTE FINAL]

**Estado actual:** PostgreSQL ya es el **único motor** soportado (`DB_DRIVER=pg` por defecto; `sqlite` retirado). Se completaron las Fases 0–2, la suite dual/PG en CI, el modo `PG_DB_MODE=schema` para Postgres administrado (Supabase) y el **Track E** (booleanos nativos, PKs/FKs internas `integer`, `created_at`/`updated_at` en `timestamptz` y eliminación de 16 índices redundantes). Solo resta validar la conversión de la base vieja de producción y ejecutar el corte final (Hostinger → Supabase en modo `schema`, con eventual salida futura a VPS co-ubicado en modo `database`).

**Decisión (histórica):** se migró el motor de base de datos a **PostgreSQL aun sin multi-instancia**. Los motivos son propios de una operación single-tenant/clientes por instancia: concurrencia de escritura real sin `database is locked` (SQLite WAL permite lectores concurrentes pero un solo escritor), analítica pesada (reportes e históricos) con planificador serio, operación madura (PITR, `pg_dump` probado, replicación lógica el día que haga falta) y plataforma futura (multi-tenancy o escala horizontal dejan de ser una reescritura). Esta decisión reemplaza al criterio anterior de «migrar solo ante disparador»; el detalle operativo vive en el plan interno de migración.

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
- **Spike de latencia ejecutado (`npm run pg:spike`, driver `pg` 8.23.1 pineado):** prototipo de la fachada síncrona en `scripts/pgSpike.mjs` + `scripts/pgSpikeWorker.mjs` (worker dueño de la conexión, mailbox `Atomics.wait` con acuse de consumo, caché de sentencias preparadas por texto SQL; la conexión va solo por entorno `DATABASE_URL`/`PG*`). Contra la misma siembra (5.000 items) en Postgres 17 co-ubicado por TCP localhost, el piso por consulta es **~0,5 ms** (get por id: 0,54 ms mediana PG vs 0,01 ms SQLite en proceso; listado de 50: 1,8 ms; suma por empresa: 2,6 ms; N+1 de 100 gets: 46 ms/op). Veredicto: la puerta **relativa** del 30% falla estructuralmente en consultas sub-ms —ningún roundtrip compite con una llamada en proceso—, así que la puerta operativa pasa a ser **presupuesto absoluto por pantalla** (Σ del Δ de sus consultas; una pantalla típica de decenas de consultas suma decenas de ms, aceptable) y condición previa de la Fase 1: batchificar los N+1 calientes. La caché de preparadas ayuda marginalmente (el piso es roundtrip+mailbox, no parseo). Transacciones con afinidad de sesión e `INSERT … RETURNING` funcionan sobre la fachada sin cambios de API.
- **Equivalencia y DDL ejecutados (`npm run pg:equivalence`, 20/20 checks):** misma operación por la fachada en ambos motores con resultados iguales (CRUD/paginado/LIKE/IN, `changes`, upsert `ON CONFLICT`, sumas `REAL` bit a bit en `double precision`, rollback y savepoints anidados, y copia SQLite→Postgres de mini-migración con conteos y sumas de control idénticos). El DDL real de los **273 modelos** se tradujo y ejecutó completo en un schema temporal (tablas, índices de 222 modelos, columnas resultantes == columnas del modelo, 4/4 vistas). Hallazgos que la Fase 1 debe incorporar: **(1)** hay ciclos FK reales (`empresas` ↔ `listas_precios` vía el `empresa_id` inyectado a los scoped), así que el DDL va en **dos pasadas** —`CREATE TABLE` sin `REFERENCES` y `ALTER TABLE … ADD CONSTRAINT` después— (probado: 820/820 FK); SQLite tolera la referencia hacia adelante y Postgres no. **(2)** `expresionJsonSql` en PG necesita cast `(::jsonb) ->>` porque las columnas JSON viajan como `TEXT` en fase 1 (ya corregido en `dialect.js`; un texto no-JSON lanza error en PG donde SQLite devuelve NULL). **(3)** Las vistas necesitan `CREATE OR REPLACE VIEW` (PG no tiene `IF NOT EXISTS`) y el clamp escalar `MAX(0, x)` pasa a `GREATEST(0, x)`. Las mediciones de latencia de arriba se tomaron en un equipo modesto (i3-1115G4, 4 hilos, 3,7 GiB): son conservadoras y la segunda corrida repite el piso (~0,5 ms/consulta); en un servidor real el Δ absoluto debería ser menor, nunca mayor en términos relativos contra SQLite en proceso.
- **Inventario N+1 ejecutado (`npm run pg:n1-inventory`):** escaneo léxico versionado de llamadas al repo dentro de loops en `src/modules` (con test del escáner). El grueso de los hits está en integraciones con polling (woo/mercadopago/meli/mensajes: lotes acotados de APIs externas, no pantallas de usuario) y en escrituras por fila propias del documento. Se batchificaron los tres caminos masivos/de usuario detectados: edición masiva de precios de productos (preview y aplicar por filas explícitas: una consulta por selección), trazabilidad de inventario (resolución de lotes sin duplicados y movimientos/stock de todos los lotes en dos consultas agrupadas en memoria) y liquidación de comisiones a proveedores (usuarios y contactos precargados en dos consultas). Los tres conservan orden, filtros y advertencias; suites de trazabilidad y comisiones en verde. El resto del inventario queda como foto priorizable por módulo/archivo para la Fase 1.
- **Fase 1 (tramos conexión + DDL) ejecutada, apagada por defecto:** `DB_DRIVER=pg` activa la fachada productiva (`src/db/pgFacade.js` + `pgWorker.mjs`, misma API síncrona que `node:sqlite`, una base PG por cliente `PG_DB_PREFIX + nombre`, credenciales solo por `DATABASE_URL`/`PG*`); sin el flag el camino SQLite no cambia. El DDL PG vive en `schemaBuilder`/`schema` (PK `GENERATED BY DEFAULT AS IDENTITY` —por los inserts con id explícito de seeds/migraciones—, `REAL→double precision`, FK en dos pasadas idempotentes, vistas `CREATE OR REPLACE` con `GREATEST`, defaults `datetime('now')` traducidos) y los triggers de integridad contable tienen homólogo PL/pgSQL con los mismos mensajes. Verificado con `initDb` completo contra Postgres 17 en base vacía: schema entero (274 tablas), migraciones registradas sin omisiones, seed, CRUD con `RETURNING`, rollback transaccional y `GREATEST` de `pushMax` funcionan (5,5 s en el equipo de desarrollo); la suite SQLite por defecto no regresiona (salvo una falla preexistente en `dev` ajena a esta branch: `runPostSchemaMigrations` y los pasos `sin_condiciones`). Nota operativa: el usuario PG de la app necesita `CREATEDB` para el alta automática de bases por cliente (el de pruebas local no lo tenía y se usó una base precreada).
- **Fase 1 (tramo gestor de bases) ejecutada:** `DbManagerService` y rutas PG-aware con la misma API/UX (listar desde `pg_database` con tamaño real, crear, duplicar por dump→restore con adjuntos en disco, borrar con `DROP DATABASE … WITH (FORCE)`, seleccionar por nombre lógico); helpers de administración en `connection.js` y dump/restore SQL plano en `src/db/pgDump.js` (binarios co-ubicados, credencial solo por entorno libpq del proceso hijo). Backups: mismo ZIP+cifrado+retención+Drive/S3, adentro va `<base>.sql` (pg_dump) en vez del `.sqlite`; restore drills y restauración crean bases efímeras PG, restauran, verifican tablas clave y borran (un respaldo `.sqlite` en instancia PG se rechaza con mensaje de migración Fase 2); la descarga de base baja el `.sql`; la demo efímera se crea por dump/restore desde la plantilla `demo` y vence por timestamp en el nombre de sesión. Verificado end-to-end contra un Postgres 17 efímero local con `CREATEDB` (crear, duplicar con conteos iguales, backup verificado, restore a base nueva, drill ok, demo creada y vencida, borrado); las suites SQLite de backup/restore siguen en verde. Pendiente de este tramo: suite dual automatizada (bloqueada por `CREATEDB` en el usuario local y por el harness de tests basada en archivos) y el script de migración de datos de la Fase 2.
- **Fase 1 (suite dual + arranque) ejecutada:** el helper `isolatedDb` tiene rama PG (plantilla por proceso + clon por test con `CREATE DATABASE … TEMPLATE`, borrado al terminar) y `npm run test:pg` corre el subconjunto curado (semilla, ORM, inventario, comisiones, contabilidad e invariantes, secuencias de asientos, tesorería, cheques, POS) contra ambos motores: **75 tests en verde en ambos motores** (el caso ESC/POS, omitido al principio porque `payload_raw` en `TEXT` no admite el byte NUL del pulso de cajón, quedó resuelto codificando el payload en base64 al encolar y decodificándolo al despachar — ver Fase 2). La suite PG expuso y corrigió dos incompatibilidades reales: las secuencias `IDENTITY` no avanzan con inserts de id explícito (resync al máximo tras sembrar en `initializeConnection`, el mismo mecanismo que usará la Fase 2) y un `GROUP BY` laxo de SQLite en `getBalanceSumasYSaldos` (ahora `MAX()` sobre el LEFT JOIN, válido en ambos). Bonus de la corrida: el worker de la fachada va con `unref()` para que procesos cortos (tests/scripts) puedan salir. Arranque real verificado: `node server.js` con `DB_DRIVER=pg` responde `/health` y sirve la SPA sobre una base PG nueva. `PRODUCCION.md` documenta el despliegue PG (co-ubicación, `CREATEDB`, binarios en PATH, persistencia del datadir).
- **Fase 2 (migración de datos) ejecutada y probada:** `npm run pg:migrate-data` (`src/db/pgMigrateData.js`) convierte una base SQLite a PG nueva —schema sin FK, carga en lotes, secuencias resincronizadas, FKs con validación, índices/vistas/triggers y copia del registro de migraciones— con informe de validación (conteos exactos por tabla y sumas por columna numérica, enteros exactos y REAL a 1e-6). Corrida en seco sobre copias de la demo (271 tablas, 403 filas) y de la base real de trabajo (271 tablas, 3.560 filas): **cero diferencias en ambos casos**, y la app inicializa y opera sobre la base migrada (altas con id correlativo sanas). La corrida real destapó que `INTEGER` debe mapear a `bigint` en todo el schema PG (hay valores reales >2^31 en ids externos; SQLite es int64) — corregido en `tipoColumnaSql`. El restore de backups viejos `.sqlite` en instancia PG ahora convierte con este mismo motor (verificación por conversión a base efímera + restauración a destino nuevo, uploads incluidos), así que el historial de ZIPs legados no se pierde. El `payload_raw` del spool quedó resuelto sin `bytea`: se persiste en base64 con prefijo `b64:` (Postgres no admite el NUL del pulso ESC/POS en `TEXT`) y se decodifica al despachar, con compatibilidad para filas legadas sin prefijo. Pendiente: el corte por cliente (freeze + migración final + verificación de saldos + rollback ensayado). Por decisión posterior, el default del código pasa a PG (`DB_DRIVER` ausente = `pg`; SQLite solo explícito en retiro) y la suite por defecto corre contra PG (CI con servicio Postgres 17); el hosting administrado interino elegido es Supabase (free, una sola instancia; en modo sesión/directo por los prepared statements), con salida a VPS co-ubicado. El borrado total de las rutas SQLite quedó ejecutado en el paso siguiente: conexión, dialecto, DDL, migraciones, gestor, backups, demo y harness de tests son solo-PG (`node:sqlite` sobrevive únicamente como lector de archivos de origen en `pgMigrateData` y en los scripts comparativos de desarrollo), con las suites afectadas portadas a PG (incluidos dos arreglos que la corrida destapó: alias de destino en el upsert atómico de `BaseRepository` y guarda por columna en el backfill CCT).
- **Modo schema para administrados (interino Supabase) ejecutado:** `PG_DB_MODE=schema` mapea cada instancia de la app a un schema de una única base física (`search_path` por conexión en el worker), con gestor por `CREATE/DROP SCHEMA`, `pg_dump --schema` y renombre de schema al importar (el dump trae el nombre origen), drills/restores y migración de datos operando igual. Verificado end-to-end contra un Postgres efímero en modo schema (initDb, listar/crear/duplicar por dump, backup verificado, restore, migración de la demo a schema nuevo y borrado), sin tocar el modo database por defecto.

### Fases

0. **Spike de la fachada síncrona** (días): prototipo del worker dueño de la conexión con mailbox (`Atomics.wait`) y transakcji con afinidad de sesión (el worker serializa: una transacción abierta retiene al worker hasta su COMMIT/ROLLBACK, sin llamadas reentrantes desde adentro); medición contra SQLite en las consultas calientes (listados, Kardex, reportes) y decisión de driver (`pg` nativo vs. PGlite embebido si el hosting no admite servidor dedicado). Inventario exhaustivo de SQL dialectal (`INSERT OR...`, `strftime`, `PRAGMA`, vistas, redondeos de `REAL`).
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

### Fase 2c — Firma del taller con su propia llave (passkey desde el portal)

- **Contexto**: los sellos ya llevan firma Ed25519 de la empresa y, para usuarios del ERP, firma con su passkey WebAuthn (el desafío es el hash del payload; el sello guarda la assertion cruda verificable). El taller externo todavía no puede firmar así: no tiene usuario y las credenciales WebAuthn hoy cuelgan de `usuario_credenciales_webauthn.usuario_id`.
- **Credenciales por contacto**: extender el registro de credenciales para aceptar un firmante que sea un contacto taller sin usuario (contacto vinculado, UV obligatoria al registrar), reutilizando el mismo servicio de verificación (CBOR + `node:crypto`, sin dependencias nuevas).
- **Alta desde el portal E-OP**: el taller registra su llave desde su link de portal autenticado por token (el mismo canal que ya usa para declaraciones y acuses), sin pasar por un usuario del ERP.
- **Contrafirma**: al sellar una comunicación o asumir un hito, el portal ofrece «Firmar con tu llave»: la assertion se verifica contra la credencial del contacto y el sello guarda `firmante_tipo = taller`, `firmante_id` = contacto, credencial y assertion cruda, además del sello de empresa Ed25519 existente.
- **Revocación**: revocar la credencial impide firmas nuevas; los sellos ya firmados siguen verificando criptográficamente, pero la verificación exhibe el estado de la credencial usada (la revocación de certificados completa es la Fase 3).
- **Alcance legal honesto**: esto es firma electrónica con posesión de llave (buen valor probatorio en el flujo E-OP), no firma digital certificada Ley 25.506; sin WebAuthn disponible en el navegador, el portal cae al acuse actual sin firma, sin bloquear.

### Criterio de aceptación (Fase 2c)

- Un taller sin usuario ERP registra su passkey desde el portal y contrafirma una comunicación: la verificación del sello muestra ambas firmas válidas (empresa y taller) y detecta la manipulación posterior del documento.
- Una assertion de otro taller, o de una credencial revocada, se rechaza al firmar; sin registrar llave, el flujo actual (acuse simple) sigue funcionando.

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

## 11. WhatsApp nativo completo y analítica de campañas Meta/TikTok — [PENDIENTE L]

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

## 12. Ubicaciones por empresa: segmentar el catálogo de depósitos — [PENDIENTE M · condicional]

**Estado actual:** `ubicaciones` es catálogo compartido (`sharedByEmpresa`, `empresa_id` nullable, `UNIQUE(empresa_id, codigo)`), igual que productos y plan de cuentas. El stock ya queda segregado por empresa en `stock_quants` y `movimientos_stock` (cada empresa consume y exhibe solo sus quants), y los fallbacks por código (`DEP-CENTRAL`, `PROD-TERM`) resuelven sobre ese catálogo único. El `ubicacion_id` del punto de venta se guarda pero ningún flujo lo consume hoy (Ventas usa la ubicación de la venta y el POS la de la sesión de caja).

**Por qué no ahora:** ambas empresas operan del mismo depósito físico y no hay contaminación contable — la segregación ya existe donde importa (el stock). Segmentar obligaría a sembrar el árbol de ubicaciones por cada empresa nueva y a garantizar los fallbacks por código en cada una, sin beneficio actual.

**Disparador para activarlo:** depósitos físicamente separados por sociedad, usuarios de una empresa que no deben ver las ubicaciones de la otra, o una exigencia de custodia separada.

**Trabajo cuando se active:** pasar `ubicaciones` a empresa-scoped (`empresa_id` notNull) con migración que asigna las compartidas a la primera empresa y siembra copia del árbol en cada alta de empresa (`createEmpresa`), incluidos `DEP-CENTRAL`/`PROD-TERM`/`VIRT-*`; el árbol (`parent_id`) queda dentro de la empresa; los fallbacks por código resuelven por empresa sin cambios de firma en los consumidores.

### Criterio de aceptación

- Cada empresa lista y opera solo con sus ubicaciones; el fallback de entrega resuelve `PROD-TERM`/`DEP-CENTRAL` de la empresa activa.
- El stock histórico conserva su empresa (vive en los quants) y no requiere migración de movimientos.
- Una empresa nueva nace con su árbol de ubicaciones sembrado, sin pasos manuales.

## 13. Expansión de IA sobre el motor multi-proveedor — [EN CURSO]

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

## 14. Optimización de carga, listados e integraciones — [PENDIENTE M]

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

## 15. Observabilidad con SLO y presupuesto de rendimiento por pantalla — [PENDIENTE S/M]

Criterio en `DEVELOPMENT_RULES.md`. Ya existen salud/umbrales de backups (`backupRestoreService`), estado del worker compartido (`GET /api/sistema/worker-status`) y la instrumentación de consultas (`queryStats` + `DB_SLOW_QUERY_MS`). **Avance (primera tranche):** atraso por cola en `getStatus` (`atrasoSeg`/`atrasoMaxSeg`), `consultas_db` (con ventana de lentas en la última hora) en `worker-status` y en la UI «Cola y salud», umbrales `alerta_cola_atraso_seg`/`alerta_consultas_lentas_hora` en el estado operativo y evento `sistema.alerta` deduplicado por código para avisar por Slack/webhooks. Segunda tranche: **presupuesto por ruta** — el router declarativo etiqueta cada ejecución con `METODO patron` (ALS en `queryStats`), `worker-status` y la UI exponen el top de rutas por consultas/lentas, y hay gate CI del listado de ventas paginado (≤30 consultas, `tests/perfBudget.test.js`). Falta generalizar:

- **Tablero de plataforma**: colas del worker con atraso (encolados más viejos por cola), últimas corridas, lentas de consultas y estado operativo en una sola pantalla de Configuración.
- **Alertas por umbral**: atraso de cola, consultas lentas sostenidas y worker detenido avisan por Slack/correo con la misma regla de umbrales de backups.
- **Presupuesto por pantalla**: roundtrips/consultas por ruta caliente (listados, POS, integraciones) medidos con `queryStats`; puerta en CI solo para los listados calientes ya instrumentados, para no volverla ruido.

### Criterio de aceptación

- Un atraso de cola o una consulta lenta sostenida se ven en el tablero y generan el aviso configurado.
- Abrir una pantalla caliente no supera su presupuesto declarado sin que la revisión lo note (medición antes/después en el PR).

## 16. Privacidad y retención de datos personales (Ley 25.326) — [PENDIENTE M]

Los logs ya purgan por antigüedad; el resto de los datos personales hoy no tiene ciclo de vida declarado.

- **Clasificación**: qué tablas guardan datos personales (contactos, empleados/legajos, conversaciones, adjuntos, correo entrante) y con qué finalidad.
- **Retención y purga programada**: plazos por tipo de dato en el worker compartido (correo entrante sin vincular y adjuntos huérfanos primero; logs ya existen), con conteo de lo purgado en el log.
- **Derechos del titular**: exportar los datos de una persona y borrarlos (con las excepciones legales: documentación fiscal/contable y laboral que debe conservarse), dejando constancia en auditoría.

### Criterio de aceptación

- Cada tipo de dato personal tiene plazo declarado y una corrida de purga demostrable en test.
- Exportar/borrar un contacto o empleado produce un paquete descargable y deja solo los datos que la norma obliga a conservar, con el borrado auditado.

## 17. GMAO: mantenimiento de máquinas — [PENDIENTE M]

Encaja directo con los centros de trabajo y las etapas MES que ya existen (una máquina es un centro de trabajo que también se mantiene).

- **Órdenes de tarea de mantenimiento**: correctivo (desde una parada o un aviso) y preventivo (por calendario o por contador de horas/unidades), con responsable, prioridad y estado.
- **Repuestos e insumos**: consumo de repuestos de stock por la orden (salida de inventario como cualquier operación), mano de obra interna o de taller externo.
- **Paradas y disponibilidad**: la máquina registra paradas (programadas y no programadas) que alimentan la capacidad de los centros de trabajo y el rendimiento por etapa.
- **Historial por máquina**: ficha con tareas, repuestos y costos acumulados; vencimientos preventivos al calendario unificado.

### Criterio de aceptación

- Una tarea preventiva vencida aparece en el calendario antes de vencer; al cerrarla, el repuesto usado salió de stock y el costo quedó en la ficha de la máquina.
- Una parada no programada reduce la capacidad disponible del centro en el cronograma sin edición manual.

## 18. BI: resto menor (CQRS-lite y fuentes nuevas) — [PENDIENTE S/M]

El núcleo de BI ya está cerrado y registrado en COMPLETADOS (constructor de reportes a medida, tableros, envíos programados, fuente stock, pivote, exportación PDF y comandos del bot). Queda el resto menor:

- **Proyecciones de lectura (CQRS-lite)**: los agregados pesados (margen por canal, flujo proyectado, antigüedad de saldos) se materializan alimentados por eventos de dominio, sin tocar el modelo transaccional ni meter event sourcing.
- **Fuentes BI nuevas**: `ordenes_produccion` y **eventos** como fuentes genéricas del catálogo (hoy cronograma/calendario del bot son implementaciones custom, no fuentes).
- **Resúmenes IA**: en Costos Consolidados/Scorecard cuando exista el proveedor usable.

### Criterio de aceptación

- Un agregado pesado se sirve desde la proyección sin recalcular sobre el modelo transaccional en cada consulta.
- Un reporte a medida puede usar órdenes de producción o eventos como fuente, con las mismas allowlists de campos del resto del catálogo.

## 19. Calidad formal: no conformidades, cuarentena y CAPA — [PENDIENTE M]

El QC por etapa actual valida al recepcionar; falta el circuito de calidad formal que audita una planta. **Base verificada (2026-12-26):** la recepción de etapa ya registra cantidades aceptada/rechazada/merma (incluida la parcial) y desvíos con motivo — es el insumo crudo del puntaje — pero no hay NC, cuarentena, CAPA ni scorecard de proveedor/taller como tales (hay que calcularlo desde rechazos, demoras y retrabajos registrados).

- **No conformidad (NC)**: registro con origen (etapa, recepción, cliente), severidad, disposición (aceptar, retrabajar, rechazar, chatarra) y responsable.
- **Cuarentena de stock**: el lote observado queda bloqueado para entregas hasta su disposición (los quants ya segregan por estado; esto lo gobierna).
- **CAPA**: acción correctiva/preventiva derivada de la NC, con vencimiento y verificación de cierre.
- **Evaluación de proveedores y talleres**: puntaje por recepciones (rechazos, demoras, retrabajos) visible junto al scorecard de talleres existente.

### Criterio de aceptación

- Un lote en cuarentena no se puede entregar ni consumir en producción hasta cerrar su disposición.
- Toda NC severa genera su CAPA con vencimiento visible en el calendario; el proveedor/taller acumula el puntaje desde las recepciones reales.

## 20. Sincronización multi-sede entre bases — [PENDIENTE XL · condicional]

Hoy cada sede es una isla (una base por servidor local). Este ítem habilita cadenas donde las sedes deben verse entre sí.

- **Modelo**: una sede publica eventos firmados (venta, compra, movimiento de stock, pago) y las demás los consumen por la API pública con clave + webhooks HMAC ya existentes; ninguna base comparte tablas con otra.
- **Resolución de conflictos**: reglas explícitas por entidad (stock nunca negativo por sincronizar tarde, numeración siempre local, precios/canales con sede dueña).
- **Identidades**: catálogo maestro compartido versionado (productos, listas de precios) publicado por la sede administradora, con aplicación idempotente en las demás.

### Criterio de aceptación

- Una venta confirmada en la sede A se refleja en el stock consolidado de la sede B sin duplicar al reintentar la entrega.
- Apagar la sincronización deja cada sede operando sola, sin pérdida ni bloqueo local.

### Disparador para activarlo

Dos o más sucursales que deban compartir stock/precios en tiempo casi real. Sin ese disparador, el costo arquitectónico no se justifica: el resto del roadmap (incluida la co-ubicación) asume una base por cliente.

## 21. Estados contables completos y valuaciones normativas (habilitable por empresa) — [EN CURSO]

Cada ítem se habilita por empresa según su régimen (RT simplificada de PyME alcanza con el primer grupo; NIIF plenas solo para perfiles que lo exijan). La adopción concreta la valida un contador matriculado por cliente —esto es desarrollo de software, no asesoría contable—.

**Avance ✅ — Presentación base de EECC (primer bullet, hecho):** Estado de Flujo de Efectivo por método directo (`getEstadoFlujoEfectivo`: clasifica cada asiento con efectivo por contraparte —activo no corriente→inversión, patrimonio/pasivo 2.2→financiación, resto→operativo— y concilia saldo inicial + flujo neto = saldo según mayor de caja/bancos) y Estado de Cambios en el Patrimonio (`getEstadoCambiosPatrimonio`: inicial/aumentos/disminuciones/final por cuenta patrimonial + resultado del período), en Cierres → «Estados Contables » con endpoints `GET /api/contabilidad/eecc/{flujo-efectivo,cambios-patrimonio}`. Son reportes de lectura: con el ítem apagado o sin usarlos, el cierre se comporta igual. Ya hechos antes: depreciación (✅) y revalúo ME/depreciación de diferencia de cambio (Fase 2b ✅). **Quedan**: notas mínimas/revelaciones, RECPAM integral, VNR de inventarios, provisiones (incobrables/vacaciones/contingencias), impuesto diferido, beneficios a empleados e instrumentos financieros (NIIF 9) — todos requieren criterio/contador por cliente antes de automatizar asientos; los condicionales NIIF plenas siguen diferidos. Verificado en `tests/eecc.test.js`.

- **Presentación de EECC (RT 8/9)**: Estado de Flujo de Efectivo completo, Estado de Cambios en el Patrimonio y notas mínimas a los estados contables, sobre el mismo motor de reportes declarativos del balance/estado de resultados.
- **Inflación (RT 6 / NIC 29)**: reexpresión integral en moneda homogénea (RECPAM) de los EECC cuando el cliente está alcanzado por inflación acumulada; los índices IPIM/IPC/UVA ya existen (Fase 2b).
- **Inventarios (RT 17 / NIC 2)**: test de valor neto realizable con provisión por deterioro/obsolescencia y capitalización de gastos indirectos de producción en el costo.
- **Activos fijos (RT 17 / NIC 16)**: depreciación mensual automática, bajas y deterioro — detalle en.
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

## 22. Seguridad operativa avanzada (base siempre activa, drills por plan) — [EN CURSO]

La base de seguridad ya existe (credenciales cifradas en reposo, 2FA obligatorio para admins, ACL por permiso, backups con ensayo de restore verificable, auditorías propias en CI). Falta la capa operativa:

**Avance ✅ — capa operativa hecha**: restore drills calendarizados con evidencia (`restore_drills` + cola mensual del worker + ejecución manual con step-up; drill vencido/fallido alerta en el estado operativo vía `sistema.alerta`), auditoría por entidad con hash-chain verificable y exportable (`GET /api/config/auditoria/{verificar,exportar}`), escaneo de dependencias en CI (`npm audit --audit-level=high` sobre lockfile versionado, audita la única dependencia runtime `pg` pineada) y runbook de rotación de secretos e incidentes en `docs/SEGURIDAD_OPERATIVA.md`. Queda solo el pentest externo, que es proceso comercial y se agenda con SaaS multi-cliente. Verificado en `tests/backupRecovery.test.js` y `tests/auditoriaCadena.test.js`.

- **Restore drills calendarizados con evidencia**: ensayo periódico programado (cola del worker, mensual por defecto) que restaura el último backup en una base temporal, verifica integridad/conteos y registra evidencia (duración, RPO real, resultado) en una tabla auditable; si el drill vence sin correr, alerta por el estado operativo. Reusa `BackupRestoreService.verificarDesdeBuffer`.
- **Logs de auditoría append-only con hash-chain**: la auditoría por entidad pasa a ser tamper-evident (cada fila encadena el hash de la anterior) y exportable; la inalterabilidad fuerte de asientos cerrados comparte el patrón.
- **Escaneo en cada merge**: análisis de dependencias y secretos en CI como complemento de `auditRules`/`audit:security`; el pentest externo es proceso comercial (no código) y se agenda cuando haya SaaS.
- **Rotación de secretos e incidentes**: política y runbook documentados (rotación de `SECRET_TOKEN`/`DB_MASTER_KEY` y credenciales de canal, respuesta ante compromiso), requisito para vender SaaS; el software solo expone el estado (diagnóstico de entorno ya existe).

### Criterio de aceptación

- Un drill vencido o fallido aparece como alerta en el estado operativo y en Slack (`sistema.alerta`).
- Alterar una fila histórica de auditoría rompe la cadena y se detecta al verificar/exportar.

## 23. Tests sobre la capa ORM: fuera el SQL crudo de las suites — [EN CURSO]

Criterio en `DEVELOPMENT_RULES.md`. Inventario medido (2026-12-26): **15 archivos** de `tests/` usan `prepare`/`exec` contra la conexión. Clasificación y plan por fases:

- **Fase A (hecha):** aserciones y escrituras migrables en `mapeoProductos` (updates legacy vía `QueryBuilder`, `PRAGMA table_info` vía `columnasDeTabla`), `cct` (inserts legacy vía `QueryBuilder.insert`) y `migrationsOldDb` (lecturas/conteos vía repos, existencia vía `existeTabla`). Esos tres archivos ya no tienen `.prepare(`.
- **Fase B (hecha):** migradas las aserciones/escrituras restantes (`secuencias`: insert legacy vía `QueryBuilder`; `smtpAndReauth`: lectura vía repo; `tiposComprobanteNotas`: `PRAGMA` vía `columnasDeTabla`). Tras la fase, `.prepare(` en `tests/` solo aparece en el nombre del propio test de arquitectura.
- **Fase C (hecha):** gate `Regla 1 - ORM Tests` en `auditRules.mjs` — error si un test usa `.prepare(` contra la conexión (los `.exec(` de fixtures DDL quedan permitidos como excepción documentada); el archivo `ormArchitecture.test.js` está exento porque su nombre describe la regla.
- **Excepciones permanentes (justificadas, no migran):** fixtures DDL sobre `DatabaseSync(':memory:')` al testear el propio `QueryBuilder` (`solid`, `repoDeepening`, `perfBudget`, `importExportSearch`); simulación de bases legadas pre-modelo (`ALTER`/`INSERT` legacy en `mapeoProductos`, `cct`, `migrationsOldDb`); verificación de integridad a nivel archivo/DB (`restoreCheck`, `PRAGMA` vía helpers de `dialect.js`, corrupción de ZIPs). **Sin excepción para la lógica de negocio ni para los triggers**: la verificación de `prepare` en tests (rechazo a descuadrar/tocar asientos confirmados) y de la cadena de auditoría va por `BaseRepository`, la misma capa ORM que producción —los triggers/checks viven en la DB y disparan igual—, así las pruebas corren bajo las mismas condiciones que el sistema real.

### Criterio de aceptación

- Ningún test nuevo abre la conexión para consultar datos de negocio: lee/escribe por servicios, repos o `QueryBuilder`.
- La Fase C deja el gate en verde con la lista de excepciones cerrada y justificada en el script.

## 24. Libro legible, aserciones de balance y recurrentes declarativos — [EN CURSO]

Cuatro ideas de la contabilidad en texto plano, traducidas a este ERP (sin copiar su modelo de archivo único ni su interfaz):

- **Aserciones de balance como invariantes chequeables** ✅: `AsientoService.verificarInvariantesContables` (`GET /api/tesoreria/invariantes-contables`) prueba en runtime que ningún asiento confirmado descuadra y que el período cuadra; las aserciones configurables por empresa (`empresa_config.invariantes_saldo_json`: `{cuenta_codigo, tipo: min|max|igual, valor}`) se evalúan contra el mayor en su naturaleza. Es la versión declarativa y continua de los tests de. **Cableado operativo** ✅: el estado operativo (`BackupRestoreService.getEstadoOperativo`) incluye las invariantes en `metricas.invariantes_contables` y las duras (balance, cadena hash, arrastre, aserciones configuradas) disparan `sistema.alerta` deduplicado por código; la brecha `stock_vs_mayor` se muestra sin alertar (deuda histórica conocida).
- **Transacciones automáticas por reglas** (pendiente): hoy los efectos viven en `domainEvents` (código). El paso siguiente es declarar en datos las reglas simples de imputación (categoría → cuenta, canal → cuenta) editables y auditables desde Configuración, manteniendo el motor de eventos como ejecutor.
- **Transacciones periódicas** ✅: plantillas `asientos_recurrentes` (día del mes + líneas) generadas por el worker `asientos_recurrentes` como **borrador revisable** antes de confirmar, idempotentes por período (`ultimo_periodo`). Base para depreciación, provisiones y sueldos sin lógica repartida en cada servicio. **Pantalla de administración** ✅ (`/contabilidad/planificacion`: alta/edición con editor de líneas, activación y generación manual de vencidos); cada plantilla espeja además su proyección de flujo de caja en Tesorería, sin doble carga.
- **Diario legible y exportable** ✅ (primera forma): `GET /api/tesoreria/diario-legible` exporta el libro en texto plano (un bloque por asiento, Debe/Haber alineados, totales que cuadran contra el mayor) descargable y auditable fuera del sistema. El encadenado por hash de se apoya en esta misma representación.

### Criterio de aceptación

- Una aserción configurada que no cumple aparece en el estado operativo y en `sistema.alerta` sin tocar código.
- El diario exportado de un período totaliza igual que el balance de sumas y saldos del mismo rango.
- Una plantilla recurrente vencida genera exactamente un borrador por período; confirmarlo dos veces es imposible por estado.

**Profundización (análisis incorporado):** el principio organizador es «diario inmutable + cuentas dimensionales + aserciones permanentes», no el formato de texto. Pendientes concretas en este marco:

- **Valuación formal de stock** ✅ (base): la recepción debita Bienes de Cambio contra la cuenta de Compras (asiento `valuacion_stock` desde `domainEvents`, idempotente por operación y revertido al anular), la devolución NC a proveedor y los ajustes ingreso/egreso siguen el mismo puente, y la entrega sigue acreditando por CMV con el mismo criterio de costo (lote/promedio). El chequeo `stock_vs_mayor` suma el subdiario con signo por ubicación (traslado interno netea) y costo espejo del CMV; el flujo completo reconcilia en CI. Pendiente: recepciones históricas sin asiento (brecha visible, no afirmada) y el test de VNR/deterioro de sobre esta base.
- **Dimensiones del asiento:** contacto, centro de costo y cuenta de tesorería ya son campos de la línea; ubicación y lote viven en los movimientos de stock referenciados por la operación. El libro mayor por dimensión (ya existe por centro de costo) es el reporte, sin consultas especiales por módulo. **Avance:** `getMayorPorDimension` + `GET /api/tesoreria/mayor-dimension` (centro de costo, contacto, cuenta de tesorería, cuenta del plan).
- **Cuentas memo / postings virtuales:** reservas de stock (`cantidad_reservada`), cheques en cartera, retenciones sufridas y el puente transitorio de MP ya operan como cuentas de control; formalizar cuáles son memo (informativas, fuera del balance principal) para no contaminar los invariantes. **Avance:** flag `es_memo` en el plan de cuentas; el balance de sumas y saldos (y por derivado el estado de resultados) las excluye, el libro mayor de la cuenta las sigue mostrando. La puente transitoria de MP (1.1.09 y sus subcuentas) ya se crea/asegura como memo en templates y en el servicio de MP.
- **Presupuesto vs. real por centro de costo** ✅: presupuesto mensual cargado como dato (cuenta × centro × período) comparado contra el real de los asientos, con pantalla en `/contabilidad/planificacion` (selector de período, comparativo con desviación y centro de costo combobox sobre los centros reales) y centro de costo también en pagos directos. Pendiente menor: presupuesto anual con prorrateo y alertas por desvío.
- **Arrastre de cierre como invariante:** saldo inicial del ejercicio = cierre anterior, verificado en el cierre de ejercicio de forma explícita y no solo implícita por la consulta acumulativa. **Avance:** chequeos `arrastre_cierre` y `arrastre_saldo_inicial` en `verificarInvariantesContables` (sin posteos posteriores en el rango cerrado y resultados en cero + Resultado del Ejercicio = cierre anterior al abrir el ejercicio), con test en CI.
- **Dedup de importaciones como regla declarativa** ✅ (base): `clavesExternasService` declara las fuentes (WooCommerce/Mercado Libre → venta por `external_source`+`external_id`, con índice en `ventas`); si el espejo de un canal quedó sin vínculo, la importación recupera la venta por clave sin duplicar venta, cobro ni preventa. MP conserva su dedup propia por transacción (settlement).
- **Cliente único entre canales** ✅: `buscarContactoPorIdentidad` (id externo → CUIT normalizado → email) compartido por Woo y Meli; Meli ganó el match por email que no tenía. La misma persona no se duplica entre canales y el contacto queda con ambos ids externos.
- **Publicación unificada de catálogo** ✅ (base): `publicarProductoEnCanales` (stock + precio a todos los canales habilitados y mapeados, lazy por canal) con endpoint `POST /api/productos/publicar-canales`, debounce para edición masiva y publicación automática al cambiar un precio (`producto.actualizado`). El stock ya se empujaba por evento; ahora el precio tiene el mismo circuito único.
- **Multi-moneda** ✅ (base, cruza con Fase 2b): `previewRevaluoMe`/`ejecutarRevaluoMe` en `contabilidadAvanzadaService` (`GET /api/tesoreria/revaluo-me/preview`, `POST /api/tesoreria/revaluo-me`) revalúan los saldos en moneda origen a la cotización de cierre de la misma serie `cotizaciones_moneda` (homóloga a `indices_economia`; sin cotización vigente no hay fallback a 1, igual que el hito indexado), posteando la diferencia a 4.2.01/5.2.08 con asiento reversible e idempotente por fecha+moneda. El RECPAM integral sigue en.

## 25. Árboles jerárquicos: reparentado y escala — [PENDIENTE M]

El motor `renderHierarchyTree` (`public/lib/engine/viewsEngine.js`) ya cubre la base en todos sus usos (plan de cuentas, categorías, ubicaciones): búsqueda con expansión hasta el match y ancestros, persistencia del expandido/colapsado por usuario (`localStorage`, `persistKey`), expandir/colapsar todo con contador de nodos visibles, match resaltado con scroll al primero, teclado con `role=tree`/roving tabindex (↑/↓/→/←/Enter) y foco visible, badge de hijos, alta de hijo inline vía `onAddChild` (conectada en el plan de cuentas con el padre preseleccionado) y saldo consolidado de grupo visible en el plan (desde el balance). Lo que falta, por orden de costo/riesgo:

- **Drag & drop para reparentar** (el ítem caro): arrastrar un nodo sobre otro para cambiar su padre. Requiere en el motor (targets válidos, feedback de drop, teclado alternativo) y en el dominio: validación anticiclo en backend (el árbol es `padre_id`, hoy editable por grilla sin chequeo de ciclos en todos los usos), confirmación explícita si el nodo (o su subárbol) ya tiene movimientos/asientos, y endpoint/servicio de reparentado con auditoría — el `PUT` genérico actual no valida ciclos ni movimientos. Empezar por plan de cuentas (padre_id ya persistido) y validar antes de generalizar a categorías/ubicaciones/recetas.
- **Roll-up en el resto de los árboles**: el plan de cuentas ya muestra el saldo del grupo; categorías/ubicaciones podrían mostrar cantidades agregadas (stock por ubicación padre, costo acumulado en estructuras) reutilizando el mismo patrón del caller (precalcular en el render del nodo, sin tocar el motor).
- **Lazy loading de hijos y virtualización**: solo si un árbol real supera ~1000 nodos o el presupuesto de consultas por ruta (categoría) lo marca. Hoy todos los árboles cargan completos (<300 nodos) con re-render O(n) al buscar y toggle nativo sin costo (`<details>`): no pagar la complejidad hasta medirla.

### Criterio de aceptación

- Reparentar un nodo con hijos/movimientos pide confirmación y nunca crea un ciclo (el backend rechaza ancestros como destino).
- El teclado sigue siendo una vía completa de operación del árbol (sin drag obligatorio).
- El roll-up visible se calcula en el caller desde datos ya cargados (sin N+1 ni endpoints nuevos por nodo).

## 26. Cobranza sistemática: diferidos — [PENDIENTE S/M]

El núcleo ya está cerrado y registrado en COMPLETADOS (recordatorios escalonados por mora máxima por SMS opt-in y/o email, con deduplicación por escalón, pausa por promesa vigente, registro de gestiones y corrida diaria/manual). Queda para después:

- **Canal WhatsApp**: sumar WhatsApp como canal de recordatorio dentro del mismo escalonado (hoy SMS y/o email).
- **Escalamiento temporal dentro del mismo escalón**: re-recordatorios con una cadencia menor mientras la deuda siga en el mismo escalón, sin duplicar por corrida.

### Criterio de aceptación

- Un cliente en el mismo escalón recibe como máximo la cadencia configurada, sin duplicados por corrida del worker.
- Apagar WhatsApp detiene ese canal sin tocar el resto de la cobranza.

## 27. Archivos: retención y purga — [PENDIENTE M]

El resto de Archivos ya está cerrado y registrado en COMPLETADOS (búsqueda por contenido sin OCR, carpetas/etiquetas/favoritos y links compartidos con vencimiento). Queda solo la retención:

- **Retención y purga programada**: política por tipo de archivo con plazos en el worker compartido (adjuntos huérfanos y correo entrante sin vincular primero), con conteo de lo purgado en el log. Va junto a la sección de Privacidad y retención de datos personales de este roadmap.

### Criterio de aceptación

- Cada tipo de archivo tiene plazo declarado y una corrida de purga demostrable en test.
- Lo purgado queda contado en el log; ningún archivo dentro de plazo se borra.

## 28. Conversaciones, llamadas y UI general — [EN CURSO]

**Ya existe (verificado, no re-hacer):** compartir pantalla en llamadas (`getDisplayMedia` + tile), barra de fijados visible por canal/DM, tema oscuro con toggle persistido (tokens `[data-theme="dark"]`), toasts con `aria-live`, preferencias de columnas/sort por tabla (`tableKey`), respuestas rápidas como plantillas personales en `localStorage`, y el patrón de árboles con teclado/ARIA de reutilizable.

- **Borradores por conversación persistidos** ✅: el composer guarda el texto por usuario+conversación en `localStorage` al tipear y al cambiar de chat, lo restaura al volver y lo borra al enviar.
- **Salud del TURN** ✅: sonda STUN periódica (cola `turn_salud`, máx. cada 5 min) contra los servidores configurados; si ninguno responde, alerta `turn_caido` en el estado operativo. Sin TURN configurado no alerta. Runbook en `docs/SEGURIDAD_OPERATIVA.md`.
- **Resumir hilo y sugerir respuesta con IA interna** ✅: botones «Resumir» y «Sugerir respuesta» en el encabezado de canales y DMs; contexto acotado a los últimos 50 mensajes (sin adjuntos) detrás del flag de IA existente, con prompts preparados por tarea (resumir solo lo presente / borrador en primera persona sin inventar datos). El resumen se muestra en modal; la sugerencia precarga el composer como borrador editable — nunca envío automático. El bullet de para CRM/Melí comparte el mecanismo. Verificado en `tests/iaService.test.js` y `tests/crmConversaciones.test.js`.
- **Respuestas rápidas compartidas**: backend con scope personal/equipo (hoy solo `localStorage` por usuario y navegador) + orden por uso reciente al tipear `/`.
- **Hilos en canales**: respuestas agrupadas bajo el mensaje raíz (`responde_a_id` ya existe) con contador y vista de hilo; los canales largos dejan de ser una pila plana de citas.
- **Reunión desde el Calendario**: botón en el evento para iniciar la llamada con los participantes del evento (link interno fijo por evento); recién después, **link para externos sin cuenta** firmado como los tokens del portal (un uso/ventana corta, revocable) — es superficie de seguridad nueva: señalización sin usuario exige diseño aparte.
- **Mano levantada y roster formal en llamada**: pantalla y tiles ya existen; falta el estado de mano y la lista nominal de participantes.
- **Resumen post-reunión con IA**: la **transcripción** es el bloqueo (no hay STT); v1 acotada = resumir el chat de la llamada + notas del evento. Transcripción real queda diferida hasta tener proveedor STT.
- **Bandeja unificada** (WhatsApp/Telegram/email del mismo contacto en un hilo): diferida — puente `crm_mensajes` ↔ `mensajes_internos` por contacto, es el ítem más caro del grupo.
- **UI general**: vistas guardadas nombradas por usuario sobre las preferencias de tabla existentes (v1 en `localStorage`, backend después); skeletons y lazy por pestaña (ya); accesibilidad restante (skip-link, recorrido por teclado de la lista de conversaciones con roving tabindex); panel de inicio configurable reusando tableros BI como widgets por usuario; modo compacto como preferencia de densidad sobre los tokens (oscuro ya existe).

### Criterio de aceptación

- Escribir en un chat, cambiar a otro y volver restaura el texto; enviarlo lo borra del borrador.
- Con TURN caído y configurado, el estado operativo lo marca; sin TURN configurado, nunca.
- Resumen/sugerencia IA nunca envía sin confirmación explícita y solo corre si la IA está habilitada para la empresa.

## 29. Firma electrónica en documentos de gestión — [PENDIENTE M]

**Estado actual:** el motor de sellos ya opera con dos capas —sello Ed25519 de empresa (clave autogenerada y cifrada, firma el JSON canónico del documento) y firma del responsable con passkey WebAuthn (el desafío es el hash del payload, verificación de usuario obligatoria, assertion guardada y reverificada)—. Hoy cubre órdenes de producción, recepciones de etapa, comunicaciones oficiales y operaciones de stock (con botón de firma en la orden). Es **firma electrónica** con valor probatorio interno, no firma digital certificada Ley 25.506 (sin certificado de licenciador ICP, sin sello de tiempo de autoridad): para documentos que deban valer así frente a terceros hace falta una integración separada con certificado homologado, fuera de este ítem.

**Alcance:**

- **Orden de compra (prioridad 1):** payload sellable desde el snapshot congelado al enviar; sello automático al enviar y firma passkey del aprobador cuando la orden supera el umbral de aprobación por monto (`compras.aprobar`) o según configuración. Botón «Firmar» y estado del sello en la ficha de la OC.
- **Cierres contables (prioridad 2):** payload con el resumen del cierre (período, totales y hash de los asientos) firmado al cerrar el mes/ejercicio. No firmar asiento por asiento (volumen/ruido): el cierre es la unidad de auditoría.
- **Pagos sobre umbral (prioridad 3):** payload beneficiario + monto + cuenta al confirmar el pago, con umbral configurable en Tesorería.
- **Configuración por empresa:** sección «Firmas» por tipo de documento con modo `ninguna | sello solo | sello + firma del responsable | exigir passkey sobre umbral`, reutilizando el umbral de aprobación de compras. Defaults: OC con sello automático y passkey sobre umbral; cierre con passkey; pagos apagado.
- **Fuera de alcance:** facturas de venta (la validez la da el CAE), movimientos de stock y pagos chicos (volumen), firma digital certificada ICP (proyecto aparte), y la firma de terceros sin usuario (sigue el mecanismo por token/portal de documentos de proyecto).

**Alta de proveedores (ítem separado, no firma):** el alta interna ya existe (ficha de contacto con rol proveedor y alta rápida); el portal del proveedor es de consulta. Si se aborda después, es un **onboarding asistido interno** (validación CUIT contra padrón ARCA A5 ya disponible, condición IVA, CBU, rubros, adjuntos, estado pendiente de aprobación), no un formulario público abierto (riesgo de datos bancarios falsos). La aceptación de condiciones por el proveedor desde su portal puede apoyarse en la firma por token existente.

### Criterio de aceptación

- Una OC sobre el umbral no se envía sin la passkey del aprobador cuando el modo configurado lo exige; el sello verifica vigente y se marca modificado si la OC cambia después de sellada.
- Un cierre firmado no puede rehacerse sin que la verificación lo marque modificado; el resumen firmado coincide con el balance del período.
- Con el modo en «ninguna», ningún flujo actual cambia (sellos automáticos de órdenes de producción siguen como están).
- Ningún documento sellado de esta tanda se presenta como firma digital certificada Ley 25.506 en UI ni en documentación.

## 30. POS: terminales de pago PSP, cupones y lotes de tarjeta — [PENDIENTE M]

**Estado actual:** el POS ya cobra mixto con recargos por medio de pago, redondeo de vuelto, arqueo de efectivo por denominaciones, cola offline idempotente (`client_tx_id`), anulación/nota de crédito y ticket térmico. Pero una tarjeta hoy es solo texto libre: `cobro_lineas` guarda `cuenta_id`, `metodo`, `referencia` y `monto` (`src/modules/tesoreria/models.js`), sin terminal PSP, sin intent de pago aprobado antes de confirmar la venta y sin datos de cupón consultables (autorización/NSU, marca, emisor, últimas 4, cuotas). El «lote» del POS es el de inventario, no el cierre de lote de la terminal. El arqueo solo controla efectivo y la tarjeta se imputa como acreditada al instante en la cuenta destino, sin lote que conciliar contra la liquidación neta real (bruto − comisiones − retenciones). Mercado Pago online ya tiene el patrón a generalizar: credenciales cifradas en `mp_config`, espejo de `settlement_report`/`mp_pagos`, cobro con transitoria `1.1.09` y link de pago en Ventas — pero no llega al POS.

**Alcance por fases:**

- **Fase 0 — Cupón manual estructurado (sin hardware):** campos de cupón en la línea de cobro (`nro_autorizacion`, `marca`, `emisor`, `ultimas4`, `cuotas`, `medio` débito/crédito/QR), referencia obligatoria cuando el método es tarjeta, y tabla `lotes_tarjeta` (PSP, terminal, fecha de cierre, estado abierta/cerrada/liquidada, totales bruto/comisión/neto). El cierre de caja muestra el esperado por PSP/lote además del efectivo. Sirve ya con cualquier terminal standalone y es el insumo de la conciliación de la Fase 1+.
- **Fase 1 — Adaptador común + Mercado Pago Point:** interfaz `PaymentTerminalProvider` (`createPayment`, `getPayment`/polling, `cancel`/`refund`, `closeBatch`, `getSettlement`) con tablas `terminales_pago` (PSP, `terminal_id`, cuenta de tesorería, método de pago) e `intentos_pago_psp` (id externo, estado, autorización, NSU, `raw_json`). Primer adaptador: MP Point Orders API (`config.point.terminal_id` = `tipo__serial`, `external_reference` = la venta/`client_tx_id`), reusando credenciales, firma de webhook y settlements existentes. Flujo nuevo de dos tiempos: se crea el intent, la venta+cobro solo se confirman tras la aprobación (rechazo/timeout deja el carrito intacto, sin venta fantasma); un pago con terminal nunca entra en la cola offline (sin red: efectivo o manual de la Fase 0). Contablemente, la línea PSP cobra contra la cuenta/transitoria «a liquidar» del proveedor y la liquidación mueve el neto al banco con comisiones y retenciones separadas, como ya hace el módulo MP.
- **Fase 2 — Payway Terminal Integrada:** segundo adaptador contra su API (`/payments` tarjeta/QR y `/settlements` cierre de lote), multiadquirente y con lote nativo que alimenta `lotes_tarjeta`.
- **Fase 3 — Getnet / Clover / Nave según demanda:** Getnet Get POS Integrado (doc/SDK comercial, pedir acceso al gestor), Clover semi-integración por Connector (aprobación de app y pairing; en AR el closeout es automático, sin reembolso manual ni preauth) y Nave (checkout/QR online documentados; la API de terminal integrada hay que confirmarla con el comercial). Cada PSP es un adaptador más, sin tocar el POS.

**Seguridad:** nunca PAN — solo token, autorización y últimas 4 que devuelve el PSP; credenciales cifradas y enmascaradas como `mp_config` (nunca en `.env`), webhook con firma verificada y polling como respaldo, idempotencia por `client_tx_id`/`external_reference` con unicidad en la BD.

**Bloqueo comercial (no técnico):** cada PSP exige alta de comercio/terminal y ambiente de homologación del cliente; definir con qué PSP/terminal se opera antes de la Fase 1. Orden sugerido: Fase 0 + MP Point (el cableado online ya está), Payway después si el parque es multiadquirente.

### Criterio de aceptación

- Un cobro con tarjeta guarda cupón buscable por autorización/NSU y entra en un lote cerrable; el arqueo de cierre compara efectivo contado y tarjeta del lote contra lo declarado.
- Con terminal integrada, el monto viaja solo del POS a la terminal: si el PSP rechaza o vence el intent no se crea venta ni cobro; si aprueba, venta, cobro y cupón quedan vinculados por el id externo.
- La liquidación importada/descargada del PSP cuadra contra el lote (bruto − comisiones − retenciones = neto) y las diferencias quedan visibles por venta, sin inflar el saldo bancario antes de la acreditación.
- Sin credenciales PSP configuradas, el POS sigue cobrando igual que hoy (Fase 0 manual).

## 31. RRHH: departamentos, jerarquías, organigrama imprimible y aprobación por jefe — [PENDIENTE M/L]

**Estado actual:** `empleados.puesto` es texto libre y `sector` un enum cerrado (`Producción | Administración | Comercial`, `src/modules/rrhh/models.js:28-34`); no existen departamento, jefe ni organigrama. El `sector` tiene consumidores duros —el asiento de sueldos lo usa binario con `cuenta_sueldos_id` como override (`nominaService.js:1755-1757`) y el Libro de Sueldos Digital lo imprime en el registro 02 (`libroSueldosDigitalService.js:115`)—, así que no se elimina: pasa a ser atributo del departamento. Las licencias ya tienen flujo `Pendiente → Aprobada/Rechazada` y solicitud desde el portal (`portalService.solicitarLicencia`, `nominaLicenciasArtService.js`), pero sin control de quién aprueba ni registro de la decisión. A favor: `empleados` ya es empresa-scoped con `usuario_id` (resuelve al jefe en sesión), el engine ya trae `renderHierarchyTree` para la vista en árbol accesible y el patrón de árbol validado es `ubicaciones.parent_id`. Plan detallado de trabajo: `/home/tiago/.opencode/plan/rrhh-departamentos-jerarquias-organigrama.md` (fuera del repo).

**Alcance (primera implementación, decisiones cerradas):**

- **Dos ejes independientes y configurables.** *Departamento* = unidad organizativa (tabla nueva `rrhh_departamentos` empresa-scoped, árbol `padre_id`, `codigo` único por empresa, `sector` heredado del enum actual, `responsable_empleado_id`, `orden`, `activo`) y *jefe directo* = línea de reporte por persona (`empleados.jefe_id`). En empresas reales divergen (operario cuyo jefe es el capataz y no el responsable de Producción; empleado de un departamento con jefe en otro — matriz): por eso son dos FKs, no uno derivado. El responsable de departamento **no reemplaza** al jefe: uno encabeza la unidad, el otro supervisa a la persona. Config por empresa: `rrhh_organigrama_eje` (`departamento|jefe|ambos`, el usuario alterna si es `ambos`).
- **Datos**: `empleados.departamento_id`/`jefe_id`, `empleado_contratos.departamento_id` (snapshot), `empleado_licencias.aprobador_empleado_id`/`aprobado_por_usuario_id`/`fecha_decision`/`motivo_rechazo`, `rrhh_vacantes.departamento_id` — todo FK nullable SET NULL. Migración idempotente: siembra los 3 departamentos raíz del enum actual por empresa y backfill por nombre; el `sector` del empleado se resincroniza desde su departamento (sin departamento conserva el valor manual) para no tocar asiento ni LSD.
- **Aprobación de licencias por jefe, en la v1.** Config `rrhh_aprobacion_licencias` (`ambos` default | `jefe` | `rrhh`): en `ambos` deciden el jefe directo **o** RRHH/admin — el fallback al responsable de departamento es solo de *enrutamiento/notificación* (a quién le llega primero), nunca de permiso, y sin estructura cargada el comportamiento es idéntico al actual. El fallback como *permiso* (jefe → responsable → responsables de departamentos padres → RRHH) solo es obligatorio en el modo `jefe` estricto, donde sin él una licencia sin jefe resoluble quedaría trabada. Nunca aprueba el propio solicitante. Bandeja «Solicitudes de mi equipo» en el portal del empleado-jefe (`GET /api/nomina/licencias/pendientes-mias`), decisión registrada y eventos `licencia.aprobada`/`licencia.rechazada` además del `licencia.solicitada` existente.
- **Organigrama en diagrama de cajas imprimible** (no solo el árbol indentado): caja de departamento con responsable y dotación directa/total; caja de empleado con nombre, puesto y legajo; en `ambos`, árbol principal por departamentos con las personas agrupadas por jefe directo y el departamento del jefe como etiqueta si difiere. Conectores CSS, colapsar subárbol, buscador con scroll al nodo, vista árbol accesible del engine como modo alternativo, impresión horizontal A4/A3 sin chrome de la app. El payload nunca incluye sueldos: el jefe ve su equipo sin exponer haberes ajenos.
- **Validaciones**: anti-ciclos en ambos ejes (caminar ancestros; nunca auto-padre ni descendiente como padre/jefe), misma empresa en todos los FK, jefe nuevo activo, baja de departamento con hijos o gente bloqueada (patrón ubicaciones), al egresar un jefe sus subordinados se reasignan o escalan. Sin jefes ni departamentos, el organigrama muestra las bandejas «Sin departamento» / «Sin jefe asignado» en vez de error.

**Fuera de alcance:** catálogo de puestos con nivel jerárquico (`puesto` sigue texto libre; el nivel sale de la profundidad), snapshot de departamento en `liquidacion_recibos` (el costo histórico sigue por sector), drag & drop para reparentar (sección 25; v1 por select), aprobación de fichajes/horas extra por jefe.

### Criterio de aceptación

- Departamento o jefe cíclico, de otra empresa o ya egresado es rechazado por API; sin estructura cargada, altas, licencias, asiento y LSD operan igual que hoy.
- Asignar departamento resincroniza el `sector` y el asiento de sueldos/LSD no cambian de comportamiento (suite de nómina verde sin tocar expectativas).
- Una licencia solicitada por el portal la decide su jefe directo o RRHH según config, queda registrada con aprobador y fecha, y rechazar exige motivo; en modo `jefe` estricto siempre hay cadena de fallback hasta RRHH.
- El organigrama alterna entre Departamentos/Jefes/Ambos según config, colapsa, encuentra una persona y se imprime en horizontal legible sin exponer sueldos.

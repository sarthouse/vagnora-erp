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
| — | §5 (integración con un sistema externo de manufactura) | — | Decisión de arquitectura condicional: no forkar Vagnora |
| — | §6 (migración a PostgreSQL: fachada síncrona sobre worker, base por cliente, co-ubicación obligatoria) | L | Bases asentadas; arranca con el spike de la fachada y la medición de latencia |
| — | §7 (confianza verificable: diligencia del taller, comunicaciones fehacientes y cupo progresivo) | M | Fases 1/2/2b hechas; Fase 3 solo con contraparte real; el módulo fiduciario sigue apagado por defecto |
| — | §8 (vistas CRUD a schema declarativo: Casos, Etapas, Condiciones comerciales, Activos fijos, ART y Categorías de contacto) | S/M | Migraciones de bajo riesgo, una por pantalla; el resto híbrido no se toca |
| — | §9 (gastos de vehículos y empleados: dimensión en el gasto, bitácora con odómetro y rendiciones) | M | Independiente; reutiliza pagos, compras, anticipos y el agrupado por centro de costo existentes |
| — | §10 (QR: presets con QR en etiquetas, QR en remitos y documentos operativos, QR en enlaces a terceros y escaneo por cámara) | S/M | El motor de etiquetas y el generador QR propios ya existen; es contenido y lectura, no infraestructura nueva |
| — | §11 (SMS: cablear el adaptador Twilio existente con cola, registro y bindings transaccionales; MMS descartado en favor de WhatsApp + link al portal) | S | Adaptador y configuración ya existen; falta solo el cableado por eventos |
| — | §12 (WhatsApp nativo completo y analítica de campañas Meta/TikTok: plantillas, recibos y media; sync de inversión con CPL/ROAS cruzado contra el CRM) | L | WhatsApp entra/sale hoy (webhook + texto); la pauta requiere aprobación de app en Meta y TikTok antes que código |
| — | §13 (circuito requerimiento→orden→etapas: lanzamiento con pasos previos, órdenes parciales contra pendiente, snapshot al lanzar y aviso al taller) | M | La asignación de taller y la guardia anti-duplicado ya entraron; queda el resto del circuito |
| — | §14 (ubicaciones por empresa: segmentar el catálogo de depósitos hoy compartido) | M | Condicional: hoy el catálogo es compartido y el stock ya se segrega por empresa en quants y movimientos |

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

---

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

---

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

---

## 11. SMS transaccional (y MMS descartado) — [PENDIENTE S]

El envío de SMS está construido a medias: existe el adaptador Twilio (`proveedoresTransaccionalesService.js`, con credenciales cifradas y degradación legible sin configurar) y su pantalla en Integraciones → Proveedores transaccionales, pero **nada llama hoy al adaptador**. MMS se descarta para Argentina: el soporte de los carriers locales vía Twilio es muy limitado, la media exige URL pública (los adjuntos del sistema van autenticados) y cuesta más que el SMS; el reemplazo natural ya existe — WhatsApp (webhook de Meta y links `wa.me`) para foto/documento y el SMS con link al portal público para ver remitos o facturas.

Alcance:

- **Método de envío y normalización**: `enviarSms()` sobre el adaptador existente, con normalización del teléfono del contacto a formato internacional E.164 (hoy es texto libre).
- **Cola y registro**: cola `sms_salientes` en el worker compartido con reintentos (solo ante error de red o 5xx; 401/403 cortan y se reportan) y tabla de registro por envío (proveedor, id externo, estado), mismo patrón que las notificaciones salientes de Slack.
- **Bindings transaccionales acotados**: venta confirmada/aviso de envío con tracking, vencimientos (cheques y obligaciones) y pago en revisión de Mercado Pago. Mensajes cortos de un segmento (≤160 caracteres), sin marketing.
- **MMS**: no se implementa; el adjunto rico va por WhatsApp o por link al portal en el cuerpo del SMS.

### Criterio de aceptación

- Sin proveedor configurado, todo degrada con el mensaje legible existente y ningún flujo se bloquea.
- Cada envío queda registrado con estado y hora; un evento nunca genera dos SMS ante reintentos del worker.
- Los bindings son opt-in por evento y el costo queda acotado a avisos transaccionales cortos.

---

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

---

## 13. Circuito requerimiento → orden → etapas: arreglos restantes — [PENDIENTE M]

Ya entró la base: el requerimiento tiene taller por defecto (precedencia receta → requerimiento → configuración de etapa al crear la orden), la API valida que el contacto sea taller, hay guardia que impide lanzar una segunda orden sobre el mismo requerimiento, la reasignación de taller recalcula la tarifa snapshot y se bloquea con saldo enviado o compra ya imputada, y la ficha de la orden tiene asignación masiva a etapas sin taller. Queda planificado:

- **Lanzamiento con paso previo**: «Lanzar Orden de Producción» hoy crea la orden en un clic sin elegir taller, lote ni fecha objetivo. Pasar a un modal previo con esos datos (taller por defecto del requerimiento preseleccionado, fecha de inicio/objetivo editables), reutilizando el alta de orden.
- **Órdenes parciales contra cantidad pendiente**: la guardia actual bloquea cualquier segunda orden; el flujo completo calcula el pendiente (líneas del requerimiento menos órdenes activas ya lanzadas) y permite lanzar parciales hasta agotar la cantidad, con el estado del requerimiento derivado (En Producción → Entrega Parcial → Entregado) sin edición manual.
- **Snapshot de insumos al lanzar**: si la receta cambia después de creado el requerimiento, su snapshot queda viejo hasta editar el pedido. Al lanzar la orden se debe recalcular contra la receta vigente (o avisar la diferencia) y dejar constancia en la orden.
- **Aviso al taller al asignar o reasignar**: generar el enlace de portal de la etapa automáticamente y notificar (correo/tópico) cuando una etapa recibe taller por primera vez o cambia, en línea con las comunicaciones fehacientes de la §7.
- **Flujo presupuesto → curva → requerimientos**: `createPedidosFromCurva` no propaga taller por defecto ni fecha estimada por grupo; alinearlo con el alta manual de requerimiento.

### Criterio de aceptación

- Lanzar una orden parcial dos veces no supera la cantidad del requerimiento, y el estado del requerimiento refleja lo lanzado sin intervención manual.
- La orden lanzada consume insumos de la receta vigente al momento del lanzamiento, con la diferencia visible si el snapshot del requerimiento venía viejo.
- Asignar un taller a una etapa sin taller deja el enlace de portal del taller disponible sin pasos manuales extra.

---

## 14. Ubicaciones por empresa: segmentar el catálogo de depósitos — [PENDIENTE M · condicional]

**Estado actual:** `ubicaciones` es catálogo compartido (`sharedByEmpresa`, `empresa_id` nullable, `UNIQUE(empresa_id, codigo)`), igual que productos y plan de cuentas. El stock ya queda segregado por empresa en `stock_quants` y `movimientos_stock` (cada empresa consume y exhibe solo sus quants), y los fallbacks por código (`DEP-CENTRAL`, `PROD-TERM`) resuelven sobre ese catálogo único. El `ubicacion_id` del punto de venta se guarda pero ningún flujo lo consume hoy (Ventas usa la ubicación de la venta y el POS la de la sesión de caja).

**Por qué no ahora:** ambas empresas operan del mismo depósito físico y no hay contaminación contable — la segregación ya existe donde importa (el stock). Segmentar obligaría a sembrar el árbol de ubicaciones por cada empresa nueva y a garantizar los fallbacks por código en cada una, sin beneficio actual.

**Disparador para activarlo:** depósitos físicamente separados por sociedad, usuarios de una empresa que no deben ver las ubicaciones de la otra, o una exigencia de custodia separada.

**Trabajo cuando se active:** pasar `ubicaciones` a empresa-scoped (`empresa_id` notNull) con migración que asigna las compartidas a la primera empresa y siembra copia del árbol en cada alta de empresa (`createEmpresa`), incluidos `DEP-CENTRAL`/`PROD-TERM`/`VIRT-*`; el árbol (`parent_id`) queda dentro de la empresa; los fallbacks por código resuelven por empresa sin cambios de firma en los consumidores.

### Criterio de aceptación

- Cada empresa lista y opera solo con sus ubicaciones; el fallback de entrega resuelve `PROD-TERM`/`DEP-CENTRAL` de la empresa activa.
- El stock histórico conserva su empresa (vive en los quants) y no requiere migración de movimientos.
- Una empresa nueva nace con su árbol de ubicaciones sembrado, sin pasos manuales.

---

## 15. Expansión de IA sobre el motor multi-proveedor — [PENDIENTE M]

Con `IaService` (Gemini, OpenAI y Claude cifrado por empresa, rate-limit y feature flag) ya operativo como V1 en Conversaciones, los siguientes frentes reutilizan esa misma base manteniendo siempre la regla de **asistente de consulta o borrador** (nunca confirma asientos, CAE ni movimientos de stock de forma autónoma):

- **Bot de Conversaciones v2 (consultas de solo lectura)**: exponer herramientas acotadas de solo lectura sobre los servicios del ERP (stock por SKU, ventas del período, saldo de caja, estado de OPs/requerimientos y vencimientos) para responder en lenguaje natural sin memorizar comandos.
- **CRM y Preguntas de Mercado Libre / WhatsApp**: botón *«Sugerir respuesta»* que pre-llena el borrador leyendo los últimos mensajes y el stock/precio real del producto consultado (con envío manual del operador), y botón *«Resumir hilo»* para guardar una nota interna en CRM o Casos/RMA.
- **Carga de Compras desde PDF/foto de factura (Visión multimodo)**: extraer CUIT, tipo/punto de venta/número, fecha, líneas, IVA y percepciones para pre-llenar un borrador de Compra que el usuario revisa y confirma.
- **Catálogo y Canales (WooCommerce / Mercado Libre)**: botón *«Redactar descripción»* en la ficha de plantilla usando sus atributos reales (categoría, variantes, UDM).
- **Conciliación bancaria / MP y analítica MRP**: sugerir `plan_cuenta_id` o categoría de gasto en movimientos sin regla previa, y generar resúmenes bajo demanda en Costos Consolidados y Scorecard de Talleres.

### Criterio de aceptación

- Ningún flujo de IA ejecuta escrituras fiscales, contables o de stock sin confirmación explícita del usuario; toda sugerencia nace como borrador o texto editable.
- Cada frente respeta el aislamiento por empresa, el feature flag de su módulo y el rate-limit por usuario, degradando con mensaje claro cuando la IA está apagada o sin clave.

---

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

---

## 17. Compresión y backups semanales automáticos — [PENDIENTE S]

- **Compresión de respaldos (`gzip` / `zip`):** comprimir los dumps y exportaciones periódicas antes de subirlos a **S3 compatible** o **Google Drive** (sin soporte para FTP plano por seguridad).
- **Programación semanal automática:** tarea recurrente configurable con retención (ej. últimas 4 semanas) y aviso en Conversaciones / log ante fallo o éxito.


# Producción — checklist de salida, operación y pentesting

> Runbook para poner Vagnora ERP en producción real (una PyME, una instancia). Complementa la guía de primera implementación ([PRIMERA_IMPLEMENTACION.md](PRIMERA_IMPLEMENTACION.md)) y las reglas de desarrollo ([DEVELOPMENT_RULES.md](DEVELOPMENT_RULES.md)).

## Arquitectura de despliegue (resumen)

- **Monoinstancia** Node.js 24 sin build step ni dependencias runtime: `node server.js`. SQLite por base de datos (una por empresa-instancia o copia de trabajo), acceso siempre vía `BaseRepository`.
- **Volúmenes persistentes obligatorios:** lo que apunten `DB_DIR` (archivos `.sqlite` + `afip_crts/`), `UPLOADS_DIR` (adjuntos por base e `imagenes/` compartida) y `LOG_DIR` —defaults `db/`, `src/uploads/` y `logs/`—. En despliegues que reemplazan la carpeta de la app (Hostinger), los tres deben ser rutas **absolutas fuera** de la carpeta desplegada. Sin persistencia externa, cualquier redeploy pierde datos.
- **No escalar a múltiples réplicas** sobre el mismo SQLite: el acceso es sincrónico al archivo. La migración a PostgreSQL está decidida y planificada aun sin multi-instancia (ver el ítem de migración a PostgreSQL en `ROADMAP_Y_SPECS_PENDIENTES.md`: fachada síncrona sobre worker, una base por cliente, Postgres co-ubicado con la app); hasta el corte, producción sigue en SQLite monoinstancia.
- **PostgreSQL (`DB_DRIVER=pg`, Fase 1):** Postgres **co-ubicado en la misma máquina/VPS** que la app (nunca un servidor lejano: cada consulta suma un roundtrip). Una base por cliente (`PG_DB_PREFIX` + nombre lógico, default `vagnora_<base>`), creada sola al primer acceso si falta. El rol de la app necesita `CREATEDB` y ser dueño de sus bases (sin superusuario); `pg_dump` y `psql` deben estar en el `PATH` del proceso (backups, duplicados, drills y demo los invocan). La conexión se define solo por entorno (`DATABASE_URL` o `PGHOST/PGPORT/PGUSER/PGPASSWORD`), nunca en el repo. Los volúmenes persistentes siguen siendo `UPLOADS_DIR` y `LOG_DIR` (y `DB_DIR` solo si conviven bases SQLite); la persistencia de los datos pasa a ser la del datadir de Postgres, cuyo backup operativo (PITR/`pg_dump` programado fuera del ZIP de la app) es responsabilidad del hosting. El gate de respaldo y los drills funcionan igual: el drill restaura el último backup en una base efímera PG y verifica tablas clave. Como paso interino puede usarse Postgres administrado (p. ej. Supabase free para una sola instancia): usar conexión directa o en modo sesión (los prepared statements y las transacciones con afinidad no van con pooling en modo transacción), sabiendo que el plan free pausa el proyecto tras una semana sin actividad y que el alta de bases por cliente vía `CREATE DATABASE` no aplica en ese servicio (una base por proyecto); la salida definitiva es el VPS con Postgres co-ubicado.
- En Railway el despliegue va por autodetección de Node del builder, sin Dockerfile en el repo: no agregar uno, porque el servicio está configurado para ese camino y un Dockerfile cambia el builder y puede romper la validación. Sin plataforma: `npm start` con Node 24+ alcanza.
- **Linux en servidor propio (systemd):** `./deploy/instalar-servicio.sh` genera e instala la unidad `vagnora.service` (usuario actual, puerto `PORT` o 3000, reinicio automático y arranque al iniciar el equipo), detectando un Node estable ≥22 —runtime portable del repo, fnm/nvm o sistema, nunca el shim de la shell actual—. Uso manual equivalente: `./iniciar.sh` (par del `.bat` de Windows). Logs con `journalctl -u vagnora -f`; el servicio corre desde el repo, así que `db/`, `src/uploads/` y `logs/` siguen siendo los volúmenes locales de siempre.
- **Hostinger:** tiene dos caminos viables y uno solo recomendado para producción. (a) **Web Apps administrado** (planes Web/Cloud, preset *Other* + entry `server.js`, Node 22/24): la app arranca y se reinicia sola, pero el proceso es **on-demand** (se apaga sin tráfico y despierta con el próximo request), hay timeout de 120 s por request y **no hay workers siempre encendidos** —los pollings de Woo/MeLi y la limpieza demo de `server.js` solo corren mientras hay tráfico; lo periódico va por cron jobs externos—. Además cada deploy crea una carpeta de build nueva (`hbuilds/versions/<id>`, versiones viejas se purgan) y borra lo no versionado (base, uploads y `.env` autogenerado): `DB_DIR`, `UPLOADS_DIR` y `LOG_DIR` deben apuntar **fuera** de `hbuilds` a un directorio persistente del home (ej. `appdata/{db,uploads,logs}` dentro del dominio), y `SECRET_TOKEN` debe estar **fijado en el panel de variables** con el valor de la base importada —si se regenera en cada deploy, se pierden las sesiones y se vuelven ilegibles los secretos cifrados de la base—. La caché del CDN automático de Hostinger reescribe JS/CSS a `max-age=604800` aun cuando el origen manda `no-cache`: hay que purgarla tras cada deploy, con el botón «Vaciar caché» del panel, el Modo de desarrollo, o cargando `HOSTINGER_API_TOKEN` (+ `HOSTINGER_USERNAME`/`HOSTINGER_DOMAIN`) en el entorno —el servidor purga al arrancar— y el mismo token como secreto en GitHub para el workflow que purga tras cada push a `main`. (b) **VPS KVM de Hostinger:** control total; se usa el mismo esquema de esta guía sin cambios (systemd + reverse proxy + SQLite en disco persistente, workers siempre activos). SQLite no es problema en ninguno de los dos: el modelo de la app es monoinstancia con un solo proceso, que es exactamente lo que SQLite necesita; el riesgo es la persistencia entre deploys del hosting administrado, no el motor.
- **Puertos 80/443: los toma un reverse proxy, nunca la app.** El servidor Node escucha siempre en un puerto alto (`PORT`, 3000 por defecto) y **no** ata 80/443: eso necesitaría privilegios de root, metería la gestión de certificados TLS dentro de la aplicación y acopla el despliegue a un solo dominio. Cuando haga falta acceso público (dominio propio, enlaces de portal compartibles fuera de la LAN, webhooks de Mercado Pago/Meta), se pone delante un reverse proxy en la misma máquina ocupando 80 (redirect + desafío ACME) y 443 (TLS), y proxificando al puerto de la app. **Elección de proxy:** en instalación limpia, **nginx** (ejemplo listo para copiar en `deploy/nginx-vagnora.conf.example`: liviano, un solo archivo, `certbot --nginx`); El ejemplo deja el cuerpo máximo en 20 MB, timeouts de 120 s para PDFs/importaciones y sin caché larga de estáticos —los módulos JS no llevan hash en el nombre y un deploy tiene que verse sin forzar recarga en cada cliente—. En ese esquema el servicio se instala con `VAGNORA_HOST=127.0.0.1./deploy/instalar-servicio.sh` para que Node escuche solo loopback y nadie saltee el proxy entrando directo por el 3000; `COOKIE_SECURE=true` y `ALLOWED_HOSTS` acotado al dominio. Sin dominio público (LAN/Tailscale), el 3000 directo sigue siendo el camino correcto y no hay nada que tocar.

### HTTPS dentro de Tailscale (sin reverse proxy propio)

Sobre la red Tailscale no hace falta nginx ni certificados manuales: el propio daemon de Tailscale termina TLS con un certificado válido para `https://<equipo>.<tailnet>.ts.net` y proxifica al puerto de la app. La app detecta ese HTTPS por el encabezado de proxy y manda la cookie de sesión con `Secure` sola; el acceso directo por HTTP (IP del tailnet o LAN) sigue funcionando sin `Secure`.

1. Habilitá los certificados HTTPS en la consola de Tailscale (DNS → HTTPS Certificates) si `tailscale serve` los pide.
2. Serví la app por el tailnet: `tailscale serve --bg --https=443 http://127.0.0.1:3000` (con el puerto real de `PORT` si difiere). Queda corriendo en segundo plano; `tailscale serve status` muestra la URL `https://...ts.net`.
3. En el `.env`: `TRUST_PROXY=true` (habilita leer `X-Forwarded-Proto`/`X-Forwarded-For` que fija el proxy de Tailscale) y `HOST=127.0.0.1` para que Node escuche solo loopback y todo el acceso pase por el túnel. `COOKIE_SECURE` puede quedar en `false`: por HTTPS la cookie sale `Secure` igual, y por HTTP directo no se rompe la sesión.
4. `ALLOWED_HOSTS` no necesita el nombre `*.ts.net`: los hosts locales, LAN y del tailnet se aceptan siempre. Sí hay que listar un dominio propio si se sirve con dominio custom.
5. Verificá en **Configuración → Parámetros técnicos → Diagnóstico del entorno** entrando por la URL `https://`: debe mostrar la URL detectada con `https://` y `cookie_secure` efectivo en `true`. Entrando por `http://<ip-tailnet>:3000` debe seguir andando sin `Secure`.

`tailscale funnel` publica el servicio a internet abierta: es el camino público del punto anterior (reverse proxy/TLS al mundo) y pide el checklist completo de esta guía; para uso interno alcanza `serve`, que solo responde dentro del tailnet.

## Checklist antes de salir a producción

### 1. Red y secretos

- [ ] Servir **solo por HTTPS** con dominio propio y reverse proxy/TLS correcto.
- [ ] Cookie segura: detrás de HTTPS sale sola con atributo `Secure` por request (con `TRUST_PROXY=true`); `COOKIE_SECURE=true` solo si se quiere forzarla siempre. En LAN/Tailscale por HTTP plano dejarlo en `false` o la sesión no persiste.
- [ ] `ALLOWED_HOSTS` acotado al dominio real (nunca `*` en internet).
- [ ] `SECRET_TOKEN` largo, único y **persistente** entre reinicios (está en el `.env` con permisos `600`; rotarlo invalida sesiones y el cifrado de secretos guardados: rotación = operación planificada).
- [ ] `DB_MASTER_KEY` definida: protege el gestor de bases (crear/duplicar/borrar/backups).
- [ ] `NODE_ENV=production`: el link de recupero **nunca** se escribe en logs en este modo, y el nivel de ruido de log baja.

### 2. Datos y fiscal

- [ ] Corte histórico + stock inicial cargados y validados **antes** de encender canales (ver instructivo, sección de integraciones).
- [ ] Homologación ARCA/AFIP completada y promovida a producción con certificado real. Sin esto: no emitir comprobantes fiscales reales.
- [ ] SMTP configurado y **probado** desde *Ajustes de Empresa → Correo saliente* (sin SMTP, el recupero y los avisos no llegan: quedan en el registro como fallidos).
- [ ] Alta de usuarios: cada persona con su contacto vinculado, grupos/permisos revisados (principio de menor privilegio: nadie con Administrador si no lo necesita).
- [ ] **Verificación en dos pasos:** las cuentas administradoras la tienen obligatoria (la API queda gateada y el frente fuerza el alta hasta completarla); verificar que cada admin la activó desde Mi cuenta → Seguridad y guardó sus códigos de recuperación. El registro público de cuentas está cerrado por defecto; solo se abre si se necesita (`ALLOW_REGISTRATION=true`).
- [ ] **Crédito y tesorería:** cargá los préstamos tomados vigentes en *Tesorería → Préstamos* (las cuotas se generan solas y alimentan el flujo proyectado); verificá que los cheques en cartera/emitidos aparezcan en el Calendario. Las carpetas de crédito se arman sobre expedientes existentes: checklist bancario y PDF de carátula desde la misma pantalla.
- [ ] **Reloj de fichaje:** si la planta usa el kiosco, `/fichaje` y `POST /api/public/fichajes` quedan expuestos **sin sesión** por diseño (legajo/CUIL + PIN hasheado, con rate-limit por IP y bloqueo de empleados dados de baja). Servilo solo detrás del mismo HTTPS/reverse proxy, asigná PIN por empleado desde su legajo (nunca se expone en la API) y probá un fichaje real antes de habilitar la tablet.

### 3. Backup, restore ensayado y salud operativa

- [ ] **Backup programado en cola activa** (*Configuración → Backups y Drive*: frecuencia manual/diaria/semanal, retención local configurable y registro en el historial). El respaldo incluye la base (checkpoint WAL) y los uploads de la base; el `.sqlite` solo no alcanza.
- [ ] **Copia fuera del servidor**: subilo a Google Drive o a un almacenamiento compatible **S3 cifrado** (AES-256-GCM, formato `VGNBKP1\0`; la clave deriva de `SECRET_TOKEN` vía scrypt). Configurá endpoint/región/bucket/prefijo y retención remota en la misma solapa; «Probar conexión» guarda y valida antes de subir.
- [ ] **Ensayo de restore hecho desde la UI**: con el botón **«Verificar restore»** de cada backup correcto (o `POST /api/config/backups/:id/verificar`) el sistema extrae la base a un temporal aislado —nunca pisa la producción—, corre `integrity_check` y cuenta tablas clave; el resultado (integridad, conteos, cifrado, duración) queda visible. Repetilo tras cada cambio de versión.
- [ ] **Salud y umbrales revisados**: la tarjeta «Salud y umbrales» de la misma solapa (o `GET /api/config/estado-operativo`) muestra antigüedad del último backup, errores de correo de 24 h, tickets POS pendientes de CAE y tamaño del WAL, con alertas según `alerta_backup_horas` (36), `alerta_mail_errores` (5) y `alerta_wal_mb` (50) configurables en la empresa.
- [ ] Nota: `db/afip_crts/` es copia redundante; la fuente de verdad de certificados vive cifrada dentro de la base.

### 4. Operación

- [ ] `GET /health` respondiendo fuera del proceso de negocio (útil para el healthcheck del contenedor/proxy; no expone datos).
- [ ] Logs rotados/revisados (`logs/`): buscar `WARN`/`ERROR` de HTTP y de workers (canales, correo).
- [ ] `DEMO_MODE` apagado en producción (el modo demo crea bases efímeras por sesión; es solo para la demo pública).
- [ ] Actualizaciones: desarrollar en `dev`, integrar a `main` con tag `vX.Y.Z` y redeplegar; reiniciar el proceso tras el deploy para tomar cambios de backend.
- [ ] CI activa en `dev` y `main` (auditorías + tests en cada push).

## Pentesting

### Interno (automatizado, ya en el repo)

```bash
npm run audit          # reglas de arquitectura/SSOT
npm run audit:security # controles de seguridad estáticos
node scripts/pentest.mjs http://localhost:3000   # sondas dinámicas sin sesión
```

El script de pentesting corre contra una instancia **local o de staging con datos ficticios** (nunca producción real): gate de sesión en endpoints sensibles, rate-limit de login, SQL injection básica, token de firma inválido, traversal en uploads, allowlist de `Host` y headers de seguridad. Sale con código ≠ 0 si algo falla; se puede saltear el chequeo de rate-limit con `PENTEST_SKIP_RATE_LIMIT=1` (consume cuota de la IP).

### Externo (antes de exponer en internet, recomendado)

Contratar o ejecutar un pentest autenticado sobre **staging idéntico a producción** (mismos datos ficticios, certificados de prueba). Alcance mínimo sugerido:

1. **Autorización** horizontal y vertical: IDOR entre usuarios/empresas, escalamiento de privilegios, accesos cruzados entre bases (`?db=` solo acepta bases existentes y firmadas vía cookie cuando corresponde).
2. **Autenticación**: recupero, sesiones, bloqueo por intentos, fortaleza de política de contraseñas.
3. **Subida de archivos**: tipos/ejecutables disfrazados, traversal, límites de tamaño, descarga inline vs. attachment.
4. **SSRF y salientes**: webhooks y polling de canales con URLs controladas por la configuración.
5. **Concurrencia e integridad**: doble confirmación de comprobantes, carreras de stock/numeración bajo carga.
6. **Superficie pública**: firma electrónica por token, registro público, demo sandbox y reloj de fichaje de kiosco (PIN incorrecto, fuerza bruta con rate-limit, empleado dado de baja).

Reglas: autorización escrita del titular, ventana acordada, **nunca** contra la base productiva con datos reales, y hallazgos reprocesados hasta cierre con el script interno + suite completa en verde.

## Release: checklist de publicación

De la rama `dev` al tag, en orden (nada de esto se saltea; el merge a `main` va solo con orden explícita):

1. **Borrador de notas:** `npm run release:notes --version X.Y.Z` genera el texto agrupado por tipo desde el último tag; revisalo y pegalo en `CAMBIOS.md` (sección *Sin publicar* → `vX.Y.Z` con fecha). Todo cambio incompatible va rotulado «**Cambio incompatible:**» (también en el cuerpo del commit, así el generador lo destaca).
2. **Completados:** con `--completados`, el mismo script escupe las líneas borrador para `COMPLETADOS.md`; redactalas a mano desde ahí si hace falta.
3. **Bump sincronizado:** `package.json` + lockfile, badge «Beta (vX.Y.Z)» y nota de versión del `README.md` raíz — los tres juntos en un commit `chore(release): bump vX.Y.Z`. La auditoría (Regla 13) exige la sección `vX.Y.Z` presente en CAMBIOS.md.
4. **Verde completo:** `npm run check` (auditorías + tests) en verde sobre el commit del bump.
5. **Tag:** `git tag vX.Y.Z` sobre ese commit; el push de ramas/tags va solo con orden explícita. Al pushear el tag, el workflow `Release` genera las notas desde el tag anterior con `scripts/releaseNotes.mjs` y las publica como GitHub Release (no despliega nada: Hostinger sigue redesplegando desde `main`).
6. **Promoción:** al mergear `dev → main`, la sección *Sin publicar* de CAMBIOS y el bump quedan del lado de `main`; verificar que el despliegue (Railway/Hostinger) tome el tag y hacer un smoke de arranque + login.
7. **Hostinger (deploy desde `main`):** el push a `main` redespliega solo, así que antes del merge: (a) confirmar en hPanel el `NODE_ENV` de la app Node — con `production` el gate de respaldo frena el arranque si la base no tiene un restore drill `ok` reciente (35 días): correr el ensayo desde Seguridad operativa o definir `VAGNORA_SKIP_BACKUP_GATE=1` transitorio y sacarlo tras el primer arranque sano; (b) exportar una copia de cada `.sqlite` como respaldo previo; (c) verificar que el secreto `HOSTINGER_API_TOKEN` exista en GitHub (sin él, la purga de caché de CDN la hace solo el arranque); (d) apenas mergeado, mirar `logs/` del primer arranque (migraciones por paso) y hacer smoke: login + una venta/cobro de prueba. Si el arranque falla por el gate, la salida es la variable de bypass del punto (a), no revertir a ciegas: los pasos de esquema son aditivos.

## Observaciones conocidas (aceptadas, con mitigación)

| Observación | Estado / mitigación |
|---|---|
| `style-src 'unsafe-inline'` en la CSP | Heredado del motor UI; el resto de la CSP es estricta (`script-src 'self'`). Endurecer exige refactor de estilos inline. |
| Fallback de recupero a consola | Solo fuera de `NODE_ENV=production`; en producción el link nunca se loguea y el intento queda registrado como fallido si no hay SMTP. |
| Contraseñas previas a 8 caracteres | La política aplica a altas/cambios nuevos; forzar rotación masiva es decisión del administrador (flujo de recupero por usuario). |
| Sin endpoint de tracking de apertura de correos | Decisión de producto: no se agregaron píxeles de tracking (privacidad). |

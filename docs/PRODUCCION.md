# Producción — checklist de salida, operación y pentesting

> Runbook para poner Vagnora ERP en producción real (una PyME, una instancia). Complementa la guía de primera implementación ([PRIMERA_IMPLEMENTACION.md](PRIMERA_IMPLEMENTACION.md)) y las reglas de desarrollo ([DEVELOPMENT_RULES.md](DEVELOPMENT_RULES.md), en especial la §17 de flujo git).

## Arquitectura de despliegue (resumen)

- **Monoinstancia** Node.js 24 sin build step ni dependencias runtime: `node server.js`. SQLite por base de datos (una por empresa-instancia o copia de trabajo), acceso siempre vía `BaseRepository`.
- **Volúmenes persistentes obligatorios:** `db/` (archivos `.sqlite` + `afip_crts/`), `src/uploads/` (adjuntos por base e `imagenes/` compartida) y `logs/`. Sin volumen, cualquier redeploy pierde datos.
- **No escalar a múltiples réplicas** sobre el mismo SQLite: el acceso es sincrónico al archivo. Si algún día hay hosting multi-instancia o SaaS con escrituras concurrentes reales, recién ahí se evalúa Postgres (ver §17/roadmap); hoy es costo sin beneficio.
- En Railway el despliegue va por autodetección de Node del builder, sin Dockerfile en el repo: no agregar uno, porque el servicio está configurado para ese camino y un Dockerfile cambia el builder y puede romper la validación. Sin plataforma: `npm start` con Node 24+ alcanza.

## Checklist antes de salir a producción

### 1. Red y secretos

- [ ] Servir **solo por HTTPS** con dominio propio y reverse proxy/TLS correcto.
- [ ] `COOKIE_SECURE=true` (obligatorio detrás de HTTPS; en LAN/Tailscale HTTP dejarlo en `false` o la sesión no persiste).
- [ ] `ALLOWED_HOSTS` acotado al dominio real (nunca `*` en internet).
- [ ] `SECRET_TOKEN` largo, único y **persistente** entre reinicios (está en el `.env` con permisos `600`; rotarlo invalida sesiones y el cifrado de secretos guardados: rotación = operación planificada).
- [ ] `DB_MASTER_KEY` definida: protege el gestor de bases (crear/duplicar/borrar/backups).
- [ ] `NODE_ENV=production`: el link de recupero **nunca** se escribe en logs en este modo, y el nivel de ruido de log baja.

### 2. Datos y fiscal

- [ ] Corte histórico + stock inicial cargados y validados **antes** de encender canales (ver instructivo, sección de integraciones).
- [ ] Homologación ARCA/AFIP completada y promovida a producción con certificado real (ver instructivo §AFIP y roadmap §6). Sin esto: no emitir comprobantes fiscales reales.
- [ ] SMTP configurado y **probado** desde *Ajustes de Empresa → Correo saliente* (sin SMTP, el recupero y los avisos no llegan: quedan en el registro como fallidos).
- [ ] Alta de usuarios: cada persona con su contacto vinculado, grupos/permisos revisados (principio de menor privilegio: nadie con Administrador si no lo necesita).

### 3. Backup y restore (probado, no teórico)

- [ ] Backup descargado de cada base productiva (*Bases de Datos → Backup*, protegido por clave maestra) y **guardado fuera del servidor**.
- [ ] **Simulacro de restore hecho**: descargar, abrir esa copia en otra instancia/carpeta, login y verificación de datos críticos (saldos, stock, comprobantes).
- [ ] Rutina definida: frecuencia, retención y responsable. El `.sqlite` solo no alcanza: respaldar también `src/uploads/<base>/` (adjuntos) — el backup de base no incluye los archivos.
- [ ] Nota: `db/afip_crts/` es copia redundante; la fuente de verdad de certificados vive cifrada dentro de la base.

### 4. Operación

- [ ] `GET /health` respondiendo fuera del proceso de negocio (útil para el healthcheck del contenedor/proxy; no expone datos).
- [ ] Logs rotados/revisados (`logs/`): buscar `WARN`/`ERROR` de HTTP y de workers (canales, correo).
- [ ] `DEMO_MODE` apagado en producción (el modo demo crea bases efímeras por sesión; es solo para la demo pública).
- [ ] Actualizaciones: desarrollar en `dev`, integrar a `main` con tag `vX.Y.Z` (regla §17) y redeplegar; reiniciar el proceso tras el deploy para tomar cambios de backend.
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
6. **Superficie pública**: firma electrónica por token, registro público, demo sandbox.

Reglas: autorización escrita del titular, ventana acordada, **nunca** contra la base productiva con datos reales, y hallazgos reprocesados hasta cierre con el script interno + suite (298+ tests) en verde.

## Observaciones conocidas (aceptadas, con mitigación)

| Observación | Estado / mitigación |
|---|---|
| `style-src 'unsafe-inline'` en la CSP | Heredado del motor UI; el resto de la CSP es estricta (`script-src 'self'`). Endurecer exige refactor de estilos inline. |
| Fallback de recupero a consola | Solo fuera de `NODE_ENV=production`; en producción el link nunca se loguea y el intento queda registrado como fallido si no hay SMTP. |
| Contraseñas previas a 8 caracteres | La política aplica a altas/cambios nuevos; forzar rotación masiva es decisión del administrador (flujo de recupero por usuario). |
| Sin endpoint de tracking de apertura de correos | Decisión de producto: no se agregaron píxeles de tracking (privacidad). |

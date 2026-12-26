# Seguridad operativa

Política y runbooks de operación (§27): ensayos de recuperación, rotación de secretos y respuesta ante incidentes. Es el pilar *Explicación/Operación* de seguridad; el contrato técnico vive en `SPECS_TECNICAS.md` y los umbrales en el estado operativo de Configuración.

## Ensayos de recuperación (restore drills)

Un respaldo que nunca se restauró no es un respaldo probado. El sistema corre un **drill** mensual (cola `restore_drills` del worker, objetivo 30 días):

1. Toma el último respaldo con estado correcto y lo restaura en una base temporal desechable (`drill-<instante>`).
2. Verifica la integridad tras inicializar (tablas clave) y desarrollos de uploads.
3. Borra la base temporal y registra la evidencia en `restore_drills` (resultado, duración, RPO real, detalle).

Si el drill vence (umbral por defecto 35 días, configurable con `alerta_restore_drill_dias`) o el último ensayo falló, aparece una alerta en el **estado operativo** y se emite `sistema.alerta` (Slack/webhooks) una sola vez por aparición. También se puede forzar al instante desde `POST /api/config/backups/drill` (con re-autenticación) y ver el historial en `GET /api/config/backups/drills`.

## Llamadas y salud del TURN

Las llamadas de Conversaciones usan WebRTC con STUN público por defecto y, si `TURN_URLS` está configurado, el TURN propio (necesario tras NAT simétrico). La cola `turn_salud` sondea los servidores TURN configurados cada 5 minutos como máximo (binding STUN por UDP); si ninguno responde, el estado operativo muestra la alerta `turn_caido` y se emite `sistema.alerta`. Sin TURN configurado no hay chequeo ni alerta. El último resultado queda en `metricas.turn_salud` del estado operativo.

## Auditoría tamper-evident

El historial por entidad (`entidad_cambios`: ventas, compras, proyectos, tareas, casos, suscripciones) encadena hashes: cada fila guarda el hash de la anterior y el suyo (`hashFilaAuditoria` en `BaseRepository`). Alterar una fila histórica rompe la cadena y se detecta en `GET /api/config/auditoria/verificar` (informa la primera fila rota) o al exportar (`GET /api/config/auditoria/exportar`). Las filas previas a la cadena no tienen hash y se tratan como génesis heredada. Los asientos cerrados comparten el patrón con su propia cadena (§25).

## Escaneo en CI

Cada merge corre `scripts/auditRules.mjs` (arquitectura/SSOT), `scripts/securityAudit.mjs`, `npm audit --audit-level=high` (repo sin dependencias externas; el lockfile versionado lo hace reproducible) y la suite completa. El pentest externo es un proceso comercial que se agenda cuando haya SaaS multi-cliente; no es código.

## Rotación de secretos

Cuándo rotar: ante la salida de una persona con acceso al servidor, ante un compromiso sospechado, o como rutina anual. Rotar siempre **primero en el proveedor** y después en el sistema, verificando con una operación real antes de dar por cerrado.

| Secreto | Dónde vive | Pasos |
|---|---|---|
| `SECRET_TOKEN` (firma de sesión/cookies) | `.env` del servidor | Generar valor nuevo, reemplazar en `.env`, reiniciar el servicio. Las sesiones abiertas se invalidan: avisar a los usuarios. |
| `DB_MASTER_KEY` (cifrado de respaldos `.zip.enc`) | `.env` del servidor | Ojo: los respaldos cifrados viejos solo se abren con la clave con la que se cifraron. Rotar = generar respaldo nuevo con la clave nueva, verificar su drill, recién entonces descartar la vieja. Nunca rotar sin respaldo verificado con la clave nueva. |
| Claves de proveedores IA (`ia_config`) | Configuración → IA del bot | Revocar en el proveedor y cargar la nueva (queda cifrada por empresa). |
| SMTP / Brevo / SendGrid / Twilio | Integraciones → Proveedores transaccionales | Revocar en el proveedor, cargar la nueva pantalla, enviar correo/SMS de prueba. |
| Mercado Pago / WooCommerce / Mercado Libre | Integraciones → cada canal | Rotar en el panel del canal y en la pantalla de integración; revalidar con una sincronización. |
| Certificados ARCA | Configuración → Facturación electrónica | Generar/r renovar en ARCA, subir el nuevo certificado; la clave privada nunca sale del servidor. |
| `HOSTINGER_API_TOKEN`, `MAIL_WEBHOOK_SECRET` | `.env` | Igual que `SECRET_TOKEN`: proveedor primero, `.env` después, reiniciar. |

Verificación post-rotación: diagnóstico de entorno en verde, un correo de prueba, un respaldo nuevo con drill correcto y el inicio de sesión de un usuario no administrador.

## Respuesta ante un compromiso

1. **Contener**: revocar sesiones (rotar `SECRET_TOKEN`), sacar el servidor de la red pública si hay acceso indebido en curso.
2. **Preservar evidencia**: no borrar logs ni bases; la cadena de auditoría y la de asientos muestran qué filas se tocaron y desde cuándo.
3. **Verificar integridad**: invariantes contables y cadena de auditoría en el estado operativo; si hay filas rotas, restaurar desde el último respaldo anterior al compromiso y comparar.
4. **Rotar** según la tabla de arriba y forzar el cambio de contraseñas de usuarios con acceso al servidor.
5. **Comunicar** a los clientes afectados con los hechos verificados (qué se accedió, qué no), sin especular.

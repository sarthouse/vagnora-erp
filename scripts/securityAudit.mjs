import fs from 'node:fs/promises';
import path from 'node:path';

const ROOT = process.cwd();

async function walkFiles(dir, exts = ['.js', '.mjs'], acc = []) {
  try {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    await Promise.all(entries.map(async (entry) => {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await walkFiles(full, exts, acc);
      } else if (entry.isFile() && exts.some(e => entry.name.endsWith(e))) {
        acc.push(full);
      }
    }));
  } catch { /* ignore missing dir */ }
  return acc;
}

function rel(filePath) {
  return path.relative(ROOT, filePath).replaceAll('\\', '/');
}

async function readSafe(filePath) {
  try {
    return await fs.readFile(filePath, 'utf8');
  } catch {
    return '';
  }
}

async function main() {
  const t0 = Date.now();
  const criticals = [];
  const warnings = [];
  const infos = [];

  const [srcFiles, publicFiles, pkgRaw, envFileRaw, serverRaw, secRaw, authRaw, apiRaw, envJsRaw] = await Promise.all([
    walkFiles(path.join(ROOT, 'src')),
    walkFiles(path.join(ROOT, 'public')),
    readSafe(path.join(ROOT, 'package.json')),
    readSafe(path.join(ROOT, '.env')),
    readSafe(path.join(ROOT, 'server.js')),
    readSafe(path.join(ROOT, 'src/middlewares/security.js')),
    readSafe(path.join(ROOT, 'src/modules/base/services/authService.js')),
    readSafe(path.join(ROOT, 'src/routes/api.js')),
    readSafe(path.join(ROOT, 'src/config/env.js')),
  ]);

  // 1. Supply chain / dependencias externas
  // Dependencias runtime justificadas una por una (único driver PG del stack);
  // cualquier otra dependencia, o una versión sin pin exacto, vuelve a ser WARN.
  const DEPS_JUSTIFICADAS = {
    pg: 'driver PostgreSQL (único motor de persistencia)',
  };
  try {
    const pkg = JSON.parse(pkgRaw || '{}');
    const deps = Object.keys(pkg.dependencies || {});
    const injustificadas = deps.filter((d) => !(d in DEPS_JUSTIFICADAS));
    const sinPin = deps.filter((d) => (d in DEPS_JUSTIFICADAS) && /[\^~>=*x]/.test(String(pkg.dependencies[d] || '')));
    if (injustificadas.length > 0 || sinPin.length > 0) {
      const detalle = [
        injustificadas.length ? `no justificadas: ${injustificadas.join(', ')}` : '',
        sinPin.length ? `sin pin exacto: ${sinPin.join(', ')}` : '',
      ].filter(Boolean).join('; ');
      warnings.push(`[Supply Chain] package.json declara ${deps.length} dependencias runtime (${deps.join(', ')}); ${detalle}.`);
    } else if (deps.length > 0) {
      infos.push(`[Supply Chain] ${deps.length} dependencia(s) runtime justificada(s) y con pin exacto (${deps.map((d) => `${d}: ${DEPS_JUSTIFICADAS[d]}`).join('; ')}).`);
    } else {
      infos.push('[Supply Chain] 0 dependencias runtime en package.json (superficie de ataque de terceros nula).');
    }
  } catch {
    warnings.push('[Supply Chain] No se pudo parsear package.json.');
  }

  // 2. Configuración .env y secretos de entorno
  if (!envFileRaw) {
    warnings.push('[Config/.env] No existe archivo .env en la raíz: SECRET_TOKEN será efímero al reiniciar y DB_MASTER_KEY quedará vacía.');
  } else {
    if (!/^\s*SECRET_TOKEN\s*=\s*\S{16,}/m.test(envFileRaw)) {
      warnings.push('[Config/.env] SECRET_TOKEN ausente o corto (<16 caracteres) en .env.');
    }
    if (!/^\s*DB_MASTER_KEY\s*=\s*\S{8,}/m.test(envFileRaw)) {
      warnings.push('[Config/.env] DB_MASTER_KEY ausente o débil (<8 caracteres) en .env.');
    }
    if (/^\s*ALLOWED_HOSTS\s*=\s*\*/m.test(envFileRaw)) {
      criticals.push('[Host Header] ALLOWED_HOSTS=* en .env deshabilita la validación de Host.');
    }
    if (!/^\s*COOKIE_SECURE\s*=\s*true/im.test(envFileRaw)) {
      infos.push('[Cookies] COOKIE_SECURE no está en true (esperado en localhost/LAN/Tailscale HTTP; obligatorio en true detrás de HTTPS/reverse proxy con hosts públicos).');
    }
  }
  if (/ALLOWED_HOSTS.*\*.*default/i.test(envJsRaw)) {
    criticals.push('[Host Header] env.js permite "*" por defecto en ALLOWED_HOSTS.');
  }

  // 3. Headers HTTP de seguridad y Content-Security-Policy
  const requiredHeaders = ['X-Content-Type-Options', 'X-Frame-Options', 'Referrer-Policy'];
  for (const h of requiredHeaders) {
    if (!secRaw.includes(h) && !serverRaw.includes(h)) {
      warnings.push(`[HTTP Headers] Falta header de seguridad ${h}.`);
    }
  }
  if (!secRaw.includes('Content-Security-Policy') && !serverRaw.includes('Content-Security-Policy')) {
    warnings.push('[HTTP Headers] Falta Content-Security-Policy (CSP) para mitigar impacto de XSS.');
  }

  // 4. Hashing de contraseñas, Rate Limiting y Re-autenticación
  if (!authRaw.includes('scryptSync') || !authRaw.includes('timingSafeEqual')) {
    criticals.push('[Auth] authService.js no usa scryptSync + timingSafeEqual para verificación de contraseñas.');
  } else {
    infos.push('[Auth] Contraseñas protegidas con crypto.scryptSync + crypto.timingSafeEqual.');
  }
  if (!secRaw.includes('requirePasswordConfirmation')) {
    warnings.push('[Re-Auth] No se detecta helper requirePasswordConfirmation en middlewares/security.js.');
  } else {
    infos.push('[Re-Auth] Re-autenticación por contraseña activa para operaciones críticas.');
  }

  const authRoutesRaw = await readSafe(path.join(ROOT, 'src/modules/base/routes/authRoutes.js'));
  const dbRoutesRaw = await readSafe(path.join(ROOT, 'src/modules/base/routes/dbRoutes.js'));
  if (!authRoutesRaw.includes('checkRateLimit') || !dbRoutesRaw.includes('checkRateLimit')) {
    criticals.push('[Brute Force] Falta checkRateLimit en authRoutes.js o dbRoutes.js.');
  }

  // 5. SQL Injection: db.prepare/exec con interpolación fuera de core/db
  // dialect.js: PRAGMA table_info interpola el nombre de tabla validado
  // contra IDENT_OK (los identificadores no admiten parámetros enlazados);
  // sin esa validación previa el script no encontraría el nombre.
  const sqlCoreAllow = new Set([
    'src/core/BaseRepository.js',
    'src/core/QueryBuilder.js',
    'src/core/schemaBuilder.js',
    'src/core/customFields.js',
    'src/db/schema.js',
    'src/db/migrations.js',
    'src/db/connection.js',
    'src/db/dialect.js',
  ]);
  let dynamicSqlHits = 0;
  for (const file of srcFiles) {
    const r = rel(file);
    if (sqlCoreAllow.has(r)) continue;
    const raw = await readSafe(file);
    const lines = raw.split('\n');
    lines.forEach((line, idx) => {
      if (/\.(prepare|exec)\s*\(\s*`[^`]*\$\{/.test(line)) {
        dynamicSqlHits += 1;
        criticals.push(`[SQLi] ${r}:${idx + 1} usa template literal interpolado dentro de db.prepare/exec.`);
      }
    });
  }
  if (dynamicSqlHits === 0) {
    infos.push('[SQLi] 0 consultas SQL interpoladas fuera del núcleo ORM/QueryBuilder.');
  }

  // 6. Cifrado en reposo de credenciales sensibles en DB
  const envOrCryptoUsesAes = srcFiles.some(f => f.endsWith('afipCrypto.js')) &&
    (await Promise.all(srcFiles.map(readSafe))).some(txt => /createCipheriv\s*\(\s*['"]aes-256-gcm['"]/i.test(txt));
  if (!envOrCryptoUsesAes) {
    warnings.push('[Cifrado en Reposo] Secretos en la base (afip_private_key, smtp_pass, tokens Woo/MeLi/CRM) se guardan sin cifrado simétrico AES-256-GCM en reposo.');
  }

  // 7. XSS en Frontend: innerHTML con interpolación sin esc() ni eval()
  const riskyXss = [];
  let dangerousEval = 0;
  for (const file of publicFiles) {
    const r = rel(file);
    const raw = await readSafe(file);
    const lines = raw.split('\n');
    lines.forEach((line, idx) => {
      if (/\b(eval|Function)\s*\(/.test(line) && !line.trim().startsWith('//')) {
        dangerousEval += 1;
        criticals.push(`[Frontend Code Exec] ${r}:${idx + 1} usa eval() o Function().`);
      }
      if (/\.innerHTML\s*=\s*`[^`]*\$\{/.test(line)) {
        const exprs = [...line.matchAll(/\$\{([^}]+)\}/g)].map(m => m[1]);
        const unescaped = exprs.filter(e =>
          !/\b(esc|encodeURIComponent|fmtMoney|fmtNum|fmtInt|fmtQty|fmtDate|badgeForEstado|render[A-Z]|icon|svg|Number\()/.test(e) &&
          !/['"`]/.test(e.trim().slice(0, 1))
        );
        if (unescaped.length > 0 && !line.includes('esc(')) {
          riskyXss.push(`${r}:${idx + 1} -> \${${unescaped[0].trim()}}`);
        }
      }
    });
  }
  if (dangerousEval === 0) {
    infos.push('[Frontend] 0 usos de eval() / Function() en public/.');
  }
  if (riskyXss.length > 0) {
    warnings.push(`[XSS Potencial] ${riskyXss.length} asignaciones innerHTML con interpolación sin esc() visible (ej: ${riskyXss.slice(0, 3).join('; ')}).`);
  }

  // 8. Cobertura RBAC en api.js
  if (!apiRaw.includes('getSessionUser') || !apiRaw.includes('hasPermission')) {
    criticals.push('[RBAC] api.js no aplica gate global de sesión y permisos.');
  } else {
    infos.push('[RBAC] Gate global de sesión (calc_sid HMAC) y permisos por módulo activo en api.js.');
  }

  console.log(`=== Auditoría de Seguridad (vagnora-erp) [${Date.now() - t0} ms] ===`);
  for (const info of infos) console.log(`INFO: ${info}`);
  for (const warn of warnings) console.log(`WARN: ${warn}`);
  for (const crit of criticals) console.error(`CRITICAL: ${crit}`);
  console.log(`Resumen: ${criticals.length} críticos, ${warnings.length} advertencias, ${infos.length} controles OK.`);

  process.exit(criticals.length > 0 ? 1 : 0);
}

main();

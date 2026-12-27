/**
 * Activa los hooks versionados (.githooks) en el clon local. Lo corre el
 * lifecycle `prepare` (npm install) y nunca debe romper otros flujos:
 * sin repo git o sin git en el PATH, sale en silencio con código 0
 * (deploy sin .git, CI sin install, etc.).
 */
import { execFileSync } from 'node:child_process';

try {
  execFileSync('git', ['config', 'core.hooksPath', '.githooks'], { stdio: 'ignore' });
} catch { /* sin git o sin repo: no-op */ }

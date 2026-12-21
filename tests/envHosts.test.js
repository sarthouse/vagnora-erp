import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { isLocalOrPrivateHost, isAllowedHost, ENV } from '../src/config/env.js';

test('isLocalOrPrivateHost reconoce loopback, LAN y Tailscale', () => {
  const locales = [
    'localhost', '127.0.0.1', '127.0.0.5', '::1',
    'antonia', 'glados',
    '10.0.0.5', '172.16.0.66', '172.31.255.1', '192.168.0.66',
    '100.64.0.1', '100.84.15.119', '100.127.255.1', '169.254.1.1',
    'foo.local', 'erp.lan', 'glados.tailnet123.ts.net',
    'fd7a:115c:a1e0::1', 'fe80::1',
  ];
  for (const host of locales) {
    assert.equal(isLocalOrPrivateHost(host), true, host);
  }
});

test('isLocalOrPrivateHost marca como externos los hosts públicos y *', () => {
  const externos = [
    '*', 'erp.example.com', 'example.com', '203.0.113.10', '8.8.8.8',
    '172.15.0.1', '172.32.0.1', '100.63.0.1', '100.128.0.1', '192.169.0.1',
  ];
  for (const host of externos) {
    assert.equal(isLocalOrPrivateHost(host), false, host);
  }
});

test('isAllowedHost acepta siempre locales/LAN/Tailscale y exige lista para públicos', () => {
  const previo = ENV.ALLOWED_HOSTS;
  try {
    ENV.ALLOWED_HOSTS = ['localhost', '127.0.0.1'];
    assert.equal(isAllowedHost('equipo.tailnet-abc123.ts.net'), true);
    assert.equal(isAllowedHost('equipo.tailnet-abc123.ts.net:443'), true);
    assert.equal(isAllowedHost('100.84.15.119:3000'), true);
    assert.equal(isAllowedHost('192.168.1.50'), true);
    assert.equal(isAllowedHost('erp.example.com'), false);
    ENV.ALLOWED_HOSTS = ['erp.example.com'];
    assert.equal(isAllowedHost('erp.example.com'), true);
    assert.equal(isAllowedHost('erp.example.com:443'), true);
  } finally { ENV.ALLOWED_HOSTS = previo; }
});

test('advertencia de COOKIE_SECURE: solo con hosts externos y sin Secure', () => {
  const envUrl = new URL('../src/config/env.js', import.meta.url).href;
  const casos = [
    { allowed: 'localhost,127.0.0.1,100.84.15.119,antonia', secure: 'false', advierte: false },
    { allowed: 'localhost,192.168.0.66', secure: 'false', advierte: false },
    { allowed: 'erp.example.com', secure: 'false', advierte: true },
    { allowed: '*', secure: 'false', advierte: true },
    { allowed: 'erp.example.com', secure: 'true', advierte: false },
  ];
  for (const { allowed, secure, advierte } of casos) {
    const res = spawnSync(process.execPath, [
      '--input-type=module', '-e', `await import(${JSON.stringify(envUrl)});`,
    ], {
      encoding: 'utf8',
      env: {
        ...process.env,
        NODE_ENV: 'test',
        SECRET_TOKEN: 'test-secret',
        ALLOWED_HOSTS: allowed,
        COOKIE_SECURE: secure,
      },
    });
    assert.equal(res.status, 0, res.stderr);
    const salida = `${res.stdout}\n${res.stderr}`;
    assert.equal(
      salida.includes('[ENV][ADVERTENCIA]'),
      advierte,
      `ALLOWED_HOSTS=${allowed} COOKIE_SECURE=${secure}`,
    );
  }
});

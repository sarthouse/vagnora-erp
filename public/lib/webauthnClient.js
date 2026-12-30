// Helpers cliente WebAuthn: conversión base64url <-> ArrayBuffer y
// serialización de credenciales (registro/assertion) para la API.

export function b64urlToBuffer(texto) {
  const b64 = String(texto || '').replace(/-/g, '+').replace(/_/g, '/');
  const pad = '='.repeat((4 - (b64.length % 4)) % 4);
  const bin = atob(b64 + pad);
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return bytes.buffer;
}

export function bufferToB64url(buf) {
  const bytes = new Uint8Array(buf);
  let bin = '';
  bytes.forEach((b) => { bin += String.fromCharCode(b); });
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function opcionesPublicKeyDesdeServidor(options = {}) {
  const pk = { ...options, challenge: b64urlToBuffer(options.challenge) };
  if (pk.user?.id) pk.user = { ...pk.user, id: b64urlToBuffer(pk.user.id) };
  for (const campo of ['excludeCredentials', 'allowCredentials']) {
    if (Array.isArray(pk[campo])) {
      pk[campo] = pk[campo].map((c) => ({ ...c, id: b64urlToBuffer(c.id) }));
    }
  }
  return pk;
}

export function credencialAJson(cred) {
  if (!cred) return null;
  const resp = cred.response || {};
  const out = {
    id: cred.id,
    rawId: bufferToB64url(cred.rawId),
    type: cred.type,
    response: {},
  };
  for (const campo of ['attestationObject', 'authenticatorData', 'clientDataJSON', 'signature', 'userHandle']) {
    if (resp[campo]) out.response[campo] = bufferToB64url(resp[campo]);
  }
  try { out.transports = cred.getTransports?.() || []; } catch { out.transports = []; }
  return out;
}

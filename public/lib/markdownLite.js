/**
 * Conversor Markdown <-> HTML mínimo y propio (sin dependencias):
 * subconjunto común (títulos, listas, negrita/cursiva, código, citas, links).
 * Todo el texto se escapa antes de aplicar formato: nunca pasa HTML crudo.
 */

function escaparHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function urlSegura(url) {
  const u = String(url || '').trim();
  return /^(https?:\/\/|mailto:|#|\/)/i.test(u) ? u : '#';
}

function inlineMd(texto) {
  let html = escaparHtml(texto);
  html = html.replace(/`([^`]+)`/g, '<code>$1</code>');
  html = html.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (m, label, url) => {
    const segura = urlSegura(url);
    const esInterna = segura.startsWith('/') && !segura.startsWith('//');
    return `<a href="${escaparHtml(segura)}"${esInterna ? ' data-link class="link-primary"' : ''}>${label}</a>`;
  });
  html = html.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  html = html.replace(/~~([^~\n]+)~~/g, '<s>$1</s>');
  html = html.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
  html = html.replace(/(^|[^\w])_([^_\n]+)_(?!\w)/g, '$1<em>$2</em>');
  return html;
}

export function mdToHtml(md) {
  const lineas = String(md || '').replace(/\r\n?/g, '\n').split('\n');
  const bloques = [];
  let lista = null;
  let enCodigo = false;
  let bufferCodigo = [];
  const cerrarLista = () => {
    if (lista) { bloques.push(`<ul>${lista.join('')}</ul>`); lista = null; }
  };
  for (const linea of lineas) {
    if (/^```/.test(linea.trim())) {
      if (enCodigo) {
        bloques.push(`<pre><code>${escaparHtml(bufferCodigo.join('\n'))}</code></pre>`);
        bufferCodigo = [];
        enCodigo = false;
      } else {
        cerrarLista();
        enCodigo = true;
      }
      continue;
    }
    if (enCodigo) { bufferCodigo.push(linea); continue; }
    const trim = linea.trim();
    if (!trim) { cerrarLista(); continue; }
    const h = trim.match(/^(#{1,3})\s+(.*)$/);
    if (h) {
      cerrarLista();
      const nivel = h[1].length;
      bloques.push(`<h${nivel}>${inlineMd(h[2])}</h${nivel}>`);
      continue;
    }
    const li = trim.match(/^[-*]\s+(.*)$/);
    if (li) {
      if (!lista) lista = [];
      lista.push(`<li>${inlineMd(li[1])}</li>`);
      continue;
    }
    cerrarLista();
    if (/^>\s?/.test(trim)) bloques.push(`<blockquote>${inlineMd(trim.replace(/^>\s?/, ''))}</blockquote>`);
    else bloques.push(`<p>${inlineMd(trim)}</p>`);
  }
  if (enCodigo && bufferCodigo.length) bloques.push(`<pre><code>${escaparHtml(bufferCodigo.join('\n'))}</code></pre>`);
  cerrarLista();
  return bloques.join('\n');
}

function decodificarEntidades(s) {
  return String(s || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'");
}

function inlineHtml(html) {
  let texto = String(html || '');
  texto = texto.replace(/<code[^>]*>([\s\S]*?)<\/code>/gi, '`$1`');
  texto = texto.replace(/<strong[^>]*>([\s\S]*?)<\/strong>/gi, '**$1**');
  texto = texto.replace(/<b[^>]*>([\s\S]*?)<\/b>/gi, '**$1**');
  texto = texto.replace(/<em[^>]*>([\s\S]*?)<\/em>/gi, '*$1*');
  texto = texto.replace(/<i[^>]*>([\s\S]*?)<\/i>/gi, '*$1*');
  texto = texto.replace(/<(?:s|strike|del)[^>]*>([\s\S]*?)<\/(?:s|strike|del)>/gi, '~~$1~~');
  texto = texto.replace(/<a[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi, '[$2]($1)');
  texto = texto.replace(/<[^>]+>/g, '');
  return decodificarEntidades(texto).trim();
}

export function htmlToMd(html) {
  let texto = String(html || '').replace(/\r\n?/g, '\n');
  texto = texto.replace(/<script[\s\S]*?<\/script>/gi, '');
  texto = texto.replace(/<style[\s\S]*?<\/style>/gi, '');
  texto = texto.replace(/<pre[^>]*><code[^>]*>([\s\S]*?)<\/code><\/pre>/gi, (m, codigo) => `\n\`\`\`\n${decodificarEntidades(codigo)}\n\`\`\`\n`);
  texto = texto.replace(/<h1[^>]*>([\s\S]*?)<\/h1>/gi, (m, c) => `\n# ${inlineHtml(c)}\n`);
  texto = texto.replace(/<h2[^>]*>([\s\S]*?)<\/h2>/gi, (m, c) => `\n## ${inlineHtml(c)}\n`);
  texto = texto.replace(/<h3[^>]*>([\s\S]*?)<\/h3>/gi, (m, c) => `\n### ${inlineHtml(c)}\n`);
  texto = texto.replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, (m, c) => `\n- ${inlineHtml(c)}`);
  texto = texto.replace(/<blockquote[^>]*>([\s\S]*?)<\/blockquote>/gi, (m, c) => `\n> ${inlineHtml(c)}\n`);
  texto = texto.replace(/<\/p>/gi, '\n\n');
  texto = texto.replace(/<br\s*\/?>/gi, '\n');
  texto = texto.replace(/<\/?(ul|ol|div|section|article)[^>]*>/gi, '\n');
  texto = inlineHtml(texto);
  return texto.replace(/\n{3,}/g, '\n\n').trim() + '\n';
}

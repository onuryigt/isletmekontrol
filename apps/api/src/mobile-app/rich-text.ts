/**
 * Yazının zengin metni. Gelen HTML olduğu gibi saklanmaz: yalnız aşağıdaki etiketler niteliksiz yeniden
 * kurulur (`a` yalnız https ya da / ile başlayan `href` taşır), metin kaçışlanır, açık kalan etiket kapanır.
 */
const TAGS: Record<string, string> = {
  p: 'p', div: 'p', br: 'br', strong: 'strong', b: 'strong', em: 'em', i: 'em', u: 'u',
  ul: 'ul', ol: 'ol', li: 'li', h1: 'h2', h2: 'h2', h3: 'h3', h4: 'h3', blockquote: 'blockquote', a: 'a',
};
/** İçeriğiyle birlikte atılan etiketler. */
const DROPPED = new Set(['script', 'style', 'iframe', 'object', 'template', 'noscript', 'svg', 'math', 'title', 'textarea', 'select']);
const TOKEN = /<!--[\s\S]*?(?:-->|$)|<(\/?)([a-zA-Z][a-zA-Z0-9]*)((?:"[^"]*"|'[^']*'|[^<>"'])*)>|[^<]+|</g;
const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", colon: ':', sol: '/', bsol: '\\', tab: '\t', newline: '\n' };

const escapeText = (s: string) => s.replace(/&(?!(?:[a-z][a-z0-9]{1,30}|#\d{1,7}|#x[0-9a-f]{1,6});)/gi, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const decode = (s: string) => s.replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|([a-z]+));?/gi, (all, hex?: string, dec?: string, name?: string) => {
  if (name) return NAMED[name.toLowerCase()] ?? all;
  const code = hex ? parseInt(hex, 16) : Number(dec);
  return code > 0 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff) ? String.fromCodePoint(code) : '';
});

function href(attrs: string): string | null {
  const m = /(?:^|\s)href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"']+))/i.exec(attrs);
  const url = m && decode(m[1] ?? m[2] ?? m[3] ?? '').trim();
  if (!url || url.length > 2000 || /[\s\\\u0000-\u001f]/.test(url) || !/^(https:\/\/|\/(?!\/))/i.test(url)) return null;
  return url.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export function cleanRichText(html: string): string {
  const open: string[] = [];
  let out = '';
  let skip: string | null = null;
  for (const [token, close, rawName, attrs] of html.replace(/\u0000/g, '').matchAll(TOKEN)) {
    const name = rawName?.toLowerCase();
    if (skip) {
      if (name === skip && close) skip = null;
      continue;
    }
    if (!name) {
      if (!token.startsWith('<!--')) out += escapeText(token);
      continue;
    }
    if (DROPPED.has(name)) {
      if (!close) skip = name;
      continue;
    }
    const tag = TAGS[name];
    if (!tag) continue;
    if (tag === 'br') out += '<br>';
    else if (close) {
      if (open.includes(tag)) for (let t = ''; t !== tag; ) out += `</${(t = open.pop()!)}>`;
    } else {
      const url = tag === 'a' ? href(attrs) : null;
      if (tag === 'a' && !url) continue;
      out += url ? `<a href="${url}" rel="noopener noreferrer">` : `<${tag}>`;
      open.push(tag);
    }
  }
  while (open.length) out += `</${open.pop()}>`;
  return out.trim();
}

/** Etiketsiz metin (özet ve boş yazı denetimi için). */
export function plainText(html: string): string {
  return html.replace(/<[^>]*>/g, ' ').replace(/&nbsp;/gi, ' ').replace(/&(amp|lt|gt|quot|apos);/gi, (_, n: string) => NAMED[n.toLowerCase()]).replace(/\s+/g, ' ').trim();
}

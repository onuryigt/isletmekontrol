/**
 * Biçimli yazının temiz HTML'i. Yalnız düzenleyicinin ürettiği etiketler kalır; sunucu da aynı kuralla temizler
 * (docs/sozlesme/uygulama-icerigi.md), bu ikinci korumadır.
 */
const KEEP = new Set(['P', 'BR', 'STRONG', 'EM', 'U', 'UL', 'OL', 'LI', 'H2', 'H3', 'BLOCKQUOTE', 'A']);
const SAME: Record<string, string> = { B: 'strong', I: 'em', DIV: 'p' };
/** İçeriğiyle birlikte atılanlar. */
const DROP = new Set(['SCRIPT', 'STYLE', 'TEMPLATE', 'IFRAME', 'OBJECT', 'SVG', 'MATH']);
export const RICH_LINK = /^(https:\/\/[^\s]+|\/(?![/\\])[^\s]*)$/i;

export function cleanHtml(html: string): string {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const copy = (from: Node, to: Node) => {
    for (const n of from.childNodes) {
      if (n.nodeType === Node.TEXT_NODE) to.appendChild(doc.createTextNode(n.textContent ?? ''));
      else if (n instanceof Element && !DROP.has(n.tagName.toUpperCase())) {
        const tag = SAME[n.tagName] ?? n.tagName;
        const href = n.getAttribute('href')?.trim() ?? '';
        if (!KEEP.has(tag.toUpperCase()) || (n.tagName === 'A' && !RICH_LINK.test(href))) { copy(n, to); continue; }
        const el = doc.createElement(tag);
        if (n.tagName === 'A') { el.setAttribute('href', href); el.setAttribute('rel', 'noopener noreferrer'); }
        copy(n, el);
        // Tarayıcı listeyi paragrafın içine koyar; yeniden okununca kalan boş paragraf atılır (bilinçli boş satırda `br` vardır).
        if (tag.toUpperCase() !== 'P' || el.hasChildNodes()) to.appendChild(el);
      }
    }
  };
  const out = doc.createElement('div');
  copy(doc.body, out);
  return out.innerHTML;
}

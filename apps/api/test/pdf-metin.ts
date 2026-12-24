/** PDF'e gömülü yazı tiplerinin harf tablosuyla (ToUnicode) sayfalardaki yazıyı okur; sayfa ve satır sırasıyla. */
import { inflateSync } from 'node:zlib';

const hex = (h: string) => Buffer.from(h, 'hex').swap16().toString('utf16le');

export function pdfText(buf: Buffer): string[] {
  const s = buf.toString('latin1');
  const objects = new Map<string, { head: string; stream: string }>();
  for (const m of s.matchAll(/(?:^|\n)(\d+) 0 obj\n([\s\S]*?)\nendobj/g)) {
    const at = m[2].indexOf('stream\n');
    if (at < 0) { objects.set(m[1], { head: m[2], stream: '' }); continue; }
    const raw = Buffer.from(m[2].slice(at + 7, m[2].lastIndexOf('\nendstream')), 'latin1');
    let stream = raw.toString('latin1');
    try { stream = inflateSync(raw).toString('latin1'); } catch { /* sıkıştırılmamış */ }
    objects.set(m[1], { head: m[2].slice(0, at), stream });
  }
  const table = (font: string) => {
    const map = new Map<number, string>();
    const cmap = objects.get(objects.get(font)?.head.match(/\/ToUnicode (\d+)/)?.[1] ?? '')?.stream ?? '';
    for (const block of cmap.matchAll(/beginbfrange([\s\S]*?)endbfrange/g))
      for (const r of block[1].matchAll(/<(\w+)>\s*<(\w+)>\s*\[([^\]]*)\]/g)) [...r[3].matchAll(/<([^>]*)>/g)].forEach((c, n) => map.set(parseInt(r[1], 16) + n, hex(c[1].replace(/\s/g, ''))));
    return map;
  };
  const lines: string[] = [];
  for (const { head } of [...objects.values()].filter((o) => /\/Type \/Page\b/.test(o.head))) {
    const res = objects.get(head.match(/\/Resources (\d+)/)![1])!.head;
    const fonts = new Map([...res.matchAll(/\/(F\d+) (\d+) 0 R/g)].map((f) => [f[1], table(f[2])]));
    const content = objects.get(head.match(/\/Contents (\d+)/)![1])!.stream;
    let font = new Map<number, string>();
    for (const op of content.matchAll(/\/(F\d+) [\d.]+ Tf|\[([^\]]*)\] TJ/g)) {
      if (op[1]) font = fonts.get(op[1])!;
      else lines.push([...op[2].matchAll(/<(\w+)>/g)].flatMap((h) => h[1].match(/.{4}/g)!.map((g) => font.get(parseInt(g, 16)) ?? '�')).join(''));
    }
  }
  return lines;
}

/**
 * Yüklenen PDF'in içerik denetimi.
 *
 * Dosyanın gerçekten PDF olduğuna ilk baytlarına, içindeki nesnelere ve
 * sonuna bakarak karar verir; açanın bilgisayarında iş yapabilen parçaları
 * (betik, program çalıştırma, gömülü dosya, zengin ortam) taşıyan dosyayı
 * geçirmez. Şifreli ya da okunamayan nesne akışı da geçmez: içi görülemeyen
 * dosyaya güvenilmez. Virüs taramasının yerini tutmaz.
 */
import { constants, inflateSync } from 'node:zlib';

export type PdfVerdict = 'ok' | 'invalid' | 'unsafe';

const DANGER = /\/(JavaScript|Launch|EmbeddedFiles?|RichMedia|Encrypt)(?![A-Za-z0-9_.-])/;
/** Açılan nesne akışlarının dosya başına toplam üst sınırı (sıkıştırma bombası). */
const MAX_INFLATED = 32 * 1024 * 1024;

/** PDF adlarında her harf `#61` biçiminde yazılabilir; adlar düz haliyle aranır. */
const unescapeNames = (s: string) => s.replace(/#([0-9a-fA-F]{2})/g, (_, h: string) => String.fromCharCode(parseInt(h, 16)));

export function checkPdf(buf: Buffer): PdfVerdict {
  if (!/^%PDF-[12]\.\d/.test(buf.toString('latin1', 0, 8))) return 'invalid';
  if (!buf.toString('latin1', Math.max(0, buf.length - 2048)).includes('%%EOF')) return 'invalid';
  const raw = buf.toString('latin1');
  if (!/\d\s+\d+\s+obj\b/.test(raw) || !raw.includes('/Root')) return 'invalid';
  const text = unescapeNames(raw);
  if (DANGER.test(text)) return 'unsafe';

  // Nesneler sıkıştırılmış akışta da durabilir: her biri açılıp aynı denetimden geçer.
  const marks = [...raw.matchAll(/\/ObjStm(?![A-Za-z0-9])/g)];
  if (marks.length !== (text.match(/\/ObjStm(?![A-Za-z0-9])/g) ?? []).length) return 'unsafe';
  let left = MAX_INFLATED;
  for (const m of marks) {
    const start = raw.indexOf('stream', m.index);
    const end = start < 0 ? -1 : raw.indexOf('endstream', start);
    if (end < 0) return 'unsafe';
    const dict = raw.slice(raw.lastIndexOf('obj', m.index), start);
    // Süzgeçsiz akış zaten düz metin olarak denetlendi.
    if (!dict.includes('/Filter')) {
      if (dict.includes('#')) return 'unsafe';
      continue;
    }
    if (!/\/Filter\s*(\/FlateDecode(?![A-Za-z0-9])|\[\s*\/FlateDecode\s*\])/.test(dict) || dict.includes('/DecodeParms')) return 'unsafe';
    let from = start + 'stream'.length;
    if (raw[from] === '\r') from++;
    if (raw[from] === '\n') from++;
    try {
      const out = inflateSync(buf.subarray(from, end), { maxOutputLength: left, finishFlush: constants.Z_SYNC_FLUSH });
      left -= out.length;
      if (left <= 0 || !out.length || DANGER.test(unescapeNames(out.toString('latin1')))) return 'unsafe';
    } catch {
      return 'unsafe';
    }
  }
  return 'ok';
}

/**
 * Yüklenen PDF'in içerik denetimi.
 *
 * Dosyanın gerçekten PDF olduğuna ilk baytlarına, içindeki nesnelere ve
 * sonuna bakarak karar verir; açanın bilgisayarında iş yapabilen parçaları
 * (betik, program çalıştırma, gömülü dosya, zengin ortam) taşıyan dosyayı
 * geçirmez. Şifreli ya da okunamayan nesne akışı da geçmez: içi görülemeyen
 * dosyaya güvenilmez. Virüs taramasının yerini tutmaz.
 */
import { inflateSync } from 'node:zlib';

export type PdfVerdict = 'ok' | 'invalid' | 'unsafe';

const DANGER = /\/(JavaScript|Launch|EmbeddedFiles?|RichMedia|XFA|Encrypt)(?![A-Za-z0-9_.-])/;
/** Açılan nesne akışlarının dosya başına toplam üst sınırı (sıkıştırma bombası). */
const MAX_INFLATED = 32 * 1024 * 1024;

/** PDF adlarında her harf `#61` biçiminde yazılabilir; adlar düz haliyle aranır. */
const unescapeNames = (s: string) => s.replace(/#([0-9a-fA-F]{2})/g, (_, h: string) => String.fromCharCode(parseInt(h, 16)));

/**
 * Nesne akışının sözlüğü ve veri aralığı; sınırları kesin değilse null. Sözlükte
 * metin, yorum ya da kaçışlı ad varsa ve akış bir öncekinin içinde başlıyorsa
 * okuyucunun gördüğü sınır bizimkinden farklı olabilir. `done`: önceki akışın
 * sonu; geriye ancak oraya kadar bakılır, dosya bir kez taranmış olur.
 */
function objectStreamEnd(raw: string, mark: number, done: number): { dict: string; from: number; to: number } | null {
  if (mark < done) return null;
  const start = raw.indexOf('stream', mark);
  const to = start < 0 ? -1 : raw.indexOf('endstream', start);
  if (to < 0) return null;
  const before = raw.slice(done, start);
  const obj = before.lastIndexOf('obj', mark - done);
  const dict = before.slice(obj + 3);
  if (obj < 0 || !/^\s*<</.test(dict) || !/>>\s*$/.test(dict.slice(-64)) || /[()%#]/.test(dict)) return null;
  let from = start + 'stream'.length;
  if (raw[from] === '\r') from++;
  if (raw[from] === '\n') from++;
  return { dict, from, to };
}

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
  let done = 0;
  for (const m of marks) {
    const end = objectStreamEnd(raw, m.index, done);
    if (end === null) return 'unsafe';
    const { dict, from, to } = end;
    done = to;
    // Süzgeçsiz akış zaten düz metin olarak denetlendi.
    if (!dict.includes('/Filter')) continue;
    if (!/\/Filter\s*(\/FlateDecode(?![A-Za-z0-9])|\[\s*\/FlateDecode\s*\])/.test(dict) || dict.includes('/DecodeParms')) return 'unsafe';
    try {
      // Yarım kalan akış hata verir: açılamayan kısım denetlenmemiş demektir.
      const out = inflateSync(buf.subarray(from, to), { maxOutputLength: left });
      left -= out.length;
      if (left <= 0 || !out.length || DANGER.test(unescapeNames(out.toString('latin1')))) return 'unsafe';
    } catch {
      return 'unsafe';
    }
  }
  return 'ok';
}

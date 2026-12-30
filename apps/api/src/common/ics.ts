/** Takvim dosyası (.ics, RFC 5545) için ortak parçalar. */
export const icsEsc = (s: string) => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
/** Saat UTC yazılır; telefon takvimi kişinin saat dilimine çevirir. */
export const icsTime = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');

/** Satır katlama: 75 sekizliden uzun satır bölünür, devam satırı boşlukla başlar. */
function fold(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let bytes = 0;
  for (const ch of line) {
    const n = Buffer.byteLength(ch);
    if (bytes + n > (out.length ? 74 : 75)) {
      out.push(cur);
      cur = '';
      bytes = 0;
    }
    cur += ch;
    bytes += n;
  }
  out.push(cur);
  return out.map((l, i) => (i ? ` ${l}` : l));
}
export const icsBody = (lines: string[]) => lines.flatMap(fold).join('\r\n') + '\r\n';

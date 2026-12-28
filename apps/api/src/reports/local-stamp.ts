import type { Tx } from '../db/prisma.service';

/**
 * Dosyaya yazılan saatler. Sunucu anı UTC tutar; indirilen dosyayı okuyan kişi
 * ise duvar saatini bekler. Bu yüzden CSV ve Excel sütunlarına `Date` verilmez
 * (bkz. `CsvColumn`): an, önce buradan geçip metne çevrilir.
 */
const formats = new Map<string, Intl.DateTimeFormat>();

function parts(d: Date, timeZone: string): Record<string, string> {
  let f = formats.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-GB', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
    formats.set(timeZone, f);
  }
  return Object.fromEntries(f.formatToParts(d).map((x) => [x.type, x.value]));
}

/** Bir anı verilen saat diliminde "YYYY-AA-GG SS:DD" yazar; Excel bunu tarih olarak tanır. */
export function localStamp(d: Date, timeZone: string, seconds = false): string {
  const p = parts(d, timeZone);
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}${seconds ? `:${p.second}` : ''}`;
}

/** Bir anın verilen saat dilimindeki günü (YYYY-AA-GG). */
export const localDay = (d: Date, timeZone: string) => localStamp(d, timeZone).slice(0, 10);

/** Satırların tarih alanlarını, satırın kendi saat diliminde metne çevirir. */
export function stampDates<T extends object>(rows: T[], zoneOf: (row: T) => string): T[] {
  return rows.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v instanceof Date ? localStamp(v, zoneOf(r)) : v])) as T);
}

/** Hesabın tamamını kapsayan dosyaların saat dilimi: hesabın ilk açık işletmesininki. */
export async function accountZone(tx: Tx): Promise<string> {
  const first = await tx.business.findFirst({ where: { archivedAt: null }, orderBy: { createdAt: 'asc' }, select: { timezone: true } });
  return first?.timezone ?? 'Europe/Istanbul';
}

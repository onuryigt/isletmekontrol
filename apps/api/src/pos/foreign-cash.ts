/** Dövizle nakit ödeme (docs/sozlesme/dovizle-odeme.md). Tutarlar iki basamaklı birimin yüzde biridir (sent, kuruş). */
import { BadRequestException } from '@nestjs/common';

import { tmsg } from '../i18n/msg';

/** Kasada alınabilen dövizler; hepsi iki ondalıklıdır. */
export const FOREIGN_CODES = ['USD', 'EUR', 'GBP', 'CHF', 'SEK', 'NOK', 'DKK', 'CAD', 'AUD', 'RUB', 'AED', 'SAR', 'QAR', 'TRY', 'AZN', 'GEL', 'BGN', 'RON', 'UAH'] as const;
export type ForeignCode = typeof FOREIGN_CODES[number];

/** Dövizin işletme birimindeki karşılığı. */
export const foreignValue = (amount: number, rate: number) => Math.round(amount * rate + 1e-9);

export interface ForeignPaid { kind: string; tendered: number | null; foreignCode?: string | null; foreignAmount?: number | null }
export interface ForeignCount { code: string; amount: number }
/** `value`: alındığı kurlarla beklenen karşılık. Sayılmayan döviz `counted: null` kalır; eksik sayım farksız görünmez. */
export interface ForeignLine { code: string; expected: number; value: number; counted: number | null; diff: number | null }

/** Bu açılışta alınan dövizler. İadenin parası işletme biriminde verildiği için döviz düşmez. */
export function foreignTaken(payments: ForeignPaid[]) {
  const taken = new Map<string, { amount: number; value: number }>();
  for (const p of payments) {
    if (p.kind !== 'CASH' || !p.foreignCode || !p.foreignAmount) continue;
    const row = taken.get(p.foreignCode) ?? { amount: 0, value: 0 };
    taken.set(p.foreignCode, { amount: row.amount + p.foreignAmount, value: row.value + (p.tendered ?? 0) });
  }
  return taken;
}

/** Sayılan döviz, alındığı ortalama kurla işletme birimine çevrilir: kur değişse de kasada fark oluşmaz. */
export function countForeign(payments: ForeignPaid[], counted: ForeignCount[] = []): { lines: ForeignLine[]; value: number } {
  const taken = foreignTaken(payments);
  const extra = counted.find((c) => c.amount && !taken.has(c.code));
  if (extra) throw new BadRequestException({ statusCode: 400, code: 'FOREIGN_NOT_TAKEN', message: tmsg('Bu kasada {birim} ile ödeme alınmadı. Kasaya ait olmayan dövizi sayıma katmayın.', { birim: extra.code }) });
  let value = 0;
  const lines = [...taken].sort(([a], [b]) => a.localeCompare(b)).map(([code, t]): ForeignLine => {
    const line = counted.find((c) => c.code === code);
    if (!line) return { code, expected: t.amount, value: t.value, counted: null, diff: null };
    value += line.amount === t.amount ? t.value : Math.round((line.amount * t.value) / t.amount);
    return { code, expected: t.amount, value: t.value, counted: line.amount, diff: line.amount - t.amount };
  });
  return { lines, value };
}

/** Sayılan dövizin, `countForeign` ile sayıma katılan karşılığı. */
const countedValue = (l: ForeignLine) => (l.counted === null ? 0 : l.counted === l.expected || !l.expected ? l.value : Math.round((l.counted * l.value) / l.expected));

/** Gün sonu fişi: döviz kendi satırında, "Nakit" yalnız işletme biriminde sayılan paradır. */
export function cashLines(cash: number, foreign: ForeignLine[] = [], format: (v: number) => string): { label: string; value: string }[] {
  const units = foreign.map((l) => ({ label: `Nakit ${l.code}`, value: l.counted === null ? 'sayılmadı' : `${format(l.counted).replace(/ TL$/, '')} = ${format(countedValue(l))}` }));
  return [{ label: 'Nakit', value: format(cash - foreign.reduce((a, l) => a + countedValue(l), 0)) }, ...units];
}

/** Birkaç kasanın gün toplamı. */
export function sumForeign(all: (ForeignLine[] | undefined)[]): ForeignLine[] {
  const total = new Map<string, ForeignLine>();
  for (const l of all.flatMap((x) => x ?? [])) {
    const t = total.get(l.code);
    const counted = !t ? l.counted : t.counted === null || l.counted === null ? null : t.counted + l.counted;
    const expected = (t?.expected ?? 0) + l.expected;
    total.set(l.code, { code: l.code, expected, value: (t?.value ?? 0) + l.value, counted, diff: counted === null ? null : counted - expected });
  }
  return [...total.values()].sort((a, b) => a.code.localeCompare(b.code));
}

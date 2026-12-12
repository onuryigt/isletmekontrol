/**
 * Gün sonu kör sayım (33. aşama): ekranların ortak, saf yardımcıları.
 * Beklenen değer ve fark yalnızca sunucuda hesaplanır ve yalnızca yöneticiye
 * gelir; personel ekranı bunları hiç almaz.
 */
import type { CountExpectation, CountItemKind, CountTemplate, CountTemplateItem } from '../api/types';

/** "1.234,50", "1234.5", "12" → sayı; boş → null; geçersiz → NaN. */
export function parseNumber(input: string): number | null {
  let s = input.trim().replace(/\s|₺|TL/gi, '');
  if (!s) return null;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  if (!/^-?\d+(\.\d+)?$/.test(s)) return Number.NaN;
  return Number(s);
}

const money = new Intl.NumberFormat('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const qty = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 3 });

/** Nakitte "1.234,50 TL", üründe "12,5 lt". */
export function fmtCountValue(kind: CountItemKind, value: number | null | undefined, unit?: string | null): string {
  if (value === null || value === undefined) return '–';
  if (kind === 'CASH') return `${money.format(value)} TL`;
  return `${qty.format(value)}${unit ? ` ${unit}` : ''}`;
}

/** Farkın işaretli metni: "+10,00 TL", "−5 lt", "0". */
export function fmtDifference(kind: CountItemKind, diff: number | null | undefined, unit?: string | null): string {
  if (diff === null || diff === undefined) return '–';
  if (diff === 0) return kind === 'CASH' ? '0,00 TL' : '0';
  const sign = diff > 0 ? '+' : '−';
  return `${sign}${fmtCountValue(kind, Math.abs(diff), unit)}`;
}

/** Fark yönü: fazla mı eksik mi? */
export const differenceWord = (diff: number) => (diff > 0 ? 'fazla' : diff < 0 ? 'eksik' : 'tam');

export const EXPECTATION_OPTIONS: Record<CountItemKind, { value: CountExpectation; label: string }[]> = {
  CASH: [
    { value: 'SALES', label: 'Satıştan hesapla (açılış + nakit satış − kasadan çıkan)' },
    { value: 'NONE', label: 'Yalnızca kaydet' },
  ],
  ITEM: [
    { value: 'NONE', label: 'Yalnızca kaydet' },
    { value: 'PREVIOUS', label: 'Önceki sayım + gelen' },
    { value: 'SALES', label: 'Önceki sayım + gelen − satılan' },
  ],
};

/** Şablon düzenleyicideki bir satır (alanlar metin olarak tutulur). */
export interface ItemRow {
  key: string;
  id?: string;
  kind: CountItemKind;
  name: string;
  unit: string;
  expectation: CountExpectation;
  productMatch: string;
  openingAmount: string;
  tolerance: string;
}

let rowSeq = 0;
export function newRow(kind: CountItemKind = 'ITEM'): ItemRow {
  return {
    key: `r${++rowSeq}`,
    kind,
    name: kind === 'CASH' ? 'Kasa (nakit)' : '',
    unit: '',
    expectation: kind === 'CASH' ? 'SALES' : 'NONE',
    productMatch: '',
    openingAmount: '',
    tolerance: '',
  };
}

const numText = (n: number | null) => (n === null ? '' : String(n).replace('.', ','));

export function rowFromItem(i: CountTemplateItem): ItemRow {
  return {
    key: `r${++rowSeq}`,
    id: i.id,
    kind: i.kind,
    name: i.name,
    unit: i.unit ?? '',
    expectation: i.expectation,
    productMatch: i.productMatch.join(', '),
    openingAmount: numText(i.openingAmount),
    tolerance: numText(i.tolerance),
  };
}

export interface TemplateForm {
  businessId: string;
  branchId: string;
  name: string;
  rows: ItemRow[];
}

export function formFromTemplate(t: CountTemplate): TemplateForm {
  return { businessId: t.businessId, branchId: t.branchId ?? '', name: t.name, rows: t.items.map(rowFromItem) };
}

/** Satırları API gövdesine çevirir; hata varsa ilk hatayı verir. */
export function rowsToItems(rows: ItemRow[]): { items?: object[]; error?: string } {
  if (rows.length === 0) return { error: 'En az bir kalem ekleyin.' };
  const items: object[] = [];
  const names = new Set<string>();
  for (const [idx, r] of rows.entries()) {
    const label = r.name.trim() || `${idx + 1}. kalem`;
    if (!r.name.trim()) return { error: `${idx + 1}. kalemin adını yazın.` };
    const key = r.name.trim().toLocaleLowerCase('tr');
    if (names.has(key)) return { error: `"${label}" iki kez yazılmış.` };
    names.add(key);
    const opening = r.kind === 'CASH' ? parseNumber(r.openingAmount) : null;
    if (opening !== null && (Number.isNaN(opening) || opening < 0)) return { error: `"${label}": kasa açılış tutarı geçersiz.` };
    const tolerance = parseNumber(r.tolerance);
    if (tolerance !== null && (Number.isNaN(tolerance) || tolerance < 0)) return { error: `"${label}": tolerans geçersiz.` };
    const match = r.kind === 'ITEM' && r.expectation === 'SALES' ? splitMatch(r.productMatch) : [];
    if (r.kind === 'ITEM' && r.expectation === 'SALES' && match.length === 0) {
      return { error: `"${label}": satıştaki ürün adını ya da kodunu yazın.` };
    }
    items.push({
      ...(r.id ? { id: r.id } : {}),
      kind: r.kind,
      name: r.name.trim(),
      ...(r.kind === 'ITEM' && r.unit.trim() ? { unit: r.unit.trim() } : {}),
      expectation: r.expectation,
      ...(match.length ? { productMatch: match } : {}),
      ...(opening !== null ? { openingAmount: opening } : {}),
      ...(tolerance !== null ? { tolerance } : {}),
    });
  }
  return { items };
}

/** "Simit, SMT-1 ; simit" → ["Simit", "SMT-1"]. */
export function splitMatch(text: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const part of text.split(/[,;\n]/)) {
    const t = part.trim().replace(/\s+/g, ' ');
    const k = t.toLocaleLowerCase('tr');
    if (t && !seen.has(k)) {
      seen.add(k);
      out.push(t);
    }
  }
  return out;
}

/** Personelin girişi: kalem başına metin alanları. */
export interface EntryDraft {
  counted: string;
  received: string;
  cashOuts: { amount: string; note: string }[];
}

export const emptyDraft = (): EntryDraft => ({ counted: '', received: '', cashOuts: [] });

/** Personel girişini API gövdesine çevirir; eksik ya da hatalıysa hata metni. */
export function draftsToEntries(
  items: { id: string; kind: CountItemKind; name: string }[],
  drafts: Record<string, EntryDraft>,
): { entries?: object[]; error?: string } {
  const entries: object[] = [];
  for (const item of items) {
    const d = drafts[item.id] ?? emptyDraft();
    const counted = parseNumber(d.counted);
    if (counted === null) return { error: `"${item.name}" için saydığınızı yazın (yoksa 0).` };
    if (Number.isNaN(counted) || counted < 0) return { error: `"${item.name}": sayı geçersiz.` };
    if (item.kind === 'CASH') {
      const outs: { amount: number; note: string }[] = [];
      for (const c of d.cashOuts) {
        if (!c.amount.trim() && !c.note.trim()) continue;
        const amount = parseNumber(c.amount);
        if (amount === null || Number.isNaN(amount) || amount <= 0) return { error: `"${item.name}": kasadan çıkan tutar geçersiz.` };
        if (!c.note.trim()) return { error: `"${item.name}": kasadan çıkan paranın ne için olduğunu yazın.` };
        outs.push({ amount, note: c.note.trim() });
      }
      entries.push({ itemId: item.id, counted, ...(outs.length ? { cashOuts: outs } : {}) });
    } else {
      const received = parseNumber(d.received);
      if (received !== null && (Number.isNaN(received) || received < 0)) return { error: `"${item.name}": gelen miktar geçersiz.` };
      entries.push({ itemId: item.id, counted, ...(received !== null ? { received } : {}) });
    }
  }
  return { entries };
}

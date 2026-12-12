/**
 * Gün sonu kör sayım (33. aşama): personel girişinin saf yardımcıları
 * (apps/web/src/lib/counts.ts dosyasından alındı). Beklenen değer ve fark
 * yalnızca sunucuda hesaplanır; personel ekranı bunları hiç almaz.
 */
import type { CountItemKind } from '../api/types';

/** "1.234,50", "1234.5", "12" → sayı; boş → null; geçersiz → NaN. */
export function parseNumber(input: string): number | null {
  let s = input.trim().replace(/\s|₺|TL/gi, '');
  if (!s) return null;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  if (!/^-?\d+(\.\d+)?$/.test(s)) return Number.NaN;
  return Number(s);
}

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

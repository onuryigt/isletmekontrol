/** Mutfak ekranında sunucunun yazdığı kısa sözler, ekranın dilinde. */
import type { Say } from '../terminalLanguage';

export const ITEM_STATUS: Record<string, [string, string]> = { SENT: ['Sırada', 'Queued'], PREPARING: ['Hazırlanıyor', 'Preparing'], READY: ['Hazır', 'Ready'], SERVED: ['Servis edildi', 'Served'], VOIDED: ['İptal', 'Cancelled'] };
export const KITCHEN_CHANNELS: Record<string, [string, string]> = { DINE_IN: ['Masa', 'Table'], QUICK: ['Hızlı satış', 'Quick sale'], TAKEAWAY: ['Gel-al', 'Takeaway'], DELIVERY: ['Paket', 'Delivery'] };
export const CHANGE_NOTES: Record<string, string> = { İptal: 'Cancelled', Zayi: 'Waste', 'İptal geri alındı': 'Cancellation undone', 'Zayi geri alındı': 'Waste undone' };

/** Adı verilmemiş marş: "2. Marş". İşletmenin verdiği ad değişmez. */
export function kitchenCourse(name: string | undefined, t: Say): string | undefined {
  const n = /^(\d+)\. Marş$/.exec(name ?? '')?.[1];
  return n ? t('{n}. marş', 'Course {n}', { n }) : name;
}

/** Değişiklik özeti: "Adet 1 → 2 · Not: az tuzlu". Personelin notu değişmez. */
export function changeText(note: string, t: Say): string {
  return note.split(' · ').map((part) => {
    if (Object.hasOwn(CHANGE_NOTES, part)) return t(part, CHANGE_NOTES[part]);
    const amount = /^Adet (\S+) → (\S+)$/.exec(part);
    if (amount) return t('Adet {a} → {b}', 'Quantity {a} → {b}', { a: amount[1], b: amount[2] });
    return part.startsWith('Not: ') ? t('Not: {not}', 'Note: {not}', { not: part.slice(5) }) : part;
  }).join(' · ');
}

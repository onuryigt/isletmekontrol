/** QR menü taslağı (docs/sozlesme/qr-menu-taslagi.md): türler ve ekranın saf yardımcıları. */
import { t, tx } from '../../../i18n';
import type { QrProduct, Style } from './types';

export const CONTENT_KEYS = ['color', 'theme', 'logo', 'cover', 'slides', 'wifi', 'wifiQr', 'social', 'instagram', 'facebook', 'website', 'reviews', 'showRequestPrice', 'suggestions', 'foreignPrices', 'priceSource', 'products'] as const;
export type MenuContent = Pick<Style, 'color' | 'theme' | 'logo' | 'cover' | 'slides' | 'wifi' | 'wifiQr' | 'social' | 'instagram' | 'facebook' | 'website' | 'reviews' | 'showRequestPrice'> & {
  suggestions?: boolean; foreignPrices?: boolean; priceSource?: string | null; products: QrProduct[];
};
export interface MenuDraftState {
  live: MenuContent;
  draft: { revision: number; content: MenuContent; changes: { fields: string[]; itemIds: string[] }; stale: boolean; updatedAt: string; updatedByName: string | null } | null;
  history: { id: string; status: 'PUBLISHED' | 'UNDONE'; publishedAt: string; publishedByName: string | null; undoneAt: string | null; undoneByName: string | null; canUndo: boolean }[];
}

export const PRICE_SOURCE_LABEL: Record<string, string> = { QR_ORDER: tx('QR menü fiyatı'), BRANCH: tx('Şube fiyatı'), DINE_IN: tx('Masa fiyatı'), TAKEAWAY: tx('Gel-al fiyatı'), DELIVERY: tx('Paket fiyatı') };
const FIELD_LABEL: Record<string, string> = {
  color: tx('Vurgu rengi'), theme: tx('Tema'), logo: tx('Logo'), cover: tx('Kapak'), slides: tx('Kiosk slaytları'), wifi: tx('Konuk Wi-Fi bilgileri'), wifiQr: tx('Wi-Fi karekodu'), social: tx('Sosyal bağlantı'),
  instagram: tx('Instagram'), facebook: tx('Facebook'), website: tx('Web sitesi'), reviews: tx('Google yorum bağlantısı'), showRequestPrice: tx('Fiyatları göster'), suggestions: tx('Ürün önerileri'), foreignPrices: tx('Fiyatın döviz karşılığı'), priceSource: tx('Fiyat kaynağı'),
};

/** "3 ürün · Tema · Logo"; fark yoksa boş. */
export function changeText(changes: { fields: string[]; itemIds: string[] }): string {
  return [changes.itemIds.length ? t('{adet} ürün', { adet: changes.itemIds.length }) : '', ...changes.fields.map((f) => t(FIELD_LABEL[f] ?? f))].filter(Boolean).join(' · ');
}

/** Bugünkü uca gidecek gövde: işletim anahtarları ekrandan, içerik yayındaki menüden. */
export function withLive(body: Record<string, unknown>, live: MenuContent): Record<string, unknown> {
  return { ...Object.fromEntries(Object.entries(body).filter(([k]) => !(CONTENT_KEYS as readonly string[]).includes(k))), ...live };
}

/** Satırı olmayan ürün, katalogdaki sırasıyla ve görünür sayılır. */
export const blankRow = (itemId: string, rank: number): QrProduct => ({ itemId, hidden: false, rank, description: '', allergens: '' });

/**
 * Yeni sıraya göre değişen sıra numaraları. Var olan numaralar yeni sıraya
 * dağıtılır; aynı numarayı taşıyanlar ayrılır. Yalnız değişen satır döner.
 */
export function newRanks(rows: { id: string; rank: number }[], order: string[]): Map<string, number> {
  const slots: number[] = [];
  for (const r of rows.map((x) => x.rank).sort((a, b) => a - b)) slots.push(slots.length ? Math.max(r, slots[slots.length - 1] + 1) : r);
  const now = new Map(rows.map((r) => [r.id, r.rank]));
  return new Map(order.map((id, i) => [id, slots[i]] as const).filter(([id, rank]) => now.get(id) !== rank));
}

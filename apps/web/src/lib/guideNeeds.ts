/**
 * Rehberlerin ön koşulları: boş ekranda anlatılamayan tur, gereken kayıt
 * eklenene kadar kilitli görünür ve kaydın açıldığı sayfaya bağlantı verir.
 * Hangi kaydın eksik olduğunu sunucu söyler (`GET /guides/progress` → `missing`).
 */
import { tx } from '../i18n';
import { POS_PATHS } from './posPanel';
import { STOCK_PATHS } from './stock';

export type GuideNeed = 'PRODUCT' | 'TABLE' | 'STOCK_ITEM';

export interface GuideNeedInfo {
  need: GuideNeed;
  /** Neden kilitli. */
  text: string;
  /** Kaydın açıldığı sayfa ve bağlantının adı. */
  to: string;
  action: string;
}

const INFO: Record<GuideNeed, Omit<GuideNeedInfo, 'need'>> = {
  PRODUCT: { text: tx('Önce ürün ekleyin'), to: POS_PATHS.catalog, action: tx('Ürün ekle') },
  TABLE: { text: tx('Önce masa ekleyin'), to: POS_PATHS.floor, action: tx('Masa ekle') },
  STOCK_ITEM: { text: tx('Önce stok kartı açın'), to: STOCK_PATHS.products, action: tx('Stok kartı aç') },
};

const NEEDS: Record<string, GuideNeed> = {
  'pos-promosyonlar': 'PRODUCT',
  'menu-fiyat-listeleri': 'PRODUCT',
  'menu-fiyat-versiyonlari': 'PRODUCT',
  'menu-tukenen-urunler': 'PRODUCT',
  'f-paket-kanal-fiyatlari': 'PRODUCT',
  'f-personel-urun-puanlari': 'PRODUCT',
  'g-urun-etiketleri': 'PRODUCT',
  'c-qr-menu': 'PRODUCT',
  'stok-receteler': 'PRODUCT',
  'c-rezervasyonlar': 'TABLE',
  'stok-girisi': 'STOCK_ITEM',
  'stok-durumu': 'STOCK_ITEM',
  'stok-hareketleri': 'STOCK_ITEM',
  'stok-partiler': 'STOCK_ITEM',
  'stok-zayi': 'STOCK_ITEM',
  'stok-sayim': 'STOCK_ITEM',
  'stok-transfer': 'STOCK_ITEM',
  'stok-tuketim': 'STOCK_ITEM',
  'stok-birim-maliyet': 'STOCK_ITEM',
  'i-uretim': 'STOCK_ITEM',
  'i-satin-alma': 'STOCK_ITEM',
  'i-urun-talepleri': 'STOCK_ITEM',
};

export const GUIDE_NEED_KEYS = Object.keys(NEEDS);

export function needOf(key: string): GuideNeedInfo | undefined {
  const need = NEEDS[key];
  return need && { need, ...INFO[need] };
}

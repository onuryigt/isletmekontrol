/**
 * ÜRÜN ADI — YER TUTUCU. Ad henüz kesinleşmedi; tanıtım sitesi, giriş
 * ekranları ve sayfa başlıkları bu değeri kullanır. Kod değiştirmeden
 * derlemede `VITE_BRAND` ile verilebilir. Ad kesinleşince ayrıca
 * `index.html` (başlık ve paylaşım etiketleri) ve
 * `public/manifest.webmanifest` içindeki ad da güncellenmeli.
 */
export const BRAND = (import.meta.env.VITE_BRAND as string | undefined)?.trim() || 'İşletme Kontrol';

/** API kökü. Varsayılan: aynı alan adında /api (ters vekil veya Vite vekili). */
export const API_BASE = (import.meta.env.VITE_API_URL as string | undefined) ?? '/api';

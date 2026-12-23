/**
 * ÜRÜN ADI — YER TUTUCU. Ad henüz kesinleşmedi; tanıtım sitesi, giriş
 * ekranları ve sayfa başlıkları bu değeri kullanır. Kod değiştirmeden
 * derlemede `VITE_BRAND` ile verilebilir. Ad kesinleşince ayrıca
 * `index.html` (başlık ve paylaşım etiketleri) ve
 * `public/manifest.webmanifest` içindeki ad da güncellenmeli.
 */
export const isRoofDomain = typeof window !== 'undefined' && /(^|\.)roofpos\.com$/i.test(window.location.hostname);
export const BRAND = isRoofDomain ? 'Roof POS' : (import.meta.env.VITE_BRAND as string | undefined)?.trim() || 'İşletme Kontrol'; // i18n-ignore: marka adı çevrilmez

/** API kökü. Varsayılan: aynı alan adında /api (ters vekil veya Vite vekili). */
export const API_BASE = isRoofDomain ? '/api' : (import.meta.env.VITE_API_URL as string | undefined) ?? '/api';

/** D1-11: satış ekranında (PIN ekranı ve ⋮ menü) gösterilen destek telefonu; boşsa yalnız yardım bağlantıları. */
export const SUPPORT_PHONE = (import.meta.env.VITE_SUPPORT_PHONE as string | undefined)?.trim() || null;

/** Fiyat ve şirket bilgisi soranların yazdığı adres. Tanıtım sitesindekiyle aynı (`apps/site/kur.cjs`). */
export const CONTACT_EMAIL = 'destek@roofpos.com';
export const CONTACT_ADDRESS = 'Uncubozköy Mah. 5515. Sk. No: 19/A, Yunusemre / Manisa'; // i18n-ignore: adres çevrilmez

/**
 * Herkese açık sayfalarda kendi fiyatlarımız görünsün mü? `false` iken hiçbirinde tutar
 * yazmaz, yerine "Fiyat için bize yazın" durur. `true` yapınca fiyatlı sayfalar geri gelir.
 * Tanıtım sitesinin karşılığı `apps/site/site.cjs` içindeki `fiyatGoster`.
 * Panelin abonelik ekranı bu ayara bakmaz.
 */
export const publicSite = { showPrices: false };

/** Vite `define` (vite.config.ts); testte ve eski derlemede olmayabilir. */
declare const __APP_VERSION__: string | undefined;

/** D1-3: satış ekranında görünen sürüm (derlemede `VITE_APP_VERSION`, yoksa paket sürümü ve derleme günü). */
export const APP_VERSION: string = (import.meta.env.VITE_APP_VERSION as string | undefined)?.trim() || (typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'geliştirme'); // i18n-ignore: sürüm etiketi (yalnız yerel derlemede görünür)

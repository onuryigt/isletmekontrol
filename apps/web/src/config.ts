/** Ürün adı henüz kesinleşmedi; tek yerden değişsin diye burada. */
export const BRAND = 'İşletme Kontrol';

/** API kökü. Varsayılan: aynı alan adında /api (ters vekil veya Vite vekili). */
export const API_BASE = (import.meta.env.VITE_API_URL as string | undefined) ?? '/api';

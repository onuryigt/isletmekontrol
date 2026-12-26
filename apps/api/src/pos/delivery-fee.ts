/**
 * Teslimat ücreti adisyonda kendi KDV'siyle ayrı bir satırdır: fişte, satış
 * kaydında ve raporlarda da ayrı kalem görünür. Ürün değildir: mutfağa ve stoğa
 * gitmez, reçetesi aranmaz, ürün adedine ve indirim matrahına girmez.
 */
export const FEE_KIND = 'FEE';
export const FEE_KEY = 'pos:delivery-fee';
/** Adisyona ve satışa yazılan ad; ekran ve dökümde istek diline çevrilir. */
export const FEE_NAME = 'Teslimat ücreti';

export const isFeeItem = (item: { productKey?: string | null }) => item.productKey === FEE_KEY;

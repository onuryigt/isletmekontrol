/**
 * Fiyat değişikliği kaydının kimliği (`sale_price_changes.external_id`).
 * Şubenin kendi fiyatını koyan ya da kaldıran kayıt `:sube` ile biter; işaretsiz
 * kayıt merkez fiyatıdır. İşaret, bu kuraldan önce yazılmış kayıtlarda yoktur.
 */
const BRANCH = ':sube';

export const priceChangeId = (itemId: string, branchId: string, tag: string | number, own = false) => `pos:${itemId}:${branchId}:${tag}${own ? BRANCH : ''}`;
export const isBranchPrice = (externalId: string) => externalId.startsWith('pos:') && externalId.endsWith(BRANCH);

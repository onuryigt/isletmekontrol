/**
 * Fiyat değişikliği kaydının kimliği (`sale_price_changes.external_id`):
 * `pos:<ürün>:<şube>:<işlem>`. Şubenin kendi fiyatını koyan ya da kaldıran
 * kayıtta işlemden önce `sube` yazar; işaretsiz kayıt merkez fiyatıdır.
 * Bu kuraldan önce yazılmış kayıtlarda işaret yoktur.
 */
const BRANCH = 'sube';

export const priceChangeId = (itemId: string, branchId: string, tag: string | number, own = false) => ['pos', itemId, branchId, ...(own ? [BRANCH] : []), tag].join(':');
export const isBranchPrice = (externalId: string) => { const p = externalId.split(':'); return p[0] === 'pos' && p[3] === BRANCH; };

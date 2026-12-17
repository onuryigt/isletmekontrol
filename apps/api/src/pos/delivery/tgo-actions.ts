import { BadRequestException } from '@nestjs/common';

type Package = { id: string; status: string; courier: 'OWN' | 'PLATFORM' };
type FullCancellation = {
  /** TGO paketinin tüm lines[].items[].packageItemId değerleri. lineItemId kullanılmaz. */
  packageItemIds: readonly string[];
  reasonId: number;
};
type RequestPlan = { method: 'PUT'; path: string; body?: object };

/**
 * Uber Eats Trendyol Go Yemek → Sipariş Entegrasyonu. status, TGO'nun
 * güncel packageStatus değeridir. Ağ erişimi veya kimlik bilgisi içermez.
 * Yollar /integrator/order/meal/suppliers/{supplierid} sonrasından başlar.
 * İsteğe bağlı actualDate gönderim anına ait olduğu için burada üretilmez.
 */
export function planTgoAction(input: Package, action: string, minutes?: number, cancellation?: FullCancellation): RequestPlan {
  if (!input || typeof input.id !== 'string' || !/^[a-zA-Z0-9]{64}$/.test(input.id)) {
    throw new BadRequestException('Trendyol Go paket kimliği geçersiz.');
  }
  const { id: packageId, status, courier } = input;
  if (courier !== 'OWN' && courier !== 'PLATFORM') {
    throw new BadRequestException('Trendyol Go teslimat modeli bilinmiyor.');
  }
  if (action === 'approve' && status === 'Created') {
    if (minutes === undefined || !Number.isSafeInteger(minutes) || minutes <= 0) {
      throw new BadRequestException('Kabul için hazırlama süresini dakika olarak girin.');
    }
    return { method: 'PUT', path: '/packages/picked', body: { packageId, preparationTime: minutes } };
  }
  if (action === 'prepared' && status === 'Picking') {
    return { method: 'PUT', path: '/packages/invoiced', body: { packageId } };
  }
  if (action === 'handover' && status === 'Invoiced' && courier === 'OWN') {
    return { method: 'PUT', path: '/packages/' + packageId + '/manual-shipped' };
  }
  if (action === 'deliver' && status === 'Shipped' && courier === 'OWN') {
    return { method: 'PUT', path: '/packages/' + packageId + '/manual-delivered' };
  }
  if ((action === 'reject' && status === 'Created') ||
      (action === 'cancel' && (status === 'Picking' || status === 'Invoiced'))) {
    if (!cancellation || !Array.isArray(cancellation.packageItemIds) || !cancellation.packageItemIds.length) {
      throw new BadRequestException('Tam iptal için paketin tüm kalemleri gerekli.');
    }
    const { reasonId } = cancellation;
    // Paket Modelleri → Restoran kaynaklı nedenler. 624 ve 626 yalnızca model 1.
    if (![621, 622, 623, 627].includes(reasonId) && !(courier === 'OWN' && [624, 626].includes(reasonId))) {
      throw new BadRequestException('İptal nedeni restoranın teslimat modeli için geçersiz.');
    }
    const itemIdList = [...cancellation.packageItemIds];
    if (itemIdList.some(value => typeof value !== 'string' || !/^[a-zA-Z0-9]+$/.test(value)) ||
        new Set(itemIdList).size !== itemIdList.length) {
      throw new BadRequestException('Paket kalem kimlikleri eksik, geçersiz veya yinelenmiş.');
    }
    return { method: 'PUT', path: '/packages/unsupplied', body: { packageId, itemIdList, reasonId } };
  }
  throw new BadRequestException('Trendyol Go paket durumu veya teslimat modeli bu işleme uygun değil.');
}

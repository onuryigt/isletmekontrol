import { createHash } from 'node:crypto';
import { ConflictException, ServiceUnavailableException } from '@nestjs/common';
import type { PosDelivery } from '@prisma/client';

export type CourierRequest = { requestId: string; deliveryId: string; ticketId: string; attempt: number };
export type CourierReceipt =
  | { requestId: string; status: 'PENDING' | 'REJECTED' }
  | { requestId: string; status: 'ACCEPTED' | 'CANCELLED'; reference: string };

export interface CourierService {
  test(): Promise<boolean>;
  /** Aynı requestId ile en çok bir kurye çağrılabilir. Zaman aşımı ret değildir. */
  request(input: CourierRequest): Promise<CourierReceipt>;
  lookup(input: CourierRequest): Promise<CourierReceipt>;
  cancel(input: CourierRequest, reference: string): Promise<CourierReceipt>;
  updateStatus(orderId: string, action: string): Promise<void>;
}

type Delivery = Pick<PosDelivery, 'accountId' | 'branchId' | 'courier' | 'id' | 'ticketId' | 'timeline'>;
function receipts(timeline: Delivery['timeline']): CourierReceipt[] {
  if (!Array.isArray(timeline)) return [];
  return timeline.flatMap(event => {
    if (!event || typeof event !== 'object' || !('courierReceipt' in event) || !event.courierReceipt) return [];
    return [event.courierReceipt as CourierReceipt];
  });
}

export const lastCourierReceipt = (timeline: Delivery['timeline']) => receipts(timeline).at(-1);

function requestFor(d: Delivery, attempt: number): CourierRequest {
  const key = [d.accountId, d.branchId, d.courier, d.id, attempt].join(':');
  return { deliveryId: d.id, ticketId: d.ticketId, attempt, requestId: createHash('sha256').update(key).digest('hex') };
}

/** Sipariş satırı kilitliyken çağrılır. Kesin ret sonrası yalnız açıkça
 * o reddi hedefleyen bir istek yeni çağrı oluşturabilir. */
export async function requestCourier(d: Delivery, driver: CourierService, enabled: boolean, retryOf?: string) {
  const history = receipts(d.timeline);
  const previous = history.at(-1);
  const check = previous?.status === 'PENDING';
  if (previous?.status === 'REJECTED' && retryOf !== previous.requestId) return { receipt: previous, duplicate: true };
  if (!check && !enabled) throw new ConflictException('Kurye bağlantısı kapalı.');
  if (!previous && retryOf) throw new ConflictException('Kurye isteği bu siparişle eşleşmiyor.');
  const input = requestFor(d, 1 + history.filter(r => r.status === 'REJECTED').length);
  if (check && previous.requestId !== input.requestId) throw new ConflictException('Kurye çağrısını kontrol edin.');
  let result: CourierReceipt;
  try {
    result = check ? await driver.lookup(input) : await driver.request(input);
  } catch {
    // Yanıt gelmediğinde yeniden sipariş açmadan aynı kimlik üzerinden sorgula.
    result = { requestId: input.requestId, status: 'PENDING' };
  }
  const requestId = input.requestId;
  let receipt: CourierReceipt = { requestId, status: 'PENDING' };
  if (result?.requestId === requestId) {
    if (result.status === 'REJECTED') receipt = { requestId, status: 'REJECTED' };
    if (result.status === 'ACCEPTED' && typeof result.reference === 'string' && result.reference.trim() && result.reference.length <= 100) {
      receipt = { requestId, status: 'ACCEPTED', reference: result.reference };
    }
  }
  return { receipt, duplicate: check && receipt.status === 'PENDING' };
}

export async function cancelCourier(d: Delivery, driver: CourierService, reference: string): Promise<CourierReceipt> {
  const input = requestFor(d, 1 + receipts(d.timeline).filter(r => r.status === 'REJECTED').length);
  const result = await driver.cancel(input, reference).catch(() => null);
  if (result?.status !== 'CANCELLED' || result.requestId !== input.requestId || result.reference !== reference) {
    throw new ServiceUnavailableException('Kurye iptali doğrulanamadı. Sipariş açık kaldı. Aynı iptali yeniden deneyin.');
  }
  return { requestId: input.requestId, reference, status: 'CANCELLED' };
}

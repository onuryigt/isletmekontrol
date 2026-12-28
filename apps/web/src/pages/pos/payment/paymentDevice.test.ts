import { it, expect, vi } from 'vitest';
import type { PosApi } from '../posApi';
import { paymentDevice } from './paymentDevice';

const ref = { ticketId: 'ticket', paymentId: 'payment', paymentMethodId: 'cash' };
const tr = (s: string) => s;
it('otomatik fişin yanıtı kaybolursa aynı işlemle tekilleştirilen POST kullanılır', async () => {
  const kitchenPost = vi.fn().mockRejectedValueOnce(new TypeError('lost'))
    .mockResolvedValueOnce({ duplicate: true, status: 'PRINTED' });
  const kitchenGet = vi.fn();
  expect(await paymentDevice({ kitchenPost, kitchenGet } as unknown as PosApi, 'PRINT', ref, tr, false)).toBe(true);
  expect(kitchenGet).not.toHaveBeenCalled();
  expect(kitchenPost).toHaveBeenCalledTimes(2);
  expect(kitchenPost.mock.calls[0]).toEqual(kitchenPost.mock.calls[1]);
  expect(kitchenPost.mock.calls[0]).toEqual(['print/requests', {
    ticketId: 'ticket', paymentId: 'payment', clientRequestId: expect.any(String), kind: 'PAYMENT_RECEIPT',
  }]);
});
it.each(['CANCELLED', 'FAILED'])('önceki fiş %s ise yeni fiş istenmez', async status => {
  const kitchenPost = vi.fn().mockResolvedValue({ duplicate: true, status });
  await expect(paymentDevice({ kitchenPost } as unknown as PosApi, 'PRINT', ref, tr, false)).rejects.toThrow();
  expect(kitchenPost).toHaveBeenCalledTimes(1);
});
it('yerel açılışta ve kimlik eksikse son ödemeyi aramaz', async () => {
  const post = vi.fn().mockResolvedValue({ type: 'DRAWER_OPEN', ok: true, status: 'OK', duplicate: true });
  const api = { drawer: { post } } as unknown as PosApi;
  expect(await paymentDevice(api, 'DRAWER', ref, tr, true)).toBe(true);
  expect(await paymentDevice(api, 'DRAWER', { ...ref, paymentId: '' }, tr, false)).toBe(false);
  expect(post).not.toHaveBeenCalled();
  expect(await paymentDevice(api, 'DRAWER', ref, tr, false)).toBe(true);
  expect(post).toHaveBeenCalledWith('/drawer/payment', ref);
  expect(post).toHaveBeenCalledTimes(1);
  post.mockResolvedValue({ type: 'DRAWER_OPEN', ok: false, status: 'SENT' });
  expect(await paymentDevice(api, 'DRAWER', ref, tr, false)).toBe(false);
});

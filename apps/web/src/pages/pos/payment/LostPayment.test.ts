import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../../api/client';
import { payErrorText } from './paymentModel';
import { OfflineRuntime } from '../offline/runtime';

function setup(idbFactory: IDBFactory | null = null) {
  const status = { clientOpId: 'op', applied: false };
  const rt = new OfflineRuntime({
    idbFactory, apiBase: '/api', getDeviceToken: () => 'device', getSessionToken: () => 'staff',
    fetchImpl: async () => new Response(JSON.stringify(status)),
  });
  const remember = () => rt.rememberLostOp({
    opId: 'op', ticketId: 'a', label: 'Kart', at: new Date().toISOString(), membershipId: 'staff',
  });
  return { rt, remember, status };
}

describe('Kayıp ödeme yanıtı', () => {
  afterEach(() => { vi.useRealTimers(); });
  it('yanıtı bilinmeyen tahsilatta bağlantı hatası olsa da tekrar ödeme önermez', () => {
    const text = 'Ödemenin sonucu bilinmiyor. Yeniden tahsil etmeyin.';
    expect(payErrorText(new ApiError(0, text, 'POS_PAY_UNKNOWN'))).toBe(text);
  });

  it('IndexedDB yokken erken olumsuz yanıt üzerine ikinci tahsilata geçmez', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const { rt, remember, status } = setup();
    await remember();
    await expect(rt.verifyBeforePayment('a')).rejects.toMatchObject({ code: 'POS_PAY_UNKNOWN' });
    await expect(rt.verifyBeforePayment('b')).resolves.toBeUndefined();
    vi.setSystemTime(Date.now() + 120_001);
    await rt.checkLostOps(); // otomatik sorgu tahsilat kilidini kaldırmaz
    status.clientOpId = 'other';
    await expect(rt.verifyBeforePayment('a')).rejects.toMatchObject({ code: 'POS_PAY_UNKNOWN' });
    status.clientOpId = 'op';
    await expect(rt.verifyBeforePayment('a')).rejects.toMatchObject({ code: 'POS_PAY_UNKNOWN' });
    Object.assign(status, { abandoned: { at: new Date().toISOString(), byName: 'Ayşe' }, ticketId: 'other' });
    await expect(rt.verifyBeforePayment('a')).rejects.toMatchObject({ code: 'POS_PAY_UNKNOWN' });
    Object.assign(status, { ticketId: 'a' });
    await expect(rt.verifyBeforePayment('a')).rejects.toMatchObject({ code: 'POS_PAY_REVIEW' });
    await expect(rt.verifyBeforePayment('a')).resolves.toBeUndefined();
  });

  it('IndexedDB kilitliyken ve kayıt yazılamadığında bellekten korur', async () => {
    const idb = { open: () => {
      const request = { onblocked: () => {} };
      queueMicrotask(() => request.onblocked());
      return request;
    } } as unknown as IDBFactory;
    const { rt, remember } = setup(idb);
    await rt.db.ready;
    expect(rt.db.persistent).toBe(false);
    vi.spyOn(rt.db, 'put').mockRejectedValueOnce(new Error('quota'));
    await remember();
    await expect(rt.verifyBeforePayment('a')).rejects.toMatchObject({ code: 'POS_PAY_UNKNOWN' });
    await expect(rt.verifyBeforePayment('b')).resolves.toBeUndefined();
  });
});

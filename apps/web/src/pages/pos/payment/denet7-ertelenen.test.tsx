import { IDBFactory } from 'fake-indexeddb';
import { expect, it, vi } from 'vitest';
import { ApiError } from '../../../api/client';
import { OfflineRuntime } from '../offline/runtime';
const base = { terminalId: 'k', membershipId: 'first', opId: 'op', ticketId: 't', ticket: '#12', amount: 3500, card: false,
  at: new Date(Date.now() - 180_000).toISOString(), confirmation: true as const };
const ask = { ...base, card: true, external: 'ASK' as const, methodId: 'kart' };
async function setup(row: any) {
  const rt = new OfflineRuntime({ idbFactory: new IDBFactory(), apiBase: '/api', getDeviceToken: () => 'd', getSessionToken: () => 's', fetchImpl: vi.fn() });
  rt.terminalId = 'k'; rt.staff = { membershipId: 'first', name: 'Mert' };
  vi.spyOn(rt, 'offline', 'get').mockReturnValue(false);
  const abandon = vi.fn();
  vi.spyOn(rt, 'api').mockReturnValue({ opStatus: vi.fn().mockResolvedValue({ clientOpId: 'op', applied: false }), abandonPayment: abandon } as never);
  await rt.printReviews.restore(row);
  await rt.printReviews.deferAbandon(row, 'first');
  return { rt, abandon, queued: (await rt.printReviews.interrupted('k'))[0] };
}
it.each([500, 409, 429])('ertelenen kart kararı %i yanıtında korunur ve yinelenir', async (s) => {
  const { rt, abandon, queued } = await setup(ask);
  abandon.mockRejectedValueOnce(new ApiError(s, 'geçici')).mockResolvedValue({ clientOpId: 'op', ticketId: 't', applied: false, abandoned: { at: base.at, byName: 'M' } });
  await expect(rt.inspectPaymentReview(queued, 'first', true)).rejects.toThrow('geçici');
  const [r] = await rt.printReviews.interrupted('k'); expect(r.abandonBy).toBe('first');
  expect(await rt.inspectPaymentReview(r, 'first', true)).toBe('abandoned');
});
it('iki sekme aynı ertelenen kararı gönderir, biri ret alırsa öbürünün sonucu sayılır', async () => {
  const { rt, abandon, queued } = await setup(ask);
  let ok!: (v: any) => void;
  abandon.mockImplementationOnce(() => new Promise(r => { ok = r; })).mockRejectedValueOnce(new ApiError(403, 'ret'));
  const a = rt.inspectPaymentReview(queued, 'first', true);
  await vi.waitFor(() => expect(abandon).toHaveBeenCalledTimes(1));
  await expect(rt.inspectPaymentReview(queued, 'first', true)).rejects.toThrow('ret');
  await expect(rt.printReviews.markCharged(ask as any)).rejects.toThrow();
  ok({ clientOpId: 'op', ticketId: 't', applied: false, abandoned: { at: base.at, byName: 'M' } });
  expect(await a).toBe('abandoned');
});
it('GOZLEM: nakitte ertelenen karar 403 alınca', async () => {
  const { rt, abandon, queued } = await setup(base);
  abandon.mockRejectedValue(new ApiError(403, 'ret', 'POS_ABANDON_APPROVAL_REQUIRED'));
  await expect(rt.inspectPaymentReview(queued, 'first', true)).rejects.toThrow('ret');
  console.log('SONUC nakit abandonBy:', (await rt.printReviews.interrupted('k'))[0].abandonBy);
});

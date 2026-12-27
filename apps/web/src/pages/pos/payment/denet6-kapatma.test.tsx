import { IDBFactory } from 'fake-indexeddb';
import { expect, it, vi } from 'vitest';
import { ApiError } from '../../../api/client';
import { OfflineRuntime } from '../offline/runtime';
const ask = { terminalId: 'k', membershipId: 'first', opId: 'op', ticketId: 't', ticket: '#12', amount: 3500, card: true,
  at: new Date(Date.now() - 180_000).toISOString(), external: 'ASK' as const, confirmation: true as const, methodId: 'kart' };
async function setup(extra = {}) {
  const rt = new OfflineRuntime({ idbFactory: new IDBFactory(), apiBase: '/api', getDeviceToken: () => 'd', getSessionToken: () => 's', fetchImpl: vi.fn() });
  rt.terminalId = 'k'; rt.staff = { membershipId: 'first', name: 'Mert' };
  vi.spyOn(rt, 'offline', 'get').mockReturnValue(false);
  const abandon = vi.fn();
  vi.spyOn(rt, 'api').mockReturnValue({ opStatus: vi.fn().mockResolvedValue({ clientOpId: 'op', applied: false }), abandonPayment: abandon } as never);
  await rt.printReviews.restore({ ...ask, ...extra });
  return { rt, abandon };
}
it('eski sürümden kalan true kaydı: sonraki kesin ret kilidi açmaz', async () => {
  const { rt, abandon } = await setup({ closingExternal: true });
  abandon.mockRejectedValue(new ApiError(404, 'yok'));
  await expect(rt.inspectPaymentReview(ask, 'first', true)).rejects.toThrow('yok');
  expect((await rt.printReviews.interrupted('k'))[0].closingExternal).toBe(1);
  await expect(rt.printReviews.markCharged(ask)).rejects.toThrow();
});
it('art arda altı kesin ret sayacı biriktirmez', async () => {
  const { rt, abandon } = await setup();
  abandon.mockRejectedValue(new ApiError(403, 'izin'));
  for (let i = 0; i < 6; i++) await expect(rt.inspectPaymentReview(ask, 'first', true)).rejects.toThrow('izin');
  await rt.printReviews.markCharged(ask);
});
it('açık pencere varken aynı sekmede kapatma gitmez; iptal başka sekmenin yoldaki kapatmasını silmez', async () => {
  const { rt } = await setup();
  await rt.printReviews.remove('k', 'op');
  await rt.printReviews.begin({ ...ask, reservedHub: true });
  expect(await rt.printReviews.claimExternalClose({ ...ask })).toBe(false);
  await rt.db.updateMeta<any[]>('paymentPrintReview:k', (r = []) => r.map(x => ({ ...x, closingExternal: 1 })));
  expect(await rt.printReviews.claimExternalCancel('k', 'op')).toBe(false);
  rt.printReviews.finish('op');
  expect(await rt.printReviews.interrupted('k')).toHaveLength(1);
});
it('GOZLEM: bağlantı koptu, kapatma sunucuya ulaşmadı; sonra kartın çekildiği anlaşılırsa', async () => {
  const { rt, abandon } = await setup();
  abandon.mockRejectedValueOnce(new Error('ağ'));
  await expect(rt.inspectPaymentReview(ask, 'first', true)).rejects.toThrow('ağ');
  console.log('SONUC çekim kaydı:', await rt.printReviews.markCharged(ask).then(() => 'açık', () => 'kapalı'));
});

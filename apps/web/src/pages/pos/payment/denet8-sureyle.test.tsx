import { IDBFactory } from 'fake-indexeddb';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { ApiError } from '../../../api/client';
import { OfflineRuntime } from '../offline/runtime';
import { InterruptedPayment } from './InterruptedPayment';
const ask = { terminalId: 'k', membershipId: 'first', opId: 'op', ticketId: 't', ticket: '#12', amount: 3500, card: true,
  at: new Date(Date.now() - 600_000).toISOString(), external: 'ASK' as const, confirmation: true as const, methodId: 'kart',
  recovery: { mode: 'FULL' as const, tip: 0 }, expectedRemaining: 3500, scope: 's' };
const missing = { clientOpId: 'op', applied: false };
const kapandi = { clientOpId: 'op', ticketId: 't', applied: false, abandoned: { at: ask.at, byName: 'M' } };
afterEach(() => { sessionStorage.clear(); vi.restoreAllMocks(); });
async function setup(extra = {}) {
  const rt = new OfflineRuntime({ idbFactory: new IDBFactory(), apiBase: '/api', getDeviceToken: () => 'd', getSessionToken: () => 's', fetchImpl: vi.fn() });
  rt.terminalId = 'k'; rt.staff = { membershipId: 'first', name: 'Mert' };
  vi.spyOn(rt, 'offline', 'get').mockReturnValue(false);
  const query = vi.fn().mockResolvedValue(missing); const abandon = vi.fn();
  vi.spyOn(rt, 'api').mockReturnValue({ opStatus: query, abandonPayment: abandon } as never);
  await rt.printReviews.restore({ ...ask, ...extra } as any);
  return { rt, query, abandon, read: async () => (await rt.printReviews.interrupted('k'))[0] };
}
it('çekildi kaydı varken sunucu "kapatıldı" derse kayıt sessizce silinmez', async () => {
  const { rt, query, read } = await setup();
  await rt.printReviews.markCharged(ask);
  query.mockResolvedValue(kapandi);
  render(<InterruptedPayment rt={rt} terminalId="k" member="first" />);
  await new Promise(r => setTimeout(r, 1500));
  expect(await read()).toMatchObject({ external: 'CHARGED' });
});
it('süre dolmuşken basılan "Para alınmadı" en geç ikinci basışta kapanır', async () => {
  const { rt, abandon, read } = await setup({ closingExternal: 1, lastCloseAt: Date.now() - 300_000 });
  abandon.mockResolvedValue(kapandi);
  console.log('SONUC ilk:', await rt.inspectPaymentReview(await read(), 'first', true), 'istek', abandon.mock.calls.length);
  expect(await rt.inspectPaymentReview(await read(), 'first', true)).toBe('abandoned');
});
it('ekranda: süre dolunca iki seçenek de geri gelir', async () => {
  const { rt } = await setup({ closingExternal: 1, lastCloseAt: Date.now() - 300_000 });
  render(<InterruptedPayment rt={rt} terminalId="k" member="first" />);
  await userEvent.click(await screen.findByRole('button', { name: 'Kontrol et' }));
  await screen.findByRole('button', { name: /^Karttan çekildi, kaydet/ });
  await screen.findByRole('button', { name: 'Para alınmadı, işlemi kapat' });
});
it('iki sekme aynı anda süreyi sıfırlarsa yeni kapatmanın kilidi düşmez', async () => {
  const { rt, abandon, read } = await setup({ closingExternal: 1, lastCloseAt: Date.now() - 300_000 });
  const eski = await read();
  const r = await Promise.all([rt.inspectPaymentReview(eski, 'first'), rt.inspectPaymentReview(eski, 'first')]);
  expect(r.sort()).toEqual(['missing', 'unknown']);
  abandon.mockRejectedValue(new Error('ağ'));
  await expect(rt.inspectPaymentReview(await read(), 'first', true)).rejects.toThrow('ağ');
  expect(await rt.printReviews.reopenExternalReview(eski, Date.now())).toBe(false);
  await expect(rt.printReviews.markCharged(ask)).rejects.toThrow();
});

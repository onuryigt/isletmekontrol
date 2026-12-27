import { IDBFactory } from 'fake-indexeddb';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { OfflineRuntime } from '../offline/runtime';
import { InterruptedPayment } from './InterruptedPayment';
const ask = { terminalId: 'k', membershipId: 'first', opId: 'op', ticketId: 't', ticket: '#12', amount: 3500, card: true,
  at: new Date(Date.now() - 600_000).toISOString(), external: 'ASK' as const, confirmation: true as const, methodId: 'kart',
  recovery: { mode: 'FULL' as const, tip: 0 }, expectedRemaining: 3500, scope: 's' };
const kapandi = { clientOpId: 'op', ticketId: 't', applied: false, abandoned: { at: ask.at, byName: 'M' } };
afterEach(() => { sessionStorage.clear(); vi.restoreAllMocks(); });
async function setup(member = 'first') {
  const rt = new OfflineRuntime({ idbFactory: new IDBFactory(), apiBase: '/api', getDeviceToken: () => 'd', getSessionToken: () => 's', fetchImpl: vi.fn() });
  rt.terminalId = 'k'; rt.staff = { membershipId: member, name: 'Mert' };
  vi.spyOn(rt, 'offline', 'get').mockReturnValue(false);
  const query = vi.fn().mockResolvedValue(kapandi);
  vi.spyOn(rt, 'api').mockReturnValue({ opStatus: query, abandonPayment: vi.fn(), getTicket: vi.fn(), approvers: vi.fn().mockResolvedValue([]) } as never);
  await rt.printReviews.restore(ask as any);
  return { rt, query, read: async () => (await rt.printReviews.interrupted('k'))[0] };
}
it('sorgu yoldayken "çekildi" denirse eski ASK satırıyla kayıt silinmez', async () => {
  const { rt, query, read } = await setup();
  query.mockImplementation(async () => { await rt.printReviews.markCharged(ask as any); return kapandi; });
  expect(await rt.inspectPaymentReview(ask as any, 'first')).toBe('unknown');
  expect(await read()).toMatchObject({ external: 'CHARGED' });
  await expect(rt.verifyBeforePayment('t')).rejects.toMatchObject({ code: 'POS_PAY_REVIEW' });
});
it('kapalı sonuç gelip silinmeden önce "çekildi" denirse kabul edilmez', async () => {
  const { rt } = await setup();
  expect(await rt.inspectPaymentReview(ask as any, 'first')).toBe('abandoned');
  await expect(rt.printReviews.markCharged(ask as any)).rejects.toThrow();
});
it('başka personel çekilmiş ve kapatılmış kaydı kapatamaz', async () => {
  const { rt, read } = await setup();
  await rt.printReviews.markCharged(ask as any);
  rt.staff = { membershipId: 'other', name: 'Ali' };
  expect(await rt.inspectPaymentReview(await read(), 'other', true, undefined, true)).toBe('closedCharge');
  expect(await read()).toMatchObject({ external: 'CHARGED' });
});
it('ekranda iki adımlı iade teyidiyle kapanır', async () => {
  const { rt, read } = await setup();
  await rt.printReviews.markCharged(ask as any);
  render(<InterruptedPayment rt={rt} terminalId="k" member="first" />);
  await userEvent.click(await screen.findByRole('button', { name: 'Kontrol et' }));
  await screen.findByText(/Kart çekildi ancak işlem kapatılmış/);
  console.log('SONUC düğmeler:', screen.getAllByRole('button').map(b => b.textContent).join(' | '));
  expect(screen.queryByRole('button', { name: /Karttan çekildi, kaydet/ })).toBeNull();
  await new Promise(r => setTimeout(r, 300));
  expect(await read()).toMatchObject({ external: 'CHARGED' });
});

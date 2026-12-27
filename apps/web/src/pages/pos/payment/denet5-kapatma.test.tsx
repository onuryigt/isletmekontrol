import { IDBFactory } from 'fake-indexeddb';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { ApiError } from '../../../api/client';
import { OfflineRuntime } from '../offline/runtime';
import { InterruptedPayment } from './InterruptedPayment';

const ask = { terminalId: 'k', membershipId: 'first', opId: 'op', ticketId: 't', ticket: '#12', amount: 3500, card: true,
  at: new Date(Date.now() - 180_000).toISOString(), external: 'ASK' as const, confirmation: true as const, methodId: 'kart',
  recovery: { mode: 'FULL' as const, tip: 0 }, expectedRemaining: 3500, scope: 's' };
const missing = { clientOpId: 'op', applied: false };
afterEach(() => { sessionStorage.clear(); vi.restoreAllMocks(); });
async function setup() {
  const rt = new OfflineRuntime({ idbFactory: new IDBFactory(), apiBase: '/api', getDeviceToken: () => 'device', getSessionToken: () => 'staff', fetchImpl: vi.fn() });
  rt.terminalId = 'k'; rt.staff = { membershipId: 'first', name: 'Mert' };
  vi.spyOn(rt, 'offline', 'get').mockReturnValue(false);
  const query = vi.fn().mockResolvedValue(missing); const abandon = vi.fn();
  vi.spyOn(rt, 'api').mockReturnValue({ opStatus: query, abandonPayment: abandon } as never);
  await rt.printReviews.restore(ask);
  return { rt, query, abandon };
}

// Sunucu kapatmayı KESİN reddetti: kapatma olmadı. Kasiyer sonra fişe bakıp "çekilmiş" diyebilmeli.
it.each([[404, 'NOT_FOUND'], [403, 'POS_ABANDON_APPROVAL_REQUIRED'], [400, 'POS_ABANDON_STARTER_INVALID']])('kapatma %s ile reddedilince çekim yine kaydedilebilir', async (status, code) => {
  const { rt, abandon } = await setup();
  abandon.mockRejectedValue(new ApiError(status, 'ret', code));
  await expect(rt.inspectPaymentReview(ask, 'first', true)).rejects.toThrow('ret');
  await rt.printReviews.markCharged(ask);
  expect(await rt.printReviews.interrupted('k')).toMatchObject([{ external: 'CHARGED' }]);
});

it('ekranda: 404 sonrası "Karttan çekildi, kaydet" düğmesi duruyor', async () => {
  const { rt, abandon } = await setup();
  abandon.mockRejectedValue(new ApiError(404, 'yok', 'NOT_FOUND'));
  render(<InterruptedPayment rt={rt} terminalId="k" member="first" />);
  await userEvent.click(await screen.findByRole('button', { name: 'Kontrol et' }));
  await screen.findByRole('button', { name: /^Karttan çekildi, kaydet/ });
  await userEvent.click(await screen.findByRole('button', { name: 'Para alınmadı, işlemi kapat' }));
  await waitFor(() => expect(abandon).toHaveBeenCalled());
  await screen.findByRole('button', { name: /^Karttan çekildi, kaydet/ });
});

// İşaret yazılırken oturum değişti: istek hiç gitmedi.
it('oturum değişince gönderilmemiş kapatma çekim kaydını kapatmaz', async () => {
  const { rt, abandon } = await setup();
  const claim = rt.printReviews.claimExternalClose.bind(rt.printReviews);
  vi.spyOn(rt.printReviews, 'claimExternalClose').mockImplementation(async (r) => { const ok = await claim(r); rt.staff = { membershipId: 'other', name: 'Ece' }; return ok; });
  expect(await rt.inspectPaymentReview(ask, 'first', true)).toBe('unknown');
  expect(abandon).not.toHaveBeenCalled();
  rt.staff = { membershipId: 'first', name: 'Mert' };
  await rt.printReviews.markCharged(ask);
  expect(await rt.printReviews.interrupted('k')).toMatchObject([{ external: 'CHARGED' }]);
});

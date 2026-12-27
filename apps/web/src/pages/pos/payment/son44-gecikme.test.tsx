import { externalScope, recoveryFields } from '../offline/externalReview';
import type { Ticket } from '../../../lib/pos';
import { ApiError } from '../../../api/client';
import { IDBFactory } from 'fake-indexeddb';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';

import { OfflineRuntime } from '../offline/runtime';
import { InterruptedPayment } from './InterruptedPayment';

const row = { terminalId: 'k', membershipId: 'first', opId: 'op', ticketId: 't', ticket: '#12',
  amount: 3500, card: false, at: new Date(Date.now() - 180_000).toISOString() };
const paid = { clientOpId: 'op', applied: true, ticket: { id: 't', status: 'OPEN', version: 2 },
  payment: { id: 'pay', amount: 3500, status: 'SUCCESS' } };
const missing = { clientOpId: 'op', applied: false };
afterEach(() => { sessionStorage.clear(); vi.restoreAllMocks(); });

async function setup(member = 'first', offline = false) {
  const rt = new OfflineRuntime({ idbFactory: new IDBFactory(), apiBase: '/api', getDeviceToken: () => 'device',
    getSessionToken: () => 'staff', fetchImpl: vi.fn() });
  rt.terminalId = 'k';
  rt.staff = { membershipId: member, name: 'Mert' };
  vi.spyOn(rt, 'offline', 'get').mockReturnValue(offline);
  const query = vi.fn();
  const abandon = vi.fn();
  vi.spyOn(rt, 'api').mockReturnValue({ opStatus: query, abandonPayment: abandon } as never);
  await rt.printReviews.confirm(row, async retain => retain());
  return { rt, query, abandon };
}
import { appendFileSync } from 'node:fs';
import { cleanup } from '@testing-library/react';
const yaz = (...a: unknown[]) => appendFileSync(process.env.CIKTI!, a.map(x => typeof x === 'string' ? x : JSON.stringify(x)).join(' ') + '\n');
const T0 = { id: 't', tableId: 'a', status: 'OPEN', version: 2, payments: [], lines: [], total: 3500, paidTotal: 0, remaining: 3500 } as unknown as Ticket;
const kart = { ...row, card: true, external: 'CHARGED' as const, methodId: 'kart', confirmation: true as const, expectedRemaining: 3500,
  staffName: 'Ali', scope: externalScope(T0), recovery: recoveryFields({ mode: 'FULL' }) };
const kapali = { ...missing, acceptsStartedBy: false, ticketId: 't', abandoned: { at: row.at, byName: 'M' } };
async function kur(member: string, rows: object[], status: unknown, ticket: object = T0, over: object = {}) {
  const x = await setup(member);
  await x.rt.printReviews.remove('k', 'op');
  for (const r of rows) await x.rt.printReviews.restore(r as never);
  x.query.mockImplementation(async (id: string) => (await bekle(60), 0) || typeof status === 'function' ? status(id) : status);
  const command = vi.fn(async () => { throw new ApiError(500, 'x'); });
  vi.mocked(x.rt.api).mockReturnValue({ opStatus: x.query, abandonPayment: x.abandon, command, getTicket: async () => { await bekle(60); return ticket; }, approvers: async () => [{ membershipId: 'manager', name: 'Müdür' }], ...over } as never);
  await x.rt.snapshots.saveOps('k', member, { can: { approve: true } } as never);
  return { ...x, command };
}
const bekle = (ms: number) => new Promise(r => setTimeout(r, ms));
async function ekran(ad: string, x: Awaited<ReturnType<typeof kur>>, member: string) {
  render(<InterruptedPayment rt={x.rt} terminalId="k" member={member} />);
  await bekle(600);
  const k = screen.queryByRole('button', { name: 'Kontrol et' });
  if (k) await userEvent.click(k);
  await bekle(600);
  const dugme = () => screen.queryAllByRole('button').map(b => b.textContent);
  yaz('##', ad, '| dugmeler', dugme(), '| uyari', screen.queryAllByRole('alert').map(a => a.textContent).slice(0, 2), '| kayit', (await x.rt.printReviews.interrupted('k')).map(r => [r.opId, r.external, r.returnedBy ?? null]));
  return dugme;
}
const kilit = async (x: Awaited<ReturnType<typeof kur>>) => x.rt.verifyBeforePayment('t').then(() => 'SERBEST', (e: ApiError) => 'KILITLI ' + e.code);
const durum = (status: string) => ({ ...paid, payment: { ...paid.payment, status } });
const yeter = { ...missing, acceptsStartedBy: true };


it('G1 yonetici, adisyon odenmis, gecikmeli ag', async () => {
  const x = await kur('manager', [kart], yeter, { ...T0, version: 4, status: 'PAID', remaining: 0 });
  const d = await ekran('G1', x, 'manager');
  await userEvent.click(screen.getByRole('button', { name: /çekimini kaydet/ })); await bekle(1200);
  yaz('    basinca', d(), screen.queryAllByRole('alert').map(a => a.textContent));
});
it.each([[423, 'POS_PIN_LOCKED'], [409, 'POS_PIN_BUSY'], [409, 'TICKET_VERSION'], [422, 'PAYMENT_EXCEEDS_REMAINING'], [409, 'POS_PAYMENT_ABANDONED']] as const)('G2 %i %s', async (s, c) => {
  let n = 0;
  const command = vi.fn(async () => { await bekle(80); throw n++ ? new ApiError(s, 'Sunucu iletisi ' + c, c) : new ApiError(403, 'Onay', 'POS_CHARGE_APPROVAL_REQUIRED'); });
  const x = await kur('manager2', [kart], yeter, T0, { command });
  const d = await ekran('G2 ' + c, x, 'manager2');
  await userEvent.click(screen.getByRole('button', { name: /çekimini kaydet/ })); await bekle(1000);
  for (const name of '1234') await userEvent.click(screen.getByRole('button', { name }));
  await userEvent.click(screen.getByRole('button', { name: 'Onayla' })); await bekle(1200);
  yaz('    sonra', d(), screen.queryAllByRole('alert').map(a => a.textContent), 'komut', command.mock.calls.length);
});

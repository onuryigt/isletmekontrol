import { IDBFactory } from 'fake-indexeddb';
import { render, screen } from '@testing-library/react';
import { act } from 'react';
import { afterEach, expect, it, vi } from 'vitest';

import { ApiError } from '../../../api/client';
import { OfflineRuntime } from '../offline/runtime';
import { InterruptedPayment } from './InterruptedPayment';

const eski = new Date(Date.now() - 180_000).toISOString();
const row = (n: number) => ({ terminalId: 'k', membershipId: 'first', opId: `op${n}`, ticketId: `t${n}`, ticket: `#${n}`, amount: 3500, card: false, confirmation: true as const, at: eski });
const paid = (n: number) => ({ clientOpId: `op${n}`, applied: true, ticketId: `t${n}`, ticket: { id: `t${n}`, status: 'OPEN', version: 2 }, payment: { id: 'pay', amount: 3500, status: 'SUCCESS' } });
afterEach(() => { sessionStorage.clear(); localStorage.clear(); vi.restoreAllMocks(); });

async function kur(ilk: unknown) {
  const rt = new OfflineRuntime({ idbFactory: new IDBFactory(), apiBase: '/api', getDeviceToken: () => 'device', getSessionToken: () => 'staff', fetchImpl: vi.fn() });
  rt.terminalId = 'k'; rt.staff = { membershipId: 'first', name: 'Mert' };
  vi.spyOn(rt, 'offline', 'get').mockReturnValue(false);
  const query = vi.fn(async (id: string) => id === 'op1' ? ilk : paid(2));
  vi.spyOn(rt, 'api').mockReturnValue({ opStatus: query, abandonPayment: vi.fn().mockRejectedValue(new ApiError(404, 'yok')) } as never);
  for (const n of [1, 2]) { await rt.printReviews.begin(row(n)); rt.printReviews.finish(`op${n}`); }
  return { rt, query };
}

it.each([
  ['kasa farkı', { clientOpId: 'op1', applied: false, cashDiff: { id: 'c' } }],
  ['eski sunucu, işlem yok', { clientOpId: 'op1', applied: false }],
  ['cihazda bekliyor', { ...paid(1), payment: { id: 'p', amount: 3500, status: 'PENDING' } }],
])('ilk kayıt çözülmezse ikinci adisyonun SUCCESS ödemesi çözülür mü · %s', async (_, ilk) => {
  const { rt, query } = await kur(ilk);
  render(<InterruptedPayment rt={rt} terminalId="k" member="first" />);
  await act(() => new Promise(r => setTimeout(r, 1500)));
  console.log(_, query.mock.calls.map(c => c[0]), screen.queryAllByRole('alert').map(e => e.textContent));
  await expect(rt.verifyBeforePayment('t2')).resolves.toBeUndefined();
});

it('yeni yazılar: eksik çeviri İngilizce görünür mü (Rusça kasa)', async () => {
  localStorage.setItem('ik.pos.language', 'ru');
  const { rt } = await kur({ clientOpId: 'op1', applied: false, cashDiff: { id: 'c' } });
  render(<InterruptedPayment rt={rt} terminalId="k" member="first" />);
  const b = await screen.findByRole('button', { name: 'Проверить' });
  await act(async () => { b.click(); await new Promise(r => setTimeout(r, 300)); });
  console.log('RU', screen.getByRole('dialog').textContent);
  expect(screen.getByRole('dialog').textContent).not.toMatch(/Cash discrepancy|Only close/);
});

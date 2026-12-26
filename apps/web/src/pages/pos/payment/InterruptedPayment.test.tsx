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
  vi.spyOn(rt, 'api').mockReturnValue({ opStatus: query } as never);
  await rt.printReviews.confirm(row, async retain => retain());
  return { rt, query };
}

it('önceki kasiyerin sunucuda doğrulanan tahsilatını tekrar komut göndermeden çözer', async () => {
  const { rt, query } = await setup('other');
  query.mockResolvedValue(paid);
  const log = vi.spyOn(rt.log, 'add');
  render(<InterruptedPayment rt={rt} terminalId="k" member="other" />);
  await waitFor(async () => expect(await rt.printReviews.interrupted('k')).toEqual([]));
  expect(query).toHaveBeenCalledWith('op');
  expect(log).toHaveBeenCalledWith('report', expect.stringContaining('op · first → other'));
});

it.each([{ ...paid, clientOpId: 'x' }, { ...paid, ticket: { id: 'x' } },
  { ...paid, payment: { ...paid.payment, amount: 2000 } }, { ...paid, payment: { ...paid.payment, status: 'FAILED' } },
  { ...missing, cashDiff: {} }, { ...missing, print: {} }])('uyuşmayan sonuçta uyarı korunur %#', async reply => {
  const { rt, query } = await setup();
  query.mockResolvedValue(reply);
  expect(await rt.inspectPaymentReview(row, 'first')).toBe('unknown');
  expect(await rt.printReviews.interrupted('k')).toHaveLength(1);
});

it('erken olumsuz yanıtta iade seçeneği yoktur, geç olumsuz yanıtı da onay anında tekrar sorgular', async () => {
  const { rt, query } = await setup();
  query.mockResolvedValue(missing);
  expect(await rt.inspectPaymentReview({ ...row, at: new Date().toISOString() }, 'first')).toBe('unknown');
  render(<InterruptedPayment rt={rt} terminalId="k" member="first" />);
  await userEvent.click(await screen.findByRole('button', { name: 'Kontrol et' }));
  const refund = await screen.findByRole('button', { name: 'Para alınmadı veya iade edildi' });
  query.mockRejectedValue(new Error('kesinti'));
  await userEvent.click(refund);
  await waitFor(() => expect(screen.getByText('Kayıt güncellenemedi.')).toBeVisible());
  expect(await rt.printReviews.interrupted('k')).toHaveLength(1);
});

it.each([false, true])('kesintide yönetici yetkisi onay anında da geçerli olmalı (%s)', async keep => {
  const { rt, query } = await setup('manager', true);
  const log = vi.spyOn(rt.log, 'add');
  await rt.snapshots.saveOps('k', 'manager', { can: { approve: true } } as never);
  render(<InterruptedPayment rt={rt} terminalId="k" member="manager" />);
  await userEvent.click(await screen.findByRole('button', { name: 'Kontrol et' }));
  expect(screen.queryByText('Para alınmadı veya iade edildi')).toBeNull();
  if (!keep) await rt.snapshots.saveOps('k', 'manager', null);
  await userEvent.click(await screen.findByRole('button', { name: 'Kaydı doğruladım' }));
  if (keep) {
    await waitFor(async () => expect(await rt.printReviews.interrupted('k')).toEqual([]));
    expect(log).toHaveBeenCalledWith('report', expect.stringContaining('op · first → manager'));
  } else {
    await waitFor(() => expect(screen.getByText('Kayıt güncellenemedi.')).toBeVisible());
    expect(await rt.printReviews.interrupted('k')).toHaveLength(1);
  }
  expect(query).not.toHaveBeenCalled();
});

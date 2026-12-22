import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import type { Ticket } from '../../../lib/pos';
import { type Method } from './paymentModel';
import { type PaymentDeps, usePayments } from './usePayments';

const cash: Method = { id: 'cash', kind: 'CASH', name: 'Nakit' };
const card: Method = { id: 'card', kind: 'CARD', name: 'Kart', terminalType: 'NONE', allowCloseWithoutIntegration: true };
const initial = {
  id: 'first', version: 5, status: 'OPEN', tableId: 'a', total: 5000, paidTotal: 0,
  lines: [{ id: 'l', name: 'Kahve', quantity: 1, total: 5000 }], payments: [],
} as unknown as Ticket;

function Pos({ deps, method }: { deps: PaymentDeps; method: Method }) {
  const p = usePayments(deps);
  return <><button onClick={() => p.quick(method)}>Öde</button>{p.layer}</>;
}

async function open(method: Method) {
  const run = vi.fn().mockResolvedValue(undefined);
  const deps = {
    api: {}, methods: [method], ops: null, staff: { name: 'Kasiyer' },
    server: initial, settings: {}, online: true, busy: false, readOnly: false, payAllowed: true,
    isDraft: () => false, run, adopt: vi.fn(), notify: vi.fn(), onFatal: () => false, onPaid: vi.fn(),
  } as unknown as PaymentDeps;
  const { rerender } = render(<Pos deps={deps} method={method} />);
  await act(async () => { fireEvent.click(screen.getByText('Öde')); });
  expect(screen.getByRole('dialog')).toBeVisible();
  expect(run).toHaveBeenCalledWith({ type: 'SET_STAGE', stage: 'PAYING' });
  run.mockClear();
  return { run, update: (patch: Partial<Ticket>, flags: Partial<PaymentDeps> = {}) =>
    rerender(<Pos method={method} deps={{ ...deps, ...flags, server: { ...initial, ...patch } }} />) };
}

describe.each([cash, card])('$name onayı', method => {
  it.each([
    ['aynı tutardaki başka masa', { id: 'other', tableId: 'b', payingAt: 'now' }, {}],
    ['kısmi tahsilat', { version: 6, paidTotal: 100 }, {}],
    ['kalem değişikliği', { version: 6 }, {}],
    ['kilit kaybı', {}, { readOnly: true }],
    ['yetki kaybı', {}, { payAllowed: false }],
    ['adisyon kapandı', { status: 'PAID' }, {}],
    ['ödeme yöntemi değişti', {}, { methods: [{ ...method, terminalType: 'CARD' }] }],
    ['yöntem kaldırıldı', {}, { methods: [] }],
  ] as [string, Partial<Ticket>, Partial<PaymentDeps>][])('%s sonrası eski onay işlem başlatamaz', async (_, patch, flags) => {
    const { run, update } = await open(method);
    update(patch, flags);
    const dialog = within(screen.getByRole('dialog'));
    const stale = dialog.queryByRole('button', { name: /Cihazda onaylandı|Ödemeyi al/ });
    if (stale) await act(async () => { fireEvent.click(stale); });
    expect(run).not.toHaveBeenCalled();
    expect(stale).toBeNull();
    expect(dialog.getByRole('alert')).toHaveTextContent(/ödeme geçmişini kontrol edin/);
    update({});
    expect(dialog.getByRole('alert')).toBeVisible();
    fireEvent.click(dialog.getByRole('button', { name: /Vazgeç/ }));
    expect(run).not.toHaveBeenCalled();
  });

  it('yalnızca masanın ödeme aşamasına geçişinde onay korunur', async () => {
    const { update } = await open(method);
    update({ version: 6, payingAt: 'now' });
    expect(screen.getByRole('button', { name: /Cihazda onaylandı|Ödemeyi al/ })).toBeEnabled();
  });
});

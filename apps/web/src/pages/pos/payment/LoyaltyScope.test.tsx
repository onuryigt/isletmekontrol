import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import type { Ticket } from '../../../lib/pos';
import { type PaymentDeps, usePayments } from './usePayments';

const method = { id: 'points', kind: 'LOYALTY' as const, name: 'Puan' };
const initial = {
  id: 'first', version: 5, status: 'OPEN', tableId: 'table', total: 5000, paidTotal: 0,
  customerLabel: 'Üye', lines: [{ id: 'l', name: 'Kahve', quantity: 1, total: 5000 }], payments: [],
} as unknown as Ticket;

function Pos({ deps }: { deps: PaymentDeps }) {
  const p = usePayments(deps);
  return <><button onClick={() => p.quick(method)}>Puan</button>{p.layer}</>;
}

async function open() {
  const run = vi.fn().mockResolvedValue(undefined);
  const loyaltyQuote = vi.fn().mockResolvedValue({
    ticketId: initial.id, remaining: 5000, canPay: true, suggestedAmount: 1000,
    program: { type: 'POINTS' }, member: { balance: 1000 },
  });
  const deps = {
    api: { loyaltyQuote }, methods: [method], ops: null, staff: { name: 'Kasiyer' },
    server: initial, settings: {}, online: true, busy: false, readOnly: false, payAllowed: true,
    isDraft: () => false, run, adopt: vi.fn(), notify: vi.fn(), onFatal: () => false, onPaid: vi.fn(),
  } as unknown as PaymentDeps;
  const { rerender } = render(<Pos deps={deps} />);
  await act(async () => { fireEvent.click(screen.getByText('Puan')); });
  expect(screen.getByRole('button', { name: /puanla öde$/ })).toBeEnabled();
  expect(run).toHaveBeenCalledWith({ type: 'SET_STAGE', stage: 'PAYING' });
  return { run, loyaltyQuote, update: (patch: Partial<Ticket>, flags: Partial<PaymentDeps> = {}) =>
    rerender(<Pos deps={{ ...deps, ...flags, server: { ...initial, ...patch } }} />) };
}

describe('Puan ödemesi açıkken gelen masa güncellemeleri', () => {
  it('masanın ödemeye geçişi kasiyerin girdiği tutarı silmez', async () => {
    const { update, loyaltyQuote } = await open();
    fireEvent.change(screen.getByLabelText('Puanla ödenecek tutar'), { target: { value: '4,25' } });
    update({ version: 6, payingAt: '2026-12-22T16:17:18Z' });
    expect(screen.getByLabelText('Puanla ödenecek tutar')).toHaveValue('4,25');
    expect(loyaltyQuote).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['başka masa', { id: 'second' }, {}],
    ['başka kasa kısmi ödeme aldı', { version: 6, paidTotal: 100 }, {}],
    ['başka müşteri', { version: 6, customerLabel: 'Diğer' }, {}],
    ['iki güncelleme', { version: 7, payingAt: '2026-12-22T16:17:18Z' }, {}],
    ['ödeme başlarken tutar değişti', { version: 6, paidTotal: 200, payingAt: '2026-12-22T16:17:18Z' }, {}],
    ['puan yöntemi kapatıldı', {}, { methods: [] }],
    ['kilit kaybı', {}, { readOnly: true }],
    ['yetki kaybı', {}, { payAllowed: false }],
  ] as [string, Partial<Ticket>, Partial<PaymentDeps>][])('%s eski onayı kapatır', async (_, patch, flags) => {
    const { update, run } = await open();
    update(patch, flags);
    expect(screen.queryByRole('dialog')).toBeNull();
    update({}, {});
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(run).toHaveBeenCalledTimes(1);
  });
});

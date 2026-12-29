import { useLayoutEffect } from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { ApiError } from '../../../api/client';
import type { Ticket } from '../../../lib/pos';
import { type PaymentDeps, usePayments } from './usePayments';

function Sale({ deps, inspect }: { deps: PaymentDeps; inspect?: () => void }) {
  useLayoutEffect(() => { inspect?.(); }, [deps, inspect]);
  const payments = usePayments(deps);
  return <><button onClick={payments.openScreen}>Ödeme</button>{payments.layer}</>;
}

const paid = {
  id: 'first', version: 5, status: 'OPEN', total: 5000, paidTotal: 1000,
  lines: [{ id: 'l', name: 'Kahve', quantity: 1, total: 5000 }],
  payments: [{ id: 'p', paymentMethodId: 'cash', kind: 'CASH', name: 'Nakit', amount: 1000, status: 'SUCCESS', createdAt: '2026-12-20T08:00:00Z' }],
} as unknown as Ticket;

function start() {
  const run = vi.fn().mockResolvedValue(paid);
  const deps = {
    api: {}, methods: [{ id: 'cash', kind: 'CASH', name: 'Nakit' }, { id: 'card', kind: 'CARD', name: 'Kart' }],
    ops: null, staff: { name: 'Kasiyer' }, server: paid, settings: {}, online: true, busy: false,
    readOnly: false, payAllowed: true, isDraft: () => false, run, adopt: vi.fn(), notify: vi.fn(), onFatal: () => false, onPaid: vi.fn(),
  } as unknown as PaymentDeps;
  const { rerender } = render(<Sale deps={deps} />);
  fireEvent.click(screen.getByText('Ödeme'));
  return { run, update: (patch: Partial<PaymentDeps>, inspect?: () => void) => rerender(<Sale inspect={inspect} deps={{ ...deps, ...patch }} />) };
}

it.each([
  ['başka adisyon', { server: { ...paid, id: 'other' } }],
  ['aynı ödeme kimliği iki kez geldi', { server: { ...paid, payments: [...paid.payments, ...paid.payments] } }],
  ['başka sürüm', { server: { ...paid, version: 6 } }],
  ['ana para birimi değişti', { currency: 'USD' }],
  ['kasiyer değişti', { cashierId: 'another' }],
  ['alınan nakit değişti', { server: { ...paid, payments: [{ ...paid.payments[0], tendered: 2000, change: 1000 }] } }],
  ['iade durumu değişti', { server: { ...paid, payments: [{ ...paid.payments[0], returnable: true }] } }],
  ['bağlantı kesildi', { online: false }],
  ['ödeme yetkisi gitti', { payAllowed: false }],
  ['adisyon devredildi', { readOnly: true }],
  ['tahsilat durumu değişti', { server: { ...paid, payments: [{ ...paid.payments[0], status: 'VOIDED' }] } }],
] as [string, Partial<PaymentDeps>][])('ödeme silme eski onayla gönderilmez (%s)', (_, patch) => {
  const { run, update } = start();
  fireEvent.click(screen.getByRole('button', { name: /ödemesini sil/ }));
  const dialog = within(screen.getByRole('dialog', { name: /Ödemeyi sil/ }));
  fireEvent.click(dialog.getByRole('radio', { name: 'Yanlış tutar' }));
  update(patch);
  update({});
  const confirm = screen.queryByRole('button', { name: 'Ödemeyi sil' });
  if (confirm) fireEvent.click(confirm);
  expect(run).not.toHaveBeenCalled();
  expect(confirm).toBeNull();
});

it('tavanı aşan bahşiş başka yönteme taşınamaz', () => {
  const { run, update } = start();
  update({
    server: { ...paid, payments: [{ ...paid.payments[0], tip: 101 }] },
    methods: [
      { id: 'cash', kind: 'CASH', name: 'Nakit' },
      { id: 'card', kind: 'CARD', name: 'Kart', allowTip: true, tipMaxPercent: 10 },
    ],
  });
  fireEvent.click(screen.getByRole('button', { name: /yöntemini düzelt/ }));
  const dialog = within(screen.getByRole('dialog', { name: /Yöntemi düzelt/ }));
  expect(dialog.getByRole('button', { name: /Kart/ })).toBeDisabled();
  expect(dialog.getByText(/En fazla bahşiş.*₺1,00/)).toBeVisible();
  expect(run).not.toHaveBeenCalled();
});

it('düzeltme açıkken hedefin bahşiş sınırı düşerse seçili yöntemle kayıt yapılamaz', () => {
  const { run, update } = start();
  const server = { ...paid, payments: [{ ...paid.payments[0], tip: 101 }] };
  const limit = (tipMaxPercent: number, inspect?: () => void) => update({ server, methods: [
    { id: 'cash', kind: 'CASH', name: 'Nakit' },
    { id: 'card', kind: 'CARD', name: 'Kart', allowTip: true, tipMaxPercent },
  ] }, inspect);
  limit(15);
  fireEvent.click(screen.getByRole('button', { name: /yöntemini düzelt/ }));
  const dialog = within(screen.getByRole('dialog', { name: /Yöntemi düzelt/ }));
  fireEvent.click(dialog.getByRole('button', { name: 'Kart' }));
  fireEvent.click(dialog.getByRole('radio', { name: 'Yanlış yöntem seçildi' }));
  const submit = () => screen.queryByRole('button', { name: 'Yöntemi düzelt' });
  expect(submit()).toBeEnabled();
  // Kapanış etkisinden önceki ilk çizimde de eski seçim gönderilememeli.
  const inspect = vi.fn(() => {
    const button = submit();
    if (button) expect(button).toBeDisabled();
  });
  limit(10, inspect);
  expect(inspect).toHaveBeenCalled();
  expect(submit()).toBeNull();
  expect(run).not.toHaveBeenCalled();
});

it('düzeltmede seçilen yöntem kaldırılınca eski hedefe kayıt gönderilemez', () => {
  const { run, update } = start();
  fireEvent.click(screen.getByRole('button', { name: /yöntemini düzelt/ }));
  const dialog = within(screen.getByRole('dialog', { name: /Yöntemi düzelt/ }));
  fireEvent.click(dialog.getByRole('button', { name: 'Kart' }));
  fireEvent.click(dialog.getByRole('radio', { name: 'Yanlış yöntem seçildi' }));
  update({ methods: [{ id: 'cash', kind: 'CASH', name: 'Nakit' }] });
  const confirm = screen.queryByRole('button', { name: 'Yöntemi düzelt' });
  if (confirm) fireEvent.click(confirm);
  expect(run).not.toHaveBeenCalled();
});

it('yönetici onayı beklenirken masa değişince önceki işlem kapatılır', async () => {
  const { run, update } = start();
  update({ currency: 'EUR' });
  run.mockRejectedValueOnce(new ApiError(403, 'Onay gerekli.', 'POS_APPROVAL_REQUIRED', {
    action: 'PAYMENT_DELETE', actionLabel: 'Ödeme silme', amount: 1000, reasons: ['PERMISSION'],
    details: [], approvers: [{ membershipId: 'manager', name: 'Yetkili' }],
  }));
  fireEvent.click(screen.getByRole('button', { name: /ödemesini sil/ }));
  const dialog = within(screen.getByRole('dialog', { name: /Ödemeyi sil/ }));
  fireEvent.click(dialog.getByRole('radio', { name: 'Yanlış tutar' }));
  fireEvent.click(dialog.getByRole('button', { name: 'Ödemeyi sil' }));
  const approval = await screen.findByRole('dialog', { name: 'Yönetici onayı' });
  expect(approval).toBeVisible();
  expect(approval).not.toHaveTextContent('₺');
  expect(approval.textContent?.match(/€/g)).toHaveLength(2);
  update({ currency: 'EUR', server: { ...paid, tableId: 'other' } });
  expect(screen.queryByRole('dialog', { name: 'Yönetici onayı' })).toBeNull();
  expect(run).toHaveBeenCalledOnce();
});

it.each([
  [/ödemesini iade et/, /Ödemeyi iade et/, 2, true],
  [/ödemesini sil/, /Ödemeyi sil/, 2, false],
  [/yöntemini düzelt/, /Yöntemi düzelt/, 1, false],
] as const)('ödeme geçmişi ve onayı aynı işletme biriminde kalır (%s)', (button, title, count, returnable) => {
  const { update } = start();
  update({ currency: 'EUR', server: { ...paid, payments: [{ ...paid.payments[0], returnable }] } });
  fireEvent.click(screen.getByRole('button', { name: button }));
  const dialog = screen.getByRole('dialog', { name: title });
  expect(dialog.textContent?.match(/€/g)).toHaveLength(count);
  expect(dialog).not.toHaveTextContent('₺');
});

it('yinelenen ödeme kimliğinde düzeltme, iade ve silme durur, yeni kayıt gelince düzelir', () => {
  const { run, update } = start();
  update({ server: { ...paid, payments: [...paid.payments, { ...paid.payments[0], returnable: true }] } });
  expect(screen.queryAllByRole('button', { name: /ödemesini sil|yöntemini düzelt|ödemesini iade et/ })).toHaveLength(0);
  expect(screen.getByRole('alert')).toHaveTextContent(/ödeme geçmişini/i);
  expect(screen.queryByRole('group', { name: 'Ödeme yöntemleri' })).toBeNull();
  update({ server: { ...paid, paidTotal: 5000, payments: [...paid.payments, ...paid.payments] } });
  expect(screen.queryByRole('button', { name: 'Adisyonu kapat' })).toBeNull();
  expect(screen.queryByText('Ödenecek tutar kalmadı.')).toBeNull();
  update({ server: { ...paid, version: 6, payments: [...paid.payments, { ...paid.payments[0], id: 'p2' }] } });
  expect(screen.getAllByRole('button', { name: /ödemesini sil/ })).toHaveLength(2);
  expect(run).not.toHaveBeenCalled();
});

it('yinelenen kimlikle doğrudan hızlı ödeme ve adisyon kapatma komutu gönderilmez', async () => {
  const run = vi.fn();
  const notify = vi.fn();
  const deps = {
    api: {}, methods: [{ id: 'cash', kind: 'CASH', name: 'Nakit' }], ops: null, staff: { name: 'Kasiyer' },
    server: { ...paid, payments: [...paid.payments, ...paid.payments] }, settings: {}, online: true, busy: false,
    readOnly: false, payAllowed: true, isDraft: () => false, run, notify, onFatal: () => false, onPaid: vi.fn(),
  } as unknown as PaymentDeps;
  function Shortcuts() {
    const actions = usePayments(deps);
    return <>
      <button onClick={() => actions.quick(deps.methods[0])}>Hızlı ödeme</button>
      <button onClick={actions.closeTicket}>Kapat</button>
      {actions.layer}
    </>;
  }
  render(<Shortcuts />);
  fireEvent.click(screen.getByText('Hızlı ödeme'));
  expect(notify).toHaveBeenCalledWith(expect.objectContaining({ severity: 'warning', text: expect.stringMatching(/ödeme geçmişini/i) }));
  fireEvent.click(screen.getByText('Kapat'));
  await vi.waitFor(() => expect(notify).toHaveBeenCalledWith(expect.objectContaining({ severity: 'error', text: expect.stringMatching(/ödeme geçmişini/i) })));
  expect(run).not.toHaveBeenCalled();
});

import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import type { Ticket } from '../../../lib/pos';
import type { Method } from './paymentModel';
import { type PaymentDeps, usePayments } from './usePayments';

const method = { id: 'points', kind: 'LOYALTY' as const, name: 'Puan' };
const initial = {
  id: 'first', version: 5, status: 'OPEN', tableId: 'table', total: 5000, paidTotal: 0,
  customerLabel: 'Üye', lines: [{ id: 'l', name: 'Kahve', quantity: 1, total: 5000 }], payments: [],
} as unknown as Ticket;

function Pos({ deps }: { deps: PaymentDeps }) {
  const p = usePayments(deps);
  return <><button onClick={() => p.quick(deps.methods[0])}>Puan</button>{p.layer}</>;
}

async function open(selected: Method = method, api = {}) {
  const run = vi.fn().mockResolvedValue(undefined);
  const loyaltyQuote = vi.fn().mockResolvedValue({
    ticketId: initial.id, remaining: 5000, canPay: true, suggestedAmount: 1000,
    program: { type: 'POINTS' }, member: { balance: 1000 },
  });
  const deps = {
    api: { loyaltyQuote, pickAccounts: async () => [], staffEligible: async () => [], ...api },
    methods: [selected], ops: null, staff: [], can: { accountsEnabled: true, unpaid: true },
    server: initial, settings: {}, online: true, busy: false, readOnly: false, payAllowed: true,
    isDraft: () => false, run, adopt: vi.fn(), notify: vi.fn(), onFatal: () => false, onPaid: vi.fn(),
  } as unknown as PaymentDeps;
  const { rerender } = render(<Pos deps={deps} />);
  await act(async () => { fireEvent.click(screen.getByText('Puan')); });
  expect(screen.getByRole('dialog')).toBeVisible();
  if (selected === method) expect(screen.getByRole('button', { name: /puanla öde$/ })).toBeEnabled();
  expect(run).toHaveBeenCalledWith({ type: 'SET_STAGE', stage: 'PAYING' });
  return { run, loyaltyQuote, notify: deps.notify, adopt: deps.adopt, onPaid: deps.onPaid, update: (patch: Partial<Ticket>, flags: Partial<PaymentDeps> = {}) =>
    rerender(<Pos deps={{ ...deps, ...flags, server: { ...initial, ...patch } }} />) };
}

it('yöntem kuralı: puan ödemesi hazır notla ilerler, devam etmek tek başına tahsilat başlatmaz', async () => {
  const { run, loyaltyQuote } = await open({ ...method, askConfirm: true, noteMode: 'REQUIRED', notePresets: ['İkram kartı'] });
  const next = screen.getByRole('button', { name: 'Devam et' });
  expect(next).toBeDisabled();
  expect(loyaltyQuote).not.toHaveBeenCalled();
  let finish!: (value: unknown) => void;
  loyaltyQuote.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  fireEvent.click(screen.getByRole('button', { name: 'İkram kartı' }));
  fireEvent.click(next);
  const button = await screen.findByRole('button', { name: /puanla öde$/ });
  expect(loyaltyQuote).toHaveBeenCalledTimes(1);
  expect(button).toBeDisabled();
  fireEvent.click(button);
  expect(run.mock.calls.some(([cmd]) => cmd.type === 'PAY')).toBe(false);
  await act(async () => finish({
    ticketId: initial.id, remaining: 5000, canPay: true, suggestedAmount: 1000,
    program: { type: 'POINTS' }, member: { balance: 1000 },
  }));
  expect(button).toBeEnabled();
  expect(run.mock.calls.some(([cmd]) => cmd.type === 'PAY')).toBe(false);
  run.mockResolvedValue({ ...initial, paidTotal: 1000 });
  await act(async () => { fireEvent.click(button); });
  expect(run.mock.calls.filter(([cmd]) => cmd.type === 'PAY')).toEqual([
    [expect.objectContaining({ type: 'PAY', amount: 1000, note: 'İkram kartı' })],
  ]);
});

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

describe.each<Method>([
  { id: 'account', name: 'Cari hesap', kind: 'ACCOUNT' },
  { id: 'unpaid', name: 'Ödenmez', kind: 'UNPAID' },
  { id: 'staff', name: 'Personel puanı', kind: 'STAFF_POINTS' },
])('$name açıkken masa değişikliği', selected => {
  it('aynı tutardaki başka adisyona işlemi taşımaz', async () => {
    const { update, run } = await open(selected);
    update({ id: 'second' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(run).toHaveBeenCalledTimes(1);
  });
  it('ödeme aşamasını korur, başka kasa tahsilat alınca kapatır', async () => {
    const { update, run } = await open(selected);
    update({ version: 6, payingAt: 'now' });
    expect(screen.getByRole('dialog')).toBeVisible();
    update({ version: 7, payingAt: 'now', paidTotal: 100 });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(run).toHaveBeenCalledTimes(1);
  });
});

it.each(['masa değişti', 'farklı adisyon', 'farklı istek', 'geçerli'] as const)('personel QR onayı · %s', async scenario => {
  vi.useFakeTimers();
  try {
    let resolve!: (value: unknown) => void;
    const status = vi.fn(() => new Promise(done => { resolve = done; }));
    const complete = vi.fn().mockResolvedValue({ ticket: initial });
    const { update } = await open({ id: 'staff', name: 'Personel puanı', kind: 'STAFF_POINTS' }, {
      staffEligible: async () => [{ lineId: 'l', unpaidQuantity: 1, points: 10, eligible: true }],
      staffPurchase: async () => ({ id: 'request' }),
      staffPurchaseStatus: status,
      completeStaffPurchase: complete,
    });
    fireEvent.click(screen.getByRole('button', { name: 'QR ile' }));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'QR oluştur' })); });
    await act(async () => { await vi.advanceTimersByTimeAsync(2100); });
    expect(status).toHaveBeenCalledTimes(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
    expect(status).toHaveBeenCalledTimes(1);
    if (scenario === 'masa değişti') update({ id: 'second' });
    await act(async () => resolve({
      status: 'CONFIRMED', ticketId: scenario === 'farklı adisyon' ? 'other' : initial.id,
      id: scenario === 'farklı istek' ? 'other' : 'request',
    }));
    await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
    expect(complete).toHaveBeenCalledTimes(scenario === 'geçerli' ? 1 : 0);
  } finally {
    vi.useRealTimers();
  }
});

it.each([
  ['geç onay', {}, {}, 'partial'],
  ['yanlış yanıt', {}, { id: 'wrong' }, 'warn'],
  ['başka masa', { id: 'second' }, {}, 'warn'],
  ['yeniden açılan adisyon', { version: 9 }, { status: 'PAID', paidTotal: 5000 }, 'warn'],
  ['güncel kapanış', {}, { status: 'PAID', paidTotal: 5000 }, 'paid'],
  ['eski kısmi ödeme', { version: 9 }, { paidTotal: 1000 }, 'warn'],
  ['sürümü eksik kapanış', {}, { version: undefined, status: 'PAID', paidTotal: 5000 }, 'warn'],
  ['aynı sürümde doğrulanan kısmi ödeme', { version: 8, paidTotal: 1000 }, { paidTotal: 1000 }, 'partial'],
  ['aynı sürümde farklı tahsilat', { version: 8, paidTotal: 1000 }, { paidTotal: 2000 }, 'warn'],
  ['aynı sürümde farklı toplam', { version: 8, total: 5500 }, {}, 'warn'],
  ['aynı sürümde çelişen kapanış', { version: 8 }, { status: 'PAID', paidTotal: 5000 }, 'warn'],
] as [string, Partial<Ticket>, Partial<Ticket>, 'paid' | 'partial' | 'warn'][])('puan tamamlama beklerken %s', async (_, current, response, outcome) => {
  vi.useFakeTimers();
  try {
    let finish!: (r: unknown) => void;
    const complete = vi.fn(() => new Promise(resolve => { finish = resolve; }));
    const { update, notify, adopt, onPaid } = await open({ id: 'staff', name: 'Personel puanı', kind: 'STAFF_POINTS' }, {
      staffEligible: async () => [{ lineId: 'l', unpaidQuantity: 1, points: 10, eligible: true }],
      staffPurchase: async () => ({ id: 'qr' }),
      staffPurchaseStatus: async () => ({ id: 'qr', status: 'CONFIRMED', ticketId: initial.id }),
      completeStaffPurchase: complete,
    });
    fireEvent.click(screen.getByRole('button', { name: 'QR ile' }));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'QR oluştur' })); });
    await act(async () => { await vi.advanceTimersByTimeAsync(2100); });
    expect(complete).toHaveBeenCalledOnce();
    update({ version: 7, ...current });
    expect(screen.getByRole('dialog')).toBeVisible();
    await act(async () => { finish({ ticket: { ...initial, version: 8, ...response } }); });
    expect(complete).toHaveBeenCalledOnce();
    expect(onPaid).toHaveBeenCalledTimes(outcome === 'paid' ? 1 : 0);
    expect(adopt).toHaveBeenCalledTimes(outcome === 'warn' ? 0 : 1);
    if (outcome === 'partial') {
      expect(notify).toHaveBeenCalledWith(expect.objectContaining({ severity: 'success' }));
    } else if (outcome === 'warn') {
      expect(notify).toHaveBeenCalledWith(expect.objectContaining({ severity: 'warning', text: expect.stringContaining('ödeme geçmişini') }));
      expect(notify).not.toHaveBeenCalledWith(expect.objectContaining({ severity: 'success' }));
    }
  } finally { vi.useRealTimers(); }
});

it('QR tamamlama isteği yolda kaybolursa durum hâlâ onaylıyken yeniden gönderir, sonuç gelince bir kez işler', async () => {
  vi.useFakeTimers();
  try {
    const approved = { id: 'qr', status: 'CONFIRMED', ticketId: initial.id };
    const status = vi.fn().mockResolvedValue(approved);
    const complete = vi.fn().mockRejectedValue(new TypeError('offline'));
    const { update, notify, adopt } = await open({ id: 'staff', name: 'Personel puanı', kind: 'STAFF_POINTS' }, {
      staffEligible: async () => [{ lineId: 'l', unpaidQuantity: 1, points: 10, eligible: true }],
      staffPurchase: async () => ({ id: 'qr' }),
      staffPurchaseStatus: status, completeStaffPurchase: complete,
    });
    fireEvent.click(screen.getByRole('button', { name: 'QR ile' }));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'QR oluştur' })); });
    await act(async () => { await vi.advanceTimersByTimeAsync(2100); });
    update({ version: 7 });
    await act(async () => { await vi.advanceTimersByTimeAsync(2100); });
    expect(screen.getByRole('button', { name: /iptal et/ })).toBeDisabled();
    expect(adopt).not.toHaveBeenCalled();
    // İstek sunucuya hiç ulaşmamış olabilir: aynı alım yeniden gönderilir (sunucu aynı alımı bir kez öder).
    expect(complete).toHaveBeenCalledTimes(2);
    expect(complete.mock.calls.every(([id]) => id === 'qr')).toBe(true);
    status.mockResolvedValue({ ...approved, status: 'COMPLETED', ticket: { ...initial, version: 8 } });
    await act(async () => { await vi.advanceTimersByTimeAsync(2100); });
    expect(complete).toHaveBeenCalledTimes(2);
    expect(adopt).toHaveBeenCalledOnce();
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ severity: 'success' }));
  } finally { vi.useRealTimers(); }
});

it('QR tamamlama ikinci gönderimde ulaşırsa pencere kapanır; yanıt beklerken üst üste gönderilmez', async () => {
  vi.useFakeTimers();
  try {
    let finish!: (r: unknown) => void;
    const complete = vi.fn().mockRejectedValueOnce(new TypeError('offline'))
      .mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    const { adopt, notify } = await open({ id: 'staff', name: 'Personel puanı', kind: 'STAFF_POINTS' }, {
      staffEligible: async () => [{ lineId: 'l', unpaidQuantity: 1, points: 10, eligible: true }],
      staffPurchase: async () => ({ id: 'qr' }),
      staffPurchaseStatus: async () => ({ id: 'qr', status: 'CONFIRMED', ticketId: initial.id }), completeStaffPurchase: complete,
    });
    fireEvent.click(screen.getByRole('button', { name: 'QR ile' }));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'QR oluştur' })); });
    await act(async () => { await vi.advanceTimersByTimeAsync(10_500); });
    expect(complete).toHaveBeenCalledTimes(2);
    expect(screen.getByRole('alert')).toHaveTextContent(/Yeniden tahsil etmeyin/);
    await act(async () => { finish({ ticket: { ...initial, version: 8 } }); });
    expect(adopt).toHaveBeenCalledOnce();
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ severity: 'success' }));
    await act(async () => { await vi.advanceTimersByTimeAsync(6000); });
    expect(complete).toHaveBeenCalledTimes(2);
  } finally { vi.useRealTimers(); }
});

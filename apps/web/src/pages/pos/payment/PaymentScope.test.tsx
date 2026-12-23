import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { ApiError } from '../../../api/client';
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
  return { run, notify: deps.notify, update: (patch: Partial<Ticket>, flags: Partial<PaymentDeps> = {}) =>
    rerender(<Pos method={method} deps={{ ...deps, ...flags, server: { ...initial, ...patch } }} />) };
}

describe.each([cash, card])('$name onayı', method => {
  it.each([
    ['aynı tutardaki başka masa', { id: 'other', tableId: 'b', payingAt: 'now' }, {}],
    ['kısmi tahsilat', { version: 6, paidTotal: 100 }, {}],
    ['aynı tutarda farklı ürün', { lines: [{ ...initial.lines[0], name: 'Çay' }] }, {}],
    ['aynı tutarda farklı adet', { lines: [{ ...initial.lines[0], quantity: 2 }] }, {}],
    ['satır tutarı değişti', { lines: [{ ...initial.lines[0], total: 2500 }] }, {}],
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
    expect(dialog.getByRole('alert')).toHaveTextContent(method === card ? /Kartı yeniden çekmeyin/ : /ödeme geçmişini kontrol edin/);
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

async function reconnect(method: Method, patch: Partial<Ticket> = {}, flags: Partial<PaymentDeps> = {}, source: Ticket = initial) {
  const run = vi.fn();
  const runPay = vi.fn().mockResolvedValue({ ticket: { ...initial, ...patch, status: 'PAID' }, queued: true });
  const ticket = { ...source, payingAt: 'now' };
  const synced = { ...ticket, version: 9, ...patch };
  const getTicket = vi.fn().mockResolvedValue(synced);
  const queue = { active: true, allowCash: true, cardLater: true };
  const deps = {
    api: { getTicket }, methods: [method], ops: null, staff: [], server: ticket, view: ticket, queue, settings: {},
    online: false, busy: false, readOnly: false, payAllowed: true, isDraft: () => false,
    runPay, run, adopt: vi.fn(), notify: vi.fn(), onFatal: () => false, onPaid: vi.fn(),
  } as unknown as PaymentDeps;
  const { rerender } = render(<Pos deps={deps} method={method} />);
  await act(async () => { fireEvent.click(screen.getByText('Öde')); });
  rerender(<Pos method={method} deps={{ ...deps, online: true, view: synced, server: synced, resolveTicket: flags.resolveTicket }} />);
  await act(async () => {
    rerender(<Pos method={method} deps={{ ...deps, server: synced, view: null,
      online: true, queue: { ...queue, active: false }, ...flags }} />);
  });
  return { run, runPay, getTicket, notify: deps.notify };
}

describe('Kuyruk boşalınca ödeme onayı', () => {
  it('kesintide çekilmiş kartı otomatik çekmeden yalnız açık onayla eşleme kuyruğuna yazar', async () => {
    const { runPay, run } = await reconnect(card);
    expect(screen.getByText(/Kartı yeniden çekmeyin/)).toBeVisible();
    expect(runPay).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Cihaz kaydını doğruladım/ })); });
    expect(run).not.toHaveBeenCalled();
    expect(runPay).toHaveBeenCalledOnce();
    expect(runPay).toHaveBeenCalledWith(expect.objectContaining({ matchLater: true, amount: 5000, expectedRemaining: 5000 }),
      expect.objectContaining({ queue: true }));
  });

  it.each(['first', 'real'])('güvenilir kimlik ve aynı bakiye ile nakit açık kalır (%s)', async id => {
    const { runPay } = await reconnect(cash, { id }, { resolveTicket: key => key === 'first' ? id : key });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Ödemeyi al/ })); });
    expect(runPay).toHaveBeenCalledWith(expect.objectContaining({ amount: 5000 }), expect.objectContaining({ queue: false }));
  });

  it('kalan değiştiğinde eski tutarı almaz, güncel tutarı ayrıca onaylatır', async () => {
    const { runPay } = await reconnect(cash, { paidTotal: 2000 });
    fireEvent.click(screen.getByRole('button', { name: 'Güncel tutarla devam et' }));
    expect(runPay).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Ödemeyi al/ })); });
    expect(runPay).toHaveBeenCalledWith(expect.objectContaining({ amount: 3000 }), expect.objectContaining({ queue: false }));
  });

  it.each([
    ['kalem', { lines: [{ ...initial.lines[0], id: 'other' }] }, {}],
    ['başka adisyon', { id: 'other' }, {}],
    ['başka masa', { tableId: 'other' }, {}],
    ['müşteri', { customerLabel: 'Farklı' }, {}],
    ['yöntem', {}, { methods: [{ ...cash, terminalType: 'CARD' }] }],
    ['yetki', {}, { payAllowed: false }],
  ] as [string, Partial<Ticket>, Partial<PaymentDeps>][])('%s değişince yeni onay sunulmaz', async (_, patch, flags) => {
    const { runPay } = await reconnect(cash, patch, flags);
    expect(screen.queryByRole('button', { name: /Ödemeyi al|Güncel tutarla/ })).toBeNull();
    expect(runPay).not.toHaveBeenCalled();
  });
});

it('hızlı satıştaki yerel adisyonun eşleştiği sunucu kaydını kontrol eder', async () => {
  const { getTicket, runPay } = await reconnect(card, { id: 'server' }, {
    resolveTicket: id => id === initial.id ? 'server' : id,
  }, { ...initial, tableId: null });
  expect(getTicket).toHaveBeenCalledWith('server');
  expect(screen.getByRole('button', { name: /Cihaz kaydını doğruladım/ })).toBeEnabled();
  expect(runPay).not.toHaveBeenCalled();
});

it('kart eşlemesi dönüşte kapalıysa kayıt göndermez', async () => {
  const { runPay } = await reconnect(card, {}, { queue: { active: false, cardLater: false, allowCash: true } });
  expect(screen.queryByRole('button', { name: /Cihaz kaydını doğruladım/ })).toBeNull();
  expect(screen.getByText(/Kartı yeniden çekmeyin/)).toBeVisible();
  expect(runPay).not.toHaveBeenCalled();
});

it.each(['kapalı', 'kesinti'])('kart doğrulanmadan önce güncel adisyon denetlenir · %s', async durum => {
  const getTicket = durum === 'kapalı' ? vi.fn().mockResolvedValue({ ...initial, status: 'PAID', version: 10 })
    : vi.fn().mockRejectedValue(new TypeError('offline'));
  const { runPay } = await reconnect(card, {}, { api: { getTicket } as unknown as PaymentDeps['api'] });
  expect(getTicket).toHaveBeenCalledOnce();
  expect(screen.queryByRole('button', { name: /Cihaz kaydını doğruladım/ })).toBeNull();
  expect(screen.getByText(/Kartı yeniden çekmeyin/)).toBeVisible();
  expect(runPay).not.toHaveBeenCalled();
});

it('sonucu bilinmeyen tahsilatı tekrar göndermez, sunucu uyarısını gösterir', async () => {
  const { runPay, notify } = await reconnect(cash);
  const text = 'Yeniden tahsil etmeyin. Ödeme geçmişini kontrol edin.';
  runPay.mockRejectedValueOnce(new ApiError(0, text, 'POS_PAY_UNKNOWN'));
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Ödemeyi al/ })); });
  expect(notify).toHaveBeenCalledWith({ severity: 'warning', text });
  expect(runPay).toHaveBeenCalledOnce();
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
});

it('salt okunur hale gelen adisyondan vazgeçmek masa aşamasını değiştirmez', async () => {
  const { update, run } = await open(cash);
  update({ version: 6, payingAt: 'now' }, { readOnly: true });
  fireEvent.click(screen.getByRole('button', { name: /Vazgeç/ }));
  expect(run).not.toHaveBeenCalled();
});

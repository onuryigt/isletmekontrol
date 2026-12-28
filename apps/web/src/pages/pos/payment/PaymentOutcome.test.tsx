import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { ApiError } from '../../../api/client';
import type { Ticket } from '../../../lib/pos';
import type { Method } from './paymentModel';
import { type PaymentDeps, usePayments } from './usePayments';

const initial = {
  id: 'first', version: 5, status: 'OPEN', tableId: 'table', payingAt: 'now', total: 5000, paidTotal: 0, customerLabel: 'Üye',
  lines: [{ id: 'l', name: 'Kahve', quantity: 1, total: 5000 }], payments: [],
} as unknown as Ticket;
const M: Record<string, Method> = {
  unpaid: { id: 'unpaid', kind: 'UNPAID', name: 'Ödenmez' } as Method,
  points: { id: 'points', kind: 'LOYALTY', name: 'Puan' } as Method,
  later: { id: 'card', kind: 'CARD', name: 'Kart', terminalType: 'NONE', allowCloseWithoutIntegration: true } as Method,
  cash: { id: 'cash', kind: 'CASH', name: 'Nakit' } as Method,
};
function Pos({ deps }: { deps: PaymentDeps }) {
  const p = usePayments(deps);
  return <><button onClick={() => p.quick(deps.methods[0])}>Öde</button><button onClick={() => p.openScreen()}>Ekran</button><button onClick={p.closeTicket}>Kapatmayı onayla</button>{p.layer}</>;
}
function setup(m: Method, api = {}, ticket = initial, extra: Partial<PaymentDeps> = {}) {
  const run = vi.fn(), notify = vi.fn(), onPaid = vi.fn();
  const deps = {
    api: { approvers: async () => [{ membershipId: 'mgr', name: 'Mine' }], ...api }, methods: [m], ops: null, staff: [], can: { accountsEnabled: true, unpaid: true },
    server: ticket, settings: {}, online: true, busy: false, readOnly: false, payAllowed: true,
    isDraft: () => false, run, adopt: vi.fn(), notify, onFatal: () => false, onPaid, ...extra,
  } as unknown as PaymentDeps;
  const { rerender } = render(<Pos deps={deps} />);
  return { run, notify, onPaid, deps, update: (patch: Partial<Ticket>, flags: Partial<PaymentDeps> = {}) => rerender(<Pos deps={{ ...deps, ...flags, server: { ...ticket, ...patch } }} />) };
}
const texts = () => [...document.querySelectorAll('[role=dialog],[role=alert]')].map(e => e.textContent?.slice(0, 220));

describe('ödeme sonucu ve pencere kapanışı', () => {
  it('ödenmez: ödeme yoldayken adisyon değişir, sonuç hatası görünür kalmalı', async () => {
    const { run, notify, update } = setup(M.unpaid);
    let fail!: (e: unknown) => void;
    run.mockImplementation(() => new Promise((_, r) => { fail = r; }));
    fireEvent.click(screen.getByText('Öde'));
    const d = within(screen.getByRole('dialog'));
    fireEvent.click(d.getByRole('radio',{name:'Personel yemeği'}));
    await act(async () => { fireEvent.click(d.getByRole('button',{name:/^Ödenmez yaz/})); });
    expect(run).toHaveBeenCalledTimes(1);
    update({ version: 6, paidTotal: 1000 });
    await act(async () => { fail(new ApiError(409, 'Ödemenin sonucu bilinmiyor. Yeniden tahsil etmeyin.', 'POS_PAY_UNKNOWN')); });
    console.log('R1', texts(), notify.mock.calls);
    expect(document.body.textContent + JSON.stringify(notify.mock.calls)).toMatch(/sonucu bilinmiyor|kontrol edin/);
  });

  it('ödenmez: yönetici onayı açıkken kalan değişir; PIN sonrası ödeme gitmemeli ve neden söylenmeli', async () => {
    const { run, notify, update } = setup(M.unpaid);
    run.mockRejectedValue(new ApiError(403, 'Onay gerekli', 'POS_APPROVAL_REQUIRED', { action: 'UNPAID', reasons: ['PERMISSION'] }));
    fireEvent.click(screen.getByText('Öde'));
    const d = within(screen.getByRole('dialog'));
    fireEvent.click(d.getByRole('radio',{name:'Personel yemeği'}));
    await act(async () => { fireEvent.click(d.getByRole('button',{name:/^Ödenmez yaz/})); });
    await waitFor(() => expect(document.querySelectorAll('[role=dialog]').length).toBeGreaterThan(0));
    run.mockClear();
    update({ version: 6, paidTotal: 1000 });
    await act(async () => { await Promise.resolve(); });
    console.log('R2 değişince', texts());
    const mine = screen.queryAllByText('Mine')[0];
    if (mine) await act(async () => { fireEvent.click(mine); });
    for (const n of ['1', '2', '3', '4']) { const b = screen.queryAllByRole('button', { name: n })[0]; if (b) await act(async () => { fireEvent.click(b); }); }
    const pin = document.querySelector('input[type=password],input[autocomplete=one-time-code]');
    if (pin) fireEvent.change(pin, { target: { value: '1234' } });
    const ok = screen.queryAllByRole('button').find(b => /onayla/i.test(b.textContent ?? ''));
    if (ok) await act(async () => { fireEvent.click(ok); });
    await act(async () => { await new Promise(r => setTimeout(r, 50)); });
    console.log('R2 sonra run', JSON.stringify(run.mock.calls), texts(), notify.mock.calls);
    expect(run).not.toHaveBeenCalled();
    expect(document.body.textContent + JSON.stringify(notify.mock.calls)).toMatch(/kontrol edin|değişti/);
  });

  it('kişiye göre bölmede başka kişinin ödülü seçilememeli', async () => {
    const lines = [{ id: 'a', name: 'Kahve', quantity: 1, total: 3000 }, { id: 'b', name: 'Çay', quantity: 1, total: 2000 }];
    const quote = { ticketId: 'first', remaining: 5000, canPay: true, suggestedAmount: 2000, program: { type: 'POINTS' }, member: { balance: 1000 },
      rewards: [{ lineId: 'b', name: 'Çay', amount: 2000, cost: 10 }, { lineId: 'a', name: 'Kahve', amount: 3000, cost: 10 }] };
    setup(M.points, { loyaltyQuote: async () => quote }, { ...initial, lines, split: { mode: 'ITEMS', groups: [
      { label: 'Kişi 1', lines: [{ lineId: 'a', quantity: 1 }], amount: 3000, paid: false }, { label: 'Kişi 2', lines: [{ lineId: 'b', quantity: 1 }], amount: 2000, paid: false }] } } as unknown as Ticket);
    await act(async () => { fireEvent.click(screen.getByText('Ekran')); });
    const tab = screen.queryByText('Kişilere böl'); if (tab) fireEvent.click(tab);
    fireEvent.click(screen.getByLabelText('Kişi 1 payını seç'));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Puan ile öde' })); });
    await act(async () => { await Promise.resolve(); });
    const cay = screen.getByRole('button', { name: /Çay · 10 puan/ });
    console.log('R3 Çay', cay.getAttribute('aria-pressed'), (cay as HTMLButtonElement).disabled);
    expect(cay).toBeDisabled();
  });

  it('kesikte "kart çekildi, sonra eşle" açıkken bağlantı gelir: uyarı kartı yeniden çekmeyin demeli', async () => {
    const view = { ...initial, version: 5 };
    const getTicket = vi.fn().mockResolvedValue({ ...initial, version: 6 });
    const { update } = setup(M.later, { getTicket }, initial, { online: false, runPay: vi.fn(), view, queue: { active: true, allowCash: true, cardLater: true } } as Partial<PaymentDeps>);
    await act(async () => { fireEvent.click(screen.getByText('Öde')); });
    expect(screen.getByRole('button', { name: /Kart çekildi/ })).toBeVisible();
    // Kesikte eklenen ürün sunucuya gitti: sürüm ilerledi, tutar aynı.
    await act(async () => {
      update({ version: 6 }, { online: true, runPay: vi.fn(), view: null, queue: { active: false, allowCash: true, cardLater: true } });
    });
    expect(getTicket).toHaveBeenCalledWith(initial.id);
    expect(screen.queryByRole('button', { name: /Kart çekildi/ })).toBeNull();
    expect(screen.getByRole('button', { name: /Cihaz kaydını doğruladım/ })).toBeEnabled();
    expect(document.body.textContent).toMatch(/yeniden çekmeyin/);
  });

  it('süresi geçen nakit penceresi kapatılınca aynı masa ödeme aşamasında kalmamalı', async () => {
    const { run, update } = setup(M.cash);
    run.mockResolvedValue(undefined);
    await act(async () => { fireEvent.click(screen.getByText('Öde')); });
    update({ version: 7 });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Vazgeç/ })); });
    expect(run).toHaveBeenCalledWith(expect.objectContaining({ type: 'SET_STAGE', stage: 'ORDERING' }));
  });
});

it('geç ödeme kasa farkına yazılmışsa sunucu uyarısını ekranda tutar', async () => {
  const message = 'Bu nakit kasa farkına yazılmış. Ödemeyi yeniden girmeyin.';
  const { run, notify, onPaid } = setup(M.cash);
  run.mockRejectedValue(new ApiError(409, message, 'POS_PAYMENT_ABANDONED'));
  await act(async () => { fireEvent.click(screen.getByText('Öde')); });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Ödemeyi al/i })); });
  expect(notify).toHaveBeenCalledWith(expect.objectContaining({ text: message, sticky: true }));
  expect(onPaid).not.toHaveBeenCalled();
});

describe('kasa yanıt beklerken açık adisyon değişirse', () => {
  it.each([
    ['başka masa', { id: 'other' }, false],
    ['yeniden açılan hesap', { version: 7 }, false],
    ['çelişen kapanış', { version: 6 }, false],
    ['güncel kapanış', {}, true],
  ] as [string, Partial<Ticket>, boolean][])('elle kapatma · %s', async (_, change, current) => {
    const paid = { ...initial, paidTotal: initial.total };
    const { run, notify, update, onPaid } = setup(M.cash, {}, paid);
    let finish!: (t: Ticket) => void;
    run.mockImplementation(() => new Promise<Ticket>(resolve => { finish = resolve; }));
    fireEvent.click(screen.getByText('Kapatmayı onayla'));
    expect(run).toHaveBeenCalledWith({ type: 'CLOSE' });
    update(change);
    await act(async () => finish({ ...paid, status: 'PAID', version: 6 }));
    expect(onPaid).toHaveBeenCalledTimes(current ? 1 : 0);
    if (!current) expect(notify).toHaveBeenCalledWith(expect.objectContaining({ severity: 'warning' }));
    expect(run).toHaveBeenCalledOnce();
  });

  it.each(['PAID', 'OPEN'] as const)('gecikmiş nakit yanıtı (%s) eski hesabı kapatmaz ve eski kalanı göstermez', async status => {
    const { run, update, notify, onPaid } = setup(M.cash);
    let finish!: (t: Ticket) => void;
    run.mockImplementation(() => new Promise<Ticket>(resolve => { finish = resolve; }));
    await act(async () => { fireEvent.click(screen.getByText('Öde')); });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Ödemeyi al/i })); });
    expect(run).toHaveBeenCalledWith(expect.objectContaining({ type: 'PAY' }));
    update({ version: 7, total: 7000, paidTotal: 5000 });
    await act(async () => finish({ ...initial, version: 6, status, paidTotal: 5000 }));
    expect(onPaid).not.toHaveBeenCalled();
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ severity: 'warning' }));
    expect(notify).not.toHaveBeenCalledWith(expect.objectContaining({ severity: 'success' }));
    expect(run).toHaveBeenCalledOnce();
  });
});

describe('ödeme aşamasından vazgeçme', () => {
  const table = { ...initial, payingAt: null, billRequestedAt: null };
  const paying = { ...table, version: 6, payingAt: '12:10', billRequestedAt: '12:10' };
  it.each([
    [null, 'ORDERING'],
    ['12:00', 'BILL'],
  ] as const)('önceki hesap isteğini korur (%s)', async (billRequestedAt, stage) => {
    const { run, update } = setup(M.cash, {}, { ...table, billRequestedAt });
    const result = { ...paying, billRequestedAt: billRequestedAt ?? paying.payingAt };
    run.mockResolvedValue(result);
    await act(async () => { fireEvent.click(screen.getByText('Öde')); });
    update(result);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Vazgeç/ })); });
    expect(run.mock.calls.map(([cmd]) => cmd.stage)).toEqual(['PAYING', stage]);
  });

  it.each([true, false])('bağlantı döndüğünde yalnız bir kez geri alır, kesintide kapatma %s', async offlineClose => {
    const { run, update } = setup(M.cash, {}, table);
    run.mockResolvedValue(paying);
    await act(async () => { fireEvent.click(screen.getByText('Öde')); });
    update(paying);
    update(paying, { online: false });
    if (!offlineClose) update(paying);
    fireEvent.click(screen.getByRole('button', { name: /Vazgeç/ }));
    if (offlineClose) expect(run).toHaveBeenCalledTimes(1);
    update(paying);
    update(paying);
    expect(run.mock.calls.map(([cmd]) => cmd.stage)).toEqual(['PAYING', 'ORDERING']);
  });

  it.each([['12:10', 'ORDERING'], ['12:00', 'BILL']])('yenileme sonrası hesap zamanı %s', async (billRequestedAt, expected) => {
    const { run } = setup(M.cash, {}, { ...paying, billRequestedAt });
    run.mockResolvedValue(table);
    fireEvent.click(screen.getByText('Öde'));
    fireEvent.click(screen.getByRole('button', { name: /Vazgeç/ }));
    expect(run.mock.calls.map(([cmd]) => cmd.stage)).toEqual([expected]);
  });

  it.each(['aynı masa', 'başka adisyon', 'yetki kaybı', 'kasiyer değişimi'])('geciken yanıtta %s', async mode => {
    const { run, update } = setup(M.cash, {}, table);
    let finish!: (ticket: Ticket) => void;
    run.mockReturnValueOnce(new Promise<Ticket>(resolve => { finish = resolve; })).mockResolvedValue(table);
    fireEvent.click(screen.getByText('Öde'));
    fireEvent.click(screen.getByRole('button', { name: /Vazgeç/ }));
    expect(run).toHaveBeenCalledTimes(1);
    update(mode === 'başka adisyon' ? { ...paying, id: 'other' } : paying, { payAllowed: mode !== 'yetki kaybı', cashierId: mode === 'kasiyer değişimi' ? 'other' : undefined });
    await act(async () => finish(paying));
    expect(run.mock.calls.map(([cmd]) => cmd.stage)).toEqual(mode === 'aynı masa' ? ['PAYING', 'ORDERING'] : ['PAYING']);
  });

  it('ilk pencere kapanıp yeniden açılmışsa geç yanıt ikinci pencereyi kapatmaz', async () => {
    const { run, update } = setup(M.cash, {}, table);
    let finish!: (ticket: Ticket) => void;
    run.mockReturnValueOnce(new Promise<Ticket>(resolve => { finish = resolve; })).mockResolvedValue(table);
    fireEvent.click(screen.getByText('Öde'));
    fireEvent.click(screen.getByRole('button', { name: /Vazgeç/ }));
    fireEvent.click(screen.getByText('Öde'));
    update(paying);
    await act(async () => finish(paying));
    expect(run).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: /Vazgeç/ }));
    expect(run.mock.calls.map(([cmd]) => cmd.stage)).toEqual(['PAYING', 'ORDERING']);
  });
});

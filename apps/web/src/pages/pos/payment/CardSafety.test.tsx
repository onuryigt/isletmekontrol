import { OfflineProvider } from '../offline/OfflineContext';
import { OfflineRuntime } from '../offline/runtime';
import { useTicket } from '../useTicket';
import { ThemeProvider } from '@mui/material';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Ticket } from '../../../lib/pos';
import { makeTheme } from '../../../theme';
import type { PosApi } from '../posApi';
import { PendingPayments } from './PendingPayments';
import { TerminalWait } from './TerminalWait';
import { type PaymentDeps, usePayments } from './usePayments';

const theme = makeTheme('dark');
const payment = {
  id: 'p', name: 'Eski banka', kind: 'CARD', status: 'PENDING', mode: 'FULL', paymentMethodId: 'bank', amount: 6000, tip: 0, source: 'TERMINAL',
  createdAt: '2026-10-01T12:00:00Z', takenByName: 'Kasiyer',
};
const pending = {
  id: 't', number: 4, version: 1, status: 'OPEN', total: 6000, remaining: 0, pendingTotal: 6000, paidTotal: 0,
  lines: [{ id: 'l', name: 'Tost', total: 6000, unitPrice: 6000, quantity: 1 }], payments: [payment],
} as unknown as Ticket;
const failed = {
  ...pending, remaining: 6000, pendingTotal: 0, version: 2,
  payments: [{ ...pending.payments[0], status: 'FAILED' as const, failureMessage: 'Banka reddetti.' }],
};
afterEach(() => { vi.useRealTimers(); sessionStorage.clear(); });

describe('Kart güvenliği · sahte cihaz', () => {
  it.each(['NONE','CARD','CASH'] as const)('ayrı cihazda tahsilat hızlı tuşta bile açık onay ister (%s)', async terminalType => {
    const method = { id:'bank', name:'Banka', kind:'CARD' as const, terminalType, fastPayment:true, allowCloseWithoutIntegration:true, terminalAvailable:terminalType !== 'CARD' };
    const run = vi.fn().mockResolvedValue({ ...failed, status:'PAID', paidTotal:6000, remaining:0,
      payments:[{...payment, id:'external', status:'SUCCESS', source:'MANUAL'}] });
    const deps = {
      api: {}, methods:[method], ops:null, staff:{name:'Kasiyer'}, server:failed, settings:{confirmPayment:false},
      online:true, busy:false, readOnly:false, payAllowed:true, isDraft:()=>false,
      run, adopt:vi.fn(), notify:vi.fn(), onFatal:()=>false, onPaid:vi.fn(), onReopened:vi.fn(),
    } as unknown as PaymentDeps;
    function App() {
      const p = usePayments(deps);
      return <><button onClick={()=>p.quick(method,true)}>Kart</button>{p.layer}</>;
    }
    render(<ThemeProvider theme={theme}><App /></ThemeProvider>);
    fireEvent.click(screen.getByText('Kart'));
    expect(await screen.findByText(/Bu kasa karttan para çekmez/)).toBeInTheDocument();
    expect(run).not.toHaveBeenCalled();
    expect(screen.queryByText('Terminale gönder')).toBeNull();
    await act(async()=>{fireEvent.click(screen.getByRole('button',{name:/Cihazda onaylandı, kaydet/}));});
    expect(run).toHaveBeenCalledWith(expect.objectContaining({type:'PAY',amount:6000,externalCardConfirmed:true}));
  });

  it.each(['VOIDED', 'PENDING_DEVICE_VOID', 'FAILED', 'PENDING'] as const)('harici ödeme %s ise tahsil edildi sayılmaz', async status => {
    const method = { id: 'bank', name: 'Banka', kind: 'CARD' as const, terminalType: 'NONE' as const, fastPayment: true, allowCloseWithoutIntegration: true };
    const notify = vi.fn(), onPaid = vi.fn();
    const runPay = vi.fn().mockResolvedValue({ ticket: { ...failed, status: 'PAID', remaining: 0,
      payments: [{ ...payment, id: 'external', status, source: 'MANUAL' }] }, paymentId: 'external', queued: false });
    const deps = {
      api: {}, methods: [method], ops: null, staff: { name: 'Kasiyer' }, server: failed, settings: { confirmPayment: false },
      online: true, busy: false, readOnly: false, payAllowed: true, isDraft: () => false,
      runPay, adopt: vi.fn(), notify, onFatal: () => false, onPaid, onReopened: vi.fn(),
    } as unknown as PaymentDeps;
    function App() {
      const p = usePayments(deps);
      return <><button onClick={() => p.quick(method, true)}>Kart</button>{p.layer}</>;
    }
    render(<ThemeProvider theme={theme}><App /></ThemeProvider>);
    fireEvent.click(screen.getByText('Kart'));
    await act(async () => { fireEvent.click(await screen.findByRole('button', { name: /Cihazda onaylandı, kaydet/ })); });
    expect(runPay).toHaveBeenCalledTimes(1);
    expect(onPaid).not.toHaveBeenCalled();
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ severity: 'warning' }));
  });

  it('ikinci kontrol dokunuşunu engeller, sorgu sürerken 90. saniyede kapatma ve iptal düğmelerini kilitler', () => {
    vi.useFakeTimers();
    const checkPayment = vi.fn(() => new Promise(() => {}));
    const onDone = vi.fn(), onClose = vi.fn(), onTicket = vi.fn();
    const view = (ticket: Ticket) => (
      <ThemeProvider theme={theme}>
        <TerminalWait api={{ checkPayment } as unknown as PosApi} ticket={ticket} paymentId="p"
          onTicket={onTicket} onClose={onClose} onDone={onDone} onRetry={vi.fn()} onOther={vi.fn()} />
      </ThemeProvider>
    );
    const { rerender } = render(view(pending));
    act(() => vi.advanceTimersByTime(10000));
    const check = screen.getByRole('button', { name: 'Kontrol et' });
    fireEvent.click(check);
    fireEvent.click(check);
    act(() => vi.advanceTimersByTime(80000));
    expect(checkPayment).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'İptal et' })).toBeDisabled();
    expect(screen.getByRole('button', { name: /Kapat/ })).toBeDisabled();
    expect(onDone).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    const approved = {
      ...pending, status: 'PAID' as const, pendingTotal: 0, paidTotal: 6000,
      payments: [{ ...pending.payments[0], status: 'SUCCESS' as const }],
    };
    rerender(view(approved));
    rerender(view({ ...approved }));
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('bekleyen işlemde banka reddini başarı olarak işaretlemez', async () => {
    const api = {
      pendingPayments: vi.fn().mockResolvedValue({ payments: [{ ...payment, ticketId: 't' }] }),
      checkPayment: vi.fn().mockResolvedValue({ ticket: failed }),
    } as unknown as PosApi;
    render(<ThemeProvider theme={theme}><PendingPayments api={api} open onClose={vi.fn()} /></ThemeProvider>);
    fireEvent.click(await screen.findByRole('button', { name: 'Kontrol et' }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Banka reddetti.');
    expect(alert).not.toHaveClass('MuiAlert-colorSuccess');
  });

  it.each([
    { label: 'kısmi tutar aynı kaldı', methodId: 'bank', partial: true, canRetry: true },
    { label: 'kısmi tutarı beklerken başka ödeme geldi', methodId: 'bank', partial: true, change: { paidTotal: 1000, remaining: 5000 }, canRetry: false },
    { label: 'masa taşındı', methodId: 'bank', change: { tableId: 'new-table' }, canRetry: false },
    { label: 'aynı tutarda ürün değişti', methodId: 'bank', change: { lines: [{ ...failed.lines[0], name: 'Sandviç' }] }, canRetry: false },
    { label: 'kişi payına dönüştü', methodId: 'bank', response: { mode: 'SPLIT' as const }, canRetry: false },
    { label: 'yöntem kimliği kayboldu', methodId: 'bank', response: { paymentMethodId: undefined }, canRetry: false },
    { label: 'terminalde bahşiş kapalı', methodId: 'bank', tip: 300, tipsEnabled: false, canRetry: false },
    { label: 'yanıtta bahşiş değişti', methodId: 'bank', tip: 300, responseTip: 0, canRetry: false },
    { label: 'yanıtta bahşiş eklendi', methodId: 'bank', tip: 0, responseTip: 100, canRetry: false },
    { label: 'bahşiş yeni sınırı aşıyor', methodId: 'bank', tip: 301, canRetry: false },
    { label: 'bahşiş sınırda', methodId: 'bank', tip: 300, canRetry: true },
    { label: 'kaldırılan yöntem', methodId: 'other', canRetry: false },
    { label: 'aynı kimlik, yeni ad', methodId: 'bank', canRetry: true },
  ])('geçmişte bekleyen kartta yeniden deneme · $label', async ({ methodId, canRetry, tip = 0, tipsEnabled = true, responseTip = tip, change, response, partial }) => {
    const run = vi.fn().mockResolvedValue(failed);
    const deps = {
      api: {}, methods: [
        { id: 'cash', kind: 'CASH', name: 'Nakit' },
        { id: methodId, kind: 'CARD', name: 'Yeni banka', terminalType: 'CARD', allowTip: true, tipMaxPercent: 5 },
      ], ops: null, staff: { name: 'Kasiyer' },
      online: true, busy: false, readOnly: false, payAllowed: true, isDraft: () => false,
      run, adopt: vi.fn(), notify: vi.fn(), onFatal: () => false, onPaid: vi.fn(), onReopened: vi.fn(),
    } as unknown as PaymentDeps;
    function App({ ticket }: { ticket: Ticket }) {
      const payments = usePayments({ ...deps, settings: { tipsEnabled }, server: ticket });
      return <><button onClick={payments.openScreen}>Ödemeler</button>{payments.layer}</>;
    }
    const view = (ticket: Ticket) => <ThemeProvider theme={theme}><App ticket={ticket} /></ThemeProvider>;
    const amount = partial ? 3000 : 6000;
    const mode = partial ? 'AMOUNT' : 'FULL';
    const { rerender } = render(view({ ...pending, remaining: 6000 - amount, pendingTotal: amount,
      payments: [{ ...pending.payments[0], amount, mode, tip }] }));
    fireEvent.click(screen.getByText('Ödemeler'));
    fireEvent.click(await screen.findByRole('button', { name: 'Terminal durumu' }));
    rerender(view({ ...failed, ...change, payments: [{ ...failed.payments[0], amount, mode, tip: responseTip, ...response }] }));
    const dialog = await screen.findByRole('dialog', { name: 'Ödeme geçmedi' });
    const retry = within(dialog).queryByRole('button', { name: 'Yeniden dene' });
    if (canRetry) {
      expect(retry).toBeEnabled();
      await act(async () => { fireEvent.click(retry!); });
      expect(run).toHaveBeenCalledTimes(1);
      expect(run).toHaveBeenCalledWith(expect.objectContaining({ type: 'PAY', paymentMethodId: 'bank', amount, mode, ...(tip ? { tip } : {}) }));
    } else {
      expect(retry).toBeNull();
      fireEvent.click(within(dialog).getByRole('button', { name: 'Ödeme ekranına dön' }));
      expect(run).not.toHaveBeenCalled();
    }
    expect(run).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'PAY', paymentMethodId: 'cash' }));
  });
});

describe('İki terminal, aynı adisyon ve aynı kart yöntemi', () => {
  it.each([
    { lost: true, mine: 'SUCCESS', other: 'FAILED', identified: true },
    { lost: true, mine: 'FAILED', other: 'SUCCESS', identified: true },
    { lost: false, mine: 'SUCCESS', other: 'FAILED', identified: true },
    { lost: false, mine: 'FAILED', other: 'SUCCESS', identified: true },
    { lost: true, mine: 'FAILED', other: 'SUCCESS', identified: false },
    { lost: false, mine: 'SUCCESS', other: null, identified: true },
  ] as const)('kayıp yanıt=$lost · benim=$mine · diğer=$other · kimlik=$identified', async ({ lost, mine, other, identified }) => {
    const rt = new OfflineRuntime({
      idbFactory: null, apiBase: '/api', getDeviceToken: () => 'device', getSessionToken: () => 'staff',
      fetchImpl: async () => { throw new TypeError('offline'); },
    });
    rt.setTerminal('first');
    rt.staff = { membershipId: 'staff', name: 'Kasiyer' };
    const initial = { ...pending, remaining: 6000, pendingTotal: 0, payments: [] };
    const own = { ...failed.payments[0], id: 'mine', status: mine };
    const ticket = {
      ...pending, version: 3, status: 'PAID' as const, paidTotal: 6000, pendingTotal: 0,
      payments: [...(other ? [{ ...pending.payments[0], id: 'other', status: other }] : []), own],
    };
    const command = vi.fn(async (_id: string, _body: { clientOpId: string }) => {
      if (lost) throw new TypeError('lost');
      return { ticket, duplicate: false };
    });
    const opStatus = vi.fn(async (clientOpId: string) => ({ clientOpId, applied: true, ticket, payment: identified ? own : null }));
    const api = { command, opStatus } as unknown as PosApi;
    const onPaid = vi.fn(), notify = vi.fn();
    function App() {
      const sale = useTicket(api, new Map(), { retryDelays: [] }, undefined, initial);
      const deps = {
        api, methods: [{ id: 'bank', kind: 'CARD', name: 'Eski banka', terminalType: 'CARD' }],
        settings: { confirmPayment: false }, ops: null, staff: rt.staff,
        online: true, readOnly: false, payAllowed: true, isDraft: () => false,
        ...sale, notify, onFatal: () => false, onPaid, onReopened: vi.fn(),
      } as unknown as PaymentDeps;
      const payments = usePayments(deps);
      return <><button onClick={() => payments.quick(deps.methods[0])}>Kart al</button>{payments.layer}</>;
    }
    render(<ThemeProvider theme={theme}><OfflineProvider rt={rt}><App /></OfflineProvider></ThemeProvider>);
    await act(async () => { fireEvent.click(screen.getByText('Kart al')); });
    expect(command).toHaveBeenCalledTimes(1);
    if (lost || other) expect(opStatus).toHaveBeenCalledWith(command.mock.calls[0][1].clientOpId);
    else expect(opStatus).not.toHaveBeenCalled();
    expect(onPaid).toHaveBeenCalledTimes(identified && mine === 'SUCCESS' ? 1 : 0);
    if (!identified) {
      expect(await rt.printReviews.interrupted('first')).toMatchObject([{ opId: command.mock.calls[0][1].clientOpId, methodId: 'bank' }]);
      await act(async () => { fireEvent.click(screen.getByText('Kart al')); });
      expect(command).toHaveBeenCalledTimes(1);
    }
    if (!identified) expect(notify).toHaveBeenCalledWith(expect.objectContaining({ severity: 'warning', text: expect.stringContaining('Yeniden tahsil etmeyin') }));
    else if (mine === 'FAILED') expect(screen.getByRole('dialog', { name: 'Ödeme geçmedi' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Yeniden dene' })).toBeNull();
  });
});

// Masa kilidinin bırakılması, geri alınması ve kesintiden dönüş.
import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Ticket } from '../../lib/pos';
import { OfflineProvider } from './offline/OfflineContext';
import { OfflineRuntime } from './offline/runtime';
import { type Method } from './payment/paymentModel';
import { type PaymentDeps, usePayments } from './payment/usePayments';
import type { PosApi } from './posApi';
import { useLease } from './useLease';

const ticket = { id: 'tk', version: 2, status: 'OPEN', tableId: 'm', total: 5000, paidTotal: 0, lines: [{ id: 'a', name: 'Çay', quantity: 1, total: 5000 }], payments: [] } as unknown as Ticket;
const live = { status: 'live' as const, subscribe: () => () => undefined };
const lease = (api: unknown, rt?: OfflineRuntime) => renderHook(() => useLease(api as PosApi, ticket, live, { terminalId: 'd', onTicket: vi.fn(), onFatal: () => false }),
  rt ? { wrapper: ({ children }) => <OfflineProvider rt={rt}>{children}</OfflineProvider> } : undefined);

describe('kilit', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('bırakıldıktan sonra ekranda kalınırsa (öteki masa açılamadı) kira yenilenir ve sipariş yine gönderilir', async () => {
    const lock = vi.fn().mockResolvedValue({ ticket }); const unlock = vi.fn().mockResolvedValue({ ticket, released: true });
    const h = lease({ lock, unlock });
    await act(() => vi.advanceTimersByTimeAsync(1));
    const out = h.result.current.release(); await act(() => vi.advanceTimersByTimeAsync(500)); await out;
    act(() => h.result.current.restoreReleased());
    await act(() => vi.advanceTimersByTimeAsync(9000));
    const again = h.result.current.sendOrder('tk').then(() => 'gönderildi', (e: Error) => e.message);
    await act(() => vi.advanceTimersByTimeAsync(600));
    expect(await again).toBe('gönderildi');
    expect(lock.mock.calls.length).toBeGreaterThan(1);
    h.unmount();
  });

  it('satışta kal: kayıt sürerken bağlantı koparsa dönünce kira yeniden alınır', async () => {
    const rt = new OfflineRuntime({ apiBase: '/api', idbFactory: null, fetchImpl: vi.fn(), getDeviceToken: () => null, getSessionToken: () => null });
    const lock = vi.fn().mockResolvedValue({ ticket }); let bitir!: () => void;
    const unlock = vi.fn().mockResolvedValue({ ticket, released: true }).mockImplementationOnce(() => new Promise(r => { bitir = () => r({ ticket, released: true }); }));
    const h = lease({ lock, unlock }, rt);
    await act(() => vi.advanceTimersByTimeAsync(1));
    const out = h.result.current.sendOrder('tk'); await act(() => vi.advanceTimersByTimeAsync(500));
    await act(async () => rt.conn.setBrowserOnline(false));
    await act(async () => { bitir(); await out; await h.result.current.retry(); });
    const n = lock.mock.calls.length;
    await act(async () => rt.conn.setBrowserOnline(true));
    await act(() => vi.advanceTimersByTimeAsync(9000));
    expect(lock.mock.calls.length).toBeGreaterThan(n);
    h.unmount(); rt.stop();
  });

  it('gönderim sırasında ikinci gönderime ve ekranda olmayan hesaba izin vermez', async () => {
    const unlock = vi.fn().mockResolvedValue({ ticket, released: true });
    const h = lease({ lock: vi.fn().mockResolvedValue({ ticket }), unlock });
    await act(() => vi.advanceTimersByTimeAsync(1));
    await expect(h.result.current.sendOrder('diğer')).rejects.toMatchObject({ code: 'POS_LEASE_CHANGED' });
    const first = h.result.current.sendOrder('tk');
    await expect(h.result.current.sendOrder('tk')).rejects.toMatchObject({ code: 'POS_LEASE_CHANGED' });
    await act(() => vi.advanceTimersByTimeAsync(600));
    await first;
    expect(unlock).toHaveBeenCalledTimes(1);
    h.unmount();
  });

  it('ilk kilit isteği yoldayken çıkılırsa kilit bırakılır', async () => {
    let bitir!: () => void; const lock = vi.fn(() => new Promise(r => { bitir = () => r({ ticket }); }));
    const unlock = vi.fn().mockResolvedValue({ ticket, released: true });
    const h = lease({ lock, unlock });
    h.unmount(); await act(async () => { bitir(); await vi.advanceTimersByTimeAsync(1); });
    expect(unlock).toHaveBeenCalled();
  });
});

const cash: Method = { id: 'cash', kind: 'CASH', name: 'Nakit' };
function Pos({ deps }: { deps: PaymentDeps }) { const p = usePayments(deps); return <><button onClick={() => p.quick(cash)}>Öde</button>{p.layer}</>; }
it('kesikten dönüşte öteki kasanın eşit tutarlı kalem değişikliği pencereyi kendiliğinden sürdürmemeli', async () => {
  const t = { ...ticket, payingAt: 'now' } as Ticket; const runPay = vi.fn().mockResolvedValue({ ticket: t, queued: false });
  const q = { active: true, allowCash: true, cardLater: false };
  const deps = { api: {}, methods: [cash], ops: null, staff: { name: 'K' }, server: t, view: t, queue: q, settings: {}, online: false, busy: false, readOnly: false, payAllowed: true,
    isDraft: () => false, runPay, run: vi.fn(), adopt: vi.fn(), notify: vi.fn(), onFatal: () => false, onPaid: vi.fn() } as unknown as PaymentDeps;
  const { rerender } = render(<Pos deps={deps} />);
  await act(async () => { fireEvent.click(screen.getByText('Öde')); });
  rerender(<Pos deps={{ ...deps, online: true, view: null, queue: { ...q, active: false }, server: { ...t, version: 9, lines: [{ id: 'b', name: 'Limonata', quantity: 1, total: 5000 }] } as unknown as Ticket }} />);
  expect(screen.queryByRole('button', { name: /Ödemeyi al/ })).toBeNull();
});

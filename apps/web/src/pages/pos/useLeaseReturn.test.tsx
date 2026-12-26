import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Ticket } from '../../lib/pos';
import type { LiveHub } from './floorHooks';
import type { PosApi } from './posApi';
import { useLease } from './useLease';

const ticket = (id: string) => ({ id, status: 'OPEN' }) as Ticket;

function kur() {
  const api = {
    lock: vi.fn(async (id: string) => ({ ticket: ticket(id) })),
    unlock: vi.fn(async (id: string): Promise<{ ticket: Ticket; released: boolean }> => ({ ticket: ticket(id), released: true })),
  };
  const live = { subscribe: () => () => undefined } as unknown as LiveHub;
  const opts = { terminalId: 't1', onTicket: () => undefined, onFatal: () => false };
  const h = renderHook(({ t }: { t: Ticket | null }) => useLease(api as unknown as PosApi, t, live, opts), {
    initialProps: { t: ticket('A') as Ticket | null },
  });
  const kilit = (id: string) => api.lock.mock.calls.filter(c => c[0] === id).length;
  const ilerle = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  /** Adisyonu gönder: kilit bırakılır, ekran henüz aynı adisyonda. */
  const birak = async (id = 'A') => {
    let son: Promise<unknown> = Promise.resolve();
    act(() => { son = h.result.current.sendOrder(id).catch(e => e); });
    await ilerle(600);
    return son;
  };
  return { api, h, kilit, ilerle, birak };
}

describe('adisyon kilidi', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('bırakılan kilit yenilenmez, istenince geri alınır', async () => {
    const { h, kilit, ilerle, birak } = kur();
    await ilerle(0);
    await birak();
    await ilerle(9_000);
    expect(kilit('A')).toBe(1);
    act(() => h.result.current.restoreReleased());
    await ilerle(0);
    expect(kilit('A')).toBe(2);
  });

  it.each([['masalara', null], ['başka adisyona', ticket('C')]])('%s çıkıldıktan sonra gelen geç yanıt eski masayı kilitlemez', async (_ad, sonraki) => {
    const { h, kilit, ilerle, birak } = kur();
    await ilerle(0);
    await birak();
    // Geçilecek adisyonu bekleyen iş, ayrılmadan önceki işlevi elinde tutar.
    const eski = h.result.current.restoreReleased;
    h.rerender({ t: sonraki });
    await ilerle(0);
    if (sonraki) await birak('C');
    act(() => eski());
    await ilerle(0);
    expect(kilit('A')).toBe(1);
  });

  it('ekran kapandıktan sonra gelen geç yanıt masayı kilitlemez', async () => {
    const { h, kilit, ilerle, birak } = kur();
    await ilerle(0);
    await birak();
    const eski = h.result.current.restoreReleased;
    h.unmount();
    eski();
    await vi.advanceTimersByTimeAsync(0);
    expect(kilit('A')).toBe(1);
  });

  it('ikinci kayıt başarısız olursa kilit yeniden alınır', async () => {
    const { api, h, kilit, ilerle, birak } = kur();
    await ilerle(0);
    await birak();
    // Yeniden düzenleme başlamadan ikinci gönderim kasıtlı olarak engellenir.
    act(() => h.result.current.restoreReleased());
    await ilerle(0);
    expect(kilit('A')).toBe(2);
    api.unlock.mockResolvedValueOnce({ ticket: ticket('A'), released: false });
    let son: Promise<unknown> = Promise.resolve();
    act(() => { son = h.result.current.sendOrder('A').catch(e => e); });
    // Geçilecek adisyonun hatası kayıt sürerken gelir.
    act(() => h.result.current.restoreReleased());
    await ilerle(600);
    expect(await son).toMatchObject({ code: 'POS_ORDER_NOT_SAVED' });
    expect(api.unlock).toHaveBeenCalledTimes(2);
    expect(kilit('A')).toBe(2);
    await ilerle(5_000);
    expect(kilit('A')).toBe(3);
  });
});

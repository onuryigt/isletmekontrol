import { StrictMode } from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../../api/client';
import type { PosApi } from '../posApi';
import { ServiceNotices } from './DeliveryScreen';
import type { Inbox } from './types';

const tick = async (ms = 0) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };
const summary = { channels: ['GETIR', 'GETIR', '../orders', 'OTHER'], pending: 3, cancelled: 1 };

function setup(marketplace: Inbox['marketplace'], watch = true) {
  const get = vi.fn().mockResolvedValue({ marketplace, calls: [], requests: [], tables: [] });
  const pull = vi.fn().mockResolvedValue({ imported: 0, skipped: true });
  const post = vi.fn((path: string, body: object) => path === '/push' ? Promise.resolve({}) : pull(path, body));
  const api = { delivery: { get, post } } as unknown as PosApi;
  const paid = vi.fn();
  const element = (enabled: boolean) => <StrictMode>
    <ServiceNotices api={api} onFatal={() => false} watchMarketplace={enabled}>
      <button onClick={paid}>Ödeme al</button>
    </ServiceNotices>
  </StrictMode>;
  const view = render(element(watch));
  return { get, pull, paid, enable: (enabled: boolean) => view.rerender(element(enabled)), unmount: view.unmount };
}

describe('Kasada yemek platformu takibi', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

  it.each([{ marketplace: undefined, watch: true }, { marketplace: summary, watch: false }])(
    'takip izni ve özet birlikte yoksa bağlantı açmaz ($watch)', async ({ marketplace, watch }) => {
      const { pull } = setup(marketplace, watch);
      await tick(60_000);
      expect(pull).not.toHaveBeenCalled();
      expect(screen.queryByRole('status')).toBeNull();
    });

  it('tekil izinli kanalı 30 sn arayla izler, sayacın içinde bağlantı veya düğme yoktur', async () => {
    const { pull, paid, enable } = setup(summary);
    await tick(); await tick();
    expect(pull.mock.calls).toEqual([['/watch/GETIR', {}]]);
    const status = screen.getByRole('status');
    expect(status).toHaveTextContent('Paket · 3 bekliyor · 1 iptal');
    expect(status).toHaveStyle({ pointerEvents: 'none' });
    expect(within(status).queryByRole('link')).toBeNull();
    expect(within(status).queryByRole('button')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Ödeme al' }));
    expect(paid).toHaveBeenCalledOnce();
    await tick(29_999);
    expect(pull).toHaveBeenCalledTimes(1);
    await tick(1);
    expect(pull).toHaveBeenCalledTimes(2);
    enable(false);
    await tick(60_000);
    expect(pull).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('iptal gelince özeti yeniler ve yalnız bir kez iki saniye sonra sorgular', async () => {
    const { pull, get, unmount } = setup(summary);
    pull.mockResolvedValue({ imported: 0, cancellations: 1 });
    await tick();
    get.mockResolvedValue({ marketplace: { ...summary, pending: 2, cancelled: 2 } });
    await tick();
    expect(screen.getByRole('status')).toHaveTextContent('2 bekliyor · 2 iptal');
    await tick(2000);
    expect(pull).toHaveBeenCalledTimes(2);
    await tick(29_999);
    expect(pull).toHaveBeenCalledTimes(2);
    unmount();
    await tick(60_000);
    expect(pull).toHaveBeenCalledTimes(2);
  });

  it('arka planda durur, hata ayrıntısı ve kullanıcı bilgisini kasaya taşımaz', async () => {
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    const { pull } = setup(summary);
    pull.mockRejectedValueOnce(new ApiError(502, 'örnek@örnek.com', 'BRIDGE_APPROVAL_UNCERTAIN'));
    await tick(); await tick(30_000);
    expect(pull).not.toHaveBeenCalled();
    hidden.mockReturnValue(false);
    fireEvent(document, new Event('visibilitychange'));
    await tick();
    expect(screen.getByRole('status')).toHaveTextContent('Kabul belirsiz');
    expect(screen.queryByText(/örnek@/)).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getAllByRole('button')).toHaveLength(1);
    await tick(30_000);
    expect(screen.getByRole('status')).toHaveTextContent('Kabul belirsiz');
    pull.mockResolvedValueOnce({ imported: 0 });
    await tick(30_000);
    expect(screen.queryByText('Kabul belirsiz')).toBeNull();
  });
});

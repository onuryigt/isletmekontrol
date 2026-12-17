import { StrictMode } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../../api/client';
import { MarketplaceSync } from './MarketplaceSync';
import { bridgeChannels, type Board } from './types';

const setup = (channels = ['GETIR']) => {
  const board = {
    bridgeMode: true, bridgePlatforms: channels, labels: { GETIR: 'Getir' },
    platforms: bridgeChannels.map(platform => ({ platform, state: 'OPEN' })),
  } as unknown as Board;
  const post = vi.fn().mockResolvedValue({ imported: 0, duplicates: 1 });
  return { api: { get: vi.fn(), post }, board, refresh: vi.fn(), onFatal: vi.fn().mockReturnValue(false) };
};
const tick = async (ms = 0) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };

describe('Pazar yeri sipariş alımı', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

  it('yalnızca açık ve izinli bağlantıları birer kez sorgular, yeni siparişte listeyi günceller', async () => {
    const props = setup([...bridgeChannels, 'GETIR', '../orders']);
    props.api.post.mockResolvedValueOnce({ imported: 1, duplicates: 2 });
    const view = render(<StrictMode><MarketplaceSync {...props} /></StrictMode>);
    await tick();
    expect(props.api.post.mock.calls).toEqual(bridgeChannels.map(c => ['/sync/' + c, {}]));
    expect(props.refresh).toHaveBeenCalledTimes(1);
    view.rerender(<StrictMode><MarketplaceSync {...props} board={{ ...props.board, platforms: [] }} /></StrictMode>);
    await tick(60_000);
    expect(props.api.post).toHaveBeenCalledTimes(4);
  });

  it('yalnızca iptal gelirse de panoyu yeniler, sonraki boş yanıtta uyarıyı korur', async () => {
    const props = setup();
    props.api.post.mockResolvedValueOnce({ imported: 0, cancellations: 2 });
    render(<MarketplaceSync {...props} />);
    await tick();
    expect(props.refresh).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('alert')).toHaveTextContent('Getir · Platform 2 siparişi iptal etti');
    await tick(30_000);
    expect(screen.getByRole('alert')).toHaveTextContent('kuryeyi ve ödemeyi kontrol edin');
    expect(props.refresh).toHaveBeenCalledTimes(1);
    props.api.post.mockResolvedValueOnce({ imported: 1, cancellations: 1 });
    await tick(30_000);
    expect(props.refresh).toHaveBeenCalledTimes(2);
    expect(screen.getByRole('alert')).toHaveTextContent('3 siparişi iptal etti');
    fireEvent.click(screen.getByRole('button', { name: 'İptal uyarısını kapat' }));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('iptalde tek erken sorgu yapar, art arda iptallerde 30 saniyeye döner', async () => {
    const props = setup();
    props.api.post.mockResolvedValue({ imported: 0, cancellations: 1 });
    render(<MarketplaceSync {...props} />);
    await tick(1999);
    expect(props.api.post).toHaveBeenCalledTimes(1);
    await tick(1);
    expect(props.api.post).toHaveBeenCalledTimes(2);
    await tick(29999);
    expect(props.api.post).toHaveBeenCalledTimes(2);
    await tick(1);
    expect(props.api.post).toHaveBeenCalledTimes(3);
  });

  it('iptal yanıtı çevrimdışıyken gelirse bağlantı döndüğünde boş yanıtta bile yeniler', async () => {
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
    const props = setup();
    props.api.post.mockImplementationOnce(async () => {
      online.mockReturnValue(false);
      return { imported: 0, cancellations: 1 };
    });
    render(<MarketplaceSync {...props} />);
    await tick();
    expect(props.refresh).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent('1 siparişi iptal etti');
    online.mockReturnValue(true);
    fireEvent(window, new Event('online'));
    await tick();
    expect(props.refresh).toHaveBeenCalledTimes(1);
  });

  it('başarısız pano okumasından sonra hızlanmaz ve sonraki boş yanıtta tekrar okur', async () => {
    const props = setup();
    props.api.post.mockResolvedValueOnce({ imported: 0, cancellations: 1 });
    props.refresh.mockResolvedValueOnce(false);
    render(<MarketplaceSync {...props} />);
    await tick(29999);
    expect(props.api.post).toHaveBeenCalledTimes(1);
    await tick(1);
    expect(props.refresh).toHaveBeenCalledTimes(2);
  });

  it('gizli veya çevrimdışı durumda bekler ve tekrar görünür olduğunda devam eder', async () => {
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    const props = setup();
    render(<MarketplaceSync {...props} />);
    await tick(60_000);
    expect(screen.getByRole('alert')).toHaveTextContent('Çevrimdışı');
    online.mockReturnValue(true);
    fireEvent(window, new Event('online'));
    await tick();
    expect(props.api.post).not.toHaveBeenCalled();
    hidden.mockReturnValue(false);
    fireEvent(document, new Event('visibilitychange'));
    await tick();
    expect(props.api.post).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('devam eden isteği tekrarlamaz, hata içeriğini göstermez ve başarısız kanalı tekrar dener', async () => {
    let fail!: (reason: Error) => void;
    const props = setup();
    props.api.post.mockReturnValueOnce(new Promise((_, reject) => { fail = reject; }));
    const view = render(<MarketplaceSync {...props} />);
    await tick(60_000);
    fireEvent(window, new Event('online'));
    expect(props.api.post).toHaveBeenCalledTimes(1);
    await act(async () => fail(new Error('secret-key')));
    expect(screen.getByRole('alert')).toHaveTextContent('Getir · Siparişler alınamadı');
    expect(screen.queryByText(/secret-key/)).toBeNull();
    await tick(30_000);
    expect(props.api.post).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('alert')).toBeNull();
    view.unmount();
    await tick(60_000);
    expect(props.api.post).toHaveBeenCalledTimes(2);
  });

  it('kayıp kabul yanıtında bekleyen siparişi yükler ve sonraki sorguda uyarıyı silmez', async () => {
    const props = setup();
    props.api.post.mockRejectedValueOnce(new ApiError(502, 'secret', 'BRIDGE_APPROVAL_UNCERTAIN'));
    render(<MarketplaceSync {...props} />);
    await tick();
    expect(props.refresh).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('alert')).toHaveTextContent('Otomatik kabul doğrulanamadı');
    expect(screen.queryByText(/secret/)).toBeNull();
    await tick(30_000);
    expect(props.api.post.mock.calls).toEqual([['/sync/GETIR', {}], ['/sync/GETIR', {}]]);
    expect(screen.getByRole('alert')).toHaveTextContent('Kabul otomatik olarak tekrarlanmayacak');
    fireEvent.click(screen.getByRole('button', { name: 'Uyarıyı kapat' }));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('içerik çakışmasında yeniler, hata metnini göstermez', async () => {
    const props = setup();
    props.api.post.mockRejectedValueOnce(new ApiError(409, 'secret', 'BRIDGE_ORDER_CONFLICT'));
    render(<MarketplaceSync {...props} />);
    await tick();
    expect(screen.getByRole('alert')).toHaveTextContent('mağaza veya içerik farklı');
    expect(screen.queryByText(/secret/)).toBeNull();
    expect(props.refresh).toHaveBeenCalledTimes(1);
  });

  it('denemede istek göndermez ve oturum hatasında sorgulamayı keser', async () => {
    const props = setup();
    props.api.post.mockRejectedValue(new Error('Session'));
    props.onFatal.mockReturnValue(true);
    const view = render(<MarketplaceSync {...props} board={{ ...props.board, bridgeMode: false }} />);
    await tick(60_000);
    expect(props.api.post).not.toHaveBeenCalled();
    view.rerender(<MarketplaceSync {...props} />);
    await tick(60_000);
    expect(props.api.post).toHaveBeenCalledTimes(1);
  });
});

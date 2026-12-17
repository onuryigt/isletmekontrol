import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { PosApi } from '../posApi';
import { CallerDevices } from './CallerDevices';
import { ServiceNotices } from './DeliveryScreen';

it('telefon siparişi kapalıyken kod üretilmez, mevcut cihaz onayla kaldırılır', async () => {
  const api = {
    get: vi.fn().mockResolvedValue([{ id: 'x', name: 'Servis', pairedAt: new Date().toISOString() }]),
    post: vi.fn().mockResolvedValue({}),
  };
  render(<CallerDevices api={api} enabled={false} />);
  expect(await screen.findByText('Servis')).toBeVisible();
  expect(screen.queryByText('Eşleştirme kodu oluştur')).toBeNull();
  fireEvent.click(screen.getByText('Bağlantıyı kaldır'));
  expect(api.post).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Kaldırmayı onayla'));
  await waitFor(() => expect(api.post).toHaveBeenCalledWith('/caller/x/revoke', {}));
});

it('kod yalnız üretildikten sonra görüntülenir, şube ayarı kapatıldığında gizlenir', async () => {
  const api = {
    get: vi.fn().mockResolvedValue([]),
    post: vi.fn().mockResolvedValue({ id: 'd', code: '01234567', expiresAt: new Date(Date.now() + 300000).toISOString() }),
  };
  const view = render(<CallerDevices api={api} enabled />);
  fireEvent.click(screen.getByText('Eşleştirme kodu oluştur'));
  expect(await screen.findByText('01234567')).toBeVisible();
  expect(api.post).toHaveBeenCalledWith('/caller/code', {});
  await act(async () => { view.rerender(<CallerDevices api={api} enabled={false} />); });
  expect(screen.queryByText('01234567')).toBeNull();
});

it('arama açık siparişi değiştirmez, çağrı kapatılınca yeni sepet açılmaz', async () => {
  const get = vi.fn().mockResolvedValue({ calls: [{ id: 'call', kind: 'PHONE', phone: '905000000000' }], requests: [], tables: [] });
  const post = vi.fn().mockResolvedValue({});
  const onPhone = vi.fn();
  render(<ServiceNotices api={{ delivery: { get, post } } as unknown as PosApi} phoneBusy onPhone={onPhone} onFatal={() => false} />);
  expect(await screen.findByText('Müşteriyi ara')).toBeDisabled();
  fireEvent.click(screen.getByText('Çağrıyı kapat'));
  await waitFor(() => expect(post).toHaveBeenCalledWith('/answer/call', {}));
  expect(onPhone).not.toHaveBeenCalled();
});

it('kasa bildirimi numarayı maskeler ve otomatik yönlendirme yapmaz', async () => {
  const get = vi.fn().mockResolvedValue({ calls: [{ id: 'call', kind: 'PHONE', phone: '905000000000' }], requests: [], tables: [] });
  const post = vi.fn().mockResolvedValue({});
  render(<ServiceNotices api={{ delivery: { get, post } } as unknown as PosApi} onFatal={() => false} />);
  expect(await screen.findByText(/••• 0000/)).toBeVisible();
  expect(screen.queryByText(/905000000000/)).toBeNull();
  expect(post).not.toHaveBeenCalledWith('/answer/call', {});
});

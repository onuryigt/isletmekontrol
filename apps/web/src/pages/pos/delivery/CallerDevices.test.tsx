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

const REPORT = { days: 30, from: '2027-02-10', calls: 100, existing: 8, lost: 16, lostKnown: 4, worst: [{ kind: 'HOUR', key: '19', total: 20, lost: 12 }, { kind: 'DAY', key: '5', total: 30, lost: 9 }] };
const phones = (report: object = REPORT) => ({ get: vi.fn(async (path: string) => path === '/caller/missed' ? report : [{ id: 'x', name: 'Servis', pairedAt: new Date().toISOString() }]), post: vi.fn() });

it('siparişe dönmeyen aramalar istenince okunur; telefonun açılmadığı söylenmez', async () => {
  const api = phones();
  render(<CallerDevices api={api as never} enabled missed />);
  const show = await screen.findByRole('button', { name: 'Göster' });
  expect(api.get).not.toHaveBeenCalledWith('/caller/missed');
  fireEvent.click(show);
  expect((await screen.findByText(/^100 aramanın 16 tanesinden 24 saat içinde sipariş gelmedi \(%16\)\.$/)).closest('p')).toHaveTextContent('Bunların 4 tanesi daha önce sipariş vermiş müşteri.');
  expect(screen.getByText(/^8 arama, son üç saatte siparişi olan/)).toBeVisible();
  expect(screen.getAllByRole('listitem').map((x) => x.textContent)).toEqual(['Saat 19:00 ile 20:00 arası: 20 aramanın 12 tanesinden sipariş gelmedi', 'Cuma: 30 aramanın 9 tanesinden sipariş gelmedi']);
  expect(screen.getByText(/program telefonun açılıp açılmadığını bilmez/)).toBeVisible();
  expect(screen.queryByText(/tanesi açılmadı/)).toBeNull();
});

it('siparişe dönmeyen aramalar: kayıt yoksa söylenir; eski sunucuda ve bağlı telefon yokken görünmez', async () => {
  const view = render(<CallerDevices api={phones({ ...REPORT, calls: 0, existing: 0, lost: 0, lostKnown: 0, worst: [] }) as never} enabled missed />);
  fireEvent.click(await screen.findByRole('button', { name: 'Göster' }));
  expect(await screen.findByText(/^Henüz sonuçlanan arama yok/)).toBeVisible();
  view.unmount();
  const old = render(<CallerDevices api={phones() as never} enabled />);
  await screen.findByText('Servis');
  expect(screen.queryByText('Siparişe dönmeyen aramalar')).toBeNull();
  old.unmount();
  const get = vi.fn().mockResolvedValue([]);
  render(<CallerDevices api={{ get, post: vi.fn() } as never} enabled missed />);
  await waitFor(() => expect(get).toHaveBeenCalled());
  expect(screen.queryByText('Siparişe dönmeyen aramalar')).toBeNull();
});

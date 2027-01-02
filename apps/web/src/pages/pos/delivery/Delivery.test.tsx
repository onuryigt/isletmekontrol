import { OwnChannels } from './CommissionSettings';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../../api/client';
import type { PosApi } from '../posApi';
import { OskProvider } from '../OnScreenKeyboard';
import { DeliveryScreen, ServiceNotices } from './DeliveryScreen';
import { GuestMenu, type Menu } from './MobileMenu';
import { CallBadge } from './CallBadge';
import { AddressBook } from './AddressBook';
import { OrdersPanel } from './DeliveryPanel';
import { BranchSettings, ChannelPrices, Connection } from './Settings';
import type { Client, Panel } from './types';

const at = '2027-01-10T16:30:00Z';
const row = {
  id: 'd', number: 42, channel: 'GETIR', total: 12000, status: 'PENDING', age: 11, urgent: true, lines: [{ name: 'Deneme ürünü', quantity: 1, total: 12000 }], paymentChannel: 'CARD',
  timeline: [{ action: 'create', at, by: 'Görevli' }], promisedAt: at, courier: 'PLATFORM', nextActions: ['approve', 'reject'], reasons: ['Ürün tükendi']
};
const board = { orders: [row], counts: { ALL: 26, PENDING: 26, LATE: 0 }, labels: { GETIR: 'Getir' }, platforms: [{ platform: 'GETIR', state: 'OPEN' }], staff: [], couriers: [], urgent: [], branch: { phone: true, assign: true, requireMinutes: true }, timezone: 'Europe/Istanbul', canManage: true };
function setup(inbox: object = { calls: [], requests: [], tables: [] }, data: object = board) {
  const post = vi.fn().mockResolvedValue({});
  const get = vi.fn().mockImplementation(async (path: string) => path === '/inbox' ? inbox : data);
  const api = { delivery: { get, post, menu: vi.fn().mockResolvedValue({ items: [], optionGroups: [] }) } } as unknown as PosApi;
  return { api, get, post };
}
const props = { onFatal: () => false, onLock: vi.fn(), membershipId: 'm', courier: false };

describe('Paket panosu', () => {
  it.each([
    ['PENDING', 'Kurye durumunu sorgula', undefined],
    ['REJECTED', 'Yeniden kurye çağır', 'onceki-istek'],
  ])('%s dış kurye adımında doğru çağrı kimliği kullanılır', async (status, label, retryOf) => {
    const { api, post } = setup(undefined, { ...board, orders: [{ ...row, status: 'READY', courier: 'MAXIJETT',
      courierReceipt: { status, requestId: 'onceki-istek' }, nextActions: ['call'] }] });
    render(<DeliveryScreen {...props} api={api} />);
    fireEvent.click(await screen.findByText(/Acil · 11 dk/));
    expect(screen.queryByText('Kuryeye teslim et')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: label }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/orders/d', expect.objectContaining({ action: 'call', retryOf })));
  });
  it.each([['PENDING', 'reject', 'Reddet'], ['ACCEPTED', 'cancel', 'İptal et'], ['HANDOVER', 'fail', 'Teslim başarısız'], ['ARRIVED', 'fail', 'Teslim başarısız']])(
    'platform iptalinde %s için yalnız yerel kayıt kapanır, gerekçe ve yönetici PIN akışı korunur', async (status, action, label) => {
      const { api, post } = setup(undefined, { ...board, orders: [{ ...row, status, remoteCancelled: true,
        nextActions: [action, 'approve', 'prepared', 'call', 'handover', 'deliver'], reasons: ['Platform iptali', 'Diğer'] }] });
      render(<DeliveryScreen {...props} api={api} />);
      fireEvent.click(await screen.findByText('Platform iptali · Hazırlamayın'));
      expect(screen.getByRole('alert')).toHaveTextContent('Kuryeyi ve ödemeyi kontrol edin');
      expect(screen.getByText(/Yeni tahsilat yapmayın/)).toBeVisible();
      expect(screen.queryByLabelText(/Hazırlama süresi/)).toBeNull();
      expect(screen.queryByRole('button', { name: /^(Onayla|Hazır|Kurye çağır|Teslim edildi|Getir'e teslim ettim)$/ })).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: label }));
      expect(screen.getByText('Önce işlem nedenini seçin.')).toBeVisible();
      fireEvent.change(screen.getByLabelText(/Ret, iptal veya başarısız teslim sebebi/), { target: { value: 'Platform iptali' } });
      fireEvent.click(screen.getByRole('button', { name: label }));
      expect(screen.getByRole('dialog')).toHaveTextContent('Yalnızca kasadaki sipariş kaydı kapanacak');
      fireEvent.click(screen.getByRole('button', { name: 'Vazgeç' }));
      expect(post.mock.calls.filter(([url]) => url === '/orders/d')).toHaveLength(0);
      fireEvent.click(screen.getByRole('button', { name: label }));
      post.mockRejectedValueOnce(new ApiError(403, 'Onay gerekli', 'POS_APPROVAL_REQUIRED', {
        approvers: [{ membershipId: 'manager', name: 'Yönetici' }],
      }));
      fireEvent.click(screen.getByRole('button', { name: 'Yerel kaydı kapat' }));
      const pin = within(await screen.findByRole('dialog', { name: 'Yönetici onayı' }));
      expect(pin.getByText(/Yalnızca yerel kayıt kapanacak/)).toBeVisible();
      for (const n of '1234') fireEvent.click(pin.getByRole('button', { name: n }));
      fireEvent.click(pin.getByRole('button', { name: 'Onayla' }));
      await waitFor(() => expect(post).toHaveBeenCalledWith('/orders/d', expect.objectContaining({
        action, reason: 'Platform iptali', approval: { membershipId: 'manager', pin: '1234' },
      })));
    });

  it('platform iptali açık teslimat tekrarını kapatır, işlem yoksa yöneticiye yönlendirir', async () => {
    const orders = [{ ...row, status: 'ARRIVED', remoteCancelled: false, nextActions: ['deliver'] }];
    const { api, post, get } = setup(undefined, { ...board, orders });
    render(<DeliveryScreen {...props} api={api} />);
    fireEvent.click(await screen.findByText(/Acil · 11 dk/));
    post.mockRejectedValueOnce(new ApiError(409, 'Fiş hatası', 'POS_DELIVERY_RECEIPT'));
    fireEvent.click(screen.getByText('Teslim edildi'));
    expect(await screen.findByRole('dialog')).toHaveTextContent('Teslimat açık kaldı');
    get.mockResolvedValueOnce({ ...board, orders: [{ ...orders[0], remoteCancelled: true, nextActions: [] }] });
    fireEvent.click(screen.getByText('Yenile'));
    expect(await screen.findByText(/Şube yöneticisine başvurun/)).toBeVisible();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByText('Yeniden dene')).toBeNull();
    expect(post.mock.calls.filter(([url]) => url === '/orders/d')).toHaveLength(1);
  });

  it('sunucu sayacı, yenileme, acil rozeti, sonraki fiiller ve hazırlık süresi', async () => {
    const { api, post, get } = setup();
    render(<DeliveryScreen {...props} api={api} />);
    fireEvent.click(await screen.findByText('Bekleyen · 26'));
    await waitFor(() => expect(get).toHaveBeenCalledWith('?filter=PENDING&page=0'));
    fireEvent.click(screen.getByText('Sonraki'));
    await waitFor(() => expect(get).toHaveBeenCalledWith('?filter=PENDING&page=1'));
    fireEvent.click(screen.getByText('Yenile'));
    fireEvent.click(screen.getByText(/Acil · 11 dk/));
    expect(screen.getByText('Deneme ürünü', { exact: false })).toBeInTheDocument();
    expect(screen.getByText(/Kapıda kart/)).toBeInTheDocument();
    expect(screen.getByText('Reddet')).toBeInTheDocument();
    expect(screen.queryByText('İptal et')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Hazırlama süresi/), { target: { value: '20' } });
    fireEvent.click(screen.getByText('Onayla'));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/orders/d', expect.objectContaining({ action: 'approve', minutes: 20 })));
  });
  it('panel geçmişinde kurye devir ve başarısız teslim adımlarını anlaşılır gösterir', async () => {
    const { api } = setup(undefined, { ...board, orders: [{ ...row, status: 'HANDOVER', nextActions: ['arrive', 'deliver', 'fail'], timeline: [
      { action: 'create', at, by: 'Görevli' }, { action: 'handover', at, by: 'Kurye A' }, { action: 'arrive', at, by: 'Kurye A' }, { action: 'fail', at, by: 'Kurye A' }
    ] }] });
    render(<DeliveryScreen {...props} api={api} />);
    fireEvent.click(await screen.findByText(/Acil · 11 dk/));
    fireEvent.click(screen.getByText('İşlem geçmişi'));
    expect(screen.getByText(/Sipariş alındı/)).toBeInTheDocument();
    expect(screen.getByText(/Kuryeye teslim edildi/)).toBeInTheDocument();
    expect(screen.getAllByText(/Teslim başarısız/).length).toBeGreaterThan(0);
  });
  it('yalnız fiş hatasında istisna penceresi açar', async () => {
    const { api, post } = setup(undefined, { ...board, orders: [{ ...row, status: 'ARRIVED', nextActions: ['deliver'] }] });
    render(<DeliveryScreen {...props} api={api} />);
    fireEvent.click(await screen.findByText(/Acil · 11 dk/));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    post.mockRejectedValueOnce(new ApiError(409, 'Fiş hatası', 'POS_DELIVERY_RECEIPT'));
    fireEvent.click(screen.getByText('Teslim edildi'));
    expect(await screen.findByRole('dialog')).toHaveTextContent('Teslimat açık kaldı');
    fireEvent.click(screen.getByText('Yeniden dene'));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });
  it.each([[null, ''], [0, ' · ₺0,00 nakit'], [12345, ' · ₺123,45 nakit']] as const)(
    'kurye hesabında gizli nakdi gerçek sıfırdan ayırır (%s)', async (cash, suffix) => {
      const { api } = setup(undefined, {
        ...board, couriers: [{ id: 'v', membershipId: 'other', cash, active: 1, daily: 3 }],
        staff: [{ membershipId: 'other', name: 'Kurye B' }],
      });
      render(<DeliveryScreen {...props} api={api} />);
      fireEvent.click(await screen.findByText('Kurye hesabı'));
      expect(screen.getByText(/1 aktif · bugün 3 paket/).textContent).toBe('1 aktif · bugün 3 paket' + suffix);
    });

  it.each([[null, ''], [0, ' · ₺0,00'], [12345, ' · ₺123,45']] as const)(
    'müşteri kartında gizli tutarı sıfır göstermez ve tekrarı korur (%s)', async (total, suffix) => {
      const customer = { id: '1', phone: '905000000000', name: 'Örnek', kind: 'Bireysel', addresses: [], last: { ticket: { total } } };
      const repeat = vi.fn();
      render(<AddressBook api={{ post: vi.fn().mockResolvedValue([customer]), get: vi.fn() }} onRepeat={repeat} phone={customer.phone} />);
      expect((await screen.findByText(/^Son sipariş/)).textContent).toBe('Son sipariş' + suffix);
      fireEvent.click(screen.getByText('Aynısını tekrarla'));
      expect(repeat).toHaveBeenCalledWith(customer);
    });

  it('kurye kendi vardiyasını ve atanmış siparişi görür', async () => {
    const { api } = setup(undefined, {
      ...board, couriers: [{ id: 'v', membershipId: 'm', cash: 0, active: 1, daily: 1 }], staff: [{ membershipId: 'm', name: 'Kurye A' }],
      orders: [{ ...row, shiftId: 'v', status: 'ARRIVED', nextActions: ['deliver'] }, { ...row, id: 'diğer' }]
    });
    render(<DeliveryScreen {...props} api={api} courier />);
    expect(await screen.findByText('Teslim edildi')).toBeInTheDocument();
    expect(screen.getByText('Nakdi devret ve kapat')).toBeDisabled();
    expect(screen.getAllByText(/Deneme ürünü/)).toHaveLength(1);
  });
  it('gelen arama müşteri aramasına, QR isteği onaya ve çağrı yanıta gider', async () => {
    const { api, post } = setup({
      tables: [], calls: [{ id: '1', kind: 'PHONE', phone: '905000000000' }, { id: '2', kind: 'WATER', table: 'M7', tableId: 't7' }],
      requests: [{ id: 'q', number: 7, table: 'M7', name: 'Su', selection: { quantity: 1 } }]
    });
    const onPhone = vi.fn();
    render(<ServiceNotices {...props} api={api} onPhone={onPhone}><CallBadge tableId="t7" /><CallBadge tableId="t8" /></ServiceNotices>);
    expect(await screen.findAllByText('Su')).toHaveLength(1);
    fireEvent.click(await screen.findByText('Müşteriyi ara'));
    await waitFor(() => expect(onPhone).toHaveBeenCalledWith('905000000000'));
    await act(async () => { fireEvent.click(screen.getByText('Yanıtla')); });
    await act(async () => { fireEvent.click(screen.getByText('Onayla ve gönder')); });
    expect(post).toHaveBeenCalledWith('/answer/2', {});
    expect(post).toHaveBeenCalledWith('/qr/q', { approve: true });
  });
  it('telefonla otomatik arama ve tek dokunuşla tekrar', async () => {
    const c = { id: '1', phone: '905000000000', name: 'Örnek', kind: 'Bireysel', addresses: [], last: { ticket: { total: 12000 } } };
    const post = vi.fn().mockResolvedValue([c]);
    const repeat = vi.fn();
    render(<AddressBook api={{ post, get: vi.fn() }} onRepeat={repeat} phone={c.phone} />);
    fireEvent.click(await screen.findByText('Aynısını tekrarla'));
    expect(post).toHaveBeenCalledWith('/customers', { query: c.phone });
    expect(repeat).toHaveBeenCalledWith(c);
  });
  it('şubenin gününü kullanır ve yalnızca ekrandaki tarih aralığı doğrulanınca CSV indirir', async () => {
    const { api, get } = setup();
    const data = { ...board, channels: [], reportRange: { from: '2027-01-10', to: '2027-01-10' } };
    let finish!: (data: typeof board & { reportRange: { from: string; to: string } }) => void;
    const loading = new Promise(resolve => { finish = resolve; });
    get.mockResolvedValueOnce(data).mockReturnValue(loading);
    const download = vi.fn().mockResolvedValue({ blob: new Blob(['csv']), filename: 'teslimat.csv' });
    render(<OrdersPanel api={api.delivery} download={download} />);
    const dates = await screen.findAllByLabelText(/Başlangıç|Bitiş/);
    expect(dates[0]).toHaveValue('2027-01-10');
    expect(screen.getByRole('heading', { name: 'Kanal performansı · 10 Oca 2027' })).toBeVisible();
    const report = screen.getByRole('region', { name: 'Kanal performansı' });
    expect(within(report).getByRole('table')).toBeVisible();
    expect(report).toHaveAttribute('tabindex', '0');
    expect(report).not.toContainElement(screen.getByText(/Bu rapor platform ödemesini doğrulamaz/));
    expect(get.mock.calls[0][0]).not.toContain('from=');
    fireEvent.change(dates[0], { target: { value: '2027-01-01' } });
    fireEvent.change(dates[1], { target: { value: '2027-01-03' } });
    const button = screen.getByText('Kanal raporunu CSV indir');
    expect(button).toBeDisabled();
    expect(screen.queryByText(/Kanal performansı/)).not.toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(get).toHaveBeenLastCalledWith(expect.stringContaining('from=2027-01-01&to=2027-01-03'));
    await act(async () => finish({ ...data, reportRange: { from: '2027-01-01', to: '2027-01-03' } }));
    expect(await screen.findByText(/Kanal performansı · 1 Oca 2027 – 3 Oca 2027/)).toBeInTheDocument();
    fireEvent.click(button);
    await waitFor(() => expect(download).toHaveBeenCalledWith('2027-01-01', '2027-01-03'));
  });

  it('boş, ters veya 366 günü aşan tarih aralıklarında eski raporu göstermez', async () => {
    const { api } = setup(undefined, { ...board, channels: [], reportRange: { from: '2027-01-01', to: '2027-01-01' } });
    render(<OrdersPanel api={api.delivery} download={vi.fn()} />);
    const end = await screen.findByLabelText('Bitiş');
    for (const value of ['', '2026-12-31', '2028-01-02']) {
      fireEvent.change(end, { target: { value } });
      expect(screen.getByRole('alert')).toHaveTextContent('366 günlük');
      expect(screen.getByText('Kanal raporunu CSV indir')).toBeDisabled();
      expect(screen.queryByText(/Kanal performansı/)).not.toBeInTheDocument();
    }
  });
  it('kurye raporunda tutar yoksa devri yazmaz, gerçek sıfırı gösterir', async () => {
    const { api } = setup(undefined, {
      ...board, couriers: [
        { id: '1', name: 'Kurye A', daily: 3, cash: null },
        { id: '2', name: 'Kurye B', daily: 4, cash: 0 },
      ],
    });
    render(<OrdersPanel api={api.delivery} />);
    expect((await screen.findByText(/^Kurye A/)).textContent).toBe('Kurye A · — dk · 3 paket');
    expect(screen.getByText(/^Kurye B/).textContent).toBe('Kurye B · — dk · 4 paket · ₺0,00 kuryede');
  });

  it('eksik oranda net ve kâr göstermez, gerçek sıfır komisyonu korur', async () => {
    const data = { count: 2, shareBp: 5000, gross: 12000, commission: 0, net: 12000, profit: 5000, reasons: {}, cancelBp: 0 };
    const { api } = setup(undefined, {
      ...board, reportRange: { from: '2027-01-01', to: '2027-01-01' },
      channels: [{ ...data, channel: 'GETIR', commissionMissing: 2, commission: 0, net: 12000 }, { ...data, channel: 'MIGROS' }]
    });
    render(<OrdersPanel api={api.delivery} />);
    const row = (await screen.findByText('2 siparişte oran eksik')).closest('tr')!;
    expect(row.cells[5].textContent).toBe('—');
    expect(row.cells[6].textContent).toBe('—');
    const free = row.nextElementSibling as HTMLTableRowElement;
    expect(free.cells[4].textContent).toContain('0,00');
    expect(free.cells[5].textContent).toBe(row.cells[3].textContent);
  });
  it('kendi kanalına komisyon girilmişse kanal tablosunun onu düşmediğini söyler', async () => {
    const data = { ...board, channels: [], reportRange: { from: '2027-01-01', to: '2027-01-01' } };
    const note = /Kendi satış kanallarınızın komisyonu bu tabloda düşülmez/;
    const view = render(<OrdersPanel api={setup(undefined, { ...data, ownCommission: true }).api.delivery} />);
    expect(await screen.findByText(note)).toBeVisible();
    view.unmount();
    render(<OrdersPanel api={setup(undefined, data).api.delivery} />);
    await screen.findByText(/Kanal performansı/);
    expect(screen.queryByText(note)).toBeNull();
  });
  it('panelde nakit devri ve eksik maliyetli kanal', async () => {
    const { api } = setup(undefined, {
      ...board, reportRange: { from: '2027-01-01', to: '2027-01-01' }, closing: { cashFromCouriers: 11000, payments: [{ paymentChannel: 'CASH', total: 11000 }] },
      channels: [{ channel: 'GETIR', count: 1, shareBp: 10000, gross: 12000, commission: 600, net: 11400, profit: null, reasons: { 'REJECTED · Deneme': 1 } }]
    });
    render(<OrdersPanel api={api.delivery} />);
    expect(await screen.findByText('Maliyet eksik')).toBeInTheDocument();
    expect(screen.getByText(/Kurye nakit devri/)).toBeInTheDocument();
    expect(screen.getByText(/Reddedildi · Deneme/)).toBeInTheDocument();
    expect(screen.getByText(/İadeler düşülmemiştir. Bu rapor platform ödemesini doğrulamaz/)).toBeVisible();
    for (const name of ['İade öncesi brüt ciro', 'Tahmini komisyon', 'Tahmini net ciro', 'Tahmini kâr']) {
      expect(screen.getByRole('columnheader', { name })).toBeVisible();
    }
  });
  it('kanal fiyatını temizler, bağlantıyı sınar', async () => {
    const p = { targets: [{ target: 'item:1', name: 'Su', price: 20 }], prices: [], labels: { DELIVERY: 'Paket', GETIR: 'Getir' }, items: [] } as unknown as Panel;
    const save = vi.fn();
    render(<><ChannelPrices p={p} save={save} /><Connection p={p} save={save} api={{ get: vi.fn(), post: vi.fn().mockResolvedValue({ ok: true }) }} c={{ configured: true, platform: 'GETIR' } as Panel['platforms'][number]} /></>);
    fireEvent.click(screen.getByText('Kaydet'));
    expect(save).toHaveBeenCalledWith('/prices', { channel: 'DELIVERY', target: 'item:1', price: null });
    fireEvent.click(screen.getByText('Bağlantıyı sına'));
    expect(await screen.findByText('Bağlantı başarılı.')).toBeInTheDocument();
  });
});
it('QR menü çevirisi, alerjen, sipariş, tükendi ve su çağrısı', async () => {
  const post = vi.fn().mockResolvedValue({});
  const item = { name: 'Su', names: { en: 'Water' }, id: 'su', groups: [], slots: [], price: 1000, allergens: 'Yok' };
  const menu = { ticketToken: 'örnek', style: { calls: true, orders: true }, table: 'M1', open: true, name: 'Şube', items: [item, { ...item, id: 'yok', soldOut: true }] } as unknown as Menu;
  render(<GuestMenu menu={menu} api={{ post, get: vi.fn() } as Client} />);
  fireEvent.change(screen.getByLabelText('Menü dili'), { target: { value: 'en' } });
  expect(screen.getAllByText('Allergens · Yok')).toHaveLength(2);
  fireEvent.click(screen.getByText('Sold out'));
  expect(screen.queryByText('Send for waiter approval')).not.toBeInTheDocument();
  fireEvent.click(screen.getByText('Water · Details'));
  fireEvent.click(screen.getByText('Send for waiter approval'));
  expect(await screen.findByText('Waiting for your server to confirm the order.')).toBeVisible();
  fireEvent.change(screen.getByLabelText('Menu language'), { target: { value: 'tr' } });
  expect(screen.getByText(/garson onayı bekliyor/)).toBeVisible();
  fireEvent.change(screen.getByLabelText('Menü dili'), { target: { value: 'en' } });
  expect(post.mock.calls.filter(([path]) => path === '/order')).toHaveLength(1);
  expect(post).toHaveBeenCalledWith('/order', expect.objectContaining({ line: expect.objectContaining({ menuItemId: 'su', quantity: 1 }) }));
  fireEvent.click(screen.getByText('Request water'));
  await waitFor(() => expect(post).toHaveBeenCalledWith('/call', expect.objectContaining({ kind: 'WATER' })));
});

it('kurulu kanal yoksa bağlantı kalabalığı olmadan yeni telefon siparişi açar', async () => {
  const { api, post } = setup(undefined, { ...board, orders: [], counts: { ALL: 0 }, platforms: [{ platform: 'GETIR', state: 'NONE' }] });
  post.mockResolvedValue([]);
  render(<DeliveryScreen {...props} api={api} />);
  expect(await screen.findByText('Şu anda sipariş yok')).toBeVisible();
  expect(screen.queryByText('Sipariş kanalları')).not.toBeInTheDocument();
  fireEvent.click(screen.getByText('Yeni telefon siparişi'));
  expect(await screen.findByText('Uygun ürün bulunamadı.')).toBeVisible();
  expect(screen.getByRole('searchbox', { name: 'Ürün ara' })).toBeVisible();
  expect(screen.getByText('Siparişi aç')).toBeDisabled();
  fireEvent.click(screen.getByText('Vazgeç'));
  expect(screen.getByText('Şu anda sipariş yok')).toBeVisible();
});

const nameTaken = () => new ApiError(409, 'Bu telefon başka adla kayıtlı.', 'CUSTOMER_NAME_DIFFERENT', { conflicts: [{ row: 1, customerId: 'c1', name: 'Ayşe Örnek' }] });
/** Yeni müşteri formunu doldurup kaydeder. */
async function newCustomer(address = '') {
  fireEvent.click(screen.getByText('Yeni müşteri'));
  fireEvent.change(screen.getByLabelText('Ad'), { target: { value: 'Fatma' } });
  fireEvent.change(screen.getByLabelText('Telefon'), { target: { value: '05551112233' } });
  if (address) fireEvent.change(screen.getByLabelText('Adres'), { target: { value: address } });
  fireEvent.click(screen.getByText('Kaydet'));
}

it.each([['Kayıtlı adı koru: Ayşe Örnek', 'KEEP'], ['Adı değiştir: Fatma', 'UPDATE']])('telefon başka adla kayıtlıysa hangi adın kalacağı sorulur: %s', async (button, choice) => {
  const post = vi.fn(async (path: string, body: { onNameConflict?: string }) => {
    if (path === '/customer' && !body.onNameConflict) throw nameTaken();
    return [];
  });
  render(<AddressBook api={{ get: vi.fn(), post } as never} />);
  await newCustomer();
  expect(await screen.findByText('Bu telefon "Ayşe Örnek" adına kayıtlı. Hangi ad kalsın?')).toBeVisible();
  expect(screen.queryByText('Bu telefon başka adla kayıtlı.')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: button }));
  await waitFor(() => expect(post).toHaveBeenCalledWith('/customer', expect.objectContaining({ name: 'Fatma', phone: '05551112233', onNameConflict: choice })));
  expect(await screen.findByText('Adres defteri güncellendi.')).toBeVisible();
});

it('ad ya da telefon düzeltilince ad sorusu kalkar', async () => {
  const post = vi.fn(async (path: string) => { if (path === '/customer') throw nameTaken(); return []; });
  render(<AddressBook api={{ get: vi.fn(), post } as never} />);
  await newCustomer();
  await screen.findByText(/Hangi ad kalsın/);
  fireEvent.change(screen.getByLabelText('Telefon'), { target: { value: '05551112234' } });
  expect(screen.queryByText(/Hangi ad kalsın/)).toBeNull();
});

it('sipariş alırken kaydedilen adres seçili gelir; adressiz kayıtta seçim kasiyerindir', async () => {
  const saved = { id: 'c1', name: 'Fatma', kind: 'Bireysel', phone: '905551112233', addresses: [{ id: 'eski', address: 'Eski Sok. 1' }, { id: 'yeni', address: 'Gül Sok. 5' }] };
  const post = vi.fn(async (path: string, body: { query?: string }) => (path === '/customers' && body.query === '05551112233' ? [saved] : []));
  const pick = vi.fn();
  render(<AddressBook api={{ get: vi.fn(), post } as never} onPick={pick} />);
  await newCustomer(' Gül Sok. 5 ');
  await waitFor(() => expect(pick).toHaveBeenCalledWith(saved, saved.addresses[1]));
  pick.mockClear();
  await newCustomer();
  expect(await screen.findByText('Gel-al seç')).toBeVisible();
  expect(pick).not.toHaveBeenCalled();
});

it('kısa müşteri aramasını Enter ile bitirir, telefon alanları sayısal girişe uygundur', async () => {
  const post = vi.fn().mockResolvedValue([]);
  render(<AddressBook api={{ get: vi.fn(), post }} />);
  const field = screen.getByRole('searchbox', { name: 'Müşteri ara' });
  field.focus();
  fireEvent.change(field, { target: { value: 'Ece' } });
  fireEvent.keyDown(field, { key: 'Enter' });
  expect(field).not.toHaveFocus();
  await waitFor(() => expect(post).toHaveBeenCalledWith('/customers', { query: 'Ece' }));
  fireEvent.click(screen.getByText('Yeni müşteri'));
  for (const label of ['Telefon', 'İrtibat telefonu']) expect(screen.getByLabelText(label)).toHaveAttribute('type', 'tel');
});

it('ret nedeni eksikse seçim menüsünü zorla açmadan açıklamayı gösterir', async () => {
  const { api, post } = setup();
  render(<DeliveryScreen {...props} api={api} />);
  fireEvent.click(await screen.findByText(/Acil · 11 dk/));
  fireEvent.click(screen.getByText('Reddet'));
  expect(screen.getByText('İptal ve ret nedeni')).toHaveFocus();
  expect(screen.getByLabelText(/Ret, iptal veya başarısız/)).toBeVisible();
  expect(post).not.toHaveBeenCalledWith('/orders/d', expect.anything());
});

it('teslim notunda Enter ödeme ve siparişi tetiklemez', async () => {
  const { api, post } = setup();
  post.mockResolvedValue([]);
  render(<DeliveryScreen {...props} api={api} />);
  fireEvent.click(await screen.findByText('Telefon siparişi'));
  const note = await screen.findByLabelText('Teslim notu');
  note.focus();
  fireEvent.change(note, { target: { value: 'Kapıya as' } });
  expect(fireEvent.keyDown(note, { key: 'Enter' })).toBe(false);
  expect(note).not.toHaveFocus();
  expect(note).toHaveValue('Kapıya as');
  expect(post).not.toHaveBeenCalledWith('/orders', expect.anything());
});

it('yatay iPad’de ürün araması ve müşteri telefonu yalnız bir kasa klavyesiyle yazılır', async () => {
  vi.stubGlobal('navigator', { platform: 'MacIntel', maxTouchPoints: 5, userAgent: 'Mozilla/5.0 (Macintosh) Safari', language: 'tr-TR' });
  vi.stubGlobal('innerWidth', 1024);
  vi.stubGlobal('innerHeight', 768);
  try {
    const { api, post } = setup();
    post.mockResolvedValue([]);
    render(<OskProvider enabled={false}><DeliveryScreen {...props} api={api} /></OskProvider>);
    fireEvent.click(await screen.findByText('Telefon siparişi'));
    expect(screen.queryByRole('group', { name: /Ekran klavyesi/ })).toBeNull();
    const search = screen.getByRole('searchbox', { name: 'Ürün ara' });
    expect(search).toHaveAttribute('inputmode', 'none');
    fireEvent.click(search);
    const letters = await screen.findByRole('group', { name: /Ürün ara/ });
    fireEvent.click(within(letters).getByRole('button', { name: 'ç' }));
    expect(search).toHaveValue('ç');
    fireEvent.click(within(letters).getByRole('button', { name: 'Tamam' }));
    fireEvent.click(screen.getByText('Yeni müşteri'));
    const phone = screen.getByLabelText('Telefon');
    expect(phone).toHaveAttribute('inputmode', 'none');
    fireEvent.click(phone);
    const numbers = await screen.findByRole('group', { name: /Telefon/ });
    expect(within(numbers).queryByRole('button', { name: 'ç' })).toBeNull();
    fireEvent.click(within(numbers).getByRole('button', { name: '5' }));
    fireEvent.click(within(numbers).getByRole('button', { name: 'Tamam' }));
    expect(phone).toHaveValue('5');
    expect(post).not.toHaveBeenCalledWith('/customer', expect.anything());
  } finally { vi.unstubAllGlobals(); }
});

it('köprü açıkken kasadan yapay sipariş eklenemez ve kurye sipariş çekmez', async () => {
  const { api, post } = setup(undefined, { ...board, bridgeMode: true, bridgePlatforms: ['GETIR'] });
  post.mockResolvedValue({ imported: 0 });
  const view = render(<DeliveryScreen {...props} api={api} courier />);
  expect(await screen.findByText('Teslimatlarım')).toBeVisible();
  await screen.findByText('Kurye vardiyaları');
  expect(post).not.toHaveBeenCalled();
  view.unmount();
  render(<DeliveryScreen {...props} api={api} />);
  await waitFor(() => expect(post).toHaveBeenCalledWith('/sync/GETIR', {}));
  expect(screen.queryByText('Platform siparişi dene')).not.toBeInTheDocument();
  post.mockResolvedValue([]);
  fireEvent.click(screen.getByText('Telefon siparişi'));
  await screen.findByText('Uygun ürün bulunamadı.');
  expect(screen.queryByLabelText('Kaynak')).not.toBeInTheDocument();
});

it('deneme anahtarını yeni platform bağlantısında geçerli göstermez', () => {
  const p = { bridgeMode: true, labels: { GETIR: 'Getir' }, items: [] } as unknown as Panel;
  const c = { configured: true, platform: 'GETIR', enabled: true, autoAccept: true } as Panel['platforms'][number];
  render(<Connection p={p} c={c} api={{ get: vi.fn(), post: vi.fn() }} save={vi.fn()} />);
  expect(screen.getByText('Kurulum gerekli')).toBeVisible();
  expect(screen.getByText('Bağlantıyı sına')).toBeDisabled();
  expect(screen.getByLabelText('Aracı servis test anahtarı')).toBeRequired();
  expect(screen.getByLabelText('Otomatik kabul')).not.toBeChecked();
  expect(screen.getByLabelText('Bu kanaldan sipariş al')).not.toBeChecked();
});

it('hazır teslim notu ikinci dokunuşta kalkar, sınıra sığmayan talimat yarım eklenmez', async () => {
  const { api, post } = setup();
  post.mockResolvedValue([]);
  render(<DeliveryScreen {...props} api={api} />);
  fireEvent.click(await screen.findByText('Telefon siparişi'));
  const field = await screen.findByLabelText('Teslim notu');
  const button = screen.getByRole('button',{name:'Zili çalma'});
  const text = 'x'.repeat(288);
  fireEvent.change(field, {target:{value:text}});
  expect(button).toBeDisabled();
  fireEvent.click(button);
  expect(field).toHaveValue(text);
  fireEvent.change(field, {target:{value:'Arka kapı'}});
  fireEvent.click(button);
  expect(field).toHaveValue('Arka kapı · Zili çalma');
  expect(button).toHaveAttribute('aria-pressed','true');
  fireEvent.click(button);
  expect(field).toHaveValue('Arka kapı');
  expect(post).not.toHaveBeenCalledWith('/orders', expect.anything());
});

it('açık platform iptallerini tek dokunuşla süzer',async()=>{
  const {api,get}=setup(undefined,{...board,counts:{ALL:30,REMOTE_STOP:1}});
  render(<DeliveryScreen {...props} api={api}/>);
  fireEvent.click(await screen.findByRole('button',{name:'Platform iptali bekliyor · 1'}));
  await waitFor(()=>expect(get).toHaveBeenCalledWith('?filter=REMOTE_STOP&page=0'));
});

it.each([['ESTIMATED', 'Tahmini teslim'], ['CHOSEN', 'Seçilen teslim saati'], ['UNKNOWN', 'Kayıtlı saat']])(
  'kart ve ayrıntı ekranında saat kaynağı %s', async (timeSource, label) => {
    const { api } = setup(undefined, { ...board, orders: [{ ...row, timeSource }] });
    render(<DeliveryScreen {...props} api={api} />);
    fireEvent.click(await screen.findByText(new RegExp(label)));
    expect(screen.getAllByText(new RegExp(label))).toHaveLength(2);
  });

it('şubede onay fişi kapalıyken iptal kuralını ayrı gösterir', () => {
  const p = { ...board, branch: { ...board.branch, printOnAccept: false, couriers: [] },
    printPolicy: { delivery: 'OFF', takeaway: 'NO_RULE', cancelDelivery: 'ON', cancelTakeaway: 'OFF' } } as unknown as Panel;
  render(<BranchSettings p={p} save={vi.fn()} />);
  const status = screen.getByRole('status');
  expect(status).toHaveTextContent('Onay fişi · Paket şubede kapalı');
  expect(status).toHaveTextContent('İptal fişi · Paket kural etkin');
  fireEvent.click(screen.getByLabelText('Onaydan sonra paket çıktısı'));
  expect(status).toHaveTextContent('Onay fişi · Paket işletmede kapalı · Gel-al eşleşen yazdırma kuralı yok');
  expect(status).toHaveTextContent('İptal fişi · Paket kural etkin');
});

it('kurye başına paket sınırını kaydeder; eski sunucuda ve kurye ataması kapalıyken göndermez', () => {
  const branch = { ...board.branch, assign: true, couriers: [], courierLimit: 4, minimum: 15000, alertMinutes: 10, retention: 90 };
  const save = vi.fn();
  const view = render(<BranchSettings p={{ ...board, acceptsZones: true, branch } as unknown as Panel} save={save} />);
  const limit = screen.getByLabelText('Kurye başına en çok paket (0: sınır yok)');
  expect(limit).toHaveValue(4);
  fireEvent.change(limit, { target: { value: '6' } });
  // En az sepet TL yazılır, kuruş gider.
  expect(screen.getByLabelText('En az sepet (TL)')).toHaveValue('150');
  fireEvent.change(screen.getByLabelText('En az sepet (TL)'), { target: { value: '175,50' } });
  const submit = () => fireEvent.click(screen.getByRole('button', { name: 'Şube kurallarını kaydet' }));
  submit();
  expect(save).toHaveBeenLastCalledWith('/settings', expect.objectContaining({ courierLimit: 6, minimum: 17550 }));
  fireEvent.change(screen.getByLabelText('En az sepet (TL)'), { target: { value: 'yüz' } });
  submit();
  expect(save).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('alert')).toHaveTextContent('En az sepeti TL olarak yazın');
  fireEvent.change(screen.getByLabelText('En az sepet (TL)'), { target: { value: '0' } });
  fireEvent.click(screen.getByLabelText('Kendi kuryeme ata'));
  submit();
  expect(save.mock.calls[1][1]).not.toHaveProperty('courierLimit');
  view.unmount();
  render(<BranchSettings p={{ ...board, branch } as unknown as Panel} save={save} />);
  expect(screen.queryByLabelText(/Kurye başına en çok paket/)).toBeNull();
  submit();
  expect(save.mock.calls[2][1]).not.toHaveProperty('courierLimit');
});

it('kurye servisi için etkisiz fiyat ve süre ayarlarını göstermez, mevcut değerleri korur', () => {
  const save = vi.fn();
  const p = { labels: { MAXIJETT: 'MaxiJett' } } as unknown as Panel;
  const c = { platform: 'MAXIJETT', configured: true, remoteBranch: 's', minutes: 25, alertMinutes: 2, commissionBp: 1000 } as Panel['platforms'][number];
  render(<Connection p={p} c={c} api={{ get: vi.fn(), post: vi.fn() }} save={save} />);
  fireEvent.click(screen.getByText('MaxiJett'));
  expect(screen.queryByLabelText(/Yanıt uyarısı|Varsayılan hazırlık|Komisyon/)).toBeNull();
  fireEvent.click(screen.getByText('Ayarları kaydet'));
  expect(save).toHaveBeenCalledWith('/platform', expect.objectContaining({ minutes: 25, alertMinutes: 2, commissionBp: 1000 }));
});

it('kısa adları otomatik arar, arama değişince önceki müşteri seçilemez ve biçimli numara yeniden yazılmaz',async()=>{
  const post=vi.fn().mockResolvedValueOnce([{id:'1', name:'Ece',kind:'Bireysel',phone:'905000000000',addresses:[]}]).mockResolvedValue([]);
  render(<AddressBook api={{get:vi.fn(),post}} onPick={vi.fn()} />);
  const field=screen.getByLabelText('Müşteri ara');
  fireEvent.change(field,{target:{value:'Ece'}});
  expect(await screen.findByText('Gel-al seç')).toBeVisible();
  expect(post).toHaveBeenCalledWith('/customers',{query:'Ece'});
  fireEvent.change(field,{target:{value:'+90 (555) 111 22 33'}});
  expect(screen.queryByText('Gel-al seç')).toBeNull();
  expect(await screen.findByText('Eşleşen müşteri bulunamadı.')).toBeVisible();
  fireEvent.click(screen.getByText('Yeni müşteri'));
  expect(screen.getByLabelText('Telefon')).toHaveValue('+905551112233');
});

it.each([1,2])('%i uygun kurye varken yalnız kesin seçimi önerir ve atama için onay bekler',async count=>{
  const shifts=['Ece','Can','Ada','Ali'].map((name,i)=>({id:'s'+i,membershipId:'m'+i,name,active:0,daily:1,closedAt:i===3?at:null}));
  const {api,post}=setup(undefined,{...board,staff:[...shifts.slice(0,count),shifts[3]],couriers:shifts,
    orders:[{...row,courier:'OWN',status:'READY',nextActions:['call']}]});
  render(<DeliveryScreen {...props} api={api}/>);
  fireEvent.click(await screen.findByText(/Acil · 11 dk/));
  expect(screen.queryByRole('button',{name:/^Ada ·/})).toBeNull();
  expect(screen.queryByRole('button',{name:/^Ali ·/})).toBeNull();
  if(count===2){
    expect(screen.getByText('Kurye çağır')).toBeDisabled();
    fireEvent.click(screen.getByRole('button',{name:/^Ece ·/}));
  }
  expect(post).not.toHaveBeenCalledWith('/orders/d',expect.anything());
  fireEvent.click(screen.getByRole('button',{name:'Kurye çağır · Ece'}));
  await waitFor(()=>expect(post).toHaveBeenCalledWith('/orders/d', expect.objectContaining({action:'call',shiftId:'s0'})));
});

it.each([['EXPIRED', /gün sonunu tamamlayın/], ['NOT_OPENED', /Yeni kasayı açın/]] as const)('nakit teslimde kasa uyarısı doğru sırayı gösterir (%s)', async (reason, label) => {
  const orders = [{ ...row, status: 'ARRIVED', remoteCancelled: false, nextActions: ['deliver'] }];
  const { api, post } = setup(undefined, { ...board, orders });
  render(<DeliveryScreen {...props} api={api} />);
  fireEvent.click(await screen.findByText(/Acil · 11 dk/));
  post.mockRejectedValueOnce(new ApiError(409, 'Kasa gerekli', 'DRAWER_REQUIRED', { reason }));
  fireEvent.click(screen.getByText('Teslim edildi'));
  expect(await screen.findByText(label)).toBeVisible();
  expect(post.mock.calls.filter(([path]) => path === '/orders/d')).toEqual([
    ['/orders/d', expect.objectContaining({ action: 'deliver' })],
  ]);
});

it('süzgeç değişirken yanıt beklenir: ekran sökülmez, acil zili yeniden çalmaz, bildirim kaydı yinelenmez', async () => {
  const tone = { frequency: { value: 0 }, connect: (x: unknown) => x, start: vi.fn(), stop: vi.fn(), onended: null };
  const gain = { gain: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() }, connect: vi.fn() };
  const audio = vi.fn(function () { return { currentTime: 0, destination: {}, createOscillator: () => tone, createGain: () => gain, close: vi.fn() }; });
  vi.stubGlobal('AudioContext', audio);
  try {
    const { api, get, post } = setup(undefined, { ...board, urgent: ['d'] });
    render(<DeliveryScreen {...props} api={api} />);
    await screen.findByText(/Acil · 11 dk/);
    expect(audio).toHaveBeenCalledTimes(1);
    const read = get.getMockImplementation()!;
    let answer!: () => void;
    get.mockImplementation((path: string) => path === '/inbox' ? read(path)
      : new Promise(resolve => { answer = () => resolve({ ...board, urgent: ['d'], orders: [] }); }));
    fireEvent.click(screen.getByRole('button', { name: /^Bekleyen · 26/ }));
    expect(screen.getByRole('button', { name: /^Bekleyen · 26/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByText('Yükleniyor…')).toBeNull();
    await waitFor(() => expect(answer).toBeTypeOf('function'));
    await act(async () => { answer(); });
    expect(await screen.findByText('Bu grupta sipariş yok.')).toBeVisible();
    expect(audio).toHaveBeenCalledTimes(1);
    expect(post.mock.calls.filter(([path]) => path === '/push')).toHaveLength(1);
  } finally { vi.unstubAllGlobals(); }
});

it('hesap değişince süzgeç için tutulan liste gösterilmez', async () => {
  const first = setup();
  const view = render(<DeliveryScreen {...props} api={first.api} />);
  await screen.findByText(/Acil · 11 dk/);
  const second = setup();
  second.get.mockImplementation(() => new Promise(() => {}));
  view.rerender(<DeliveryScreen {...props} api={second.api} />);
  expect(screen.queryByText(/Acil · 11 dk/)).toBeNull();
  expect(screen.getByText('Yükleniyor…')).toBeVisible();
});

describe('Platform hazırlama süresi', () => {
  const config = { ...board, platforms: [{ platform: 'GETIR', state: 'OPEN', minutes: 10 }], prepMinutes: [10, 25] };
  async function start() {
    fireEvent.click(await screen.findByText('Sipariş kanalları'));
    fireEvent.click(screen.getByRole('button', { name: /Getir.*Hazırlama süresi.*10 dk/ }));
    return within(screen.getByRole('dialog', { name: /Getir/ }));
  }

  const unsupported: object[] = [
    { ...config, canManage: false }, board, { ...config, prepMinutes: [] },
    { ...config, platforms: [{ platform: 'GETIR', state: 'OPEN' }] },
  ];
  it.each(unsupported)('yetki veya sunucu desteği yoksa süre değiştirilmez %#', async data => {
    const { api } = setup(undefined, data);
    render(<DeliveryScreen {...props} api={api} />);
    fireEvent.click(await screen.findByText('Sipariş kanalları'));
    expect(screen.queryByRole('button', { name: /Getir.*Hazırlama süresi/ })).toBeNull();
  });

  it.each([false, true])('yalnız sunucudaki seçeneklerle, bir kez kaydeder ve panodan doğrular (yanıt kaybı %s)', async lost => {
    const data = structuredClone(config);
    const { api, post } = setup(undefined, data);
    post.mockImplementation(async (path: string) => {
      if (path !== '/prep-time') return {};
      data.platforms = [{ ...data.platforms[0], minutes: 25 }];
      if (lost) throw new Error('Bağlantı kesildi');
      return { ok: true };
    });
    render(<DeliveryScreen {...props} api={api} />);
    const d = await start();
    const save = d.getByRole('button', { name: 'Kaydet' });
    expect(save).toBeDisabled();
    expect(d.queryByText('20 dk')).toBeNull();
    fireEvent.click(d.getByText('25 dk'));
    expect(post.mock.calls.filter(([path]) => path !== '/push')).toEqual([]);
    await act(async () => { fireEvent.click(save); fireEvent.click(save); });
    expect(post.mock.calls.filter(([path]) => path !== '/push')).toEqual([['/prep-time', { platform: 'GETIR', minutes: 25 }]]);
    expect(await screen.findByRole('button', { name: /Getir.*Hazırlama süresi.*25 dk/ })).toBeVisible();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('vazgeçince süre ve kanal aynı kalır, kurye bağlantısında süre çıkmaz', async () => {
    const { api, post } = setup(undefined, { ...config, labels: { GETIR: 'Getir', MAXIJETT: 'MaxiJett' },
      platforms: [...config.platforms, { platform: 'MAXIJETT', state: 'OPEN', minutes: 10 }] });
    render(<DeliveryScreen {...props} api={api} />);
    const d = await start();
    fireEvent.click(d.getByText('25 dk'));
    fireEvent.click(d.getByText('Vazgeç'));
    expect(screen.queryByRole('button', { name: /MaxiJett.*Hazırlama süresi/ })).toBeNull();
    expect(screen.getByRole('button', { name: /Getir.*Hazırlama süresi.*10 dk/ })).toBeVisible();
    expect(post.mock.calls.filter(([path]) => path !== '/push')).toEqual([]);
  });

  it('pano eski süreyi döndürürse başarı göstermez ve otomatik tekrar etmez', async () => {
    const { api, post } = setup(undefined, config);
    render(<DeliveryScreen {...props} api={api} />);
    const d = await start();
    fireEvent.click(d.getByText('25 dk'));
    fireEvent.click(d.getByText('Kaydet'));
    expect(await d.findByRole('alert')).toBeVisible();
    expect(post.mock.calls.filter(([path]) => path !== '/push')).toHaveLength(1);
    fireEvent.click(d.getByText('Vazgeç'));
    expect(screen.getByRole('button', { name: /Getir.*Hazırlama süresi.*10 dk/ })).toBeVisible();
  });
});

it('bölge denetimi: dolu kurye seçilemez, otomatik atama görevli kimliği göndermez', async () => {
  const shifts = ['Ece', 'Can'].map((name, i) => ({ id: 's' + i, membershipId: 'm' + i, name, full: i === 0, active: 1, daily: 1 }));
  const { api, post } = setup(undefined, { ...board, acceptsZones: true, staff: shifts, couriers: shifts,
    orders: [{ ...row, courier: 'OWN', status: 'READY', nextActions: ['call'] }] });
  render(<DeliveryScreen {...props} api={api}/>);
  fireEvent.click(await screen.findByText(/Acil · 11 dk/));
  expect(screen.getByRole('button', { name: /^Ece ·/ })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Otomatik ata' }));
  fireEvent.click(screen.getByRole('button', { name: /^Kurye çağır/ }));
  await waitFor(() => expect(post).toHaveBeenCalledWith('/orders/d', expect.objectContaining({ action: 'call', auto: true })));
  expect(post.mock.calls.find(([p]) => p === '/orders/d')![1].shiftId).toBeUndefined();
});

it('yalnız bütün adresleri alan bölge varken mahalle sorulmaz', async () => {
  const customer = { id: 'c', phone: '905551112233', kind: 'Bireysel', name: 'Ece', addresses: [{ id: 'a', address: 'Sahil cad. 1' }] };
  const get = vi.fn().mockResolvedValue({ zones: [{ active: true, neighborhoods: [] }] });
  render(<AddressBook api={{ get, post: vi.fn().mockResolvedValue([customer]) }} zonesActive/>);
  fireEvent.click(await screen.findByText('Düzenle'));
  await waitFor(() => expect(get).toHaveBeenCalled());
  expect(screen.queryByRole('combobox', { name: 'Mahalle' })).toBeNull();
});

it('bölge denetimi: düzenlenen adrese yalnız etkin bölgenin mahallesi gönderilir', async () => {
  const customer = { id: 'c', phone: '905551112233', kind: 'Bireysel', name: 'Ece',
    addresses: [{ id: 'a', address: 'Sahil cad. 1', neighborhood: 'Merkez' }] };
  const post = vi.fn().mockResolvedValue([customer]);
  const get = vi.fn().mockResolvedValue({ zones: [
    { active: false, neighborhoods: ['Eski'] }, { active: true, neighborhoods: ['Merkez', 'Çınar'] },
  ] });
  render(<AddressBook api={{ get, post }} zonesActive/>);
  fireEvent.click(await screen.findByText('Düzenle'));
  await screen.findByRole('option', { name: 'Çınar' });
  expect(screen.queryByRole('option', { name: 'Eski' })).toBeNull();
  const field = screen.getByRole('combobox', { name: 'Mahalle' });
  expect(field).toHaveValue('Merkez');
  fireEvent.change(field, { target: { value: 'Çınar' } });
  fireEvent.click(screen.getByRole('button', { name: 'Kaydet' }));
  await waitFor(() => expect(post).toHaveBeenCalledWith('/customer', expect.objectContaining({ addressId: 'a', neighborhood: 'Çınar' })));
});

it('kurye bekleme süresi ilk kurulumda kapalıdır, yalnız kendi kuryesinde 0–180 dakika kaydedilir', () => {
  const branch = { ...board.branch, couriers: [], minimum: 0, alertMinutes: 10, retention: 90 };
  const save = vi.fn();
  const content = (extra: object) => <BranchSettings p={{ ...board, branch: { ...branch, ...extra } } as unknown as Panel} save={save} />;
  const view = render(content({ courierMinutes: 0 }));
  const input = screen.getByLabelText(/Kurye bekleme uyarısı/);
  expect(input).toHaveValue(0);
  const submit = () => fireEvent.click(screen.getByRole('button', { name: 'Şube kurallarını kaydet' }));
  for (const value of ['-1', '181', '2.5', '']) {
    fireEvent.change(input, { target: { value } });
    submit();
    expect(save).not.toHaveBeenCalled();
  }
  for (const value of [180, 6, 0]) {
    fireEvent.change(input, { target: { value: String(value) } });
    submit();
    expect(save).toHaveBeenLastCalledWith('/settings', expect.objectContaining({ courierMinutes: value }));
  }
  fireEvent.click(screen.getByLabelText('Kendi kuryeme ata'));
  expect(screen.queryByLabelText(/Kurye bekleme uyarısı/)).toBeNull();
  submit();
  expect(save.mock.calls[3][1]).not.toHaveProperty('courierMinutes');
  fireEvent.click(screen.getByLabelText('Kendi kuryeme ata'));
  view.rerender(content({}));
  expect(screen.queryByLabelText(/Kurye bekleme uyarısı/)).toBeNull();
  submit();
  expect(save.mock.calls[4][1]).not.toHaveProperty('courierMinutes');
});

it('kurye bekleme süresi sipariş yaşından ayrıdır, acil siparişte bir kez yeni uyarı verir', async () => {
  const tone = { frequency: { value: 0 }, connect: (x: unknown) => x, start: vi.fn(), stop: vi.fn() };
  const audio = vi.fn(function () { return { currentTime: 0, destination: {}, createOscillator: () => tone,
    createGain: () => ({ gain: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() }, connect: vi.fn() }), close: vi.fn() }; });
  vi.stubGlobal('AudioContext', audio);
  try {
    const ready = { ...row, courier: 'OWN', status: 'READY', nextActions: ['call'] };
    const data = { ...board, urgent: ['d'], courierLate: [] as string[], orders: [{ ...ready, courierWait: 4, courierLate: false }] };
    const { api, post, get } = setup(undefined, data);
    render(<DeliveryScreen {...props} api={api} />);
    await screen.findByText(/Acil · 11 dk/);
    await waitFor(() => expect(audio).toHaveBeenCalledTimes(1));
    expect(screen.queryByText(/Kurye bekliyor/)).toBeNull();
    const read = get.getMockImplementation()!;
    const refresh = async (tab: RegExp, wait: number, late: boolean) => {
      get.mockImplementation(async (path: string) => path === '/inbox' ? read(path) : {
        ...data, courierLate: late ? ['d'] : [], orders: [{ ...ready, courierLate: late, courierWait: late ? wait : null, age: wait + 10 }],
      });
      // Görsel sayaç çizildikten sonra çalışan ses etkisini de tamamla.
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: tab })); });
      await screen.findByText('Acil · ' + (wait + 10) + ' dk', { exact: false });
    };
    await refresh(/^Bekleyen · 26/, 6, true);
    expect(screen.getByText('Kurye bekliyor · 6 dk')).toBeVisible();
    expect(audio).toHaveBeenCalledTimes(2);
    await refresh(/^Tümü · 26/, 7, true);
    expect(screen.getByText('Kurye bekliyor · 7 dk')).toBeVisible();
    expect(audio).toHaveBeenCalledTimes(2);
    await refresh(/^Bekleyen · 26/, 8, false);
    expect(screen.queryByText(/Kurye bekliyor/)).toBeNull();
    expect(audio).toHaveBeenCalledTimes(2);
    expect(post.mock.calls.some(([path]) => path === '/orders/d')).toBe(false);
  } finally { vi.unstubAllGlobals(); }
});

it.each([true, false])('ses aygıtı açılamasa da paket panosu kullanılabilir, platform iptali %s', async remoteCancelled => {
  const audio = vi.fn(function () { throw new Error('Ses aygıtı kapalı'); });
  vi.stubGlobal('AudioContext', audio);
  try {
    const { api, post } = setup(undefined, { ...board, courierLate: ['d'], orders: [
      { ...row, courier: 'OWN', status: 'READY', urgent: false, courierWait: 6, courierLate: true, remoteCancelled },
    ] });
    render(<DeliveryScreen {...props} api={api} />);
    expect(await screen.findByText(remoteCancelled ? 'Platform iptali · Hazırlamayın' : 'Kurye bekliyor · 6 dk')).toBeVisible();
    expect(audio).toHaveBeenCalledTimes(remoteCancelled ? 0 : 1);
    if (remoteCancelled) expect(screen.queryByText(/Kurye bekliyor/)).toBeNull();
    expect(post.mock.calls.map(([path]) => path)).toEqual(['/push']);
  } finally { vi.unstubAllGlobals(); }
});

it('arayan müşteriyi alırken başka sipariş açılıp çağrının kaybolmasına izin vermez', async () => {
  const { api, post } = setup({ calls: [{ id: 'a', kind: 'PHONE', phone: '905000000000' }], requests: [], tables: [] });
  let release!: () => void;
  post.mockImplementation((path: string) => path === '/answer/a' ? new Promise<void>(resolve => { release = resolve; }) : Promise.resolve([]));
  render(<DeliveryScreen {...props} api={api} />);
  fireEvent.click(await screen.findByText('Müşteriyi ara'));
  expect(screen.getByRole('button', { name: 'Telefon siparişi' })).toBeDisabled();
  expect(screen.getByText('Çağrıyı kapat')).toBeDisabled();
  await act(async () => release());
  expect(await screen.findByLabelText('Müşteri ara')).toHaveValue('905000000000');
});

describe('Paket adisyonunun belge türü', () => {
  function start(ticketStatus: string | undefined, nextActions: string[], remoteCancelled = false) {
    const order = { ...row, channel: 'MOBILE', status: 'ARRIVED', ticketId: 't', ticketStatus, nextActions, remoteCancelled };
    const { api, get, post } = setup(undefined, { ...board, orders: [order] });
    const fiscal = { post: vi.fn().mockResolvedValue({ states: [] }), get: vi.fn().mockResolvedValue({ documents: [], offices: [] }) };
    render(<DeliveryScreen {...props} api={{ ...api, fiscal } as unknown as PosApi} />);
    return { order, get, post, fiscal };
  }

  it.each([
    ['OPEN', [], 'e-Adisyon', 'e-Arşiv'],
    ['PAID', ['arrive'], 'e-Arşiv', 'e-Adisyon'],
  ] as const)('%s için teslimat düğmesinden bağımsız belge seçer', async (status, actions, shown, hidden) => {
    start(status, [...actions]);
    fireEvent.click(await screen.findByText(/Acil · 11 dk/));
    fireEvent.click(await screen.findByText('ÖKC ve belge'));
    await screen.findByLabelText('VKN / TCKN');
    expect(screen.queryByText(hidden)).toBeNull();
    expect(screen.getByText(shown)).toBeVisible();
  });

  it.each([undefined, 'UNKNOWN', 'MERGED', 'CANCELLED'])('%s durumunda belge açmaz', async status => {
    const { fiscal } = start(status, ['deliver']);
    fireEvent.click(await screen.findByText(/Acil · 11 dk/));
    expect(screen.queryByText('ÖKC ve belge')).toBeNull();
    expect(fiscal.get).not.toHaveBeenCalled();
    if (status === 'MERGED' || status === 'CANCELLED') expect(screen.queryByText('Teslim edildi')).toBeNull();
  });

  it('platform iptali ödenmiş adisyonda bile belge açmaz', async () => {
    const { fiscal } = start('PAID', ['fail'], true);
    fireEvent.click(await screen.findByText('Platform iptali · Hazırlamayın'));
    expect(screen.queryByText('ÖKC ve belge')).toBeNull();
    expect(fiscal.get).not.toHaveBeenCalled();
  });

  it('yenilemede adisyon durumu kaybolursa açık belgeyi kapatır', async () => {
    const { order, get, fiscal } = start('OPEN', []);
    fireEvent.click(await screen.findByText(/Acil · 11 dk/));
    fireEvent.click(await screen.findByText('ÖKC ve belge'));
    await screen.findByText('e-Adisyon');
    get.mockResolvedValueOnce({ ...board, orders: [{ ...order, ticketStatus: undefined }] });
    fireEvent.click(screen.getByText('Yenile'));
    await waitFor(() => expect(screen.queryByText('e-Adisyon')).toBeNull());
    expect(screen.queryByText('e-Arşiv')).toBeNull();
    expect(fiscal.post).not.toHaveBeenCalledWith('document/t', expect.anything());
  });

  it.each(['MERGED', 'CANCELLED'])('%s olunca eski fiş hatasından teslimat tekrar edilemez', async status => {
    const { order, get, post } = start('OPEN', ['deliver']);
    fireEvent.click(await screen.findByText(/Acil · 11 dk/));
    post.mockRejectedValueOnce(new ApiError(409, 'Fiş hatası', 'POS_DELIVERY_RECEIPT'));
    fireEvent.click(screen.getByText('Teslim edildi'));
    await screen.findByText('Yeniden dene');
    get.mockResolvedValueOnce({ ...board, orders: [{ ...order, ticketStatus: status }] });
    fireEvent.click(screen.getByText('Yenile'));
    await waitFor(() => expect(screen.queryByText('Yeniden dene')).toBeNull(), { timeout: 1200 });
    expect(screen.queryByText('Teslim edildi')).toBeNull();
    expect(post.mock.calls.filter(([url]) => url === '/orders/d')).toHaveLength(1);
  });
});

describe('Paket tesliminde yinelenen istekler', () => {
  const first = { ...row, collected: false, ticketId: 't', ticketStatus: 'OPEN', status: 'ARRIVED', nextActions: ['deliver'] };
  const second = { ...first, id: 'other', ticketId: 'other-ticket', number: 43, age: 15 };
  function open() {
    const { api, post, get } = setup(undefined, { ...board, orders: [first, second] });
    render(<DeliveryScreen {...props} api={api} />);
    return { post, get };
  }

  it('başka siparişe geçip dönünce bekleyen teslimat ikinci kez gönderilmez', async () => {
    const { post } = open();
    let finish!: () => void;
    const pending = new Promise<void>(resolve => { finish = resolve; });
    fireEvent.click(await screen.findByText(/Acil · 11 dk/));
    post.mockReturnValueOnce(pending);
    fireEvent.click(screen.getByText('Teslim edildi'));
    expect(screen.getByText('Gönderiliyor…')).toBeVisible();
    fireEvent.click(screen.getByText(/Acil · 15 dk/));
    expect(screen.getByText('Teslim edildi')).toBeEnabled();
    fireEvent.click(screen.getByText(/Acil · 11 dk/));
    fireEvent.click(screen.getByText('Teslim edildi'));
    await act(async () => { finish(); await pending; });
    expect(post.mock.calls.filter(([url]) => url === '/orders/d')).toHaveLength(1);
  });

  it.each([
    { total: 12500 }, { lines: [{ name: 'Başka ürün', quantity: 1, total: 12000 }] }, { ticketId: 'yeni' }, { ticketStatus: 'PAID' }, { collected: true },
    { paymentChannel: 'CASH' }, { nextActions: [] }, { remoteCancelled: true }, { status: 'DELIVERED' },
  ])('diğer kasada sipariş değişince eski fiş tekrarını göndermez (%j)', async change => {
    const { post, get } = open();
    fireEvent.click(await screen.findByText(/Acil · 11 dk/));
    post.mockRejectedValueOnce(new ApiError(409, 'Fiş reddedildi', 'POS_DELIVERY_RECEIPT'));
    fireEvent.click(screen.getByText('Teslim edildi'));
    const retry = await screen.findByText('Yeniden dene');
    get.mockResolvedValueOnce({ ...board, orders: [{ ...first, ...change }] });
    await act(async () => { fireEvent.click(retry); });
    expect(post.mock.calls.filter(([url]) => url === '/orders/d')).toHaveLength(1);
  });

  it('fiş hatası açıkken tutar değişmişse eski pencereyle tekrar edilemez', async () => {
    const { post, get } = open();
    fireEvent.click(await screen.findByText(/Acil · 11 dk/));
    post.mockRejectedValueOnce(new ApiError(409, 'Fiş reddedildi', 'POS_DELIVERY_RECEIPT'));
    fireEvent.click(screen.getByText('Teslim edildi'));
    await screen.findByText('Yeniden dene');
    get.mockResolvedValueOnce({ ...board, orders: [{ ...first, total: 12500 }] });
    fireEvent.click(screen.getByText('Yenile'));
    await waitFor(() => expect(screen.queryByText('Yeniden dene')).toBeNull());
    expect(post.mock.calls.filter(([url]) => url === '/orders/d')).toHaveLength(1);
  });

  it('fiş tekrarı öncesi durum sorgusu kesilirse teslimat göndermez', async () => {
    const { post, get } = open();
    fireEvent.click(await screen.findByText(/Acil · 11 dk/));
    post.mockRejectedValueOnce(new ApiError(409, 'Fiş reddedildi', 'POS_DELIVERY_RECEIPT'));
    fireEvent.click(screen.getByText('Teslim edildi'));
    const retry = await screen.findByText('Yeniden dene');
    get.mockRejectedValueOnce(new TypeError('Kesildi'));
    await act(async () => { fireEvent.click(retry); });
    expect(post.mock.calls.filter(([url]) => url === '/orders/d')).toHaveLength(1);
  });

  it.each([true, false])('fiş sorgusunda çift dokunuş tek sorgu yapar, kapatılırsa yazmaz (kapat %s)', async close => {
    const { post, get } = open();
    fireEvent.click(await screen.findByText(/Acil · 11 dk/));
    post.mockRejectedValueOnce(new ApiError(409, 'Fiş reddedildi', 'POS_DELIVERY_RECEIPT'));
    fireEvent.click(screen.getByText('Teslim edildi'));
    const retry = await screen.findByText('Yeniden dene');
    const before = get.mock.calls.length;
    let finish!: () => void;
    const pending = new Promise<void>(resolve => { finish = resolve; });
    get.mockReturnValueOnce(pending.then(() => ({ ...board, orders: [first] })));
    fireEvent.click(retry);
    fireEvent.click(retry);
    expect(get.mock.calls).toHaveLength(before + 1);
    if (close) fireEvent.click(within(screen.getByRole('dialog')).getByText('Kapat'));
    await act(async () => { finish(); await pending; });
    expect(post.mock.calls.filter(([url]) => url === '/orders/d')).toHaveLength(close ? 1 : 2);
  });

  it('fiş reddinde kasiyer yeniden deneyebilir, başarıdan sonra eski listeden tekrar gönderemez', async () => {
    const { post } = open();
    fireEvent.click(await screen.findByText(/Acil · 11 dk/));
    post.mockRejectedValueOnce(new ApiError(409, 'Fiş reddedildi', 'POS_DELIVERY_RECEIPT'));
    fireEvent.click(screen.getByText('Teslim edildi'));
    fireEvent.click(await screen.findByText('Yeniden dene'));
    await screen.findByText('İşlem tamamlandı');
    expect(screen.getByText('Teslim edildi')).toBeDisabled();
    expect(post.mock.calls.filter(([url]) => url === '/orders/d')).toHaveLength(2);
  });

  it('teslimat doğrulanınca ödenmiş hesabın belge düğmesi geri gelir', async () => {
    const { api, get } = setup(undefined, { ...board, orders: [first] });
    const fiscal = { post: vi.fn().mockResolvedValue({ states: [] }), get: vi.fn().mockResolvedValue({ documents: [], offices: [] }) };
    render(<DeliveryScreen {...props} api={{ ...api, fiscal } as unknown as PosApi} />);
    fireEvent.click(await screen.findByText(/Acil · 11 dk/));
    get.mockResolvedValueOnce({ ...board, orders: [{ ...first, ticketStatus: 'PAID', status: 'DELIVERED', nextActions: [] }] });
    fireEvent.click(screen.getByText('Teslim edildi'));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Teslim edildi' })).toBeNull());
    fireEvent.click(await screen.findByText('ÖKC ve belge'));
    expect(await screen.findByText('e-Arşiv')).toBeVisible();
    expect(screen.queryByText('e-Adisyon')).toBeNull();
  });

  it.each([new TypeError('Ağ kesildi'), new ApiError(408, 'Süre doldu'), new ApiError(502, 'Yanıt yok')])(
    'yanıt kaybolunca siparişe geri dönmek ikinci teslimat başlatmaz (%s)', async error => {
      const { post, get } = open();
      fireEvent.click(await screen.findByText(/Acil · 11 dk/));
      post.mockRejectedValueOnce(error);
      fireEvent.click(screen.getByText('Teslim edildi'));
      await screen.findByRole('alert');
      fireEvent.click(screen.getByText(/Acil · 15 dk/));
      expect(screen.getByText('Teslim edildi')).toBeEnabled();
      fireEvent.click(screen.getByText(/Acil · 11 dk/));
      fireEvent.click(screen.getByText('Teslim edildi'));
      expect(post.mock.calls.filter(([url]) => url === '/orders/d')).toHaveLength(1);
      const count = get.mock.calls.length;
      fireEvent.click(screen.getByText('Fişi kontrol ettim, durumu sorgula'));
      await waitFor(() => expect(screen.getByText('Teslim edildi')).toBeEnabled());
      expect(get.mock.calls.length).toBeGreaterThan(count);
      expect(post.mock.calls.filter(([url]) => url === '/orders/d')).toHaveLength(1);
    });

  it.each([{ ticketStatus: 'PAID' }, { collected: true }, { ticketStatus: undefined }, { ticketId: 'farklı' }, { total: 999 }, { paymentChannel: 'CASH' }, { nextActions: [] }, { remoteCancelled: true, nextActions: ['cancel'] }])(
    'belirsiz teslimatta yeni yanıt tekrar izni vermez (%j)', async change => {
      const { post, get } = open();
      fireEvent.click(await screen.findByText(/Acil · 11 dk/));
      post.mockRejectedValueOnce(new TypeError('Kesildi'));
      fireEvent.click(screen.getByText('Teslim edildi'));
      const check = await screen.findByText('Fişi kontrol ettim, durumu sorgula');
      get.mockResolvedValueOnce({ ...board, orders: [{ ...first, ...change }] });
      await act(async () => { fireEvent.click(check); });
      expect(screen.queryByText('Teslim edildi')?.closest('button')?.disabled ?? true).toBe(true);
      expect(post.mock.calls.filter(([url]) => url === '/orders/d')).toHaveLength(1);
    });

  it('durum sorgusu kesilirse kilidi korur, kesin teslimat gelince uyarıyı kaldırır', async () => {
    const { post, get } = open();
    fireEvent.click(await screen.findByText(/Acil · 11 dk/));
    post.mockRejectedValueOnce(new TypeError('Kesildi'));
    fireEvent.click(screen.getByText('Teslim edildi'));
    const check = await screen.findByText('Fişi kontrol ettim, durumu sorgula');
    await waitFor(() => expect(check).toBeEnabled());
    get.mockRejectedValueOnce(new TypeError('Kesildi'));
    await act(async () => { fireEvent.click(check); });
    expect(screen.getByText('Teslim edildi')).toBeDisabled();
    get.mockResolvedValueOnce({ ...board, orders: [{ ...first, status: 'DELIVERED', collected: true, ticketStatus: 'PAID', nextActions: [] }] });
    await act(async () => { fireEvent.click(check); });
    expect(screen.queryByText('Fişi kontrol ettim, durumu sorgula')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Teslim edildi' })).toBeNull();
    expect(post.mock.calls.filter(([url]) => url === '/orders/d')).toHaveLength(1);
  });

  it.each(['bekliyor', 'belirsiz', 'kaydedildi'])('aynı sekmede pano yeniden açılırsa teslimat korunur (%s)', async state => {
    const { api, post } = setup(undefined, { ...board, orders: [first, second] });
    const show = (terminalId: string) => render(<DeliveryScreen {...props} api={api} terminalId={terminalId} />);
    const initial = show(state);
    fireEvent.click(await screen.findByText(/Acil · 11 dk/));
    let finish!: () => void;
    const pending = new Promise<void>(resolve => { finish = resolve; });
    if (state === 'bekliyor') post.mockReturnValueOnce(pending);
    if (state === 'belirsiz') post.mockRejectedValueOnce(new TypeError('Kesildi'));
    fireEvent.click(screen.getByText('Teslim edildi'));
    await screen.findByText(state === 'bekliyor' ? 'Gönderiliyor…' : state === 'belirsiz' ? 'Fişi kontrol ettim, durumu sorgula' : 'İşlem tamamlandı');
    initial.unmount();
    const other = show('başka-terminal');
    fireEvent.click(await screen.findByText(/Acil · 11 dk/));
    expect(screen.getByText('Teslim edildi')).toBeEnabled();
    other.unmount();
    show(state);
    fireEvent.click(await screen.findByText(/Acil · 11 dk/));
    if (state === 'bekliyor') {
      await act(async () => { fireEvent.click(screen.getByText('Fişi kontrol ettim, durumu sorgula')); });
      expect(screen.getByText('Teslim edildi')).toBeDisabled();
    }
    fireEvent.click(screen.getByText('Teslim edildi'));
    expect(post.mock.calls.filter(([url]) => url === '/orders/d')).toHaveLength(1);
    await act(async () => { finish(); await pending; });
  });

  it('kayıp yanıt sonrası değişen tutarı başarı olarak göstermez, kesin sonuçla kilidi temizler', async () => {
    const { api, post, get } = setup(undefined, { ...board, orders: [first] });
    const show = () => render(<DeliveryScreen {...props} api={api} terminalId="kontrol" />);
    const initial = show();
    fireEvent.click(await screen.findByText(/Acil · 11 dk/));
    post.mockRejectedValueOnce(new TypeError('Kesildi'));
    fireEvent.click(screen.getByText('Teslim edildi'));
    await screen.findByText('Fişi kontrol ettim, durumu sorgula');
    initial.unmount();
    get.mockResolvedValueOnce({ ...board, orders: [{ ...first, total: 5000 }] });
    const changed = show();
    fireEvent.click(await screen.findByText(/Acil · 11 dk/));
    expect(screen.getByText('Ödeme doğrulanamadı. Fişi yeniden kontrol edin.')).toBeVisible();
    expect(screen.queryByText('İşlem tamamlandı')).toBeNull();
    expect(screen.getByText('Teslim edildi')).toBeDisabled();
    changed.unmount();
    get.mockResolvedValueOnce({ ...board, orders: [{ ...first, status: 'DELIVERED', collected: true, ticketStatus: 'PAID', nextActions: [] }] });
    show();
    fireEvent.click(await screen.findByText(/Acil · 11 dk/));
    expect(sessionStorage.getItem('ik.delivery.' + JSON.stringify(['kontrol', first.id]))).toBeNull();
  });

  it.each([false, true])('kendi kuryemizde yanıt kaybında tekrar para istenmez, yeni listede durumu doğrular (ön ödeme %s)', async collected => {
    const order = { ...first, courier: 'OWN', channel: 'DELIVERY', paymentChannel: collected ? 'ONLINE' : 'CASH',
      ticketStatus: collected ? 'PAID' : 'OPEN', collected, nextActions: ['deliver', 'fail'] };
    const { api, post, get } = setup(undefined, { ...board, orders: [order] });
    render(<DeliveryScreen {...props} api={api} />);
    fireEvent.click(await screen.findByText(/Acil · 11 dk/));
    post.mockRejectedValueOnce(new TypeError('Kesildi'));
    get.mockRejectedValueOnce(new TypeError('Kesildi'));
    fireEvent.click(screen.getByText('Teslim edildi'));
    expect(await screen.findByText(/Müşteriden tekrar ödeme almayın/)).toBeVisible();
    expect(screen.queryByText(/Fişi kontrol ettim/)).toBeNull();
    expect(screen.getByText('Teslim edildi')).toBeDisabled();
    expect(screen.getByText('Teslim başarısız')).toBeDisabled();
    get.mockResolvedValueOnce({ ...board, orders: [{ ...order, total: 9999 }] });
    await act(async () => { fireEvent.click(screen.getByText('Durumu sorgula')); });
    expect(screen.getByText('Teslim edildi')).toBeDisabled();
    get.mockResolvedValueOnce({ ...board, orders: [{ ...order }] });
    fireEvent.click(screen.getByText('Yenile'));
    await waitFor(() => expect(screen.getByText('Teslim edildi')).toBeEnabled());
    expect(screen.getByText(/Teslimat kaydı görünmüyor/)).toBeVisible();
    expect(screen.getByText(/Müşteriden tekrar ödeme almayın/)).toBeVisible();
    expect(screen.getByText('Teslim başarısız')).toBeEnabled();
    expect(post.mock.calls.filter(([url]) => url === '/orders/d')).toHaveLength(1);
  });

  it.each(['TICKET_CLOSED', 'TICKET_UNBALANCED'])('teslimatta %s yanıtı güncel hesabı okur, otomatik ödeme göndermez', async code => {
    const { post, get } = open();
    fireEvent.click(await screen.findByText(/Acil · 11 dk/));
    const before = get.mock.calls.length;
    post.mockRejectedValueOnce(new ApiError(409, 'Adisyon değişti', code));
    get.mockResolvedValueOnce({ ...board, orders: [{ ...first, nextActions: [] }] });
    fireEvent.click(screen.getByText('Teslim edildi'));
    expect(await screen.findByText(/Ödeme almadan önce kasayla görüşün/)).toBeVisible();
    expect(get.mock.calls.length).toBeGreaterThan(before);
    expect(screen.queryByRole('button', { name: 'Teslim edildi' })).toBeNull();
    expect(post.mock.calls.filter(([url]) => url === '/orders/d')).toHaveLength(1);
  });

  it('teslimat başarılıysa eski liste dönse bile tekrar tahsilat isteği göndermez', async () => {
    const { post, get } = open();
    fireEvent.click(await screen.findByText(/Acil · 11 dk/));
    const calls = get.mock.calls.length;
    fireEvent.click(screen.getByText('Teslim edildi'));
    await waitFor(() => expect(get.mock.calls.length).toBeGreaterThan(calls));
    fireEvent.click(screen.getByText('Teslim edildi'));
    expect(post.mock.calls.filter(([url]) => url === '/orders/d')).toHaveLength(1);
    expect(screen.getByText('Teslim edildi')).toBeDisabled();
  });
});

describe('Yoğun durumu', () => {
  const calm = { ...board, acceptsBusy: true, busy: null };
  const sent = (post: ReturnType<typeof setup>['post']) => post.mock.calls.filter(([path]) => path !== '/push');
  const open = async (name: RegExp) => { fireEvent.click(await screen.findByRole('button', { name })); return within(screen.getByRole('dialog', { name: 'Yoğun durumu' })); };

  it.each([[{ ...calm, canManage: false }], [board]])('yetki veya sunucu desteği yoksa düğme çıkmaz %#', async data => {
    render(<DeliveryScreen {...props} api={setup(undefined, data).api} />);
    await screen.findByText(/Acil · 11 dk/);
    expect(screen.queryByRole('button', { name: /Yoğun/ })).toBeNull();
  });

  it('iki dokunuşla başlar: hazır gelen seçim bir saat ve 15 dakikadır', async () => {
    const data = { ...calm } as Record<string, unknown>;
    const { api, post } = setup(undefined, data);
    post.mockImplementation(async (path: string) => { if (path === '/busy') data.busy = { until: new Date(Date.now() + 3600_000).toISOString(), extra: 15, stop: false }; return {}; });
    render(<DeliveryScreen {...props} api={api} />);
    const d = await open(/^Yoğun$/);
    const start = d.getByRole('button', { name: 'Başlat' });
    await act(async () => { fireEvent.click(start); fireEvent.click(start); });
    expect(sent(post)).toEqual([['/busy', { minutes: 60, extra: 15, stop: false }]]);
    expect(await screen.findByRole('button', { name: /Yoğun · \+15 dk · \d\d:\d\d/ })).toBeVisible();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('müşteri siparişi durdurulur; sürüyorsa bitirilir', async () => {
    const data = { ...calm, busy: { until: new Date(Date.now() + 600_000).toISOString(), extra: 0, stop: true } } as Record<string, unknown>;
    const { api, post } = setup(undefined, data);
    post.mockImplementation(async (path: string) => { if (path === '/busy') data.busy = null; return {}; });
    render(<DeliveryScreen {...props} api={api} />);
    const d = await open(/Müşteri siparişi durdu · \d\d:\d\d/);
    expect(d.getByRole('button', { name: 'Müşteri siparişini durdur' })).toHaveAttribute('aria-pressed', 'true');
    await act(async () => { fireEvent.click(d.getByRole('button', { name: 'Bitir' })); });
    expect(sent(post)).toEqual([['/busy', { minutes: 0 }]]);
    expect(await screen.findByRole('button', { name: /^Yoğun$/ })).toBeVisible();
  });

  it('kaydedilemezse nedeni pencerede yazar', async () => {
    const { api, post } = setup(undefined, calm);
    post.mockRejectedValue(new Error('Bağlantı kesildi'));
    render(<DeliveryScreen {...props} api={api} />);
    const d = await open(/^Yoğun$/);
    fireEvent.click(d.getByRole('button', { name: 'Müşteri siparişini durdur' }));
    fireEvent.click(d.getByRole('button', { name: '30 dk' }));
    fireEvent.click(d.getByRole('button', { name: 'Başlat' }));
    expect(await d.findByRole('alert')).toBeVisible();
    expect(sent(post)).toEqual([['/busy', { minutes: 30, extra: 0, stop: true }]]);
  });
});

it('kendi satış kanalının komisyonu kendi adıyla kaydedilir, oransız tür öyle yazar', async () => {
  const save = vi.fn().mockResolvedValue(true);
  render(<OwnChannels save={save} channels={[
    { name: 'Wolt', commission: { rateBp: 1250, history: [{ from: '2026-01-02', rateBp: 1250, byName: 'Ece' }] } },
    { name: 'Servis aracı', commission: { rateBp: null, history: [] } },
  ]} />);
  const card = screen.getByText('Servis aracı').closest('details')!;
  expect(within(card).getAllByText(/Oran girilmedi/).length).toBeGreaterThan(0);
  expect(screen.getByText('Wolt').closest('summary')).toHaveTextContent('12,5');
  fireEvent.change(within(card).getByLabelText('Yeni komisyon (%)'), { target: { value: '8,5' } });
  fireEvent.click(within(card).getByText('Komisyonu kaydet'));
  await waitFor(() => expect(save).toHaveBeenCalledWith('/commission', { platform: 'TYPE:Servis aracı', rateBp: 850 }));
  expect(within(card).getByText(/önceki satışlar için daha eski bir tarih girin/)).toBeInTheDocument();
});

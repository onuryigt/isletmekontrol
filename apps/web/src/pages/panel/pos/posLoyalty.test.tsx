import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import type { MyAccess } from '../../../api/types';
import { contrastRatio, loyaltyCardInk, POS_LOYALTY_COLORS } from '../../../design/tokens';
import { fmtMoney } from '../../../lib/format';
import { TOURS } from '../../../lib/guides';
import { TOUR_EVENT } from '../../../components/shell/events';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, type FakeRequest, ownerAccess, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';
import type { Ticket } from '../../../lib/pos';
import { openBasketTools } from '../../pos/ticketPanelTestTools';
import { TicketPanel } from '../../pos/TicketPanel';
import { TicketMenuDialog } from '../../pos/OpsMenus';
import { AccountsScreen } from '../../pos/payment/AccountsScreen';
import { LoyaltyPay } from '../../pos/payment/LoyaltyPay';
import { type PosApi } from '../../pos/posApi';

const signedIn = { token: 'oturum', accountId: ACCOUNT_ID };
const owner = ownerAccess();
const access = { ...owner, modules: { POS: true, LOYALTY: true }, permissions: { ...owner.permissions, POS_MANAGE: 'ACCOUNT', LOYALTY_MANAGE: 'ACCOUNT' } } as MyAccess;
const businessId = BUSINESS_ID;
const items = ['Çay', 'Su'].map((name, i) => ({ name, id: 'u' + i, menuCategoryId: 'k', menuCategory: { name: 'İçecek' }, price: 1000, staffPoints: 10, staffAllowed: true }));
const routes = {
  ...signedInRoutes(access),
  'GET /me/branches': [{ id: BRANCH_ID, name: 'Şube', businessId, businessName: 'Deneme' }],
  'GET /loyalty/scope': { businesses: [{ id: businessId, name: 'Deneme' }], items: [] },
  'GET /loyalty/program': { businessId, type: 'POINTS', name: 'Üyelik', active: true, stampThreshold: 10, earnRateBp: 500, discountRateBp: 1000, codeFormat: 'QR' },
  'GET /pos-admin/loyalty': { items, canEdit: true, qr: 'data:image/png;base64,AA==', methods: [{ id: 'y', name: 'Nakit', loyaltyAllowed: true }], count: 7, balance: 123, qrTopUp: false },
  'PUT /pos-admin/loyalty': { saved: true },
  'GET /pos-admin/staff-points/items': { items },
};
const setup = (extra = {}) => renderApp('/panel/sadakat/kasa', { ...signedIn, routes: { ...routes, ...extra } });

describe('Kasada sadakat', () => {
  it('X-L01 ve X-L02 turu, ürün ve kategoriyi ekleme, ayrı ödül listesi, yöntem ve kurulum', async () => {
    const user = userEvent.setup();
    const { api } = setup();
    expect(await screen.findByText('7 etkin üye')).toBeVisible();
    // Düğme sayfaya gömülü metin yerine ortak rehber turunu başlatır.
    const started: string[] = [];
    const onTour = (e: Event) => started.push((e as CustomEvent<{ key: string }>).detail.key);
    window.addEventListener(TOUR_EVENT, onTour);
    await user.click(screen.getByText('Nasıl kullanılır?'));
    window.removeEventListener(TOUR_EVENT, onTour);
    expect(started).toEqual(['c-sadakat-program']);
    expect(TOURS.find((t) => t.key === 'c-sadakat-program')?.path).toBe('/panel/sadakat/kasa');
    const closeTour = screen.queryByLabelText('Turu kapat');
    if (closeTour) await user.click(closeTour);
    await user.click(screen.getByLabelText('Nakit'));
    await user.click(screen.getByLabelText(/Cari hesapta QR/));
    await user.click(screen.getByText('Puan kazandıracak ürünler'));
    await user.click(screen.getByLabelText('Kategori'));
    await user.click(await screen.findByRole('option', { name: 'İçecek' }));
    await user.click(screen.getByText('Kategoriyi ekle'));
    expect(screen.getByText(/2 ürün seçili/)).toBeVisible();
    await user.click(screen.getByText('Ödül ürünleri'));
    await user.click(screen.getByText('Tüm ürünleri ekle'));
    await user.click(screen.getByRole('checkbox', { name: /Su/ }));
    fireEvent.change(screen.getByLabelText('Çay puanı'), { target: { value: '500' } });
    await user.click(screen.getByText('Kurulumu tamamla'));
    await screen.findByText('Program kaydedildi.');
    expect(api.find('PUT', '/pos-admin/loyalty')[0].body).toMatchObject({
      businessId, productMode: true, type: 'POINTS', qrTopUp: true, excluded: ['y'],
      earn: [{ itemId: 'u0', points: 100 }, { itemId: 'u1', points: 100 }], rewards: [{ itemId: 'u0', points: 500 }],
    });
    // Kayıtlı kurulum yokken sıfırlanacak bir şey yok; sıfırlama sunucuda yapılır.
    expect(screen.getByRole('button', { name: 'Kurulumu sıfırla' })).toBeDisabled();
    expect(screen.getByText('Sadakat programı henüz kurulmadı')).toBeVisible();
    expect(api.find('PUT', '/pos-admin/loyalty')).toHaveLength(1);
  }, 20000);

  it('kurulum adımı adreste durur; açılamayan adım en son açılabilene düşer', async () => {
    const user = userEvent.setup();
    const first = setup();
    await user.click(await screen.findByRole('tab', { name: 'Kart görünümü' }));
    expect(screen.getByTestId('location')).toHaveAttribute('data-search', '?adim=2');
    await user.click(screen.getByRole('button', { name: 'Önceki adım' }));
    expect(screen.getByTestId('location')).toHaveAttribute('data-search', '');
    first.unmount();
    renderApp('/panel/sadakat/kasa?adim=4', { ...signedIn, routes });
    // Kazanım ürünü seçilmeden ödül adımı açılmaz.
    expect(await screen.findByRole('tab', { name: 'Puan kazandıracak ürünler' })).toHaveAttribute('aria-selected', 'true');
  });

  it('X-L03 hazır temalarda ve özel kart renginde yazı okunur', () => {
    for (const bg of [...Object.values(POS_LOYALTY_COLORS), '#767676', '#777777']) {
      expect(contrastRatio(loyaltyCardInk(bg), bg)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('X-L03 kart görünümü, üç önizleme, temalar, simgeler, konum, doğrulama ve QR', async () => {
    const user = userEvent.setup();
    const { api } = setup();
    await user.click(await screen.findByText('Kart görünümü'));
    expect(screen.getByLabelText('Samsung arka planı')).toHaveValue(POS_LOYALTY_COLORS['Gece Yarısı']);
    await user.click(screen.getByLabelText('Tema'));
    expect(screen.getAllByRole('option')).toHaveLength(12);
    await user.click(screen.getByRole('option', { name: 'Nane' }));
    await user.click(screen.getByLabelText('Damga simgesi'));
    expect(screen.getAllByRole('option')).toHaveLength(6);
    await user.click(screen.getByRole('option', { name: /Pizza/ }));
    for (const [label, value] of [['Örnek kart kodu', '12345678'], ['Apple logo metni', 'Bir'], ['Samsung logo metni', 'İki'], ['Kartta işletme konumu', 'Kat 1'], ['Samsung arka planı', '#445566']]) {
      fireEvent.change(screen.getByLabelText(label), { target: { value } });
    }
    await user.click(screen.getByLabelText('E-posta doğrulaması iste'));
    for (const name of ['Apple Wallet', 'Samsung Wallet', 'Web']) {
      await user.click(screen.getByRole('tab', { name }));
      if (name !== 'Web') {
        const brand = name.split(' ')[0];
        const png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='), (c) => c.charCodeAt(0));
        await user.upload(screen.getByLabelText(brand + ' logo dosyası'), new File([png], 'kart.png', { type: 'image/png' }));
        expect(await screen.findByAltText(brand + ' kart logosu')).toBeVisible();
      }
      expect(screen.getByLabelText('Damga ızgarası')).toHaveTextContent('🍕');
      expect(screen.getByText(/ÜYE · 12345678/)).toBeVisible();
      expect(screen.getByText(/ÖDÜL · 4/)).toBeVisible();
    }
    expect(screen.getByText(/İşletme QR kodunu indir/).closest('a')).toHaveAttribute('download');
    await user.click(screen.getByText('Kurulumu tamamla'));
    await waitFor(() => expect(api.find('PUT', '/pos-admin/loyalty')[0].body).toMatchObject({ icon: 'Pizza', theme: 'Nane', location: 'Kat 1', verifyEmail: true, samsungColor: '#445566' }));
  }, 20000);

  it('X-L04–06 fiş ayrıntısı, hareket durumu, arama ve kart izni', async () => {
    const user = userEvent.setup();
    const { api } = setup({
      'GET /pos-admin/loyalty/records': (r: FakeRequest) => ({ items: [{
        id: 'üye', name: 'Üye 1', number: 17, createdAt: '2026-01-01T12:00:00Z', total: 3000, amount: 1000, refundedTotal: 100,
        status: r.query.get('status') || 'PAID', mode: 'PRODUCT', kind: 'EARN', balance: 14, code: '00000001',
      }] }),
      'PUT /pos-admin/loyalty/wallet': { saved: true },
    });
    await user.click(await screen.findByRole('tab', { name: 'Sadakat adisyonları' }));
    expect(await screen.findByText('#17')).toBeVisible();
    expect(screen.getByText('Ürün puanı')).toBeVisible();
    fireEvent.change(screen.getByLabelText('Adisyon no veya müşteri'), { target: { value: '17' } });
    await user.click(await screen.findByText('Ayrıntı'));
    expect(screen.getByText(/İade/)).toHaveTextContent(fmtMoney(100));
    await user.click(screen.getByText('Kapat'));
    await user.click(screen.getByRole('tab', { name: 'Hareketler' }));
    for (const name of [/Beklemede/, /Reddedildi/]) {
      await user.click(screen.getByLabelText('Durum'));
      await user.click(screen.getByRole('option', { name }));
      expect(await within(await screen.findByRole('table')).findByText(name)).toBeVisible();
    }
    fireEvent.change(screen.getByLabelText('Müşteri adı veya telefon'), { target: { value: '555' } });
    await user.click(screen.getByRole('tab', { name: 'Kartlar' }));
    fireEvent.change(screen.getByLabelText(/izinli e-posta/), { target: { value: 'uye@deneme.invalid' } });
    for (const key of ['E-posta doğrulaması', 'Kampanya izni']) {
      await user.click(screen.getByRole('combobox', { name: key }));
      await user.click(screen.getByRole('option', { name: 'Var' }));
    }
    await user.click(await screen.findByText('Cüzdana kaydet'));
    fireEvent.change(screen.getByLabelText('E-posta'), { target: { value: 'uye@deneme.invalid' } });
    await user.click(screen.getByLabelText(/Üye kampanya/));
    await user.click(screen.getByText('Kaydet'));
    await waitFor(() => expect(api.find('PUT', '/pos-admin/loyalty/wallet')[0].body.consent).toBe(true));
    expect(api.find('GET', '/pos-admin/loyalty/records').some((r) => r.query.get('consent') === 'yes' && r.query.get('verified') === 'yes')).toBe(true);
  }, 20000);

  it('A·S-07/09 ve D·E2/08 sepet araçları ve adisyon işlemlerinden sadakat', async () => {
    const pick = vi.fn();
    const noop = vi.fn();
    const panel = render(<TicketPanel ticket={null} methods={[]} selectedLineId={null} onSelectLine={noop} onQuantity={noop}
      onRemove={noop} onPay={noop} onCustomer={noop} onLoyalty={pick} onHold={noop} onClear={noop} busy={false} />);
    expect(screen.queryByRole('button', { name: 'Sadakat kullan' })).toBeNull();
    await openBasketTools();
    await userEvent.click(screen.getByRole('button', { name: 'Sadakat kullan' }));
    expect(pick).toHaveBeenCalledOnce();
    panel.unmount();
    const ticket = { lines: [], payments: [], number: 1, total: 0 } as unknown as Ticket;
    const props = { ticket, ops: null, tableSales: false, canAssignWaiter: false, onPick: pick, onClose: noop };
    const menu = render(<TicketMenuDialog {...props} canUseLoyalty={false} />);
    expect(screen.queryByRole('menuitem', { name: 'Sadakat kullan' })).toBeNull();
    menu.rerender(<TicketMenuDialog {...props} canUseLoyalty />);
    await userEvent.click(screen.getByRole('menuitem', { name: 'Sadakat kullan' }));
    expect(pick).toHaveBeenLastCalledWith('LOYALTY');
  });

  it('X-04 tek ödül seçimi, kademe ve işlem sonrası bakiye', async () => {
    const pay = vi.fn().mockResolvedValue(undefined);
    render(<LoyaltyPay ticketId="tk" customer="Üye" amount={1000} onPay={pay} onClose={vi.fn()} loadQuote={async () => ({
      ticketId: 'tk', remaining: 1000, canPay: true, member: { balance: 500 }, program: { type: 'POINTS' }, tier: { name: 'Gümüş', next: 'Altın', left: 25 },
      rewards: [{ lineId: 'a', amount: 900, cost: 250, name: 'Çay' }, { lineId: 'b', amount: 500, cost: 800, name: 'Su' }],
    })} />);
    expect(await screen.findByText('Gümüş')).toBeVisible();
    expect(screen.getByText(/Altın için 25/)).toBeVisible();
    expect(screen.getByText(/İşlem sonrası/)).toHaveTextContent('250 puan');
    expect(screen.getByRole('button', { name: /Su ·/ })).toBeDisabled();
    // Pencere açılırken gelen dokunuş sayılmaz (0,75 sn).
    await act(() => new Promise((done) => setTimeout(done, 850)));
    await userEvent.click(screen.getByRole('button', { name: /puanla öde/ }));
    expect(pay).toHaveBeenCalledWith({ lineId: 'a', amount: 900 });
  });

  it('cari detayındaki hazır tutarı kuruşla seçer, QR talebi yalnız onayla gider', async () => {
    const user = userEvent.setup();
    const customer = { id: 'a', name: 'Örnek Cari', balance: 0, qrTopUp: true };
    const account = { ...customer, topUpOptions: { amounts: [7550, 12000, 7550], default: 7550 } };
    const api = { accounts: async () => ({ items: [customer] }), account: async () => ({ account, entries: [] }),
      topUp: vi.fn().mockResolvedValue({ id: 'r', amount: 12000, status: 'PENDING', qr: 'data:image/png;base64,AA==' }) };
    render(<AccountsScreen api={api as unknown as PosApi} open onClose={vi.fn()} />);
    await user.click(await screen.findByText('Örnek Cari'));
    const amount = await screen.findByLabelText('Yükleme tutarı');
    expect(amount).toHaveValue('75,50');
    expect(screen.queryByText('100 TL')).toBeNull();
    expect(screen.getByRole('button', { name: '75,50 TL' })).toHaveAttribute('aria-pressed', 'true');
    await user.click(screen.getByRole('button', { name: '120 TL' }));
    expect(amount).toHaveValue('120');
    expect(api.topUp).not.toHaveBeenCalled();
    await user.click(screen.getByText('QR oluştur'));
    expect(api.topUp).toHaveBeenCalledTimes(1);
    expect(api.topUp).toHaveBeenCalledWith('a', 12000);
    await user.click(await screen.findByText('Yeni talep'));
    expect(screen.getByLabelText('Yükleme tutarı')).toHaveValue('75,50');
  });

  it('QR sorgusu çakışmaz, bağlantı dönünce uyarı ve süresi dolan görsel kalkar', async () => {
    const account = { id: 'a', name: 'Örnek Cari', balance: 0, qrTopUp: true, topUpOptions: { amounts: [5000], default: 5000 } };
    let finish!: () => void;
    const pending = new Promise<void>(resolve => { finish = resolve; });
    const topUpStatus = vi.fn().mockImplementationOnce(async () => {
      await pending;
      throw new Error('Geçici hata');
    }).mockResolvedValueOnce({ status: 'PENDING' }).mockResolvedValue({ status: 'EXPIRED' });
    const api = { accounts: async () => ({ items: [account] }), account: async () => ({ account, entries: [] }),
      topUp: async () => ({ id: 'r', amount: 5000, status: 'PENDING', qr: 'data:image/png;base64,AA==' }), topUpStatus };
    render(<AccountsScreen api={api as unknown as PosApi} open onClose={vi.fn()} />);
    await userEvent.click(await screen.findByText('Örnek Cari'));
    const create = await screen.findByText('QR oluştur');
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    try {
      await act(async () => { fireEvent.click(create); });
      expect(screen.getByAltText('Yükleme QR kodu')).toBeVisible();
      const notices = screen.getAllByRole('alert').length;
      await act(async () => { await vi.advanceTimersByTimeAsync(6000); });
      expect(topUpStatus).toHaveBeenCalledTimes(1);
      await act(async () => { finish(); await pending; });
      expect(screen.getAllByRole('alert')).toHaveLength(notices + 1);
      await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
      expect(screen.getAllByRole('alert')).toHaveLength(notices);
      await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
      expect(screen.getByText(/Süre doldu/)).toBeVisible();
      expect(screen.queryByAltText('Yükleme QR kodu')).toBeNull();
      await act(async () => { await vi.advanceTimersByTimeAsync(6000); });
      expect(topUpStatus).toHaveBeenCalledTimes(3);
    } finally { vi.useRealTimers(); }
  });

  it('cari detayı doğrulanmadan listedeki eski QR yetkisini ve tutarı göstermez', async () => {
    const customer = { id: 'a', name: 'Örnek Cari', balance: 0, qrTopUp: true, topUpOptions: { amounts: [35000], default: 35000 } };
    let finish!: () => void;
    const wait = new Promise<void>(resolve => { finish = resolve; });
    const account = vi.fn(async () => {
      await wait;
      return { account: { ...customer, qrTopUp: false }, entries: [] };
    });
    const api = { accounts: async () => ({ items: [customer] }), account };
    render(<AccountsScreen api={api as unknown as PosApi} open onClose={vi.fn()} />);
    await userEvent.click(await screen.findByText('Örnek Cari'));
    expect(account).toHaveBeenCalledWith('a');
    expect(screen.queryByText('350 TL')).toBeNull();
    expect(screen.queryByText('QR oluştur')).toBeNull();
    await act(async () => { finish(); await wait; });
    expect(screen.queryByText('QR oluştur')).toBeNull();
  });

  it('açıkça boş liste ve geçersiz varsayılanda elle giriş açık kalır', async () => {
    const account = { id: 'a', name: 'Örnek Cari', balance: 0, qrTopUp: true, topUpOptions: { amounts: [], default: 25000 } };
    const api = { accounts: async () => ({ items: [account] }), account: async () => ({ account, entries: [] }) };
    render(<AccountsScreen api={api as unknown as PosApi} open onClose={vi.fn()} />);
    await userEvent.click(await screen.findByText('Örnek Cari'));
    const input = await screen.findByLabelText('Yükleme tutarı');
    expect(input).toHaveValue('');
    expect(screen.queryByText('250 TL')).toBeNull();
    const create = screen.getByText('QR oluştur');
    expect(create).toBeDisabled();
    fireEvent.change(input, { target: { value: '10000000,01' } });
    expect(create).toBeDisabled();
    fireEvent.change(input, { target: { value: '11,25' } });
    expect(create).toBeEnabled();
  });

  it('D·P8 ve X-03 cari zorunlu alanları, baş harfi, net tahsilatı ve QR kısayolları', async () => {
    const user = userEvent.setup();
    const account = { id: 'a', name: 'Örnek Cari', balance: -10000, canDiscount: true, qrTopUp: true };
    const api = { accounts: vi.fn().mockResolvedValue({ items: [account] }), account: async () => ({ account, entries: [] }),
      collect: vi.fn().mockResolvedValue({}), topUp: vi.fn().mockResolvedValue({ id: 'r', amount: 50000, status: 'PENDING', qr: 'data:image/png;base64,AA==' }) };
    render(<AccountsScreen api={api as unknown as PosApi} open onClose={vi.fn()} />);
    await user.click(screen.getByText('Yeni müşteri'));
    for (const name of [/^Ad$/, /Soyad/]) fireEvent.change(screen.getByRole('textbox', { name }), { target: { value: 'Örnek' } });
    expect(screen.getByText('Ekle')).toBeDisabled();
    fireEvent.change(screen.getByRole('textbox', { name: /Telefon/ }), { target: { value: '0000000000' } });
    expect(screen.getByText('Ekle')).toBeEnabled();
    await user.click(screen.getByText('Vazgeç'));
    await user.click(screen.getByLabelText('Baş harf'));
    await user.click(screen.getByRole('option', { name: 'Ö' }));
    await waitFor(() => expect(api.accounts).toHaveBeenCalledWith('', 'Ö'));
    await user.click(await screen.findByText('Örnek Cari'));
    fireEvent.change(await screen.findByLabelText('Tutar'), { target: { value: '100' } });
    fireEvent.change(screen.getByLabelText('İndirim (TL)'), { target: { value: '10' } });
    expect(screen.getByText(/Net tahsilat/)).toHaveTextContent(fmtMoney(9000));
    await user.click(screen.getByText('Tahsil et'));
    expect(api.collect).toHaveBeenCalledWith('a', { method: 'CASH', amount: 10000, discount: 1000 });
    for (const n of [100, 250, 500]) {
      await user.click(screen.getByText(n + ' TL'));
      expect(screen.getByLabelText('Yükleme tutarı')).toHaveValue(String(n));
    }
    await user.click(screen.getByText('QR oluştur'));
    expect(await screen.findByAltText('Yükleme QR kodu')).toBeVisible();
    expect(screen.getByRole('status')).toHaveTextContent('Ödeme bekleniyor');
  }, 15000);
});

describe('Personel alımı', () => {
  it('D·P11 odak kaybı, satır sayısı ve dört sayfa düğmesi', async () => {
    const user = userEvent.setup();
    const products = Array.from({ length: 52 }, (_, n) => ({ ...items[0], id: String(n), name: 'Ürün ' + n }));
    const { api } = renderApp('/panel/satis-ekrani/personel-puanlari', { ...signedIn, routes: {
      ...routes, 'GET /pos-admin/staff-points/items': { items: products }, 'PUT /pos-admin/staff-points/items/0': {},
    } });
    const field = await screen.findByLabelText('Ürün 0 puanı');
    fireEvent.change(field, { target: { value: '42' } });
    fireEvent.blur(field);
    await waitFor(() => expect(api.find('PUT', '/pos-admin/staff-points/items/0')[0].body).toEqual({ staffPoints: 42 }));
    for (const [name, first] of [['Sonraki sayfa', 25], ['Son sayfa', 50], ['Önceki sayfa', 25], ['İlk sayfa', 0]] as const) {
      fireEvent.click(screen.getByRole('button', { name }));
      expect(screen.getByText('Ürün ' + first)).toBeVisible();
    }
    await user.click(screen.getByRole('combobox', { name: /Sayfa başına satır/ }));
    await user.click(screen.getByRole('option', { name: '10' }));
    expect(screen.queryByText('Ürün 10')).toBeNull();
  }, 15000);

  it('Y-20 şube puanını değiştirirken işletme izni değişmez, boş değer işletme puanına döner', async () => {
    const user = userEvent.setup();
    const path = '/pos-admin/staff-points/items';
    const { api } = renderApp('/panel/satis-ekrani/personel-puanlari', { ...signedIn, routes: {
      ...routes,
      ['GET ' + path]: (r: FakeRequest) => ({ branchStaffPoints: true, items: [{ ...items[0], branchPoints: r.query.get('branchId') === BRANCH_ID ? 7 : null }] }),
      ['PUT ' + path + '/u0']: {},
    } });
    await user.click(await screen.findByLabelText('Puan kapsamı'));
    await user.click(screen.getByRole('option', { name: 'Şube' }));
    const field = await screen.findByDisplayValue('7');
    expect(screen.getByLabelText('Çay: personel alabilir')).toBeDisabled();
    expect(screen.getByText('Kategoriye uygula')).toBeDisabled();
    fireEvent.change(field, { target: { value: '' } });
    fireEvent.blur(field);
    await waitFor(() => expect(api.find('PUT', path + '/u0')[0].body).toEqual({ branchId: BRANCH_ID, staffPoints: null }));
  });

  it('A·P-129/05 personelin günlük içeceği ayrı kaydedilir', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/satis-ekrani/personel-indirimleri', { ...signedIn, routes: {
      ...routes, 'GET /pos-admin/staff-points/wallets': { items: [{ membershipId: 'm', name: 'Personel', dailyPoints: 8, balance: 0, usedToday: 0 }] },
      'PUT /pos-admin/staff-points/wallets/m': {},
    } });
    await user.click(await screen.findByLabelText('İçecek'));
    await user.click(screen.getByRole('option', { name: 'Çay' }));
    await waitFor(() => expect(api.find('PUT', '/pos-admin/staff-points/wallets/m')[0].body).toEqual({ businessId, dailyPoints: 8, drinkItemId: 'u0' }));
  });

  const qr = '/m/puanim/onay/' + 'x'.repeat(32);
  const path = '/me/staff-points/purchases/' + 'x'.repeat(32);
  const purchase = { required: 0, drinkSaving: 12, items: [{ name: 'Çay', points: 12, quantity: 1 }], wallet: { available: 4 }, status: 'PENDING' };

  it('X-M02/01–08 taranan QR alım sayfasını açar, ret kasaya yazılır', async () => {
    const { api } = renderApp('/m/qr?alim=1#' + qr, { ...signedIn, routes: {
      ...routes, ['GET ' + path]: purchase, ['POST ' + path + '/reject']: { status: 'REJECTED' },
    } });
    expect(await screen.findByText(/Günlük ücretsiz içecek hakkı/)).toBeVisible();
    expect(screen.getByText(/Puanla öde/)).toBeVisible();
    fireEvent.click(screen.getByText('Reddet'));
    expect(await screen.findByText(/Alımı reddettiniz/)).toBeVisible();
    expect(api.find('POST', path + '/reject')).toHaveLength(1);
    expect(api.find('POST', '/attendance/qr')).toHaveLength(0);
  });

  it('X-M02/09 kasadan tamamlandı bilgisi gelince kalan puanı gösterir', async () => {
    renderApp(qr, { ...signedIn, routes: { ...routes, ['GET ' + path]: { ...purchase, status: 'COMPLETED' } } });
    expect(await screen.findByText('Ödeme tamamlandı. Kalan 4 puan.')).toBeVisible();
  });
});

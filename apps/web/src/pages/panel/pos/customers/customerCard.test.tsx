import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiError } from '../../../../api/client';
import { PanelAddressBook } from '../../../pos/delivery/PanelAddressBook';
import { type CardCustomer, cardChanges, cardDraft, detailErrors, type CustomerCard, type CustomerTypes, taxErrors } from './cards';
import { CustomerCardDialog } from './CustomerCardDialog';
import { CustomerTypesDialog } from './CustomerTypesDialog';

const session = vi.hoisted(() => ({ api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() }, accountId: 'a' }));
vi.mock('../../../../lib/session', () => ({ useSession: () => session, useAccess: () => ({ data: { permissions: {} } }) }));
const { get, post, put } = session.api;

const customer: CardCustomer = {
  id: 'c1', name: 'Ayşe Örnek', kind: 'Vip', typeId: 'vip', createdAt: '2026-12-01T10:00:00Z', phone: '905551112233',
  tax: { taxId: '1234567890', kind: 'VKN', title: 'Örnek Gıda', city: 'İzmir' }, billing: { source: 'CUSTOMER', taxId: '1234567890', kind: 'VKN', title: 'Örnek Gıda' },
  hasTax: true, party: { id: 'p1', name: 'Örnek Cari' }, member: { id: 'm1', name: 'Ayşe Ö.', code: 'K1' }, memberLinked: false, addresses: [],
};
const order = (n: number, x: object) => ({ ticketId: 't' + n, number: n, at: `2026-12-0${n}T10:00:00Z`, closedAt: null, orderType: 'DELIVERY' as const, channel: 'DELIVERY', status: 'PAID', total: 20000, refunded: 0, net: 20000, deliveryId: null, deliveryStatus: null, paymentChannel: null, items: [{ name: 'Lahmacun', quantity: 2, total: 20000 }], ...x });
const card = (c: Partial<CardCustomer> = {}): CustomerCard => ({
  customer: { ...customer, ...c },
  stats: { orders: 2, total: 30000, refunded: 10000, average: 15000, cancelled: 1, open: 0, refundedOrders: 0, firstAt: '2026-12-01T10:00:00Z', lastAt: '2026-12-02T10:00:00Z' },
  history: { page: 0, pageSize: 20, count: 45, orders: [order(1, {}), order(2, { refunded: 10000, net: 10000, channel: 'GETIR' }), order(3, { status: 'CANCELLED', net: 0 })] },
});
const types: CustomerTypes = { types: [{ id: 'vip', name: 'Vip', sortOrder: 0, customers: 2 }, { id: 'site', name: 'Site sakini', sortOrder: 1, customers: 0 }], freeTexts: [{ name: 'Komşu', customers: 3 }] };
const wrap = (ui: React.ReactNode) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);
const openCard = (c?: Partial<CardCustomer>) => {
  const onSaved = vi.fn();
  get.mockResolvedValue(card(c));
  put.mockResolvedValue(card(c));
  wrap(<CustomerCardDialog id="c1" branchId="s1" businessId="b1" types={types.types} onClose={vi.fn()} onSaved={onSaved} />);
  return onSaved;
};
beforeEach(() => { for (const f of Object.values(session.api)) f.mockReset().mockResolvedValue({}); });

describe('müşteri kartı', () => {
  it('harcama özetini ve geçmişi gösterir; sonraki sayfayı sunucudan ister', async () => {
    openCard();
    expect(within(await screen.findByRole('region', { name: 'Toplam harcama' })).getByText('₺300,00')).toBeInTheDocument();
    expect(screen.getByText('İptal edilen sipariş: 1 · İade edilen tutar: ₺100,00')).toBeInTheDocument();
    const rows = within(screen.getByRole('table', { name: 'Sipariş geçmişi' })).getAllByRole('row');
    expect(rows[2]).toHaveTextContent('Paket servis · Getir');
    expect(rows[2]).toHaveTextContent('Kısmi iade');
    expect(rows[2]).toHaveTextContent('₺100,00');
    expect(rows[3]).toHaveTextContent('İptal');
    expect(rows[1]).toHaveTextContent('2 × Lahmacun');
    expect(screen.getByText('Ayşe Ö. · aynı telefondan bulundu')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /page 2|2\. sayfa/i }));
    await waitFor(() => expect(get).toHaveBeenLastCalledWith('/pos/delivery/s1/customers/c1?page=1&pageSize=20'));
  });

  it('tahmini maliyeti ve kârı gösterir; eksik reçeteyi söyler, yetkisi olmayana hiç göstermez', async () => {
    const cost = { state: 'OK', text: 'Tahmini maliyet: açıklama', cost: 9000, base: 27273, grossProfit: 18273, margin: 67, covered: 2, lines: 3 };
    get.mockImplementation(async (u: string) => (u.endsWith('/cost') ? cost : card()));
    const view = wrap(<CustomerCardDialog id="c1" branchId="s1" businessId="b1" types={types.types} onClose={vi.fn()} onSaved={vi.fn()} />);
    expect(within(await screen.findByRole('region', { name: 'Tahmini maliyet' })).getByText('₺90,00')).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Tahmini brüt kâr' })).getByText('₺182,73')).toBeInTheDocument();
    expect(screen.getByText('Tahmini maliyet: açıklama')).toBeInTheDocument();
    view.unmount();
    get.mockImplementation(async (u: string) => (u.endsWith('/cost') ? { ...cost, state: 'NO_PERMISSION', cost: null, grossProfit: null } : card()));
    wrap(<CustomerCardDialog id="c1" branchId="s1" businessId="b1" types={types.types} onClose={vi.fn()} onSaved={vi.fn()} />);
    await screen.findByRole('region', { name: 'Toplam harcama' });
    await waitFor(() => expect(get).toHaveBeenCalledWith('/pos/delivery/s1/customers/c1/cost'));
    expect(screen.queryByRole('region', { name: 'Tahmini maliyet' })).toBeNull();
  });

  it('yalnız değişen alanı gönderir', async () => {
    const onSaved = openCard();
    fireEvent.click(await screen.findByRole('button', { name: 'Düzenle' }));
    fireEvent.change(screen.getByRole('textbox', { name: /Ad soyad/ }), { target: { value: 'Ayşe Yeni' } });
    fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Müşteri türü' }));
    fireEvent.click(await screen.findByRole('option', { name: 'Site sakini' }));
    fireEvent.click(screen.getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(put).toHaveBeenCalledWith('/pos/delivery/s1/customers/c1', { name: 'Ayşe Yeni', typeId: 'site' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
  });

  it('görme yetkisi yoksa fatura bilgisi "yok" yazılmaz ve formda değiştirilemez', async () => {
    openCard({ tax: null, billing: null });
    expect(await screen.findByText('Kayıtlı; görme yetkiniz yok')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Düzenle' }));
    expect(screen.queryByRole('textbox', { name: /kimlik numarası/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Kaydet' }));
    await screen.findByRole('button', { name: 'Düzenle' });
    expect(put).not.toHaveBeenCalled();
  });

  it('fatura bilgisi bütün yazılır, boşalınca null gider; elle kurulmamış üye bağı gönderilmez', () => {
    const before = cardDraft(customer);
    expect(before.memberId).toBeNull();
    expect(cardChanges(before, before)).toEqual({});
    expect(cardChanges(before, { ...before, tax: { ...before.tax, city: '', taxOffice: ' Konak ' } })).toEqual({ tax: { taxId: '1234567890', title: 'Örnek Gıda', taxOffice: 'Konak' } });
    const empty = Object.fromEntries(Object.keys(before.tax).map((k) => [k, ''])) as typeof before.tax;
    expect(cardChanges(before, { ...before, tax: empty, partyId: null })).toEqual({ tax: null, partyId: null });
    expect(cardChanges(before, { ...before, type: 'k:Komşu', phone: '905551112234' })).toEqual({ kind: 'Komşu', phone: '905551112234' });
    expect(taxErrors({ ...empty, taxId: '1234567890' })).toEqual({ title: 'Bu alan gerekli.' });
    expect(taxErrors({ ...empty, title: 'X' })).toHaveProperty('taxId');
    expect(taxErrors(empty)).toEqual({});
  });

  it('ek bilgiler görünür, düzenlenir ve yalnız değişen gönderilir', async () => {
    openCard({ code: 'VIP-12', email: 'ayse@ornek.com', gender: 'FEMALE', extra: [{ label: 'Araç plakası', value: '34 ABC 01' }] });
    const info = within(await screen.findByRole('region', { name: 'Müşteri bilgileri' }));
    for (const text of ['VIP-12', 'ayse@ornek.com', 'Kadın', '34 ABC 01']) expect(info.getByText(text)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Düzenle' }));
    const box = within(screen.getByRole('region', { name: 'Ek bilgiler' }));
    fireEvent.change(box.getByRole('textbox', { name: 'Müşteri kodu' }), { target: { value: 'vip 12' } });
    fireEvent.click(box.getByRole('button', { name: 'Ek alan ekle' }));
    const second = within(box.getByRole('group', { name: 'Ek alan 2' }));
    fireEvent.change(second.getByRole('textbox', { name: 'Alanın adı' }), { target: { value: 'araç PLAKASI' } });
    fireEvent.change(second.getByRole('textbox', { name: 'Değeri' }), { target: { value: '35 X 1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Kaydet' }));
    expect(box.getByText('Bu ad yukarıda var.')).toBeInTheDocument();
    expect(box.getByText(/Yalnız İngilizce harf/)).toBeInTheDocument();
    expect(put).not.toHaveBeenCalled();
    fireEvent.change(box.getByRole('textbox', { name: 'Müşteri kodu' }), { target: { value: 'vip-12' } });
    fireEvent.click(box.getByRole('button', { name: 'Ek alan 1: kaldır' }));
    fireEvent.mouseDown(box.getByRole('combobox', { name: 'Cinsiyet' }));
    fireEvent.click(await screen.findByRole('option', { name: 'Belirtilmedi' }));
    fireEvent.click(screen.getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(put).toHaveBeenCalledWith('/pos/delivery/s1/customers/c1', { gender: null, extra: [{ label: 'araç PLAKASI', value: '35 X 1' }] }));
  });

  it('ek fatura kaydı eklenir, eksik alan uyarır, ana kayıtla yer değiştirir', async () => {
    openCard({ taxes: [{ label: 'Yazlık', taxId: '1234567890', kind: 'VKN', title: 'Yazlık Gıda' }], taxCount: 1, promotions: [{ id: 'k1', name: 'Vip indirimi' }] });
    const info = within(await screen.findByRole('region', { name: 'Müşteri bilgileri' }));
    expect(info.getByText('Yazlık · 1234567890')).toBeInTheDocument();
    expect(info.getByText('Vip indirimi')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Düzenle' }));
    const box = within(screen.getByRole('region', { name: 'Ek fatura kayıtları' }));
    fireEvent.click(box.getByRole('button', { name: 'Fatura kaydı ekle' }));
    const second = within(box.getByRole('group', { name: 'Fatura kaydı 2' }));
    fireEvent.change(second.getByRole('textbox', { name: /Kaydın adı/ }), { target: { value: 'yazlık ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Kaydet' }));
    expect(second.getByText('Bu ad yukarıda var.')).toBeInTheDocument();
    expect(second.getByText('Bu alan gerekli.')).toBeInTheDocument();
    expect(put).not.toHaveBeenCalled();
    fireEvent.click(box.getByRole('button', { name: 'Fatura kaydı 2: kaldır' }));
    fireEvent.click(box.getByRole('button', { name: 'Fatura kaydı 1: ana kayıt yap' }));
    fireEvent.click(screen.getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(put).toHaveBeenCalledWith('/pos/delivery/s1/customers/c1', {
      tax: { taxId: '1234567890', title: 'Yazlık Gıda' }, taxes: [{ label: 'Örnek Gıda', taxId: '1234567890', title: 'Örnek Gıda', city: 'İzmir' }],
    }));
  });

  it('ek fatura kayıtları eski sunucuda ve yetkisi olmayana forma çıkmaz', async () => {
    openCard({ taxes: null, taxCount: 2, tax: null, billing: null });
    expect(await screen.findAllByText('Kayıtlı; görme yetkiniz yok')).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: 'Düzenle' }));
    expect(screen.queryByRole('region', { name: 'Ek fatura kayıtları' })).toBeNull();
  });

  it('eski sunucuda ek bilgi alanları çıkmaz; boş satır gönderilmez, yarım satır uyarır', async () => {
    openCard();
    fireEvent.click(await screen.findByRole('button', { name: 'Düzenle' }));
    expect(screen.queryByRole('region', { name: 'Ek bilgiler' })).toBeNull();
    const before = cardDraft({ ...customer, code: 'A1', email: 'a@b.co', gender: null, extra: [] });
    expect(cardChanges(before, { ...before, extra: [{ label: ' ', value: '' }], email: 'A@B.co' })).toEqual({});
    expect(cardChanges(before, { ...before, code: '', email: '' })).toEqual({ code: null, email: null });
    expect(detailErrors({ code: '', email: 'x@', extra: [{ label: '', value: '' }, { label: 'Boy', value: '' }] })).toEqual({ email: 'Geçerli bir e-posta adresi yazın.', 'extra.1': 'Alanın adını ve değerini birlikte yazın.' });
  });
});

describe('müşteri türleri', () => {
  it('ekler, eski adı türe çevirir, sıralar', async () => {
    get.mockResolvedValue(types);
    wrap(<CustomerTypesDialog businessId="b1" onClose={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Komşu: türe çevir' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/pos/customer-types', { businessId: 'b1', name: 'Komşu' }));
    const up = screen.getByRole('button', { name: 'Site sakini: yukarı taşı' });
    await waitFor(() => expect(up).toBeEnabled());
    fireEvent.click(up);
    await waitFor(() => expect(put.mock.calls).toEqual([['/pos/customer-types/site', { name: 'Site sakini', sortOrder: 0 }], ['/pos/customer-types/vip', { name: 'Vip', sortOrder: 1 }]]));
  });

  it('türün son ayını öncekiyle yazar; eski sunucuda ve izinsizde sorulmaz', async () => {
    const results = { days: 30, currency: 'TRY', types: [{ typeId: 'vip', came: 12, cameBefore: 15, gone: 5, orders: 40, spend: 800_000, spendBefore: 950_000 }, { typeId: null, came: 0, cameBefore: 3, gone: 3, orders: 0, spend: 0, spendBefore: 60_000 }] };
    get.mockImplementation((path: string) => Promise.resolve(path.startsWith('/pos/customer-types/results') ? results : { ...types, results: true }));
    const view = wrap(<CustomerTypesDialog businessId="b1" onClose={vi.fn()} />);
    const rows = within(await screen.findByRole('list', { name: 'Müşteri türleri' })).getAllByRole('listitem');
    await waitFor(() => expect(rows[0]).toHaveTextContent('Son 30 gün: 12 müşteri, 40 sipariş, ₺8.000,00. Sipariş başına ₺200,00.'));
    expect(rows[0]).toHaveTextContent('Önceki 30 gün: 15 müşteri, ₺9.500,00.');
    expect(rows[0]).toHaveTextContent('Önceki dönemde gelip bu dönemde gelmeyen: 5');
    expect(rows[1]).toHaveTextContent('Son 60 günde gelen yok.');
    expect(screen.getByRole('region', { name: 'Türü olmayan müşteriler' })).toHaveTextContent('Son 30 günde gelen yok.Önceki 30 gün: 3 müşteri');
    view.unmount();
    get.mockReset().mockResolvedValue(types);
    wrap(<CustomerTypesDialog businessId="b1" onClose={vi.fn()} />);
    await screen.findByRole('list', { name: 'Müşteri türleri' });
    expect(get.mock.calls.every(([p]) => !String(p).includes('/results'))).toBe(true);
  });
});

describe('adres defteri', () => {
  const list = [{ id: 'c1', name: 'Ayşe Örnek', kind: 'Vip', typeId: 'vip', phone: '905551112233', addresses: [], party: { id: 'p1', name: 'Örnek Cari' }, member: null, hasTax: true, code: 'VIP-12' }];
  const conflict = new ApiError(409, 'Bu telefon kayıtlı', 'CUSTOMER_NAME_DIFFERENT', { conflicts: [{ row: 1, customerId: 'c1', name: 'Ayşe Örnek' }] });
  const book = (typesAnswer: () => Promise<unknown>) => {
    const imports: unknown[] = [];
    post.mockImplementation(async (path: string, body: { rows: { onNameConflict?: string }[] }) => {
      if (path === '/customers') return list;
      imports.push(body);
      if (!body.rows[0].onNameConflict) throw conflict;
      return { ids: ['c1'] };
    });
    get.mockImplementation(typesAnswer);
    wrap(<PanelAddressBook api={session.api} branchId="s1" businessId="b1" manageTypes />);
    return imports;
  };

  it('telefon başka adla kayıtlıysa adı sorar ve seçimle yeniden gönderir', async () => {
    const imports = book(async () => types);
    expect(await screen.findByText('Kod: VIP-12 · Cari: Örnek Cari · Fatura bilgisi var')).toBeInTheDocument();
    await screen.findByRole('button', { name: 'Müşteri türleri' });
    fireEvent.click(screen.getByRole('button', { name: 'Yeni müşteri' }));
    const dialog = within(screen.getByRole('dialog'));
    fireEvent.change(dialog.getByRole('textbox', { name: /Ad soyad/ }), { target: { value: 'Fatma' } });
    fireEvent.change(dialog.getByRole('textbox', { name: /Cep telefonu/ }), { target: { value: '05551112233' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Kaydet' }));
    expect(await dialog.findByText(/"Ayşe Örnek" adına kayıtlı/)).toBeInTheDocument();
    fireEvent.click(dialog.getByRole('button', { name: 'Kayıtlı adı koru' }));
    await waitFor(() => expect(imports).toHaveLength(2));
    expect(imports[1]).toEqual({ rows: [{ name: 'Fatma', kind: 'Vip', phone: '05551112233', onNameConflict: 'KEEP' }] });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('eski sunucuda kart ve türler çıkmaz, defter çalışır', async () => {
    book(async () => { throw new ApiError(404, 'yok'); });
    await screen.findByText('Ayşe Örnek');
    await waitFor(() => expect(get).toHaveBeenCalled());
    expect(screen.queryByRole('button', { name: /müşteri kartını aç/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Müşteri türleri' })).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

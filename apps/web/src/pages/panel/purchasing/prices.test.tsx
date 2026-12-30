import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { type OrderMail, type PriceComparison, type PurchaseOrder, type PurchasingMeta, type SupplierPrice, unitPriceInput, unitPriceOf } from '../../../lib/purchasing';
import { BRANCH_ID, BUSINESS_ID, gate, reply } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';
import { quoteMailto } from './QuoteRequestDialog';
import { baseRoutes, lookup, signedIn, stockAccess, WH_MAIN } from '../stock/fixtures';

const SUP_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const SUP_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const PATH = '/panel/stok/satin-alma';
const ORDER = '/purchasing/orders/o-1';

const meta = (over: Partial<PurchasingMeta> = {}): PurchasingMeta => ({
  businesses: [{ id: BUSINESS_ID, name: 'Yılmaz Kafe', settings: { approvalLimit: null, coverDays: 7, historyDays: 28, priceTolerance: 20 }, canManage: true }],
  branches: [{ id: BRANCH_ID, name: 'Kadıköy', businessId: BUSINESS_ID }],
  warehouses: [{ id: WH_MAIN, name: 'Ana depo', branchId: BRANCH_ID, businessId: BUSINESS_ID, isSales: true, branchName: 'Kadıköy' }],
  suppliers: [
    { id: SUP_A, name: 'Değirmen', businessId: BUSINESS_ID, email: 'siparis@degirmen.test', schedule: null },
    { id: SUP_B, name: 'Toptancı', businessId: BUSINESS_ID, email: null, phone: '0532 123 45 67', schedule: null },
  ],
  statuses: { request: {} as never, order: {} as never, source: {} },
  can: { request: true, manage: true, receive: true, prices: true },
  acceptsSupplierPrices: true,
  orderMail: { enabled: true, code: null, reason: null },
  ...over,
});

const mail = (over: Partial<OrderMail> = {}): OrderMail => ({ id: 'mail-1', to: 'siparis@degirmen.test', status: 'SENT', errorCode: null, requestedByName: 'Ayşe Yılmaz', createdAt: '2026-12-14T10:00:00Z', finishedAt: '2026-12-14T10:00:02Z', ...over });

const order = (over: Partial<PurchaseOrder> = {}): PurchaseOrder => ({
  id: 'o-1', no: 'S-00001', number: 1, businessId: BUSINESS_ID, status: 'APPROVED', statusLabel: 'Onaylandı', source: 'MANUAL', sourceLabel: 'Elle',
  supplier: { id: SUP_A, name: 'Değirmen', email: 'siparis@degirmen.test' }, branch: { id: BRANCH_ID, name: 'Kadıköy' }, warehouse: { id: WH_MAIN, name: 'Ana depo' },
  orderDate: '2026-12-14', expectedDate: null, overdue: false, note: null, totalAmount: 21000, receivedAmount: 0, createdByName: 'Ayşe Yılmaz', createdAt: '2026-12-14T08:00:00Z',
  approvedByName: null, approvedAt: null, sentAt: null, sentByName: null, closedAt: null, closedByName: null, closeReason: null,
  lines: [{ id: 'ol-1', product: { id: 'p-un', name: 'Un', code: 'STK-0001', trackLots: false }, unit: { id: 'u-kg', abbreviation: 'kg' }, quantity: 10, receivedQuantity: 0, remaining: 10, over: false, unitPrice: 2100, lineTotal: 21000, note: null, agreedPrice: 2000, overAgreement: true }],
  receipts: [], matches: [], requests: [], approvalNeedsSecondPerson: false, mails: [],
  can: { edit: false, approve: false, send: true, receive: true, close: true, match: true, cancelReceipt: true, email: true },
  ...over,
});

const price = (over: Partial<SupplierPrice> = {}): SupplierPrice => ({
  id: 'pr-1', businessId: BUSINESS_ID, supplier: { id: SUP_A, name: 'Değirmen', archived: false }, product: { id: 'p-un', name: 'Un', code: 'STK-0001' },
  unit: { id: 'u-g', abbreviation: 'g' }, unitPrice: 2.2, basePrice: 2200, baseUnit: { id: 'u-kg', abbreviation: 'kg' }, validFrom: '2026-12-01', validTo: null,
  status: 'ACTIVE', current: true, note: null, createdByName: 'Ayşe Yılmaz', updatedByName: null, updatedAt: '2026-12-01T08:00:00Z', canManage: true, ...over,
});

const routes = (extra: Record<string, unknown> = {}, m = meta()) => ({
  ...baseRoutes(stockAccess()),
  'GET /purchasing/meta': m,
  'GET /purchasing/orders': { items: [], counts: { open: 0, overdue: 0, unmatched: 0, drafts: 0 } },
  'GET /stock/products/lookup': lookup,
  [`GET ${ORDER}/message`]: { to: 'siparis@degirmen.test', subject: 'Sipariş S-00001', body: 'Merhaba', sent: false, note: '' },
  ...extra,
});

async function openSend(user: ReturnType<typeof userEvent.setup>, name: string | RegExp = 'Tedarikçiye gönder') {
  await user.click(await screen.findByRole('button', { name }));
  return screen.findByRole('dialog', { name: 'Tedarikçiye gönder: S-00001' });
}

describe('fiyat listesini dosyadan alma', () => {
  it('tedarikçi seçilir, dosya önizlenir, onaylanınca yazılır', async () => {
    const user = userEvent.setup();
    const result = (dryRun: boolean) => ({
      dryRun,
      summary: { total: 2, create: 1, update: 0, skip: 0, error: 1 },
      rows: [
        { row: 2, code: 'STK-0001', name: 'Un', action: 'CREATE', messages: ['20,00 TL / kg yerine 21,50 TL / kg.'] },
        { row: 3, code: '', name: 'Bilinmeyen', action: 'ERROR', messages: ['Bu ürüne ait stok kartı bulunamadı.'] },
      ],
    });
    const { api } = renderApp(`${PATH}?sekme=fiyatlar&tedarikci=${SUP_A}`, {
      ...signedIn,
      routes: routes({ 'GET /purchasing/prices': { items: [price()], count: 1, truncated: false }, 'POST /purchasing/prices/import': (r: { body: { dryRun: boolean } }) => result(r.body.dryRun) }, meta({ acceptsPriceImport: true })),
    });
    await user.click(await screen.findByRole('button', { name: 'Dosyadan al' }));
    await user.click(await screen.findByRole('button', { name: 'Dosya seçmeye geç' }));
    const dialog = await screen.findByRole('dialog', { name: /Değirmen fiyat listesini al/ });
    await user.upload(within(dialog).getByLabelText('İçe aktarılacak dosya'), new File(['Ürün adı;Birim;Birim fiyat (TL, KDV hariç)\nUn;kg;21,50\nBilinmeyen;kg;5\n'], 'liste.csv', { type: 'text/csv' }));
    await user.click(await within(dialog).findByRole('button', { name: 'Ön izle' }));
    expect(await within(dialog).findByText('20,00 TL / kg yerine 21,50 TL / kg.')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Hatasız 1 satırı içe aktar' }));
    expect(await within(dialog).findByText(/İçe aktarma tamamlandı/)).toBeInTheDocument();
    const sent = api.calls.filter((r) => r.path === '/purchasing/prices/import').map((r) => r.body as Record<string, unknown>);
    expect(sent.map((b) => b.dryRun)).toEqual([true, false]);
    expect(sent[1]).toMatchObject({ businessId: BUSINESS_ID, supplierId: SUP_A, validTo: null });
    expect((sent[1].rows as object[])[0]).toMatchObject({ name: 'Un', unit: 'kg', unitPrice: '21,50' });
  });

  it('eski sunucuda düğme çıkmaz', async () => {
    renderApp(`${PATH}?sekme=fiyatlar`, { ...signedIn, routes: routes({ 'GET /purchasing/prices': { items: [price()], count: 1, truncated: false } }) });
    expect(await screen.findByRole('button', { name: 'Fiyat ekle' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Dosyadan al' })).toBeNull();
  });
});

describe('teklif isteme', () => {
  it('seçilen ürün ve tedarikçilerle ileti hazırlar; şimdiki fiyatı yazmaz', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(`${PATH}?sekme=fiyatlar`, {
      ...signedIn,
      routes: routes({ 'GET /purchasing/prices': { items: [price()], count: 1, truncated: false }, 'GET /purchasing/prices/template': reply(500, { message: 'Dosya hazırlanamadı.' }) }, meta({ acceptsQuoteRequest: true })),
    });
    await user.click(await screen.findByRole('button', { name: 'Teklif iste' }));
    const dialog = await screen.findByRole('dialog', { name: 'Fiyat teklifi iste' });
    await user.click(within(dialog).getByRole('button', { name: 'İletiyi hazırla' }));
    expect(await within(dialog).findByText('En az bir ürün ekleyin.')).toBeInTheDocument();
    await user.click(await within(dialog).findByRole('combobox', { name: '1. ürün' }));
    const first = (await screen.findAllByRole('option'))[0];
    await user.click(first);
    await user.type(within(dialog).getByLabelText('Yaklaşık miktar'), '100');
    await user.click(within(dialog).getByRole('button', { name: 'İletiyi hazırla' }));
    expect(await within(dialog).findByText('En az bir tedarikçi seçin.')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('checkbox', { name: 'Değirmen' }));
    await user.click(within(dialog).getByRole('checkbox', { name: 'Toptancı' }));
    await user.click(within(dialog).getByRole('button', { name: 'İletiyi hazırla' }));
    const body = (await within(dialog).findByLabelText('İleti metni')) as HTMLTextAreaElement;
    expect(body.value).toMatch(/yaklaşık 100 /);
    expect(body.value).toContain('Yılmaz Kafe');
    expect(body.value).not.toMatch(/₺|TL/);
    expect(within(dialog).getByRole('link', { name: 'Değirmen için e-posta aç' })).toHaveAttribute('href', expect.stringMatching(/^mailto:siparis@degirmen\.test\?subject=/));
    expect(within(dialog).queryByRole('link', { name: 'Toptancı için e-posta aç' })).toBeNull();
    const wa = new URL(within(dialog).getByRole('link', { name: "Toptancı için WhatsApp'ta aç" }).getAttribute('href')!);
    expect(wa.pathname).toBe('/905321234567');
    expect(wa.searchParams.get('text')).toContain(body.value);
    expect(within(dialog).queryByRole('link', { name: "Değirmen için WhatsApp'ta aç" })).toBeNull();
    await user.click(within(dialog).getByRole('button', { name: 'Doldurulacak dosyayı indir' }));
    expect(await within(dialog).findByText('Dosya hazırlanamadı.')).toBeInTheDocument();
    expect(api.calls.filter((c) => c.path.startsWith('/purchasing/prices/template'))).toHaveLength(1);
  });

  it('uzun metin e-posta bağlantısına sığmazsa yalnız konu yazılır', () => {
    expect(quoteMailto('a@b.test', 'Konu', 'kısa').bodyIncluded).toBe(true);
    const long = quoteMailto('a@b.test', 'Konu', 'ş'.repeat(1000));
    expect(long).toEqual({ href: 'mailto:a@b.test?subject=Konu', bodyIncluded: false });
  });
});

describe('tedarikçi fiyatı yazımı', () => {
  it('kuruşun altını kaybetmez, geçersizi reddeder', () => {
    expect(unitPriceOf('0,022')).toBe(2.2);
    expect(unitPriceOf('1.250,50')).toBe(125050);
    expect(unitPriceOf('20')).toBe(2000);
    for (const bad of ['', '0', 'abc', '-5', '1,2,3']) expect(unitPriceOf(bad)).toBeNull();
    // Türkçede nokta binlik ayırıcı: "1.500" bir buçuk lira diye kaydedilmez.
    for (const vague of ['1.500', '12.750', '1.234.567', '1,500.50', '12.50,5']) expect(unitPriceOf(vague)).toBeNull();
    expect(unitPriceOf('1.234.567,5')).toBe(123456750);
    expect(unitPriceOf('12.5')).toBe(1250);
    expect(unitPriceOf('0.022')).toBe(2.2);
    expect(unitPriceInput(2.2)).toBe('0,022');
    expect(unitPriceInput(2000)).toBe('20,00');
    expect(unitPriceInput(10000)).toBe('100,00');
    for (const k of [0.0001, 2.2, 45, 1999.5, 125050]) expect(unitPriceOf(unitPriceInput(k))).toBe(k);
  });
});

describe('tedarikçi fiyatları sekmesi', () => {
  it('eski sunucuda ve fiyat görmeyen kişide sekme yoktur', async () => {
    renderApp(`${PATH}?sekme=siparisler`, { ...signedIn, routes: routes({}, meta({ acceptsSupplierPrices: undefined })) });
    const tabs = await screen.findByRole('tablist', { name: 'Satın alma bölümleri' });
    expect(within(tabs).queryByRole('tab', { name: 'Fiyatlar' })).not.toBeInTheDocument();
  });

  it('geçerli fiyatları ister; önüne geçilen fiyatı ve düzenleme iznini satırda gösterir', async () => {
    const { api } = renderApp(`${PATH}?sekme=fiyatlar`, {
      ...signedIn,
      routes: routes({ 'GET /purchasing/prices': { items: [price(), price({ id: 'pr-2', current: false, supplier: { id: SUP_B, name: 'Toptancı', archived: true }, canManage: false })], count: 2, truncated: false } }),
    });
    const table = await screen.findByRole('table', { name: 'Tedarikçi fiyatları' });
    const [, a, b] = within(table).getAllByRole('row');
    expect(a).toHaveTextContent('₺0,022 / g');
    expect(a).toHaveTextContent('₺22,00 / kg');
    expect(within(a).getByRole('button', { name: 'Değirmen Un fiyatını düzenle' })).toBeInTheDocument();
    expect(b).toHaveTextContent('Yerine yeni fiyat geçti');
    expect(b).toHaveTextContent('Toptancı (arşivde)');
    expect(within(b).queryByRole('button')).not.toBeInTheDocument();
    expect(api.find('GET', '/purchasing/prices')[0].query.get('status')).toBe('ACTIVE');
  });

  it('yeni fiyat ürünün birimiyle yazılır; aynı gün başlayan kayıt varsa onu düzeltmeye götürür', async () => {
    const user = userEvent.setup({ delay: null });
    const { api } = renderApp(`${PATH}?sekme=fiyatlar&tedarikci=${SUP_A}`, {
      ...signedIn,
      routes: routes({
        'GET /purchasing/prices': { items: [price()], count: 1, truncated: false },
        'POST /purchasing/prices': reply(409, { code: 'SUPPLIER_PRICE_EXISTS', message: 'Un için bu tedarikçide bir fiyat zaten var.', priceIds: ['pr-1'] }),
        'PUT /purchasing/prices/pr-1': price(),
      }),
    });
    await user.click(await screen.findByRole('button', { name: 'Fiyat ekle' }));
    const add = await screen.findByRole('dialog', { name: 'Tedarikçi fiyatı ekle' });
    await user.click(await within(add).findByRole('combobox', { name: '1. ürün' }));
    await user.click(await screen.findByRole('option', { name: /Un/ }));
    await user.type(within(add).getByLabelText('1. satır birim fiyat'), '20,5');
    await user.click(within(add).getByRole('button', { name: 'Kaydet' }));
    expect(await within(add).findByText(/bir fiyat zaten var/)).toBeInTheDocument();
    expect(api.find('POST', '/purchasing/prices')[0].body).toMatchObject({ businessId: BUSINESS_ID, supplierId: SUP_A, validTo: null, lines: [{ productId: 'p-un', unitId: 'u-kg', unitPrice: 2050 }] });

    await user.click(within(add).getByRole('button', { name: 'Var olan fiyatı düzelt' }));
    const edit = await screen.findByRole('dialog', { name: 'Fiyatı düzenle' });
    const field = within(edit).getByLabelText('Birim fiyat');
    expect(field).toHaveValue('0,022');
    await user.clear(field);
    await user.type(field, '0,0205');
    await user.click(within(edit).getByRole('button', { name: 'Kaydet' }));
    expect(await screen.findByText('Fiyat güncellendi.')).toBeInTheDocument();
    expect(api.find('PUT', '/purchasing/prices/pr-1')[0].body).toEqual({ unitPrice: 2.05, validFrom: '2026-12-01', validTo: null, note: null });
  });

  it('başlamamış fiyat "itibaren" der; binlik noktalı fiyat kaydedilmez, birim değişince eski tutar kalmaz', async () => {
    const user = userEvent.setup({ delay: null });
    const { api } = renderApp(`${PATH}?sekme=fiyatlar`, {
      ...signedIn,
      routes: routes({ 'GET /purchasing/prices': { items: [price({ status: 'UPCOMING', validFrom: '2027-01-07' })], count: 1, truncated: false } }),
    });
    const table = await screen.findByRole('table', { name: 'Tedarikçi fiyatları' });
    expect(table).toHaveTextContent('gününden itibaren, süresiz');
    expect(table).not.toHaveTextContent('gününden beri');
    await user.click(within(table).getByRole('button', { name: 'Değirmen Un fiyatını düzenle' }));
    const edit = await screen.findByRole('dialog', { name: 'Fiyatı düzenle' });
    await user.click(await within(edit).findByRole('combobox', { name: 'Birim' }));
    await user.click(await screen.findByRole('option', { name: /kg/ }));
    const field = within(edit).getByLabelText('Birim fiyat');
    expect(field).toHaveValue('');
    await user.type(field, '1.500');
    await user.click(within(edit).getByRole('button', { name: 'Kaydet' }));
    expect(await within(edit).findByText('Fiyat geçersiz. Bin beş yüz için 1500 ya da 1.500,00 yazın.')).toBeInTheDocument();
    expect(api.find('PUT', '/purchasing/prices/pr-1')).toHaveLength(0);
  });

  it('karşılaştırmada en ucuzu yazıyla belirtir; tek teklife "en uygun" demez', async () => {
    const offer = { priceId: 'a', supplierId: SUP_A, supplierName: 'Değirmen', unitPrice: 2000, unit: 'kg', validFrom: '2026-12-01', validTo: null, basePrice: 2000, best: true, diffPct: 0 };
    const kg = { id: 'u-kg', abbreviation: 'kg' };
    const data: PriceComparison = {
      day: '2026-12-28',
      truncated: false,
      items: [
        { product: { id: 'p-un', name: 'Un', code: null }, unit: kg, lastCost: 2100, comparable: true, bestSupplierId: SUP_A, offers: [offer, { ...offer, priceId: 'b', supplierId: SUP_B, supplierName: 'Toptancı', basePrice: 2200, best: false, diffPct: 10 }] },
        { product: { id: 'p-tuz', name: 'Tuz', code: null }, unit: kg, lastCost: null, comparable: false, bestSupplierId: SUP_A, offers: [{ ...offer, priceId: 'c' }] },
      ],
    };
    renderApp(`${PATH}?sekme=fiyatlar&gorunum=karsilastir`, { ...signedIn, routes: routes({ 'GET /purchasing/prices/compare': data }) });
    const flour = await screen.findByRole('region', { name: 'Un' });
    const [best, other] = within(flour).getAllByRole('listitem');
    expect(best).toHaveTextContent('En uygun');
    expect(other).toHaveTextContent('%10 pahalı');
    const salt = screen.getByRole('region', { name: 'Tuz' });
    expect(salt).toHaveTextContent('Tek teklif');
    expect(salt).not.toHaveTextContent('En uygun');
  });
});

describe('siparişi e-postayla gönderme', () => {
  it('kayıtlı adrese gönderir, anlaşmadan pahalı satırı gösterir', async () => {
    const user = userEvent.setup({ delay: null });
    const { api } = renderApp(`${PATH}?sekme=siparisler&siparis=o-1`, { ...signedIn, routes: routes({ [`GET ${ORDER}`]: order(), [`POST ${ORDER}/send`]: reply(201, { ...order({ status: 'SENT', mails: [mail()] }), alreadySent: false }) }) });
    expect(await screen.findByText('Anlaşma ₺20,00')).toBeInTheDocument();
    const dialog = await openSend(user);
    expect(await within(dialog).findByLabelText('Alıcı')).toHaveValue('siparis@degirmen.test');
    await user.click(within(dialog).getByRole('button', { name: 'E-postayla gönder' }));
    expect(await screen.findByText('Sipariş siparis@degirmen.test adresine e-postayla gönderildi.')).toBeInTheDocument();
    expect(api.find('POST', `${ORDER}/send`)[0].body).toEqual({ via: 'EMAIL' });
  });

  it('gönderim kapalıysa nedenini yazar, elle işaretleme açık kalır', async () => {
    const user = userEvent.setup({ delay: null });
    const { api } = renderApp(`${PATH}?sekme=siparisler&siparis=o-1`, {
      ...signedIn,
      routes: routes({ [`GET ${ORDER}`]: order(), [`POST ${ORDER}/send`]: order({ status: 'SENT' }) }, meta({ orderMail: { enabled: false, code: 'MAIL_DISABLED', reason: 'E-posta gönderimi bu kurulumda kapalı.' } })),
    });
    const dialog = await openSend(user);
    expect(await within(dialog).findByText('E-posta gönderimi bu kurulumda kapalı.')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'E-postayla gönder' })).toBeDisabled();
    await user.click(within(dialog).getByRole('button', { name: 'Gönderildi olarak işaretle' }));
    await waitFor(() => expect(api.find('POST', `${ORDER}/send`)).toHaveLength(1));
    expect(api.find('POST', `${ORDER}/send`)[0].body ?? {}).not.toHaveProperty('via');
  });

  it('sonucu belirsiz gönderim uyarmadan yinelenmez; bilerek yinelenirse önceki kaydın kimliği gider', async () => {
    const user = userEvent.setup({ delay: null });
    let sent = 0;
    const { api } = renderApp(`${PATH}?sekme=siparisler&siparis=o-1`, {
      ...signedIn,
      routes: routes({
        [`GET ${ORDER}`]: () => order({ mails: sent ? [mail({ status: 'UNKNOWN', errorCode: 'NO_ANSWER' })] : [] }),
        [`POST ${ORDER}/send`]: () => (sent++ ? reply(201, { ...order({ status: 'SENT' }), alreadySent: false }) : reply(409, { code: 'ORDER_MAIL_UNKNOWN', message: 'Posta servisi yanıt vermedi.' })),
      }),
    });
    const dialog = await openSend(user);
    await within(dialog).findByLabelText('Alıcı');
    await user.click(within(dialog).getByRole('button', { name: 'E-postayla gönder' }));
    expect(await within(dialog).findByText(/gitmiş olabilir/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Yeniden gönder' }));
    await waitFor(() => expect(api.find('POST', `${ORDER}/send`)).toHaveLength(2));
    expect(api.find('POST', `${ORDER}/send`)[1].body).toEqual({ via: 'EMAIL', resendOf: 'mail-1' });
  });

  it('gönderilmiş siparişte ikinci e-posta için uyarır, yeni adres yalnız değişince gider', async () => {
    const user = userEvent.setup({ delay: null });
    const { api } = renderApp(`${PATH}?sekme=siparisler&siparis=o-1`, {
      ...signedIn,
      routes: routes({ [`GET ${ORDER}`]: order({ status: 'SENT', can: { ...order().can, send: false }, mails: [mail(), mail({ id: 'mail-0', status: 'FAILED', errorCode: 'REJECTED' })] }), [`POST ${ORDER}/send`]: reply(201, { ...order(), alreadySent: true }) }),
    });
    const history = await screen.findByRole('region', { name: 'E-posta geçmişi' });
    expect(history).toHaveTextContent('posta servisi kabul etmedi');
    const dialog = await openSend(user, 'E-postayla gönder');
    expect(await within(dialog).findByText(/ikinci bir e-posta gider/)).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'Gönderildi olarak işaretle' })).not.toBeInTheDocument();
    const to = within(dialog).getByLabelText('Alıcı');
    await user.clear(to);
    expect(within(dialog).getByRole('button', { name: 'Yeniden gönder' })).toBeDisabled();
    await user.type(to, 'yeni@degirmen.test');
    await user.click(within(dialog).getByRole('button', { name: 'Yeniden gönder' }));
    expect(await screen.findByText(/ikinci e-posta gönderilmedi/)).toBeInTheDocument();
    expect(api.find('POST', `${ORDER}/send`)[0].body).toEqual({ via: 'EMAIL', to: 'yeni@degirmen.test', resendOf: 'mail-1' });
  });
});

describe('yıllık alış sekmesi', () => {
  const months = (...first: number[]) => Array.from({ length: 12 }, (_, i) => first[i] ?? 0);
  const row = (over = {}) => ({ id: SUP_A, name: 'Değirmen', businessId: BUSINESS_ID, businessName: 'Moda', months: months(125000, 0, 50000), total: 175000, unpricedCount: 0, ...over });
  const yearly = (year: number, over = {}) => ({
    year, currency: 'TRY',
    months: months(145000, 0, 50000).map((amount, i) => ({ month: `${year}-${String(i + 1).padStart(2, '0')}`, amount, unpricedCount: 0 })),
    suppliers: [row(), row({ id: null, name: '', months: months(20000), total: 20000, unpricedCount: 2 })],
    categories: [row({ id: 'k-1', name: 'Kuru gıda', months: months(145000, 0, 50000), total: 195000 })],
    total: { amount: 195000, unpricedCount: 2 }, ...over,
  });
  const thisYear = new Date().getFullYear();
  const open = (extra: Record<string, unknown> = {}) =>
    renderApp(`${PATH}?sekme=yillik`, { ...signedIn, routes: routes({ 'GET /purchasing/yearly': (req: { query: URLSearchParams }) => yearly(Number(req.query.get('year'))), 'GET /stock/categories': { canManage: true, items: [{ id: 'k-1', name: 'Kuru gıda', archived: false }] }, ...extra }) });

  it('12 ayı tedarikçiye göre verir, tedarikçisi yazılmamışı ve fiyatsız satırı söyler', async () => {
    const { api } = open();
    const table = await screen.findByRole('table', { name: 'Tedarikçiye göre yıllık alış' });
    const [head, a, b, sum] = within(table).getAllByRole('row');
    expect(within(head).getAllByRole('columnheader')).toHaveLength(14);
    expect(a).toHaveTextContent(/^Değirmen.*1\.750,00.*1\.250,00–.*500,00/);
    expect(b).toHaveTextContent('Belirtilmedi2 fiyatsız satır');
    expect(sum).toHaveTextContent(/^Toplam.*1\.950,00/);
    expect(screen.getByRole('alert')).toHaveTextContent('2 satırın fiyatı girilmemiş; toplamlar eksik olabilir.');
    expect(screen.getByText(/Tedarikçiye iade düşülmez/)).toBeInTheDocument();
    expect(api.find('GET', '/purchasing/yearly').at(-1)!.query.get('year')).toBe(String(thisYear));
  });

  it('ürün grubuna geçer; yıl değişince yanıt gelene kadar eski yılın rakamı durmaz', async () => {
    const user = userEvent.setup();
    const late = gate(yearly(thisYear - 1, { categories: [row({ id: 'k-1', name: 'Kuru gıda', total: 999900 })] }));
    let answer: unknown = yearly(thisYear);
    open({ 'GET /purchasing/yearly': (req: never) => (typeof answer === 'function' ? answer(req) : answer) });
    await user.click(await screen.findByRole('button', { name: 'Ürün grubuna göre' }));
    expect(await screen.findByRole('table', { name: 'Ürün grubuna göre yıllık alış' })).toHaveTextContent('Kuru gıda');
    answer = late.route;
    await user.click(screen.getByRole('combobox', { name: 'Yıl' }));
    await user.click(screen.getByRole('option', { name: String(thisYear - 1) }));
    await waitFor(() => expect(screen.queryByRole('table')).not.toBeInTheDocument());
    expect(screen.getByRole('button', { name: 'Excel' })).toBeDisabled();
    late.open();
    expect(await screen.findByRole('table', { name: 'Ürün grubuna göre yıllık alış' })).toHaveTextContent(/9\.999,00/);
  });
});

import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { MyAccess } from '../../../api/types';
import { notificationTarget } from '../../../components/NotificationBell';
import { applyMultiplier, type EInvoiceSettings, type Incoming, type IncomingDetail, type LineMatch, matchSummary, multiplierOf, totalGap, type UploadResult } from '../../../lib/ebelge';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, type FakeRequest, ownerAccess, reply, signedInRoutes, staffAccess } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';
import { navFor } from '../PanelLayout';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const INCOMING_ID = '66666666-6666-4666-8666-666666666666';

const KEYS = ['FINANCE_VIEW', 'FINANCE_MANAGE', 'INVOICE_CREATE', 'INVOICE_APPROVE', 'INVOICE_DELETE', 'STOCK_VIEW', 'STOCK_ENTRY'];

function access(modules: Record<string, boolean> = { FINANCE: true, STOCK: true }): MyAccess {
  const a = ownerAccess();
  return { ...a, permissions: { ...a.permissions, ...Object.fromEntries(KEYS.map((k) => [k, 'ACCOUNT'])) }, modules } as MyAccess;
}

const scope = {
  items: [{ branchId: BRANCH_ID, branchName: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe', canView: true, canCreate: true, canApprove: true, canDelete: true, canManage: true }],
  businesses: [{ id: BUSINESS_ID, name: 'Yılmaz Kafe', canManageDefinitions: true }],
};
const stockWarehouses = {
  branches: [{ id: BRANCH_ID, name: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe', canManage: true }],
  items: [{ id: 'w-main', name: 'Ana depo', branchId: BRANCH_ID, businessId: BUSINESS_ID, branchName: 'Kadıköy', isSales: true, archived: false, stockedProducts: 1, canManage: true }],
};

const settings = (over: Partial<EInvoiceSettings> = {}): EInvoiceSettings => ({
  businessId: BUSINESS_ID,
  provider: 'NONE',
  providerAvailable: false,
  providers: [
    { key: 'NONE', label: 'Bağlı değil (XML yükleyerek)' },
    { key: 'FAKE', label: 'Deneme sürücüsü' },
  ],
  username: null,
  hasSecret: false,
  secretHint: null,
  paymentMappings: [],
  paymentTypes: [
    { key: 'CASH', label: 'Nakit' },
    { key: 'CARD', label: 'Kart' },
  ],
  lastTestAt: null,
  lastTestOk: null,
  lastTestMessage: null,
  lastSyncAt: null,
  lastSyncMessage: null,
  updatedByName: null,
  updatedAt: null,
  canManage: true,
  readerEnabled: false,
  ...over,
});

const incoming = (over: Partial<Incoming> = {}): Incoming => ({
  id: INCOMING_ID,
  businessId: BUSINESS_ID,
  source: 'UPLOAD',
  uuid: 'aaaaaaaa-0000-4000-8000-000000000001',
  documentNo: 'ABC2026000000001',
  issueDate: '2026-12-10',
  dueDate: null,
  profile: 'TICARIFATURA',
  typeCode: 'SATIS',
  senderTaxId: '4810058590',
  senderName: 'Toptancı Ahmet',
  currency: 'TRY',
  lineTotal: 100000,
  taxTotal: 20000,
  payableAmount: 120000,
  paymentMeans: '48',
  paymentType: 'CARD',
  paymentTypeLabel: 'Kart',
  status: 'NEW',
  partyId: null,
  partyName: null,
  invoiceId: null,
  invoiceStatus: null,
  paymentId: null,
  convertedAt: null,
  convertedByName: null,
  ignoredAt: null,
  ignoredByName: null,
  lineCount: 2,
  receivedAt: '2026-12-10T09:00:00.000Z',
  ...over,
});

const detail = (over: Partial<IncomingDetail> = {}): IncomingDetail => ({
  ...incoming(),
  hasXml: true,
  note: null,
  stockEnabled: true,
  supplier: { id: 'p1', name: 'Toptancı Ahmet', isSupplier: true, archived: false },
  lines: [
    {
      index: 0, name: 'Süt 1L', sellerCode: 'S-1', barcode: '8690000000011', quantity: 12, unit: 'adet', unitCode: 'C62', unitPrice: 4000, vatRate: 1, discount: 0, lineTotal: 48000,
      match: { id: 'm1', basis: 'BARCODE', productId: 'p-sut', productName: 'Süt', productCode: 'STK-0002', unitId: 'u-lt', unitName: 'Litre', multiplier: 1 },
      suggestion: null,
    },
    {
      index: 1, name: 'Un 25 kg', sellerCode: null, barcode: null, quantity: 2, unit: 'çuval', unitCode: null, unitPrice: 26000, vatRate: 1, discount: 0, lineTotal: 52000,
      match: null,
      suggestion: { productId: 'p-un', productName: 'Un', productCode: 'STK-0003', unitId: 'u-kg', unitName: 'Kilogram' },
    },
  ],
  ...over,
});

const list = (items: Incoming[]) => ({ total: items.length, counts: { NEW: 1, CONVERTED: 3, IGNORED: 0 }, items });

const baseRoutes = (a: MyAccess) => ({
  ...signedInRoutes(a),
  'GET /finance/ledger/scope': scope,
  'GET /finance/e-belge/settings': settings(),
  'GET /finance/e-belge/incoming': list([incoming()]),
  'GET /stock/warehouses': stockWarehouses,
  'GET /finance/parties': { items: [], truncated: false, partialScope: false, cities: [], totals: { count: 0, payable: 0, receivable: 0, overduePayable: 0, overdueReceivable: 0 }, canCreate: true },
});

describe('e-Belge yardımcıları', () => {
  it('çarpan metnini okur ve satıra sunucuyla aynı kuralla uygular', () => {
    expect(multiplierOf('')).toBe(1);
    expect(multiplierOf('12')).toBe(12);
    expect(multiplierOf('0,5')).toBe(0.5);
    expect(multiplierOf('-2')).toBeNull();
    expect(multiplierOf('abc')).toBeNull();
    expect(applyMultiplier(2, 26000, 25)).toEqual({ quantity: 50, unitPrice: 1040 });
    expect(applyMultiplier(3, 1000, 3)).toEqual({ quantity: 9, unitPrice: 333.33 });
    expect(applyMultiplier(3, 1000, 1)).toEqual({ quantity: 3, unitPrice: 1000 });
    expect(matchSummary({ productName: 'Un', unitName: 'kg', multiplier: 25 })).toBe('Un · 1 birim = 25 kg');
    expect(matchSummary({ productName: 'Süt', unitName: 'Litre', multiplier: 1 })).toBe('Süt (Litre)');
    expect(totalGap(null, 100)).toBeNull();
    expect(totalGap(12000, 11999)).toBe(1);
  });

  it('gelen e-Fatura bildirimi yalnızca e-Belge ekranını açar', () => {
    const n = { kind: 'FINANCE_EINVOICE_INCOMING', entityType: 'BUSINESS' };
    expect(notificationTarget({ ...n, link: `/panel/finans/e-belge?businessId=${BUSINESS_ID}` }, 'panel')).toBe(`/panel/finans/e-belge?businessId=${BUSINESS_ID}`);
    expect(notificationTarget({ ...n, link: 'https://kotu.example/x' }, 'panel')).toBe('/panel/finans/e-belge');
    expect(notificationTarget({ ...n, link: null }, 'staff')).toBeNull();
  });

  it('fatura eşleşmeleri menüsü stok modülü kapalıyken görünmez', () => {
    const labels = (a: MyAccess) => navFor(a).groups.find((g) => g.id === 'muhasebe')?.items.filter((i) => i.section === 'Cari ve fatura').map((i) => i.label) ?? [];
    expect(labels(access())).toEqual(expect.arrayContaining(['e-Belge', 'Fatura eşleşmeleri']));
    expect(labels(access({ FINANCE: true, STOCK: false }))).toContain('e-Belge');
    expect(labels(access({ FINANCE: true, STOCK: false }))).not.toContain('Fatura eşleşmeleri');
    expect(labels({ ...staffAccess(), modules: { FINANCE: true } } as MyAccess)).not.toContain('e-Belge');
  });
});

describe('e-Belge ekranı', () => {
  it('gelen e-Faturaları sekme sayılarıyla listeler; entegratör yokken Yenile düğmesi çıkmaz', async () => {
    const { api } = renderApp('/panel/finans/e-belge', { ...signedIn, routes: baseRoutes(access()) });
    const table = await screen.findByRole('table', { name: 'Gelen e-Faturalar' });
    expect(within(table).getByText('Toptancı Ahmet')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Aktarılmamışlar (1)' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Aktarılmışlar (3)' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Yenile' })).not.toBeInTheDocument();
    expect(screen.getByText('Entegratör ayarları')).toBeInTheDocument();
    const call = api.find('GET', '/finance/e-belge/incoming')[0];
    expect(call.query.get('businessId')).toBe(BUSINESS_ID);
    expect(call.query.get('status')).toBe('NEW');
  });

  it('XML yükleme dosyayı işletmeyle birlikte gönderir', async () => {
    const uploaded: UploadResult = {
      duplicate: false,
      incoming: incoming(),
      party: null,
      draft: { documentNo: 'ABC2026000000001', documentDate: '2026-12-10', dueDate: null, supplierName: 'Toptancı Ahmet', supplierTaxId: '4810058590', isReturn: false, lines: [], expectedTotal: 120000, rounding: 0, discount: 0, warnings: [] },
    };
    const { api } = renderApp('/panel/finans/e-belge', { ...signedIn, routes: { ...baseRoutes(access()), 'POST /finance/e-belge/upload': reply(201, uploaded) } });
    await screen.findByRole('table', { name: 'Gelen e-Faturalar' });
    const input = screen.getAllByLabelText('e-Fatura XML dosyası')[0];
    fireEvent.change(input, { target: { files: [new File(['<Invoice/>'], 'fatura.xml', { type: 'text/xml' })] } });
    await waitFor(() => expect(api.find('POST', '/finance/e-belge/upload')).toHaveLength(1));
    const call = api.find('POST', '/finance/e-belge/upload')[0];
    expect(call.query.get('businessId')).toBe(BUSINESS_ID);
    expect(call.body).toBeInstanceOf(FormData);
  });

  it('gelen faturada kur uyarısından sonra kullanıcının kararını bekler, çevirmeden aktarmada kur yollamaz', async () => {
    const user = userEvent.setup();
    const path = '/finance/e-belge/incoming/'+INCOMING_ID;
    const { api } = renderApp('/panel/finans/e-belge?belge='+INCOMING_ID, {
      ...signedIn, routes: {
        ...baseRoutes(access()), ['GET '+path]: { ...detail(), currency: 'EUR' },
        ['POST '+path+'/convert']: () => reply(409, { code: 'CURRENCY_MISMATCH', message: 'Farklı para birimi',
          documentCurrency: 'EUR', businessCurrency: 'TRY', suggestedRate: 45.7 }),
      },
    });
    const dialog = await screen.findByRole('dialog', { name: 'Toptancı Ahmet · ABC2026000000001' });
    await user.click(within(dialog).getByRole('button', { name: 'Alış faturasına aktar' }));
    const box = within(dialog);
    const submit = box.getByRole('button', { name: 'Taslak faturayı aç' });
    await user.click(submit);
    expect(await box.findByLabelText('Döviz kuru')).toHaveValue('45,7');
    expect(submit).toBeDisabled();
    expect(api.find('POST', path+'/convert')).toHaveLength(1);
    await user.click(box.getByRole('radio', { name: 'Çevirmeden taslağa aktar' }));
    await user.click(submit);
    await waitFor(() => expect(api.find('POST', path+'/convert')).toHaveLength(2));
    const body = api.find('POST', path+'/convert')[1].body;
    expect(body).toMatchObject({ acknowledgeCurrency: true });
    expect(body).not.toHaveProperty('exchangeRate');
  });

  it('e-Fatura açılır, eşleşmeler görünür ve alış faturasına aktarma gövdesi gönderilir', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(`/panel/finans/e-belge?belge=${INCOMING_ID}`, {
      ...signedIn,
      routes: {
        ...baseRoutes(access()),
        [`GET /finance/e-belge/incoming/${INCOMING_ID}`]: detail(),
        [`POST /finance/e-belge/incoming/${INCOMING_ID}/convert`]: (r: FakeRequest) => reply(201, { incoming: incoming({ status: 'CONVERTED' }), invoiceId: 'i9', paymentId: (r.body as { createPayment: boolean }).createPayment ? 'pay1' : null, partyId: 'p1', difference: 0 }),
      },
    });
    const dialog = await screen.findByRole('dialog', { name: 'Toptancı Ahmet · ABC2026000000001' });
    const lines = await within(dialog).findByRole('table', { name: 'Kalemler' });
    expect(within(lines).getByText('Süt 1L')).toBeInTheDocument();
    expect(within(lines).getByText('Öneri: Un')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Alış faturasına aktar' }));
    const form = await within(dialog).findByRole('region', { name: 'Alış faturasına aktar' });
    await user.click(within(form).getByRole('checkbox', { name: /Un 25 kg → Un/ }));
    await user.click(within(form).getByRole('checkbox', { name: /Ödemesini de taslak olarak ekle/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Taslak faturayı aç' }));
    await waitFor(() => expect(api.find('POST', `/finance/e-belge/incoming/${INCOMING_ID}/convert`)).toHaveLength(1));
    expect(api.find('POST', `/finance/e-belge/incoming/${INCOMING_ID}/convert`)[0].body).toEqual({
      branchId: BRANCH_ID,
      stockWarehouseId: 'w-main',
      createPayment: true,
      lines: [{ index: 1, stockProductId: 'p-un', stockUnitId: 'u-kg' }],
    });
  });

  it('gider ve kasa modülü kapalıyken sayfa modülün kapalı olduğunu söyler', async () => {
    const off = { ...ownerAccess(), modules: { FINANCE: false } } as MyAccess;
    renderApp('/panel/finans/e-belge', { ...signedIn, routes: signedInRoutes(off) });
    expect(await screen.findByText(/Gider ve kasa modülü bu hesapta kapalı/)).toBeInTheDocument();
  });
});

const lineMatch = (over: Partial<LineMatch> = {}): LineMatch => ({
  id: 'lm1',
  businessId: BUSINESS_ID,
  supplierTaxId: '4810058590',
  supplierName: 'Toptancı Ahmet',
  lineText: 'un 25 kg',
  barcode: null,
  supplierCode: null,
  productId: 'p-un',
  productName: 'Un',
  productCode: 'STK-0003',
  productArchived: false,
  unitId: 'u-kg',
  unitName: 'Kilogram',
  multiplier: 25,
  source: 'LEARNED',
  useCount: 4,
  lastUsedAt: '2026-12-10T09:00:00.000Z',
  archivedAt: null,
  createdByName: 'Ayşe Yılmaz',
  updatedAt: '2026-12-10T09:00:00.000Z',
  ...over,
});

describe('fatura satırı eşleşmeleri', () => {
  it('eşleşmeleri listeler; eşlenmemiş satırlar sekmesi öneriyi gösterir', async () => {
    const user = userEvent.setup();
    renderApp('/panel/finans/fatura-eslesmeleri', {
      ...signedIn,
      routes: {
        ...baseRoutes(access()),
        'GET /finance/line-matches': { total: 1, items: [lineMatch()] },
        'GET /finance/line-matches/unmatched': {
          total: 1,
          items: [{ name: 'Şeker 5 kg', supplierTaxId: '4810058590', supplierName: 'Toptancı Ahmet', barcode: null, code: null, count: 3, lastDate: '2026-12-10', suggestion: { productId: 'p-seker', productName: 'Şeker', productCode: 'STK-0004', unitId: 'u-kg', unitName: 'Kilogram' } }],
        },
      },
    });
    expect(await screen.findByText('"un 25 kg"')).toBeInTheDocument();
    expect(screen.getByText(/Un · 1 birim = 25 Kilogram/)).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: /Yalnızca eşlenmemiş/ }));
    expect(await screen.findByText('Şeker 5 kg')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Şeker 5 kg satırını eşle' })).toHaveTextContent('Öneriyle eşle');
  });

  it('vergi numarası olmayan tedarikçinin kuralı onundur: adı görünür, öneri kabulünde de o cariyle gider', async () => {
    const user = userEvent.setup();
    const suggestion = { productId: 'p-seker', productName: 'Şeker', productCode: 'STK-0004', unitId: 'u-kg', unitName: 'Kilogram' }; // i18n-ignore: test verisi
    const line = (name: string, over: object) => ({ name, supplierTaxId: null, supplierPartyId: null, supplierName: null, barcode: null, code: null, count: 1, lastDate: '2026-12-10', suggestion, ...over });
    const { api } = renderApp('/panel/finans/fatura-eslesmeleri', {
      ...signedIn,
      routes: {
        ...baseRoutes(access()),
        'GET /finance/line-matches': { total: 2, items: [lineMatch({ supplierTaxId: null, supplierPartyId: 'p-pazar', supplierName: 'Pazarcı Veli' }), lineMatch({ id: 'lm2', lineText: 'tuz', supplierTaxId: null, supplierPartyId: null, supplierName: null })] }, // i18n-ignore: test verisi
        'GET /finance/line-matches/unmatched': { total: 2, items: [line('Şeker', { supplierPartyId: 'p-pazar', supplierName: 'Pazarcı Veli' }), line('Şeker', { supplierPartyId: 'p-hal', supplierName: 'Hal Ali' })] }, // i18n-ignore: test verisi
        'GET /stock/products/lookup': { items: [{ id: 'p-un', name: 'Un', code: 'STK-0003', unitId: 'u-kg', displayUnitId: null, family: 'MASS' }], units: [{ id: 'u-kg', name: 'Kilogram', abbreviation: 'kg', family: 'MASS', factor: 1 }] },
        'PUT /finance/line-matches/lm1': lineMatch(),
        'POST /finance/line-matches/accept-suggestions': { created: 1, skipped: [] },
      },
    });
    const table = await screen.findByRole('table', { name: 'Eşleşmeler' });
    expect(within(table).getAllByRole('cell', { name: 'Pazarcı Veli' })).toHaveLength(1);
    expect(within(table).getAllByRole('cell', { name: 'Bütün tedarikçiler' })).toHaveLength(1);
    await user.click(within(table).getAllByRole('button', { name: 'Düzenle' })[0]);
    const dialog = await screen.findByRole('dialog', { name: 'Eşleşmeyi düzenle' });
    expect(within(dialog).getByText('Pazarcı Veli')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('checkbox', { name: 'Bütün tedarikçilerde geçerli olsun' }));
    await user.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PUT', '/finance/line-matches/lm1')).toHaveLength(1));
    expect(api.find('PUT', '/finance/line-matches/lm1')[0].body).toMatchObject({ supplierTaxId: null, supplierPartyId: null });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    // Aynı satır adı iki ayrı caride: yalnız seçilen gider.
    await user.click(screen.getByRole('tab', { name: /Yalnızca eşlenmemiş/ }));
    await user.click((await screen.findAllByRole('checkbox', { name: 'Şeker önerisini seç' }))[1]);
    await user.click(screen.getByRole('button', { name: 'Seçili önerileri kabul et (1)' }));
    await waitFor(() => expect(api.find('POST', '/finance/line-matches/accept-suggestions')).toHaveLength(1));
    expect(api.find('POST', '/finance/line-matches/accept-suggestions')[0].body.items).toEqual([{ name: 'Şeker', supplierTaxId: null, supplierPartyId: 'p-hal', barcode: null, code: null }]);
  });

  it('stok modülü kapalıyken eşleşme yapılamayacağını söyler', async () => {
    renderApp('/panel/finans/fatura-eslesmeleri', { ...signedIn, routes: { ...baseRoutes(access({ FINANCE: true, STOCK: false })), 'GET /finance/line-matches': { total: 0, items: [] } } });
    expect(await screen.findByText(/Stok/)).toBeInTheDocument();
  });
});

describe('tam sayfa alış faturası', () => {
  const formRoutes = (a: MyAccess, readerEnabled: boolean) => ({
    ...baseRoutes(a),
    'GET /finance/invoice-reader': { enabled: readerEnabled, driver: readerEnabled ? 'fake' : 'none' },
    'GET /finance/vat-groups': { canManage: true, items: [{ id: 'g20', businessId: BUSINESS_ID, name: 'Genel', rate: 20, sortOrder: 0, system: true, archived: false, usage: 0, canManage: true }] },
    'GET /finance/invoice-lines/price-hints': { items: [] },
    'GET /finance/invoice-lines/product-names': { items: [] },
    'GET /finance/categories': { canManage: true, items: [] },
    'GET /finance/tags': { canManage: true, items: [] },
    'GET /stock/products/lookup': { items: [], units: [] },
  });

  describe('yapay zekâ okumadan önce sorar', () => {
    const NEW = '/panel/finans/faturalar/yeni?tur=alis';
    const status = { enabled: true, driver: 'ai', balance: 498, models: [
      { key: 'm-1', label: 'Birinci', providerLabel: 'A', recommended: true, credits: 36 },
      { key: 'm-2', label: 'İkinci', providerLabel: 'B', recommended: false, credits: 108 },
    ] };
    const read = { via: 'READER', party: null, businessCurrency: 'TRY', draft: { currency: 'TRY', documentNo: 'OKU-1', warnings: [], discount: 0, expectedTotal: 1000,
      lines: [{ productName: 'Un', unit: 'kg', unitPrice: 1000, quantity: 1, discount: 0, vatRate: 20, vatIncluded: false }] } };
    const reads = (api: ReturnType<typeof renderApp>['api']) => api.find('POST', '/finance/invoice-reader/read');
    const pick = async (name = 'fatura.jpg', type = 'image/jpeg') => fireEvent.change(await screen.findByLabelText('Okunacak fatura dosyası'), { target: { files: [new File(['x'], name, { type })] } });
    const withScope = { 'GET /finance/ledger/scope': { ...scope, businesses: [{ ...scope.businesses[0], currency: 'TRY' }] } };

    it('fotoğraf düğmeye basılınca seçilen modelle okunur, sonra başka modelle yeniden okutulur', async () => {
      const user = userEvent.setup();
      const { api } = renderApp(NEW, { ...signedIn, routes: { ...formRoutes(access(), true), ...withScope, 'GET /finance/invoice-reader': status, 'POST /finance/invoice-reader/read': read } });
      await waitFor(() => expect(api.find('GET', '/finance/invoice-reader')).toHaveLength(1));
      await pick();
      const card = within(await screen.findByRole('group', { name: 'Okunacak belge' }));
      expect(card.getByText(/Bir sayfa için yaklaşık 36 kredi; uzun belge daha çok harcar.*Kalan: 498 kredi/)).toBeVisible();
      expect(reads(api)).toHaveLength(0);
      await user.click(card.getByRole('button', { name: 'Belgeyi oku' }));
      expect(await screen.findByDisplayValue('OKU-1')).toBeVisible();
      expect(reads(api)[0].query.has('model')).toBe(false);

      expect(card.getByText(/formdaki kalemlerin yerine geçer/)).toBeVisible();
      await user.click(card.getByRole('combobox', { name: 'Okuyacak model' }));
      await user.click(await screen.findByRole('option', { name: 'İkinci · bir sayfa için yaklaşık 108 kredi' }));
      expect(card.getByText(/Bir sayfa için yaklaşık 108 kredi/)).toBeVisible();
      await user.click(card.getByRole('button', { name: 'Yeniden oku' }));
      await waitFor(() => expect(reads(api)).toHaveLength(2));
      expect(reads(api)[1].query.get('model')).toBe('m-2');
      await user.click(await card.findByRole('button', { name: 'Dosyayı kaldır' }));
      expect(screen.queryByRole('group', { name: 'Okunacak belge' })).toBeNull();
      expect(screen.getByDisplayValue('OKU-1')).toBeVisible();
    });

    describe('okuma sunucuda sürer', () => {
      const BATCH = '/finance/invoice-reader/batches';
      const item = (over: object = {}) => ({ id: 'r-1', businessId: BUSINESS_ID, fileName: 'fatura.jpg', mimeType: 'image/jpeg', hasFile: true, status: 'READ', error: null, invoiceId: null, duplicate: null, result: read, ...over });
      const bg = (over: Record<string, unknown> = {}) => ({ ...formRoutes(access(), true), ...withScope, 'GET /finance/invoice-reader': { ...status, background: true },
        [`GET ${BATCH}/form-items`]: { items: [] }, [`POST ${BATCH}`]: { items: [{ id: 'r-1' }] }, [`POST ${BATCH}/items/r-1/seen`]: { ok: true }, [`POST ${BATCH}/items/r-1/reread`]: {},
        [`GET ${BATCH}/items/r-1/file`]: 'x', [`GET ${BATCH}/items/r-1/form`]: item(), ...over });

      it('sayfadan çıkılabileceğini söyler, bitince formu doldurur; aynı belge başka modelle yeniden okunur ve faturaya bağlanır', async () => {
        const user = userEvent.setup();
        let state = 'READING';
        const { api } = renderApp(NEW, { ...signedIn, routes: bg({ [`GET ${BATCH}/items/r-1/form`]: () => (state === 'READ' ? item({ duplicate: 'Aynı dosya daha önce yüklendi (eski.jpg).' }) : item({ status: state, result: null })) }) });
        await waitFor(() => expect(api.find('GET', '/finance/invoice-reader')).toHaveLength(1));
        await pick();
        await user.click(await screen.findByRole('button', { name: 'Belgeyi oku' }));
        expect(await screen.findByText(/Bu sayfadan çıkabilirsiniz/)).toBeVisible();
        expect(screen.queryByDisplayValue('OKU-1')).toBeNull();
        state = 'READ';
        expect(await screen.findByDisplayValue('OKU-1', undefined, { timeout: 4000 })).toBeVisible();
        expect(screen.getByText(/Aynı dosya daha önce yüklendi/)).toBeVisible();
        expect(reads(api)).toHaveLength(0);
        const sent = api.find('POST', BATCH)[0];
        expect(sent.query.get('form')).toBe('1');
        expect((sent.body as FormData).getAll('files')).toHaveLength(1);
        expect(api.find('POST', `${BATCH}/items/r-1/seen`)).toHaveLength(1);

        await user.click(screen.getByRole('combobox', { name: 'Okuyacak model' }));
        await user.click(await screen.findByRole('option', { name: /^İkinci/ }));
        await user.click(screen.getByRole('button', { name: 'Yeniden oku' }));
        await waitFor(() => expect(api.find('POST', `${BATCH}/items/r-1/reread`)[0]?.body).toEqual({ model: 'm-2' }));
        expect(api.find('POST', BATCH)).toHaveLength(1);
      });

      it('okuma sürerken yazılan kalem sorulmadan silinmez; vazgeçilirse belge listede bekler', async () => {
        const user = userEvent.setup();
        let state = 'READING';
        const row = { id: 'r-1', fileName: 'fatura.jpg', status: 'READ', createdAt: '2027-01-02T10:00:00Z' };
        renderApp(NEW, { ...signedIn, routes: bg({
          [`GET ${BATCH}/items/r-1/form`]: () => item(state === 'READ' ? {} : { status: 'READING', result: null }),
          [`GET ${BATCH}/form-items`]: () => ({ items: state === 'READ' ? [row] : [] }),
        }) });
        await screen.findByLabelText(/^Belge no/);
        await pick();
        await user.click(await screen.findByRole('button', { name: 'Belgeyi oku' }));
        await screen.findByText(/Bu sayfadan çıkabilirsiniz/);
        await user.type(screen.getByLabelText(/^Belge no/), 'ELLE-2');
        state = 'READ';
        const ask = await screen.findByRole('dialog', { name: 'Okunan belge forma alınsın mı?' }, { timeout: 4000 });
        await user.click(within(ask).getByRole('button', { name: 'Vazgeç' }));
        expect(screen.getByDisplayValue('ELLE-2')).toBeVisible();
        expect(await screen.findByRole('button', { name: 'Forma al: fatura.jpg' })).toBeVisible();
      });

      it('belge yüklenirken yazılan kalem de sorulmadan silinmez', async () => {
        const user = userEvent.setup();
        let uploaded = () => {};
        const wait = new Promise<void>((r) => (uploaded = r));
        const { api } = renderApp(NEW, { ...signedIn, routes: bg({ [`POST ${BATCH}`]: async () => { await wait; return reply(201, { items: [{ id: 'r-1' }] }); } }) });
        await screen.findByLabelText(/^Belge no/);
        await pick();
        await user.click(await screen.findByRole('button', { name: 'Belgeyi oku' }));
        await waitFor(() => expect(api.find('POST', BATCH)).toHaveLength(1));
        await user.type(screen.getByLabelText(/^Belge no/), 'ELLE-3');
        uploaded();
        const ask = await screen.findByRole('dialog', { name: 'Okunan belge forma alınsın mı?' }, { timeout: 4000 });
        await user.click(within(ask).getByRole('button', { name: 'Vazgeç' }));
        expect(screen.getByDisplayValue('ELLE-3')).toBeVisible();
      });

      it('formdan çıkılınca sorma biter ve sonuç alındı denmez', async () => {
        const user = userEvent.setup();
        const { api, unmount } = renderApp(NEW, { ...signedIn, routes: bg({ [`GET ${BATCH}/items/r-1/form`]: item({ status: 'READING', result: null }) }) });
        await waitFor(() => expect(api.find('GET', '/finance/invoice-reader')).toHaveLength(1));
        await pick();
        await user.click(await screen.findByRole('button', { name: 'Belgeyi oku' }));
        await waitFor(() => expect(api.find('GET', `${BATCH}/items/r-1/form`).length).toBeGreaterThan(0));
        unmount();
        const asked = api.find('GET', `${BATCH}/items/r-1/form`).length;
        await new Promise((r) => setTimeout(r, 1800));
        expect(api.find('GET', `${BATCH}/items/r-1/form`)).toHaveLength(asked);
        expect(api.find('POST', `${BATCH}/items/r-1/seen`)).toHaveLength(0);
      });

      it('bildirimden açılan belge forma dolar; kaydedilen belge ikinci kez forma alınmaz', async () => {
        const a = renderApp(`${NEW}&okunan=r-1`, { ...signedIn, routes: bg() });
        expect(await screen.findByDisplayValue('OKU-1')).toBeVisible();
        expect(await screen.findByRole('group', { name: 'Okunacak belge' })).toHaveTextContent('fatura.jpg');
        expect(a.api.find('POST', BATCH)).toHaveLength(0);
        a.unmount();
        localStorage.clear();
        renderApp(`${NEW}&okunan=r-1`, { ...signedIn, routes: bg({ [`GET ${BATCH}/items/r-1/form`]: item({ status: 'CONFIRMED', invoiceId: 'inv-9', result: null }) }) });
        expect(await screen.findByText('Bu belge faturaya kaydedildi.')).toBeVisible();
        expect(screen.getByRole('link', { name: 'Belgeyi aç' })).toHaveAttribute('href', expect.stringContaining('inv-9'));
      });

      describe('elle yazılmış taslak varken bildirimden gelinirse', () => {
        async function typed(user: ReturnType<typeof userEvent.setup>) {
          const first = renderApp(NEW, { ...signedIn, routes: bg() });
          const no = await screen.findByLabelText(/^Belge no/);
          await user.type(no, 'ELLE-1');
          await waitFor(() => expect(JSON.stringify({ ...localStorage })).toContain('ELLE-1'));
          first.unmount();
          const row = { id: 'r-1', fileName: 'fatura.jpg', status: 'READ', createdAt: '2027-01-02T10:00:00Z' };
          renderApp(`${NEW}&okunan=r-1`, { ...signedIn, routes: bg({ [`GET ${BATCH}/form-items`]: { items: [row] } }) });
        }

        it('taslak geri yüklenirse belge üstüne yazmaz, listede bekler; listeden almadan önce sorulur', async () => {
          const user = userEvent.setup();
          await typed(user);
          await user.click(await screen.findByRole('button', { name: 'Geri yükle' }));
          const take = await screen.findByRole('button', { name: 'Forma al: fatura.jpg' });
          await waitFor(() => expect(take).toBeEnabled());
          await new Promise((r) => setTimeout(r, 300));
          expect(screen.getByDisplayValue('ELLE-1')).toBeVisible();
          expect(screen.queryByDisplayValue('OKU-1')).toBeNull();
          await user.click(take);
          const ask = await screen.findByRole('dialog', { name: 'Okunan belge forma alınsın mı?' });
          await user.click(within(ask).getByRole('button', { name: 'Vazgeç' }));
          expect(screen.getByDisplayValue('ELLE-1')).toBeVisible();
          await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
          await user.click(screen.getByRole('button', { name: 'Forma al: fatura.jpg' }));
          await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Forma al' }));
          expect(await screen.findByDisplayValue('OKU-1')).toBeVisible();
        });

        it('taslak silinirse belge kendiliğinden forma dolar', async () => {
          const user = userEvent.setup();
          await typed(user);
          await user.click(await screen.findByRole('button', { name: 'Sil' }));
          expect(await screen.findByDisplayValue('OKU-1')).toBeVisible();
          expect(screen.queryByDisplayValue('ELLE-1')).toBeNull();
        });
      });

      it('yarım kalan okumalar listelenir; okunan forma alınır, okunamayan nedeniyle açılır, listeden kaldırılır', async () => {
        const user = userEvent.setup();
        const row = (id: string, fileName: string, s: string) => ({ id, fileName, status: s, createdAt: '2027-01-02T10:00:00Z' });
        const { api } = renderApp(NEW, { ...signedIn, routes: bg({
          [`GET ${BATCH}/form-items`]: { items: [row('r-1', 'fatura.jpg', 'READ'), row('r-2', 'bozuk.jpg', 'FAILED'), row('r-3', 'yeni.jpg', 'READING')] },
          [`GET ${BATCH}/items/r-2/form`]: item({ id: 'r-2', fileName: 'bozuk.jpg', status: 'FAILED', result: null, error: 'Kredi bitti.', code: 'AI_CREDITS_EXHAUSTED' }), [`GET ${BATCH}/items/r-2/file`]: 'x', [`POST ${BATCH}/items/r-2/seen`]: {}, [`POST ${BATCH}/items/r-1/dismiss`]: {},
        }) });
        const list = within(await screen.findByRole('group', { name: 'Kaydedilmemiş okumalar' }));
        expect(list.getAllByRole('listitem')).toHaveLength(3);
        expect(list.queryByRole('button', { name: /yeni\.jpg/ })).toBeNull();
        await user.click(list.getByRole('button', { name: 'Aç: bozuk.jpg' }));
        expect(await screen.findByText('Kredi bitti.')).toBeVisible();
        expect(await screen.findByRole('link', { name: 'Kredi satın al' })).toBeVisible();
        await user.click(await screen.findByRole('button', { name: 'Listeden kaldır: fatura.jpg' }));
        await waitFor(() => expect(api.find('POST', `${BATCH}/items/r-1/dismiss`)[0]?.body).toEqual({ dismissed: true }));
        await user.click(screen.getByRole('button', { name: 'Forma al: fatura.jpg' }));
        expect(await screen.findByDisplayValue('OKU-1')).toBeVisible();
        expect(screen.queryByRole('button', { name: 'Forma al: fatura.jpg' })).toBeNull();
      });
    });

    it('kredi harcamayan dosya ve eski sunucu sormadan okur', async () => {
      const a = renderApp(NEW, { ...signedIn, routes: { ...formRoutes(access(), true), ...withScope, 'GET /finance/invoice-reader': status, 'POST /finance/invoice-reader/read': { ...read, via: 'TEXT' } } });
      await waitFor(() => expect(a.api.find('GET', '/finance/invoice-reader')).toHaveLength(1));
      await pick('fatura.csv', 'text/csv');
      await waitFor(() => expect(reads(a.api)).toHaveLength(1));
      a.unmount();
      localStorage.clear();
      const b = renderApp(NEW, { ...signedIn, routes: { ...formRoutes(access(), true), ...withScope, 'GET /finance/invoice-reader': { enabled: true, driver: 'ai' }, 'POST /finance/invoice-reader/read': read } });
      await waitFor(() => expect(b.api.find('GET', '/finance/invoice-reader')).toHaveLength(1));
      await pick();
      await waitFor(() => expect(reads(b.api)).toHaveLength(1));
    });

    it('kredi bitince sahibe satın alma, başkasına ne yapacağı gösterilir; belge kaybolmaz', async () => {
      const user = userEvent.setup();
      const owner = renderApp(NEW, { ...signedIn, routes: { ...formRoutes(access(), true), ...withScope, 'GET /finance/invoice-reader': status, 'POST /finance/invoice-reader/read': reply(402, { code: 'AI_CREDITS_EXHAUSTED', message: 'Kredi bitti.' }) } });
      await waitFor(() => expect(owner.api.find('GET', '/finance/invoice-reader')).toHaveLength(1));
      await pick();
      await user.click(await screen.findByRole('button', { name: 'Belgeyi oku' }));
      expect(await screen.findByRole('link', { name: 'Kredi satın al' })).toHaveAttribute('href', '/panel/yapay-zeka?sekme=kredi');
      expect(screen.getByRole('button', { name: 'Yeniden oku' })).toBeEnabled();
      owner.unmount();

      const a = access();
      renderApp(NEW, { ...signedIn, routes: { ...formRoutes({ ...a, role: { ...a.role, isOwner: false } }, false), ...withScope, 'GET /finance/invoice-reader': { enabled: false, driver: 'ai', code: 'CREDITS', reason: 'Bu ayın yapay zekâ kredisi bitti.' } } });
      expect(await screen.findByText(/Krediyi hesap sahibi satın alabilir/)).toBeVisible();
      expect(screen.queryByRole('link', { name: 'Kredi satın al' })).toBeNull();
    });
  });

  it('birimi bilinmeyen işletmede XML tutarını yerel para gibi forma yazmaz', async () => {
    const { api } = renderApp('/panel/finans/faturalar/yeni?tur=alis', { ...signedIn, routes: {
      ...formRoutes(access(), false),
      'POST /finance/e-belge/upload': { incoming: incoming({ currency:'EUR' }), draft: { documentNo:'YS-1', lines:[], warnings:[] }, party:null },
    } });
    const input = await screen.findByLabelText('e-Fatura XML dosyası');
    fireEvent.change(input, { target: { files: [new File(['x'], 'x.xml', {type:'text/xml'})] } });
    expect(await screen.findByText(/İşletmenin para birimi doğrulanamadı/)).toBeVisible();
    expect(screen.queryByDisplayValue('YS-1')).toBeNull();
    expect(api.find('POST','/finance/invoice-reader/convert')).toHaveLength(0);
  });

  it('kur yanıtındaki işletme birimi değişirse satırları aktarmadan bekler, vazgeçince önceki form korunur', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/finans/faturalar/yeni?tur=alis', { ...signedIn, routes: {
      ...formRoutes(access(), true),
      'POST /finance/invoice-reader/read': { via:'READER', party:null, businessCurrency:'EUR', currencyMismatch:true,
        draft:{ currency:'USD', exchangeRate:40.5, documentNo:'YANLIS', warnings:[], discount:0, expectedTotal:1000,
          lines:[{productName:'Un', unitPrice:1000, quantity:1, discount:0}] } },
      'POST /finance/invoice-reader/convert': { businessCurrency:'TRY', exchangeRate:1, lines:[{unitPrice:1000,discount:0}], discount:0, expectedTotal:1000 },
    } });
    const original = await screen.findByLabelText(/Belge no/);
    await user.type(original, 'ORIJINAL');
    const input = await screen.findByLabelText('Okunacak fatura dosyası');
    fireEvent.change(input, {target:{files:[new File(['x'],'x.pdf',{type:'application/pdf'})]}});
    const group = within(await screen.findByRole('group',{name:'Belgeden doldur'}));
    expect(await group.findByLabelText('Döviz kuru')).toHaveValue('');
    await user.click(group.getByRole('radio',{name:'Çevirmeden taslağa aktar'}));
    await user.click(group.getByRole('button',{name:'Uygula'}));
    await waitFor(()=>expect(api.find('POST','/finance/invoice-reader/convert')).toHaveLength(1));
    const request = api.find('POST','/finance/invoice-reader/convert')[0].body;
    expect(request.acknowledgeCurrency).toBe(true);
    expect(request).not.toHaveProperty('exchangeRate');
    expect(original).toHaveValue('ORIJINAL');
    expect(screen.getByRole('button',{name:'Taslak kaydet'})).toBeDisabled();
    await user.click(group.getByRole('button',{name:'Vazgeç'}));
    expect(group.queryByLabelText('Döviz kuru')).toBeNull();
    expect(original).toHaveValue('ORIJINAL');
    expect(api.find('POST','/finance/invoices')).toHaveLength(0);
  });
  it.each(['XML', 'READER'])('tek belge %s kur onayından önce formu değiştirmez, yeniden okutmadan çevirir', async via => {
    const user = userEvent.setup();
    const draft = {
      currency: 'USD', exchangeRate: 40.5, documentNo: 'DOVIZ-1', documentDate: '2026-12-10', dueDate: null,
      supplierName: 'Toptancı Ahmet', supplierTaxId: '4810058590', isReturn: false, warnings: [],
      lines: [{ productName: 'Un', quantity: 2, unit: 'kg', unitPrice: 1005, discount: 0, vatIncluded: false, vatRate: 20 }],
      discount: 0, expectedTotal: 2412, rounding: 1,
    };
    const upload = via === 'XML' ? '/finance/e-belge/upload' : '/finance/invoice-reader/read';
    const convert = '/finance/invoice-reader/convert';
    const { api } = renderApp('/panel/finans/faturalar/yeni?tur=alis', { ...signedIn, routes: {
      ...formRoutes(access(), true),
      'GET /finance/ledger/scope': { ...scope, businesses: [{ ...scope.businesses[0], currency: 'TRY' }] },
      ['POST '+upload]: { via, draft, party: { id: 'p1', name: 'Toptancı Ahmet' },
        ...(via === 'XML' ? { incoming: incoming({currency:'USD'}) } : { businessCurrency: 'TRY', currencyMismatch: true, suggestedRate: 40.5 }) },
      ['POST '+convert]: { businessCurrency: 'TRY', exchangeRate: 40.5, lines: [{ unitPrice: 40702.5, discount: 0 }], discount: 0, expectedTotal: 97686 },
      'POST /finance/line-matches/resolve': { lines: [] },
      'POST /finance/invoices': (r:FakeRequest) => reply(201, { id:'i9', ...(r.body as object) }),
      [`POST /finance/e-belge/incoming/${INCOMING_ID}/link`]: {ok:true},
    } });
    const input = await screen.findByLabelText(via === 'XML' ? 'e-Fatura XML dosyası' : 'Okunacak fatura dosyası');
    fireEvent.change(input, { target: { files: [new File(['<Invoice/>'], 'f.xml', {type:'text/xml'})] } });
    const group = within(await screen.findByRole('group', {name:'Belgeden doldur'}));
    const apply = await group.findByRole('button', {name:'Uygula'});
    expect(apply).toBeDisabled();
    expect(screen.getByRole('button',{name:'Taslak kaydet'})).toBeDisabled();
    expect(screen.queryByDisplayValue('DOVIZ-1')).toBeNull();
    expect(api.find('POST', convert)).toHaveLength(0);
    await user.click(group.getByRole('radio',{name:'Kurla çevir'}));
    expect(group.getByLabelText('Döviz kuru')).toHaveValue('40,5');
    await user.click(apply);
    expect(await screen.findByDisplayValue('DOVIZ-1')).toBeVisible();
    expect(api.find('POST', upload)).toHaveLength(1);
    expect(api.find('POST', convert)[0].body).toEqual({ businessId: BUSINESS_ID, currency: 'USD', exchangeRate: 40.5,
      lines: [{unitPrice:1005,discount:0}], discount:0, expectedTotal:2412 });
    expect(api.find('POST','/finance/invoices')).toHaveLength(0);
    if (via === 'XML') {
      await user.click(screen.getByRole('button',{name:'Taslak kaydet'}));
      await waitFor(()=>expect(api.find('POST','/finance/invoices')).toHaveLength(1));
      const body = api.find('POST','/finance/invoices')[0].body;
      expect(body.lines[0].unitPrice).toBe(40702.5);
      expect(body.rounding ?? 0).toBe(0);
    }
  });
  it('belge okuyucu bağlı değilse düğme kapalıdır, XML aktarımı formu doldurur ve kayıttan sonra e-Faturaya bağlar', async () => {
    const user = userEvent.setup();
    const uploaded: UploadResult = {
      duplicate: false,
      incoming: incoming(),
      party: { id: 'p1', name: 'Toptancı Ahmet' },
      draft: {
        documentNo: 'ABC2026000000001',
        documentDate: '2026-12-10',
        dueDate: null,
        supplierName: 'Toptancı Ahmet',
        supplierTaxId: '4810058590',
        isReturn: false,
        uncertainFields: ["lines.0.unitPrice"],
        lines: [{ productName: 'Un 25 kg', quantity: 2, unit: 'çuval', unitPrice: 26000, vatRate: 1, vatIncluded: false, discount: 0, barcode: null, sellerCode: null }],
        expectedTotal: 52520,
        rounding: 0,
        discount: 0,
        warnings: [],
      },
    };
    const { api } = renderApp('/panel/finans/faturalar/yeni?tur=alis', {
      ...signedIn,
      routes: {
        ...formRoutes(access(), false),
        'GET /finance/ledger/scope': { ...scope, businesses: [{ ...scope.businesses[0], currency: 'TRY' }] },
        'POST /finance/e-belge/upload': reply(201, uploaded),
        'POST /finance/line-matches/resolve': { supplierTaxId: '4810058590', lines: [{ match: { id: 'lm1', basis: 'TEXT', productId: 'p-un', productName: 'Un', productCode: 'STK-0003', unitId: 'u-kg', unitName: 'Kilogram', multiplier: 25 }, suggestion: null }] },
        'POST /finance/invoices': (r: FakeRequest) => reply(201, { id: 'i9', ...(r.body as object) }),
        [`POST /finance/e-belge/incoming/${INCOMING_ID}/link`]: { ok: true },
      },
    });
    const group = await screen.findByRole('group', { name: 'Belgeden doldur' });
    expect(await within(group).findByText(/Belge okuyucu bağlı değil/)).toBeInTheDocument();
    // Okuyucu bağlı değilken sunucunun kendi okuduğu türler seçilebilir; fotoğraf ve PDF seçilemez.
    const local = within(group).getByLabelText('Okunacak fatura dosyası');
    expect(local.closest('label')).not.toHaveClass('Mui-disabled');
    expect(local.getAttribute('accept')).toMatch(/\.html.*\.csv.*\.json/);
    expect(local.getAttribute('accept')).not.toMatch(/pdf|image/);
    fireEvent.change(within(group).getByLabelText('e-Fatura XML dosyası'), { target: { files: [new File(['<Invoice/>'], 'f.xml', { type: 'text/xml' })] } });
    expect(await screen.findByText(/1 kalem dolduruldu, 1 kalem stok kartına eşlendi/)).toBeInTheDocument();
    expect(screen.getByText(/Kontrol edin: 1. satır · Birim fiyat/)).toBeVisible();
    expect(api.find('POST', '/finance/line-matches/resolve')[0].body).toMatchObject({ businessId: BUSINESS_ID, supplierTaxId: '4810058590', lines: [{ name: 'Un 25 kg' }] });
    await user.click(screen.getByRole('button', { name: 'Taslak kaydet' }));
    await waitFor(() => expect(api.find('POST', '/finance/invoices')).toHaveLength(1));
    const body = api.find('POST', '/finance/invoices')[0].body;
    expect(body).toMatchObject({ kind: 'PURCHASE', partyId: 'p1', documentNo: 'ABC2026000000001', stockWarehouseId: 'w-main' });
    expect(body.lines[0]).toMatchObject({ productName: 'Un 25 kg', quantity: 50, unitPrice: 1040, stockProductId: 'p-un', stockUnitId: 'u-kg' });
    await waitFor(() => expect(api.find('POST', `/finance/e-belge/incoming/${INCOMING_ID}/link`)).toHaveLength(1));
    expect(api.find('POST', `/finance/e-belge/incoming/${INCOMING_ID}/link`)[0].body).toEqual({ invoiceId: 'i9' });
  });

  // İki pencere ve dört seçim: yüklü makinede varsayılan süreye sığmaz.
  it('kartı olmayan tedarikçi okunan bilgiyle açılıp seçilir, eşleşmeyen kalemden stok kartı açılır', async () => {
    const user = userEvent.setup();
    const a = access();
    const manager = { ...a, permissions: { ...a.permissions, STOCK_MANAGE: 'ACCOUNT' } } as MyAccess;
    const draft = { currency: 'TRY', documentNo: 'YN-1', documentDate: '2026-12-01', dueDate: null, supplierName: 'Yeni Gıda', supplierTaxId: '4810058590', isReturn: false, lines: [{ productName: 'Bal 1 kg', quantity: 2, unit: 'kg', unitPrice: 30000, vatRate: 20, vatIncluded: false, discount: 0 }], expectedTotal: null, rounding: 0, discount: 0, warnings: [] }; // i18n-ignore: test verisi
    let cards: object[] = [];
    const party = { id: 'p-yeni', name: 'Yeni Gıda', isSupplier: true, isCustomer: false, paymentTermDays: null }; // i18n-ignore: test verisi
    const { api } = renderApp('/panel/finans/faturalar/yeni?tur=alis', {
      ...signedIn,
      routes: {
        ...formRoutes(manager, false),
        'GET /finance/ledger/scope': { ...scope, businesses: [{ ...scope.businesses[0], currency: 'TRY' }] },
        'POST /finance/e-belge/upload': reply(201, { incoming: incoming({ currency: 'TRY' }), draft, party: null }),
        'POST /finance/line-matches/resolve': { lines: [{ match: null }] },
        'POST /finance/parties': reply(201, party),
        'GET /stock/products/lookup': () => ({ items: cards, units: [{ id: 'u-kg', name: 'Kilogram', abbreviation: 'kg', family: 'WEIGHT', ratio: 1000 }] }),
        'GET /stock/units': { items: [{ id: 'u-kg', name: 'Kilogram', abbreviation: 'kg', family: 'WEIGHT', ratio: 1000, archived: false }] },
        'GET /stock/categories': { items: [{ id: 'c1', name: 'Kuru', businessId: BUSINESS_ID }] },
        'GET /stock/meta': { productTypes: [{ key: 'RAW', label: 'Hammadde' }] }, // i18n-ignore: test verisi
        'POST /stock/products': () => { cards = [{ id: 'p-bal', name: 'Bal 1 kg', code: 'STK-9', unitId: 'u-kg', displayUnitId: null, family: 'WEIGHT' }]; return reply(201, { id: 'p-bal', name: 'Bal 1 kg', unit: { id: 'u-kg' }, displayUnit: null }); },
      },
    });
    fireEvent.change(await screen.findByLabelText('e-Fatura XML dosyası'), { target: { files: [new File(['<Invoice/>'], 'f.xml', { type: 'text/xml' })] } });
    await user.click(await screen.findByRole('button', { name: 'Yeni Gıda için tedarikçi kartı aç' }));
    const dialog = await screen.findByRole('dialog', { name: 'Tedarikçi ekle' });
    expect(within(dialog).getByLabelText(/Firma adı/)).toHaveValue('Yeni Gıda');
    expect(within(dialog).getByLabelText('VKN ya da TCKN')).toHaveValue('4810058590');
    await user.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(screen.getByRole('combobox', { name: /^Tedarikçi/ })).toHaveValue('Yeni Gıda'));
    expect(api.find('POST', '/finance/parties')[0].body).toMatchObject({ businessId: BUSINESS_ID, name: 'Yeni Gıda', taxId: '4810058590', isSupplier: true });
    expect(screen.queryByText(/tedarikçi kartı bulunamadı/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Yeni Gıda için tedarikçi kartı aç' })).not.toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    await user.click(screen.getByRole('combobox', { name: /Stoğa giriş deposu/ }));
    await user.click(await screen.findByRole('option', { name: /Ana depo/ }));
    await user.click(await screen.findByRole('button', { name: 'Bal 1 kg için stok kartı aç' }));
    const card = await screen.findByRole('dialog', { name: 'Ürün kartı ekle' });
    expect(within(card).getByLabelText(/^Ürün adı/)).toHaveValue('Bal 1 kg');
    await user.click(within(card).getByRole('combobox', { name: /Kategori/ }));
    await user.click(await screen.findByRole('option', { name: 'Kuru' }));
    await user.click(within(card).getByRole('combobox', { name: /^Stok birimi/ }));
    await user.click(await screen.findByRole('option', { name: /Kilogram/ }));
    await user.click(within(card).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(screen.getByRole('combobox', { name: /1. kalemin stok kartı/ })).toHaveValue('Bal 1 kg'));
    expect(api.find('POST', '/finance/invoices')).toHaveLength(0);
  }, 20_000);
});

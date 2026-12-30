import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { MyAccess } from '../../../api/types';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, type FakeRequest, ownerAccess, reply, signedInRoutes } from '../../../test/fakeApi';
import { fmtMoney } from '../../../lib/format';
import { renderApp } from '../../../test/render';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const KEYS = ['FINANCE_VIEW', 'FINANCE_MANAGE', 'INVOICE_CREATE', 'INVOICE_APPROVE', 'STOCK_VIEW', 'STOCK_ENTRY'];
const BATCH = 'b0000000-0000-4000-8000-000000000001';
const ITEM = 'i0000000-0000-4000-8000-000000000001';
const BASE = '/finance/invoice-reader/batches';

function access(): MyAccess {
  const a = ownerAccess();
  return { ...a, permissions: { ...a.permissions, ...Object.fromEntries(KEYS.map((k) => [k, 'ACCOUNT'])) }, modules: { FINANCE: true, STOCK: true } } as MyAccess;
}

const scope = {
  items: [{ branchId: BRANCH_ID, branchName: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe', canView: true, canCreate: true, canApprove: true, canDelete: true, canManage: true }],
  businesses: [{ id: BUSINESS_ID, name: 'Yılmaz Kafe', canManageDefinitions: true }],
};
const warehouses = {
  branches: [{ id: BRANCH_ID, name: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe', canManage: true }],
  items: [
    { id: 'w-main', name: 'Ana depo', branchId: BRANCH_ID, businessId: BUSINESS_ID, branchName: 'Kadıköy', isSales: true, archived: false, stockedProducts: 1, canManage: true },
    { id: 'w-cold', name: 'Soğuk oda', branchId: BRANCH_ID, businessId: BUSINESS_ID, branchName: 'Kadıköy', isSales: false, archived: false, stockedProducts: 0, canManage: true },
  ],
};

const item = (over: Record<string, unknown> = {}) => ({
  id: ITEM,
  position: 0,
  fileName: 'fis-1.png',
  mimeType: 'image/png',
  sizeBytes: 100,
  hasFile: true,
  status: 'READ',
  statusLabel: 'Onay bekliyor',
  attempts: 1,
  error: null,
  via: 'READER',
  supplierName: 'Manav Ali',
  supplierTaxId: null,
  documentNo: 'OKU1',
  documentDate: '2026-12-19',
  lineCount: 1,
  draftTotal: 12000,
  expectedTotal: 12000,
  totalGap: 0,
  duplicate: null,
  invoiceId: null,
  warehouseSet: false,
  warehouseId: null,
  confirmedByName: null,
  ...over,
});

const batch = (over: Record<string, unknown> = {}) => ({
  id: BATCH,
  businessId: BUSINESS_ID,
  name: 'Pazartesi',
  createdAt: '2026-12-20T08:00:00Z',
  createdByName: 'Ayşe Yılmaz',
  defaultWarehouseId: 'w-main',
  counts: { QUEUED: 0, READING: 0, READ: 1, FAILED: 0, CONFIRMED: 0, DISMISSED: 0 },
  busy: false,
  items: [item()],
  ...over,
});

const detail = {
  ...item(),
  stockEnabled: true,
  warnings: [],
  supplier: null,
  lines: [{ index: 0, productName: 'Domates', quantity: 2, unit: 'kg', unitPrice: 5000, vatRate: 1, match: null, suggestion: null }],
};

const routes = (extra: Record<string, unknown> = {}) => ({
  ...signedInRoutes(access()),
  'GET /finance/ledger/scope': scope,
  'GET /stock/warehouses': warehouses,
  'GET /finance/parties': { items: [], truncated: false, partialScope: false, cities: [], totals: { count: 0, payable: 0, receivable: 0, overduePayable: 0, overdueReceivable: 0 }, canCreate: true },
  [`GET ${BASE}`]: { items: [] },
  [`GET ${BASE}/${BATCH}`]: batch(),
  [`GET ${BASE}/items/${ITEM}`]: detail,
  [`GET ${BASE}/items/${ITEM}/file`]: { ok: true },
  ...extra,
});

describe('Toplu fatura okuma', () => {
  const created = vi.fn(() => 'blob:onizleme');
  const revoked = vi.fn();
  beforeEach(() => {
    Object.assign(URL, { createObjectURL: created, revokeObjectURL: revoked });
  });
  afterEach(() => {
    created.mockClear();
    revoked.mockClear();
  });

  it('partinin varsayılan deposu gösterilir ve değiştirilince sunucuya yazılır', async () => {
    const { api } = renderApp(`/panel/finans/toplu-fatura-okuma?parti=${BATCH}`, {
      ...signedIn,
      routes: routes({ [`POST ${BASE}/${BATCH}/warehouse`]: (r: FakeRequest) => batch({ defaultWarehouseId: (r.body as { warehouseId: string | null }).warehouseId }) }),
    });
    expect(await screen.findByRole('heading', { name: 'Pazartesi' })).toBeInTheDocument();
    // Belge kendi deposunu seçmediği için partinin deposu (Ana depo) yazılır.
    const table = screen.getByRole('table', { name: 'Partideki belgeler' });
    expect(within(table).getByText('Ana depo (parti)')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('combobox', { name: 'Partinin stoğa giriş deposu' }));
    await userEvent.click(await screen.findByRole('option', { name: /Soğuk oda/ }));
    await waitFor(() => expect(api.find('POST', `${BASE}/${BATCH}/warehouse`)).toHaveLength(1));
    expect(api.find('POST', `${BASE}/${BATCH}/warehouse`)[0].body).toEqual({ warehouseId: 'w-cold' });
  });

  it('okuma durdurulur ve kalanlar sonra okunur; eski sunucuda düğme çıkmaz', async () => {
    const zero = { QUEUED: 0, READING: 0, READ: 0, FAILED: 0, CONFIRMED: 0, DISMISSED: 0 };
    let now: object = batch({ busy: true, stopped: 0, counts: { ...zero, READING: 1, QUEUED: 2 } });
    const act = (next: object) => () => (now = next);
    const stopped = batch({ stopped: 2, counts: { ...zero, READ: 1, DISMISSED: 2 } });
    const { api, unmount } = renderApp(`/panel/finans/toplu-fatura-okuma?parti=${BATCH}`, {
      ...signedIn,
      routes: routes({ [`GET ${BASE}/${BATCH}`]: () => now, [`POST ${BASE}/${BATCH}/stop`]: act(stopped), [`POST ${BASE}/${BATCH}/resume`]: act(batch({ stopped: 0, counts: { ...zero, READ: 3 } })) }),
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Okumayı durdur' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Kalan 2 belgeyi oku' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: /Okumayı durdur|Kalan/ })).toBeNull());
    expect([api.find('POST', `${BASE}/${BATCH}/stop`).length, api.find('POST', `${BASE}/${BATCH}/resume`).length]).toEqual([1, 1]);
    unmount();
    renderApp(`/panel/finans/toplu-fatura-okuma?parti=${BATCH}`, { ...signedIn, routes: routes({ [`GET ${BASE}/${BATCH}`]: batch({ counts: { ...zero, READ: 1, QUEUED: 1 } }) }) });
    expect(await screen.findByRole('heading', { name: 'Pazartesi' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Okumayı durdur' })).toBeNull();
  });

  it('20 belgeden çoğu aynı partiye bölünerek yüklenir; sınırı aşan sessizce atılmaz', async () => {
    const { api } = renderApp('/panel/finans/toplu-fatura-okuma', {
      ...signedIn,
      routes: routes({ [`GET ${BASE}`]: { items: [], maxFiles: 50, filesPerRequest: 20 }, [`POST ${BASE}`]: batch(), [`POST ${BASE}/${BATCH}/files`]: batch() }),
    });
    expect(await screen.findByText(/Bir seferde en çok 50 belge/)).toBeInTheDocument();
    const files = Array.from({ length: 52 }, (_, i) => new File(['x'], `f${i}.png`, { type: 'image/png' }));
    await userEvent.upload(screen.getByLabelText('Fatura belgeleri'), files);
    expect(await screen.findByText(/52 belge seçtiniz; bir partide en çok 50 belge okunur/)).toBeInTheDocument();
    const names = (r: FakeRequest) => (r.body as FormData).getAll('files').map((f) => (f as File).name);
    expect(names(api.find('POST', BASE)[0])).toHaveLength(20);
    expect(api.find('POST', `${BASE}/${BATCH}/files`).map((r) => [names(r)[0], names(r).length])).toEqual([['f20.png', 20], ['f40.png', 10]]);
  });

  it('okuyacak model yüklemede ve yeniden okumada kullanılır; tek model varsa sorulmaz', async () => {
    const m = (key: string, credits: number) => ({ key, label: `Model ${key}`, providerLabel: 'S', recommended: false, credits });
    const reader = (models: object[]) => ({ 'GET /finance/invoice-reader': { enabled: true, driver: 'ai', balance: 90, models } });
    const { api, unmount } = renderApp('/panel/finans/toplu-fatura-okuma', {
      ...signedIn,
      routes: routes({ ...reader([m('a', 2), m('b', 7)]), [`GET ${BASE}`]: { items: [], maxFiles: 50, filesPerRequest: 1 }, [`POST ${BASE}`]: batch(), [`POST ${BASE}/${BATCH}/files`]: batch(), [`POST ${BASE}/items/${ITEM}/reread`]: batch() }),
    });
    await userEvent.click(await screen.findByRole('combobox', { name: 'Okuyacak model' }));
    await userEvent.click(await screen.findByRole('option', { name: /^Model b/ }));
    await screen.findByText(/Bir seferde en çok 50 belge/);
    await userEvent.upload(screen.getByLabelText('Fatura belgeleri'), [new File(['x'], 'a.png', { type: 'image/png' }), new File(['x'], 'b.png', { type: 'image/png' })]);
    await waitFor(() => expect(api.find('POST', `${BASE}/${BATCH}/files`)).toHaveLength(1));
    expect([api.find('POST', BASE)[0], api.find('POST', `${BASE}/${BATCH}/files`)[0]].map((r) => r.query.get('model'))).toEqual(['b', 'b']);
    await userEvent.click(await screen.findByRole('button', { name: 'Yeniden oku' }));
    await waitFor(() => expect(api.find('POST', `${BASE}/items/${ITEM}/reread`)[0]?.body).toEqual({ model: 'b' }));
    unmount();
    const one = renderApp(`/panel/finans/toplu-fatura-okuma?parti=${BATCH}`, { ...signedIn, routes: routes({ ...reader([m('a', 2)]), [`POST ${BASE}/items/${ITEM}/reread`]: batch() }) });
    await userEvent.click(await screen.findByRole('button', { name: 'Yeniden oku' }));
    await waitFor(() => expect(one.api.find('POST', `${BASE}/items/${ITEM}/reread`)[0]?.body).toEqual({}));
    expect(screen.queryByRole('combobox', { name: 'Okuyacak model' })).toBeNull();
  });

  it('para birimi okunmamışsa liste ve belge ayrıntısında lira simgesi eklemez', async () => {
    const missing = { currency: null, expectedTotal: 12400, totalGap: 400 };
    renderApp(`/panel/finans/toplu-fatura-okuma?parti=${BATCH}`, {
      ...signedIn,
      routes: routes({
        [`GET ${BASE}/${BATCH}`]: batch({ items: [item(missing)] }),
        [`GET ${BASE}/items/${ITEM}`]: { ...detail, ...missing, uncertainFields: ['currency'] },
      }),
    });
    const button = await screen.findByRole('button', { name: 'Eşleşmeleri onayla' });
    const row = button.closest('tr');
    expect(row).toHaveTextContent('120,00');
    expect(row).not.toHaveTextContent('₺');
    await userEvent.click(button);
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText(/Kontrol edin: Para birimi/)).toBeVisible();
    expect(dialog).toHaveTextContent('50,00');
    expect(dialog).toHaveTextContent('124,00');
    expect(dialog).not.toHaveTextContent('₺');
  });

  it('belge penceresi fotoğrafı okunan alanların yanında önizler ve belgeye özel depo seçtirir', async () => {
    const { api } = renderApp(`/panel/finans/toplu-fatura-okuma?parti=${BATCH}`, {
      ...signedIn,
      routes: routes({ [`POST ${BASE}/items/${ITEM}/warehouse`]: batch() }),
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Eşleşmeleri onayla' }));
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByRole('img', { name: 'fis-1.png önizleme' })).toHaveAttribute('src', 'blob:onizleme');
    expect(api.find('GET', `${BASE}/items/${ITEM}/file`)).toHaveLength(1);
    expect(within(dialog).getByText('Domates')).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('combobox', { name: 'Stoğa giriş deposu' }));
    expect(await screen.findByRole('option', { name: 'Partinin deposu (Ana depo)' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('option', { name: 'Stoğa işleme' }));
    await waitFor(() => expect(api.find('POST', `${BASE}/items/${ITEM}/warehouse`)).toHaveLength(1));
    expect(api.find('POST', `${BASE}/items/${ITEM}/warehouse`)[0].body).toEqual({ warehouseId: null });
  });

  it('vergi numarası olmayan belgede adı tutan tedarikçi seçili gelir; başkası seçilince onun eşleşmeleri görünür', async () => {
    const line = (productName: string | null) => [{ ...detail.lines[0], match: productName ? { productId: 'p1', productName, unitName: 'kg', multiplier: 1 } : null }];
    const party = (id: string, name: string) => ({ id, name, isSupplier: true, archived: false });
    const open = async (routesOver: Record<string, unknown>) => {
      const r = renderApp(`/panel/finans/toplu-fatura-okuma?parti=${BATCH}`, {
        ...signedIn,
        routes: routes({
          [`GET ${BASE}/items/${ITEM}`]: (req: FakeRequest) => ({ ...detail, suggestedSupplier: { id: 's1', name: 'Manav Ali' }, lines: line(req.query.get('partyId') === 's2' ? 'Pembe domates' : 'Salkım domates') }),
          'GET /finance/parties': { items: [party('s1', 'Manav Ali'), party('s2', 'Hal Pazarı')], truncated: false, partialScope: false, cities: [], totals: { count: 2, payable: 0, receivable: 0, overduePayable: 0, overdueReceivable: 0 }, canCreate: true },
          [`POST ${BASE}/items/${ITEM}/confirm`]: { invoiceId: 'inv1' },
          ...routesOver,
        }),
      });
      await userEvent.click(await screen.findByRole('button', { name: 'Eşleşmeleri onayla' }));
      return { ...r, dialog: within(await screen.findByRole('dialog')) };
    };
    const { api, dialog } = await open({});
    expect(await dialog.findByRole('radio', { name: 'Manav Ali (belgedeki adla aynı)' })).toBeChecked();
    expect(dialog.getByText('Salkım domates')).toBeInTheDocument();
    // Seçim yapılmadan önerilenin eşleşmesi başka tedarikçininmiş gibi durmaz.
    await userEvent.click(dialog.getByRole('radio', { name: 'Tedarikçi seç' }));
    expect(dialog.queryByText('Salkım domates')).toBeNull();
    expect(dialog.getByText('Tedarikçiye göre belirlenir')).toBeInTheDocument();
    expect(dialog.getByRole('button', { name: 'Onayla ve taslak fatura aç' })).toBeDisabled();
    await userEvent.click(dialog.getByRole('combobox', { name: /^Tedarikçi/ }));
    await userEvent.click(await screen.findByRole('option', { name: 'Hal Pazarı' }));
    expect(await dialog.findByText('Pembe domates')).toBeInTheDocument();
    await userEvent.click(dialog.getByRole('radio', { name: /belgedeki adla aynı/ }));
    expect(dialog.getByText('Salkım domates')).toBeInTheDocument();
    await userEvent.click(dialog.getByRole('button', { name: 'Onayla ve taslak fatura aç' }));
    await waitFor(() => expect(api.find('POST', `${BASE}/items/${ITEM}/confirm`)).toHaveLength(1));
    expect(api.find('POST', `${BASE}/items/${ITEM}/confirm`)[0].body).toMatchObject({ partyId: 's1' });
  });

  describe('seçilen tedarikçinin eşleşmeleri görünmeden', () => {
    const party = { id: 's2', name: 'Hal Pazarı', isSupplier: true, archived: false };
    const pick = async (forChosen: () => unknown, currencyMismatch = false) => {
      const { api } = renderApp(`/panel/finans/toplu-fatura-okuma?parti=${BATCH}`, {
        ...signedIn,
        routes: routes({
          [`GET ${BASE}/items/${ITEM}`]: (r: FakeRequest) => (r.query.get('partyId') ? forChosen() : { ...detail, currencyMismatch, currency: currencyMismatch ? 'USD' : 'TRY', suggestedRate: 40.5, suggestedSupplier: { id: 's1', name: 'Manav Ali' } }),
          'GET /finance/parties': { items: [party], truncated: false, partialScope: false, cities: [], totals: { count: 1, payable: 0, receivable: 0, overduePayable: 0, overdueReceivable: 0 }, canCreate: true },
          [`POST ${BASE}/items/${ITEM}/confirm`]: { invoiceId: 'inv1' },
        }),
      });
      await userEvent.click(await screen.findByRole('button', { name: 'Eşleşmeleri onayla' }));
      const dialog = within(await screen.findByRole('dialog'));
      await userEvent.click(await dialog.findByRole('radio', { name: 'Tedarikçi seç' }));
      await userEvent.click(dialog.getByRole('combobox', { name: /^Tedarikçi/ }));
      await userEvent.click(await screen.findByRole('option', { name: 'Hal Pazarı' }));
      return { api, dialog, send: dialog.getByRole('button', { name: 'Onayla ve taslak fatura aç' }), accept: dialog.getByRole('checkbox', { name: 'Önerilen stok kartlarını da kabul et' }) };
    };

    it.each([{ id: 'other' }, { currency: 'EUR' }, { status: 'CONFIRMED' }])('tedarikçi yanıtı belgeyle uyuşmuyorsa onay kapalı kalır (%o)', async changed => {
      const { api, dialog, send, accept } = await pick(() => ({ ...detail, currency: 'TRY', ...changed }));
      expect(await dialog.findByText('Belge bilgileri değişti. Belgeyi kapatıp yeniden açın.')).toBeVisible();
      expect(send).toBeDisabled();
      expect(accept).not.toBeChecked();
      expect(api.find('POST', `${BASE}/items/${ITEM}/confirm`)).toHaveLength(0);
    });

    it('dövizli belgede kur kararı tek başına tedarikçi beklemesini geçemez', async () => {
      let open!: () => void;
      const gate = new Promise<void>((done) => { open = done; });
      const { api, dialog, send, accept } = await pick(() => gate.then(() => ({ ...detail, currency: 'USD', currencyMismatch: true })), true);
      await userEvent.click(dialog.getByRole('radio', { name: 'Kurla çevir' }));
      expect(dialog.getByLabelText('Döviz kuru')).toHaveValue('40,5');
      expect(api.find('POST', `${BASE}/items/${ITEM}/confirm`)).toHaveLength(0);
      expect(send).toBeDisabled();
      expect(accept).not.toBeChecked();
      open();
      await waitFor(() => expect(send).toBeEnabled());
      expect(accept).toBeChecked();
      await userEvent.click(send);
      await waitFor(() => expect(api.find('POST', `${BASE}/items/${ITEM}/confirm`)).toHaveLength(1));
      expect(api.find('POST', `${BASE}/items/${ITEM}/confirm`)[0].body).toMatchObject({ partyId: 's2', acceptSuggestions: true, exchangeRate: 40.5 });
    });

    it('yanıt beklenirken onaylanamaz, gelince onaylanır', async () => {
      let open!: () => void;
      const gate = new Promise<void>((done) => { open = done; });
      const { api, send, accept } = await pick(() => gate.then(() => ({ ...detail, currency: 'TRY' })));
      expect(send).toBeDisabled();
      expect(accept).not.toBeChecked();
      open();
      await waitFor(() => expect(send).toBeEnabled());
      expect(accept).toBeChecked();
      await userEvent.click(send);
      await waitFor(() => expect(api.find('POST', `${BASE}/items/${ITEM}/confirm`)).toHaveLength(1));
      expect(api.find('POST', `${BASE}/items/${ITEM}/confirm`)[0].body).toMatchObject({ partyId: 's2', acceptSuggestions: true });
    });

    it('istek hata verirse öneriler kabul edilmeden aktarılır', async () => {
      const { api, send, accept } = await pick(() => reply(500, { statusCode: 500, message: 'Sunucu hatası' }));
      await waitFor(() => expect(send).toBeEnabled(), { timeout: 8000 });
      expect(accept).not.toBeChecked();
      expect(accept).toBeDisabled();
      await userEvent.click(send);
      await waitFor(() => expect(api.find('POST', `${BASE}/items/${ITEM}/confirm`)).toHaveLength(1));
      expect(api.find('POST', `${BASE}/items/${ITEM}/confirm`)[0].body).toMatchObject({ partyId: 's2', acceptSuggestions: false });
    });
  });

  it('eski sunucuda öneri yoktur, seçilen tedarikçi için yeniden sorulmaz', async () => {
    const { api } = renderApp(`/panel/finans/toplu-fatura-okuma?parti=${BATCH}`, {
      ...signedIn,
      routes: routes({ 'GET /finance/parties': { items: [{ id: 's2', name: 'Hal Pazarı', isSupplier: true, archived: false }], truncated: false, partialScope: false, cities: [], totals: { count: 1, payable: 0, receivable: 0, overduePayable: 0, overdueReceivable: 0 }, canCreate: true } }),
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Eşleşmeleri onayla' }));
    const dialog = within(await screen.findByRole('dialog'));
    expect(await dialog.findByRole('radio', { name: 'Tedarikçi seç' })).toBeChecked();
    expect(dialog.queryByText(/belgedeki adla aynı/)).toBeNull();
    await userEvent.click(dialog.getByRole('combobox', { name: /^Tedarikçi/ }));
    await userEvent.click(await screen.findByRole('option', { name: 'Hal Pazarı' }));
    expect(dialog.getByRole('button', { name: 'Onayla ve taslak fatura aç' })).toBeEnabled();
    expect(api.find('GET', `${BASE}/items/${ITEM}`)).toHaveLength(1);
  });

  it('PDF tarayıcının görüntüleyicisinde önizlenir', async () => {
    const pdf = { ...detail, fileName: 'fatura.pdf', mimeType: 'application/pdf' };
    renderApp(`/panel/finans/toplu-fatura-okuma?parti=${BATCH}`, { ...signedIn, routes: routes({ [`GET ${BASE}/items/${ITEM}`]: pdf }) });
    await userEvent.click(await screen.findByRole('button', { name: 'Eşleşmeleri onayla' }));
    const dialog = await screen.findByRole('dialog');
    await waitFor(() => expect(dialog.querySelector('iframe[title="fatura.pdf önizleme"]')).not.toBeNull());
  });

  it('XML belgede önizleme yerine açıklama çıkar, dosya indirilmez', async () => {
    const xml = { ...detail, fileName: 'hal.xml', mimeType: 'application/xml', via: 'XML' };
    const { api } = renderApp(`/panel/finans/toplu-fatura-okuma?parti=${BATCH}`, { ...signedIn, routes: routes({ [`GET ${BASE}/items/${ITEM}`]: xml }) });
    await userEvent.click(await screen.findByRole('button', { name: 'Eşleşmeleri onayla' }));
    expect(await screen.findByText(/e-Fatura XML dosyası/)).toBeInTheDocument();
    expect(api.find('GET', `${BASE}/items/${ITEM}/file`)).toHaveLength(0);
  });

  describe('belgeler arasında geçiş', () => {
    const [A, B, C] = ['a', 'b', 'c'].map((x) => `${x}0000000-0000-4000-8000-000000000009`);
    const list = [item({ id: A, fileName: 'bir.xml', via: 'XML' }), item({ id: B, fileName: 'iki.xml', via: 'XML', status: 'CONFIRMED', statusLabel: 'Aktarıldı' }), item({ id: C, fileName: 'uc.xml', via: 'XML' })];
    const three = (extra: Record<string, unknown> = {}) => routes({
      [`GET ${BASE}/${BATCH}`]: batch({ items: list }),
      ...Object.fromEntries(list.map((i) => [`GET ${BASE}/items/${i.id}`, { ...detail, ...i, supplierTaxId: '1234567890' }])),
      ...extra,
    });
    const openFirst = async (extra?: Record<string, unknown>) => {
      const app = renderApp(`/panel/finans/toplu-fatura-okuma?parti=${BATCH}`, { ...signedIn, routes: three(extra) });
      await userEvent.click((await screen.findAllByRole('button', { name: 'Eşleşmeleri onayla' }))[0]);
      return { ...app, dialog: await screen.findByRole('dialog', { name: /bir\.xml/ }) };
    };

    it('dövizli belgede açık karar ister, belirsiz satırı gösterir ve kuru sonraki belgeye taşımaz', async () => {
      const path = BASE+'/items/'+A;
      const { api, dialog } = await openFirst({
        ['GET '+path]: { ...detail, ...list[0], supplierTaxId: '1234567890', currency: 'USD', currencyMismatch: true,
          suggestedRate: 40.5, uncertainFields: ['documentNo','lines.0.vatRate'],
          warnings: ['Belge USD cinsinden; tutarlar TL olarak aktarıldı, kontrol edin.', 'Tevkifat satırı okunamadı.'] }, // i18n-ignore: test verisi
        ['POST '+path+'/confirm']: { invoiceId: 'f1' },
        'GET /finance/ledger/scope': { ...scope, businesses: [{ ...scope.businesses[0], currency: 'TRY' }] },
      });
      const box = within(dialog);
      const save = await box.findByRole('button', { name: 'Onayla ve taslak fatura aç' });
      expect(save).toBeDisabled();
      expect(box.getByText(/1\. satır · KDV/)).toBeVisible();
      expect(box.getByText(/Kontrol edin: Belge no/)).toBeVisible();
      expect(box.getByText(/Domates/).closest('tr')).not.toHaveTextContent('₺');
      await userEvent.click(box.getByRole('radio', { name: 'Kurla çevir' }));
      const field = box.getByLabelText('Döviz kuru');
      expect(field).toHaveValue('40,5');
      // Belge henüz aktarılmadı: "TL olarak aktarıldı" yazmaz, öbür uyarı kalır, dönüşüm önceden görünür.
      expect(box.queryByText(/TL olarak aktarıldı/)).toBeNull();
      expect(box.getByText('Tevkifat satırı okunamadı.')).toBeVisible();
      expect(box.getAllByTitle('Emin olunamadı')).toHaveLength(1);
      expect(box.getByText(/taslakta yaklaşık/)).toHaveTextContent(`Belgedeki ${fmtMoney(detail.draftTotal, 'USD')}, taslakta yaklaşık ${fmtMoney(Math.round(detail.draftTotal * 40.5))} olur.`);
      await userEvent.clear(field);
      await userEvent.type(field, '0,0000001');
      expect(save).toBeDisabled();
      await userEvent.clear(field);
      await userEvent.type(field, '41,123456');
      await userEvent.click(save);
      await screen.findByRole('dialog', { name: /uc\.xml/ });
      expect(api.find('POST', path+'/confirm')[0].body).toMatchObject({ exchangeRate: 41.123456 });
      expect(box.queryByLabelText('Döviz kuru')).toBeNull();
      expect(box.getByRole('button', { name: 'Onayla ve taslak fatura aç' })).toBeEnabled();
    });

    it('listede kur bekleyen belge ve kesin okunamayan alan sayısı yazar; onaylanan belgede yazmaz', async () => {
      const flags = { currency: 'USD', currencyMismatch: true, uncertainFields: ['documentNo', 'lines.0.vatRate'] };
      renderApp(`/panel/finans/toplu-fatura-okuma?parti=${BATCH}`, { ...signedIn, routes: { ...three(), [`GET ${BASE}/${BATCH}`]: batch({ items: [{ ...list[0], ...flags }, { ...list[1], ...flags, status: 'CONFIRMED', statusLabel: 'Onaylandı' }] }) } });
      const table = await screen.findByRole('table', { name: 'Partideki belgeler' });
      expect(within(table).getAllByText('USD belge, kur gerekli')).toHaveLength(1);
      expect(within(table).getAllByText('2 alan kesin okunamadı')).toHaveLength(1);
    });

    it('sıra ve toplam yazar, önceki ve sonraki belgeye pencereyi kapatmadan geçer', async () => {
      const { dialog } = await openFirst();
      expect(within(dialog).getByText('Belge 1 / 3')).toBeInTheDocument();
      expect(within(dialog).getByRole('button', { name: 'Önceki belge' })).toBeDisabled();
      await userEvent.click(within(dialog).getByRole('button', { name: 'Sonraki belge' }));
      expect(await screen.findByRole('dialog', { name: /iki\.xml/ })).toBe(dialog);
      await userEvent.click(within(dialog).getByRole('button', { name: 'Sonraki belge' }));
      expect(await screen.findByRole('dialog', { name: /uc\.xml/ })).toBe(dialog);
      expect(within(dialog).getByText('Belge 3 / 3')).toBeInTheDocument();
      expect(within(dialog).getByRole('button', { name: 'Sonraki belge' })).toBeDisabled();
    });

    it('bir belgede yazılan öbürüne taşınmaz, geri dönünce yerinde durur', async () => {
      const { dialog } = await openFirst();
      const no = () => within(dialog).findByLabelText('Belge no');
      await userEvent.clear(await no());
      await userEvent.type(await no(), 'ELLE7');
      await userEvent.click(within(dialog).getByRole('button', { name: 'Sonraki belge' }));
      await userEvent.click(within(dialog).getByRole('button', { name: 'Sonraki belge' }));
      await screen.findByRole('dialog', { name: /uc\.xml/ });
      expect(await no()).toHaveValue('OKU1');
      await userEvent.click(within(dialog).getByRole('button', { name: 'Önceki belge' }));
      await userEvent.click(within(dialog).getByRole('button', { name: 'Önceki belge' }));
      await screen.findByRole('dialog', { name: /bir\.xml/ });
      expect(await no()).toHaveValue('ELLE7');
    });

    it('onaydan sonra onay bekleyen sıradaki belge açılır, kalmayınca pencere kapanır', async () => {
      const { api, dialog } = await openFirst({ [`POST ${BASE}/items/${A}/confirm`]: { invoiceId: 'f1' }, [`POST ${BASE}/items/${C}/confirm`]: { invoiceId: 'f3' } });
      const go = async () => { const b = await within(dialog).findByRole('button', { name: 'Onayla ve taslak fatura aç' }); await waitFor(() => expect(b).toBeEnabled()); await userEvent.click(b); };
      await go();
      // Aktarılmış ikinci belge atlanır.
      await screen.findByRole('dialog', { name: /uc\.xml/ });
      list[0] = { ...list[0], status: 'CONFIRMED' };
      await go();
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(api.find('POST', `${BASE}/items/${A}/confirm`)).toHaveLength(1);
      expect(api.find('POST', `${BASE}/items/${C}/confirm`)).toHaveLength(1);
    });
  });
});

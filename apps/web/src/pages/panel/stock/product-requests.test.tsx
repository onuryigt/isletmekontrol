import { CacheProvider } from '@emotion/react';
import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';

import { makeQueryClient } from '../../../App';
import { ColorModeProvider } from '../../../lib/colorMode';
import { SessionProvider } from '../../../lib/session';
import type { PendingDemandList, RequestDetail, RequestList, RequestView } from '../../../lib/stockRequests';
import { mergeable, shippableIds } from '../../../lib/stockRequests';
import { freshEmotionCache } from '../../../test/emotion';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, fakeApi, reply, type Route } from '../../../test/fakeApi';
import { ADET, baseRoutes, G, KG, KOLI, stockAccess, WH_MAIN } from './fixtures';
import ProductRequestsPage from './ProductRequestsPage';

const WH_CENTER = 'w-center';
const CENTER_BRANCH = 'b-merkez';

/** Sayfa henüz rotaya bağlanmadan doğrudan çizilir; oturum ve sahte API gerçek sağlayıcılarla kurulur. */
function renderPage(path: string, routes: Record<string, Route>) {
  localStorage.setItem('ik.token', 'tok');
  localStorage.setItem('ik.account', ACCOUNT_ID);
  const api = fakeApi({ ...baseRoutes(stockAccess()), ...routes });
  const qc = makeQueryClient();
  qc.setDefaultOptions({ queries: { ...qc.getDefaultOptions().queries, retry: false } });
  render(
    <CacheProvider value={freshEmotionCache()}>
      <MemoryRouter initialEntries={[path]}>
        <QueryClientProvider client={qc}>
          <ColorModeProvider>
            <SessionProvider fetchImpl={api.fetchImpl}>
              <ProductRequestsPage />
            </SessionProvider>
          </ColorModeProvider>
        </QueryClientProvider>
      </MemoryRouter>
    </CacheProvider>,
  );
  return { api };
}

const can = (over: Partial<RequestView['can']> = {}): RequestView['can'] => ({ edit: false, cancel: false, approve: false, reject: false, revert: false, ship: false, merge: false, ...over });

const req = (over: Partial<RequestView> = {}): RequestView => ({
  id: 'r-1',
  documentNo: 'TLP-0001',
  status: 'PENDING',
  statusLabel: 'Onay bekliyor',
  createdAt: '2026-12-12T09:00:00Z',
  neededDate: '2026-12-14',
  branchId: BRANCH_ID,
  branchName: 'Kadıköy',
  businessName: 'Yılmaz Kafe',
  warehouseId: WH_MAIN,
  warehouseName: 'Ana depo',
  supplyBranchId: CENTER_BRANCH,
  supplyBranchName: 'Merkez',
  supplyBusinessName: 'Yılmaz Kafe',
  supplyWarehouseId: WH_CENTER,
  supplyWarehouseName: 'Merkez depo',
  crossBusiness: false,
  note: null,
  requestedByName: 'Ali Kaya',
  decidedAt: null,
  decidedByName: null,
  decisionNote: null,
  mergedIntoId: null,
  transfer: null,
  lineCount: 2,
  role: 'SUPPLIER',
  can: can({ approve: true, reject: true, merge: true }),
  ...over,
});

const list = (items: RequestView[], over: Partial<RequestList> = {}): RequestList => ({
  from: '2026-11-14',
  to: '2026-12-13',
  items,
  total: { count: items.length, pending: items.filter((r) => r.status === 'PENDING').length, approved: items.filter((r) => r.status === 'APPROVED').length, shipped: items.filter((r) => r.status === 'SHIPPED').length },
  canCreate: true,
  canSupply: true,
  ...over,
});

const sample = [
  req(),
  req({ id: 'r-2', documentNo: 'TLP-0002', status: 'APPROVED', statusLabel: 'Onaylandı', can: can({ ship: true, revert: true }) }),
  req({ id: 'r-3', documentNo: 'TLP-0003', status: 'SHIPPED', statusLabel: 'Sevk edildi', transfer: { id: 't-9', documentNo: 'TRF-0009', status: 'IN_TRANSIT', hasDifference: false }, can: can() }),
  req({ id: 'r-4', documentNo: 'TLP-0004', status: 'REJECTED', statusLabel: 'Reddedildi', can: can({ revert: true }) }),
];

const detail = (over: Partial<RequestDetail> = {}): RequestDetail => ({
  ...req(),
  merged: [],
  lines: [
    { id: 'l-un', productId: 'p-un', productName: 'Un', productCode: 'STK-0001', unitId: 'u-kg', unit: 'kg', stockUnit: 'g', quantity: 5, approvedQuantity: null, available: 3000, note: null },
    { id: 'l-sut', productId: 'p-sut', productName: 'Süt', productCode: 'STK-0002', unitId: 'u-adet', unit: 'adet', stockUnit: 'adet', quantity: 12, approvedQuantity: null, available: 48, note: 'Soğuk zincir' },
  ],
  ...over,
});

describe('ürün talebi seçim kuralları', () => {
  it('yalnız onaylı talepler sevk edilir, birleştirme aynı depo çiftinde olur', () => {
    const all = new Set(sample.map((r) => r.id));
    expect(shippableIds(sample, all)).toEqual(['r-2']);
    const pend = [req(), req({ id: 'r-5', documentNo: 'TLP-0005' })];
    expect(mergeable(pend, new Set(['r-1', 'r-5']))).toEqual({ ids: ['r-1', 'r-5'], reason: null });
    expect(mergeable(pend, new Set(['r-1'])).ids).toEqual([]);
    const other = [req(), req({ id: 'r-6', supplyWarehouseId: 'w-diger' })];
    expect(mergeable(other, new Set(['r-1', 'r-6'])).reason).toMatch(/aynı depodan/);
  });
});

describe('ürün talepleri listesi', () => {
  it('talepleri durum etiketleri ve transfer bağlantısıyla listeler', async () => {
    const { api } = renderPage(`/?sube=${BRANCH_ID}&yon=OUT`, { 'GET /stock/product-requests': list(sample) });
    expect(await screen.findByRole('heading', { name: 'Ürün talepleri' })).toBeInTheDocument();
    const table = await screen.findByRole('table', { name: 'Ürün talepleri' });
    for (const label of ['Onay bekliyor', 'Onaylandı', 'Sevk edildi', 'Reddedildi']) expect(within(table).getByText(label)).toBeInTheDocument();
    const link = within(table).getByRole('link', { name: 'Transfer TRF-0009 ayrıntısı' });
    expect(link).toHaveAttribute('href', '/panel/stok/transfer?ara=TRF-0009');
    const call = api.find('GET', '/stock/product-requests').at(-1)!;
    expect(call.query.get('direction')).toBe('OUT');
    expect(call.query.get('branchId')).toBe(BRANCH_ID);
    // Sevk edilmiş ya da reddedilmiş talep toplu işleme seçilemez.
    expect(within(table).getByRole('checkbox', { name: 'TLP-0003 seç' })).toBeDisabled();
    expect(within(table).getByRole('checkbox', { name: 'TLP-0002 seç' })).toBeEnabled();
  });

  it('talep yoksa boş durum metnini gösterir', async () => {
    renderPage('/', { 'GET /stock/product-requests': list([]) });
    expect(await screen.findByText('Bu aralıkta ürün talebi yok')).toBeInTheDocument();
    expect(screen.getByText('Başka bir depodan ürün istemek için yeni talep açın.')).toBeInTheDocument();
  });
});

describe('yeni ürün talebi', () => {
  it('ürün okutulup miktar girilince doğru gövdeyle gönderilir', async () => {
    let lost = true;
    const user = userEvent.setup({ delay: null });
    const { api } = renderPage(`/?sube=${BRANCH_ID}`, {
      'GET /stock/product-requests': list([]),
      'GET /stock/product-requests/sources': {
        items: [{ id: WH_CENTER, name: 'Merkez depo', branchId: CENTER_BRANCH, branchName: 'Merkez', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe', sameBranch: false, crossBusiness: false, requestableCount: 2 }],
      },
      'GET /stock/product-requests/catalog': {
        items: [
          { id: 'p-un', name: 'Un', code: 'STK-0001', categoryName: 'Kuru gıda', barcodes: ['86900017'], unitId: 'u-kg', stockUnitId: 'u-g', stockUnit: 'g', family: 'WEIGHT', available: 3000 },
          { id: 'p-sut', name: 'Süt', code: 'STK-0002', categoryName: 'Süt ürünleri', barcodes: ['86900024'], unitId: 'u-adet', stockUnitId: 'u-adet', stockUnit: 'adet', family: 'PIECE', available: 48 },
        ],
        units: [G, KG, ADET, KOLI].map(({ id, name, abbreviation, family }) => ({ id, name, abbreviation, family })),
      },
      'POST /stock/product-requests': () => (lost ? reply(504, {}) : detail({ documentNo: 'TLP-0010' })),
    });
    await screen.findByText('Bu aralıkta ürün talebi yok');
    await user.click(screen.getAllByRole('button', { name: 'Yeni talep' })[0]);
    const dialog = await screen.findByRole('dialog', { name: 'Yeni ürün talebi' });
    await waitFor(() => expect(api.find('GET', '/stock/product-requests/sources')[0]?.query.get('warehouseId')).toBe(WH_MAIN));
    await user.click(within(dialog).getByLabelText(/Tedarik deposu/));
    await user.click(await screen.findByRole('option', { name: 'Merkez · Merkez depo (2 ürün)' }));
    await waitFor(() => expect(api.find('GET', '/stock/product-requests/catalog')[0]?.query.get('supplyWarehouseId')).toBe(WH_CENTER));

    const picker = await within(dialog).findByLabelText('1. ürün');
    await user.click(picker);
    await user.paste('86900017');
    await user.keyboard('{Enter}');
    await waitFor(() => expect(picker).toHaveValue('Un'));
    expect(within(dialog).getByText('Tedarik deposunda mevcut: 3.000 g')).toBeInTheDocument();
    // Ürün seçilince yeni satır açılır.
    expect(within(dialog).getByLabelText('2. ürün')).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText('1. satır miktar'), '2,5');
    await user.type(within(dialog).getByLabelText('1. satır notu'), 'Ekmeklik');
    await user.type(within(dialog).getByLabelText('Not'), 'Hafta sonu için');

    await user.click(within(dialog).getByRole('button', { name: 'Talebi gönder' }));
    // Yanıt kayboldu: aynı istek kimliğiyle yeniden gider, ikinci talep açılmaz.
    expect(await within(dialog).findByText(/ikinci kayıt açılmaz/)).toBeInTheDocument();
    lost = false;
    await user.click(within(dialog).getByRole('button', { name: 'Talebi gönder' }));
    await waitFor(() => expect(api.find('POST', '/stock/product-requests')).toHaveLength(2));
    const [first, second] = api.find('POST', '/stock/product-requests').map((c) => c.body as { clientRequestId: string });
    expect(second.clientRequestId).toBe(first.clientRequestId);
    expect(second).toEqual({
      clientRequestId: expect.any(String),
      warehouseId: WH_MAIN,
      supplyWarehouseId: WH_CENTER,
      note: 'Hafta sonu için',
      lines: [{ productId: 'p-un', quantity: 2.5, unitId: 'u-kg', note: 'Ekmeklik' }],
    });
    expect(await screen.findByText('TLP-0010 numaralı talep gönderildi.')).toBeInTheDocument();
  });
});

describe('onay ve sevk', () => {
  it('onay penceresinde düşürülen miktar gövdeye girer', async () => {
    const user = userEvent.setup({ delay: null });
    const { api } = renderPage('/', {
      'GET /stock/product-requests': list(sample),
      'GET /stock/product-requests/r-1': detail(),
      'POST /stock/product-requests/r-1/approve': detail({ status: 'APPROVED', statusLabel: 'Onaylandı' }),
    });
    const table = await screen.findByRole('table', { name: 'Ürün talepleri' });
    await user.click(within(table).getByText('TLP-0001'));
    const dialog = await screen.findByRole('dialog', { name: 'Ürün talebi TLP-0001' });
    expect(await within(dialog).findByText('Soğuk zincir', { exact: false })).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Onayla' }));
    const approve = await screen.findByRole('dialog', { name: 'Talebi onayla: TLP-0001' });
    const un = within(approve).getByLabelText('Un onaylanan miktar');
    expect(un).toHaveValue('5');
    expect(within(approve).getByText('Mevcut: 3.000 g')).toBeInTheDocument();
    await user.clear(un);
    await user.type(un, '2');
    await user.click(within(approve).getByRole('button', { name: 'Onayla' }));
    await waitFor(() => expect(api.find('POST', '/stock/product-requests/r-1/approve')).toHaveLength(1));
    expect(api.find('POST', '/stock/product-requests/r-1/approve')[0].body).toEqual({
      lines: [
        { lineId: 'l-un', approvedQuantity: 2 },
        { lineId: 'l-sut', approvedQuantity: 12 },
      ],
    });
  });

  it('çift dokunuşun ikincisi açılan pencerede onaylamaz; başka yerdeki ve sonraki dokunuş onaylar', async () => {
    const { api } = renderPage('/', {
      'GET /stock/product-requests': list(sample),
      'GET /stock/product-requests/r-1': detail(),
      'POST /stock/product-requests/r-1/approve': detail(),
    });
    const at = { clientX: 300, clientY: 700 };
    fireEvent.click(within(await screen.findByRole('table', { name: 'Ürün talepleri' })).getByText('TLP-0001'));
    fireEvent.click(await within(await screen.findByRole('dialog', { name: 'Ürün talebi TLP-0001' })).findByRole('button', { name: 'Onayla' }), at);
    const confirm = within(screen.getByRole('dialog', { name: 'Talebi onayla: TLP-0001' })).getByRole('button', { name: 'Onayla' });
    fireEvent.click(confirm, at);
    await new Promise((r) => setTimeout(r, 520));
    expect(api.find('POST', '/stock/product-requests/r-1/approve')).toHaveLength(0);
    fireEvent.click(confirm, at);
    await waitFor(() => expect(api.find('POST', '/stock/product-requests/r-1/approve')).toHaveLength(1));
  });

  it('miktar değişmeden onaylanırsa satır gönderilmez; reddetmek gerekçe ister', async () => {
    const user = userEvent.setup({ delay: null });
    const { api } = renderPage('/', {
      'GET /stock/product-requests': list(sample),
      'GET /stock/product-requests/r-1': detail(),
      'POST /stock/product-requests/r-1/approve': detail(),
      'POST /stock/product-requests/r-1/reject': detail(),
    });
    await user.click(within(await screen.findByRole('table', { name: 'Ürün talepleri' })).getByText('TLP-0001'));
    const dialog = await screen.findByRole('dialog', { name: 'Ürün talebi TLP-0001' });
    await user.click(await within(dialog).findByRole('button', { name: 'Reddet' }));
    const reject = await screen.findByRole('dialog', { name: 'Talebi reddet' });
    const confirm = within(reject).getByRole('button', { name: 'Reddet' });
    await user.type(within(reject).getByLabelText(/Gerekçe/), 'Yok');
    expect(confirm).toBeDisabled();
    await user.type(within(reject).getByLabelText(/Gerekçe/), ' stokta');
    await user.click(confirm);
    await waitFor(() => expect(api.find('POST', '/stock/product-requests/r-1/reject')).toHaveLength(1));
    expect(api.find('POST', '/stock/product-requests/r-1/reject')[0].body).toEqual({ reason: 'Yok stokta' });

    await user.click(within(dialog).getByRole('button', { name: 'Onayla' }));
    const approve = await screen.findByRole('dialog', { name: 'Talebi onayla: TLP-0001' });
    await user.click(within(approve).getByRole('button', { name: 'Onayla' }));
    await waitFor(() => expect(api.find('POST', '/stock/product-requests/r-1/approve')).toHaveLength(1));
    expect(api.find('POST', '/stock/product-requests/r-1/approve')[0].body).toEqual({});
  });

  it('seçili onaylı talepler doğru kimliklerle sevk edilir ve transfer numarası gösterilir', async () => {
    const user = userEvent.setup({ delay: null });
    const items = [...sample, req({ id: 'r-7', documentNo: 'TLP-0007', status: 'APPROVED', statusLabel: 'Onaylandı', can: can({ ship: true }) })];
    const { api } = renderPage('/', {
      'GET /stock/product-requests': list(items),
      'POST /stock/product-requests/ship': {
        transfers: [{ transferId: 't-20', transferNo: 'TRF-0020', requests: [{ id: 'r-2', documentNo: 'TLP-0002' }, { id: 'r-7', documentNo: 'TLP-0007' }] }],
      },
    });
    const table = await screen.findByRole('table', { name: 'Ürün talepleri' });
    const toolbar = screen.getByRole('toolbar', { name: 'Seçili talepler' });
    expect(within(toolbar).getByRole('button', { name: /Sevk et/ })).toBeDisabled();
    await user.click(within(table).getByRole('checkbox', { name: 'TLP-0002 seç' }));
    await user.click(within(table).getByRole('checkbox', { name: 'TLP-0007 seç' }));
    // Onay bekleyen talep seçilse de sevke girmez.
    await user.click(within(table).getByRole('checkbox', { name: 'TLP-0001 seç' }));
    await user.click(within(toolbar).getByRole('button', { name: 'Sevk et (2)' }));
    const dialog = await screen.findByRole('dialog', { name: '2 talebi sevk et' });
    await user.type(within(dialog).getByLabelText('Not'), 'Sabah aracı');
    await user.click(within(dialog).getByRole('button', { name: 'Sevk et' }));
    await waitFor(() => expect(api.find('POST', '/stock/product-requests/ship')).toHaveLength(1));
    const body = api.find('POST', '/stock/product-requests/ship')[0].body as Record<string, unknown>;
    expect(body.ids).toEqual(['r-2', 'r-7']);
    expect(body.note).toBe('Sabah aracı');
    expect(body.force).toBeUndefined();
    expect(typeof body.transferDate).toBe('string');
    const done = await screen.findByRole('dialog', { name: 'Sevk edildi' });
    expect(within(done).getByRole('link', { name: 'TRF-0020' })).toBeInTheDocument();
    expect(within(done).getByText('Talepler: TLP-0002, TLP-0007')).toBeInTheDocument();
  });

  it('talepten sevkiyat hazırlanır: plan gider, sonuç "sevk edildi" demez', async () => {
    const user = userEvent.setup({ delay: null });
    const { api } = renderPage('/', {
      'GET /stock/product-requests': list(sample),
      'GET /stock/transfers/targets': { items: [], financeActive: false, acceptsPreparing: true },
      'POST /stock/product-requests/ship': { transfers: [{ transferId: 't-20', transferNo: 'TRF-0020', requests: [{ id: 'r-2', documentNo: 'TLP-0002' }] }] },
    });
    await user.click(within(await screen.findByRole('table', { name: 'Ürün talepleri' })).getByRole('checkbox', { name: 'TLP-0002 seç' }));
    await user.click(screen.getByRole('button', { name: 'Sevk et (1)' }));
    const dialog = await screen.findByRole('dialog', { name: '1 talebi sevk et' });
    await user.click(await within(dialog).findByLabelText('Önce hazırla, sonra gönder'));
    await user.type(within(dialog).getByLabelText('Güzergâh'), 'Avrupa yakası');
    await user.click(within(dialog).getByRole('button', { name: 'Sevkiyatı hazırla' }));
    const done = await screen.findByRole('dialog', { name: 'Sevkiyat hazırlandı' });
    expect(within(done).getByText(/1 sevkiyat hazırlanıyor/)).toBeInTheDocument();
    expect(api.find('POST', '/stock/product-requests/ship')[0].body).toMatchObject({ ids: ['r-2'], prepare: true, route: 'Avrupa yakası', sourceDecides: true });
  });

  const approved = detail({
    id: 'r-2', documentNo: 'TLP-0002', status: 'APPROVED', statusLabel: 'Onaylandı', can: can({ ship: true }),
    lines: detail().lines.map((l, i) => ({ ...l, approvedQuantity: l.quantity, shippedQuantity: i ? 0 : 2, remaining: i ? 12 : 3 })),
  });
  const openShip = async (post: Route) => {
    const user = userEvent.setup({ delay: null });
    const { api } = renderPage('/', { 'GET /stock/product-requests': list(sample), 'GET /stock/product-requests/r-2': approved, 'POST /stock/product-requests/ship': post });
    const table = await screen.findByRole('table', { name: 'Ürün talepleri' });
    await user.click(within(table).getByRole('checkbox', { name: 'TLP-0002 seç' }));
    await user.click(screen.getByRole('button', { name: 'Sevk et (1)' }));
    const dialog = await screen.findByRole('dialog', { name: '1 talebi sevk et' });
    await user.click(within(dialog).getByRole('checkbox', { name: /Satır satır miktar gir/ }));
    await user.type(await within(dialog).findByLabelText('Un sevk miktarı'), '1');
    return { user, api, dialog };
  };

  it('kısmi sevkte her satır, ekranda görülen gönderilmiş miktarla gider', async () => {
    const { user, api, dialog } = await openShip({ transfers: [{ transferId: 't-20', transferNo: 'TRF-0020', requests: [{ id: 'r-2', documentNo: 'TLP-0002', partial: true }] }] });
    await user.click(within(dialog).getByRole('button', { name: 'Sevk et' }));
    await waitFor(() => expect(api.find('POST', '/stock/product-requests/ship')).toHaveLength(1));
    expect(api.find('POST', '/stock/product-requests/ship')[0].body).toMatchObject({
      ids: ['r-2'],
      lines: [{ lineId: 'l-un', shippedBefore: 2, quantity: 1 }, { lineId: 'l-sut', shippedBefore: 0, quantity: 12 }],
    });
  });

  it('belge değiştiyse zorla gönderme çıkmaz ve sevk kilitlenir', async () => {
    const { user, api, dialog } = await openShip(reply(409, { message: 'Belge bu arada değişti; sayfayı yenileyip yeniden deneyin.' }));
    await user.click(within(dialog).getByRole('button', { name: 'Sevk et' }));
    expect(await within(dialog).findByText(/Belge bu arada değişti/)).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'Yine de gönder' })).toBeNull();
    expect(within(dialog).getByRole('button', { name: 'Sevk et' })).toBeDisabled();
    expect(api.find('POST', '/stock/product-requests/ship')).toHaveLength(1);
  });

  it('stok yetmezse zorla gönderme çıkar ve aynı satırları taşır', async () => {
    const { user, api, dialog } = await openShip(reply(409, { code: 'INSUFFICIENT_STOCK', message: 'Un için stok yetmiyor.' }));
    await user.click(within(dialog).getByRole('button', { name: 'Sevk et' }));
    await user.click(await within(dialog).findByRole('button', { name: 'Yine de gönder' }));
    await waitFor(() => expect(api.find('POST', '/stock/product-requests/ship')).toHaveLength(2));
    const [first, second] = api.find('POST', '/stock/product-requests/ship').map((c) => c.body as { force?: boolean; lines: unknown[] });
    expect(first.force).toBeUndefined();
    expect(second).toMatchObject({ force: true, lines: first.lines });
  });
});

describe('sevkte parti seçimi', () => {
  it('seçilen parti satırla gider; son kullanması yakınsa onay ister ve seçimi korur', async () => {
    const user = userEvent.setup({ delay: null });
    const approved = detail({ id: 'r-2', documentNo: 'TLP-0002', status: 'APPROVED', statusLabel: 'Onaylandı', can: can({ ship: true }), lines: detail().lines.map((l) => ({ ...l, approvedQuantity: l.quantity, shippedQuantity: 0, remaining: 5 })) });
    const warning = { productId: 'p-un', productName: 'Un', lotId: 'k-1', lotNo: 'E-1', expiryDate: '2026-12-16', daysLeft: 3, minDays: 6, quantity: 2 };
    const base = baseRoutes(stockAccess());
    const wh = base['GET /stock/warehouses'];
    const { api } = renderPage('/', {
      'GET /stock/warehouses': { ...wh, items: [...wh.items, { ...wh.items[0], id: WH_CENTER, name: 'Merkez depo' }] },
      'GET /stock/product-requests': list(sample),
      'GET /stock/product-requests/r-2': approved,
      'GET /stock/transfers/targets': { items: [], financeActive: false, acceptsLots: true },
      'GET /stock/products/lookup': { items: [{ id: 'p-un', name: 'Un', trackLots: true }, { id: 'p-sut', name: 'Süt', trackLots: false }], units: [] },
      'GET /stock/transfers/lot-options': {
        today: '2026-12-13', product: { id: 'p-un', name: 'Un', unit: 'g', trackLots: true, minShipDays: 6 },
        items: [
          { lotId: 'k-1', lotNo: 'E-1', expiryDate: '2026-12-16', daysLeft: 3, remaining: 9000, shortLife: true, blocked: null },
          { lotId: 'k-2', lotNo: 'E-2', expiryDate: null, daysLeft: null, remaining: 10, shortLife: false, blocked: 'QUARANTINED' },
        ],
      },
      'POST /stock/product-requests/ship': reply(409, { code: 'LOT_SHORT_LIFE', message: 'Yakın', lotWarnings: [warning] }),
    });
    const table = await screen.findByRole('table', { name: 'Ürün talepleri' });
    await user.click(within(table).getByRole('checkbox', { name: 'TLP-0002 seç' }));
    await user.click(screen.getByRole('button', { name: 'Sevk et (1)' }));
    const dialog = await screen.findByRole('dialog', { name: '1 talebi sevk et' });
    await user.click(within(dialog).getByRole('checkbox', { name: /Satır satır miktar gir/ }));
    await user.click(await within(dialog).findByRole('button', { name: 'Un: parti seç' }));
    expect(within(dialog).queryByRole('button', { name: 'Süt: parti seç' })).toBeNull();
    const first = await within(dialog).findByLabelText('E-1 partisinden sevk miktarı');
    expect(within(dialog).getByLabelText('E-2 partisinden sevk miktarı')).toBeDisabled();
    await user.type(first, '9');
    expect(within(dialog).getByRole('button', { name: 'Sevk et' })).toBeDisabled();
    await user.clear(first);
    await user.type(first, '2');
    await user.click(within(dialog).getByRole('button', { name: 'Sevk et' }));
    await user.click(await within(dialog).findByRole('button', { name: 'Kontrol ettim, gönder' }));
    await waitFor(() => expect(api.find('POST', '/stock/product-requests/ship')).toHaveLength(2));
    const [a, b] = api.find('POST', '/stock/product-requests/ship').map((c) => c.body as { confirmShortLife: boolean; lines: { lots?: unknown }[] });
    expect(a.confirmShortLife).toBe(false);
    expect(a.lines[0].lots).toEqual([{ lotId: 'k-1', quantity: 2 }]);
    expect(b).toEqual({ ...a, confirmShortLife: true });
  });
});

describe('bekleyen talepler', () => {
  const demands: PendingDemandList = {
    items: [
      {
        supplyWarehouseId: WH_CENTER, supplyWarehouseName: 'Merkez depo', productId: 'p-un', productName: 'Un', productCode: 'STK-0001', unit: 'g', quantity: 8000, approved: 5000, pending: 3000,
        available: 3000, shortage: 5000, requestCount: 2, requestIds: ['r-1', 'r-2'], branches: ['Kadıköy', 'Moda'], neededDate: '2026-12-14',
      },
      {
        supplyWarehouseId: WH_CENTER, supplyWarehouseName: 'Merkez depo', productId: 'p-sut', productName: 'Süt', productCode: 'STK-0002', unit: 'adet', quantity: 12, approved: 12, pending: 0,
        available: 48, shortage: 0, requestCount: 1, requestIds: ['r-2'], branches: ['Kadıköy'], neededDate: null,
      },
    ],
    total: { products: 2, short: 1, requests: 2 },
  };

  it('eksik ürünü vurgular, satırdan talepleri seçip listeye geçer', async () => {
    const user = userEvent.setup({ delay: null });
    const { api } = renderPage('/?sekme=bekleyen', {
      'GET /stock/product-requests': list(sample),
      'GET /stock/product-requests/pending-demands': demands,
    });
    const table = await screen.findByRole('table', { name: 'Bekleyen talepler' });
    expect(api.find('GET', '/stock/product-requests/pending-demands')[0].query.get('includePending')).toBe('true');
    const unRow = within(table).getByText('Un').closest('tr')!;
    const sutRow = within(table).getByText('Süt').closest('tr')!;
    expect(unRow).toHaveAttribute('data-short', 'true');
    expect(within(unRow).getByLabelText('Eksik 5.000 g')).toBeInTheDocument();
    expect(sutRow).not.toHaveAttribute('data-short');

    await user.click(within(unRow).getByRole('button', { name: 'Un: 2 talebi seç' }));
    const requests = await screen.findByRole('table', { name: 'Ürün talepleri' });
    expect(within(requests).getByRole('checkbox', { name: 'TLP-0001 seç' })).toBeChecked();
    expect(within(requests).getByRole('checkbox', { name: 'TLP-0002 seç' })).toBeChecked();
    expect(screen.getByRole('button', { name: 'Sevk et (1)' })).toBeEnabled();
  });

  it('üç ondalıklı eksik miktar siparişe hazır gelir, belirsiz yazım nedenini söyler ve göndermez', async () => {
    const user = userEvent.setup({ delay: null });
    const un = { ...demands.items[0], supplyWarehouseId: WH_MAIN, unit: 'kg', shortage: 2.125, lastSupplierId: 's-1' };
    const { api } = renderPage(`/?sekme=bekleyen&tedarik=${WH_MAIN}`, {
      'GET /stock/product-requests': list(sample),
      'GET /stock/product-requests/pending-demands': { ...demands, items: [un] },
      'GET /purchasing/meta': { can: { manage: true }, suppliers: [{ id: 's-1', name: 'Değirmen', businessId: 'b', email: null, schedule: null }] },
      'POST /purchasing/orders/from-stock-requests': { orders: [{ id: 'o-1', no: 'S-1' }] },
    });
    const open = await screen.findByRole('button', { name: 'Eksikten satın alma siparişi' });
    await waitFor(() => expect(open).toBeEnabled());
    await user.click(open);
    const dialog = await screen.findByRole('dialog');
    const field = within(dialog).getByRole('textbox', { name: 'Miktar (kg)' });
    const send = within(dialog).getByRole('button', { name: 'Sipariş aç' });
    expect(field).toHaveValue('2,125');
    await user.clear(field);
    await user.type(field, '2.125');
    expect(send).toBeDisabled();
    expect(field).toHaveAccessibleDescription(/2,125/);
    await user.clear(field);
    await user.type(field, '2,125');
    await user.click(send);
    await waitFor(() => expect(api.find('POST', '/purchasing/orders/from-stock-requests')).toHaveLength(1));
    expect((api.find('POST', '/purchasing/orders/from-stock-requests')[0].body as { lines: unknown[] }).lines).toEqual([{ productId: 'p-un', supplierId: 's-1', quantity: 2.125 }]);
  });
});

describe('sipariş kuralı, tutar, kalan stok ve arşiv', () => {
  const NEW = { canManageRules: true };
  const sources = { items: [{ id: WH_CENTER, name: 'Merkez depo', branchId: CENTER_BRANCH, branchName: 'Merkez', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe', sameBranch: false, crossBusiness: false, requestableCount: 1 }] };
  const far = '2099-01-05';
  const order = { mode: 'WARN', weekdays: [1, 4], leadDays: 1, cutoffTime: '17:00', minAmount: 50_000, currency: 'TRY', timezone: 'Europe/Istanbul', days: [{ date: far, cutoffAt: '2099-01-04T14:00:00.000Z' }] };
  const catalog = { items: [{ id: 'p-un', name: 'Un', code: 'STK-0001', categoryName: 'Kuru', barcodes: [], unitId: 'u-kg', stockUnitId: 'u-kg', stockUnit: 'kg', family: 'MASS', available: 30, packQuantity: 10, unitPrice: 4200 }], units: [KG], order, pricesCurrency: 'TRY' }; // i18n-ignore: test verisi
  const violations = [
    { code: 'MIN_AMOUNT', blocking: false, message: 'Tutar düşük.' }, // i18n-ignore: test verisi
    { code: 'PACK', blocking: false, message: 'Un 10 katı olmalı.', productId: 'p-un', productName: 'Un', suggestedQuantity: 20 }, // i18n-ignore: test verisi
    { code: 'DELIVERY_DAY', blocking: false, message: 'Bu gün teslim yok.', nextDate: far }, // i18n-ignore: test verisi
  ];

  it('sepet denetlenir, tek dokunuşla düzelir; uyarı varken kaydetmeden sorulur', async () => {
    const user = userEvent.setup();
    const { api } = renderPage('/', {
      'GET /stock/product-requests': list([], NEW),
      'GET /stock/product-requests/sources': sources,
      'GET /stock/product-requests/catalog': catalog,
      'POST /stock/product-requests/check': (r: { body: unknown }) => ({ ok: false, mode: 'WARN', neededDate: far, violations: (r.body as { lines: { quantity: number }[] }).lines[0].quantity === 20 ? violations.slice(0, 1) : violations, pricing: { currency: 'TRY', total: 50_400, unpricedCount: 0, lines: [{ productId: 'p-un', unitPrice: 4200, lineTotal: 50_400 }] } }),
      'POST /stock/product-requests': (r: { body: unknown }) => ((r.body as { confirmRules: boolean }).confirmRules ? detail() : reply(409, { statusCode: 409, code: 'REQUEST_RULES', message: 'Uymuyor', violations: violations.slice(0, 1) })), // i18n-ignore: test verisi
    });
    await user.click((await screen.findAllByRole('button', { name: 'Yeni talep' }))[0]);
    const box = await screen.findByRole('dialog', { name: 'Yeni ürün talebi' });
    if (!within(box).queryByRole('combobox', { name: /Talep eden depo.*Ana depo/ })) {
      await user.click(within(box).getByRole('combobox', { name: /Talep eden depo/ }));
      await user.click(await screen.findByRole('option', { name: /Ana depo/ }));
    }
    await waitFor(() => expect(within(box).getByRole('combobox', { name: /Tedarik deposu/ })).not.toHaveAttribute('aria-disabled'));
    await user.click(within(box).getByRole('combobox', { name: /Tedarik deposu/ }));
    await user.click(await screen.findByRole('option', { name: /Merkez depo/ }));
    expect(await within(box).findByRole('group', { name: 'Sipariş kuralı' })).toHaveTextContent('Son sipariş: 1 gün önce, 17:00');
    expect(api.find('GET', '/stock/product-requests/catalog')[0].query.get('warehouseId')).toBeTruthy();
    await user.click(within(box).getByRole('combobox', { name: '1. ürün' }));
    await user.click(await screen.findByRole('option', { name: /Un/ }));
    await user.type(within(box).getByRole('textbox', { name: '1. satır miktar' }), '12');
    await user.click(await within(box).findByRole('button', { name: 'Un: 20 yap' }));
    expect(within(box).getByRole('textbox', { name: '1. satır miktar' })).toHaveValue('20');
    await waitFor(() => expect(within(box).queryByRole('button', { name: /gününe al/ })).not.toBeInTheDocument());
    expect(await within(box).findByText(/Toplam ₺504,00/)).toBeInTheDocument();
    expect(within(box).queryByRole('button', { name: 'Yine de gönder' })).not.toBeInTheDocument();
    await user.click(within(box).getByRole('button', { name: 'Talebi gönder' }));
    await user.click(await within(box).findByRole('button', { name: 'Yine de gönder' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Yeni ürün talebi' })).not.toBeInTheDocument());
    expect(api.find('POST', '/stock/product-requests').map((c) => (c.body as { confirmRules: boolean }).confirmRules)).toEqual([false, true]);
  });

  it('miktar değişince eski toplam ve satır tutarı yeni yanıt gelene kadar görünmez', async () => {
    const user = userEvent.setup();
    let release = () => {};
    const gate = new Promise<void>((done) => {
      release = done;
    });
    renderPage('/', {
      'GET /stock/product-requests': list([], NEW),
      'GET /stock/product-requests/sources': sources,
      'GET /stock/product-requests/catalog': { ...catalog, order: null },
      'POST /stock/product-requests/check': async (r: { body: unknown }) => {
        const { quantity } = (r.body as { lines: { quantity: number }[] }).lines[0];
        if (quantity === 25) await gate;
        return { ok: true, mode: null, neededDate: null, violations: [], pricing: { currency: 'TRY', total: quantity * 1000, unpricedCount: 0, lines: [{ productId: 'p-un', unitPrice: 1000, lineTotal: quantity * 1000 }] } };
      },
    });
    await user.click((await screen.findAllByRole('button', { name: 'Yeni talep' }))[0]);
    const box = await screen.findByRole('dialog', { name: 'Yeni ürün talebi' });
    if (!within(box).queryByRole('combobox', { name: /Talep eden depo.*Ana depo/ })) {
      await user.click(within(box).getByRole('combobox', { name: /Talep eden depo/ }));
      await user.click(await screen.findByRole('option', { name: /Ana depo/ }));
    }
    await waitFor(() => expect(within(box).getByRole('combobox', { name: /Tedarik deposu/ })).not.toHaveAttribute('aria-disabled'));
    await user.click(within(box).getByRole('combobox', { name: /Tedarik deposu/ }));
    await user.click(await screen.findByRole('option', { name: /Merkez depo/ }));
    await user.click(await within(box).findByRole('combobox', { name: '1. ürün' }));
    await user.click(await screen.findByRole('option', { name: /Un/ }));
    const quantity = within(box).getByRole('textbox', { name: '1. satır miktar' });
    await user.type(quantity, '20');
    expect(await within(box).findByText(/Toplam ₺200,00/)).toBeInTheDocument();
    await user.clear(quantity);
    await user.type(quantity, '25');
    expect(within(box).queryByText(/Toplam ₺/)).not.toBeInTheDocument();
    expect(within(box).queryByText(/tutar ₺/)).not.toBeInTheDocument();
    release();
    expect(await within(box).findByText(/Toplam ₺250,00/)).toBeInTheDocument();
  });

  it('onayda yazılan miktara göre kalan stok görünür, eksiği sonraki sevkiyata bırakılır', async () => {
    const user = userEvent.setup();
    const r = detail({ nextShipment: null, carriedFrom: null, can: can({ approve: true }), pricing: { currency: 'TRY', total: 21_000, unpricedCount: 1 }, lines: [{ ...detail().lines[0], stockUnit: 'kg', available: 3, stockAfter: -2, reserved: 1, stockAfterReserved: -3, stockRatio: 1, unitPrice: 4200, lineTotal: 21_000 }] });
    const { api } = renderPage('/', { 'GET /stock/product-requests': list([r], NEW), 'GET /stock/product-requests/r-1': r, 'POST /stock/product-requests/r-1/approve': r });
    await user.click(await screen.findByText('TLP-0001'));
    const box = await screen.findByRole('dialog', { name: 'Ürün talebi TLP-0001' });
    expect(await within(box).findByText(/Toplam ₺210,00 · 1 ürünün fiyatı bilinmiyor/)).toBeInTheDocument();
    await user.click(within(box).getByRole('button', { name: 'Onayla' }));
    const ask = (await screen.findAllByRole('dialog')).at(-1)!;
    expect(within(ask).getByText('Gidince kalan: -2 kg')).toBeInTheDocument();
    expect(within(ask).queryByRole('checkbox', { name: /sonraki sevkiyata/ })).not.toBeInTheDocument();
    const q = within(ask).getByRole('textbox', { name: 'Un onaylanan miktar' });
    await user.clear(q);
    await user.type(q, '2');
    expect(within(ask).getByText('Gidince kalan: 1 kg')).toBeInTheDocument();
    expect(within(ask).getByText('Öteki onaylı talepler 1; hepsi gidince 0 kg')).toBeInTheDocument();
    await user.click(within(ask).getByRole('checkbox', { name: /sonraki sevkiyata/ }));
    await user.click(within(ask).getByRole('button', { name: 'Onayla' }));
    await waitFor(() => expect(api.find('POST', '/stock/product-requests/r-1/approve')[0]?.body).toEqual({ lines: [{ lineId: 'l-un', approvedQuantity: 2 }], deferShortage: true }));
  });

  const shared = (over: object = {}) => ({
    productId: 'p-un', productName: 'Un', unit: 'g', free: 3000, reserved: 0, asked: 8000, packQuantity: null, keep: null,
    branches: [
      { branchId: 'b-1', branchName: 'Kadıköy', quantity: 2000, asked: 5000, perDay: 1000, daysNow: 1, daysAfter: 3, hidden: false, requests: [{ id: 'r-1', documentNo: 'TLP-0001', asked: 5000, lines: [{ lineId: 'l-un', quantity: 2 }] }] },
      { branchId: 'b-2', branchName: 'Moda', quantity: 1000, asked: 3000, perDay: null, daysNow: null, daysAfter: null, hidden: true, requests: [{ id: 'r-2', documentNo: 'TLP-0002', asked: 3000, lines: [{ lineId: 'x', quantity: 1 }] }] },
    ],
    ...over,
  });

  it('mal yetmiyorsa onayda bu talebin payı önerilir, nedeni açılır ve tek dokunuşla yazılır', async () => {
    const user = userEvent.setup();
    const r = detail({ canShare: true, nextShipment: null });
    const { api } = renderPage('/', { 'GET /stock/product-requests': list([r], NEW), 'GET /stock/product-requests/r-1': r, 'GET /stock/product-requests/share': { items: [shared()] }, 'POST /stock/product-requests/r-1/approve': r });
    await user.click(await screen.findByText('TLP-0001'));
    await user.click(await screen.findByRole('button', { name: 'Onayla' }));
    const ask = (await screen.findAllByRole('dialog')).at(-1)!;
    expect(await within(ask).findByText(/Un: 8.000 g isteniyor, 3.000 g dağıtılabilir/)).toHaveTextContent('Bu talebe önerilen: 2 kg.');
    expect(api.find('GET', '/stock/product-requests/share')[0].query.get('requestId')).toBe('r-1');
    expect(within(ask).queryByText(/Elindeki/)).not.toBeInTheDocument();
    await user.click(within(ask).getByRole('button', { name: 'Kime ne kadar, neden?' }));
    expect(within(ask).getByText('Elindeki 1 gün yeter; bununla 3 gün.')).toBeInTheDocument();
    expect(within(ask).getByText('Stoğunu görme yetkiniz yok; isteği bir haftalık ihtiyaç sayıldı.')).toBeInTheDocument();
    await user.click(within(ask).getByRole('button', { name: 'Önerilen miktarı yaz' }));
    expect(within(ask).getByRole('textbox', { name: 'Un onaylanan miktar' })).toHaveValue('2');
    await user.click(within(ask).getByRole('button', { name: 'Onayla' }));
    await waitFor(() => expect(api.find('POST', '/stock/product-requests/r-1/approve')[0]?.body).toEqual({ lines: [{ lineId: 'l-un', approvedQuantity: 2 }, { lineId: 'l-sut', approvedQuantity: 12 }] }));
  });

  it('eski sunucuda pay sorulmaz; mal yetiyorsa uyarı çıkmaz', async () => {
    const user = userEvent.setup();
    const r = detail({ canShare: true });
    const { api } = renderPage('/', { 'GET /stock/product-requests': list([r, req({ id: 'r-2', documentNo: 'TLP-0002' })], NEW), 'GET /stock/product-requests/r-1': r, 'GET /stock/product-requests/r-2': detail({ id: 'r-2', documentNo: 'TLP-0002' }), 'GET /stock/product-requests/share': { items: [] } });
    await user.click(await screen.findByText('TLP-0002'));
    await user.click(await screen.findByRole('button', { name: 'Onayla' }));
    expect(api.find('GET', '/stock/product-requests/share')).toHaveLength(0);
    await user.click(within((await screen.findAllByRole('dialog')).at(-1)!).getByRole('button', { name: 'Vazgeç' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Kapat' }));
    await user.click(await screen.findByText('TLP-0001'));
    await user.click(await screen.findByRole('button', { name: 'Onayla' }));
    await waitFor(() => expect(api.find('GET', '/stock/product-requests/share')).toHaveLength(1));
    expect(screen.queryByText(/hepsine yetmiyor/)).not.toBeInTheDocument();
  });

  it('bekleyen talepler listesinden ürünün bütün payları görünür ve talep açılır', async () => {
    const user = userEvent.setup();
    const row = { supplyWarehouseId: WH_CENTER, supplyWarehouseName: 'Merkez depo', productId: 'p-un', productName: 'Un', productCode: 'STK-0001', unit: 'g', quantity: 8000, approved: 0, pending: 8000, available: 3000, shortage: 5000, requestCount: 2, requestIds: ['r-1', 'r-2'], branches: ['Kadıköy', 'Moda'], neededDate: null };
    const { api } = renderPage('/?sekme=bekleyen', {
      'GET /stock/product-requests': list(sample),
      'GET /stock/product-requests/r-1': detail(),
      'GET /stock/product-requests/pending-demands': { canShare: true, items: [row, { ...row, productId: 'p-sut', productName: 'Süt', available: 9000, shortage: 0 }], total: { products: 2, short: 1, requests: 2 } },
      'GET /stock/product-requests/share': { items: [shared({ packQuantity: 500, keep: { branchId: 'm', branchName: 'Merkez', quantity: 500, perDay: 100, daysNow: 0, daysAfter: 5 } })] },
    });
    const table = await screen.findByRole('table', { name: 'Bekleyen talepler' });
    expect(within(table).getAllByRole('button', { name: /nasıl paylaştırılır/ })).toHaveLength(1);
    await user.click(within(table).getByRole('button', { name: 'Un nasıl paylaştırılır?' }));
    const box = await screen.findByRole('dialog', { name: 'Un nasıl paylaştırılır?' });
    expect(await within(box).findByText('Kadıköy: 2.000 g (5.000 g istedi)')).toBeInTheDocument();
    expect(within(box).getByText('Merkez kendi kullanımı için 500 g ayırır; 5 gün yeter.')).toBeInTheDocument();
    expect(within(box).getByText('Paylar 500 g kolinin katıdır.')).toBeInTheDocument();
    expect(Object.fromEntries(api.find('GET', '/stock/product-requests/share')[0].query)).toEqual({ supplyWarehouseId: WH_CENTER, productId: 'p-un' });
    await user.click(within(box).getByRole('button', { name: 'TLP-0001 talebini aç' }));
    expect(await screen.findByRole('dialog', { name: 'Ürün talebi TLP-0001' })).toBeInTheDocument();
  });

  it('koliyi yalnız koliyle isteyen şubenin payında söyler', async () => {
    const user = userEvent.setup();
    const [one, two] = shared().branches;
    const row = { supplyWarehouseId: WH_CENTER, supplyWarehouseName: 'Merkez depo', productId: 'p-un', productName: 'Un', productCode: 'STK-0001', unit: 'g', quantity: 8000, approved: 0, pending: 8000, available: 3000, shortage: 5000, requestCount: 2, requestIds: ['r-1', 'r-2'], branches: ['Kadıköy', 'Moda'], neededDate: null };
    renderPage('/?sekme=bekleyen', {
      'GET /stock/product-requests': list(sample),
      'GET /stock/product-requests/pending-demands': { canShare: true, items: [row], total: { products: 1, short: 1, requests: 2 } },
      'GET /stock/product-requests/share': { items: [shared({ branches: [{ ...one, packQuantity: 1000 }, { ...two, packQuantity: null }] })] },
    });
    await user.click(await screen.findByRole('button', { name: 'Un nasıl paylaştırılır?' }));
    const box = await screen.findByRole('dialog', { name: 'Un nasıl paylaştırılır?' });
    expect(await within(box).findAllByText('Koliyle istedi; payı 1.000 g kolinin katıdır.')).toHaveLength(1);
    expect(within(box).queryByText(/^Paylar/)).toBeNull();
  });

  it('sevk edilen taslak kararı kilitlerse engelleyen talep açılır', async () => {
    const user = userEvent.setup();
    const r = detail({ status: 'APPROVED', can: can({ revert: true }), nextShipment: { id: 'r-9', documentNo: 'TLP-0009', status: 'SHIPPED' } });
    renderPage('/', { 'GET /stock/product-requests': list([r], NEW), 'GET /stock/product-requests/r-1': r, 'GET /stock/product-requests/r-9': detail({ id: 'r-9', documentNo: 'TLP-0009', carriedFrom: { type: 'REQUEST', id: 'r-1', documentNo: 'TLP-0001' } }), 'POST /stock/product-requests/r-1/revert': reply(409, { statusCode: 409, code: 'NEXT_SHIPMENT_USED', message: 'Sevk edildi.', requestId: 'r-9' }) }); // i18n-ignore: test verisi
    await user.click(await screen.findByText('TLP-0001'));
    await user.click(await screen.findByRole('button', { name: 'Kararı geri al' }));
    await user.click(within((await screen.findAllByRole('dialog')).at(-1)!).getByRole('button', { name: 'Kararı geri al' }));
    await user.click(await screen.findByRole('button', { name: 'Engelleyen talebi aç' }));
    expect(await screen.findByText('TLP-0001 belgesinde eksik kalan miktar için açıldı.')).toBeInTheDocument();
  });

  it('kapanan talepler toplu arşivlenir; eski sunucuda arşiv ve kural görünmez', async () => {
    const user = userEvent.setup();
    const { api } = renderPage('/', { 'GET /stock/product-requests': list([req({ status: 'RECEIVED', can: can({ archive: true }) }), req({ id: 'r-2', documentNo: 'TLP-0002' })], NEW), 'POST /stock/product-requests/archive': { ids: ['r-1'], archived: true } });
    await user.click(await screen.findByRole('checkbox', { name: 'TLP-0001 seç' }));
    await user.click(screen.getByRole('checkbox', { name: 'TLP-0002 seç' }));
    await user.click(screen.getByRole('button', { name: /^Arşivle/ }));
    expect(await screen.findByText('1 talep arşivlendi.')).toBeInTheDocument();
    expect(api.find('POST', '/stock/product-requests/archive')[0].body).toEqual({ ids: ['r-1'] });
    await user.click(screen.getByRole('checkbox', { name: 'Arşivdekiler' }));
    await waitFor(() => expect(api.find('GET', '/stock/product-requests').at(-1)!.query.get('archived')).toBe('true'));
  });

  it('eski sunucuda kural düğmesi, arşiv ve yeni alanlar yoktur', async () => {
    renderPage('/', { 'GET /stock/product-requests': list([req()]) });
    await screen.findByText('TLP-0001');
    expect(screen.queryByRole('checkbox', { name: 'Arşivdekiler' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Sipariş kuralları' })).not.toBeInTheDocument();
  });

  it('kuralın tamamı gönderilir; aynı depo ve şubenin kuralı üstüne habersiz yazılmaz', async () => {
    const user = userEvent.setup();
    const rule = { id: 'k', supplyWarehouseId: WH_MAIN, supplyWarehouseName: 'Ana depo', supplyBranchName: 'Kadıköy', branchId: null, branchName: null, mode: 'BLOCK', weekdays: [1], leadDays: 2, cutoffTime: '16:00', minAmount: 10_000, currency: 'TRY', note: 'Eski not', updatedByName: null, updatedAt: '2026-12-01T00:00:00Z', canEdit: true }; // i18n-ignore: test verisi
    const { api } = renderPage('/', { 'GET /stock/product-requests': list([], NEW), 'GET /stock/product-requests/rules': { items: [rule] }, 'PUT /stock/product-requests/rules': rule });
    await user.click(await screen.findByRole('button', { name: 'Sipariş kuralları' }));
    expect(await screen.findByText(/Teslim: Pazartesi · Son sipariş: 2 gün önce, 16:00/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Kural ekle' }));
    await user.click(screen.getByRole('combobox', { name: /Tedarik deposu/ }));
    await user.click(await screen.findByRole('option', { name: /Ana depo/ }));
    expect(await screen.findByText('Bu depo ve şube için kural var; onu düzenliyorsunuz.')).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Not' })).toHaveValue('Eski not');
    await user.click(screen.getByRole('button', { name: 'Perşembe' }));
    await user.click(screen.getByRole('radio', { name: /Uyar/ }));
    await user.click(screen.getByRole('button', { name: 'Kuralı kaydet' }));
    await waitFor(() => expect(api.find('PUT', '/stock/product-requests/rules')[0]?.body).toEqual({ supplyWarehouseId: WH_MAIN, branchId: null, mode: 'WARN', weekdays: [1, 4], leadDays: 2, cutoffTime: '16:00', minAmount: 10_000, note: 'Eski not' }));
  });
});

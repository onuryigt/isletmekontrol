import { CacheProvider } from '@emotion/react';
import { QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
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
      'POST /stock/product-requests': detail({ documentNo: 'TLP-0010' }),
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
    await waitFor(() => expect(api.find('POST', '/stock/product-requests')).toHaveLength(1));
    expect(api.find('POST', '/stock/product-requests')[0].body).toEqual({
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

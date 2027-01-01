import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { MyAccess } from '../../../api/types';
import { capacityGrid, fmtMinutes, type PlanDetail, type ProductionSuggestion, type RecipeVersion, type VersionList, type WorkOrder, type WorkOrderDetail, type WorkOrderList } from '../../../lib/production';
import { BRANCH_ID, BUSINESS_ID, reply } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';
import { baseRoutes, branchManagerAccess, signedIn, stockAccess, WH_MAIN } from '../stock/fixtures';

const PATH = `/panel/stok/uretim?sube=${BRANCH_ID}`;

function producer(): MyAccess {
  const a = stockAccess();
  return { ...a, permissions: { ...a.permissions, PRODUCTION_MANAGE: 'ACCOUNT', PRODUCTION_APPROVE: 'ACCOUNT' } } as MyAccess;
}

const order = (over: Partial<WorkOrder> = {}): WorkOrder => ({
  id: 'wo-1',
  no: 12,
  status: 'IN_PROGRESS',
  statusLabel: 'Üretimde',
  recipe: { id: 'r-1', name: 'Pizza hamuru' },
  recipeVersionNo: 2,
  product: { id: 'p-hamur', name: 'Pizza hamuru', unit: 'kg', trackLots: true },
  branch: { id: BRANCH_ID, name: 'Kadıköy' },
  line: { id: 'ln-1', name: 'Hamur hattı' },
  planId: null,
  sourceWarehouse: { id: WH_MAIN, name: 'Ana depo' },
  outputWarehouse: { id: WH_MAIN, name: 'Ana depo' },
  outputBranch: null,
  steps: null,
  plannedDate: '2026-12-21',
  plannedQuantity: 20,
  producedQuantity: 5,
  progress: 25,
  totalCost: 12000,
  unitCost: 2400,
  costIncomplete: false,
  lotNo: 'U20261221-12',
  expiryDate: null,
  note: null,
  startedAt: '2026-12-21T07:00:00Z',
  completedAt: null,
  closedReason: null,
  createdByName: 'Ayşe Yılmaz',
  createdAt: '2026-12-20T10:00:00Z',
  actions: ['record', 'stop', 'complete', 'reverse'],
  canForce: true,
  ...over,
});

const orderList = (over: Partial<WorkOrderList> = {}): WorkOrderList => ({
  summary: { open: 2, inProgress: 1, paused: 0, planned: 1, completed: 3 },
  canCreate: true,
  truncated: false,
  items: [order(), order({ id: 'wo-2', no: 13, status: 'PLANNED', statusLabel: 'Planlandı', producedQuantity: 0, progress: 0, actions: ['start', 'cancel'], recipe: { id: 'r-2', name: 'Domates sosu' } })],
  ...over,
});

const detail = (over: Partial<WorkOrder> = {}): WorkOrderDetail => ({
  order: order(over),
  steps: [],
  recipeLines: [{ productId: 'p-un', productName: 'Un', unit: 'g', perBatch: 1000 }],
  yieldQuantity: 1.6,
  events: [
    { id: 'e-1', type: 'START', quantity: null, cost: null, day: null, note: null, byName: 'Ayşe Yılmaz', at: '2026-12-21T07:00:00Z' },
    { id: 'e-2', type: 'RECORD', quantity: 5, cost: 12000, day: '2026-12-21', note: null, byName: 'Ayşe Yılmaz', at: '2026-12-21T09:00:00Z' },
  ],
  movements: [
    { id: 'm-1', type: 'PRODUCTION_CONSUME', typeLabel: 'Üretim (malzeme çıkışı)', product: { id: 'p-un', name: 'Un', unit: 'g' }, warehouse: 'Ana depo', quantity: -3125, unitCost: 2.5, day: '2026-12-21', byName: 'Ayşe', lots: [{ lotId: 'lt-1', lotNo: 'UN-7', quantity: -3125, recalled: false }] },
    { id: 'm-2', type: 'PRODUCTION_OUTPUT', typeLabel: 'Üretim (ürün girişi)', product: { id: 'p-hamur', name: 'Pizza hamuru', unit: 'kg' }, warehouse: 'Ana depo', quantity: 5, unitCost: 2400, day: '2026-12-21', byName: 'Ayşe', lots: [{ lotId: 'lt-2', lotNo: 'U20261221-12', quantity: 5, recalled: false }] },
  ],
});

const requirement = { quantity: 5, batches: 4, items: [{ productId: 'p-un', productName: 'Un', unit: 'g', required: 3125, available: 1000, shortage: 2125 }], short: true, totalCost: 7812, unitCost: 1562, costIncomplete: false };

const routes = (access: MyAccess, extra: Record<string, unknown> = {}) => ({
  ...baseRoutes(access),
  'GET /production/versions/pending': { items: [] },
  'GET /production/work-orders': orderList(),
  ...extra,
});

describe('üretim yardımcıları', () => {
  it('dakika biçimi ve kapasite tablosu', () => {
    expect(fmtMinutes(45)).toBe('45 dk');
    expect(fmtMinutes(120)).toBe('2 sa');
    expect(fmtMinutes(135)).toBe('2 sa 15 dk');
    expect(fmtMinutes(null)).toBe('–');
    const g = capacityGrid([
      { lineId: 'b', lineName: 'Sos', day: '2026-12-22', required: 60, available: 480, load: 13, over: false, unknown: 0 },
      { lineId: 'a', lineName: 'Hamur', day: '2026-12-21', required: 600, available: 480, load: 125, over: true, unknown: 0 },
    ]);
    expect(g.lines.map((l) => l.name)).toEqual(['Hamur', 'Sos']);
    expect(g.days).toEqual(['2026-12-21', '2026-12-22']);
    expect(g.cell('a', '2026-12-21')?.over).toBe(true);
    expect(g.cell('a', '2026-12-22')).toBeUndefined();
  });
});

describe('iş emirleri', () => {
  it('listeyi, özeti ve ilerlemeyi gösterir; durum süzgeci adrese yazılır', async () => {
    const user = userEvent.setup({ delay: null });
    const { api } = renderApp(PATH, { ...signedIn, routes: routes(producer()) });
    const table = await screen.findByRole('table', { name: 'İş emirleri' });
    expect(within(table).getByRole('button', { name: 'İş emri #12 ayrıntısı' })).toHaveTextContent('#12 · Pizza hamuru');
    expect(within(table).getByText('Planlandı')).toBeInTheDocument();
    expect(within(table).getByRole('progressbar', { name: 'İş emri #12 ilerlemesi' })).toHaveAttribute('aria-valuenow', '25');
    expect(screen.getByText('Açık iş emri')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Yeni iş emri' })).toBeInTheDocument();
    expect(api.find('GET', '/production/work-orders')[0].query.get('status')).toBe('OPEN');

    await user.click(within(screen.getByRole('group', { name: 'Durum süzgeci' })).getByRole('button', { name: 'Tamamlandı' }));
    await waitFor(() => expect(api.find('GET', '/production/work-orders').some((c) => c.query.get('status') === 'COMPLETED')).toBe(true));
  });

  it('boş durumda iş emri açmayı önerir', async () => {
    renderApp(PATH, { ...signedIn, routes: routes(producer(), { 'GET /production/work-orders': orderList({ items: [], summary: { open: 0, inProgress: 0, paused: 0, planned: 0, completed: 0 } }) }) });
    expect(await screen.findByText('Açık iş emri yok')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'İş emri aç' })).toBeInTheDocument();
  });

  const suggestion: ProductionSuggestion = {
    recipe: { id: 'r-1', name: 'Pizza hamuru' }, product: { id: 'p-hamur', name: 'Pizza hamuru', unit: 'kg' }, branch: { id: BRANCH_ID, name: 'Kadıköy' },
    quantity: 7.5, batches: 3, yieldQuantity: 2.5, need: 14, missing: 6, today: true, usedToday: 4, stock: 3, open: 5,
    expected: [{ day: '2026-12-31', quantity: 10, basis: 8, sameWeekday: true }, { day: '2027-01-01', quantity: 8, basis: 8, sameWeekday: true }],
    short: ['Un'], last: { sourceWarehouseId: WH_MAIN, outputWarehouseId: WH_MAIN, lineId: 'ln-1' },
  };
  const suggested = { days: 2, items: [suggestion], unknown: 1 };

  it('üretim önerisi nedenini yazar; dokununca iş emri dolu açılır', async () => {
    const user = userEvent.setup({ delay: null });
    const { api } = renderApp(PATH, {
      ...signedIn,
      routes: routes(producer(), {
        'GET /production/suggestions': (req: { query: URLSearchParams }) => (req.query.get('days') === '1' ? { days: 1, items: [], unknown: 0 } : suggested),
        'GET /production/recipes': { canManage: true, canApprove: true, items: [{ id: 'r-1', name: 'Pizza hamuru', productId: 'p-hamur', productName: 'Pizza hamuru', unit: 'kg', yieldQuantity: 2.5, category: null, lineCount: 3, archived: false }] },
        'GET /production/recipes/r-1/requirement': requirement,
        'GET /production/lines': { items: [{ id: 'ln-1', name: 'Hamur hattı', archived: false }] },
        'POST /production/work-orders': detail({ id: 'wo-1' }),
        'GET /production/work-orders/wo-1': detail(),
        'GET /production/work-orders/wo-1/preview': requirement,
      }),
    });
    const card = await screen.findByRole('region', { name: 'Üretim önerisi' });
    expect(card).toHaveTextContent('7,5 kg üretin');
    expect(card).toHaveTextContent('Bugüne yetmiyor');
    expect(card).toHaveTextContent('14 kg gerekiyor, elde 3 kg var. Açık iş emirlerinden 5 kg gelecek.');
    expect(card).toHaveTextContent('Bugün genelde 10 kg gider, şu ana kadar 4 kg gitti.');
    expect(card).toHaveTextContent('Şubede yetmeyen malzeme: Un');
    expect(card).toHaveTextContent('1 yarı mamulde kullanım güvenilir bilinmediği');

    // Seçilen günde eksik yoksa kart ve seçim yerinde kalır.
    await user.click(within(card).getByRole('button', { name: 'Bugün' }));
    expect(await within(card).findByText('Bu günler için eksik yok')).toBeInTheDocument();
    await user.click(within(card).getByRole('button', { name: 'Bugün ve yarın' }));

    await user.click(await within(card).findByRole('button', { name: 'Pizza hamuru: iş emrini hazırla' }));
    const dialog = await screen.findByRole('dialog', { name: 'Yeni iş emri' });
    expect(within(dialog).getByRole('textbox', { name: /Üretilecek miktar/ })).toHaveValue('7,5');
    expect(await within(dialog).findByText('Hamur hattı')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'İş emrini aç' }));
    await waitFor(() => expect(api.find('POST', '/production/work-orders')).toHaveLength(1));
    expect(api.find('POST', '/production/work-orders')[0].body).toMatchObject({ recipeId: 'r-1', sourceWarehouseId: WH_MAIN, outputWarehouseId: null, lineId: 'ln-1', quantity: 7.5 });
  });

  const line = { productId: 'p-un', unitId: 'u-g', warehouse: null, transfer: null, order: null, recipeId: null };
  const shortOf = (sources: object[], over: object = {}) => ({
    ...requirement,
    items: [requirement.items[0], { productId: 'p-mus', productName: 'Muska', unit: 'g', required: 900, available: 0, shortage: 900 }],
    shortage: { canMake: 1.6, limitedBy: 'p-un', searched: true, sources, ...over },
  });

  it('kayıtta malzeme yetmezse eldekiyle çıkanı ve eksiğin nereden geleceğini yazar; transfer dolu açılır', async () => {
    const user = userEvent.setup({ delay: null });
    const { api } = renderApp(`${PATH}&emir=wo-1`, {
      ...signedIn,
      routes: routes(producer(), {
        'GET /production/work-orders/wo-1': detail(),
        'GET /production/work-orders/wo-1/preview': shortOf([
          { ...line, warehouse: { id: 'w-moda', name: 'Moda depo', branchId: 'b-moda', branchName: 'Moda', quantity: 2000 }, transfer: { quantity: 500, plannedDate: null }, order: { id: 'o-7', no: 'S-00007', supplierName: 'Güven Toptan', quantity: 5000, expectedDate: '2027-01-02' } },
          { ...line, productId: 'p-mus', recipeId: 'r-9' },
        ]),
      }),
    });
    await user.click(await within(await screen.findByRole('dialog', { name: 'İş emri #12' })).findByRole('button', { name: 'Üretim kaydet' }));
    const dialog = await screen.findByRole('dialog', { name: /Üretim kaydet/ });
    const box = within(await within(dialog).findByRole('region', { name: 'Eksik malzeme için' }));
    expect(box.getByRole('status')).toHaveTextContent('Eldeki malzemeyle en çok 1,6 kg üretilir; Un sınırlıyor.');
    expect(box.getByText('Moda şubesi (Moda depo) kritik seviyesine inmeden 2.000 g verebilir.')).toBeInTheDocument();
    expect(box.getByText('Bu şubeye 500 g sevkiyat bekleniyor.')).toBeInTheDocument();
    expect(box.getByRole('link', { name: 'S-00007 siparişi bekleniyor: Güven Toptan, 5.000 g, 2 Oca 2027.' })).toHaveAttribute('href', '/panel/stok/satin-alma?sekme=siparisler&siparis=o-7');
    expect(box.getByText('Kendi reçetesi var; önce bunu üretebilirsiniz.')).toBeInTheDocument();
    expect(box.queryByText(/Başka depoda fazlası/)).toBeNull();
    await user.click(box.getByRole('button', { name: 'Miktarı 1,6 kg yap' }));
    expect(within(dialog).getByRole('textbox', { name: /Üretilen miktar/ })).toHaveValue('1,6');
    await waitFor(() => expect(api.find('GET', '/production/work-orders/wo-1/preview').at(-1)!.query.get('quantity')).toBe('1.6'));
  });

  it('karantinadaki parti yüzünden eksikse "yetkili kaydedebilir" demez', async () => {
    const short = shortOf([]);
    renderApp(`${PATH}&emir=wo-1`, {
      ...signedIn,
      routes: routes(producer(), {
        'GET /production/work-orders/wo-1': detail(),
        'GET /production/work-orders/wo-1/preview': { ...short, items: [short.items[0], { ...short.items[1], blocked: 900, lotBlocked: true }] },
      }),
    });
    await userEvent.click(await within(await screen.findByRole('dialog', { name: 'İş emri #12' })).findByRole('button', { name: 'Üretim kaydet' }));
    const dialog = await screen.findByRole('dialog', { name: /Üretim kaydet/ });
    expect(await within(dialog).findByText(/Karantinadaki ya da geri çağrılan parti üretimde kullanılamaz/)).toBeInTheDocument();
    expect(within(dialog).getByText('ayrıca 900 g karantinada')).toBeInTheDocument();
    expect(within(dialog).queryByText(/yine de kaydedebilir/)).toBeNull();
  });

  it('hiçbir yerde yoksa söyler, göremeyene söylemez; yeni iş emrinde önce yarı mamul üretilir', async () => {
    const user = userEvent.setup({ delay: null });
    const recipe = { id: 'r-1', name: 'Pizza hamuru', productId: 'p-hamur', productName: 'Pizza hamuru', unit: 'kg', yieldQuantity: 2.5, category: null, lineCount: 3, archived: false };
    let searched = true;
    const { api } = renderApp(PATH, {
      ...signedIn,
      routes: routes(producer(), {
        'GET /production/suggestions': suggested,
        'GET /production/recipes': { canManage: true, canApprove: true, items: [recipe, { ...recipe, id: 'r-9', name: 'Muska', productId: 'p-mus', unit: 'g' }] },
        'GET /production/recipes/r-1/requirement': () => shortOf([line, { ...line, productId: 'p-mus', recipeId: 'r-9' }], { canMake: 0, searched }),
        'GET /production/recipes/r-9/requirement': () => { searched = false; return shortOf([line], { searched }); },
        'GET /production/lines': { items: [] },
      }),
    });
    await user.click(await screen.findByRole('button', { name: 'Pizza hamuru: iş emrini hazırla' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Yeni iş emri' }));
    expect(await dialog.findByText('Eldeki malzemeyle üretim yapılamaz; Un yetmiyor.')).toBeInTheDocument();
    expect(dialog.queryByRole('button', { name: /^Miktarı/ })).toBeNull();
    expect(dialog.getByText('Başka depoda fazlası, yolda sevkiyatı ya da bekleyen siparişi yok.')).toBeInTheDocument();
    await user.click(dialog.getByRole('button', { name: 'Önce 900 g Muska üret' }));
    expect(dialog.getByRole('textbox', { name: /Üretilecek miktar/ })).toHaveValue('900');
    await waitFor(() => expect(api.find('GET', '/production/recipes/r-9/requirement').at(-1)?.query.get('quantity')).toBe('900'));
    expect(await dialog.findByText(/en çok 1,6 g üretilir/)).toBeInTheDocument();
    expect(dialog.queryByText(/Başka depoda fazlası/)).toBeNull();
  });

  it('öneri yoksa ya da sunucu eskiyse kart yok; iş emri açamayan düğmeyi görmez', async () => {
    const view = renderApp(PATH, { ...signedIn, routes: routes(producer()) });
    await screen.findByRole('table', { name: 'İş emirleri' });
    expect(screen.queryByRole('region', { name: 'Üretim önerisi' })).not.toBeInTheDocument();
    view.unmount();
    renderApp(PATH, { ...signedIn, routes: routes(producer(), { 'GET /production/work-orders': orderList({ canCreate: false }), 'GET /production/suggestions': { ...suggested, items: [{ ...suggestion, expiring: 2, late: 6 }] } }) });
    const card = await screen.findByRole('region', { name: 'Üretim önerisi' });
    expect(card).toHaveTextContent('elde 3 kg var. Bunun 2 kg kadarının son günü, kullanılmadan gelecek.');
    expect(card).toHaveTextContent('Günü geçmiş ve başlatılmamış 6 kg iş emri var; hesaba katılmadı.');
    await screen.findByRole('table', { name: 'İş emirleri' });
    expect(within(card).queryByRole('button', { name: /iş emrini hazırla/ })).not.toBeInTheDocument();
  });

  it('üretim kaydı miktarı gönderir; malzeme yetmezse "Yine de kaydet" zorlar', async () => {
    const user = userEvent.setup({ delay: null });
    const { api } = renderApp(`${PATH}&emir=wo-1`, {
      ...signedIn,
      routes: routes(producer(), {
        'GET /production/work-orders/wo-1': detail(),
        'GET /production/work-orders/wo-1/preview': requirement,
        'POST /production/work-orders/wo-1/record': (req: { body: { force?: boolean } }) =>
          req.body.force ? detail({ producedQuantity: 10, progress: 50 }) : reply(409, { statusCode: 409, code: 'INSUFFICIENT_STOCK', message: 'Ana depo: Un yetmiyor (eksik 2.125 g).' }),
      }),
    });
    const dialog = await screen.findByRole('dialog', { name: 'İş emri #12' });
    expect(await within(dialog).findByRole('list', { name: 'İş emri olayları' })).toHaveTextContent('Üretim kaydedildi');
    const moves = within(dialog).getByRole('table', { name: 'İş emri stok hareketleri' });
    expect(moves).toHaveTextContent('UN-7');
    expect(moves).toHaveTextContent('U20261221-12');
    // Yalnız izin verilen işlemler görünür.
    expect(within(dialog).queryByRole('button', { name: 'Başlat' })).toBeNull();
    expect(within(dialog).queryByRole('button', { name: 'İptal et' })).toBeNull();

    await user.click(within(dialog).getByRole('button', { name: 'Üretim kaydet' }));
    const rec = await screen.findByRole('dialog', { name: 'Üretim kaydet · #12' });
    const qty = within(rec).getByLabelText(/Üretilen miktar/);
    expect(qty).toHaveValue('15');
    await user.clear(qty);
    await user.type(qty, '5');
    await user.click(within(rec).getByRole('button', { name: 'Kaydet' }));
    expect(await within(rec).findByText(/Un yetmiyor/)).toBeInTheDocument();
    await user.click(within(rec).getByRole('button', { name: 'Yine de kaydet' }));
    await waitFor(() => expect(api.find('POST', '/production/work-orders/wo-1/record')).toHaveLength(2));
    const [first, second] = api.find('POST', '/production/work-orders/wo-1/record');
    expect(first.body).toMatchObject({ quantity: 5 });
    expect(first.body.force).toBeUndefined();
    expect(second.body).toMatchObject({ quantity: 5, force: true });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Üretim kaydet · #12' })).toBeNull());
  });

  it('stok düzeltme yetkisi yoksa zorlamayı göstermez', async () => {
    const user = userEvent.setup({ delay: null });
    renderApp(`${PATH}&emir=wo-1`, {
      ...signedIn,
      routes: routes(producer(), {
        'GET /production/work-orders/wo-1': detail({ canForce: false }),
        'POST /production/work-orders/wo-1/record': reply(409, { code: 'INSUFFICIENT_STOCK', message: 'Un yetmiyor.' }),
      }),
    });
    const dialog = await screen.findByRole('dialog', { name: 'İş emri #12' });
    await user.click(await within(dialog).findByRole('button', { name: 'Üretim kaydet' }));
    const rec = await screen.findByRole('dialog', { name: 'Üretim kaydet · #12' });
    await user.click(within(rec).getByRole('button', { name: 'Kaydet' }));
    expect(await within(rec).findByText(/stok düzeltme yetkisi olan birine/)).toBeInTheDocument();
    expect(within(rec).queryByRole('button', { name: 'Yine de kaydet' })).toBeNull();
  });
});

describe('reçete sürümleri', () => {
  const version = (over: Partial<RecipeVersion> = {}): RecipeVersion => ({
    id: 'v-3',
    versionNo: 3,
    status: 'PENDING',
    statusLabel: 'Onay bekliyor',
    yieldQuantity: 2,
    batchMinutes: 40,
    lines: [{ productId: 'p-un', productName: 'Un', quantity: 1.2, unitId: 'u-kg', unit: 'kg', baseQuantity: 1200 }],
    steps: null,
    stepChanges: null,
    changeNote: 'Un oranı arttı',
    submittedByName: 'Ayşe Yılmaz',
    submittedAt: '2026-12-20T10:00:00Z',
    decidedByName: null,
    decidedAt: null,
    decisionNote: null,
    submittedByMe: true,
    canDecide: false,
    ...over,
  });
  const versions = (v: RecipeVersion): VersionList => ({
    recipe: { id: 'r-1', name: 'Pizza hamuru', yieldQuantity: 1.6, batchMinutes: 30, lines: [{ productId: 'p-un', productName: 'Un', quantity: 1, unitId: 'u-kg', unit: 'kg', baseQuantity: 1000 }], steps: [] },
    canPropose: true,
    canApprove: true,
    items: [v, version({ id: 'v-2', versionNo: 2, status: 'APPROVED', statusLabel: 'Geçerli', submittedByMe: false, decidedByName: 'Mehmet', decidedAt: '2026-12-01T10:00:00Z' })],
  });
  const recipeList = {
    canManage: true,
    canApprove: true,
    items: [
      { id: 'r-1', name: 'Pizza hamuru', productId: 'p-hamur', productName: 'Pizza hamuru', unit: 'kg', yieldQuantity: 1.6, batchMinutes: 30, category: { id: 'c-1', name: 'Hamurlar' }, lineCount: 3, unitCost: 2400, costIncomplete: false, versioned: true, versionNo: 2, pendingVersionNo: 3, pendingByMe: true, archived: false },
      { id: 'r-2', name: 'Domates sosu', productId: 'p-sos', productName: 'Domates sosu', unit: 'kg', yieldQuantity: 5, batchMinutes: null, category: null, lineCount: 4, unitCost: null, costIncomplete: false, versioned: false, versionNo: null, pendingVersionNo: null, pendingByMe: false, archived: false, stepCount: 2, routeMinutes: 55 },
    ],
  };

  it('öneren kişi onaylayamaz: onay düğmesi yok, dört göz uyarısı var', async () => {
    const user = userEvent.setup({ delay: null });
    renderApp(`${PATH}&sekme=receteler`, {
      ...signedIn,
      routes: routes(producer(), {
        'GET /production/recipes': recipeList,
        'GET /production/categories': { canManage: true, items: [{ id: 'c-1', name: 'Hamurlar', sortOrder: 0, archived: false, recipeCount: 1 }] },
        'GET /production/recipes/r-1/versions': versions(version()),
      }),
    });
    const table = await screen.findByRole('table', { name: 'Üretim reçeteleri' });
    expect(within(table).getByText('Hamurlar (1)')).toBeInTheDocument();
    expect(within(table).getByText('Kategorisiz (1)')).toBeInTheDocument();
    expect(within(table).getByText('3. sürüm onayda')).toBeInTheDocument();
    await user.click(within(table).getByRole('button', { name: 'Pizza hamuru sürümleri' }));
    const dialog = await screen.findByRole('dialog', { name: 'Pizza hamuru: sürümler' });
    const pending = await within(dialog).findByRole('group', { name: '3. sürüm' });
    expect(within(pending).getByText(/Öneren kişi onaylayamaz/)).toBeInTheDocument();
    expect(within(pending).queryByRole('button', { name: 'Onayla' })).toBeNull();
    expect(within(dialog).getByRole('button', { name: 'Değişiklik öner' })).toBeDisabled();
  });

  it('ikinci yetkili onaylar', async () => {
    const user = userEvent.setup({ delay: null });
    const { api } = renderApp(`${PATH}&sekme=onay`, {
      ...signedIn,
      routes: routes(producer(), {
        'GET /production/recipes': recipeList,
        'GET /production/versions/pending': {
          items: [
            { id: 'v-3', recipeId: 'r-1', recipeName: 'Pizza hamuru', versionNo: 3, changeNote: 'Un oranı arttı', submittedByName: 'Ali', submittedAt: '2026-12-20T10:00:00Z', canDecide: true },
            { id: 'v-9', recipeId: 'r-2', recipeName: 'Domates sosu', versionNo: 2, changeNote: 'Tuz azaldı', submittedByName: 'Ayşe', submittedAt: '2026-12-20T11:00:00Z', canDecide: false },
          ],
        },
        'POST /production/versions/v-3/approve': versions(version({ status: 'APPROVED', statusLabel: 'Geçerli' })),
      }),
    });
    expect(await screen.findByRole('tab', { name: 'Onay bekleyenler (2)' })).toBeInTheDocument();
    const mine = await screen.findByRole('group', { name: 'Domates sosu 2. sürüm' });
    expect(within(mine).queryByRole('button', { name: 'Onayla' })).toBeNull();
    expect(within(mine).getByText(/Öneren kişi onaylayamaz/)).toBeInTheDocument();
    const other = screen.getByRole('group', { name: 'Pizza hamuru 3. sürüm' });
    await user.click(within(other).getByRole('button', { name: 'Onayla' }));
    await waitFor(() => expect(api.find('POST', '/production/versions/v-3/approve')).toHaveLength(1));
  });

  it('k4-muhasebe D4: maliyeti eşiği aşan sürüm kutudan onaylanırken karar notu sorulur', async () => {
    const user = userEvent.setup({ delay: null });
    const { api } = renderApp(`${PATH}&sekme=onay`, {
      ...signedIn,
      routes: routes(producer(), {
        'GET /production/recipes': recipeList,
        'GET /production/versions/pending': {
          items: [
            { id: 'v-3', recipeId: 'r-1', recipeName: 'Pizza hamuru', versionNo: 3, changeNote: 'Peynir arttı', submittedByName: 'Ali', submittedAt: '2026-12-20T10:00:00Z', canDecide: true, noteRequired: true, costPct: 18.5 },
          ],
        },
        'POST /production/versions/v-3/approve': versions(version({ status: 'APPROVED', statusLabel: 'Geçerli' })),
      }),
    });
    const card = await screen.findByRole('group', { name: 'Pizza hamuru 3. sürüm' });
    expect(within(card).getByText('Birim maliyet %18,5 artıyor; onaylarken karar notu istenir.')).toBeInTheDocument();
    await user.click(within(card).getByRole('button', { name: 'Onayla' }));
    const dialog = await screen.findByRole('dialog', { name: 'Pizza hamuru: 3. sürüm onaylansın mı?' });
    // Not yazılmadan istek gitmez.
    expect(api.find('POST', '/production/versions/v-3/approve')).toHaveLength(0);
    const confirm = within(dialog).getByRole('button', { name: 'Onayla' });
    expect(confirm).toBeDisabled();
    await user.type(within(dialog).getByRole('textbox', { name: 'Karar notu' }), 'Tedarikçi zammı');
    await user.click(confirm);
    await waitFor(() => expect(api.find('POST', '/production/versions/v-3/approve')).toHaveLength(1));
    expect(api.find('POST', '/production/versions/v-3/approve')[0].body).toEqual({ note: 'Tedarikçi zammı' });
  });

  it('k4-muhasebe D4: liste eskiyse sunucunun COST_NOTE_REQUIRED yanıtı not penceresini açar', async () => {
    const user = userEvent.setup({ delay: null });
    let calls = 0;
    const { api } = renderApp(`${PATH}&sekme=onay`, {
      ...signedIn,
      routes: routes(producer(), {
        'GET /production/recipes': recipeList,
        'GET /production/versions/pending': {
          items: [{ id: 'v-3', recipeId: 'r-1', recipeName: 'Pizza hamuru', versionNo: 3, changeNote: 'Peynir arttı', submittedByName: 'Ali', submittedAt: '2026-12-20T10:00:00Z', canDecide: true }],
        },
        'POST /production/versions/v-3/approve': () => {
          calls += 1;
          return calls === 1
            ? reply(400, { statusCode: 400, code: 'COST_NOTE_REQUIRED', message: 'Bu sürüm birim maliyeti %12 artırıyor (eşik %10); onaylamak için karar notu yazın.' })
            : versions(version({ status: 'APPROVED', statusLabel: 'Geçerli' }));
        },
      }),
    });
    const card = await screen.findByRole('group', { name: 'Pizza hamuru 3. sürüm' });
    await user.click(within(card).getByRole('button', { name: 'Onayla' }));
    const dialog = await screen.findByRole('dialog', { name: 'Pizza hamuru: 3. sürüm onaylansın mı?' });
    expect(within(dialog).getByText(/birim maliyeti %12 artırıyor/)).toBeInTheDocument();
    await user.type(within(dialog).getByRole('textbox', { name: 'Karar notu' }), 'Kalite için');
    await user.click(within(dialog).getByRole('button', { name: 'Onayla' }));
    await waitFor(() => expect(api.find('POST', '/production/versions/v-3/approve')).toHaveLength(2));
    expect(api.find('POST', '/production/versions/v-3/approve')[1].body).toEqual({ note: 'Kalite için' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
});

describe('rota (adımlar)', () => {
  const steps = [
    { id: 's-1', stepNo: 1, name: 'Yoğurma', line: { id: 'ln-1', name: 'Hamur hattı' }, plannedMinutes: 70, actualMinutes: 85, pausedMinutes: 20, diffMinutes: 15, live: false, status: 'DONE' as const, statusLabel: 'Bitti', startedAt: '2026-12-21T07:00:00Z', finishedAt: '2026-12-21T08:05:00Z', byName: 'Ayşe', note: null, actions: [] },
    { id: 's-2', stepNo: 2, name: 'Pişirme', line: { id: 'ln-2', name: 'Fırın' }, plannedMinutes: 80, actualMinutes: 12, pausedMinutes: 0, diffMinutes: -68, live: true, status: 'IN_PROGRESS' as const, statusLabel: 'Yapılıyor', startedAt: '2026-12-21T08:10:00Z', finishedAt: null, byName: 'Ayşe', note: null, actions: ['done' as const, 'skip' as const] },
    { id: 's-3', stepNo: 3, name: 'Soğutma', line: null, plannedMinutes: 40, actualMinutes: null, pausedMinutes: null, diffMinutes: null, live: false, status: 'PENDING' as const, statusLabel: 'Bekliyor', startedAt: null, finishedAt: null, byName: null, note: null, actions: [] },
  ];

  it('iş emri adımları gösterilir; bitir ve gerekçeli atla gönderilir', async () => {
    const user = userEvent.setup({ delay: null });
    const { api } = renderApp(`${PATH}&emir=wo-1`, {
      ...signedIn,
      routes: routes(producer(), {
        'GET /production/work-orders/wo-1': { ...detail({ steps: { total: 3, closed: 1, current: 'Pişirme', plannedMinutes: 70, actualMinutes: 85, diffMinutes: 15 }, outputBranch: { id: 'b-2', name: 'Moda' } }), steps },
        'GET /production/work-orders/wo-1/preview': requirement,
        'POST /production/work-orders/wo-1/steps/2/done': { ...detail(), steps },
        'POST /production/work-orders/wo-1/steps/2/skip': { ...detail(), steps },
      }),
    });
    const dialog = await screen.findByRole('dialog', { name: 'İş emri #12' });
    const list = await within(dialog).findByRole('list', { name: 'İş emri adımları' });
    expect(within(dialog).getByText(/Rota · 1\/3 adım · plan 3 sa 10 dk/)).toBeInTheDocument();
    expect(within(dialog).getByLabelText('Plan ve gerçek süre')).toHaveTextContent('Biten 1 adım: plan 1 sa 10 dk · gerçek 1 sa 25 dk · +15 dk · duraklama 20 dk düşüldü');
    expect(list).toHaveTextContent('gerçek 1 sa 25 dk (+15 dk) · duraklama 20 dk');
    expect(list).toHaveTextContent('şu ana dek 12 dk');
    expect(list).toHaveTextContent('Soğutma');
    expect(within(dialog).getByText(/Ana depo \(Moda\)/)).toBeInTheDocument();
    // Yalnız yapılan adımda işlem var.
    expect(within(list).queryByRole('button', { name: '3. adım: Başlat' })).toBeNull();
    await user.click(within(list).getByRole('button', { name: '2. adım: Bitir' }));
    await waitFor(() => expect(api.find('POST', '/production/work-orders/wo-1/steps/2/done')).toHaveLength(1));
    await user.click(within(list).getByRole('button', { name: '2. adım: Atla' }));
    const skip = await screen.findByRole('dialog', { name: '2. adım (Pişirme) atlansın mı?' });
    await user.type(within(skip).getByRole('textbox'), 'Fırın arızalı');
    await user.click(within(skip).getByRole('button', { name: 'Atla' }));
    await waitFor(() => expect(api.find('POST', '/production/work-orders/wo-1/steps/2/skip')).toHaveLength(1));
    expect(api.find('POST', '/production/work-orders/wo-1/steps/2/skip')[0].body).toEqual({ note: 'Fırın arızalı' });
  });

  it('listede adım özeti; rota düzenleyicisi adımları sırayla gönderir', async () => {
    const user = userEvent.setup({ delay: null });
    const list = {
      canManage: true,
      canApprove: true,
      items: [{ id: 'r-2', name: 'Domates sosu', productId: 'p-sos', productName: 'Domates sosu', unit: 'kg', yieldQuantity: 5, batchMinutes: null, category: null, lineCount: 4, unitCost: null, costIncomplete: false, versioned: false, versionNo: null, pendingVersionNo: null, pendingByMe: false, archived: false, stepCount: 0, routeMinutes: null }],
    };
    const { api } = renderApp(`${PATH}&sekme=receteler`, {
      ...signedIn,
      routes: routes(producer(), {
        'GET /production/recipes': list,
        'GET /production/categories': { items: [], canManage: true },
        'GET /production/lines': { items: [{ id: 'ln-2', name: 'Fırın', businessId: BUSINESS_ID, branch: { id: BRANCH_ID, name: 'Kadıköy' }, warehouse: { id: WH_MAIN, name: 'Ana depo' }, dailyMinutes: 480, note: null, archived: false, canManage: true }] },
        'GET /production/recipes/r-2/versions': { recipe: { id: 'r-2', name: 'Domates sosu', yieldQuantity: 5, batchMinutes: null, lines: [], steps: [] }, canPropose: true, canApprove: true, items: [] },
        'PUT /production/recipes/r-2/steps': { recipe: { id: 'r-2', name: 'Domates sosu', yieldQuantity: 5, batchMinutes: null, lines: [], steps: [] }, canPropose: true, canApprove: true, items: [] },
      }),
    });
    const table = await screen.findByRole('table', { name: 'Üretim reçeteleri' });
    expect(within(table).getAllByText('Girilmemiş').length).toBeGreaterThan(0);
    await user.click(within(table).getByRole('button', { name: 'Domates sosu rotası' }));
    const dialog = await screen.findByRole('dialog', { name: 'Domates sosu: rota' });
    await user.click(await within(dialog).findByRole('button', { name: 'Adım ekle' }));
    await user.click(within(dialog).getByRole('button', { name: 'Adım ekle' }));
    const s1 = within(dialog).getByRole('group', { name: '1. adım' });
    await user.type(within(s1).getByLabelText('Adım'), 'Kaynatma');
    await user.type(within(s1).getByLabelText('Sefer (dk)'), '40');
    await user.type(within(s1).getByLabelText('Hazırlık (dk)'), '10');
    const s2 = within(dialog).getByRole('group', { name: '2. adım' });
    await user.type(within(s2).getByLabelText('Adım'), 'Soğutma');
    // Süresiz adım reddedilir.
    await user.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    expect(await within(dialog).findByText(/2\. adım: süreyi/)).toBeInTheDocument();
    await user.type(within(s2).getByLabelText('Sefer (dk)'), '15');
    // Sıra değişir: Soğutma öne alınır, sonra geri.
    await user.click(within(dialog).getByRole('button', { name: '2. adımı yukarı al' }));
    await user.click(within(dialog).getByRole('button', { name: '1. adımı aşağı al' }));
    expect(within(dialog).getByText('Bir sefer: 1 sa 5 dk')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PUT', '/production/recipes/r-2/steps')).toHaveLength(1));
    expect(api.find('PUT', '/production/recipes/r-2/steps')[0].body).toEqual({
      steps: [
        { name: 'Kaynatma', lineId: null, minutes: 40, setupMinutes: 10 },
        { name: 'Soğutma', lineId: null, minutes: 15, setupMinutes: 0 },
      ],
    });
  });
});

describe('menüden reçete ve rota farkı', () => {
  const emptyRecipes = { canManage: true, canApprove: true, items: [] };

  it('menü ürününden üretim reçetesi oluşturur; malzeme önizlemesi porsiyonla çarpılır', async () => {
    const user = userEvent.setup({ delay: null });
    const { api } = renderApp(`${PATH}&sekme=receteler`, {
      ...signedIn,
      routes: routes(producer(), {
        'GET /production/recipes': emptyRecipes,
        'GET /production/categories': { items: [], canManage: true },
        'GET /production/recipes/from-menu/options': {
          canCreate: true,
          canLink: false,
          menus: [{ id: 'm-1', name: 'Kek dilimi', category: 'Tatlı', lines: [{ productId: 'p-un', productName: 'Un', quantity: 100, unit: 'g' }] }],
          cards: [{ id: 'p-kek', name: 'Hazır kek dilimi', unit: 'adet' }],
        },
        'POST /production/recipes/from-menu': { id: 'r-9', name: 'Hazır kek dilimi', yieldQuantity: 12, linked: false },
        'GET /production/recipes/r-9/versions': { recipe: { id: 'r-9', name: 'Hazır kek dilimi', yieldQuantity: 12, batchMinutes: null, lines: [], steps: [] }, canPropose: true, canApprove: true, items: [] },
      }),
    });
    await user.click(await screen.findByRole('button', { name: 'Menüden oluştur' }));
    const dialog = await screen.findByRole('dialog', { name: 'Menü reçetesinden üretim reçetesi' });
    await user.click(await within(dialog).findByRole('button', { name: 'Oluştur' }));
    expect(await within(dialog).findByText('Menü ürününü seçin.')).toBeInTheDocument();
    await user.click(within(dialog).getByLabelText(/Menü ürünü/));
    await user.click(await screen.findByRole('option', { name: 'Kek dilimi · Tatlı' }));
    await user.click(within(dialog).getByLabelText(/Üretilecek yarı mamul/));
    await user.click(await screen.findByRole('option', { name: 'Hazır kek dilimi (adet)' }));
    const qty = within(dialog).getByLabelText(/Bir seferde porsiyon/);
    await user.clear(qty);
    await user.type(qty, '12');
    expect(within(dialog).getByRole('group', { name: 'Aktarılacak malzemeler' })).toHaveTextContent('Un 1.200 g');
    // Yetki yoksa menüye bağlama kapalı.
    expect(within(dialog).getByRole('switch')).toBeDisabled();
    await user.click(within(dialog).getByRole('button', { name: 'Oluştur' }));
    await waitFor(() => expect(api.find('POST', '/production/recipes/from-menu')).toHaveLength(1));
    expect(api.find('POST', '/production/recipes/from-menu')[0].body).toEqual({ menuRecipeId: 'm-1', stockProductId: 'p-kek', portionsPerBatch: 12, linkMenu: false });
    expect(await screen.findByRole('dialog', { name: 'Hazır kek dilimi: sürümler' })).toBeInTheDocument();
  });

  it('sürüm geçmişinde rota farkı satır satır görünür', async () => {
    const v = {
      id: 'v-2', versionNo: 2, status: 'APPROVED', statusLabel: 'Geçerli', yieldQuantity: 2, batchMinutes: null,
      lines: [], steps: [{ stepNo: 1, name: 'Yoğurma', lineId: null, lineName: null, minutes: 20, setupMinutes: 0, note: null }],
      stepChanges: [
        { kind: 'changed', name: 'Yoğurma', details: ['süre 25 → 20 dk'] },
        { kind: 'removed', name: 'Soğutma', details: ['2. sıradaydı'] },
      ],
      changeNote: 'Rota sadeleşti', submittedByName: 'Ali', submittedAt: '2026-12-20T10:00:00Z', decidedByName: 'Ayşe', decidedAt: '2026-12-20T11:00:00Z', decisionNote: null, submittedByMe: false, canDecide: false,
    };
    renderApp(`${PATH}&sekme=receteler&recete=r-2`, {
      ...signedIn,
      routes: routes(producer(), {
        'GET /production/recipes': emptyRecipes,
        'GET /production/categories': { items: [], canManage: true },
        'GET /production/recipes/r-2/versions': { recipe: { id: 'r-2', name: 'Domates sosu', yieldQuantity: 2, batchMinutes: null, lines: [], steps: v.steps }, canPropose: true, canApprove: true, items: [v] },
      }),
    });
    const diff = await screen.findByRole('list', { name: '2. sürüm rota farkı' });
    const rows = within(diff).getAllByRole('listitem');
    expect(rows[0]).toHaveTextContent('DeğiştiYoğurmasüre 25 → 20 dk');
    expect(rows[1]).toHaveTextContent('SildiSoğutma2. sıradaydı'.replace('Sildi', 'Silindi'));
  });
});

describe('üretim planı', () => {
  const plan = (over: Partial<PlanDetail> = {}): PlanDetail => ({
    plan: { id: 'pl-1', name: 'Hafta 52', businessId: BUSINESS_ID, branch: { id: BRANCH_ID, name: 'Kadıköy' }, warehouse: { id: WH_MAIN, name: 'Ana depo' }, startDate: '2026-12-21', endDate: '2026-12-27', status: 'DRAFT', note: null, lockedByName: null, lockedAt: null, createdByName: 'Ayşe' },
    days: ['2026-12-21', '2026-12-22'],
    items: [{ id: 'it-1', recipeId: 'r-1', recipeName: 'Pizza hamuru', productId: 'p-hamur', lineId: 'ln-1', lineName: 'Hamur hattı', plannedDate: '2026-12-21', quantity: 32, batches: 20, minutes: 600, stepCount: 0, warehouseId: WH_MAIN, workOrder: null }],
    materials: [
      { warehouseId: WH_MAIN, warehouseName: 'Ana depo', productId: 'p-un', productName: 'Un', unit: 'g', required: 20000, available: 3000, shortage: 17000 },
      { warehouseId: WH_MAIN, warehouseName: 'Ana depo', productId: 'p-tuz', productName: 'Tuz', unit: 'g', required: 200, available: 900, shortage: 0 },
    ],
    shortageCount: 1,
    capacity: [
      { lineId: 'ln-1', lineName: 'Hamur hattı', day: '2026-12-21', required: 600, available: 480, load: 125, over: true, unknown: 0 },
      { lineId: 'ln-1', lineName: 'Hamur hattı', day: '2026-12-22', required: 120, available: 480, load: 25, over: false, unknown: 0 },
    ],
    overloaded: 1,
    noLine: 0,
    canEdit: true,
    canLock: true,
    canUnlock: false,
    ...over,
  });

  it('kapasite aşımını ve eksik malzemeyi vurgular; kilitler', async () => {
    const user = userEvent.setup({ delay: null });
    const { api } = renderApp(`${PATH}&sekme=plan&plan=pl-1`, {
      ...signedIn,
      routes: routes(producer(), {
        'GET /production/plans/pl-1': plan(),
        'GET /production/recipes': { canManage: true, canApprove: true, items: [] },
        'GET /production/lines': { items: [] },
        'POST /production/plans/pl-1/lock': plan({ plan: { ...plan().plan, status: 'LOCKED' }, canEdit: false, canLock: false, canUnlock: true }),
      }),
    });
    const cap = await screen.findByRole('table', { name: 'Hat kapasitesi' });
    const overCell = within(cap).getByText('%125').closest('td')!;
    expect(overCell).toHaveAttribute('data-over', 'true');
    expect(within(overCell).getByText('Aşım')).toBeInTheDocument();
    expect(within(cap).getByText('%25').closest('td')).not.toHaveAttribute('data-over');
    expect(within(cap).getAllByText('Aşım')).toHaveLength(1);
    expect(screen.getByText(/1 hat-gün kapasiteyi aşıyor/)).toBeInTheDocument();
    const mats = screen.getByRole('table', { name: 'Plan malzeme ihtiyacı' });
    expect(within(mats).getByText('17.000 g')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Kilitle ve iş emirlerini aç' }));
    const confirm = await screen.findByRole('dialog', { name: 'Plan kilitlensin mi?' });
    await user.click(within(confirm).getByRole('button', { name: 'Kilitle' }));
    await waitFor(() => expect(api.find('POST', '/production/plans/pl-1/lock')).toHaveLength(1));
  });
});

describe('yalnız görme yetkisi', () => {
  it('yazma düğmelerini göstermez', async () => {
    const access = branchManagerAccess();
    renderApp(`${PATH}&emir=wo-1`, {
      ...signedIn,
      routes: routes(access, {
        'GET /production/work-orders': orderList({ canCreate: false }),
        'GET /production/work-orders/wo-1': detail({ actions: [], canForce: false }),
      }),
    });
    const dialog = await screen.findByRole('dialog', { name: 'İş emri #12' });
    await within(dialog).findByRole('list', { name: 'İş emri olayları' });
    for (const name of ['Üretim kaydet', 'Durdur', 'Tamamla', 'Geri al', 'Başlat', 'İptal et']) expect(within(dialog).queryByRole('button', { name })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Yeni iş emri' })).toBeNull();
  });

  it('planı düzenleme ve kilitleme düğmeleri yok', async () => {
    renderApp(`${PATH}&sekme=plan&plan=pl-1`, {
      ...signedIn,
      routes: routes(branchManagerAccess(), {
        'GET /production/plans/pl-1': {
          plan: { id: 'pl-1', name: 'Hafta 52', businessId: BUSINESS_ID, branch: { id: BRANCH_ID, name: 'Kadıköy' }, warehouse: { id: WH_MAIN, name: 'Ana depo' }, startDate: '2026-12-21', endDate: '2026-12-27', status: 'LOCKED', note: null, lockedByName: 'Mehmet', lockedAt: '2026-12-20T10:00:00Z', createdByName: 'Ayşe' },
          days: ['2026-12-21'],
          items: [],
          materials: [],
          shortageCount: 0,
          capacity: [],
          overloaded: 0,
          noLine: 0,
          canEdit: false,
          canLock: false,
          canUnlock: false,
        },
      }),
    });
    expect(await screen.findByText('Bu planı düzenleme yetkiniz yok.')).toBeInTheDocument();
    for (const name of ['Planı düzenle', 'Kilitle ve iş emirlerini aç', 'Kilidi aç', 'Kalemleri düzenle']) expect(screen.queryByRole('button', { name })).toBeNull();
  });
});

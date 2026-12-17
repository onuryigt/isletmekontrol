import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { MyAccess, PosDayCloseGroup, PosMappingList, PosOverview, PosSource } from '../../api/types';
import { ago, fmtSignedTl, minutesText, parseTl, sourceHealth, unmappedText, unmappedTotal } from '../../lib/posHub';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, ownerAccess, reply, signedInRoutes, staffAccess } from '../../test/fakeApi';
import { renderApp } from '../../test/render';
import { navFor } from './PanelLayout';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };

function hubAccess(): MyAccess {
  const a = ownerAccess();
  return { ...a, permissions: { ...a.permissions, POS_HUB_MANAGE: 'ACCOUNT' } };
}

const source = (over: Partial<PosSource> = {}): PosSource => ({
  id: 'src-k',
  name: 'Kardo Kadıköy',
  kind: 'PULL',
  adapter: 'kardo',
  adapterLabel: 'Kardo',
  businessId: BUSINESS_ID,
  businessName: 'Yılmaz Kafe',
  branchId: BRANCH_ID,
  branchName: 'Kadıköy',
  salesCount: 42,
  lastDataAt: new Date(Date.now() - 10 * 60_000).toISOString(),
  staleAfterMinutes: 180,
  stale: false,
  reconcileToleranceTl: 1,
  sync: {
    everyMinutes: 15,
    paused: false,
    nextAt: null,
    lastAt: new Date(Date.now() - 5 * 60_000).toISOString(),
    lastOkAt: new Date(Date.now() - 5 * 60_000).toISOString(),
    lastError: null,
    failures: 0,
    lastRun: { at: new Date(Date.now() - 5 * 60_000).toISOString(), ok: true, created: 3, updated: 1, dayCloses: 0, requests: 4, done: true },
    config: { baseUrl: 'https://api.kardoapp.com', restaurantId: null, startFrom: null, maxDetailsPerRun: 150 },
    secretHint: '…a1b2',
  },
  unmapped: {},
  uncategorizedItems30d: 0,
  ...over,
});

const overview = (sources: PosSource[]): PosOverview => ({
  adapters: [{ key: 'kardo', label: 'Kardo', note: 'Kardo API ücretli bir ek pakettir.' }],
  sources,
});

const mappings: PosMappingList = {
  source: { id: 'src-k', name: 'Kardo Kadıköy', kind: 'PULL', businessId: BUSINESS_ID, branchId: BRANCH_ID, branchName: 'Kadıköy' },
  categories: [{ id: 'cat-1', name: 'Sıcak içecek' }],
  members: [{ id: 'm1', name: 'Ayşe Demir' }],
  paymentMethods: [
    { key: 'CASH', label: 'Nakit' },
    { key: 'CARD', label: 'Kart' },
  ],
  items: [
    {
      id: 'map-staff', kind: 'STAFF', kindLabel: 'Garson', externalKey: 'ayse', externalLabel: 'Ayşe', seenCount: 12, lastSeenAt: null, ignored: false, auto: false, mapped: false,
      categoryId: null, taxRate: null, paymentMethod: null, membershipId: null, memberDisabled: false, target: { id: null, label: null }, suggestion: { id: 'm1', name: 'Ayşe Demir' },
    },
    {
      id: 'map-cat', kind: 'CATEGORY', kindLabel: 'Kategori', externalKey: 'kahveler', externalLabel: 'Kahveler', seenCount: 30, lastSeenAt: null, ignored: false, auto: false, mapped: false,
      categoryId: null, taxRate: null, paymentMethod: null, membershipId: null, memberDisabled: false, target: { id: null, label: null }, suggestion: null,
    },
  ],
};

describe('kasa merkezi yardımcıları', () => {
  it('durum, süre, tutar ve eşleme özetleri', () => {
    expect(sourceHealth(source())).toEqual({ status: 'ahead', label: 'Güncel' });
    expect(sourceHealth(source({ stale: true }))).toEqual({ status: 'behind', label: 'Veri gecikiyor' });
    expect(sourceHealth(source({ sync: { ...source().sync!, failures: 2, lastError: 'Anahtar geçersiz' } })).status).toBe('critical');
    expect(sourceHealth(source({ sync: { ...source().sync!, paused: true }, stale: true })).label).toBe('Durduruldu');
    expect(sourceHealth(source({ kind: 'API', sync: null, lastDataAt: null })).label).toBe('Henüz veri yok');
    expect(minutesText(15)).toBe('15 dakika');
    expect(minutesText(90)).toBe('1,5 saat');
    expect(minutesText(2880)).toBe('2 gün');
    expect(ago(new Date(Date.now() - 3 * 3600_000).toISOString())).toBe('3 sa önce');
    expect(ago(null)).toBe('hiç');
    expect(parseTl('1.234,56')).toBe(1234.56);
    expect(parseTl('12.5')).toBe(12.5);
    expect(parseTl('12 TL')).toBe(12);
    expect(parseTl('abc')).toBeNull();
    expect(parseTl('')).toBeNull();
    expect(fmtSignedTl(-3.5)).toMatch(/^-.*3,50/);
    expect(fmtSignedTl(12)).toMatch(/^\+.*12,00/);
    const s = source({ unmapped: { STAFF: 2, PRODUCT: 5 } });
    expect(unmappedTotal(s)).toBe(7);
    expect(unmappedText(s)).toBe('5 ürün, 2 garson');
  });

  it('menü: yetkisi olana görünür, modül kapalıysa kilitli', () => {
    const labels = (a: MyAccess) => navFor(a).groups.flatMap((g) => g.items.map((i) => i.label));
    expect(labels(hubAccess())).toContain('Kasa bağlantı merkezi');
    expect(labels(ownerAccess())).not.toContain('Kasa bağlantı merkezi');
    expect(labels(staffAccess())).not.toContain('Kasa bağlantı merkezi');
    const off = { ...ownerAccess(), modules: { POS_HUB: false } } as MyAccess;
    expect(navFor(off).locked.map((l) => l.module)).toContain('POS_HUB');
  });
});

describe('kasa bağlantı merkezi ekranı', () => {
  it('kaynak durumu, şimdi çek ve eşlemeye geçiş', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/kasa-merkezi', {
      ...signedIn,
      routes: {
        ...signedInRoutes(hubAccess()),
        'GET /pos-hub': overview([source({ unmapped: { STAFF: 1, CATEGORY: 1 } }), source({ id: 'src-f', name: 'Merkez dosya', kind: 'FILE', adapter: null, adapterLabel: null, sync: null, stale: true })]),
        'POST /pos-hub/sources/src-k/sync': { sourceId: 'src-k', status: 'OK', created: 5, updated: 0, done: true },
        'GET /pos-hub/sources/src-k/mappings': mappings,
        'PATCH /pos-hub/sources/src-k/mappings/map-staff': { ok: true },
      },
    });
    const card = await screen.findByTestId('pos-source-src-k');
    expect(screen.getByRole('heading', { name: 'Kasa bağlantı merkezi' })).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Kardo Kadıköy' })).getByText('Güncel')).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Merkez dosya' })).getByText('Veri gecikiyor')).toBeInTheDocument();
    expect(within(card).getByText(/1 kategori, 1 garson/)).toBeInTheDocument();
    // Dosya kaynağında çekme düğmesi yok.
    expect(within(screen.getByTestId('pos-source-src-f')).queryByRole('button', { name: 'Şimdi çek' })).toBeNull();

    await user.click(within(card).getByRole('button', { name: 'Şimdi çek' }));
    expect(await within(card).findByText(/5 yeni, 0 güncellenen fiş alındı/)).toBeInTheDocument();
    expect(api.find('POST', '/pos-hub/sources/src-k/sync')).toHaveLength(1);

    await user.click(within(card).getByRole('button', { name: 'Eşle' }));
    const row = await screen.findByTestId('mapping-map-staff');
    expect(api.find('GET', '/pos-hub/sources/src-k/mappings')[0].query.get('unmapped')).toBe('1');
    await user.click(within(row).getByRole('button', { name: 'Ayşe Demir olarak eşle' }));
    await waitFor(() => expect(api.find('PATCH', '/pos-hub/sources/src-k/mappings/map-staff')).toHaveLength(1));
    expect(api.find('PATCH', '/pos-hub/sources/src-k/mappings/map-staff')[0].body).toEqual({ membershipId: 'm1' });
  });

  it('kasa bağlama: dene ve bağla; anahtar istek gövdesinde gider', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/kasa-merkezi', {
      ...signedIn,
      routes: {
        ...signedInRoutes(hubAccess()),
        'GET /pos-hub': overview([]),
        'POST /pos-hub/connections/test': { message: 'Bağlantı çalışıyor.', branches: null, requests: 1 },
        'POST /pos-hub/connections': (r: { body: unknown }) => reply(201, { id: 'new', ...(r.body as object) }),
      },
    });
    await screen.findByText('Henüz bağlı kasa yok');
    await user.click(screen.getAllByRole('button', { name: 'Kasa bağla' })[0]);
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/ücretli bir ek pakettir/)).toBeInTheDocument();
    const connect = within(dialog).getByRole('button', { name: 'Bağla' });
    expect(connect).toBeDisabled();
    await user.type(within(dialog).getByLabelText('API anahtarı'), 'kd_live_0123456789abcdef');
    await user.click(within(dialog).getByRole('button', { name: 'Bağlantıyı dene' }));
    expect(await within(dialog).findByText('Bağlantı çalışıyor.')).toBeInTheDocument();
    const tested = api.find('POST', '/pos-hub/connections/test')[0].body;
    expect(tested).toMatchObject({ businessId: BUSINESS_ID, branchId: BRANCH_ID, adapter: 'kardo', secret: { apiKey: 'kd_live_0123456789abcdef' } });
    await user.click(connect);
    await waitFor(() => expect(api.find('POST', '/pos-hub/connections')).toHaveLength(1));
    expect(api.find('POST', '/pos-hub/connections')[0].body).toMatchObject({ name: 'Kardo · Kadıköy', syncEveryMinutes: 15 });
  });

  it('gün sonu mutabakatı: tutmayan gün ve elle Z girişi', async () => {
    const user = userEvent.setup();
    const group: PosDayCloseGroup = {
      branchId: BRANCH_ID, branchName: 'Kadıköy', businessDate: '2026-12-10', sourceId: null, sourceName: null, zTotal: 1000, zReceipts: 40, ourTotal: 950, ourReceipts: 38,
      diff: -50, status: 'MISMATCH', toleranceTl: 1,
      closes: [{ id: 'z1', zNo: '0042', total: 1000, receiptCount: 40, cashTotal: null, cardTotal: null, origin: 'PUSH', note: null, enteredByName: null, createdAt: '2026-12-11T01:00:00Z' }],
    };
    const { api } = renderApp('/panel/kasa-merkezi?sekme=mutabakat&gun=2026-12-10', {
      ...signedIn,
      routes: {
        ...signedInRoutes(hubAccess()),
        'GET /pos-hub': overview([source()]),
        'GET /pos-hub/day-closes': { groups: [group] },
        'GET /pos-hub/flagged': {
          items: [{ id: 's1', receiptNo: 'A-17', soldAt: '2026-12-10T12:00:00Z', branchId: BRANCH_ID, branchName: 'Kadıköy', sourceName: 'Kardo Kadıköy', staffName: 'Ayşe', total: 100, paid: 90, lines: 100, discount: 0, issues: [{ code: 'PAYMENTS', label: 'Ödemeler fiş toplamını tutmuyor' }] }],
          truncated: false,
        },
        'POST /pos-hub/day-closes': { id: 'z2', zTotal: 950, ourTotal: 950, ourReceipts: 38, diff: 0, status: 'OK' },
      },
    });
    const row = await screen.findByTestId(`z-2026-12-10-${BRANCH_ID}`);
    expect(within(row).getByText('Tutmuyor')).toBeInTheDocument();
    expect(screen.getByText('1 gün tutmuyor')).toBeInTheDocument();
    expect(api.find('GET', '/pos-hub/day-closes')[0].query.get('from')).toBe('2026-12-10');
    expect(await screen.findByText('Ödemeler fiş toplamını tutmuyor')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Z raporu gir' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText('Z toplamı (TL)'), '950,00');
    await user.click(within(dialog).getByRole('button', { name: 'Kaydet ve karşılaştır' }));
    expect(await within(dialog).findByText(/Tutuyor/)).toBeInTheDocument();
    expect(api.find('POST', '/pos-hub/day-closes')[0].body).toMatchObject({ branchId: BRANCH_ID, businessDate: '2026-12-10', total: 950, sourceId: null });
  });

  it('yetkisi olmayan ekrana giremez', async () => {
    renderApp('/panel/kasa-merkezi', { ...signedIn, routes: { ...signedInRoutes(ownerAccess()), 'GET /pos-hub': overview([]) } });
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Kasa bağlantı merkezi' })).toBeNull());
  });
});

it('GoPOS geçmişinde ilk gün kontrolü gerekir, şube değişince onay sıfırlanır', async () => {
  const user = userEvent.setup();
  const { api } = renderApp('/panel/kasa-merkezi', { ...signedIn, routes: {
    ...signedInRoutes(hubAccess()),
    'GET /pos-hub': {sources:[],adapters:[{key:'GOPOS',label:'GoPOS',note:'Geçmiş aktarımı'}]},
    'POST /pos-hub/connections/test': {message:'İlk gün doğrulandı',branches:null},
  }});
  await screen.findByText('Henüz bağlı kasa yok');
  await user.click(screen.getAllByRole('button',{name:'Kasa bağla'})[0]);
  const d = within(await screen.findByRole('dialog'));
  const submit = d.getByText('Aktarımı başlat');
  await user.type(d.getByLabelText('GoPOS şube kimliği (storeGoId)'),'branch1');
  await user.type(d.getByLabelText('İlk gün'),'2025-01-01');
  await user.type(d.getByLabelText('Son gün'),'2025-01-02');
  await user.type(d.getByLabelText('API anahtarı'),'demo_key_for_tests');
  expect(submit).toBeDisabled();
  await user.click(d.getByText('Bağlantıyı dene'));
  await d.findByText('İlk gün doğrulandı');
  expect(submit).toBeEnabled();
  expect(api.find('POST','/pos-hub/connections/test')[0].body).toMatchObject({adapter:'GOPOS',config:{storeGoId:'branch1',startDate:'2025-01-01',endDate:'2025-01-02'}});
  await user.type(d.getByLabelText('GoPOS şube kimliği (storeGoId)'),'2');
  expect(submit).toBeDisabled();
});

it('kurulum merkezinden GoPOS ve seçilen şubeyi getirir, kendiliğinden bağlantı denemez', async () => {
  const { api } = renderApp('/panel/kasa-merkezi?sube='+BRANCH_ID+'&aktar=gopos', { ...signedIn, routes: {
    ...signedInRoutes(hubAccess()),
    'GET /pos-hub': {...overview([]),adapters:[...overview([]).adapters,{key:'GOPOS',label:'GoPOS',note:'Geçmiş aktarımı'}]},
  }});
  const dialog=within(await screen.findByRole('dialog'));
  expect(dialog.getByLabelText('GoPOS şube kimliği (storeGoId)')).toHaveValue('');
  expect(dialog.getByRole('combobox',{name:'Şube'})).toHaveTextContent('Kadıköy');
  expect(api.find('POST','/pos-hub/connections/test')).toHaveLength(0);
});

/**
 * Ürün satışlarında maliyet ve kâr: isteğe bağlı kutu, bilinmeyen tutarlar,
 * hesap ve süzgeç değişimi, yetki, para birimi, hata ve dosya istekleri.
 * Yanıtların biçimi ve tutarları gerçek sunucudan alınmıştır.
 */
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { SalesReport } from '../../../lib/salesReports';
import { ACCOUNT_ID, accountSummary, BRANCH_ID, business, BUSINESS_ID, type FakeRequest, gate, ownerAccess, reply, type Route, signedInRoutes, user } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';

const PATH = '/panel/satis-raporlari/sell-counts';
const API = '/sales-reports/sell-counts';
const RANGE = 'from=2026-11-01&to=2026-11-30';
const EURO_BUSINESS = '66666666-6666-4666-8666-666666666666';
const OTHER_ACCOUNT = '77777777-7777-4777-8777-777777777777';
const entry = { slug: 'sell-counts', title: 'Satış sayıları', group: 'Ürün', description: '', filters: ['range', 'channel', 'cost', 'groupBy'] };
const money = (key: string, label: string) => ({ key, label, kind: 'money' as const });
const base = [{ key: 'label', label: 'Ürün', kind: 'text' as const }, money('revenue', 'Tutar')];
const costColumns = [
  money('unitCost', 'Ortalama adet maliyeti'), money('cost', 'Toplam maliyet'), money('treatCost', 'Bunun ikramı'), money('costBase', 'Maliyeti bilinen satış (KDV hariç)'), money('grossProfit', 'Brüt kâr'),
  { key: 'margin', label: 'Kâr marjı', kind: 'percent' as const }, { key: 'coverage', label: 'Maliyeti bilinen kalem', kind: 'text' as const }, { key: 'costStatus', label: 'Maliyet durumu', kind: 'text' as const },
];
const unknown = { unitCost: null, cost: null, treatCost: null, costBase: null, grossProfit: null, margin: null };
const latte = { label: 'Latte', revenue: 100_700, unitCost: 3_059, cost: 33_645, treatCost: 3_037, costBase: 91_545, grossProfit: 57_900, margin: 63.2, coverage: '5/5', costStatus: 'Tam', _costState: 'FULL' };
const cheesecake = { label: 'Cheesecake', revenue: 83_200, ...unknown, coverage: '0/2', costStatus: 'Reçete yok', _costState: 'NONE', _recipe: '/panel/stok/receteler?ara=Cheesecake' };
const limonata = { label: 'Limonata', revenue: 18_000, unitCost: 411, cost: 822, treatCost: 0, costBase: 10_909, grossProfit: 10_087, margin: 92.5, coverage: '1/2', costStatus: 'KDV oranı yok', _costState: 'PARTIAL' };
const info: NonNullable<SalesReport['costInfo']> = {
  state: 'OK', text: 'Tahmini maliyet: satış günündeki son alış fiyatı ve bugünkü reçete. Maliyeti bilinen kalem 6/9.', coveredLines: 6, totalLines: 9, uncoveredRevenue: 89_200, missingCount: 24,
  missing: [
    { reason: 'NO_RECIPE', businessId: BUSINESS_ID, productKey: 'n:cheesecake', name: 'Cheesecake', revenue: 83_200, ingredients: [], link: '/panel/stok/receteler?ara=Cheesecake' },
    { reason: 'NO_PRICE', businessId: EURO_BUSINESS, productKey: 'n:süt & bal', name: 'Süt & bal', revenue: 0, ingredients: ['Süt', 'Un'], link: '/panel/stok/receteler?ara=x' },
    { reason: 'NO_TAX_RATE', businessId: BUSINESS_ID, productKey: 'n:limonata', name: 'Limonata', revenue: 6_000, ingredients: [], link: null },
  ],
};
const full = { ...info, coveredLines: 6, totalLines: 6, uncoveredRevenue: 0, missingCount: 0, missing: [], text: 'Maliyeti bilinen kalem 6/6.' };
const NO_PERMISSION = 'Maliyet sütunları gösterilmedi: raporun bütün şubelerinde stok değerini görme yetkisi gerekir.';

const plain = (over: Partial<SalesReport> = {}) => ({
  ...entry, paged: false, limit: 100, offset: 0, branchCount: 1, generatedAt: '2026-12-01T09:00:00Z', currency: 'TRY',
  columns: base, rows: [{ label: 'Latte', revenue: 100_700 }, { label: 'Cheesecake', revenue: 83_200 }], totals: { revenue: 183_900 }, cards: [], ...over,
});
const costed = (over: Partial<SalesReport> = {}) => plain({
  columns: [...base, ...costColumns], rows: [latte, cheesecake, limonata],
  totals: { revenue: 201_900, unitCost: null, cost: 34_467, treatCost: 3_037, costBase: 102_454, grossProfit: 67_987, margin: 66.4, coverage: '6/9', costStatus: null },
  cards: [{ key: 'cost', label: 'Toplam maliyet', value: 34_467, kind: 'money' }, { key: 'grossProfit', label: 'Brüt kâr', value: 67_987, kind: 'money' }],
  costInfo: info, ...over,
});
const answer = (yes: Route = costed(), no: Route = plain()) => (req: FakeRequest) => {
  const route = req.query.get('cost') === 'yes' ? yes : no;
  return typeof route === 'function' ? route(req) : route;
};

function open(search: string, report: Route, more: Record<string, Route> = {}) {
  return renderApp(`${PATH}?${search}`, {
    token: 'oturum', accountId: ACCOUNT_ID,
    routes: {
      ...signedInRoutes(ownerAccess()),
      'GET /businesses': [business, { ...business, id: EURO_BUSINESS, name: 'Berlin Kafe', currency: 'EUR' }],
      'GET /sales-reports': [entry],
      'GET /sales-reports/options': { categories: [], platforms: [], methods: [], staff: [], channels: [], devices: [], tables: [], groups: [] },
      [`GET ${API}`]: report,
      ...more,
    },
  });
}
const COST = `${RANGE}&businessId=${BUSINESS_ID}&cost=yes`;
const table = () => screen.findByRole('table', { name: 'Satış sayıları' });
const line = async (name: string) => within(within(await table()).getByRole('cell', { name }).closest('tr')!).getAllByRole('cell').map((x) => x.textContent);
const box = () => screen.findByRole('checkbox', { name: 'Maliyet ve kâr' });
const last = (api: ReturnType<typeof open>['api']) => api.find('GET', API).at(-1)!.query;

afterEach(() => vi.unstubAllGlobals());

describe('ürün satışlarında maliyet ve kâr', () => {
  it('kapalı açılır; kutu maliyeti adrese ve isteğe yazar, kapatınca tutarlar gider', async () => {
    const { api } = open(RANGE, answer());
    await table();
    expect(await box()).not.toBeChecked();
    expect(last(api).has('cost')).toBe(false);
    expect(screen.queryByText('Brüt kâr')).toBeNull();
    expect(screen.queryByText('Maliyet bilgisi bu raporda sunulmuyor.')).toBeNull();

    await userEvent.click(await box());
    expect((await screen.findAllByText('Brüt kâr')).length).toBeGreaterThan(0);
    expect(last(api).get('cost')).toBe('yes');
    expect(screen.getByTestId('location').dataset.search).toContain('cost=yes');

    await userEvent.click(await box());
    await waitFor(() => expect(screen.queryByText('Brüt kâr')).toBeNull());
    expect(screen.queryByText(/₺679,87/)).toBeNull();
    expect(last(api).has('cost')).toBe(false);
  });

  it('sunucu süzgeci bildirmiyorsa kutu yok; başka raporun adresindeki maliyet isteğe geçmez', async () => {
    const other = { ...entry, slug: 'items', title: 'Kalem dökümü' };
    const { api } = renderApp(`/panel/satis-raporlari/items?${RANGE}&cost=yes`, {
      token: 'oturum', accountId: ACCOUNT_ID,
      routes: { ...signedInRoutes(ownerAccess()), 'GET /sales-reports': [{ ...other, filters: ['range'] }], 'GET /sales-reports/items': plain({ ...other }) },
    });
    await screen.findByRole('table', { name: 'Kalem dökümü' });
    expect(api.find('GET', '/sales-reports/items')[0].query.has('cost')).toBe(false);
    expect(screen.queryByRole('checkbox', { name: 'Maliyet ve kâr' })).toBeNull();
    expect(screen.queryByText('Maliyet bilgisi bu raporda sunulmuyor.')).toBeNull();
  });

  it('bilinmeyen maliyet çizgiyle yazılır, sıfır olmaz; toplamın eksik olduğu uyarıda söylenir', async () => {
    open(COST, answer());
    expect(await line('Latte')).toEqual(['Latte', '₺1.007,00', '₺30,59', '₺336,45', '₺30,37', '₺915,45', '₺579,00', '%63,2', '5/5', 'Tam']);
    expect(await line('Cheesecake')).toEqual(['Cheesecake', '₺832,00', '–', '–', '–', '–', '–', '–', '0/2', 'Reçete yok']);
    expect((await line('Limonata')).slice(-2)).toEqual(['1/2', 'KDV oranı yok']);
    expect((await line('Toplam')).slice(-6)).toEqual(['₺30,37', '₺1.024,54', '₺679,87', '%66,4', '6/9', '–']);
    const note = screen.getByText('Kâr hesabına yalnızca maliyeti bilinen satışlar girer.', { exact: false }).closest('[role=status]')!;
    expect(note).toHaveClass('MuiAlert-colorWarning');
    expect(note).toHaveTextContent('Maliyeti bilinen kalem 6/9.');
    expect(note).toHaveTextContent('Hesap dışı ciro ₺892,00');
  });

  it('eksik kalemin cirosu iadeyle sıfırlansa da toplam tam görünmez', async () => {
    open(COST, answer(costed({ costInfo: { ...info, uncoveredRevenue: 0 } })));
    const note = (await screen.findByText(/Kâr hesabına yalnızca/)).closest('[role=status]')!;
    expect(note).toHaveClass('MuiAlert-colorWarning');
    expect(note).not.toHaveTextContent('Hesap dışı ciro');
  });

  it('bütün maliyetler biliniyorsa uyarı ve eksik listesi yoktur; gerçek sıfır ve zarar olduğu gibi yazılır', async () => {
    const zero = { label: 'İade ürün', revenue: -5_000, unitCost: null, cost: 0, treatCost: 0, costBase: -4_545, grossProfit: -4_545, margin: null, coverage: '1/1', costStatus: 'Tam', _costState: 'FULL' };
    const loss = { ...latte, label: 'Zararına', cost: 3_108, costBase: 364, grossProfit: -2_744, margin: -753.8 };
    open(COST, answer(costed({ rows: [zero, loss], costInfo: full })));
    expect((await line('İade ürün')).slice(2, 8)).toEqual(['–', '₺0,00', '₺0,00', '-₺45,45', '-₺45,45', '–']);
    expect((await line('Zararına')).slice(6, 8)).toEqual(['-₺27,44', '%-753,8']);
    expect(screen.getByText('Maliyeti bilinen kalem 6/6.').closest('[role=status]')).toHaveClass('MuiAlert-colorInfo');
    expect(screen.queryByText(/Kâr hesabına yalnızca/)).toBeNull();
    expect(screen.queryByText(/Eksik ürünleri incele/)).toBeNull();
  });

  it('kayıt yokken maliyet, kâr ve marj sıfır değil çizgidir', async () => {
    const cards = [{ key: 'cost', label: 'Toplam maliyet', value: null, kind: 'money' as const }, { key: 'grossProfit', label: 'Brüt kâr', value: null, kind: 'money' as const }, { key: 'margin', label: 'Kâr marjı', value: null, kind: 'percent' as const }];
    open(COST, answer(costed({ rows: [], cards, costInfo: { ...full, coveredLines: 0, totalLines: 0, text: 'Maliyeti bilinen kalem 0/0.' } })));
    expect(await screen.findByText('Bu süzgeçlerle kayıt yok')).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Özet' })).toHaveTextContent('Toplam maliyet–Brüt kâr–Kâr marjı–');
    for (const name of ['CSV', 'Excel', 'Arka planda hazırla', 'Yazdır / PDF']) expect(screen.getByRole('button', { name })).toBeDisabled();
  });

  it('eksik ürünler nedeniyle listelenir; reçete bağlantısı ürünün kendi işletmesini açar', async () => {
    open(COST, answer());
    await userEvent.click(await screen.findByText('Eksik ürünleri incele (3/24)'));
    const items = screen.getAllByRole('listitem').filter((x) => /Hesap dışı ciro/.test(x.textContent ?? ''));
    await waitFor(() => expect(items[1]).toHaveTextContent('Süt & bal · Berlin Kafe'));
    expect(items[0]).toHaveTextContent('Cheesecake · Yılmaz Kafe');
    expect(items[0]).toHaveTextContent('Reçete yok');
    expect(items[0]).toHaveTextContent('₺832,00');
    expect(items[1]).toHaveTextContent('Fiyatı olmayan malzeme var · Süt, Un');
    const link = new URL(within(items[1]).getByRole('link', { name: 'Reçeteye git' }).getAttribute('href')!, 'http://test.local');
    expect(link.pathname).toBe('/panel/stok/receteler');
    expect(Object.fromEntries(link.searchParams)).toEqual({ isletme: EURO_BUSINESS, ara: 'Süt & bal' });
    // KDV eksiği reçeteden giderilemez.
    expect(items[2]).toHaveTextContent('KDV oranı yok');
    expect(within(items[2]).queryByRole('link')).toBeNull();
  });

  it('avro işletmenin maliyeti, kârı ve hesap dışı cirosu avroyla yazılır', async () => {
    open(COST, answer(costed({ currency: 'EUR' })));
    expect((await line('Latte'))[6]).toBe('€579,00');
    expect(screen.getByText(/Kâr hesabına yalnızca/)).toHaveTextContent('Hesap dışı ciro €892,00');
    expect(document.querySelector('#sales-report-print')).not.toHaveTextContent('₺');
  });

  it.each([
    ['NO_PERMISSION', NO_PERMISSION],
    ['STOCK_OFF', 'Maliyet için stok modülü açık olmalıdır.'],
    ['MIXED_CURRENCY', 'Şubelerin para birimi farklı. Maliyet ve kârı görmek için tek işletme seçin.'],
  ] as const)('%s: nedeni yazar, satış raporu maliyetsiz açık kalır', async (state, text) => {
    open(COST, answer(plain({ costInfo: { state, text, coveredLines: 0, totalLines: 0, uncoveredRevenue: 0, missingCount: 0, missing: [] } })));
    expect((await screen.findByText(text)).closest('[role=status]')).toHaveClass('MuiAlert-colorInfo');
    expect(await line('Latte')).toEqual(['Latte', '₺1.007,00']);
    expect(screen.queryByText(/Kâr hesabına yalnızca|Eksik ürünleri/)).toBeNull();
  });

  it('maliyeti bilmeyen eski sunucuda bilgi olmadığı söylenir', async () => {
    open(COST, plain());
    expect(await screen.findByText('Maliyet bilgisi bu raporda sunulmuyor.')).toBeInTheDocument();
    expect(await line('Cheesecake')).toEqual(['Cheesecake', '₺832,00']);
  });

  it('sayfa açıkken yetki alınırsa yenileyince maliyet kalkar, geri verilince gelir', async () => {
    let allowed = true;
    const denied = plain({ costInfo: { ...full, state: 'NO_PERMISSION', text: NO_PERMISSION } });
    open(COST, answer(() => (allowed ? costed() : denied)));
    await line('Latte');
    allowed = false;
    await userEvent.click(screen.getByRole('button', { name: /Raporu yenile/ }));
    expect(await screen.findByText(NO_PERMISSION)).toBeInTheDocument();
    expect(screen.queryByText(/Brüt kâr|₺579,00|₺679,87/)).toBeNull();
    allowed = true;
    await userEvent.click(screen.getByRole('button', { name: /Raporu yenile/ }));
    await waitFor(async () => expect((await line('Latte'))[6]).toBe('₺579,00'));
    expect(screen.queryByText(NO_PERMISSION)).toBeNull();
  });

  it('maliyet kapatılıp yeniden açılınca saklanan eski kâr gösterilmez, yeni yanıt beklenir', async () => {
    const next = gate(plain({ costInfo: { ...full, state: 'NO_PERMISSION', text: NO_PERMISSION } }));
    let asked = 0;
    open(COST, answer(() => (asked++ ? next.route() : costed())));
    await line('Latte');
    await userEvent.click(await box());
    await waitFor(() => expect(screen.queryByText('₺579,00')).toBeNull());
    await table();
    await userEvent.click(await box());
    await waitFor(() => expect(asked).toBe(2));
    expect(screen.queryByText(/₺579,00|₺679,87|Brüt kâr/)).toBeNull();
    expect(screen.getByRole('button', { name: 'CSV' })).toBeDisabled();
    await act(async () => next.open());
    expect(await screen.findByText(NO_PERMISSION)).toBeInTheDocument();
  });

  it('kırılım değişirken önceki kâr ekranda kalmaz, dosya düğmeleri kapanır', async () => {
    const next = gate(costed({ rows: [{ ...latte, label: 'Kahve', grossProfit: 11_111 }] }));
    open(COST, answer((req: FakeRequest) => (req.query.get('groupBy') === 'category' ? next.route() : costed())));
    await line('Latte');
    await userEvent.click(screen.getByRole('combobox', { name: 'Kırılım' }));
    await userEvent.click(screen.getByRole('option', { name: 'Kategoriye göre' }));
    await waitFor(() => expect(screen.queryByText('₺579,00')).toBeNull());
    expect(screen.queryByRole('table', { name: 'Satış sayıları' })).toBeNull();
    expect(screen.queryByText(/Kâr hesabına yalnızca/)).toBeNull();
    for (const name of ['CSV', 'Excel', 'Arka planda hazırla', 'Yazdır / PDF']) expect(screen.getByRole('button', { name })).toBeDisabled();
    await act(async () => next.open());
    expect((await line('Kahve'))[6]).toBe('₺111,11');
  });

  it('yenileme hata verirse eski kâr gösterilmez; tekrar deneyince döner', async () => {
    let fail = false;
    open(COST, answer(() => (fail ? reply(500, { message: 'Beklenmeyen hata' }) : costed())));
    await line('Latte');
    fail = true;
    await userEvent.click(screen.getByRole('button', { name: /Raporu yenile/ }));
    expect(await screen.findByText('Beklenmeyen hata')).toBeInTheDocument();
    expect(screen.queryByText(/₺579,00|₺679,87/)).toBeNull();
    expect(screen.getByRole('button', { name: 'CSV' })).toBeDisabled();
    fail = false;
    await userEvent.click(screen.getByRole('button', { name: 'Tekrar dene' }));
    expect((await line('Latte'))[6]).toBe('₺579,00');
  });

  it('CSV, Excel ve arka plan dosyası ekrandaki süzgeç ve maliyetle istenir; maliyet kapalıysa istenmez', async () => {
    const { api } = open(`${COST}&branchId=${BRANCH_ID}`, answer(), { [`GET ${API}/export`]: 'dosya', 'POST /report-files': { id: 'd1' } });
    await line('Latte');
    const wanted = { from: '2026-11-01', to: '2026-11-30', businessId: BUSINESS_ID, branchId: BRANCH_ID };
    for (const [i, [name, format]] of ([['CSV', 'csv'], ['Excel', 'xlsx']] as const).entries()) {
      await waitFor(() => expect(screen.getByRole('button', { name })).toBeEnabled());
      await userEvent.click(screen.getByRole('button', { name }));
      await waitFor(() => expect(api.find('GET', `${API}/export`)).toHaveLength(i + 1));
      expect(Object.fromEntries(api.find('GET', `${API}/export`)[i].query)).toEqual({ ...wanted, cost: 'yes', format });
    }
    await userEvent.click(screen.getByRole('button', { name: 'Arka planda hazırla' }));
    await userEvent.click(screen.getByRole('menuitem', { name: 'CSV dosyası hazırla' }));
    await waitFor(() => expect(api.find('POST', '/report-files')).toHaveLength(1));
    expect(api.find('POST', '/report-files')[0].body).toEqual({ slug: 'sell-counts', format: 'csv', params: { ...wanted, cost: 'yes' } });

    await userEvent.click(await box());
    await waitFor(() => expect(screen.queryByText('Brüt kâr')).toBeNull());
    await waitFor(() => expect(screen.getByRole('button', { name: 'CSV' })).toBeEnabled());
    await userEvent.click(screen.getByRole('button', { name: 'CSV' }));
    await waitFor(() => expect(api.find('GET', `${API}/export`)).toHaveLength(3));
    expect(api.find('GET', `${API}/export`)[2].query.has('cost')).toBe(false);
  });

  it('hesap değişince önceki hesabın kârı da geç gelen dosyası da görünmez', async () => {
    const access = ownerAccess();
    const other = { ...access, account: { ...access.account, id: OTHER_ACCOUNT, name: 'Börek Evi' } };
    const mine = (req: FakeRequest) => (req.headers['X-Account-Id'] ?? req.headers['x-account-id']) !== OTHER_ACCOUNT;
    const file = gate('eski hesabın dosyası');
    const saved = vi.fn(() => 'blob:x');
    vi.stubGlobal('URL', Object.assign(class extends URL {}, { createObjectURL: saved, revokeObjectURL: vi.fn() }));
    const { api } = open(COST, (req: FakeRequest) => (mine(req) ? costed() : reply(404, { message: 'İşletme bulunamadı.' })), {
      'GET /me': { user, accounts: [accountSummary(access), accountSummary(other)] },
      'GET /me/access': (req: FakeRequest) => (mine(req) ? access : other),
      [`GET ${API}/export`]: file.route,
    });
    await line('Latte');
    await userEvent.click(screen.getByRole('button', { name: 'CSV' }));
    await waitFor(() => expect(api.find('GET', `${API}/export`)).toHaveLength(1));
    await userEvent.click(screen.getByRole('button', { name: 'Menüyü aç' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Hesap değiştir' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: /Börek Evi/ }));
    await waitFor(() => expect(screen.queryByText(/₺579,00|₺679,87|Cheesecake/)).toBeNull());
    await act(async () => file.open());
    await new Promise((r) => setTimeout(r, 50));
    expect(saved).not.toHaveBeenCalled();
    expect(screen.getByTestId('location')).not.toHaveTextContent(PATH);
  });
});

describe('rapordan reçeteye geçiş', () => {
  const warehouses = {
    items: [], branches: [{ id: BRANCH_ID, name: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe' }, { id: 'b-berlin', name: 'Mitte', businessId: EURO_BUSINESS, businessName: 'Berlin Kafe' }],
  };
  const recipes = (search: string) => {
    const access = ownerAccess();
    const allowed = { ...access, modules: { ...access.modules, STOCK: true }, permissions: { ...access.permissions, STOCK_VIEW: 'ACCOUNT' as const, STOCK_MANAGE: 'ACCOUNT' as const } };
    return renderApp(`/panel/stok/receteler?${search}`, {
      token: 'oturum', accountId: ACCOUNT_ID,
      routes: { ...signedInRoutes(allowed), 'GET /stock/warehouses': warehouses, 'GET /stock/recipes': { items: [], total: { count: 0, withRecipe: 0, missing: 0, ignored: 0 }, canManage: true } },
    });
  };

  it('adresteki işletmenin reçeteleri istenir, ortak seçimdeki işletmeninki istenmez', async () => {
    const { api } = recipes(`isletme=${EURO_BUSINESS}&ara=Brezel`);
    await waitFor(() => expect(api.find('GET', '/stock/recipes').length).toBeGreaterThan(0));
    for (const call of api.find('GET', '/stock/recipes')) expect(call.query.get('businessId')).toBe(EURO_BUSINESS);
  });

  it('erişilemeyen işletmede başka işletmenin listesi açılmaz; seçim kaldırılabilir', async () => {
    const { api } = recipes('isletme=99999999-9999-4999-8999-999999999999&ara=Brezel');
    expect(await screen.findByText('Rapordaki işletme reçete listesinde bulunamadı.')).toBeInTheDocument();
    expect(api.find('GET', '/stock/recipes')).toHaveLength(0);
    await userEvent.click(screen.getByRole('button', { name: 'Seçimi kaldır' }));
    await waitFor(() => expect(api.find('GET', '/stock/recipes').at(-1)?.query.get('businessId')).toBe(BUSINESS_ID));
  });
});

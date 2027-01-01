/**
 * rapor3: rapor kısayolu yıldızı, "Güncel" rozeti, royalty oranları,
 * olağandışı ikram eşiği süzgeci, menüdeki Ciro kısayolu ve panodaki
 * kişisel kısayollar.
 */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { COMPLETE_LANGUAGES } from '../../../i18n';
import { freshnessLabel, shortcutPath } from '../../../lib/reportShortcuts';
import { branchSignalIds, type CatalogEntry, reportQs, type SalesReport } from '../../../lib/salesReports';
import { ACCOUNT_ID, BRANCH_ID, gate, mixedCurrency, ownerAccess, reply, type FakeRequest, type Route, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';
import { navFor } from '../PanelLayout';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };

const catalog: CatalogEntry[] = [
  { slug: 'branches', title: 'Şube gelir raporu (ciro)', group: 'Karşılaştırma', description: 'Şube başına ciro.', filters: ['range'] },
  { slug: 'unusual-treats', title: 'Olağandışı ikram', group: 'Personel', description: 'Eşik üstü ikram.', filters: ['range', 'factor', 'minTreat'] },
  { slug: 'royalty', title: 'Royalty', group: 'Şube ağı', description: 'Şube cirosu × oran.', filters: ['range'] },
];

const report = (slug: string, over: Partial<SalesReport> = {}): SalesReport => ({
  slug, title: catalog.find((c) => c.slug === slug)!.title, description: '', paged: false, limit: 100, offset: 0, branchCount: 2, generatedAt: new Date().toISOString(),
  columns: [{ key: 'branch', label: 'Şube', kind: 'text' }, { key: 'net', label: 'Net', kind: 'money' }],
  rows: [{ branch: 'Merkez', net: 115_000 }], range: { fromDay: '2026-12-01', toDay: '2026-12-13' }, ...over,
});

function routes(extra: Record<string, Route> = {}, access = ownerAccess()) {
  return {
    ...signedInRoutes(access),
    'GET /sales-reports': catalog,
    'GET /sales-reports/options': { staff: [], categories: [], devices: [], channels: [], tables: [], groups: [], methods: [] },
    'GET /sales-reports/branches': report('branches'),
    'GET /sales-reports/unusual-treats': report('unusual-treats'),
    'GET /sales-reports/royalty': report('royalty'),
    'GET /report-shortcuts': [],
    ...extra,
  };
}

describe('rapor kısayolları: yardımcılar', () => {
  it('kısayol adresi süzgeçleri taşır, sayfa ofsetini ve boş değerleri atar', () => {
    expect(shortcutPath('/panel/satis-raporlari/items', '?from=2026-12-01&offset=100&q=')).toBe('/panel/satis-raporlari/items?from=2026-12-01');
    expect(shortcutPath('/panel/satis-raporlari/branches', '')).toBe('/panel/satis-raporlari/branches');
  });

  it('geçici satırlar ya da eksik satış ve pano izniyle şube kimliği üretmez', () => {
    const access = ownerAccess();
    access.permissions.PANO_VIEW = 'ACCOUNT';
    access.permissions.SALES_VIEW = 'ACCOUNT';
    const data = report('branches', { rows: [{ _link: { slug: 'ledger', params: { branchId: 'a' } } }] });
    const query = { data, isPlaceholderData: false };
    expect(branchSignalIds(access, 'branches', query)).toEqual(['a']);
    expect(branchSignalIds(access, 'branches', { ...query, isPlaceholderData: true })).toEqual([]);
    expect(branchSignalIds(access, 'items', query)).toEqual([]);
    for (const permission of ['SALES_VIEW', 'PANO_VIEW'] as const) {
      const permissions = { ...access.permissions };
      delete permissions[permission];
      expect(branchSignalIds({ ...access, permissions }, 'branches', query)).toEqual([]);
    }
  });

  it('pano izni olmayan kişi ciroyu görür ama son satış isteği gönderilmez', async () => {
    const access = ownerAccess();
    delete access.permissions.PANO_VIEW;
    const rows = [{ branch: 'Moda', net: 100, _link: { slug: 'ledger', params: { branchId: 'b' } } }];
    const { api } = renderApp('/panel/satis-raporlari/branches', {
      ...signedIn, routes: routes({ 'GET /sales-reports/branches': report('branches', { rows }) }, access),
    });
    const table = await screen.findByRole('table', { name: 'Şube gelir raporu (ciro)' });
    expect(within(table).getByText('Moda')).toBeVisible();
    expect(api.find('GET', '/overview/freshness')).toHaveLength(0);
  });

  it('101 şubeyi işletme süzgeciyle iki grupta getirir ve kaynağın durumunu korur', async () => {
    const access = ownerAccess();
    access.permissions.PANO_VIEW = 'ACCOUNT';
    const ids = Array.from({ length: 101 }, (_, i) => 'b' + String(i).padStart(3, '0'));
    const rows = ids.map(branchId => ({ branch: branchId, net: 100, _link: { slug: 'ledger', params: { branchId } } }));
    const { api } = renderApp('/panel/satis-raporlari/branches?businessId=firma', {
      ...signedIn, routes: routes({
        'GET /sales-reports/branches': report('branches', { rows }),
        'GET /overview/freshness': ({ query }: FakeRequest) => ({
          asOf: '2026-12-22T15:00:00Z',
          branches: (query.get('branchIds') ?? '').split(',').map(branchId => ({
            branchId, lastSaleAt: null, late: branchId === 'b000', openNow: true, limitMinutes: null,
            state: ({ b000: 'NEVER', b001: 'PAUSED', b002: 'NO_SOURCE', b100: 'STALE' } as Record<string,string>)[branchId] ?? 'FRESH',
          })),
        }),
      }, access),
    });
    const table = await screen.findByRole('table', { name: 'Şube gelir raporu (ciro)' });
    expect((await within(table).findByText('Veri gelmiyor')).closest('tr')).toHaveTextContent('b100');
    expect(within(table).getByText('Hiç veri gelmedi').closest('tr')).toHaveTextContent('b000');
    expect(within(table).getByText('Duraklatıldı').closest('tr')).toHaveTextContent('b001');
    expect(within(table).getByText('Bağlı değil').closest('tr')).toHaveTextContent('b002');
    const calls = api.find('GET', '/overview/freshness');
    expect(calls.map(c => c.query.get('businessId'))).toEqual(['firma', 'firma']);
    expect(calls.map(c => c.query.get('branchIds'))).toEqual([ids.slice(0, 100).join(','), 'b100']);
  });

  it.each([true, false])('ciroda son satış yanıtı yoksa bilgi uydurmaz, satış izni %s', async allowed => {
    const access = ownerAccess();
    access.permissions.PANO_VIEW = 'ACCOUNT';
    if (!allowed) delete access.permissions.SALES_VIEW;
    const rows = [{ branch: 'Moda', net: 100, _link: { slug: 'ledger', params: { branchId: 'b' } } }];
    const { api } = renderApp('/panel/satis-raporlari/branches', {
      ...signedIn, routes: routes({
        'GET /sales-reports/branches': report('branches', { rows }),
        'GET /overview/freshness': reply(500, { message: 'Kesinti' }),
      }, access),
    });
    if (!allowed) {
      await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent(/^\/panel$/));
      expect(api.find('GET', '/sales-reports/branches')).toHaveLength(0);
      expect(api.find('GET', '/overview/freshness')).toHaveLength(0);
      return;
    }
    const table = await screen.findByRole('table', { name: 'Şube gelir raporu (ciro)' });
    expect(within(table).getByText('Moda')).toBeVisible();
    await waitFor(() => expect(api.find('GET', '/overview/freshness')).toHaveLength(1));
    expect(table).not.toHaveTextContent('Son satış');
  });

  it('ciroda aynı adlı şubeleri kimlikle eşler, eksik şubeyi güncel saymaz ve raporla yeniler', async () => {
    const access = ownerAccess();
    access.permissions.PANO_VIEW = 'ACCOUNT';
    const rows = ['a', 'b', 'c'].map(branchId => ({ branch: 'Merkez', net: 100, _link: { slug: 'ledger', params: { branchId } } }));
    const { api } = renderApp('/panel/satis-raporlari/branches', {
      ...signedIn, routes: routes({
        'GET /sales-reports/branches': report('branches', { rows }),
        'GET /overview/freshness': {
          asOf: '2026-12-22T15:00:00Z',
          branches: [
            { branchId: 'b', lastSaleAt: null, state: 'STALE', late: false, openNow: false },
            { branchId: 'a', lastSaleAt: '2026-12-22T12:05:00Z', state: 'STALE', late: true, openNow: true },
          ],
        },
      }, access),
    });
    const table = await screen.findByRole('table', { name: 'Şube gelir raporu (ciro)' });
    expect(await within(table).findByText('Gecikmeli')).toBeVisible();
    const [a, b, c] = within(table).getAllByRole('row').slice(1);
    expect(a).toHaveTextContent(/Son satış.*:05.*Gecikmeli/);
    expect(b).toHaveTextContent(/Son satış · —.*Kapalı/);
    expect(c).not.toHaveTextContent('Son satış');
    expect(c).not.toHaveTextContent('Güncel');
    const calls = api.find('GET', '/overview/freshness').length;
    await userEvent.click(screen.getByRole('button', { name: /Raporu yenile$/ }));
    await waitFor(() => expect(api.find('GET', '/overview/freshness').length).toBeGreaterThan(calls));
  });

  it('"Güncel" rozeti saati gösterir; başka günse tarihi de', () => {
    const now = new Date(2026, 11, 13, 15, 0);
    expect(freshnessLabel(new Date(2026, 11, 13, 14, 5).toISOString(), now)).toBe('Güncel · 14:05');
    expect(freshnessLabel(new Date(2026, 11, 12, 9, 30).toISOString(), now)).toBe('Güncel · 12.12 09:30');
    expect(freshnessLabel(undefined, now)).toBeNull();
  });

  it('eşik süzgeçleri adreste kalır', () => {
    expect(reportQs(new URLSearchParams('factor=3&minTreat=100&bilinmeyen=1'))).toBe('factor=3&minTreat=100');
  });
});

describe('menüde Ciro kısayolu', () => {
  it('şubeli işletmede raporlar grubunda görünür, tek işletmede görünmez', () => {
    const multi = ownerAccess();
    multi.account = { ...multi.account, businessModel: 'MULTI_BRANCH' };
    const reports = navFor(multi).groups.find((g) => g.id === 'raporlar')!;
    expect(reports.items.find((i) => i.label === 'Ciro')?.to).toBe('/panel/satis-raporlari/branches');
    const single = ownerAccess();
    single.account = { ...single.account, businessModel: 'SINGLE' };
    expect(navFor(single).groups.flatMap((g) => g.items).some((i) => i.label === 'Ciro')).toBe(false);
  });
});

describe('rapor sayfası: yıldız, güncellik, royalty, eşik', () => {
  it('yıldızla kısayola eklenir; eklenmişse kaldırılır', async () => {
    let list: { id: string; path: string; title: string; createdAt: string }[] = [];
    const { api } = renderApp('/panel/satis-raporlari/branches', {
      ...signedIn,
      routes: routes({
        'GET /report-shortcuts': () => list,
        'POST /report-shortcuts': (req: any) => {
          list = [{ id: 's1', path: req.body.path, title: req.body.title, createdAt: '2026-12-13T09:00:00Z' }];
          return reply(201, list[0]);
        },
        'DELETE /report-shortcuts/s1': () => {
          list = [];
          return reply(204);
        },
      }),
    });
    const star = await screen.findByRole('button', { name: 'Raporu kaydet: Şube gelir raporu (ciro)' });
    expect(star).toHaveAttribute('aria-pressed', 'false');
    await waitFor(() => expect(star).toBeEnabled());
    await userEvent.click(star);
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'Raporu kaydet' })).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('POST', '/report-shortcuts')).toHaveLength(1));
    expect(api.find('POST', '/report-shortcuts')[0].body).toEqual({ path: '/panel/satis-raporlari/branches', title: 'Şube gelir raporu (ciro)' });
    const on = await screen.findByRole('button', { name: 'Kayıtlı raporu düzenle: Şube gelir raporu (ciro)' });
    expect(on).toHaveAttribute('aria-pressed', 'true');
    await userEvent.click(on);
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'Kayıtlı raporu düzenle' })).getByRole('button', { name: 'Kaldır' }));
    await waitFor(() => expect(api.find('DELETE', '/report-shortcuts/s1')).toHaveLength(1));
  });

  it('"Güncel" rozeti çıkar; tıklayınca rapor yenilenir', async () => {
    const { api } = renderApp('/panel/satis-raporlari/branches', { ...signedIn, routes: routes() });
    const chip = await screen.findByRole('button', { name: /^Güncel · \d\d:\d\d\. Raporu yenile$/ });
    expect(api.find('GET', '/overview/freshness')).toHaveLength(0); // PANO_VIEW yok
    const before = api.find('GET', '/sales-reports/branches').length;
    await userEvent.click(chip);
    await waitFor(() => expect(api.find('GET', '/sales-reports/branches').length).toBeGreaterThan(before));
  });

  it.each([['EUR', 'En az ikram (EUR)'], [undefined, 'En az ikram (TL)']])('olağandışı ikramda eşik süzgeçleri sorguya gider; para birimi yanıtla yazılır (%s)', async (currency, label) => {
    const rapor = gate(report('unusual-treats', currency ? { currency, currencies: [currency] } : {}));
    const { api } = renderApp('/panel/satis-raporlari/unusual-treats?factor=3&minTreat=100', {
      ...signedIn, routes: routes({ 'GET /sales-reports/unusual-treats': rapor.route }),
    });
    await screen.findByRole('heading', { name: 'Olağandışı ikram' });
    await waitFor(() => expect(api.find('GET', '/sales-reports/unusual-treats').at(-1)!.query.get('factor')).toBe('3'));
    expect(api.find('GET', '/sales-reports/unusual-treats').at(-1)!.query.get('minTreat')).toBe('100');
    expect(screen.getByLabelText('Eşik (ortalamanın katı)')).toHaveValue(3);
    // Yanıt gelmeden tutarın para birimi bilinmez.
    expect(screen.getByLabelText('En az ikram')).toHaveValue(100);
    rapor.open();
    expect(await screen.findByLabelText(label)).toHaveValue(100);
  });

  it('karma kapsamda ve yanıt alınamadığında eşik alanı para birimi uydurmaz, değerini korur', async () => {
    for (const [answer, message] of [[mixedCurrency('EUR', 'TRY'), /Birden çok para birimi\. Toplam hesaplanmadı\./], [reply(500, { message: 'Rapor açılamadı.' }), /./]] as const) {
      const { unmount } = renderApp('/panel/satis-raporlari/unusual-treats?minTreat=100', { ...signedIn, routes: routes({ 'GET /sales-reports/unusual-treats': answer }) });
      expect((await screen.findAllByRole('alert')).some((x) => message.test(x.textContent ?? ''))).toBe(true);
      expect(screen.getByLabelText('En az ikram')).toHaveValue(100);
      expect(screen.queryByLabelText(/En az ikram \(/)).not.toBeInTheDocument();
      unmount();
    }
  });

  it.each(COMPLETE_LANGUAGES.filter((l) => l !== 'tr'))('%s dilinde eşik etiketi yanıttan önce birimsiz, sonra avro; Türkçe kalmaz', async (language) => {
    const rapor = gate(report('unusual-treats', { currency: 'EUR', currencies: ['EUR'] }));
    const { container } = renderApp('/panel/satis-raporlari/unusual-treats?minTreat=137', { ...signedIn, routes: routes({ 'GET /sales-reports/unusual-treats': rapor.route }, { ...ownerAccess(), language }) });
    const label = () => [...container.querySelectorAll<HTMLInputElement>('input[type="number"]')].find((x) => x.value === '137')?.labels?.[0]?.textContent ?? '';
    // Dil, erişim yanıtı ve sözlük yüklenince değişir.
    await waitFor(() => expect(label()).toMatch(/^(?!.*(ikram|TL|EUR|₺|€)).+/));
    const before = label();
    rapor.open();
    await waitFor(() => expect(label()).toBe(`${before} (${language === 'ar' ? '\u2068EUR\u2069' : 'EUR'})`));
  });

  it('royalty oranları düzenlenir; geçersiz oran kaydedilmez', async () => {
    const { api } = renderApp('/panel/satis-raporlari/royalty', {
      ...signedIn,
      routes: routes({
        'GET /sales-reports-network/royalty-rates': [
          { branchId: BRANCH_ID, branchName: 'Merkez', businessName: 'Kafe', percent: 5, updatedAt: null, canManage: true },
          { branchId: 'b2', branchName: 'Kadıköy', businessName: 'Kafe', percent: null, updatedAt: null, canManage: false },
        ],
        [`PUT /sales-reports-network/royalty-rates/${BRANCH_ID}`]: (req: any) => ({ branchId: BRANCH_ID, percent: req.body.percent }),
      }),
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Oranları düzenle' }));
    const dialog = await screen.findByRole('dialog', { name: 'Royalty oranları' });
    const merkez = await within(dialog).findByLabelText('Merkez · Kafe');
    expect(merkez).toHaveValue('5');
    expect(within(dialog).getByLabelText('Kadıköy · Kafe')).toBeDisabled();
    await userEvent.clear(merkez);
    await userEvent.type(merkez, '60');
    expect(within(dialog).getByText('0 ile 50 arasında, en çok iki ondalık')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Kaydet' })).toBeDisabled();
    await userEvent.clear(merkez);
    await userEvent.type(merkez, '7,5');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PUT', `/sales-reports-network/royalty-rates/${BRANCH_ID}`)).toHaveLength(1));
    expect(api.find('PUT', `/sales-reports-network/royalty-rates/${BRANCH_ID}`)[0].body).toEqual({ percent: 7.5 });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });
});

describe('panoda kişisel kısayollar', () => {
  it('kişinin kısayolları önce gelir ve kaldırılabilir', async () => {
    const { api } = renderApp('/panel', {
      ...signedIn,
      routes: routes({
        'GET /report-shortcuts': [{ id: 's1', path: '/panel/satis-raporlari/royalty?from=2026-12-01', title: 'Royalty', createdAt: '2026-12-13T09:00:00Z' }],
        'DELETE /report-shortcuts/s1': reply(204),
      }),
    });
    const nav = await screen.findByRole('navigation', { name: 'Kısayollar' });
    const links = await within(nav).findAllByRole('link');
    await waitFor(() => expect(within(nav).getAllByRole('link')[0]).toHaveTextContent('Royalty'));
    expect(within(nav).getAllByRole('link')[0]).toHaveAttribute('href', '/panel/satis-raporlari/royalty?from=2026-12-01');
    expect(links.length).toBeGreaterThan(1);
    await userEvent.click(within(nav).getByRole('button', { name: 'Kısayolu kaldır: Royalty' }));
    await waitFor(() => expect(api.find('DELETE', '/report-shortcuts/s1')).toHaveLength(1));
  });
});

/** Kayıtlı raporlar: dönem adıyla saklanır, her açılışta güncel tarihlere çevrilir. */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { CatalogEntry, SalesReport } from '../../../lib/salesReports';
import { findSaved, periodChoices, periodOf, resolvePeriod, savedSummary, withPeriod } from '../../../lib/savedReports';
import { ACCOUNT_ID, type FakeRequest, ownerAccess, reply, type Route, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';

const BASE = '/panel/satis-raporlari/branches';
const DAY = '2026-12-31'; // perşembe
const entry: CatalogEntry = { slug: 'branches', title: 'Şube cirosu', group: 'Karşılaştırma', description: 'Şube başına ciro.', filters: ['range'] };
const report: SalesReport = {
  slug: 'branches', title: entry.title, description: '', paged: false, limit: 100, offset: 0, branchCount: 2, generatedAt: '2026-12-31T09:00:00Z', businessDay: DAY,
  columns: [{ key: 'branch', label: 'Şube', kind: 'text' }, { key: 'net', label: 'Net', kind: 'money' }],
  rows: [{ branch: 'Merkez', net: 115_000 }], range: { fromDay: '2026-12-28', toDay: DAY },
};
const routes = (extra: Record<string, Route> = {}) => ({
  ...signedInRoutes(ownerAccess()),
  'GET /sales-reports': [entry],
  'GET /sales-reports/options': { today: DAY, businessDay: DAY, staff: [], categories: [], devices: [], channels: [], tables: [], groups: [], methods: [] },
  'GET /sales-reports/branches': report,
  'GET /report-shortcuts': [],
  ...extra,
});
const open = (url: string, extra?: Record<string, Route>) => renderApp(url, { token: 'tok', accountId: ACCOUNT_ID, routes: routes(extra) });
const saved = (path: string, title: string, id = 's1') => ({ id, path, title, createdAt: '2026-12-01T09:00:00Z' });

describe('kayıtlı rapor dönemi', () => {
  it('dönem adı o günün tarihlerine çevrilir; bilinmeyen ad atılır, süzgeçler kalır', () => {
    const at = (day: string, q: string) => resolvePeriod(new URLSearchParams(q), day).toString();
    expect(at(DAY, 'period=week&branchId=b')).toBe('branchId=b&from=2026-12-28&to=2026-12-31');
    expect(at('2027-01-05', 'period=week&branchId=b')).toBe('branchId=b&from=2027-01-04&to=2027-01-05');
    expect(at('2027-01-05', 'period=prevMonth')).toBe('from=2026-12-01&to=2026-12-31');
    expect(at(DAY, 'period=yok&q=a')).toBe('q=a');
  });

  it('yeni kayıtta dönem önerilir; eski sabit tarihli kayıt sabit görünür', () => {
    const path = `${BASE}?from=2026-12-28&to=2026-12-31&branchId=b`;
    expect(periodOf(path, DAY, false)).toBe('week');
    expect(periodOf(path, DAY, true)).toBe('fixed');
    expect(periodOf(BASE, DAY, false)).toBe('default');
    expect(withPeriod(path, 'week')).toBe(`${BASE}?branchId=b&period=week`);
    expect(withPeriod(path, 'fixed')).toBe(path);
  });

  it('dönem seçenekleri: 7 günlük tabloda uzun dönem yok, tarihsiz raporda hiç yok', () => {
    const labels = (path: string, filters = ['range']) => periodChoices(path, { slug: 'branches', filters }, DAY).map((c) => c.label);
    expect(labels(`${BASE}?from=2026-01-01&to=2026-12-31`)).toEqual(expect.arrayContaining(['Bu ay', 'Bu yıl', 'Hep aynı tarihler: 1 Oca 2026 – 31 Ara 2026']));
    expect(labels(`${BASE}?weekly=yes&from=2026-12-02&to=2026-12-08`)).not.toContain('Bu ay');
    expect(labels(BASE)).toContain('Raporun kendi dönemi');
    expect(labels(BASE, ['day'])).toEqual([]);
  });

  it('açık sayfa, dönem adıyla kaydedilen görünümü tanır; başka süzgeç tanınmaz', () => {
    const list = [saved(`${BASE}?branchId=b&period=month`, 'Ay')];
    expect(findSaved(list, `${BASE}?from=2026-12-01&to=2026-12-31&branchId=b`, DAY)?.id).toBe('s1');
    expect(findSaved(list, `${BASE}?from=2026-12-01&to=2026-12-30&branchId=b`, DAY)).toBeUndefined();
    expect(findSaved(list, `${BASE}?from=2026-12-01&to=2026-12-31`, DAY)).toBeUndefined();
  });

  it('haftanın ilk günü "Bu hafta" ile "Bugün" karışmaz', () => {
    const MONDAY = '2026-12-28';
    const path = `${BASE}?from=${MONDAY}&to=${MONDAY}`;
    expect(periodOf(path, MONDAY, false)).toBe('today');
    expect(periodOf(path, MONDAY, false, 'week')).toBe('week');
    // Tarih elle değiştiyse seçilen dönemin sözü geçmez.
    expect(periodOf(`${BASE}?from=2026-12-01&to=${MONDAY}`, MONDAY, false, 'week')).toBe('month');
    const list = [saved(`${BASE}?period=today`, 'Gün'), saved(`${BASE}?period=week`, 'Hafta', 's2')];
    expect(findSaved(list, path, MONDAY, 'week')?.id).toBe('s2');
    expect(findSaved(list, path, MONDAY, 'today')?.id).toBe('s1');
    expect(findSaved(list.slice(0, 1), path, MONDAY, 'week')).toBeUndefined();
    expect(findSaved([...list, saved(path, 'Sabit', 's3')], path, MONDAY)?.id).toBe('s3');
  });

  it('raporun sınırına ileride sığmayacak dönem ve ikinci aralıkla kayan dönem önerilmez', () => {
    const keys = (slug: string, path: string, day: string) => periodChoices(path, { slug, filters: ['range'] }, day).map((c) => c.value);
    const march = '/x?from=2026-01-01&to=2026-03-01';
    expect(keys('ledger', march, '2026-03-01')).not.toContain('year');
    expect(keys('staff-hours', march, '2026-03-01')).not.toContain('year');
    expect(keys('branches', march, '2026-03-01')).toContain('year');
    const two = '/x?from=2026-12-28&to=2026-12-31&from2=2026-12-21&to2=2026-12-24';
    expect(keys('category-compare', two, DAY)).toEqual(['fixed']);
    expect(periodOf(two, DAY, false)).toBe('fixed');
  });

  it('kart yazısı dönem, süzgeç ve sütunu söyler', () => {
    expect(savedSummary(`${BASE}?period=week&branchId=b&q=a&columns=branch`)).toEqual(['Bu hafta', '2 süzgeç', 'Seçili sütunlar']);
    expect(savedSummary(`${BASE}?from=2026-12-01&to=2026-12-01`)).toEqual(['1 Ara 2026']);
  });
});

describe('kayıtlı rapor ekranları', () => {
  it('kayıtlı dönemle açılınca rapor yalnız çevrilmiş tarihlerle istenir', async () => {
    const { api } = open(`${BASE}?period=week`, { 'GET /report-shortcuts': [saved(`${BASE}?period=week`, 'Haftam')] });
    expect(await screen.findByRole('button', { name: 'Kayıtlı raporu düzenle: Haftam' })).toHaveAttribute('aria-pressed', 'true');
    await waitFor(() => expect(api.find('GET', '/sales-reports/branches')).toHaveLength(1));
    const query = String(api.find('GET', '/sales-reports/branches')[0].query);
    expect(query).toContain('from=2026-12-28');
    expect(query).toContain('to=2026-12-31');
    expect(query).not.toContain('period');
  });

  it('gün öğrenilemezse rapor yine açılır', async () => {
    const { api } = open(`${BASE}?period=week`, { 'GET /sales-reports/options': reply(500, { message: 'hata' }) });
    await waitFor(() => expect(api.find('GET', '/sales-reports/branches').length).toBeGreaterThan(0), { timeout: 5000 });
  });

  it('kaydederken ad dönemle önerilir, seçim değişince ad da değişir', async () => {
    const { api } = open(`${BASE}?from=2026-12-28&to=2026-12-31`, { 'POST /report-shortcuts': (r: FakeRequest) => reply(201, saved((r.body as { path: string }).path, 'x')) });
    const star = await screen.findByRole('button', { name: 'Raporu kaydet: Şube cirosu' });
    await waitFor(() => expect(star).toBeEnabled());
    await screen.findByText('Merkez');
    await userEvent.click(star);
    const dialog = await screen.findByRole('dialog', { name: 'Raporu kaydet' });
    expect(within(dialog).getByRole('textbox', { name: 'Rapor adı' })).toHaveValue('Şube cirosu · Bu hafta');
    await userEvent.click(within(dialog).getByRole('combobox', { name: 'Dönem' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Geçen ay' }));
    expect(within(dialog).getByRole('textbox', { name: 'Rapor adı' })).toHaveValue('Şube cirosu · Geçen ay');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('POST', '/report-shortcuts')[0]?.body).toEqual({ path: `${BASE}?period=prevMonth`, title: 'Şube cirosu · Geçen ay' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('hazır dönem seçilince o ad kaydedilir, aynı günlere denk gelen başka kayıt açılmaz', async () => {
    const monday = '2026-12-28';
    const { api } = open(BASE, {
      'GET /sales-reports/options': { today: monday, businessDay: monday, staff: [], categories: [], devices: [], channels: [], tables: [], groups: [], methods: [] },
      'GET /sales-reports/branches': { ...report, businessDay: monday },
      'GET /report-shortcuts': [saved(`${BASE}?period=today`, 'Günlük')],
      'POST /report-shortcuts': (r: FakeRequest) => reply(201, saved((r.body as { path: string }).path, 'x', 's2')),
    });
    await screen.findByText('Merkez');
    await userEvent.click(screen.getByRole('button', { name: 'Bu hafta' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Raporu kaydet: Şube cirosu' }));
    const dialog = await screen.findByRole('dialog', { name: 'Raporu kaydet' });
    expect(within(dialog).queryByRole('button', { name: 'Kaldır' })).toBeNull();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('POST', '/report-shortcuts')[0]?.body).toEqual({ path: `${BASE}?period=week`, title: 'Şube cirosu · Bu hafta' }));
  });

  it('rapor listesinin başında durur, aranır; eski sabit tarihli kayıt dönemli yapılır', async () => {
    const old = saved(`${BASE}?from=2026-11-02&to=2026-11-08`, 'Haftalık ciro');
    const { api } = open('/panel/satis-raporlari', {
      'GET /report-shortcuts': [old, saved('/panel/stok', 'Stok', 's2'), saved(`${BASE}?period=month&q=a`, 'Şube cirosu · Bu ay', 's3')],
      'PATCH /report-shortcuts/s1': (r: FakeRequest) => reply(200, { ...old, ...(r.body as object) }),
    });
    const section = await screen.findByRole('region', { name: 'Kayıtlı raporlar' });
    const links = within(section).getAllByRole('link');
    expect(links).toHaveLength(2);
    expect(links[1]).toHaveTextContent(/^Şube cirosu · Bu ay1 süzgeç$/);
    expect(links[0]).toHaveTextContent('Şube cirosu · 2 Kas 2026 – 8 Kas 2026');
    await userEvent.type(screen.getByRole('textbox', { name: 'Rapor ara' }), 'haftalık');
    expect(screen.queryByText('Bu aramaya uyan rapor yok')).toBeNull();
    await userEvent.click(within(section).getByRole('button', { name: 'Kayıtlı raporu düzenle: Haftalık ciro' }));
    const dialog = await screen.findByRole('dialog', { name: 'Kayıtlı raporu düzenle' });
    await userEvent.click(within(dialog).getByRole('combobox', { name: 'Dönem' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Bu hafta' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PATCH', '/report-shortcuts/s1')[0]?.body).toEqual({ path: `${BASE}?period=week`, title: 'Haftalık ciro' }));
  });
});

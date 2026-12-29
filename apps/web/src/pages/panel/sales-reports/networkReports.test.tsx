/** Menü kârlılığının dört bölmesi ve şube ağı raporlarının süzgeçleri (docs/sozlesme/menu-karliligi.md, ag-raporlari.md). */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';

import { localizeReport } from '../../../lib/reportTexts';
import type { ReportRow, SalesReport } from '../../../lib/salesReports';
import { ACCOUNT_ID, ownerAccess, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';

function open(slug: string, filters: string[], over: Partial<SalesReport> = {}, query = 'from=2026-12-01&to=2026-12-05') {
  const entry = { slug, filters, title: 'Menü kârlılığı', description: '', group: 'Ürün ve kategori' };
  return renderApp(`/panel/satis-raporlari/${slug}?${query}`, {
    token: 'tok', accountId: ACCOUNT_ID,
    routes: {
      ...signedInRoutes(ownerAccess()),
      'GET /sales-reports': [entry],
      'GET /sales-reports/options': { staff: [], categories: [], devices: [], channels: [], tables: [], groups: [], methods: [] },
      [`GET /sales-reports/${slug}`]: { ...entry, currency: 'TRY', columns: [{ key: 'label', label: 'Ürün', kind: 'text' }], rows: [{ label: 'Deneme' }], ...over },
      'GET /sales-reports/matrix': { ...entry, slug: 'matrix', columns: [], rows: [] },
    },
  });
}

const product = (label: string, kind: string, over: Record<string, unknown> = {}) => ({
  label, category: 'Yemek', _kind: kind, categoryShare: 40, unitProfit: 5000, categoryProfit: 4000,
  _link: { slug: 'matrix', params: { product: label } }, ...over,
}) as unknown as ReportRow;

it('ürünleri dört bölmeye ayırır, eksik maliyeti reçeteye bağlar ve sayı kartlarını tekrar çizmez', async () => {
  open('menu-engineering', ['range'], {
    costInfo: { state: 'OK', text: 'Son alış fiyatı kullanıldı.' },
    cards: [{ key: 'star', label: 'Yıldız kartı', value: 1, kind: 'number' }],
    rows: [
      product('Kebap', 'STAR'), product('Çorba', 'VOLUME', { unitProfit: -250 }), product('Künefe', 'HIDDEN'), product('Salata', 'WEAK'),
      product('Ayran', 'NO_COST', { unitProfit: null, _recipe: '/panel/stok/receteler?ara=Ayran' }), product('Dış bağlantı', 'NO_COST', { _recipe: '//kotu.example' }), product('Çay', 'FEW'),
    ],
  });
  const star = await screen.findByRole('region', { name: 'Çok satan, çok kazandıran' });
  expect(star).toHaveTextContent('Kebap'); expect(star).toHaveTextContent('₺50,00'); expect(star).toHaveTextContent('ortalama ₺40,00'); expect(star).toHaveTextContent('kategorinin %40,0 kadarı');
  expect(screen.getByRole('region', { name: 'Çok satan, az kazandıran' })).toHaveTextContent('Çorba');
  expect(screen.getByRole('region', { name: 'Çok satan, az kazandıran' })).toHaveTextContent('2,50');
  expect(screen.getByRole('region', { name: 'Az satan, çok kazandıran' })).toHaveTextContent('Künefe');
  expect(screen.getByRole('region', { name: 'Az satan, az kazandıran' })).toHaveTextContent('Salata');
  const missing = screen.getByRole('region', { name: 'Maliyeti eksik' });
  expect(within(missing).getAllByRole('link')).toHaveLength(1);
  expect(within(missing).getByRole('link', { name: 'Ayran: reçeteyi aç' })).toHaveAttribute('href', '/panel/stok/receteler?ara=Ayran');
  expect(screen.getByRole('region', { name: 'Kıyas için ürün az' })).toHaveTextContent('Çay');
  expect(screen.getByText('Son alış fiyatı kullanıldı.')).toBeInTheDocument();
  expect(screen.queryByText('Yıldız kartı')).toBeNull();
  await userEvent.click(within(star).getByRole('button', { name: 'Kebap' }));
  await waitFor(() => expect(screen.getByTestId('location').getAttribute('data-search')).toContain('product=Kebap'));
});

it('uzun bölme kısa açılır, istenince tamamı görünür', async () => {
  open('menu-engineering', ['range'], { rows: Array.from({ length: 8 }, (_, i) => product(`Ürün ${i + 1}`, 'STAR')) });
  const star = await screen.findByRole('region', { name: 'Çok satan, çok kazandıran' });
  expect(within(star).queryByText('Ürün 6')).toBeNull();
  await userEvent.click(within(star).getByRole('button', { name: /Tümünü göster \(8\)/ }));
  expect(within(star).getByText('Ürün 8')).toBeInTheDocument();
});

it('maliyet görülemiyorsa boş bölme yerine nedeni yazar', async () => {
  open('menu-engineering', ['range'], { costInfo: { state: 'STOCK_OFF', text: 'Maliyet için stok modülü açık olmalıdır.' }, rows: [product('Kebap', 'NO_COST', { unitProfit: null })] });
  expect(await screen.findByText('Maliyet için stok modülü açık olmalıdır.')).toBeInTheDocument();
  expect(screen.queryByRole('region', { name: 'Dört bölmeli görünüm' })).toBeNull();
});

it('menü sütunları istenmeden gelmez; istenince adrese ve sorguya yazılır, kapatılınca kalkar', async () => {
  const { api } = open('branch-sell-counts', ['range', 'bundle']);
  const last = () => api.find('GET', '/sales-reports/branch-sell-counts').at(-1)!.query.get('bundle');
  const box = await screen.findByRole('checkbox', { name: 'Menü içi adet ve ek ücret' });
  await waitFor(() => expect(api.find('GET', '/sales-reports/branch-sell-counts').length).toBeGreaterThan(0));
  expect(last()).toBeNull();
  await userEvent.click(box);
  await waitFor(() => expect(last()).toBe('yes'));
  await userEvent.click(screen.getByRole('checkbox', { name: 'Menü içi adet ve ek ücret' }));
  await waitFor(() => expect(screen.getByTestId('location').getAttribute('data-search')).not.toContain('bundle'));
});

it.each([
  ['branch-invoices', 'side', 'Fatura türü', 'Satış', 'side', 'sales'],
  ['branch-count-diff', 'countMeasure', 'Ölçü', 'Miktar', 'measure', 'quantity'],
])('%s seçimini sunucunun beklediği adla gönderir', async (slug, filter, label, option, param, value) => {
  const { api } = open(slug, ['range', filter]);
  await userEvent.click(await screen.findByLabelText(label));
  await userEvent.click(await screen.findByRole('option', { name: option }));
  await waitFor(() => expect(api.find('GET', `/sales-reports/${slug}`).at(-1)!.query.get(param)).toBe(value));
});

it('sunucunun bildirmediği seçimi çizmez', async () => {
  open('option-sales', ['range']);
  await screen.findByLabelText('Başlangıç');
  for (const name of ['Şubeler sütunda', 'Menü içi adet ve ek ücret']) expect(screen.queryByRole('checkbox', { name })).toBeNull();
  expect(screen.queryByLabelText('Fatura türü')).toBeNull();
});

it('yabancı dilde sabit yazıları çevirir, kullanıcının adlarına dokunmaz', async () => {
  const { setLanguage } = await import('../../../i18n');
  const report = {
    slug: 'branch-invoices', columns: [{ key: 'party', label: 'Cari', kind: 'text' }, { key: 'b_1', label: 'Toplam', kind: 'money' }],
    rows: [{ party: 'Toplam', type: 'Şube' }], notes: ['bilinmeyen not'],
  } as unknown as SalesReport;
  await setLanguage('en');
  try {
    const out = localizeReport(report);
    expect(out.columns.map((c) => c.label)).toEqual(['Account', 'Toplam']);
    expect(out.rows[0]).toMatchObject({ party: 'Toplam', type: 'Branch' });
    expect(out.notes).toEqual(['bilinmeyen not']);
    expect(report.rows[0].type).toBe('Şube');
  } finally {
    await setLanguage('tr');
  }
});

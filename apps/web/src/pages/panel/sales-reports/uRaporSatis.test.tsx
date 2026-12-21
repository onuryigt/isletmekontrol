/**
 * u-rapor-satis: satış raporu eşikleri ve kesinti oranları penceresi,
 * ortalama tabanı notu, personel matrisinde sapma rengi ve eşik uyarısı
 * hücresi.
 */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { SalesThresholds } from '../../../lib/reportShortcuts';
import { type CatalogEntry, type SalesReport } from '../../../lib/salesReports';
import { ACCOUNT_ID, ownerAccess, type Route, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';
import { parseNum, toInput } from './SalesThresholdsDialog';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };

const catalog: CatalogEntry[] = [
  { slug: 'register', title: 'Kasa özeti', group: 'Kayıtlar', description: 'Kasa tek bakışta.', filters: ['range', 'groupBy'] },
  { slug: 'branches', title: 'Şube gelir raporu (ciro)', group: 'Karşılaştırma', description: 'Şube başına ciro.', filters: ['range'] },
  { slug: 'staff-matrix', title: 'Personel satış tablosu', group: 'Personel', description: 'Garson × kategori.', filters: ['range'] },
  { slug: 'discounts', title: 'İndirimler', group: 'Denetim', description: 'İndirimler.', filters: ['range', 'groupBy'] },
];

const report = (slug: string, over: Partial<SalesReport> = {}): SalesReport => ({
  slug, title: catalog.find((c) => c.slug === slug)!.title, description: '', paged: false, limit: 100, offset: 0, branchCount: 1, generatedAt: new Date().toISOString(),
  columns: [{ key: 'label', label: 'Ödeme', kind: 'text' }, { key: 'amount', label: 'Tutar', kind: 'money' }],
  rows: [{ label: 'Kredi kartı', amount: 100_000 }], range: { fromDay: '2026-12-01', toDay: '2026-12-13' }, ...over,
});

const thresholds = (over: Partial<SalesThresholds> = {}): SalesThresholds => ({
  paymentFees: [{ label: 'Kredi kartı', percent: 1.75 }], discountStaffPercent: null, discountStaffAmount: null, treatFactor: null, treatMin: null, staffHourMin: null,
  updatedByName: 'Onur', updatedAt: '2026-12-10T09:00:00Z', canManage: true, ...over,
});

function routes(extra: Record<string, Route> = {}) {
  return {
    ...signedInRoutes(ownerAccess()),
    'GET /sales-reports': catalog,
    'GET /sales-reports/options': { staff: [], categories: [], devices: [], channels: [], tables: [], groups: [], methods: [], paymentLabels: ['Nakit', 'Kredi kartı', 'Yemek kartı'] },
    'GET /sales-reports/register': report('register'),
    'GET /report-shortcuts': [],
    'GET /sales-report-settings': thresholds(),
    ...extra,
  };
}

describe('eşik penceresi: doğrulama', () => {
  it('sayılar virgülle girilir, sınır ve ondalık denetlenir; TL kuruşa çevrilir', () => {
    expect(parseNum('1,75', 0, 20)).toBe(1.75);
    expect(parseNum('', 0, 20)).toBeNull();
    expect(parseNum('1,234', 0, 20)).toBe('invalid');
    expect(parseNum('25', 0, 20)).toBe('invalid');
    const ok = toInput({ fees: [{ label: 'Kart', percent: '2' }], discountPercent: '15', discountAmount: '250', treatFactor: '', treatMin: '0', staffHourMin: '', workHoursDiff: '' });
    expect(ok.input).toEqual({ paymentFees: [{ label: 'Kart', percent: 2 }], discountStaffPercent: 15, discountStaffAmount: 25_000, treatFactor: null, treatMin: 0, staffHourMin: null, workHoursDiffMin: null });
    const dup = toInput({ fees: [{ label: 'Kart', percent: '2' }, { label: ' kart', percent: '3' }], discountPercent: '', discountAmount: '', treatFactor: '0,5', treatMin: '', staffHourMin: '', workHoursDiff: '' });
    expect(dup.input).toBeNull();
    expect(dup.errors).toMatchObject({ fee1: 'Bu yöntem iki kez yazılmış', treatFactor: '1 ile 10 kat arasında' });
  });
});

describe('rapor sayfası: eşikler, ortalama tabanı, sapma rengi', () => {
  it('kasa özetinde "Eşikler ve kesintiler" penceresi oranı kaydeder', async () => {
    const { api } = renderApp('/panel/satis-raporlari/register', {
      ...signedIn,
      routes: routes({ 'PUT /sales-report-settings': (req: any) => thresholds({ paymentFees: req.body.paymentFees }) }),
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Eşikler ve kesintiler' }));
    const dialog = await screen.findByRole('dialog', { name: 'Satış raporu eşikleri' });
    const rate = await within(dialog).findByLabelText('Kredi kartı kesinti oranı');
    expect(rate).toHaveValue('1,75');
    await userEvent.clear(rate);
    await userEvent.type(rate, '30');
    expect(within(dialog).getByText('0 ile 20 arasında, en çok iki ondalık')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Kaydet' })).toBeDisabled();
    await userEvent.clear(rate);
    await userEvent.type(rate, '2,1');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Yöntem ekle' }));
    await userEvent.type(within(dialog).getAllByLabelText(/kesinti oranı$/)[1], '3');
    await userEvent.type(within(dialog).getByLabelText('Saat başı ciro alt eşiği'), '150');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PUT', '/sales-report-settings')).toHaveLength(1));
    expect(api.find('PUT', '/sales-report-settings')[0].body).toMatchObject({
      paymentFees: [{ label: 'Kredi kartı', percent: 2.1 }, { label: 'Nakit', percent: 3 }],
      staffHourMin: 15_000,
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('yetkisiz kişi eşikleri yalnız görür', async () => {
    renderApp('/panel/satis-raporlari/register', { ...signedIn, routes: routes({ 'GET /sales-report-settings': thresholds({ canManage: false }) }) });
    await userEvent.click(await screen.findByRole('button', { name: /Eşikler/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Satış raporu eşikleri' });
    expect(await within(dialog).findByLabelText('Kredi kartı kesinti oranı')).toBeDisabled();
    expect(within(dialog).queryByRole('button', { name: 'Kaydet' })).not.toBeInTheDocument();
    expect(within(dialog).getByText('Değiştirmek için satış yönetimi yetkisi gerekir.')).toBeInTheDocument();
  });

  it('şube gelir raporu ortalama tabanını başlığın altında söyler', async () => {
    renderApp('/panel/satis-raporlari/branches', {
      ...signedIn,
      routes: routes({ 'GET /sales-reports/branches': report('branches', { basis: 'Ortalama hesap: cariye yazılan ve tamamı ikram fişler hariç (işletme ayarı)' }) }),
    });
    expect((await screen.findAllByText('Ortalama hesap: cariye yazılan ve tamamı ikram fişler hariç (işletme ayarı)')).length).toBeGreaterThan(0);
  });

  it('personel matrisinde ortalamadan sapan hücre işaretlenir; eşik uyarısı hücrede görünür', async () => {
    renderApp('/panel/satis-raporlari/staff-matrix', {
      ...signedIn,
      routes: routes({
        'GET /sales-reports/staff-matrix': report('staff-matrix', {
          columns: [{ key: 'staff', label: 'Garson', kind: 'text' }, { key: 'c_0', label: 'Kahve', kind: 'number' }, { key: 'alert', label: 'Eşik uyarısı', kind: 'text' }],
          rows: [{ staff: 'Ali', c_0: 10, dev_c_0: 150, alert: 'Oran %23 ≥ eşik %20' }, { staff: 'Veli', c_0: 4, dev_c_0: 0, alert: null }],
        }),
      }),
    });
    expect(await screen.findByText('(ortalamadan %150 yüksek)')).toBeInTheDocument();
    expect(screen.queryByText(/ortalamadan %0/)).not.toBeInTheDocument();
    expect(screen.getByText('Oran %23 ≥ eşik %20')).toBeInTheDocument();
  });
});

/**
 * Kardo üstünlük turu, rapor2: etkin süzgeç çipleri, çoklu personel süzgeci,
 * hücreden inme, açık fiş rozeti, seçim türü sekmeleri, yığılmış grafik,
 * lejant toplamı ve grafik indirme.
 */
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { ACCOUNT_ID, BRANCH_ID, ownerAccess, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';
import { type SalesReport } from '../../../lib/salesReports';
import { BarChart } from '../../../components/charts/BarChart';
import { chartFileName } from '../../../components/charts/chartExport';
import { ReportComparison } from './ReportComparison';

const signedIn = { token: 'oturum', accountId: ACCOUNT_ID };
function page(slug: string, filters: string[], over: Partial<SalesReport> = {}, query = 'from=2026-01-02&to=2026-01-05') {
  const entry = { slug, filters, title: 'Deneme raporu', description: '', group: 'Deneme' };
  return renderApp(`/panel/satis-raporlari/${slug}?${query}`, {
    ...signedIn,
    routes: {
      ...signedInRoutes(ownerAccess()),
      'GET /sales-reports': [entry],
      'GET /sales-reports/options': { categories: ['Kahve'], devices: ['Kasa 1', 'Kasa 2'], staff: [{ value: 'ali', label: 'Ali' }, { value: 'ayse', label: 'Ayşe' }], methods: [], groups: [], optionGroups: [] },
      [`GET /sales-reports/${slug}`]: { ...entry, columns: [{ key: 'label', label: 'Ad', kind: 'text' }], rows: [{ label: 'Deneme' }], ...over },
    },
  });
}

describe('rapor2 süzgeçleri', () => {
  it('etkin süzgeçler çip olarak görünür, tek tek ya da topluca kalkar; dönem korunur', async () => {
    page('sell-counts', ['range', 'staffs', 'devices', 'q'], {}, `from=2026-01-02&to=2026-01-05&staffs=ali,ayse&q=latte&branchId=${BRANCH_ID}`);
    const chips = await screen.findByRole('group', { name: 'Etkin süzgeçler' });
    await waitFor(() => expect(within(chips).getByText('Personel: Ali, Ayşe')).toBeInTheDocument());
    expect(within(chips).getByText('Ara: latte')).toBeInTheDocument();
    await userEvent.click(within(chips).getByRole('button', { name: 'Tümünü temizle' }));
    await waitFor(() => expect(screen.queryByRole('group', { name: 'Etkin süzgeçler' })).not.toBeInTheDocument());
    expect(screen.getByLabelText('Başlangıç')).toHaveValue('2026-01-02');
  });

  it('personel çoklu seçimi adres kodlamalı listeyle gönderilir', async () => {
    page('sell-counts', ['range', 'staffs']);
    await userEvent.click(await screen.findByLabelText('Personel'));
    await userEvent.click(await screen.findByRole('option', { name: 'Ali' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Ayşe' }));
    const chips = await screen.findByRole('group', { name: 'Etkin süzgeçler' });
    expect(within(chips).getByText('Personel: Ali, Ayşe')).toBeInTheDocument();
  });

  it('seçim raporlarında Zorunlu / İsteğe bağlı sekme olarak durur; yapı raporu tarihsizdir', async () => {
    page('option-groups', ['usage', 'groupBy'], {}, '');
    const tabs = await screen.findByRole('tablist', { name: 'Seçim türü' });
    expect(within(tabs).getByRole('tab', { name: 'Zorunlu' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Başlangıç')).not.toBeInTheDocument();
    await userEvent.click(screen.getByLabelText('Dönem kullanımını göster'));
    expect(await screen.findByLabelText('Başlangıç')).toBeInTheDocument();
  });
});

describe('rapor2 tablolar', () => {
  it('silinenler personel × gün hücresinden o günün silmelerine iner', async () => {
    const { api } = page('removed', ['range', 'groupBy'], {
      columns: [{ key: 'label', label: 'Silen', kind: 'text' }, { key: 'b_2026-01-02', label: '2026-01-02', kind: 'money' }],
      rows: [{ label: 'Ali', 'b_2026-01-02': 3000, 'pair_b_2026-01-02': 2, _cells: { 'b_2026-01-02': { slug: 'removed', params: { staff: 'ali', from: '2026-01-02', to: '2026-01-02' } } } }],
    });
    const cell = await screen.findByRole('button', { name: 'Ali · 2026-01-02 ayrıntısı' });
    expect(cell).toHaveTextContent('30,00');
    await userEvent.click(cell);
    await waitFor(() => expect(api.find('GET', '/sales-reports/removed').at(-1)!.query.get('staff')).toBe('ali'));
    expect(api.find('GET', '/sales-reports/removed').at(-1)!.query.get('to')).toBe('2026-01-02');
  });

  it('masa raporunda açık fiş rozeti ve bugün sütunu', async () => {
    page('tables', ['range'], {
      columns: [{ key: 'table', label: 'Masa', kind: 'text' }, { key: 'open', label: 'Açık fiş', kind: 'number' }, { key: 'today', label: 'Bugün', kind: 'number' }],
      rows: [{ table: 'M1', section: 'Salon', branch: 'Merkez', open: 1, today: 4, net: 0 }, { table: 'M2', section: 'Salon', branch: 'Merkez', open: 0, today: 0, net: 0 }],
    });
    const row = await screen.findByRole('row', { name: /M1/ });
    expect(within(row).getByText('1 açık')).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Bugün' })).toBeInTheDocument();
  });
});

describe('rapor2 grafikler', () => {
  it('yığılmış grafikte lejant toplam ve pay yazar; PNG ve SVG indirilir', () => {
    render(<ReportComparison title="Kanal" kind="money" stacked labels={['A', 'B']} series={[{ name: 'Salon', values: [3000, 1000] }, { name: 'Paket', values: [1000, 0] }]} />);
    const svg = screen.getByRole('img', { name: 'Kanal' });
    expect(svg).toHaveTextContent('Salon · Toplam');
    expect(svg).toHaveTextContent('(%80)');
    const rects = [...svg.querySelectorAll('rect')];
    // İlk günde Paket, Salon'un üstünde durur (aynı x, daha yukarıda).
    expect(rects[2].getAttribute('x')).toBe(rects[0].getAttribute('x'));
    expect(Number(rects[2].getAttribute('y'))).toBeLessThan(Number(rects[0].getAttribute('y')));
    expect(screen.getByRole('button', { name: 'Kanal grafiğini PNG olarak indir' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Kanal grafiğini SVG olarak indir' })).toBeInTheDocument();
  });

  it('tek seri grafikte başlığın yanında toplam ve indirme düğmeleri', () => {
    render(<BarChart title="Net ciro" total="₺84,00" axis={String} points={[{ key: 'a', label: 'a', value: 1, title: 'a', detail: '1' }]} />);
    expect(screen.getByRole('heading', { name: /Net ciro · Toplam ₺84,00/ })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Net ciro grafiğini indir' })).toBeInTheDocument();
  });

  it('Şube satış adetleri raporu şube başına sütun grafiği çizer; sütunun üstünde şube ve adet yazar', async () => {
    page('branch-sell-counts', ['range', 'measure'], { chart: { kind: 'number', labels: ['Merkez', 'Kadıköy'], series: [{ name: 'Adet', values: [15, 5] }] } });
    expect(await screen.findByRole('heading', { name: /Adet · Toplam 20/ })).toBeInTheDocument();
    const svg = screen.getByRole('img', { name: /^Adet/ });
    expect(within(svg).getByText('Merkez')).toBeInTheDocument();
    expect(within(svg).getByText('Kadıköy')).toBeInTheDocument();
    const heights = [...svg.querySelectorAll('path')].map((p) => { const [, bottom, top] = /V?M[\d.]+,([\d.]+) V([\d.]+)/.exec(p.getAttribute('d')!)!; return Number(bottom) - Number(top); });
    expect(heights).toHaveLength(2);
    expect(heights[0]).toBeGreaterThan(heights[1]);
    await userEvent.hover(screen.getByTestId('bar-1'));
    expect(screen.getByRole('tooltip')).toHaveTextContent('Kadıköy5');
  });

  it('dosya adı Türkçe harfleri sadeleştirir', () => {
    expect(chartFileName('Günlük şube cirosu')).toBe('gunluk-sube-cirosu');
  });
});

import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { BRANCH_ID, reply } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';
import { G, KG, WH_BAR, WH_MAIN, baseRoutes, product, signedIn, stockAccess } from './fixtures';
import { defaultRange, otherOut, periodLabel, type ProductTimeline, type TimelinePeriod } from './ProductTimelineChart';
import { todayKey } from './common';

const OTHER_BRANCH = '66666666-6666-4666-8666-666666666666';

const zeroIn = { purchase: 0, transfer: 0, production: 0, countSurplus: 0, initial: 0, adjustment: 0 };
const zeroOut = { sale: 0, waste: 0, production: 0, countLoss: 0, transfer: 0, adjustment: 0 };

const period = (key: string, to: string, over: Partial<TimelinePeriod> = {}): TimelinePeriod => ({
  key,
  from: key,
  to,
  in: { ...zeroIn },
  out: { ...zeroOut },
  totalIn: 0,
  totalOut: 0,
  consumption: 0,
  balance: 0,
  value: { purchase: 0, consumption: 0, waste: 0, totalIn: 0, totalOut: 0 },
  ...over,
});

function timeline(over: Partial<ProductTimeline> = {}): ProductTimeline {
  return {
    product: { id: 'p-un', name: 'Un', code: 'ST000001', unit: 'g' },
    granularity: 'week',
    from: '2026-11-30',
    to: '2026-12-13',
    days: 14,
    branches: [
      { id: BRANCH_ID, name: 'Kadıköy' },
      { id: OTHER_BRANCH, name: 'Moda' },
    ],
    warehouses: [
      { id: WH_MAIN, name: 'Ana depo', branchId: BRANCH_ID, archived: false },
      { id: WH_BAR, name: 'Bar deposu', branchId: BRANCH_ID, archived: false },
      { id: 'w-moda', name: 'Moda depo', branchId: OTHER_BRANCH, archived: false },
    ],
    seesCost: true,
    opening: 2000,
    closing: 19000,
    closingValue: 47500,
    periods: [
      period('2026-11-30', '2026-12-06', {
        in: { ...zeroIn, purchase: 25000 },
        out: { ...zeroOut, sale: 4000, waste: 500 },
        totalIn: 25000,
        totalOut: 4500,
        consumption: 4500,
        balance: 22500,
        value: { purchase: 62500, consumption: 11250, waste: 1250, totalIn: 62500, totalOut: 11250 },
      }),
      period('2026-12-07', '2026-12-13', {
        out: { ...zeroOut, sale: 3000, transfer: 500 },
        totalOut: 3500,
        consumption: 3000,
        balance: 19000,
        value: { purchase: 0, consumption: 7500, waste: 0, totalIn: 0, totalOut: 8750 },
      }),
    ],
    totals: {
      in: { ...zeroIn, purchase: 25000 },
      out: { ...zeroOut, sale: 7000, waste: 500, transfer: 500 },
      totalIn: 25000,
      totalOut: 8000,
      consumption: 7500,
      avgDailyConsumption: 535.7143,
      value: { purchase: 62500, consumption: 18750, waste: 1250, totalIn: 62500, totalOut: 20000 },
    },
    ...over,
  };
}

const detail = () => ({
  product: product({ unit: G, displayUnit: KG }),
  levels: [],
  byBranch: [],
  summary: { quantity: 19000, stockValue: 47500, critical: false, movementCount: 4, lastMovementAt: null, entryCount: 1, lastEntry: null, waste30: { count: 1, quantity: 500, cost: 1250 } },
  canManage: true,
});

const routes = (tl: unknown) => ({ ...baseRoutes(stockAccess()), 'GET /stock/products/p-un': detail(), 'GET /stock/products/p-un/timeline': tl });

describe('ürün zaman grafiği', () => {
  it('saf yardımcılar: dönem etiketi, diğer çıkış ve varsayılan aralık', () => {
    expect(periodLabel({ key: '2026-12-07', from: '2026-12-07', to: '2026-12-13' }, 'week')).toBe('7 Ara');
    expect(periodLabel({ key: '2026-12-01', from: '2026-12-01', to: '2026-12-31' }, 'month')).toBe('Ara 26');
    expect(periodLabel({ key: '2026-12-09', from: '2026-12-09', to: '2026-12-09' }, 'day')).toBe('9');
    expect(otherOut({ out: { ...zeroOut, countLoss: 1, transfer: 2, adjustment: 3, sale: 100 } })).toBe(6);
    expect(defaultRange('day', '2026-12-31')).toEqual({ from: '2026-12-02', to: '2026-12-31' });
    expect(defaultRange('week', '2026-12-31').from).toBe('2026-10-09');
  });

  it('sekme açılınca haftalık grafik, özet kutuları ve erişilebilir tablo görünür; miktarlar gösterim biriminde', async () => {
    const { api } = renderApp('/panel/stok/urunler/p-un?sekme=grafik', { ...signedIn, routes: routes(timeline()) });
    expect(await screen.findByRole('tab', { name: 'Zaman grafiği', selected: true })).toBeInTheDocument();
    const table = await screen.findByRole('table', { name: 'Dönemlere göre giriş, tüketim ve bakiye' });
    const call = api.find('GET', '/stock/products/p-un/timeline')[0];
    expect(call.query.get('granularity')).toBe('week');
    expect(call.query.get('from')).toBe(defaultRange('week', todayKey()).from);
    expect(call.query.get('to')).toBe(todayKey());

    expect(screen.getByRole('img', { name: /toplam giriş 25 kg, tüketim 7,5 kg, zayi 0,5 kg; dönem sonu bakiye 19 kg/ })).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Toplam giriş' })).getByText('25 kg')).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Toplam tüketim' })).getByText(/187,50/)).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Ortalama günlük tüketim' })).getByText('0,5357 kg')).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Dönem sonu bakiye' })).getByText('Dönem başı 2 kg')).toBeInTheDocument();

    const rows = within(table).getAllByRole('row');
    expect(rows).toHaveLength(4); // başlık + 2 dönem + toplam
    expect(within(rows[1]).getByText('22,5')).toBeInTheDocument();
    expect(within(rows[2]).getByText('0,5')).toBeInTheDocument(); // transfer çıkışı "diğer çıkış"ta
    expect(within(rows[3]).getByText('Toplam')).toBeInTheDocument();
    expect(within(table).getByRole('columnheader', { name: 'Tüketim maliyeti' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Excel' })).toBeEnabled();
  });

  it('gün seçilince aralık 30 güne döner; şube ve depo süzgeci isteğe yazılır', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/stok/urunler/p-un?sekme=grafik', { ...signedIn, routes: routes(timeline()) });
    await screen.findByRole('table', { name: 'Dönemlere göre giriş, tüketim ve bakiye' });
    await user.click(screen.getByRole('button', { name: 'Gün' }));
    await waitFor(() => expect(api.find('GET', '/stock/products/p-un/timeline').at(-1)!.query.get('granularity')).toBe('day'));
    expect(api.find('GET', '/stock/products/p-un/timeline').at(-1)!.query.get('from')).toBe(defaultRange('day', todayKey()).from);

    await user.click(screen.getByLabelText('Şube'));
    await user.click(await screen.findByRole('option', { name: 'Moda' }));
    await waitFor(() => expect(api.find('GET', '/stock/products/p-un/timeline').at(-1)!.query.get('branchId')).toBe(OTHER_BRANCH));
    await user.click(screen.getByLabelText('Depo'));
    expect(screen.queryByRole('option', { name: 'Ana depo' })).not.toBeInTheDocument();
    await user.click(await screen.findByRole('option', { name: 'Moda depo' }));
    await waitFor(() => expect(api.find('GET', '/stock/products/p-un/timeline').at(-1)!.query.get('warehouseId')).toBe('w-moda'));
  });

  it('hareket yoksa boş durum ve dışa aktarma kapalı; maliyet görmeyene tutar sütunu yok', async () => {
    const empty = timeline({
      opening: 3000,
      closing: 3000,
      seesCost: false,
      closingValue: null,
      periods: [period('2026-11-30', '2026-12-06', { balance: 3000, value: null })],
      totals: { in: { ...zeroIn }, out: { ...zeroOut }, totalIn: 0, totalOut: 0, consumption: 0, avgDailyConsumption: 0, value: null },
    });
    renderApp('/panel/stok/urunler/p-un?sekme=grafik', { ...signedIn, routes: routes(empty) });
    expect(await screen.findByText('Bu aralıkta hareket yok')).toBeInTheDocument();
    expect(screen.getByText(/Bakiye aralık boyunca 3 kg olarak kaldı/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'CSV' })).toBeDisabled();
    expect(screen.queryByRole('table', { name: 'Dönemlere göre giriş, tüketim ve bakiye' })).not.toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Toplam tüketim' })).getByText('Satış, zayi ve sayım farkı')).toBeInTheDocument();
  });

  it('sunucu hatası gösterilir', async () => {
    renderApp('/panel/stok/urunler/p-un?sekme=grafik', {
      ...signedIn,
      routes: routes(reply(400, { statusCode: 400, message: 'Bu aralık 400 dönemden uzun; aralığı daraltın ya da haftalık / aylık görünümü seçin.' })),
    });
    expect(await screen.findByText(/400 dönemden uzun/)).toBeInTheDocument();
  });
});

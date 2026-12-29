/** Franchise günlük raporunda aralık, şehir toplamları ve Excel (docs/sozlesme/ag-raporlari.md). */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { fireEvent } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import type { DailyCity } from '../../../lib/franchiseOffice';
import { ACCOUNT_ID, type FakeRequest, ownerAccess, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';

const money = { net: 4000000, receipts: 40, avgBasket: 100000, discount: 0, treat: 0, cancelledCount: 0, cancelledTotal: 0, returnCount: 0, returnTotal: 0, prevNet: 2000000, change: 100, currency: 'TRY', currencies: ['TRY'], currencyTotals: [] };
const city = (name: string | null, over: Partial<DailyCity> = {}): DailyCity => ({ ...money, city: name, branchCount: 2, share: 60, ...over });

function open(search: string, cities?: DailyCity[]) {
  const access = ownerAccess();
  access.account.businessModel = 'FRANCHISE';
  return renderApp(`/panel/raporlar/franchise-gunluk?${search}`, {
    token: 'tok', accountId: ACCOUNT_ID,
    routes: {
      ...signedInRoutes(access),
      'GET /franchise-daily': (r: FakeRequest) => {
        const [from, to] = [r.query.get('from'), r.query.get('to')];
        const range = cities && from && to ? { from, to, compareFrom: '2026-11-24', compareTo: '2026-11-30', days: 7 } : {};
        return {
          ...money, day: range.to ?? r.query.get('day') ?? '2026-12-21', compareDay: '2026-12-14', totals: money, alertCount: 1, silentCount: 0,
          rows: [{ ...money, branchId: '1', branch: 'Kordon', business: 'Kafe', rank: 1, share: 100, alerts: ['Satış yok'], prevReceipts: 1 }], ...range, ...(cities ? { cities } : {}),
        };
      },
      'GET /franchise-daily/export': 'dosya',
    },
  });
}

it('aralığı tek istekte iki uçla ister, kıyası ve şehir toplamlarını yazar', async () => {
  const { api } = open('bas=2026-12-01&bit=2026-12-07', [city('İstanbul'), city(null, { branchCount: 1, share: 40 })]);
  const table = await screen.findByRole('table', { name: 'Şehir toplamları' });
  expect(within(table).getByText('İstanbul')).toBeInTheDocument();
  expect(within(table).getByText('Şehir girilmemiş')).toBeInTheDocument();
  expect(within(table).getByRole('columnheader', { name: 'Önceki dönem' })).toBeInTheDocument();
  expect(screen.getByText(/\(7 gün\) · kıyas:/)).toBeInTheDocument();
  expect(screen.getByRole('alert')).toHaveTextContent('önceki dönemin çok altında');
  const query = api.find('GET', '/franchise-daily').at(-1)!.query;
  expect(Object.fromEntries(query)).toEqual({ from: '2026-12-01', to: '2026-12-07' });
});

it('31 günden uzun ve ters aralığı göndermez, nedenini yazar', async () => {
  const { api } = open('bas=2026-12-01&bit=2026-12-07', [city('İzmir')]);
  const start = await screen.findByLabelText('Başlangıç');
  const before = api.find('GET', '/franchise-daily').length;
  fireEvent.change(start, { target: { value: '2026-11-06' } });
  expect(await screen.findByText('En çok 31 gün seçilebilir.')).toBeInTheDocument();
  fireEvent.change(start, { target: { value: '2026-12-09' } });
  expect(await screen.findByText('Bitiş günü başlangıçtan önce olamaz.')).toBeInTheDocument();
  expect(api.find('GET', '/franchise-daily')).toHaveLength(before);
  fireEvent.change(start, { target: { value: '2026-11-07' } });
  await waitFor(() => expect(api.find('GET', '/franchise-daily').at(-1)!.query.get('from')).toBe('2026-11-07'));
});

it('tek günden aralığa geçer; Excel ekrandaki dönemi indirir', async () => {
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:x', revokeObjectURL: () => undefined }));
  const { api } = open('gun=2026-12-20', [city('İzmir')]);
  await userEvent.click(await screen.findByLabelText('Dönem'));
  await userEvent.click(await screen.findByRole('option', { name: 'Tarih aralığı' }));
  await waitFor(() => expect(api.find('GET', '/franchise-daily').at(-1)!.query.get('from')).toBe('2026-12-14'));
  const excel = screen.getByRole('button', { name: 'Excel' });
  await waitFor(() => expect(excel).toBeEnabled());
  await userEvent.click(screen.getByRole('button', { name: 'Excel' }));
  await waitFor(() => expect(api.find('GET', '/franchise-daily/export')).toHaveLength(1));
  expect(Object.fromEntries(api.find('GET', '/franchise-daily/export')[0].query)).toEqual({ from: '2026-12-14', to: '2026-12-20' });
});

it('birimi farklı şehir toplamlarını toplamadan ayrı satır yazar', async () => {
  const part = (currency: string, net: number) => ({ ...money, currency, net });
  open('gun=2026-12-20', [city('İzmir', { currency: null, net: null, currencies: ['EUR', 'TRY'], currencyTotals: [part('EUR', 12500), part('TRY', 5000)] }), city(null)]);
  const table = await screen.findByRole('table', { name: 'Şehir toplamları' });
  expect(within(table).getByText('İzmir · EUR').closest('tr')).toHaveTextContent('€125,00');
  expect(within(table).getByText('İzmir · TRY').closest('tr')).toHaveTextContent('₺50,00');
});

it('eski sunucuda yalnız tek gün kalır', async () => {
  open('gun=2026-12-20');
  await screen.findByText('Kordon');
  expect(screen.queryByLabelText('Dönem')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Excel' })).toBeNull();
  expect(screen.getByLabelText('Gün')).toHaveValue('2026-12-20');
});

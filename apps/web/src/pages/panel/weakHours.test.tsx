import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { LaborCostReport } from '../../api/types';
import type { WeakHour, WeakHoursReport } from '../../lib/weakHours';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, ownerAccess, reply, signedInRoutes } from '../../test/fakeApi';
import { renderApp } from '../../test/render';

const cell = { cost: 300_000, minutes: 3000, plannedCost: 0, plannedMinutes: 0, net: 1_000_000, ratio: 30 };
const branch = (id: string, name: string) => ({ id, name, businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe', salesVisible: true, ...cell });
const report = (branches = [branch(BRANCH_ID, 'Kadıköy')]): LaborCostReport => ({ from: '2026-11-23', to: '2026-12-11', groupBy: 'week', timeZone: 'Europe/Istanbul', asOf: '2026-12-11T12:00:00Z', salesVisible: true, branches, total: cell, periods: [], people: [], hiddenPeople: 0, missingRates: [] });
const hour = (over: Partial<WeakHour> = {}): WeakHour => ({ kind: 'START', weekdays: [2, 3], startMinute: 540, endMinute: 660, sales: 50_000, kept: 30_000, cost: 40_000, weeklyGap: 20_000, people: 2, affordable: 1, lostDays: 15, days: 16, ...over });
const weak = (over: Partial<WeakHoursReport> = {}): WeakHoursReport => ({ branchId: BRANCH_ID, weeks: 8, from: '2026-10-16', to: '2026-12-10', currency: 'TRY', status: 'OK', materialPct: 40, days: 56, plannedDays: 0, missingRates: 0, monthlyPct: 0, weeklyGap: 20_000, items: [hour()], ...over });
const open = (answer: unknown, branches?: ReturnType<typeof branch>[]) =>
  renderApp('/panel/personel-maliyeti', { token: 'tok', accountId: ACCOUNT_ID, routes: { ...signedInRoutes(ownerAccess()), 'GET /reports/labor-cost': report(branches), 'GET /reports/labor-cost/weak-hours': answer } as never });
const box = () => screen.findByRole('region', { name: 'Masrafını çıkarmayan saatler' });

describe('masrafını çıkarmayan saatler', () => {
  it('gün, saat, eksik kalan para ve yettiği kişiyi yazar; fazlası açılınca görünür', async () => {
    const { api } = open(weak({ weeklyGap: 50_000, monthlyPct: 50, missingRates: 1, plannedDays: 3, items: [hour(), hour({ kind: 'END', weekdays: [1, 2, 3, 4, 5, 6, 7], startMinute: 1380, endMinute: 0 }), hour({ weekdays: [5] }), hour({ weekdays: [6], kind: 'MIDDLE' })] }));
    const b = await box();
    await waitFor(() => expect(b).toHaveTextContent('Salı, Çarşamba09:00–11:00 (açılış saatleri)Bir günde satış ₺500,00, malzeme düşünce kalan ₺300,00, personel maliyeti ₺400,00. Haftada ₺200,00 eksik kalıyor.'));
    expect(b).toHaveTextContent('haftada toplam ₺500,00 eksik kalıyor');
    expect(b).toHaveTextContent('Ortalama çalışan kişi: 2. Kalan paranın yettiği kişi: 1. Bakılan 16 günün 15 gününde böyleydi.');
    expect(b).toHaveTextContent('Her gün23:00–00:00 (kapanış saatleri)');
    expect(b).toHaveTextContent(/1 kişinin ücreti girilmemiş.*3 günde vardiya planı.*%50 kadarı aylık ücretlilerin/);
    expect(b).toHaveTextContent('bir kişi eksik çalışmayı deneyin');
    expect(within(b).getAllByRole('listitem')).toHaveLength(3);
    await userEvent.click(within(b).getByRole('button', { name: 'Hepsini göster (4)' }));
    expect(within(b).getAllByRole('listitem')).toHaveLength(4);
    expect(within(b).getByRole('link', { name: 'Vardiya planını aç' })).toBeInTheDocument();
    expect(api.find('GET', '/reports/labor-cost/weak-hours')[0].query.get('branchId')).toBe(BRANCH_ID);
  });
  it('malzeme bilinmiyorsa düşülmediğini, bulunmadıysa bulunmadığını, ücret yoksa nedenini söyler', async () => {
    const first = open(weak({ materialPct: null, items: [] }));
    await waitFor(async () => expect(await box()).toHaveTextContent(/bir saat bulunmadı.*Malzeme gideri bilinmediği için düşülmedi/));
    first.unmount();
    open(weak({ status: 'NO_RATES', items: [] }));
    await waitFor(async () => expect(await box()).toHaveTextContent('ücreti girilmemiş'));
  });
  it('tek kişi çalışıyorsa bir kişi eksik çalışmayı önermez', async () => {
    open(weak({ items: [hour({ people: 1, affordable: 0 })] }));
    await waitFor(async () => expect(await box()).toHaveTextContent('tek kişi çalışıyor: azaltmak kapatmak demektir'));
    expect(await box()).not.toHaveTextContent('bir kişi eksik');
  });
  it('şube seçilmeden sormaz; eski sunucuda görünmez', async () => {
    const first = open(weak(), [branch(BRANCH_ID, 'Kadıköy'), branch('66666666-6666-4666-8666-666666666666', 'Moda')]);
    expect(await box()).toHaveTextContent('bir şube seçin');
    expect(first.api.find('GET', '/reports/labor-cost/weak-hours')).toHaveLength(0);
    await userEvent.click(within(await box()).getByRole('combobox', { name: 'Şube' }));
    await userEvent.click(screen.getByRole('option', { name: 'Moda' }));
    await waitFor(() => expect(first.api.find('GET', '/reports/labor-cost/weak-hours')[0]?.query.get('branchId')).toBe('66666666-6666-4666-8666-666666666666'));
    await waitFor(async () => expect(await box()).toHaveTextContent('Haftada'));
    first.unmount();
    open(() => reply(404, { message: 'Cannot GET' }));
    await screen.findByText('Haftalara göre');
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Masrafını çıkarmayan saatler' })).not.toBeInTheDocument());
  });
});

import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { ACCOUNT_ID, ownerAccess, reply, signedInRoutes } from '../../test/fakeApi';
import { renderApp } from '../../test/render';
import type { LeaveBacklogList, LeaveBacklogRow } from './leave/LeaveBacklog';

const row = (over: Partial<LeaveBacklogRow> = {}): LeaveBacklogRow => ({
  membershipId: 'm-1', personName: 'Ayşe Yılmaz', branchNames: ['Kadıköy'], kind: 'OLD', left: 22, old: 8, lost: 0, renewsOn: '2027-08-01', cost: 2200000,
  window: { from: '2027-01-18', to: '2027-01-28', workDays: 10, away: 0, awaySameRole: 0, sales: 0.82 }, canAssign: true, ...over,
});
const empty = { asOf: '2027-01-01', rows: [], totals: { people: 0, noHireDate: 0, entitled: 0, used: 0, pending: 0, remaining: 0, negative: 0, highRemaining: 0 }, canManage: true };

function open(rows: LeaveBacklogRow[] | null, debt: LeaveBacklogList['debt'] = { amount: 5000000, people: 4, noRate: 1 }, extra = {}, unknown: LeaveBacklogList['unknown'] = []) {
  const { api } = renderApp('/panel/izinler?sekme=bakiyeler', { token: 'tok', accountId: ACCOUNT_ID, routes: {
    ...signedInRoutes(ownerAccess()),
    'GET /leave-balances': empty,
    'GET /leave-balances/backlog': rows ? { today: '2027-01-01', maxCarryDays: null, rows, unknown, debt } : reply(400, { message: 'uuid' }),
    'GET /leaves': [], 'GET /members': [],
    ...extra,
  } });
  return api;
}
const card = () => screen.findByRole('region', { name: 'İzne çıkması gerekenler' });

describe('izne çıkması gerekenler', () => {
  it('nedeni, tutarı ve uygun tarihi yazar', async () => {
    open([
      row(),
      row({ membershipId: 'm-2', personName: 'Can', kind: 'LOST', left: 14, lost: 9, renewsOn: '2027-03-01', cost: null, window: null }),
      row({ membershipId: 'm-3', personName: 'Ece', kind: 'SOON', left: 7, old: 0, renewsOn: '2027-02-10', cost: null, canAssign: false, window: { from: '2027-02-01', to: '2027-02-08', workDays: 7, away: 2, awaySameRole: 1, sales: 1.2 } }),
      row({ membershipId: 'm-4', personName: 'Deniz' }),
    ]);
    const c = await card();
    const items = within(c).getAllByRole('listitem');
    expect(items).toHaveLength(3);
    expect(items[0]).toHaveTextContent(/22 gün.*8 günü önceki yıllardan kalma\. Bugün ayrılsa kalan izni için yaklaşık .*22\.000.* ödenir/);
    expect(items[0]).toHaveTextContent(/10 iş günü\. O günlerde şubede izinli yok\. Geçen yıl bu günler ortalamadan %18 sakindi/);
    expect(items[1]).toHaveTextContent(/9 günü yeni izin yılına geçmeyecek.*boş hafta kalmadı/);
    expect(items[2]).toHaveTextContent(/yeni hakkı doğuyor.*2 kişi daha izinli; 1 kişi aynı görevden.*%20 yoğundu/);
    expect(within(c).getAllByRole('button', { name: /için bu tarihe izin ata/ })).toHaveLength(1);
    expect(c).toHaveTextContent(/yaklaşık .*50\.000.*1 kişinin ücreti girilmemiş/);
    await userEvent.click(within(c).getByRole('button', { name: 'Hepsini göster (4)' }));
    expect(within(c).getAllByRole('listitem')).toHaveLength(4);
  });
  it('tek dokunuşla önerilen tarihler dolu açılır ve izin atanır', async () => {
    const api = open([row()], null, {
      'GET /leaves/preview': { membershipId: 'm-1', personName: 'Ayşe Yılmaz', calendarDays: 11, workDays: 10, hourly: false, dailyMinutes: 450, offDays: [], paid: true, deductsBalance: true, balance: null, overlap: null, shifts: [] },
      'GET /leave-settings': { types: [], policy: {}, defaults: {}, policyCustomized: false, legalNote: '', canEdit: true },
      'POST /leaves/assign': { removedShifts: 0, keptShifts: 0 },
    });
    await userEvent.click(within(await card()).getByRole('button', { name: 'Ayşe Yılmaz için bu tarihe izin ata' }));
    const d = await screen.findByRole('dialog', { name: 'İzin ata' });
    expect(within(d).getByLabelText('Başlangıç')).toHaveValue('2027-01-18');
    expect(within(d).getByLabelText('Bitiş')).toHaveValue('2027-01-28');
    await userEvent.click(within(d).getByRole('button', { name: 'İzni ata' }));
    await waitFor(() => expect(api.find('POST', '/leaves/assign')[0].body).toMatchObject({ membershipId: 'm-1', type: 'ANNUAL', startDate: '2027-01-18', endDate: '2027-01-28' }));
    expect(await screen.findByText('İzin atandı.')).toBeInTheDocument();
  });
  it('önceki izni bilinmeyen kişiyi ayrı söyler, kişi sayfasına götürür', async () => {
    open([], null, {}, ['Ali', 'Banu', 'Cem', 'Derya'].map((n) => ({ membershipId: `m-${n}`, personName: n })));
    const c = await card();
    expect(c).toHaveTextContent(/Birikmiş izni olan yok\..*4 kişinin uygulamaya eklenmeden önce/);
    expect(within(c).getByRole('link', { name: 'Ali' })).toHaveAttribute('href', '/panel/kisiler/m-Ali?sekme=izinler');
    await userEvent.click(within(c).getByRole('button', { name: '1 kişi daha' }));
    expect(within(c).getByRole('link', { name: 'Derya' })).toBeInTheDocument();
  });
  it('söylenecek kişi yoksa ya da sunucu eskiyse görünmez', async () => {
    open(null);
    expect(await screen.findByText('Bakiyesini görebileceğiniz kişi yok.')).toBeInTheDocument();
    expect(screen.queryByText('İzne çıkması gerekenler')).not.toBeInTheDocument();
    expect(screen.queryByText('uuid')).not.toBeInTheDocument();
  });
});

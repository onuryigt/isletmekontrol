import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { MyAccess } from '../../../api/types';
import { fmtDate } from '../../../lib/format';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, ownerAccess, reply, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';
import type { TableFitReport } from './TableFit';

const MODA = '66666666-6666-4666-8666-666666666666';
const branch = (id: string, name: string) => ({ id, name, businessId: BUSINESS_ID, archivedAt: null });
const fit = (over: Partial<TableFitReport> = {}): TableFitReport => ({ branchId: BRANCH_ID, from: '2026-11-06', to: '2026-12-31', planChanged: null, sameSeats: null, status: 'OK', guestPct: 96, fullDays: 12, fullMinutes: 95, peakHour: 19, weekdays: [5, 6], emptySeatPct: 31, sizes: [{ seats: 2, tables: 6, avgGuests: 1.7, halfPct: 30, split: 0 }, { seats: 4, tables: 8, avgGuests: 2.8, halfPct: 63, split: 2 }], ...over });
function open(answer: unknown, { branches = [branch(BRANCH_ID, 'Kadıköy')], slug = 'tables' } = {}) {
  const entry = { slug, filters: ['range'], title: 'Masa raporu', description: '', group: 'Salon' };
  const a = ownerAccess();
  return renderApp(`/panel/satis-raporlari/${slug}?from=2026-12-01&to=2026-12-31`, {
    token: 'tok',
    accountId: ACCOUNT_ID,
    routes: {
      ...signedInRoutes({ ...a, permissions: { ...a.permissions, POS_MANAGE: 'ACCOUNT', SALES_VIEW: 'ACCOUNT' } } as MyAccess),
      'GET /branches': branches,
      'GET /sales-reports': [entry],
      'GET /sales-reports/options': { categories: [], devices: [], staff: [], methods: [], groups: [], optionGroups: [] },
      [`GET /sales-reports/${slug}`]: { ...entry, columns: [{ key: 'table', label: 'Masa', kind: 'text' }], rows: [{ table: 'M1', section: 'Salon' }] },
      'GET /pos/tables/fit': answer,
    } as never,
  });
}
const box = () => screen.findByRole('region', { name: 'Masalar misafire uyuyor mu' });

describe('masalar misafire uyuyor mu', () => {
  it('bölünecek masayı, doluluğu ve hangi masaya kaç kişi oturduğunu yazar', async () => {
    const { api } = open(fit());
    const b = await box();
    await waitFor(() => expect(b).toHaveTextContent('4 kişilik 2 masayı ikiye bölerseniz, masalar doluyken 2 masa daha açılır.'));
    expect(b).toHaveTextContent(`${fmtDate('2026-11-06')} gününden beri masalar 12 gün doldu; o günlerde ortalama 95 dakika dolu kaldı. En çok dolan günler: Cuma, Cumartesi. En dolu saat: 19:00–20:00. O sırada sandalyelerin %31 kadarı boştu.`);
    const rows = within(b).getAllByRole('listitem');
    expect(rows[0]).toHaveTextContent(/^2 kişilik 6 masa: doluyken ortalama 1,7 kişi oturdu\.\s*$/);
    expect(rows[1]).toHaveTextContent('4 kişilik 8 masa: doluyken ortalama 2,8 kişi oturdu. %63 kadarında en çok 2 kişi vardı.');
    expect(within(b).getByRole('link', { name: 'Masa planını aç' })).toHaveAttribute('href', '/panel/satis-ekrani/salon');
    expect(b).not.toHaveTextContent('bütün masalar');
    expect(api.find('GET', '/pos/tables/fit')[0].query.get('branchId')).toBe(BRANCH_ID);
  });

  it('bölmek işe yaramıyorsa önermez; söylenemiyorsa nedenini yazar', async () => {
    const cases: [Partial<TableFitReport>, string][] = [
      [{ sizes: [{ seats: 4, tables: 8, avgGuests: 3.6, halfPct: 10, split: 0 }], sameSeats: 4 }, 'bölmeye değecek masa yok'],
      [{ status: 'NOT_FULL', fullDays: 2, sizes: [] }, 'yalnız 2 gün doldu'],
      [{ status: 'NO_GUESTS', guestPct: 20, sizes: [] }, 'yalnız %20 kadarında kişi sayısı girilmiş'],
      [{ status: 'PLAN_CHANGED', planChanged: '2026-12-30', sizes: [] }, `Masa planı ${fmtDate('2026-12-30')} günü değişti`],
    ];
    for (const [over, text] of cases) {
      const { unmount } = open(fit(over));
      await waitFor(async () => expect(await box()).toHaveTextContent(text));
      expect(await box()).not.toHaveTextContent('ikiye bölerseniz');
      unmount();
    }
  });

  it('şube seçilmeden sormaz; eski sunucuda, masasız şubede ve başka raporda görünmez', async () => {
    const first = open(fit(), { branches: [branch(BRANCH_ID, 'Kadıköy'), branch(MODA, 'Moda')] });
    expect(await box()).toHaveTextContent('bir şube seçin');
    expect(first.api.find('GET', '/pos/tables/fit')).toHaveLength(0);
    await userEvent.click(within(await box()).getByRole('combobox', { name: 'Şube' }));
    await userEvent.click(screen.getByRole('option', { name: 'Moda' }));
    await waitFor(() => expect(first.api.find('GET', '/pos/tables/fit')[0]?.query.get('branchId')).toBe(MODA));
    first.unmount();
    for (const [answer, slug] of [[() => reply(404, { message: 'Cannot GET' }), 'tables'], [() => reply(403, { message: 'Yetki yok', code: 'MODULE_DISABLED' }), 'tables'], [fit({ status: 'FEW_TABLES', sizes: [] }), 'tables'], [fit(), 'tables-none']] as const) {
      const { unmount } = open(answer, { slug });
      await screen.findByText('M1');
      await waitFor(() => expect(screen.queryByRole('region', { name: 'Masalar misafire uyuyor mu' })).not.toBeInTheDocument());
      unmount();
    }
  });
});

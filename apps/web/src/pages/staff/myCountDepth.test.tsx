import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { MyCounts } from '../../api/types';
import { emptyDraft } from '../../lib/counts';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, signedInRoutes, staffAccess } from '../../test/fakeApi';
import { renderApp } from '../../test/render';
import { cashOutTotal, countProgress, missingText, recentCounts } from './myCountInsights';

const today = '2026-12-12';
const counts = [
  { id: 'c1', businessDate: '2026-12-10', submittedAt: '2026-12-10T19:00:00Z', countedByName: 'Mehmet Kaya', mine: false },
  { id: 'c2', businessDate: '2026-12-11', submittedAt: '2026-12-11T19:30:00Z', countedByName: 'Ayşe', mine: true },
];
const mine: MyCounts = {
  branches: [
    {
      id: BRANCH_ID, name: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe', today, dates: [today, '2026-12-11'],
      templates: [
        {
          id: 't1', name: 'Kapanış', counts,
          items: [
            { id: 'i-kasa', kind: 'CASH', name: 'Kasa', unit: null },
            { id: 'i-sut', kind: 'ITEM', name: 'Süt', unit: 'lt' },
            { id: 'i-simit', kind: 'ITEM', name: 'Simit', unit: null },
          ],
        },
      ],
    },
  ],
};

describe('personel sayım derinliği', () => {
  it('ilerleme, boş kalanlar, kasadan çıkan toplamı ve son sayımlar', () => {
    const items = [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }, { id: 'c', name: 'C' }, { id: 'd', name: 'D' }, { id: 'e', name: 'E' }];
    const p = countProgress(items, { a: { ...emptyDraft(), counted: '3' }, b: { ...emptyDraft(), counted: ' ' } });
    expect(p).toEqual({ filled: 1, total: 5, missing: ['B', 'C', 'D', 'E'] });
    expect(missingText(p.missing)).toBe('Boş kalan: B, C, D ve 1 kalem daha');
    expect(missingText([])).toBeNull();
    expect(cashOutTotal({ ...emptyDraft(), cashOuts: [{ amount: '20,50', note: 'x' }, { amount: 'abc', note: '' }, { amount: '100', note: 'y' }] })).toBe(120.5);
    expect(recentCounts({ counts }).map((c) => c.id)).toEqual(['c2', 'c1']);
  });

  it('ekranda ilerleme ve son sayımlar görünür; beklenen değer yine görünmez', async () => {
    const a = staffAccess();
    a.permissions.COUNT_SUBMIT = 'OWN';
    const user = userEvent.setup();
    renderApp('/m/sayim', { token: 'tok', accountId: ACCOUNT_ID, routes: { ...signedInRoutes(a), 'GET /counts/my': mine } });
    await user.type(await screen.findByLabelText('Süt'), '12');
    expect(screen.getByText('3 kalemden 1 tanesi girildi. Boş kalan: Kasa, Simit.')).toBeInTheDocument();
    expect(screen.getByRole('progressbar', { name: 'Sayım ilerlemesi' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Kasadan çıkan para ekle' }));
    await user.type(screen.getByLabelText('Tutar (TL)'), '45');
    expect(screen.getByText('Kasadan çıkan toplam: 45,00 TL')).toBeInTheDocument();
    const recent = screen.getByRole('region', { name: 'Son sayımlar' });
    expect(within(recent).getByText(/^Siz · /)).toBeInTheDocument();
    expect(within(recent).getByText(/^Mehmet Kaya · /)).toBeInTheDocument();
    expect(screen.queryByText(/beklenen:/i)).not.toBeInTheDocument();
  });
});

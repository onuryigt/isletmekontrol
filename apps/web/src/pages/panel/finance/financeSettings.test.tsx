/** Gider ve kasa ayarları: sekme, işletme ve arşiv görünümü adreste (57. aşama). */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { MyAccess } from '../../../api/types';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, ownerAccess, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };

function financeAccess(): MyAccess {
  const a = ownerAccess();
  return { ...a, permissions: { ...a.permissions, FINANCE_VIEW: 'ACCOUNT', FINANCE_MANAGE: 'ACCOUNT' }, modules: { FINANCE: true } } as MyAccess;
}

const line = (id: string, name: string, archivedAt: string | null, kind = 'CARD') => ({ id, businessId: BUSINESS_ID, name, builtIn: false, sortOrder: 0, archivedAt, kind, kindLabel: kind === 'CASH' ? 'Nakit' : 'Kart', labelMatch: [] });
const category = (id: string, name: string, archivedAt: string | null) => ({ id, businessId: BUSINESS_ID, name, builtIn: true, sortOrder: 0, archivedAt });

const routes = () => ({
  ...signedInRoutes(financeAccess()),
  'GET /finance/branch-settings': {
    items: [{ branchId: BRANCH_ID, branchName: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe', canManage: true, closingRequired: true, reminderHour: 10, staleAfterHours: 6, closingTolerance: 100, dailyEmailEnabled: false }],
  },
  'GET /finance/meta': { paymentMethods: [], lineKinds: [{ key: 'CASH', label: 'Nakit' }, { key: 'CARD', label: 'Kart' }], denominations: [] },
  'GET /finance/payment-lines': { canManage: true, items: [line('l1', 'Nakit', null, 'CASH'), line('l2', 'Kredi kartı', null), line('l3', 'Eski POS', '2026-11-01T10:00:00Z')] },
  'GET /finance/categories': { canManage: true, items: [category('c1', 'Kira', null), category('c2', 'Reklam', '2026-10-01T10:00:00Z')] },
  'POST /finance/payment-lines/l2/archive': line('l2', 'Kredi kartı', '2026-12-13T10:00:00Z'),
  'POST /finance/payment-lines/l2/restore': line('l2', 'Kredi kartı', null),
  'POST /finance/payment-lines/l3/restore': line('l3', 'Eski POS', null),
});

const searchOf = () => new URLSearchParams(screen.getByTestId('location').getAttribute('data-search') ?? '');

describe('gider ve kasa ayarları', () => {
  it('kalemler sekmesi ve arşiv görünümü adrese yazılır; arşivde yalnızca arşivliler görünür', async () => {
    renderApp('/panel/finans/ayarlar', { ...signedIn, routes: routes() });
    await userEvent.click(await screen.findByRole('tab', { name: 'Kalemler ve kategoriler' }));
    expect(searchOf().get('sekme')).toBe('kalemler');
    expect(await screen.findByText('Kredi kartı')).toBeInTheDocument();
    expect(screen.queryByText(/Eski POS/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Reklam/)).not.toBeInTheDocument();
    await userEvent.click(await screen.findByRole('tab', { name: 'Arşiv (2)' }));
    expect(searchOf().get('arsiv')).toBe('1');
    expect(await screen.findByText(/Eski POS/)).toBeInTheDocument();
    expect(screen.getByText(/Reklam/)).toBeInTheDocument();
    expect(screen.queryByText('Kredi kartı')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Kategori ekle' })).not.toBeInTheDocument();
  });

  it('adresten arşiv görünümüyle açılır; geri alınca istek gider', async () => {
    const { api } = renderApp('/panel/finans/ayarlar?sekme=kalemler&arsiv=1', { ...signedIn, routes: routes() });
    await userEvent.click(await screen.findByRole('button', { name: 'Eski POS: geri al' }));
    await waitFor(() => expect(api.find('POST', '/finance/payment-lines/l3/restore')).toHaveLength(1));
  });

  it('arşivledikten sonra hemen geri alınabilir', async () => {
    const { api } = renderApp('/panel/finans/ayarlar?sekme=kalemler', { ...signedIn, routes: routes() });
    await userEvent.click(await screen.findByRole('button', { name: 'Kredi kartı: arşivle' }));
    await waitFor(() => expect(api.find('POST', '/finance/payment-lines/l2/archive')).toHaveLength(1));
    const alert = await screen.findByText('Kredi kartı arşivlendi.');
    await userEvent.click(within(alert.closest('[role="alert"]') as HTMLElement).getByRole('button', { name: 'Geri al' }));
    await waitFor(() => expect(api.find('POST', '/finance/payment-lines/l2/restore')).toHaveLength(1));
  });
});

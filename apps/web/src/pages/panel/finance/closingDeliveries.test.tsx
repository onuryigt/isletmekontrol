import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { MyAccess } from '../../../api/types';
import type { ClosingForm, ClosingList } from '../../../lib/finance';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, ownerAccess, signedInRoutes, staffAccess } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const KEYS = ['FINANCE_VIEW', 'FINANCE_MANAGE', 'FINANCE_APPROVE', 'CASH_CLOSE_SUBMIT', 'CASH_CLOSE_EDIT', 'CASH_CLOSE_DELETE'];
const access = (): MyAccess => {
  const a = ownerAccess();
  return { ...a, permissions: { ...a.permissions, ...Object.fromEntries(KEYS.map((k) => [k, 'ACCOUNT'])) }, modules: { FINANCE: true } } as MyAccess;
};
const perms = (sees: boolean) => ({ canSubmit: true, canEdit: sees, canApprove: sees, canDelete: sees, canManageExpenses: sees, seesSystem: sees });

const form = (sees: boolean, over: Partial<ClosingForm> = {}): ClosingForm => ({
  branch: { id: BRANCH_ID, name: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe' },
  businessDate: '2026-12-12',
  today: '2026-12-13',
  closing: null,
  lines: [{ lineId: 'l-cash', name: 'Nakit', kind: 'CASH', kindLabel: 'Nakit', archived: false, declared: 0 }],
  opening: { amount: 0, source: 'NONE', previousDate: null },
  cashExpenses: [],
  cashExpensesTotal: 0,
  expenseCategories: [],
  blindCount: null,
  system: null,
  canSaveAsRevenue: false,
  revenueFromClosing: false,
  warnings: [],
  tolerance: 100,
  denominations: [20000, 10000],
  permissions: { ...perms(sees), canWrite: true },
  ...over,
});

const list = (sees: boolean): ClosingList => ({
  from: '2026-11-30',
  to: '2026-12-13',
  items: [],
  summary: { entered: 0, missing: 0, pendingApproval: 0, diffDays: 0, totalDiff: null },
  branches: [{ id: BRANCH_ID, name: 'Kadıköy', businessId: BUSINESS_ID, today: '2026-12-13', ...perms(sees) }],
});

const routes = (sees: boolean, f: ClosingForm) => ({
  ...signedInRoutes(access()),
  'GET /finance/branch-settings': { items: [{ branchId: BRANCH_ID, branchName: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe', canManage: true, closingRequired: true, reminderHour: 10, staleAfterHours: 6, closingTolerance: 100, dailyEmailEnabled: false }] },
  'GET /finance/meta': { paymentMethods: [], lineKinds: [{ key: 'CASH', label: 'Nakit' }], denominations: [20000, 10000] },
  'GET /finance/closings': list(sees),
  'GET /finance/closings/form': f,
});

describe('kasa kapanışı: muhasebeyi görmeyen vardiya sorumlusu', () => {
  it('şubelerini kapanış izninden alır, muhasebe ayarını hiç istemez', async () => {
    const base = staffAccess();
    const lead = { ...base, permissions: { ...base.permissions, CASH_CLOSE_SUBMIT: 'BRANCH' }, modules: { FINANCE: true } } as MyAccess;
    const { api } = renderApp('/panel/finans/kasa-kapanisi', { ...signedIn, routes: {
      ...signedInRoutes(lead),
      'GET /me/branches': [{ id: BRANCH_ID, name: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe' }],
      'GET /finance/closings': list(false),
    } });
    await userEvent.click(await screen.findByRole('combobox', { name: 'Şube' }));
    expect(await screen.findByRole('option', { name: 'Kadıköy' })).toBeInTheDocument();
    expect(api.find('GET', '/me/branches')[0].query.get('permission')).toBe('CASH_CLOSE_SUBMIT');
    expect(api.find('GET', '/finance/branch-settings')).toHaveLength(0);
  });
});

describe('kasa kapanışı: paket servis (sistem) bölümü', () => {
  it('sistemi gören yönetici kanal kanal sipariş, toplam ve çevrim içi ödeneni görür', async () => {
    const f = form(true, { deliveries: [{ channel: 'GETIR', label: 'Getir', count: 3, total: 45_000, online: 30_000 }, { channel: 'DELIVERY', label: 'Kendi paket servisi', count: 1, total: 12_000, online: 0 }] });
    renderApp(`/panel/finans/kasa-kapanisi?sube=${BRANCH_ID}&gun=2026-12-12`, { ...signedIn, routes: routes(true, f) });
    const dialog = await screen.findByRole('dialog', { name: /Kasa kapanışı: Kadıköy/ });
    const listEl = within(dialog).getByRole('list', { name: 'Paket servis kanalları' });
    expect(within(listEl).getByText('Getir · 3 sipariş')).toBeInTheDocument();
    expect(within(listEl).getByText('Çevrim içi ödenen (kasaya girmez): ₺300,00')).toBeInTheDocument();
    expect(within(listEl).getByText('Kendi paket servisi · 1 sipariş')).toBeInTheDocument();
    expect(within(listEl).getAllByRole('listitem')).toHaveLength(2);
  });

  it('kapıda alınan nakit ve kart ile ciroya giren tutar yalnız sunucu yazınca görünür', async () => {
    const f = form(true, { deliveries: [
      { channel: 'DELIVERY', label: 'Kendi paket servisi', count: 2, total: 11_001, online: 0, cash: 10_000, card: 1_001, net: 10_000 },
      { channel: 'GETIR', label: 'Getir', count: 1, total: 10_000, online: 10_000, cash: 0, card: 0, net: 10_000 },
    ] });
    renderApp(`/panel/finans/kasa-kapanisi?sube=${BRANCH_ID}&gun=2026-12-12`, { ...signedIn, routes: routes(true, f) });
    const [own, getir] = within(await screen.findByRole('list', { name: 'Paket servis kanalları' })).getAllByRole('listitem');
    expect(within(own).getByText('Kapıda nakit: ₺100,00 · Kapıda kart: ₺10,01')).toBeInTheDocument();
    expect(within(own).getByText('Ciroya giren (ciro dışı ürünler hariç): ₺100,00')).toBeInTheDocument();
    expect(getir).not.toHaveTextContent(/Kapıda|Ciroya giren/);
  });

  it('sipariş yoksa boş durum; sistemi görmeyen kapanışçıya bölüm hiç gösterilmez', async () => {
    const { unmount } = renderApp(`/panel/finans/kasa-kapanisi?sube=${BRANCH_ID}&gun=2026-12-12`, { ...signedIn, routes: routes(true, form(true, { deliveries: [] })) });
    expect(await screen.findByText('Bu gün için paket servis siparişi yok.')).toBeInTheDocument();
    unmount();
    renderApp(`/panel/finans/kasa-kapanisi?sube=${BRANCH_ID}&gun=2026-12-12`, { ...signedIn, routes: routes(false, form(false)) });
    const dialog = await screen.findByRole('dialog', { name: /Kasa kapanışı: Kadıköy/ });
    expect(within(dialog).queryByText('Paket servis (sistem)')).toBeNull();
  });
});

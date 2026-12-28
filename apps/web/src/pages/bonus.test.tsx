import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { BonusPlan, BonusResults, MyBonus } from '../api/types';
import { emptyForm, formToBody, newReward, newRule, newTier, parseAmount, tierRange, tierReward } from '../lib/bonus';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, ownerAccess, signedInRoutes, staffAccess } from '../test/fakeApi';
import { renderApp } from '../test/render';
import { visibleCards } from './staff/StaffHome';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };

const plan: BonusPlan = {
  id: 'p1',
  businessId: BUSINESS_ID,
  businessName: 'Yılmaz Kafe',
  branchId: BRANCH_ID,
  branchName: 'Kadıköy',
  name: 'Aylık ciro primi',
  kind: 'TARGET',
  kindLabel: 'Kademeli hedef primi',
  period: 'MONTHLY',
  periodLabel: 'Aylık',
  metric: 'REVENUE',
  metricLabel: 'Ciro (TL)',
  attribution: 'SHIFT',
  attributionLabel: 'Satış anında mesaide olanlara bölünür',
  productMatch: [],
  roleIds: [],
  roleNames: [],
  memberIds: [],
  tiers: [
    { min: 10000, max: 20000, rate: 1, fixed: 0 },
    { min: 20000, max: null, rate: 2, fixed: 250 },
  ],
  pointsPerTask: 0,
  productPoints: [],
  rewards: [],
  createdAt: '2026-12-01T00:00:00Z',
  updatedAt: '2026-12-01T00:00:00Z',
  current: { periodStart: '2026-12-01', periodEnd: '2026-12-31', label: 'Aralık 2026', people: 2, totalAmount: 650, rewardsEarned: null, salesUnavailable: null },
};

const results: BonusResults = {
  plan,
  period: { start: '2026-11-01', end: '2026-11-30', label: 'Kasım 2026', ended: true, current: false },
  previous: '2026-10-01',
  next: '2026-12-01',
  salesUnavailable: null,
  salesUnavailableText: null,
  unattributed: 0,
  totals: { people: 2, amount: 650, paid: 0, unpaid: 650 },
  members: [
    { membershipId: 'm1', name: 'Ayşe Demir', roleName: 'Personel', value: 20000, tierIndex: 1, countedValue: 20000, amount: 650, next: null, payouts: [] },
    { membershipId: 'm2', name: 'Burak Kaya', roleName: 'Personel', value: 4000, tierIndex: -1, countedValue: 0, amount: 0, next: { index: 0, min: 10000, remaining: 6000 }, payouts: [] },
  ],
};

const mine: MyBonus = {
  plans: [
    {
      id: 'p1',
      name: 'Aylık ciro primi',
      kind: 'TARGET',
      kindLabel: 'Kademeli hedef primi',
      period: 'MONTHLY',
      periodLabel: 'Aylık',
      metric: 'REVENUE',
      metricLabel: 'Ciro (TL)',
      attribution: 'SHIFT',
      attributionLabel: 'Satış anında mesaide olanlara bölünür',
      businessName: 'Yılmaz Kafe',
      branchName: 'Kadıköy',
      productMatch: [],
      tiers: plan.tiers,
      pointsPerTask: 0,
      productPoints: [],
      rewards: [],
      current: { periodStart: '2026-12-01', periodEnd: '2026-12-31', label: 'Aralık 2026', ended: false, salesUnavailable: null, value: 12500, tierIndex: 0, amount: 125, next: { index: 1, min: 20000, remaining: 7500 }, status: 'UNPAID', paidAmount: null, paidAt: null },
      history: [
        { periodStart: '2026-11-01', periodEnd: '2026-11-30', label: 'Kasım 2026', ended: true, salesUnavailable: null, value: 20000, tierIndex: 1, amount: 650, next: null, status: 'PAID', paidAmount: 650, paidAt: '2026-12-02T10:00:00Z' },
      ],
    },
    {
      id: 'p2',
      name: 'Kahve puanı',
      kind: 'POINTS',
      kindLabel: 'Puan ve ödül',
      period: 'WEEKLY',
      periodLabel: 'Haftalık',
      metric: null,
      metricLabel: null,
      attribution: 'SHIFT',
      attributionLabel: 'Satış anında mesaide olanlara bölünür',
      businessName: 'Yılmaz Kafe',
      branchName: null,
      productMatch: [],
      tiers: [],
      pointsPerTask: 10,
      productPoints: [{ match: ['latte'], points: 2 }],
      rewards: [
        { points: 20, label: 'Ücretsiz kahve' },
        { points: 100, label: 'Ücretsiz tatlı' },
      ],
      current: { periodStart: '2026-12-07', periodEnd: '2026-12-13', label: '7–13 Ara', ended: false, salesUnavailable: null, value: 34, salesPoints: 4, taskPoints: 20, manualPoints: 10, rewardsEarned: [{ points: 20, label: 'Ücretsiz kahve', given: false }], nextReward: { points: 100, label: 'Ücretsiz tatlı', remaining: 66 } },
      history: [],
    },
  ],
};

describe('prim yardımcıları', () => {
  it('Türkçe tutarları okur', () => {
    expect(parseAmount('10.000')).toBe(10000);
    expect(parseAmount('1.250,5')).toBe(1250.5);
    expect(parseAmount('12.5')).toBe(12.5);
    expect(parseAmount('%2')).toBe(2);
    expect(parseAmount('')).toBeNull();
    expect(parseAmount('-3')).toBeNaN();
  });

  it('kademeyi anlatır', () => {
    expect(tierRange('REVENUE', { min: 20000, max: null })).toBe('20.000,00 TL ve üstü');
    expect(tierRange('QUANTITY', { min: 10, max: 20 })).toBe('10 adet – 20 adet');
    expect(tierReward('REVENUE', { rate: 2, fixed: 250 })).toBe('%2 + 250,00 TL sabit');
    expect(tierReward('RECEIPTS', { rate: 1.5, fixed: 0 })).toBe('fiş başına 1,50 TL');
  });

  it('formu doğrular ve gövdeye çevirir', () => {
    const f = { ...emptyForm('TARGET', BUSINESS_ID), name: 'Ciro' };
    expect(formToBody(f, 'create').error).toMatch(/oran ya da sabit/);
    f.tiers = [newTier({ min: '0', rate: '1' }), newTier({ min: '10.000', fixed: '100' })];
    expect(formToBody(f, 'create').body).toMatchObject({
      businessId: BUSINESS_ID,
      kind: 'TARGET',
      metric: 'REVENUE',
      tiers: [
        { min: 0, max: null, rate: 1, fixed: 0 },
        { min: 10000, max: null, rate: 0, fixed: 100 },
      ],
    });
    expect(formToBody({ ...f, metric: 'QUANTITY' }, 'create').error).toMatch(/hangi ürünlerin/);

    const p = { ...emptyForm('POINTS', BUSINESS_ID), name: 'Puan', pointsPerTask: '' };
    expect(formToBody(p, 'create').error).toMatch(/ödül eşiği/);
    p.rewards = [{ ...newReward(), points: '50', label: 'Kahve' }];
    expect(formToBody(p, 'create').error).toMatch(/Puan kaynağı yok/);
    p.rules = [{ ...newRule(), match: 'latte, Latte', points: '2' }];
    expect(formToBody(p, 'update').body).toMatchObject({ pointsPerTask: 0, productPoints: [{ match: ['latte'], points: 2 }], rewards: [{ points: 50, label: 'Kahve' }], branchId: null });
  });
});

describe('prim yönetici sayfası', () => {
  it('planları ve dönem sonucunu gösterir, ödendi işaretler', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/prim', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /bonus/plans': [plan],
        'GET /bonus/plans/p1/results': results,
        'POST /bonus/payouts': { id: 'pay1', rewardPoints: 0, rewardLabel: null, value: 20000, amount: 650, paidAt: '2026-12-12T10:00:00Z', paidByName: 'Ayşe Yılmaz', note: null },
      },
    });
    expect(await screen.findByText('Aylık ciro primi')).toBeInTheDocument();
    expect(screen.getByText('650,00 TL')).toBeInTheDocument();
    await user.click(screen.getByText('Aylık ciro primi'));
    expect(await screen.findByText('Kasım 2026')).toBeInTheDocument();
    expect(screen.getByText(/1\. kademeye 6.000,00 TL kaldı/)).toBeInTheDocument();
    expect(screen.getByText(/20.000,00 TL ve üstü → %2 \+ 250,00 TL sabit/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Ödendi işaretle' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText('Not (isteğe bağlı)'), 'Maaşla');
    await user.click(within(dialog).getByRole('button', { name: 'Ödendi' }));
    await waitFor(() => expect(api.find('POST', '/bonus/payouts')).toHaveLength(1));
    expect(api.find('POST', '/bonus/payouts')[0]!.body).toEqual({ planId: 'p1', membershipId: 'm1', periodStart: '2026-11-01', note: 'Maaşla' });
  });

  it('yeni kademeli plan oluşturur', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/prim', {
      ...signedIn,
      routes: { ...signedInRoutes(ownerAccess()), 'GET /bonus/plans': [], 'POST /bonus/plans': plan, 'GET /bonus/plans/p1/results': results },
    });
    await user.click(await screen.findByRole('button', { name: 'Yeni plan' }));
    await user.click(await screen.findByText('Kademeli hedef primi'));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText(/Plan adı/), 'Aylık ciro primi');
    await user.type(within(dialog).getByLabelText('Oran (%)'), '1');
    await user.click(within(dialog).getByRole('button', { name: 'Kademe ekle' }));
    const mins = within(dialog).getAllByLabelText('En az (TL)');
    await user.type(mins[1]!, '20.000');
    await user.type(within(dialog).getAllByLabelText('Oran (%)')[1]!, '2');
    await user.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('POST', '/bonus/plans')).toHaveLength(1));
    expect(api.find('POST', '/bonus/plans')[0]!.body).toMatchObject({
      businessId: BUSINESS_ID,
      kind: 'TARGET',
      name: 'Aylık ciro primi',
      period: 'MONTHLY',
      metric: 'REVENUE',
      attribution: 'SHIFT',
      tiers: [
        { min: 0, max: null, rate: 1, fixed: 0 },
        { min: 20000, max: null, rate: 2, fixed: 0 },
      ],
    });
  });

  it('modül kapalıysa sayfa yerine bilgi gösterir', async () => {
    const a = ownerAccess();
    delete a.permissions.BONUS_MANAGE;
    delete a.permissions.BONUS_SELF;
    a.modules = { BONUS: false };
    renderApp('/panel/prim', { ...signedIn, routes: signedInRoutes(a) });
    expect(await screen.findByText(/Prim ve hedef modülü bu hesapta kapalı/)).toBeInTheDocument();
  });
});

describe('primim (personel)', () => {
  const staff = () => {
    const a = staffAccess();
    a.permissions.BONUS_SELF = 'OWN';
    return a;
  };

  it('kart yalnızca izin varsa görünür', () => {
    expect(visibleCards(staff()).map((c) => c.key)).toContain('bonus');
    expect(visibleCards(staffAccess()).map((c) => c.key)).not.toContain('bonus');
  });

  it('kendi primini, kademesini ve puanını gösterir', async () => {
    renderApp('/m/prim', { ...signedIn, routes: { ...signedInRoutes(staff()), 'GET /bonus/my': mine } });
    expect(await screen.findByText('Aylık ciro primi')).toBeInTheDocument();
    expect(screen.getByText('12.500,00 TL')).toBeInTheDocument();
    expect(screen.getByText('125,00 TL')).toBeInTheDocument();
    expect(screen.getByText(/2\. kademeye 7.500,00 TL kaldı/)).toBeInTheDocument();
    expect(screen.getByText('650,00 TL ödendi')).toBeInTheDocument();
    expect(screen.getByText('Ücretsiz kahve kazandınız')).toBeInTheDocument();
    expect(screen.getByText(/Ücretsiz tatlı için 66 puan kaldı/)).toBeInTheDocument();
  });

  it('onay bekleyen görev puanı toplama katılmadan yazılır; eski sunucuda görünmez', async () => {
    const points = mine.plans.find((p) => p.kind === 'POINTS')!;
    const waiting = { ...points, current: { ...points.current, pendingTaskPoints: 30 }, history: [{ ...points.current, periodStart: '2026-11-30', label: '30 Kas – 6 Ara', pendingTaskPoints: 5 }] }; // i18n-ignore: test verisi
    const { unmount } = renderApp('/m/prim', { ...signedIn, routes: { ...signedInRoutes(staff()), 'GET /bonus/my': { plans: [waiting] } } });
    expect(await screen.findByText(/Onay bekleyen görev puanı: 30/)).toBeInTheDocument();
    expect(screen.getByText(/Onay bekleyen görev puanı: 5/)).toBeInTheDocument();
    unmount();
    renderApp('/m/prim', { ...signedIn, routes: { ...signedInRoutes(staff()), 'GET /bonus/my': mine } });
    await screen.findByText('Aylık ciro primi');
    expect(screen.queryByText(/Onay bekleyen görev puanı/)).not.toBeInTheDocument();
  });

  it('puan planında yönetici bekleyen puanı kişide ve toplamda görür', async () => {
    const pointsPlan = { ...plan, kind: 'POINTS' as const, name: 'Görev puanı', tiers: [], metric: null, rewards: [{ points: 100, label: 'Tatlı' }] }; // i18n-ignore: test verisi
    renderApp('/panel/prim?plan=p1', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /bonus/plans': [pointsPlan],
        'GET /bonus/plans/p1/results': { ...results, plan: pointsPlan, totals: { people: 1, rewardsEarned: 0, rewardsGiven: 0, pendingTaskPoints: 40 }, members: [{ membershipId: 'm1', name: 'Ayşe Demir', roleName: 'Personel', value: 10, taskPoints: 10, salesPoints: 0, manualPoints: 0, pendingTaskPoints: 40, rewardsEarned: [], nextReward: null, payouts: [] }] },
      },
    });
    if (!screen.queryByText(/Onay bekleyen görev puanı/)) await userEvent.setup().click(await screen.findByText('Görev puanı'));
    expect(await screen.findByText(/Onay bekleyen görev puanı: 40/)).toBeInTheDocument();
    expect(screen.getByText('Onay bekleyen: 40')).toBeInTheDocument();
  });

  it('plan yoksa boş durum gösterir', async () => {
    renderApp('/m/prim', { ...signedIn, routes: { ...signedInRoutes(staff()), 'GET /bonus/my': { plans: [] } } });
    expect(await screen.findByText('Size tanımlı prim planı yok')).toBeInTheDocument();
  });
});

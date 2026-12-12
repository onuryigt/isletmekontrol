import { screen } from '@testing-library/react-native';

import { fmtMetric, progress, tierReward } from '../src/lib/bonus';
import { BonusScreen } from '../src/screens/BonusScreen';
import { visibleCards } from '../src/screens/HomeScreen';
import { access, fakeFetch, renderWithSession, seedSession } from '../test/helpers';

const target = {
  id: 'p1',
  name: 'Aralık ciro primi',
  kind: 'TARGET',
  kindLabel: 'Kademeli hedef primi',
  period: 'MONTHLY',
  periodLabel: 'Aylık',
  metric: 'REVENUE',
  metricLabel: 'Ciro (TL)',
  attribution: 'SHIFT',
  attributionLabel: 'Satış anında mesaide olanlara bölünür',
  businessName: 'Deneme Kafe',
  branchName: 'Merkez',
  productMatch: [],
  tiers: [
    { min: 1000, max: 2000, rate: 1, fixed: 0 },
    { min: 2000, max: null, rate: 2, fixed: 50 },
  ],
  pointsPerTask: 0,
  productPoints: [],
  rewards: [],
  current: {
    periodStart: '2026-12-01',
    periodEnd: '2026-12-31',
    label: 'Aralık 2026',
    ended: false,
    salesUnavailable: null,
    value: 1500,
    tierIndex: 0,
    amount: 15,
    next: { index: 1, min: 2000, remaining: 500 },
    status: 'NONE',
  },
  history: [
    { periodStart: '2026-11-01', periodEnd: '2026-11-30', label: 'Kasım 2026', ended: true, salesUnavailable: null, value: 2500, tierIndex: 1, amount: 100, status: 'PAID', paidAmount: 100, paidAt: '2026-12-02T10:00:00Z' },
    { periodStart: '2026-10-01', periodEnd: '2026-10-31', label: 'Ekim 2026', ended: true, salesUnavailable: null, value: 1200, tierIndex: 0, amount: 12, status: 'UNPAID' },
  ],
};

const points = {
  ...target,
  id: 'p2',
  name: 'Kahve puanı',
  kind: 'POINTS',
  kindLabel: 'Puan ve ödül',
  metric: null,
  metricLabel: null,
  tiers: [],
  pointsPerTask: 10,
  productPoints: [{ match: ['latte'], points: 1 }],
  rewards: [
    { points: 20, label: 'Ücretsiz kahve' },
    { points: 50, label: 'Tatlı' },
  ],
  current: {
    periodStart: '2026-12-01',
    periodEnd: '2026-12-31',
    label: 'Aralık 2026',
    ended: false,
    salesUnavailable: null,
    value: null,
    salesPoints: 5,
    taskPoints: 20,
    manualPoints: 0,
    rewardsEarned: [{ points: 20, label: 'Ücretsiz kahve', given: false }],
    nextReward: { points: 50, label: 'Tatlı', remaining: 25 },
  },
  history: [],
};

describe('prim yardımcıları', () => {
  it('metrik ve kademeyi Türkçe yazar', () => {
    expect(fmtMetric('REVENUE', 1500)).toMatch(/1\.500,00 TL/);
    expect(fmtMetric('RECEIPTS', 3)).toBe('3 fiş');
    expect(tierReward('REVENUE', { rate: 2, fixed: 50 })).toMatch(/%2 \+ 50,00 TL sabit/);
    expect(tierReward('QUANTITY', { rate: 5, fixed: 0 })).toMatch(/adet başına 5,00 TL/);
    expect(progress(1500, 2000)).toBe(0.75);
    expect(progress(null, 2000)).toBe(0);
  });

  it('kart yalnızca prim izni olana görünür', () => {
    expect(visibleCards(access({ BONUS_SELF: 'OWN' }) as never).map((c) => c.key)).toEqual(['bonus']);
    expect(visibleCards(access({ LEAVE_REQUEST: 'OWN' }) as never).map((c) => c.key)).not.toContain('bonus');
  });
});

describe('primim ekranı', () => {
  it('hedef ilerlemesini, puanı ve geçmişi gösterir', async () => {
    await seedSession();
    const f = fakeFetch({ 'GET /bonus/my': { plans: [target, points] } });
    await renderWithSession(<BonusScreen />, f.impl);
    expect(await screen.findByText('Aralık ciro primi')).toBeTruthy();
    expect(screen.getByText(/Şu anki priminiz: 15,00 TL/)).toBeTruthy();
    expect(screen.getByText(/Sonraki kademe için 500,00 TL kaldı/)).toBeTruthy();
    expect(screen.getByText(/Aralık 2026: 25 puan/)).toBeTruthy();
    expect(screen.getByText(/"Tatlı" için 25 puan kaldı/)).toBeTruthy();
    expect(screen.getByText('Ücretsiz kahve · kazanıldı')).toBeTruthy();
    expect(screen.getByText(/100,00 TL ödendi/)).toBeTruthy();
    expect(screen.getByText('12,00 TL ödenecek')).toBeTruthy();
  });

  it('plan yoksa boş durumu gösterir', async () => {
    await seedSession();
    const f = fakeFetch({ 'GET /bonus/my': { plans: [] } });
    await renderWithSession(<BonusScreen />, f.impl);
    expect(await screen.findByText('Size tanımlı prim planı yok')).toBeTruthy();
  });
});

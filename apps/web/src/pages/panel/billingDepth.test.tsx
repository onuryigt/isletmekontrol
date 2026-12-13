import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import type { BillingOverview, Payment } from '../../api/types';
import { ACCOUNT_ID, ownerAccess, signedInRoutes } from '../../test/fakeApi';
import { renderApp } from '../../test/render';
import { branchUsageText, paymentsSummary, periodProgress, periodText } from './billingInsights';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const DAY = 86_400_000;

const payment = (over: Partial<Payment> = {}): Payment => ({
  id: 'p1', kind: 'NEW', status: 'SUCCEEDED', period: 'MONTHLY', branchCount: 2, netKurus: 158_000, taxKurus: 31_600, totalKurus: 189_600, currency: 'TRY',
  periodStart: '2026-12-01T00:00:00Z', periodEnd: '2027-01-01T00:00:00Z', failureReason: null, createdAt: '2026-12-01T00:00:00Z',
  invoice: { status: 'ISSUED', number: 'X1', documentType: 'E_ARSIV', issuedAt: '2026-12-01T00:00:00Z' }, ...over,
});

describe('abonelik hesapları', () => {
  it('dönem ilerlemesi', () => {
    const s = { currentPeriodStart: '2026-12-01T00:00:00Z', currentPeriodEnd: '2026-12-31T00:00:00Z' };
    const p = periodProgress(s, new Date('2026-12-13T12:00:00Z'))!;
    expect(p).toEqual({ total: 30, elapsed: 12, left: 18 });
    expect(periodText(p, false)).toBe('Dönemin 12. günü · yenilemeye 18 gün');
    expect(periodText(p, true)).toBe('Dönemin 12. günü · bitişe 18 gün');
    expect(periodText({ total: 30, elapsed: 30, left: 0 }, false)).toBe('Dönemin 30. günü · yenileme bugün');
    expect(periodProgress(s, new Date('2026-11-20T00:00:00Z'))).toBeNull();
  });

  it('şube kullanımı', () => {
    expect(branchUsageText({ active: 3, limit: 5 })).toBe('2 şube hakkınız boşta.');
    expect(branchUsageText({ active: 5, limit: 5 })).toMatch(/hepsi kullanılıyor/);
    expect(branchUsageText({ active: 6, limit: 5 })).toBe('Etkin şube sayısı hakkınızı 1 şube aşıyor.');
    expect(branchUsageText({ active: 6, limit: null })).toBeNull();
  });

  it('ödeme özeti: yıl toplamı, alınamayan ödeme, bekleyen fatura; kart doğrulaması sayılmaz', () => {
    const now = new Date('2026-12-13T12:00:00Z');
    const lines = paymentsSummary(
      [
        payment(),
        payment({ id: 'p2', createdAt: '2026-11-01T00:00:00Z', invoice: { status: 'MANUAL', number: null, documentType: null, issuedAt: null } }),
        payment({ id: 'p3', status: 'FAILED', createdAt: '2026-12-10T00:00:00Z', invoice: null }),
        payment({ id: 'p4', kind: 'CARD_UPDATE', totalKurus: 100, createdAt: '2026-12-05T00:00:00Z', invoice: null }),
        payment({ id: 'p5', createdAt: '2025-12-01T00:00:00Z' }),
      ],
      now,
    );
    expect(lines[0]).toMatch(/^2026 yılında 2 ödeme, toplam .*3\.792,00.* \(KDV dahil\)\.$/);
    expect(lines.slice(1)).toEqual(['Son 90 günde 1 ödeme alınamadı.', '1 ödemenin faturası henüz kesilmedi.']);
    expect(paymentsSummary([], now)).toEqual([]);
  });
});

describe('abonelik ekranı', () => {
  it('dönem ilerlemesi, şube kullanımı ve ödeme özeti', async () => {
    const start = new Date(Date.now() - 10 * DAY).toISOString();
    const end = new Date(Date.now() + 20 * DAY - 60_000).toISOString();
    const o: BillingOverview = {
      account: { id: ACCOUNT_ID, name: 'Yılmaz Gıda', status: 'ACTIVE', reason: null, storedStatus: 'ACTIVE', trialEndsAt: null, accessEndsAt: null },
      trialDaysLeft: null,
      subscription: {
        status: 'ACTIVE', period: 'MONTHLY', branchLimit: 3, nextBranchLimit: null, nextPeriod: null, currentPeriodStart: start, currentPeriodEnd: end,
        cancelAtPeriodEnd: false, paymentMethodLabel: 'Test kartı •••• 0000',
      },
      renewal: null,
      branches: { active: 2, limit: 3 },
      profile: null,
      payments: [payment({ createdAt: new Date().toISOString(), periodStart: start, periodEnd: end })],
      provider: { key: 'fake', enabled: true, testMode: true },
    };
    renderApp('/panel/abonelik', { ...signedIn, routes: { ...signedInRoutes(ownerAccess()), 'GET /billing': () => o } });
    const period = await screen.findByRole('progressbar', { name: 'Dönem ilerlemesi' });
    expect(period).toHaveAttribute('aria-valuemax', '30');
    expect(screen.getByText('Dönemin 10. günü · yenilemeye 20 gün')).toBeInTheDocument();
    expect(screen.getByRole('progressbar', { name: 'Şube kullanımı' })).toHaveAttribute('aria-valuenow', '2');
    expect(screen.getByText('1 şube hakkınız boşta.')).toBeInTheDocument();
    expect(screen.getByLabelText('Ödeme özeti')).toHaveTextContent(/1 ödeme, toplam .*1\.896,00/);
  });
});

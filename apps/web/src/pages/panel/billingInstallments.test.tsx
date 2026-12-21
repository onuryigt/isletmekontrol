import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import type { Quote } from '../../api/types';
import { QuoteBox } from './BillingPage';

const base: Quote = {
  branches: 1, period: 'YEARLY', perBranchMonthlyKurus: 100_000, monthlyNetKurus: 100_000, netKurus: 1_000_000,
  taxKurus: 200_000, totalKurus: 1_200_000, savingKurus: 0, vatPercent: 20, currency: 'TRY',
};

describe('abonelik teklifinde taksit', () => {
  it('yıllık teklifte taksit seçeneklerini ve vade farkı uyarısını gösterir', () => {
    render(<QuoteBox q={{ ...base, installments: [{ count: 3, perInstallmentKurus: 400_000 }, { count: 6, perInstallmentKurus: 200_000 }] }} />);
    const section = screen.getByRole('region', { name: 'Taksit seçenekleri' });
    expect(within(section).getByText(/^3 ×/)).toBeInTheDocument();
    expect(within(section).getByText(/^6 ×/)).toBeInTheDocument();
    expect(section).toHaveTextContent('vade farkını kartınızın bankası belirler');
  });
  it('taksit yoksa bölüm görünmez', () => {
    render(<QuoteBox q={{ ...base, period: 'MONTHLY', installments: [] }} />);
    expect(screen.queryByRole('region', { name: 'Taksit seçenekleri' })).toBeNull();
  });
});

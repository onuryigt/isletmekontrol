/**
 * Kapatma turu, k4-personel: ağırlıklı anket yüzdesi (P19), abonelik/üyelik
 * satışı hedefi (P14), ortalamadan hariç etkisi (37), çalışma saati farkı
 * eşiği (51).
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { emptyForm, fmtMetric, formToBody, targetKindOf, targetText } from '../lib/bonus';
import { TargetFields } from './panel/bonus/TargetKinds';
import { SurveySummaryDialog, type SurveySummary } from './panel/inspections/SurveySummaryDialog';
import { AverageExcluded, averageExcludedText } from './panel/sales-reports/SalesReportPage';
import { toInput } from './panel/sales-reports/SalesThresholdsDialog';

const { get } = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('../lib/session', () => ({ useSession: () => ({ api: { get }, accountId: 'h' }), useAccess: () => ({ data: { permissions: {} } }) }));

function wrap(ui: ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => get.mockReset());

describe('P19 ağırlıklı anket yüzdesi', () => {
  it('ağırlıklı ve düz yüzde yan yana, soru ağırlığı görünür', async () => {
    const summary: SurveySummary = {
      form: { id: 'f1', name: 'Vardiya başı' },
      from: '2027-03-01',
      to: '2027-03-01',
      totals: { responses: 1, yesPct: 33.3, weightedYesPct: 60 },
      days: [{ day: '2027-03-01', responses: 1, yesPct: 33.3, weightedYesPct: 60, noCount: 2, shiftPeople: 1, missing: 0 }],
      questions: [
        { questionId: 'b', text: 'Bone takılı mı?', weight: 1, yes: 0, no: 1, yesPct: 0 },
        { questionId: 'a', text: 'Mutfak temiz mi?', weight: 3, yes: 1, no: 0, yesPct: 100 },
      ],
      people: [{ membershipId: 'm1', personName: 'Ayşe', responses: 1, yesPct: 33.3, weightedYesPct: 60 }],
      responses: [],
    };
    get.mockResolvedValue(summary);
    wrap(<SurveySummaryDialog form={{ id: 'f1', name: 'Vardiya başı' }} branches={[]} onClose={() => {}} />);
    expect(await screen.findByText(/1 yanıt · ağırlıklı evet %60 · düz evet %33,3/)).toBeInTheDocument();
    const qTable = screen.getByRole('table', { name: 'Soru başına anket özeti' });
    expect(within(qTable).getByRole('columnheader', { name: 'Ağırlık' })).toBeInTheDocument();
    const row = within(qTable).getByText('Mutfak temiz mi?').closest('tr')!;
    expect(within(row).getByText('3')).toBeInTheDocument();
    expect(screen.getByText('Ayşe: 1 gün, ağırlıklı evet %60, düz evet %33,3')).toBeInTheDocument();
  });
});

describe('P14 abonelik/üyelik satışı hedefi', () => {
  const form = () => ({ ...emptyForm('TARGET', 'biz'), name: 'Abonelik', metric: 'SUBSCRIPTIONS' as const, targetScope: 'ALL' as const, productMatch: 'Aylık abonelik, ABN10' });

  it('tür, metin ve istek gövdesi', () => {
    expect(targetKindOf(form())).toBe('SUBSCRIPTIONS');
    expect(fmtMetric('SUBSCRIPTIONS', 3)).toBe('3 abonelik');
    expect(targetText({ metric: 'SUBSCRIPTIONS', productMatch: ['Aylık abonelik'], categoryMatch: [], paymentMethods: [] })).toContain('abonelik ürünleri: Aylık abonelik');
    expect(targetText({ metric: 'SUBSCRIPTIONS', productMatch: [], categoryMatch: [], paymentMethods: [] })).toContain('yalnız yeni sadakat üyeleri');
    const f = { ...form(), tiers: [{ key: 'k', min: '1', max: '', rate: '10', fixed: '' }] };
    const r = formToBody(f, 'create');
    expect(r.error).toBeUndefined();
    expect(r.body).toMatchObject({ metric: 'SUBSCRIPTIONS', targetScope: 'ALL', productMatch: ['Aylık abonelik', 'ABN10'] });
  });

  it('formda hedef türü ve abonelik ürünleri alanı', () => {
    wrap(<TargetFields f={form()} set={() => {}} />);
    expect(screen.getByLabelText('Abonelik ürünleri')).toHaveValue('Aylık abonelik, ABN10');
    expect(screen.getByText(/listedeki ürünlerin satış adedi/)).toBeInTheDocument();
  });
});

describe('37 ortalamadan hariç etkisi', () => {
  it('hariç tutulanlar etiket olarak ve tek cümle', () => {
    const items = ['Cariye yazılan (veresiye) ödemesi olan fişler', 'Tamamı ikram (0 TL) fişler'];
    wrap(<AverageExcluded items={items} />);
    expect(screen.getByText('Ortalamadan hariç:')).toBeInTheDocument();
    for (const x of items) expect(screen.getByText(x)).toBeInTheDocument();
    expect(averageExcludedText(items)).toContain('iki ortalama yan yana');
  });
});

describe('51 çalışma saati farkı eşiği', () => {
  const base = { fees: [], discountPercent: '', discountAmount: '', treatFactor: '', treatMin: '', staffHourMin: '' };
  it('saat girilir, dakika gönderilir; boş: uyarı yok; sınır dışı hata', () => {
    expect(toInput({ ...base, workHoursDiff: '1,5' }).input?.workHoursDiffMin).toBe(90);
    expect(toInput({ ...base, workHoursDiff: '' }).input?.workHoursDiffMin).toBeNull();
    const bad = toInput({ ...base, workHoursDiff: '0,1' });
    expect(bad.input).toBeNull();
    expect(bad.errors.workHoursDiff).toBe('0,25 ile 100 saat arasında');
  });
});

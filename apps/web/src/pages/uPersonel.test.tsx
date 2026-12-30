/** Üstünlük turu, u-personel: davet "görüldü", liste gönderimi, canlı hedef kartı, günlük anket. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { MyBonusPlan } from '../api/types';
import { defaultRange, surveySummaryPath } from './panel/inspections/SurveySummaryDialog';
import { seenText } from './panel/PeopleDialogs';
import { sendResultText, ShiftListSendDialog } from './panel/ShiftListSendDialog';
import { MySurveyPage, surveyItems, type MySurveyItem } from './staff/MySurveyPage';
import { targetProgress } from './staff/MyTargetCard';

const { get, post } = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('../lib/session', () => ({ useSession: () => ({ api: { get, post }, accountId: 'h' }), useAccess: () => ({ data: { account: { id: 'h', name: 'Yılmaz Kafe', defaultLanguage: 'tr', languages: ['tr'] }, role: { isOwner: false }, permissions: {} } }) }));

function wrap(ui: ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  get.mockReset();
  post.mockReset();
});

describe('davet görüldü', () => {
  const base = { id: 'i', email: 'a@b.c', roleId: 'r', units: [], expiresAt: '2027-01-10T00:00:00Z', createdAt: '2027-01-03T00:00:00Z' };
  it('açılmamış ve açılmış davet', () => {
    expect(seenText(base)).toBe('Henüz açılmadı');
    expect(seenText({ ...base, lastOpenedAt: '2027-01-04T09:30:00Z', openCount: 1 })).toMatch(/^Görüldü /);
    expect(seenText({ ...base, lastOpenedAt: '2027-01-04T09:30:00Z', openCount: 3 })).toMatch(/\(3 kez açıldı\)$/);
  });
});

describe('vardiya listesini personele gönderme', () => {
  it('sonuç özeti', () => {
    expect(sendResultText({ people: 4, emailed: 3, notified: 4, noEmail: ['Ali'], failed: [] })).toBe('4 kişiye gönderildi · 3 e-posta (PDF ekli) · 4 uygulama bildirimi.');
  });
  it('dönem, şube ve notla gönderir; e-postası olmayanı söyler', async () => {
    post.mockResolvedValue({ people: 2, emailed: 1, notified: 2, noEmail: ['Ayşe'], failed: [] });
    wrap(<ShiftListSendDialog range={{ from: '2027-01-04', to: '2027-01-10', label: 'Hafta' }} branchId="b1" onClose={() => {}} />);
    fireEvent.change(screen.getByLabelText('Not (isteğe bağlı)'), { target: { value: 'Pazar sayım var' } });
    fireEvent.click(screen.getByRole('button', { name: 'Gönder' }));
    await screen.findByText(/2 kişiye gönderildi/);
    expect(post).toHaveBeenCalledWith('/shift-list/send', { from: '2027-01-04', to: '2027-01-10', branchId: 'b1', note: 'Pazar sayım var' });
    expect(screen.getByText(/E-postası olmayan \(yalnız bildirim\): Ayşe/)).toBeVisible();
  });
});

describe('hedefim kartı', () => {
  const plan = (current: Partial<MyBonusPlan['current']>, extra: Partial<MyBonusPlan> = {}) =>
    ({
      id: 'p',
      name: 'Ocak hedefi',
      kind: 'TARGET',
      metric: 'REVENUE',
      tiers: [
        { min: 1000, amount: 100 },
        { min: 2000, amount: 300 },
      ],
      current: { periodStart: '', periodEnd: '', label: '', ended: false, salesUnavailable: null, value: 1500, tierIndex: 0, amount: 100, next: { index: 1, min: 2000, remaining: 500 }, ...current },
      ...extra,
    }) as unknown as MyBonusPlan;
  it('kademe arası ilerleme ve kalan', () => {
    const r = targetProgress(plan({}))!;
    expect(r.pct).toBe(50);
    expect(r.text).toContain('2. kademeye');
  });
  it('en üst kademe, biten dönem ve puan planı', () => {
    expect(targetProgress(plan({ value: 2500, tierIndex: 1, amount: 300, next: null }))!.text).toContain('en üst kademedesiniz');
    expect(targetProgress(plan({ ended: true }))).toBeNull();
    expect(targetProgress(plan({}, { kind: 'POINTS' } as Partial<MyBonusPlan>))).toBeNull();
  });
});

describe('günlük anket', () => {
  const item: MySurveyItem = {
    formId: 'f1',
    formName: 'Açılış kontrolü',
    description: null,
    branchId: 'b1',
    branchName: 'Merkez',
    businessName: 'Kafe',
    day: '2027-01-04',
    questions: [
      { id: 'q1', text: 'Kasa sayıldı mı?', guidance: null },
      { id: 'q2', text: 'Tezgâh temiz mi?', guidance: 'Dezenfektanla' },
    ],
    answered: false,
    answeredBranchId: null,
    answeredAt: null,
    yesCount: null,
    total: null,
  };
  it('aynı form iki şubede tek satır olur, yanıtlanan şube öne geçer', () => {
    const other = { ...item, branchId: 'b2', answered: true, answeredBranchId: 'b2' };
    expect(surveyItems([item, other])).toEqual([other]);
    expect(surveyItems([item, { ...item, branchId: 'b2' }])).toHaveLength(1);
  });
  it('özet adresi ve varsayılan dönem', () => {
    expect(surveySummaryPath({ formId: 'f1', from: '2027-01-01', to: '2027-01-14' })).toBe('/inspection-surveys/summary?formId=f1&from=2027-01-01&to=2027-01-14');
    expect(defaultRange(Date.parse('2027-01-14T12:00:00Z'))).toEqual({ from: '2027-01-01', to: '2027-01-14' });
  });
  it('her soru yanıtlanmadan gönderilmez; gönderince hayır maddelerini gösterir', async () => {
    get.mockResolvedValue({ items: [item] });
    post.mockResolvedValue({ yesCount: 1, total: 2, no: ['Tezgâh temiz mi?'] });
    wrap(<MySurveyPage />);
    const send = await screen.findByRole('button', { name: '2 soru kaldı' });
    expect(send).toBeDisabled();
    fireEvent.click(screen.getAllByRole('button', { name: 'Evet' })[0]);
    fireEvent.click(screen.getAllByRole('button', { name: 'Hayır' })[1]);
    fireEvent.click(screen.getByRole('button', { name: 'Gönder' }));
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith('/inspection-surveys/my', {
        formId: 'f1',
        branchId: 'b1',
        answers: [
          { questionId: 'q1', yes: true },
          { questionId: 'q2', yes: false },
        ],
      }),
    );
    expect(await screen.findByText(/yöneticinize iletildi: Tezgâh temiz mi\?/)).toBeVisible();
  });
  it('yeni sunucuda gerekçe isteğe bağlı gönderilir; "Evet"e not yalnız istenirse açılır', async () => {
    post.mockClear();
    get.mockResolvedValue({ acceptsReason: true, items: [{ ...item, answers: null }] });
    post.mockResolvedValue({ yesCount: 1, total: 2, no: ['Tezgâh temiz mi?'] });
    wrap(<MySurveyPage />);
    fireEvent.click((await screen.findAllByRole('button', { name: 'Evet' }))[0]);
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Not ekle: Kasa sayıldı mı?' }));
    fireEvent.change(screen.getByRole('textbox', { name: /Kasa sayıldı mı/ }), { target: { value: '   ' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Hayır' })[1]);
    fireEvent.change(screen.getByRole('textbox', { name: /Tezgâh temiz mi/ }), { target: { value: ' Bez kalmadı ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Gönder' }));
    await waitFor(() => expect(post).toHaveBeenCalled());
    expect((post.mock.calls[0][1] as { answers: unknown }).answers).toEqual([
      { questionId: 'q1', yes: true },
      { questionId: 'q2', yes: false, reason: 'Bez kalmadı' },
    ]);
  });
  it('eski sunucuda gerekçe alanı çıkmaz; doldurulan ankette kendi gerekçesi görünür', async () => {
    get.mockResolvedValue({ items: [item] });
    const first = wrap(<MySurveyPage />);
    fireEvent.click((await screen.findAllByRole('button', { name: 'Hayır' }))[0]);
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    first.unmount();
    get.mockResolvedValue({ acceptsReason: true, items: [{ ...item, answered: true, answeredBranchId: 'b1', yesCount: 1, total: 2, answers: [{ questionId: 'q2', yes: false, reason: 'Bez kalmadı' }] }] });
    wrap(<MySurveyPage />);
    expect(await screen.findByText('Tezgâh temiz mi?: Bez kalmadı')).toBeVisible();
  });
  it('anket yoksa boş durum', async () => {
    get.mockResolvedValue({ items: [] });
    wrap(<MySurveyPage />);
    expect(await screen.findByText('Bugün için anket yok')).toBeVisible();
  });
});

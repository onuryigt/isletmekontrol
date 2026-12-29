/**
 * Kapanış turu (k-egitim): Eğitimler, Eğitimlerim ve Prim paylaşımı ekranları.
 */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { BonusShareDetail, BonusShareRow } from '../lib/bonusShare';
import { kurusFromInput, tl } from '../lib/bonusShare';
import type { MyTrainingDetail, MyTrainingList, TrainingCourseRow } from '../lib/training';
import { ACCOUNT_ID, BRANCH_ID, ownerAccess, reply, type Route, signedInRoutes, staffAccess } from '../test/fakeApi';
import { renderApp } from '../test/render';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };

const course: TrainingCourseRow = {
  id: 'c1',
  title: 'Gıda hijyeni',
  category: 'Hijyen',
  status: 'PUBLISHED',
  publishedAt: '2026-12-01T00:00:00Z',
  lessonCount: 2,
  questionCount: 2,
  minutes: 8,
  audienceSummary: 'Bütün çalışanlar',
  canManage: true,
  counts: { assigned: 5, completed: 3, inProgress: 1, overdue: 1, expired: 0 },
};

const status = {
  membershipId: 'm1',
  name: 'Ayşe',
  roleName: 'Personel',
  branchNames: [],
  stateLabel: 'Sınav bekliyor',
  percent: 67,
  lessonsDone: 2,
  attempts: 0,
  bestScore: null,
  startedAt: '2026-12-02T00:00:00Z',
  completedAt: null,
  dueDay: '2026-12-30',
  overdue: false,
  certificate: null,
};

const myDetail: MyTrainingDetail = {
  ...status,
  state: 'QUIZ',
  id: 'c1',
  title: 'Gıda hijyeni',
  description: 'Temel kurallar',
  category: null,
  passScore: 100,
  maxAttempts: 2,
  certificateValidDays: 365,
  lessons: [
    { id: 'l1', title: 'El yıkama', kind: 'TEXT', body: 'En az 20 saniye.', url: null, minutes: 5, file: null, done: true },
    { id: 'l2', title: 'Kaynak', kind: 'LINK', body: '', url: 'https://ornek.com', minutes: 3, file: null, done: true },
  ],
  questionCount: 2,
  quiz: [
    { id: 'q1', text: 'El kaç saniye yıkanır?', options: ['5', '20'] },
    { id: 'q2', text: 'Eldiven ne zaman değişir?', options: ['Her iş değişiminde', 'Günde bir'] },
  ],
  attemptsLeft: 2,
  attemptHistory: [],
  certificates: [],
};

describe('Eğitimler (yönetici)', () => {
  it('kurs listesinde tamamlayan ve süresi geçen sayılır; sertifika numarayla doğrulanır', async () => {
    const { api } = renderApp('/panel/egitim', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /training/courses': [course],
        'GET /training/certificates/verify': { id: 'x', number: 'EGT-2026-ABCDEFGH', courseId: 'c1', courseTitle: 'Gıda hijyeni', personName: 'Ayşe', score: 100, issuedAt: '2026-12-05T00:00:00Z', expiresAt: null, revokedAt: null, valid: true, validity: 'Geçerli', verification: 'AAAA-BBBB-CCCC' },
      },
    });
    const table = await screen.findByRole('table', { name: 'Kurslar' });
    expect(within(table).getByText('Gıda hijyeni')).toBeInTheDocument();
    expect(within(table).getByText('3/5')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Yeni kurs' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('tab', { name: 'Sertifika doğrula' }));
    await userEvent.type(screen.getByLabelText('Sertifika numarası'), 'egt-2026-abcdefgh');
    await userEvent.click(screen.getByRole('button', { name: 'Doğrula' }));
    expect(await screen.findByText(/AAAA-BBBB-CCCC/)).toBeInTheDocument();
    expect(api.find('GET', '/training/certificates/verify')[0].query.get('number')).toBe('EGT-2026-ABCDEFGH');
  });
});

describe('Eğitimlerim (personel)', () => {
  it('listede kurs ilerlemesi görünür', async () => {
    const list: MyTrainingList = { courses: [{ ...status, state: 'QUIZ', id: 'c1', title: 'Gıda hijyeni', category: null, lessonCount: 2, questionCount: 2, minutes: 8 }], certificates: [] };
    renderApp('/m/egitim', { ...signedIn, routes: { ...signedInRoutes(staffAccess()), 'GET /training/my': list } });
    expect(await screen.findByRole('region', { name: 'Gıda hijyeni' })).toBeInTheDocument();
    expect(screen.getByText('Sınav bekliyor')).toBeInTheDocument();
  });

  it('bütün sorular cevaplanmadan gönderilemez; cevaplar sırayla gider', async () => {
    const { api } = renderApp('/m/egitim/c1', {
      ...signedIn,
      routes: {
        ...signedInRoutes(staffAccess()),
        'GET /training/my/c1': myDetail,
        'POST /training/my/c1/quiz': { score: 50, correct: 1, total: 2, passScore: 100, passed: false, attemptsLeft: 1, results: [{ id: 'q1', correct: true, chosen: 1, correctIndex: null, explanation: null }, { id: 'q2', correct: false, chosen: 1, correctIndex: null, explanation: null }], certificate: null },
      },
    });
    const quiz = await screen.findByRole('region', { name: 'Sınav' });
    const send = within(quiz).getByRole('button', { name: 'Cevapları gönder' });
    expect(send).toBeDisabled();
    await userEvent.click(within(quiz).getByLabelText('20'));
    await userEvent.click(within(quiz).getByLabelText('Günde bir'));
    await userEvent.click(send);
    await waitFor(() => expect(api.find('POST', '/training/my/c1/quiz')).toHaveLength(1));
    expect(api.find('POST', '/training/my/c1/quiz')[0].body).toEqual({ answers: [1, 1] });
    expect(await within(quiz).findByText(/Puanınız %50/)).toBeInTheDocument();
  });
});

describe('Prim paylaşımı', () => {
  const row: BonusShareRow = { id: 's1', name: 'Aralık bahşiş', branchName: 'Kadıköy', periodStart: '2026-12-01', periodEnd: '2026-12-15', poolAmount: 100_001, method: 'HOURS', methodLabel: 'Çalışılan saate göre', status: 'DRAFT', people: 2, distributed: 100_001, finalizedAt: null };
  const detail: BonusShareDetail = {
    id: 's1', businessId: 'b', businessName: 'Kafe', branchId: null, branchName: 'Kadıköy', name: 'Aralık bahşiş', periodStart: '2026-12-01', periodEnd: '2026-12-15', poolAmount: 100_001,
    sourcePlanId: null, sourcePlanName: null, method: 'HOURS', methodLabel: 'Çalışılan saate göre', hoursSource: 'ATTENDANCE', hoursSourceLabel: 'Giriş-çıkış kayıtları', minMinutes: 120,
    roleWeights: {}, roleIds: [], status: 'DRAFT', note: null, calculatedAt: null, finalizedAt: null, finalizedByName: null, createdByName: 'Onur',
    totals: { people: 2, distributed: 100_001, minutes: 1440, percentTotal: null }, warnings: [],
    lines: [
      { membershipId: 'm1', personName: 'Ayşe', roleId: null, roleName: 'Garson', minutes: 900, weight: 900, manualPercent: null, excluded: false, amount: 65_218, share: 65.22, skippedReason: null },
      { membershipId: 'm2', personName: 'Burak', roleId: null, roleName: 'Garson', minutes: 480, weight: 480, manualPercent: null, excluded: false, amount: 34_783, share: 34.78, skippedReason: null },
      { membershipId: 'm3', personName: 'Cem', roleId: null, roleName: 'Garson', minutes: 60, weight: 0, manualPercent: null, excluded: false, amount: 0, share: 0, skippedReason: 'En az süreyi doldurmadı' },
    ],
  };

  it('tutar girişi kuruşa çevrilir', () => {
    expect(kurusFromInput('12.500,50')).toBe(1_250_050);
    expect(kurusFromInput('abc')).toBeNull();
    expect(tl(100_001)).toContain('1.000,01');
  });

  it('listeden ayrıntı açılır; kişi paydan çıkarılır ve aktarım onayla yapılır', async () => {
    const { api } = renderApp('/panel/prim-paylasimi', {
      ...signedIn,
      routes: { ...signedInRoutes(ownerAccess()), 'GET /bonus/shares': [row], 'GET /bonus/shares/s1': detail, 'PUT /bonus/shares/s1/lines': detail, 'POST /bonus/shares/s1/finalize': { ...detail, status: 'FINAL' } },
    });
    await userEvent.click(await screen.findByText('Aralık bahşiş'));
    const table = await screen.findByRole('table', { name: 'Paylar' });
    expect(within(table).getByText('En az süreyi doldurmadı')).toBeInTheDocument();
    await userEvent.click(within(table).getByRole('checkbox', { name: 'Burak paya girsin' }));
    await waitFor(() => expect(api.find('PUT', '/bonus/shares/s1/lines')).toHaveLength(1));
    expect(api.find('PUT', '/bonus/shares/s1/lines')[0].body).toEqual({ lines: [{ membershipId: 'm2', excluded: true }] });
    await userEvent.click(screen.getByRole('button', { name: 'Personel ödemelerine aktar' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Aktar' }));
    await waitFor(() => expect(api.find('POST', '/bonus/shares/s1/finalize')).toHaveLength(1));
  });

  const pool = { amount: 230_100, cashPayout: 180_100, ended: true, rule: 'POOL', ruleLabel: 'Havuz', days: [], taken: [] };
  const openForm = async (routes: Record<string, Route>) => {
    const r = renderApp('/panel/prim-paylasimi', { ...signedIn, routes: { ...signedInRoutes(ownerAccess()), 'GET /bonus/shares': [], 'GET /bonus/plans': [], ...routes } });
    await userEvent.click(await screen.findByRole('button', { name: 'Yeni paylaşım' }));
    return { ...r, box: await screen.findByRole('dialog') };
  };
  const pickTips = async (box: HTMLElement) => {
    await userEvent.click(await within(box).findByRole('combobox', { name: 'Havuzun kaynağı' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Tahsil edilen bahşiş' }));
  };

  it('havuz tahsil edilen bahşişten gelir; görünen tutar gönderilir', async () => {
    const { api, box } = await openForm({ 'GET /bonus/shares/tip-pool': pool, 'POST /bonus/shares': reply(201, { id: 's1' }), 'GET /bonus/shares/s1': { ...detail, tipPool: true, tips: { collected: 230_100, difference: 0, cashPayout: 180_100, ended: false, days: [{ branchId: BRANCH_ID, businessDate: '2026-12-01', amount: 230_100 }] } } });
    await pickTips(box);
    expect(await within(box).findByText('₺2.301,00')).toBeInTheDocument();
    expect(within(box).getByText(/₺1.801,00 kadarı nakit dışı alındı/)).toBeInTheDocument();
    expect(within(box).queryByRole('textbox', { name: /Havuz/ })).not.toBeInTheDocument();
    await userEvent.type(within(box).getByRole('textbox', { name: /^Ad/ }), 'Aralık');
    await userEvent.click(within(box).getByRole('button', { name: 'Hesapla' }));
    await waitFor(() => expect(api.find('POST', '/bonus/shares')).toHaveLength(1));
    expect(api.find('POST', '/bonus/shares')[0].body).toMatchObject({ tipPool: true, poolAmount: 230_100, sourcePlanId: null });
    // Son gün bitmeden aktarılamaz.
    expect(await screen.findByRole('button', { name: 'Personel ödemelerine aktar' })).toBeDisabled();
    expect(screen.getByText('Günlere göre bahşiş')).toBeInTheDocument();
  });

  it('dolu günlerde kaydedilmez, kişiye yazan kuralda uyarır; eski sunucuda seçenek yok', async () => {
    const first = await openForm({ 'GET /bonus/shares/tip-pool': { ...pool, rule: 'TAKER', ruleLabel: 'Alan kişiye', taken: [{ branchId: BRANCH_ID, branchName: 'Kadıköy', from: '2026-12-03', to: '2026-12-03', shareId: 's0', shareName: 'Ay başı' }] } });
    await pickTips(first.box);
    expect(await within(first.box).findByText(/Kadıköy · .* · Ay başı/)).toBeInTheDocument();
    expect(within(first.box).getByText(/kuralı "Alan kişiye"/)).toBeInTheDocument();
    await userEvent.type(within(first.box).getByRole('textbox', { name: /^Ad/ }), 'Aralık');
    expect(within(first.box).getByRole('button', { name: 'Hesapla' })).toBeDisabled();
    first.unmount();
    const old = await openForm({ 'GET /bonus/shares/tip-pool': reply(400, { message: 'Geçersiz kimlik.' }) });
    await waitFor(() => expect(old.api.find('GET', '/bonus/shares/tip-pool')).toHaveLength(1));
    expect(within(old.box).getByRole('textbox', { name: /Havuz/ })).toBeInTheDocument();
    expect(within(old.box).queryByRole('combobox', { name: 'Havuzun kaynağı' })).not.toBeInTheDocument();
  });
});

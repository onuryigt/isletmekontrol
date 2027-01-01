import { fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { AttentionItem, MyAccess } from '../../../api/types';
import { setLanguage, t } from '../../../i18n';
import { COMPLETE_LANGUAGES } from '../../../i18n/languages';
import { attentionText } from '../../../lib/attention';
import { ACCOUNT_ID, BRANCH_ID, ownerAccess, signedInRoutes, type FakeRequest } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';

const rules = { noSaleLimit: 3, treatPoints: 5, deviation: 50, resetStock: false };
const from = '2026-01-02T02:00:00Z';
const tills = [{ id: 'a', name: 'Ana kasa', open: true, cashier: 'Ayşe', overdue: true }, { id: 'b', name: 'Bahçe kasası', open: false, cashier: 'Veli', overdue: false }];
const pulse = { timezone: 'Europe/Istanbul', branchId: BRANCH_ID, name: 'Merkez', day: '2026-01-02', open: [], total: 0, unpaid: 0, channels: [],
  issues: [], alerts: [] as string[], missing: 0, ratio: 0, past: 0, noSale: 0, staleMinutes: 60, drawer: { ...rules }, openTooLong: 0, tills: [] as typeof tills };
const stats = { from, to: '2026-01-03T02:00:00Z', timezone: 'Europe/Istanbul', day: '2026-01-02', currency: 'TRY', average: 0, open: [], cards: [],
  categories: [], staff: [], staffDetail: [], operations: [], payments: [], hours: [], methods: [] };
const shift = { id: 's', businessDate: '2026-01-02', openedBy: 'Ayşe', openedAt: from, opening: 0 };
type Item = Omit<typeof pulse, 'openTooLong' | 'tills' | 'drawer'> & Partial<Pick<typeof pulse, 'openTooLong' | 'tills'>> & { drawer: object | null };

/** Sunucu gibi: kural kaydedilince sonraki okumada yeni değer döner. */
async function panel(item: Item = pulse, sessions: object[] = [], timeline: object[] = [], spotCountsToDecide: string[] = [], days?: object[]) {
  const access = { ...ownerAccess(), modules: { POS: true } } as MyAccess;
  access.permissions = { ...access.permissions, POS_MANAGE: 'ACCOUNT', POS_REPORTS_VIEW: 'ACCOUNT' };
  const { api } = renderApp('/panel/satis-ekrani/kasa', { token: 'tok', accountId: ACCOUNT_ID, routes: {
    ...signedInRoutes(access), 'GET /pos-admin/drawers': () => [item],
    ['GET /pos-admin/drawers/' + BRANCH_ID]: { stats, issues: [], manage: true, timeline, sessions, spotCountsToDecide, days },
    [`POST /pos-admin/drawers/${BRANCH_ID}/spot-counts/mid/decision`]: () => {
      spotCountsToDecide.splice(0);
      return { id: 'mid', approval: { decision: 'APPROVED', at: from, byName: 'Yönetici' } };
    },
    [`PUT /pos-admin/drawers/${BRANCH_ID}/rules`]: ({ body }: FakeRequest) => { item = { ...item, drawer: { ...item.drawer, ...body } }; return item.drawer; },
  } });
  // Sayfa ayrı paketten yüklenir; yoğun makinede ilk açılış uzayabilir.
  fireEvent.click(await screen.findByText('Uyarı sınırları', {}, { timeout: 30_000 }));
  return api.calls;
}
const hours = () => screen.getByLabelText('Açık kasa uyarısı (saat)');
const button = () => screen.getByText('Kuralları kaydet');
async function save(calls: FakeRequest[]) {
  const before = calls.filter(c => c.method === 'PUT').length;
  fireEvent.click(button());
  await screen.findByText('Kaydedildi.');
  const sent = calls.filter(c => c.method === 'PUT');
  expect(sent).toHaveLength(before + 1);
  return sent[before].body;
}

describe('Kasada bırakılandan farklı açılış', () => {
  it('yalnız eksik ya da fazla açılan kasanın kartında yazar', async () => {
    await panel(pulse, [{ ...shift, id: 'c', opening: 7500, previousCarryOver: 7000, openingDifference: 500 }, { ...shift, id: 'b', opening: 7000, previousCarryOver: 10000, openingDifference: -3000 },
      { ...shift, id: 'a', previousCarryOver: 0, openingDifference: 0 }, { ...shift, id: 'eski' }]);
    expect(screen.getByText('Önceki kasadan kalan ₺100,00 · Açılış ₺70,00 · Açılış farkı -₺30,00')).toBeVisible();
    expect(screen.getByText('Önceki kasadan kalan ₺70,00 · Açılış ₺75,00 · Açılış farkı ₺5,00')).toBeVisible();
    expect(screen.getAllByText(/Açılış farkı/)).toHaveLength(2);
  });
});

describe('Açık kasa uyarısının süresi', () => {
  it.each(['1', '48'])('%s saat kaydedilir', async value => {
    const calls = await panel();
    fireEvent.change(hours(), { target: { value } });
    expect(await save(calls)).toEqual({ ...rules, maxOpenHours: Number(value) });
  });

  it('boşaltmak uyarı süresini kapatır', async () => {
    const calls = await panel({ ...pulse, drawer: { ...rules, maxOpenHours: 12 } });
    expect(hours()).toHaveValue('12');
    fireEvent.change(hours(), { target: { value: '' } });
    expect(await save(calls)).toEqual({ ...rules, maxOpenHours: null });
  });

  it('0, 49, küsurat, eksi ve yazı kaydedilemez', async () => {
    const calls = await panel();
    for (const value of ['0', '49', '1.5', '1,5', '-3', 'on', ' ']) {
      fireEvent.change(hours(), { target: { value } });
      expect(hours()).toBeInvalid();
      expect(button()).toBeDisabled();
    }
    fireEvent.click(button());
    expect(calls.some(c => c.method === 'PUT')).toBe(false);
  });

  it('dokunulmayan süre başka kuralla birlikte gönderilmez, sunucudaki değer kalır', async () => {
    const calls = await panel({ ...pulse, drawer: { ...rules, maxOpenHours: 12 } });
    fireEvent.change(screen.getByLabelText('Satışsız açılış sınırı'), { target: { value: '7' } });
    expect(await save(calls)).toEqual({ ...rules, noSaleLimit: 7 });
    expect(hours()).toHaveValue('12');
  });

  it('süreyi bilmeyen eski sunucuda alan görünmez ve boş değer gönderilmez', async () => {
    const { openTooLong: _, tills: __, ...old } = pulse;
    const calls = await panel(old);
    expect(screen.queryByLabelText('Açık kasa uyarısı (saat)')).toBeNull();
    expect(await save(calls)).toEqual(rules);
  });
});

describe('Paneldeki açık kasa ve ara sayımlar', () => {
  it('önceki günden açık kalan kasa, adı ve kasiyeriyle uyarılır; kapalı kasa yazılmaz', async () => {
    await panel({ ...pulse, alerts: ['POS_TILL_OPEN'], openTooLong: 1, tills }, [{ ...shift, overdue: true }]);
    const [card, row] = screen.getAllByText(/Kasa önceki iş gününden açık kaldı/);
    expect(card).toHaveTextContent('Ana kasa · Ayşe');
    expect(card).not.toHaveTextContent('Bahçe');
    expect(row.closest('.MuiCard-root')).toHaveTextContent('Kasa açık');
  });

  it('süresi dolan kasa önceki günden kalmış gibi anlatılmaz, uyarı yoksa hiçbiri görünmez', async () => {
    await panel({ ...pulse, alerts: ['POS_TILL_OPEN'], openTooLong: 1, tills: [{ ...tills[0], overdue: false }] }, [shift]);
    expect(screen.getByText(/Kasa açık kalma süresini aştı/)).toHaveTextContent('Ana kasa · Ayşe');
    expect(screen.queryByText(/önceki iş gününden/)).toBeNull();
  });

  it('vardiyanın ara sayımları ve hareketi sayılan, beklenen ve farkı kuruşuyla gösterir', async () => {
    const row = { id: 'c', createdAt: from, actor: 'Ayşe', cash: 152005, note: 'Öğlen sayımı' };
    await panel(pulse, [{ ...shift, spotCounts: [{ ...row, expected: 152010, diff: -5 }, { ...row, id: 'e', note: 'Farksız kayıt' }] }],
      [{ id: 'c', kind: 'COUNT', actor: 'Ayşe', createdAt: from, amount: 152005, diff: -5 }, { id: 'z', kind: 'COUNT', actor: 'Veli', createdAt: from, amount: 0, diff: 0 }]);
    expect(screen.getByText('Öğlen sayımı').parentElement).toHaveTextContent('Ara sayım2 Oca 2026 05:00 · Ayşe₺1.520,05Beklenen nakit ₺1.520,10Fark -₺0,05');
    expect(screen.getByText('Farksız kayıt').parentElement).not.toHaveTextContent(/Beklenen|Fark /);
    expect(screen.getByText('₺1.520,05 · Fark -₺0,05')).toBeVisible();
    expect(within(screen.getByText('Veli').parentElement!).getByText('₺0,00 · Fark ₺0,00')).toBeVisible();
  });
});

describe('Ana sayfadaki açık kasa satırı', () => {
  const line = (data: AttentionItem['data']) => attentionText({ id: '1', kind: 'POS_TILL_OPEN', severity: 'warning', branchId: BRANCH_ID, branchName: 'Merkez', at: from, link: '/', data });
  it('süre, kasa sayısı ve kasa adı yazılır; bir saat dolmadıysa sıfır saat denmez', () => {
    expect(line({ count: 1, hours: 26, names: 'Ana kasa' })).toEqual({ text: '1 kasa en az 26 saattir açık · Ana kasa', action: 'Kasa geçmişine bak' });
    expect(line({ count: 1, hours: 0, names: null }).text).toBe('Kasa önceki iş gününden açık kaldı.');
  });

  it.each(COMPLETE_LANGUAGES.filter(l => l !== 'tr'))('%s dilinde yeni metinler Türkçe kalmaz', async language => {
    await setLanguage(language, { remember: false });
    for (const text of ['İş günü', 'Kapatıldı', 'Yeniden açıldı', 'Yeniden açma nedeni', 'Z raporu', 'Çevrim içi ödeme', 'Sayımı onayla', 'Sayımı reddet', 'Sayılan türlerin farkı',
      'Her türün toplamını girin. Saymadığınızı boş bırakın. İade fazlaysa eksi tutar girin.',
      'Ara sayım', 'Beklenen nakit', 'Fark', 'Açık kasa uyarısı (saat)', 'Kasa açık kalma süresini aştı.', 'Kasa önceki iş gününden açık kaldı.',
      '1–48 saat. Boş bırakırsanız yalnızca iş günü bitince uyarı verilir.']) expect(t(text)).not.toBe(text);
    const { text, action } = line({ count: 2, hours: 26, names: 'Ana kasa' });
    expect(text).toMatch(/26.*2|2.*26/);
    expect(text + action).not.toMatch(/saattir|geçmişine|[{}]/);
  });
});

it('panelde ayrı yetkili şubenin kapanmış vardiyasındaki sayımı onaylar', async () => {
  const calls = await panel(pulse, [{ ...shift, closedBy: 'Veli', spotCounts: [
    { id: 'mid', actor: 'Ayşe', createdAt: from, cash: 1000, expected: 1000, diff: 0 },
  ] }], [], ['mid']);
  fireEvent.click(screen.getByText('Sayımı onayla'));
  fireEvent.click(screen.getByText('Kararı kaydet'));
  await screen.findByText('Kuralları kaydet');
  expect(calls.filter(c => c.method === 'POST')).toEqual([expect.objectContaining({
    path: '/pos-admin/drawers/' + BRANCH_ID + '/spot-counts/mid/decision', body: { decision: 'APPROVED' },
  })]);
});

it('yeniden açılan günün her kapanışını bir kez, şubenin saati ve gerekçesiyle gösterir', async () => {
  const first = { businessDate: shift.businessDate, part: 1, closedBy: 'Ada', closedAt: '2026-01-02T22:00:00Z', zNo: 'Z-101',
    reopenedAt: '2026-01-02T22:09:00Z', reopenedBy: 'Ece', reopenReason: 'Son teslimat eksik' };
  const second = { businessDate: shift.businessDate, part: 2, closedBy: 'Can', closedAt: '2026-01-02T23:00:00Z', zNo: 'Z-102' };
  await panel(pulse, [shift, { ...shift, id: 's2' }], [
    { id: 'event', actor: 'Can', kind: 'DAY_REOPEN', createdAt: first.reopenedAt, amount: 0 },
  ], [], [second, first, { ...second, businessDate: '2026-01-01', part: 1, zNo: 'Z-100' }]);
  const history = screen.getByRole('region', { name: 'İş günü · 2 Oca 2026' });
  const rows = within(history).getAllByRole('listitem');
  expect(rows).toHaveLength(2);
  expect(rows[0]).toHaveTextContent(/3 Oca 2026 01:00.*Ada.*Z-101/);
  expect(rows[0]).toHaveTextContent(/Yeniden açıldı.*3 Oca 2026 01:09.*Ece.*Yeniden açma nedeni.*Son teslimat eksik/);
  expect(rows[1]).toHaveTextContent(/3 Oca 2026 02:00.*Can.*Z-102/);
  expect(rows[1]).not.toHaveTextContent('Yeniden açıldı');
  expect(screen.queryByText(/Z-100/)).toBeNull();
  expect(screen.queryByText('DAY_REOPEN')).toBeNull();
  expect(screen.getAllByText('Yeniden açıldı')).toHaveLength(2);
});

it('yeni kapanış henüz yoksa onaylanmış gibi göstermez ve Z numarası uydurmaz', async () => {
  await panel(pulse, [shift], [], [], [{ businessDate: shift.businessDate, part: 1, closedAt: from,
    closedBy: 'Can', reopenedAt: '2026-01-02T03:00:00Z', reopenedBy: 'Ece', zNo: null }]);
  const row = screen.getByRole('region', { name: 'İş günü · 2 Oca 2026' });
  expect(within(row).getAllByRole('listitem')).toHaveLength(1);
  expect(row).toHaveTextContent('Yeniden açıldı');
  expect(row).not.toHaveTextContent(/Onaylandı|Z raporu|Yeniden açma nedeni/);
});

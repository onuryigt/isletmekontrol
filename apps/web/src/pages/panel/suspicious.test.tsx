import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { SaleAlertBranchSettings, SaleAlertCounts, SaleAlertRow } from '../../api/types';
import { parseReceiptFilters, receiptBadges, receiptSearch, rulesFormToBody, rulesToForm } from '../../lib/receipts';
import type { AlertRecipients, DeviationReport } from '../../lib/saleDeviations';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, type FakeRequest, ownerAccess, reply, type Route, signedInRoutes } from '../../test/fakeApi';
import { renderApp } from '../../test/render';

const SALE = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
const CAN = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1';
const AYSE = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2';
const ESKI = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb3';
const period = { from: '2026-12-07', to: '2026-12-13', timeZone: 'Europe/Istanbul' };
const oldRules = { notifyEnabled: true, cancelEnabled: true, cancelMinTotal: 0, returnEnabled: true, returnMinTotal: 0, discountEnabled: true, discountMinPct: 20, discountMinTotal: 0 };
const rules = { ...oldRules, treatEnabled: true, treatMinTotal: 5_000, unpaidEnabled: false, unpaidMinTotal: 0 };

const branchRow = (over: Partial<SaleAlertBranchSettings> = {}): SaleAlertBranchSettings => ({
  branchId: BRANCH_ID, branchName: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe', custom: true, canManage: true, rules, notifyMemberIds: [], activeRecipientCount: null, updatedAt: '2026-12-01T00:00:00Z', ...over,
});
const settings = (over: Partial<SaleAlertBranchSettings> = {}) => ({ defaults: { ...rules, treatEnabled: false, treatMinTotal: 0 }, branches: [branchRow(over)] });
const counts: SaleAlertCounts = {
  total: 1, cancelledCount: 0, cancelledTotal: 0, lateCancelledCount: 0, lateCancelledTotal: 0, returnCount: 0, returnTotal: 0, discountCount: 0, discountTotal: 0,
  treatCount: 1, treatTotal: 9_000, unpaidCount: 1, unpaidTotal: 4_000, pending: 1, ok: 0, issue: 0,
};
const row: SaleAlertRow = {
  id: SALE, externalId: 'K-12', receiptNo: '12', branchId: BRANCH_ID, branchName: 'Kadıköy', soldAt: '2026-12-12T10:15:00Z', type: 'SALE', status: 'COMPLETED', kind: 'UNPAID', kinds: ['UNPAID', 'TREAT'], kindLabel: 'Ödenmez',
  treatValue: 9_000, unpaidValue: 4_000, total: 13_000, discountTotal: 0, discountPct: 0, cancelledAt: null, staffMembershipId: CAN, staffName: 'Can Demir', review: null,
};
const recipients = (over: Partial<AlertRecipients> = {}): AlertRecipients => ({
  branchId: BRANCH_ID, everyone: true,
  members: [
    { membershipId: AYSE, name: 'Ayşe Kaya', roleName: 'Şube Müdürü', selected: false, canReceive: true },
    { membershipId: CAN, name: 'Can Demir', roleName: 'Kasiyer', selected: false, canReceive: true },
  ],
  ...over,
});
const metric = (metric: 'CANCEL' | 'RETURN' | 'DISCOUNT', label: string, over = {}) => ({ metric, label, rate: 0, events: 0, receipts: 30, ownRate: 0, branchRate: 0, score: 0, deviates: false, ...over });
const deviations: DeviationReport = {
  period, history: { from: '2026-09-08', to: '2026-12-06', days: 90 },
  rules: { minReceipts: 20, minOwnHistory: 50, minBranchHistory: 100, minEvents: 3, factor: 2, minPoints: 2 }, total: 2, deviating: 1,
  rows: [
    { branchId: BRANCH_ID, branchName: 'Kadıköy', membershipId: CAN, name: 'Can Demir', status: 'DEVIATES', score: 100, reasons: ['İptal oranı %20 (6/30 fiş); kendi geçmişi %1,7, şube geçmişi %1,6.'], insufficient: [],
      metrics: [metric('CANCEL', 'İptal oranı', { rate: 20, events: 6, ownRate: 1.7, branchRate: 1.6, score: 100, deviates: true }), metric('RETURN', 'İade oranı'), metric('DISCOUNT', 'İndirim oranı', { rate: 12.5, events: 4, ownRate: null, branchRate: null, score: null })] },
    { branchId: BRANCH_ID, branchName: 'Kadıköy', membershipId: null, name: 'Eda', status: 'INSUFFICIENT', score: null, reasons: [], insufficient: [{ code: 'FEW_OWN_HISTORY', have: 5, need: 50, text: 'Kişinin geçmişinde 5 fiş var; puan için en az 50 fiş gerekir.' }],
      metrics: [metric('CANCEL', 'İptal oranı'), metric('RETURN', 'İade oranı'), metric('DISCOUNT', 'İndirim oranı')] },
  ],
};

const open = (extra: Record<string, Route> = {}, search = 'sekme=supheli') =>
  renderApp(`/panel/fisler?${search}`, {
    token: 'tok', accountId: ACCOUNT_ID,
    routes: {
      ...signedInRoutes(ownerAccess()),
      'GET /sales-alerts': { period, total: 1, rows: [row] },
      'GET /sales-alerts/summary': { period, totals: counts, branches: [{ branchId: BRANCH_ID, branchName: 'Kadıköy', ...counts }], staff: [] },
      'GET /sales-alerts/settings': settings(),
      [`GET /sales-alerts/settings/${BRANCH_ID}/recipients`]: recipients(),
      'GET /sales-alerts/deviations': deviations,
      ...extra,
    },
  });
const searchOf = () => new URLSearchParams(screen.getByTestId('location').getAttribute('data-search') ?? '');
const openRules = async () => {
  await userEvent.click((await screen.findAllByRole('button', { name: 'Kurallar' })).at(-1)!);
  return screen.findByRole('dialog', { name: 'Şüpheli işlem kuralları' });
};

describe('şüpheli işlem: saf işlevler', () => {
  it('görünüm ve geçmiş uzunluğu adreste durur; bozuk değer varsayılana düşer', () => {
    const f = parseReceiptFilters(new URLSearchParams('sekme=supheli&gorunum=sapma&gecmis=180&islem=ikram'));
    expect(f).toMatchObject({ alertView: 'deviation', historyDays: 180, alertKind: 'TREAT' });
    expect(receiptSearch(f).toString()).toBe('sekme=supheli&islem=ikram&gorunum=sapma&gecmis=180');
    expect(parseReceiptFilters(new URLSearchParams('gorunum=x&gecmis=7'))).toMatchObject({ alertView: 'list', historyDays: 90 });
  });
  it('eski sunucunun kuralında ikram ve ödenmez gövdeye yazılmaz', () => {
    expect(rulesFormToBody(rulesToForm(oldRules)).body).not.toHaveProperty('treatEnabled');
    expect(rulesFormToBody({ ...rulesToForm(rules), treatMinTotal: '1.250,50' }).body).toMatchObject({ treatEnabled: true, treatMinTotal: 1250.5, unpaidEnabled: false, unpaidMinTotal: 0 });
    expect(rulesFormToBody({ ...rulesToForm(rules), treatMinTotal: '12 50' }).errors).toHaveProperty('treatMinTotal');
    // Tarayıcıda 0.125 yazıp 125 TL (sonra 13 kuruş) kaydedilebiliyordu.
    for (const text of ['0.125', '-5']) expect(rulesFormToBody({ ...rulesToForm(rules), treatMinTotal: text })).toMatchObject({ body: null, errors: { treatMinTotal: expect.any(String) } });
  });
  it('fiş rozetlerinde ikram ve ödenmez görünür', () => {
    expect(receiptBadges({ type: 'SALE', status: 'COMPLETED', cancelledAfterClose: false, flags: ['UNPAID', 'TREAT'] }).map((b) => b.label)).toEqual(['Ödenmez', 'İkram', 'İnceleme bekliyor']);
  });
});

describe('ikram ve ödenmez', () => {
  it('bir fişin bütün türleri ve değerleri listede ve özette görünür', async () => {
    const { api } = open();
    const table = await screen.findByRole('table', { name: 'Şüpheli işlemler' });
    expect(within(table).getByText('Ödenmez')).toBeInTheDocument();
    expect(within(table).getByText('İkram')).toBeInTheDocument();
    expect(within(table).getByText(/ikram ₺90,00/)).toBeInTheDocument();
    expect(within(table).getByText(/ödenmez ₺40,00/)).toBeInTheDocument();
    expect(await screen.findByRole('region', { name: 'İkram' })).toHaveTextContent('₺90,00');
    await userEvent.click(screen.getByRole('combobox', { name: 'İşlem türü' }));
    await userEvent.click(await screen.findByRole('option', { name: 'İkram' }));
    await waitFor(() => expect(api.find('GET', '/sales-alerts').at(-1)!.query.get('kind')).toBe('TREAT'));
  });

  it('eski sunucuda yeni tür, görünüm ve kural hiç gösterilmez', async () => {
    const { treatCount: _a, treatTotal: _b, unpaidCount: _c, unpaidTotal: _d, ...old } = counts;
    open({
      'GET /sales-alerts/settings': { defaults: oldRules, branches: [{ ...branchRow(), rules: oldRules, notifyMemberIds: undefined, activeRecipientCount: undefined }] },
      'GET /sales-alerts/summary': { period, totals: old, branches: [], staff: [] },
      'GET /sales-alerts': { period, total: 1, rows: [{ ...row, kind: 'HIGH_DISCOUNT', kinds: undefined, treatValue: undefined, unpaidValue: undefined }] },
    }, 'sekme=supheli&gorunum=sapma');
    expect(await screen.findByRole('table', { name: 'Şüpheli işlemler' })).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Görünüm' })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('combobox', { name: 'İşlem türü' }));
    expect(await screen.findByRole('option', { name: 'Yüksek indirim' })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: 'İkram' })).not.toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    const dialog = await openRules();
    expect(await within(dialog).findByRole('switch', { name: 'Yüksek indirimi şüpheli işlem say' })).toBeInTheDocument();
    expect(within(dialog).queryByRole('switch', { name: 'İkramları şüpheli işlem say' })).not.toBeInTheDocument();
    expect(within(dialog).queryByRole('radio')).not.toBeInTheDocument();
  });
});

describe('sıra dışı fişler', () => {
  const odd = {
    history: { from: '2026-09-08', to: '2026-12-06', days: 90, needed: 100 }, minScore: 35, scored: 240, total: 1,
    branches: [{ branchId: BRANCH_ID, branchName: 'Kadıköy', receipts: 40, compared: false }],
    rows: [{ id: SALE, externalId: 'K-12', receiptNo: '12', branchId: BRANCH_ID, branchName: 'Kadıköy', soldAt: '2026-12-12T10:15:00Z', type: 'SALE', status: 'COMPLETED', total: 13_000, discountTotal: 0, currency: 'TRY',
      staffMembershipId: CAN, staffName: 'Can Demir', score: 40, review: null,
      reasons: [{ code: 'REOPEN', points: 25, text: 'Ödendikten sonra 1 kez yeniden açılmış.' }, { code: 'VOIDS', points: 15, text: 'Adisyondan 3 kalem silinmiş.' }] }],
  };
  const routes = { 'GET /sales-alerts/settings': { ...settings(), oddity: true }, 'GET /sales-alerts/oddities': odd };

  it('puan nedenleriyle görünür, geçmişi az olan şube söylenir, fiş buradan incelenir', async () => {
    const puts: FakeRequest[] = [];
    const { api } = open({ ...routes, [`PUT /sales-alerts/${SALE}/review`]: (r: FakeRequest) => (puts.push(r), {}) });
    await userEvent.click(await screen.findByRole('button', { name: 'Sıra dışı fişler' }));
    const item = (await screen.findByText('Adisyondan 3 kalem silinmiş.')).closest('.MuiCard-root') as HTMLElement;
    expect(item).toHaveTextContent('40');
    expect(within(item).getByText('Ödendikten sonra 1 kez yeniden açılmış.')).toBeInTheDocument();
    expect(screen.getByText(/240 fişin 1 tanesi/)).toBeInTheDocument();
    expect(screen.getByText(/Kadıköy.*geçmişi az/)).toBeInTheDocument();
    expect(searchOf().get('gorunum')).toBe('puan');
    await userEvent.click(within(item).getByRole('button', { name: 'Fiş 12: incele' }));
    const dialog = await screen.findByRole('dialog', { name: 'Fiş 12 incelemesi' });
    await userEvent.click(within(dialog).getByRole('radio', { name: 'Sorun yok' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'İncelemeyi kaydet' }));
    await waitFor(() => expect(puts[0]?.body).toEqual({ status: 'OK', odd: true }));
    expect(api.find('GET', '/sales-alerts/oddities').length).toBeGreaterThan(0);
  });

  it('sunucu puan vermiyorsa görünüm çıkmaz', async () => {
    open({}, 'sekme=supheli&gorunum=puan');
    expect(await screen.findByRole('table', { name: 'Şüpheli işlemler' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Sıra dışı fişler' })).not.toBeInTheDocument();
  });
});

describe('kurallar ve bildirim alıcıları', () => {
  it('ikram eşiği TL gider; alıcı değişmediyse gövdeye yazılmaz', async () => {
    const puts: FakeRequest[] = [];
    open({ [`PUT /sales-alerts/settings/${BRANCH_ID}`]: (r: FakeRequest) => (puts.push(r), {}) });
    const dialog = await openRules();
    const min = await within(dialog).findByRole('textbox', { name: 'En az ikram tutarı' });
    expect(min).toHaveValue('50');
    await userEvent.clear(min);
    await userEvent.type(min, '75,50');
    await userEvent.click(within(dialog).getByRole('switch', { name: 'Ödenmezleri şüpheli işlem say' }));
    await userEvent.type(within(dialog).getByRole('textbox', { name: 'En az ödenmez tutarı' }), '40');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(puts).toHaveLength(1));
    expect(puts[0].body).toMatchObject({ treatEnabled: true, treatMinTotal: 75.5, unpaidEnabled: true, unpaidMinTotal: 40 });
    expect(puts[0].body).not.toHaveProperty('notifyMemberIds');
  });

  it('kişi seçilir; seçim boşken kaydedilmez; herkese dönünce boş dizi gider', async () => {
    const puts: FakeRequest[] = [];
    open({ [`PUT /sales-alerts/settings/${BRANCH_ID}`]: (r: FakeRequest) => (puts.push(r), {}) });
    const dialog = await openRules();
    await userEvent.click(await within(dialog).findByRole('radio', { name: 'Yalnız seçtiğim kişiler' }));
    expect(within(dialog).getByText('En az bir kişi seçin ya da bildirimi herkese gönderin.')).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    expect(puts).toHaveLength(0);
    await userEvent.click(within(dialog).getByRole('combobox', { name: 'Kişiler' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Ayşe Kaya · Şube Müdürü' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(puts).toHaveLength(1));
    expect(puts[0].body).toMatchObject({ notifyMemberIds: [AYSE] });
    await userEvent.click(within(dialog).getByRole('radio', { name: 'Yalnız seçtiğim kişiler' }));
    await userEvent.click(within(dialog).getByRole('radio', { name: 'Şubenin satışlarını gören herkes' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(puts).toHaveLength(2));
    expect(puts[1].body).toMatchObject({ notifyMemberIds: [] });
  });

  it('seçilen hiç kimse şubeyi göremiyorsa uyarır; yetkisi biten kişi kaydedilmez', async () => {
    const puts: FakeRequest[] = [];
    open({
      'GET /sales-alerts/settings': settings({ notifyMemberIds: [ESKI], activeRecipientCount: 0 }),
      [`GET /sales-alerts/settings/${BRANCH_ID}/recipients`]: recipients({ everyone: false, members: [...recipients().members, { membershipId: ESKI, name: 'Eski Müdür', roleName: null, selected: true, canReceive: false }] }),
      [`PUT /sales-alerts/settings/${BRANCH_ID}`]: (r: FakeRequest) => (puts.push(r), {}),
    });
    expect(await screen.findByText(/Şüpheli işlem bildirimi kimseye gitmiyor: Kadıköy/)).toBeInTheDocument();
    const dialog = await openRules();
    expect(await within(dialog).findByText(/Bildirim şu anda kimseye gitmiyor/)).toBeInTheDocument();
    await userEvent.click(await within(dialog).findByRole('combobox', { name: 'Kişiler' }));
    expect(screen.queryByRole('option', { name: /Eski Müdür/ })).not.toBeInTheDocument();
    await userEvent.click(await screen.findByRole('option', { name: /Can Demir/ }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(puts).toHaveLength(1));
    expect(puts[0].body).toMatchObject({ notifyMemberIds: [CAN] });
  });
});

describe('kişinin geçmişine göre fark', () => {
  it('fark, yetersiz veri ve kişinin fişlerine geçiş', async () => {
    const { api } = open();
    await userEvent.click(await screen.findByRole('button', { name: 'Kişiye göre fark' }));
    expect(await screen.findByText(/İptal oranı %20 \(6\/30 fiş\)/)).toBeInTheDocument();
    expect(screen.getByText('Geçmişinden farklı')).toBeInTheDocument();
    expect(screen.getByText('Karşılaştırmaya yetecek fiş yok')).toBeInTheDocument();
    expect(screen.getByText(/puan için en az 50 fiş gerekir/)).toBeInTheDocument();
    expect(screen.getByText(/kasadaki ad, bir personelle eşleşmemiş/)).toBeInTheDocument();
    expect(screen.getByText('Geçmişle karşılaştırılamadı')).toBeInTheDocument();
    expect(screen.getByText(/en az 2 katı ve 2 puan üstündeyse/)).toBeInTheDocument();
    expect(screen.queryByText(/Sorun yok/)).not.toBeInTheDocument();
    const q = api.find('GET', '/sales-alerts/deviations').at(-1)!.query;
    expect([q.get('historyDays'), q.get('limit'), q.get('offset')]).toEqual(['90', '50', null]);
    await userEvent.click(screen.getByRole('combobox', { name: 'Karşılaştırılan geçmiş' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Önceki 180 gün' }));
    await waitFor(() => expect(api.find('GET', '/sales-alerts/deviations').at(-1)!.query.get('historyDays')).toBe('180'));
    expect(screen.getAllByRole('button', { name: /şüpheli işlemlerini göster/ })).toHaveLength(1);
    await userEvent.click(screen.getByRole('button', { name: 'Can Demir: şüpheli işlemlerini göster' }));
    expect(await screen.findByRole('table', { name: 'Şüpheli işlemler' })).toBeInTheDocument();
    expect([searchOf().get('sube'), searchOf().get('personel'), searchOf().get('gorunum')]).toEqual([BRANCH_ID, CAN, null]);
  });

  it('hata ve boş durum', async () => {
    open({ 'GET /sales-alerts/deviations': reply(403, { message: 'Bu şubeyi göremezsiniz.' }) }, 'sekme=supheli&gorunum=sapma');
    expect(await screen.findByText('Bu şubeyi göremezsiniz.')).toBeInTheDocument();
  });
  it('kişi yoksa boş durum gösterir', async () => {
    open({ 'GET /sales-alerts/deviations': { ...deviations, total: 0, deviating: 0, rows: [] } }, 'sekme=supheli&gorunum=sapma');
    expect(await screen.findByText('Bu aralıkta karşılaştırılacak kişi yok')).toBeInTheDocument();
  });
});

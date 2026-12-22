import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { MyAccess } from '../../../api/types';
import { dayKey, fmtDate, fmtMoney } from '../../../lib/format';
import { balanceLabel, bpOf, discountPreview, earnPreview, type LoyaltyMember, type LoyaltyProgram, type LoyaltyScope, pctOfBp, pointsLabel, stampProgress } from '../../../lib/loyalty';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, type FakeRequest, ownerAccess, reply, signedInRoutes, staffAccess } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';
import { visibleCards } from '../../staff/StaffHome';
import { navFor } from '../PanelLayout';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const MEMBER_ID = '77777777-7777-4777-8777-777777777777';

function managerAccess(on = true): MyAccess {
  const a = ownerAccess();
  return { ...a, permissions: { ...a.permissions, ...(on ? { LOYALTY_MANAGE: 'ACCOUNT', LOYALTY_OPERATE: 'ACCOUNT' } : {}) }, modules: { LOYALTY: on } } as MyAccess;
}
function cashierAccess(): MyAccess {
  const a = staffAccess();
  return { ...a, permissions: { ...a.permissions, LOYALTY_OPERATE: 'BRANCH' }, modules: { LOYALTY: true } } as MyAccess;
}

const program = (over: Partial<LoyaltyProgram> = {}): LoyaltyProgram => ({
  businessId: BUSINESS_ID,
  saved: true,
  type: 'STAMP',
  typeLabel: 'Damga kartı',
  active: true,
  name: 'Kahve kartı',
  stampThreshold: 10,
  stampReward: 'Ücretsiz kahve',
  earnRateBp: 500,
  minSpend: 0,
  discountRateBp: 1000,
  discountCap: null,
  discountFrequency: 'UNLIMITED',
  discountFrequencyLabel: 'Sınırsız',
  expiryDays: null,
  codeFormat: 'QR',
  cardTitle: null,
  updatedByName: 'Ayşe Yılmaz',
  updatedAt: '2026-12-01T09:00:00.000Z',
  canEdit: true,
  smsEnabled: false,
  ...over,
});

const member = (over: Partial<LoyaltyMember> = {}): LoyaltyMember => ({
  id: MEMBER_ID,
  businessId: BUSINESS_ID,
  code: 'SDK-ABCD-1234',
  name: 'Deniz Kaya',
  phone: '0532 *** ** 67',
  hasPhone: true,
  consentAt: '2026-12-01T09:00:00.000Z',
  partyId: null,
  partyName: null,
  balance: 4,
  available: 4,
  earnedTotal: 4,
  redeemedTotal: 0,
  visitCount: 4,
  lastVisitAt: '2026-12-10T09:00:00.000Z',
  expiresAt: null,
  note: null,
  archivedAt: null,
  deleted: false,
  createdByName: 'Ayşe Yılmaz',
  createdAt: '2026-12-01T09:00:00.000Z',
  ...over,
});

const scope: LoyaltyScope = {
  items: [{ branchId: BRANCH_ID, branchName: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe', canManage: true }],
  businesses: [{ id: BUSINESS_ID, name: 'Yılmaz Kafe', canManage: true, programActive: true, programType: 'STAMP', programName: 'Kahve kartı' }],
  smsEnabled: false,
};

const routes = (a: MyAccess, extra: Record<string, unknown> = {}) => ({
  ...signedInRoutes(a),
  'GET /loyalty/scope': scope,
  'GET /loyalty/program': program(),
  'GET /loyalty/members': { total: 1, items: [member()], searchOnly: false },
  [`GET /loyalty/members/${MEMBER_ID}`]: { ...member(), program: program(), transactions: [] },
  ...extra,
});

describe('sadakat yardımcıları', () => {
  it('oranları, bakiyeyi ve önizlemeleri sunucuyla aynı kuralla hesaplar', () => {
    expect(pctOfBp(500)).toBe('%5');
    expect(pctOfBp(250)).toBe('%2,5');
    expect(bpOf('%5')).toBe(500);
    expect(bpOf('2,5')).toBe(250);
    expect(bpOf('0')).toBeNull();
    expect(bpOf('abc')).toBeNull();
    expect(balanceLabel('STAMP', 4)).toBe('4 damga');
    expect(balanceLabel('POINTS', 1250)).toBe(`${fmtMoney(1250)} puan`);
    expect(pointsLabel('STAMP', -10)).toBe('−10');
    expect(pointsLabel('POINTS', 500)).toBe(`+${fmtMoney(500)}`);
    expect(stampProgress(23, 10)).toEqual({ rewards: 2, filled: 3, threshold: 10 });
    expect(earnPreview({ type: 'POINTS', earnRateBp: 500, minSpend: 0 }, 10_000)).toBe(500);
    expect(earnPreview({ type: 'STAMP', earnRateBp: 0, minSpend: 5000 }, 4000)).toBe(0);
    expect(discountPreview({ discountRateBp: 1000, discountCap: 2000, minSpend: 0 }, 50_000)).toBe(2000);
    expect(discountPreview({ discountRateBp: 1000, discountCap: null, minSpend: 0 }, 12_345)).toBe(1234);
  });

  it('menü ve personel kartı izne ve modüle göre görünür', () => {
    const group = (a: MyAccess) => navFor(a).groups.find((g) => g.label === 'Sadakat');
    expect(group(managerAccess())?.items.map((i) => i.label)).toEqual(['Sadakat üyeleri', 'Sadakat programı', 'Sadakat hareketleri', 'Müşteri uygulaması']);
    // Sadakat raporu "Raporlar" grubunda.
    expect(navFor(managerAccess()).groups.find((g) => g.id === 'raporlar')?.items.map((i) => i.label)).toContain('Sadakat raporu');
    expect(group(cashierAccess())).toBeUndefined();
    // Modül kapalıyken menüde yoktur; hesabı yöneten kilitli modülü görür.
    expect(group(managerAccess(false))).toBeUndefined();
    expect(navFor(managerAccess(false)).locked.map((n) => n.module)).toContain('LOYALTY');
    expect(visibleCards(cashierAccess()).map((c) => c.key)).toContain('loyalty');
    expect(visibleCards(staffAccess()).map((c) => c.key)).not.toContain('loyalty');
  });
});

describe('sadakat üyeleri', () => {
  it('son ziyareti yerel takvim gününde gösterir', async () => {
    const lastVisitAt = new Date(2027, 0, 1, 0, 30).toISOString();
    renderApp('/panel/sadakat/uyeler', {
      ...signedIn,
      routes: routes(managerAccess(), {
        'GET /loyalty/members': { total: 1, items: [member({ lastVisitAt })], searchOnly: false },
      }),
    });
    const table = await screen.findByRole('table', { name: 'Üyeler' });
    expect(within(table).getByText(fmtDate(dayKey(new Date(lastVisitAt))))).toBeInTheDocument();
  });

  it('üyeleri listeler; açık rıza işaretlenmeden üye kaydedilmez', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/sadakat/uyeler', {
      ...signedIn,
      routes: routes(managerAccess(), { 'POST /loyalty/members': (r: FakeRequest) => reply(201, member({ id: 'm2', name: (r.body as { name: string }).name })) }),
    });
    const table = await screen.findByRole('table', { name: 'Üyeler' });
    expect(within(table).getByText('Deniz Kaya')).toBeInTheDocument();
    expect(within(table).getByText('4 damga')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Üye kaydet' }));
    const dialog = await screen.findByRole('dialog', { name: 'Üye kaydet' });
    await user.type(within(dialog).getByLabelText(/Ad soyad/), 'Ece Demir');
    await user.click(within(dialog).getByRole('button', { name: 'Üyeyi kaydet' }));
    expect(await within(dialog).findByText('Üyenin açık rızası alınmadan kayıt yapılamaz.')).toBeInTheDocument();
    expect(api.find('POST', '/loyalty/members')).toHaveLength(0);

    await user.click(within(dialog).getByRole('checkbox', { name: /açık rıza verdi/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Üyeyi kaydet' }));
    await waitFor(() => expect(api.find('POST', '/loyalty/members')).toHaveLength(1));
    expect(api.find('POST', '/loyalty/members')[0].body).toEqual({ businessId: BUSINESS_ID, branchId: BRANCH_ID, name: 'Ece Demir', phone: null, consent: true });
  });

  it('üye penceresinden puan verilir; ödül kart koduyla kullanılır', async () => {
    const user = userEvent.setup();
    const full = member({ balance: 10, available: 10 });
    const { api } = renderApp(`/panel/sadakat/uyeler?uye=${MEMBER_ID}`, {
      ...signedIn,
      routes: routes(managerAccess(), {
        [`GET /loyalty/members/${MEMBER_ID}`]: { ...full, program: program(), transactions: [] },
        [`POST /loyalty/members/${MEMBER_ID}/earn`]: { member: member({ balance: 11 }), transaction: { id: 't1', kind: 'EARN', points: 1, amount: 4500 } },
        [`POST /loyalty/members/${MEMBER_ID}/redeem`]: { member: member({ balance: 1 }), transaction: { id: 't2', kind: 'REDEEM', points: -10, amount: null, note: 'Ücretsiz kahve' }, discount: null },
      }),
    });
    const dialog = await screen.findByRole('dialog', { name: /Deniz Kaya/ });
    const panel = await within(dialog).findByRole('region', { name: 'Puan ver ya da ödül kullan' });
    await user.type(within(panel).getByLabelText('Alışveriş tutarı (TL)'), '45');
    expect(within(panel).getByText('Kazanılacak: 1 damga')).toBeInTheDocument();
    await user.click(within(panel).getByRole('button', { name: 'Puanı ver' }));
    await waitFor(() => expect(api.find('POST', `/loyalty/members/${MEMBER_ID}/earn`)).toHaveLength(1));
    expect(api.find('POST', `/loyalty/members/${MEMBER_ID}/earn`)[0].body).toEqual({ branchId: BRANCH_ID, amount: 4500 });
    expect(await within(panel).findByText(/1 damga eklendi/)).toBeInTheDocument();

    await user.click(within(panel).getByRole('button', { name: 'Ödül kullan' }));
    // SMS kapalıyken yalnızca kart koduyla doğrulanır.
    expect(within(panel).getByRole('button', { name: 'SMS kodu' })).toBeDisabled();
    await user.click(within(panel).getByRole('button', { name: 'Ödülü kullan' }));
    expect(await within(panel).findByText('Üye kartındaki kodu yazın.')).toBeInTheDocument();
    await user.type(within(panel).getByLabelText('Üye kart kodu'), 'SDK-ABCD-1234');
    await user.click(within(panel).getByRole('button', { name: 'Ödülü kullan' }));
    await waitFor(() => expect(api.find('POST', `/loyalty/members/${MEMBER_ID}/redeem`)).toHaveLength(1));
    expect(api.find('POST', `/loyalty/members/${MEMBER_ID}/redeem`)[0].body).toEqual({ branchId: BRANCH_ID, verification: { method: 'CARD', code: 'SDK-ABCD-1234' } });
    expect(await within(panel).findByText(/Ödül verildi: Ücretsiz kahve/)).toBeInTheDocument();
  });

  it('modül kapalıyken sayfa modülün kapalı olduğunu söyler', async () => {
    renderApp('/panel/sadakat/uyeler', { ...signedIn, routes: signedInRoutes(managerAccess(false)) });
    expect(await screen.findByText(/Sadakat modülü bu hesapta kapalı/)).toBeInTheDocument();
  });
});

describe('sadakat programı', () => {
  it('para puan programı oranıyla kaydedilir', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/sadakat/program', {
      ...signedIn,
      routes: routes(managerAccess(), { 'PUT /loyalty/program': (r: FakeRequest) => program(r.body as Partial<LoyaltyProgram>) }),
    });
    await user.click(await screen.findByRole('radio', { name: /Para puan/ }));
    const rate = screen.getByLabelText('Puan oranı (%)');
    await user.clear(rate);
    await user.type(rate, '2,5');
    await user.click(screen.getByRole('button', { name: 'Programı kaydet' }));
    await waitFor(() => expect(api.find('PUT', '/loyalty/program')).toHaveLength(1));
    expect(api.find('PUT', '/loyalty/program')[0].body).toMatchObject({ businessId: BUSINESS_ID, type: 'POINTS', earnRateBp: 250, active: true, name: 'Kahve kartı' });
  });
});

describe('kasada sadakat', () => {
  it('personel en az üç harfle arar, üyeyi seçip puan verir', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/m/sadakat', {
      ...signedIn,
      routes: routes(cashierAccess(), {
        'GET /loyalty/members': { total: 1, items: [member()], searchOnly: true },
        [`POST /loyalty/members/${MEMBER_ID}/earn`]: { member: member({ balance: 5 }), transaction: { id: 't1', kind: 'EARN', points: 1, amount: 3000 } },
      }),
    });
    const search = await screen.findByLabelText('Üye ara');
    await user.type(search, 'De');
    expect(api.find('GET', '/loyalty/members')).toHaveLength(0);
    await user.type(search, 'n');
    await user.click(await screen.findByRole('button', { name: 'Deniz Kaya üyesini seç' }));
    expect(api.find('GET', '/loyalty/members')[0].query.get('q')).toBe('Den');
    const panel = await screen.findByRole('region', { name: 'Puan ver ya da ödül kullan' });
    await user.type(within(panel).getByLabelText('Alışveriş tutarı (TL)'), '30');
    await user.click(within(panel).getByRole('button', { name: 'Puanı ver' }));
    await waitFor(() => expect(api.find('POST', `/loyalty/members/${MEMBER_ID}/earn`)).toHaveLength(1));
    expect(api.find('POST', `/loyalty/members/${MEMBER_ID}/earn`)[0].body).toEqual({ branchId: BRANCH_ID, amount: 3000 });
  });

  it('izni olmayan personel işlem yapamaz', async () => {
    renderApp('/m/sadakat', { ...signedIn, routes: signedInRoutes({ ...staffAccess(), modules: { LOYALTY: true } } as MyAccess) });
    expect(await screen.findByText('Sadakat işlemi yapma yetkiniz yok.')).toBeInTheDocument();
  });
});

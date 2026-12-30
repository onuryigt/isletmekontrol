import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { MyAccess } from '../../../api/types';
import { fmtMoney, fmtMoneyWhole } from '../../../lib/format';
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
    expect(api.find('POST', `/loyalty/members/${MEMBER_ID}/earn`)[0].body).toEqual({ branchId: BRANCH_ID, amount: 4500, clientRequestId: expect.stringMatching(/^[0-9a-f-]{36}$/) });
    expect(await within(panel).findByText(/1 damga eklendi/)).toBeInTheDocument();

    await user.click(within(panel).getByRole('button', { name: 'Ödül kullan' }));
    // SMS kapalıyken yalnızca kart koduyla doğrulanır.
    expect(within(panel).getByRole('button', { name: 'SMS kodu' })).toBeDisabled();
    await user.click(within(panel).getByRole('button', { name: 'Ödülü kullan' }));
    expect(await within(panel).findByText('Üye kartındaki kodu yazın.')).toBeInTheDocument();
    await user.type(within(panel).getByLabelText('Üye kart kodu'), 'SDK-ABCD-1234');
    await user.click(within(panel).getByRole('button', { name: 'Ödülü kullan' }));
    await waitFor(() => expect(api.find('POST', `/loyalty/members/${MEMBER_ID}/redeem`)).toHaveLength(1));
    expect(api.find('POST', `/loyalty/members/${MEMBER_ID}/redeem`)[0].body).toEqual({ branchId: BRANCH_ID, verification: { method: 'CARD', code: 'SDK-ABCD-1234' }, clientRequestId: expect.stringMatching(/^[0-9a-f-]{36}$/) });
    expect(await within(panel).findByText(/Ödül verildi: Ücretsiz kahve/)).toBeInTheDocument();
  });

  it.each([[true, 'kurana düğmeyi verir'], [false, 'kuramayana kimin kuracağını söyler']])('program kurulmamışsa %s', async (canManage) => {
    const off = { ...scope, businesses: [{ ...scope.businesses[0], canManage, programActive: false }] };
    renderApp('/panel/sadakat/uyeler', { ...signedIn, routes: routes(managerAccess(), { 'GET /loyalty/scope': off }) });
    expect(await screen.findByText(/Sadakat programı etkin değil/)).toBeInTheDocument();
    expect(!!screen.queryByRole('link', { name: 'Programı kur' })).toBe(canManage);
    expect(!!screen.queryByText(/işletmenin tamamında sadakat yöneten kişi kurar/)).toBe(!canManage);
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

  describe('geçerli ürünler', () => {
    const all = { all: true, items: [], categories: [] };
    const menu = {
      categories: [{ id: 'k1', name: 'İçecek', parentId: null }, { id: 'k2', name: 'Sıcak', parentId: 'k1' }],
      items: [{ id: 'i1', name: 'Latte', price: 9000, menuCategoryId: 'k2', menuCategory: { name: 'Sıcak' } }],
    };
    const open = (over: Partial<LoyaltyProgram>, extra: Record<string, unknown> = {}) => renderApp('/panel/sadakat/program', {
      ...signedIn,
      routes: routes(managerAccess(), {
        'GET /loyalty/program': program({ products: { mode: 'ALL', earn: all, reward: all }, ...over }),
        'GET /pos-admin/loyalty': menu, 'PUT /loyalty/program': (r: FakeRequest) => program(r.body as Partial<LoyaltyProgram>), ...extra,
      }),
    });
    const save = async (user: ReturnType<typeof userEvent.setup>) => user.click(screen.getByRole('button', { name: 'Programı kaydet' }));

    it('seçilen kategori damga kapsamı olarak kaydedilir; dokunulmayan ödül kapsamı gönderilmez', async () => {
      const user = userEvent.setup();
      const { api } = open({});
      await user.click(await screen.findByRole('radio', { name: 'Damga kazandıran ürünler: Yalnız seçtiklerim' }));
      await save(user);
      expect(await screen.findByText('Damga kazandıran ürünler: en az bir ürün ya da kategori seçin.')).toBeVisible();
      expect(api.find('PUT', '/loyalty/program')).toHaveLength(0);
      await user.click(screen.getByRole('combobox', { name: 'Damga kazandıran ürünler' }));
      await user.click(await screen.findByRole('option', { name: 'İçecek › Sıcak' }));
      await save(user);
      await waitFor(() => expect(api.find('PUT', '/loyalty/program')).toHaveLength(1));
      const body = api.find('PUT', '/loyalty/program')[0].body as object;
      expect(body).toMatchObject({ earnScope: { itemIds: [], categoryIds: ['k2'] } });
      expect(body).not.toHaveProperty('rewardScope');
    });

    it('bütün ürünlere dönüş null gider; yüzde indirimde yalnız indirim alan ürünler sorulur', async () => {
      const user = userEvent.setup();
      const { api } = open({ type: 'DISCOUNT', products: { mode: 'SELECTED', earn: all, reward: { all: false, items: [{ id: 'i1', name: 'Latte' }], categories: [] } } });
      expect(await screen.findByText('Latte')).toBeVisible();
      expect(screen.queryByText('Damga kazandıran ürünler')).toBeNull();
      await user.click(screen.getByRole('radio', { name: 'Üye indirimi alan ürünler: Bütün ürünler' }));
      await save(user);
      await waitFor(() => expect(api.find('PUT', '/loyalty/program')[0]?.body).toMatchObject({ rewardScope: null }));
      expect(api.find('PUT', '/loyalty/program')[0].body).not.toHaveProperty('earnScope');
    });

    it('seçili ürünlerin hepsi silinmişse uyarır ve boş listeyi geri kaydetmez', async () => {
      const user = userEvent.setup();
      const { api } = open({ products: { mode: 'SELECTED', earn: { all: false, items: [], categories: [] }, reward: all } });
      expect(await screen.findByText(/Seçtiğiniz ürünler menüden kalkmış/)).toBeVisible();
      await save(user);
      await waitFor(() => expect(api.find('PUT', '/loyalty/program')).toHaveLength(1));
      expect(api.find('PUT', '/loyalty/program')[0].body).not.toHaveProperty('earnScope');
    });

    it('ürün puanı kullanılırken seçim yerine listelerin yeri gösterilir', async () => {
      open({ type: 'POINTS', products: { mode: 'PRODUCT', earn: all, reward: all } });
      expect(await screen.findByText(/Ürün puanı kullanılıyor/)).toBeVisible();
      expect(screen.queryByRole('radio', { name: /Yalnız seçtiklerim/ })).toBeNull();
    });

    it('eski sunucuda bölüm görünmez ve menü istenmez', async () => {
      const { api } = open({ products: undefined });
      await screen.findByRole('button', { name: 'Programı kaydet' });
      expect(screen.queryByText('Geçerli ürünler')).toBeNull();
      expect(api.find('GET', '/pos-admin/loyalty')).toHaveLength(0);
    });
  });
});

describe('telefonu doğrulanmış üye', () => {
  it('listede ve ayrıntıda yazar, süzgeçle ayrılır; süzgeç eski sunucuda çıkmaz', async () => {
    const user = userEvent.setup();
    const verified = member({ phoneVerifiedAt: '2026-12-05T09:00:00.000Z' });
    const { api, unmount } = renderApp('/panel/sadakat/uyeler', { ...signedIn, routes: routes(managerAccess(), {
      'GET /loyalty/members': (r: { query: URLSearchParams }) => (r.query.get('phoneVerified') === 'no' ? { total: 0, items: [], searchOnly: false, phoneVerification: true } : { total: 1, items: [verified], searchOnly: false, phoneVerification: true }),
      [`GET /loyalty/members/${MEMBER_ID}`]: { ...verified, program: program(), transactions: [] },
    }) });
    expect(within(await screen.findByRole('table', { name: 'Üyeler' })).getByText('Doğrulanmış')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Deniz Kaya üyesini aç' }));
    expect(await screen.findByText(/telefonu .+ doğrulandı/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Kapat' }));
    await user.click(await screen.findByRole('combobox', { name: 'Telefon' }));
    await user.click(await screen.findByRole('option', { name: 'Doğrulanmamış' }));
    expect(await screen.findByText('Bu süzgece uyan üye yok')).toBeInTheDocument();
    expect(api.find('GET', '/loyalty/members').at(-1)!.query.get('phoneVerified')).toBe('no');
    unmount();
    renderApp('/panel/sadakat/uyeler', { ...signedIn, routes: routes(managerAccess()) });
    await screen.findByRole('table', { name: 'Üyeler' });
    expect(screen.queryByRole('combobox', { name: 'Telefon' })).toBeNull();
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
    expect(api.find('POST', `/loyalty/members/${MEMBER_ID}/earn`)[0].body).toEqual({ branchId: BRANCH_ID, amount: 3000, clientRequestId: expect.stringMatching(/^[0-9a-f-]{36}$/) });
  });

  it('izni olmayan personel işlem yapamaz', async () => {
    renderApp('/m/sadakat', { ...signedIn, routes: signedInRoutes({ ...staffAccess(), modules: { LOYALTY: true } } as MyAccess) });
    expect(await screen.findByText('Sadakat işlemi yapma yetkiniz yok.')).toBeInTheDocument();
  });
});

describe('sadakat hareketleri ve raporu', () => {
  const secondBranch = '66666666-6666-4666-8666-666666666666';
  const two = { ...scope, items: [...scope.items, { ...scope.items[0], branchId: secondBranch, branchName: 'Moda' }] };

  it('hareketler tür ve şube seçimine göre yeniden okunur ve tabloda görünür', async () => {
    const user = userEvent.setup();
    const tx = (id: string, kind: string, points: number, branchId: string | null, branchName: string | null) => ({
      id, kind, points, branchId, branchName, memberName: 'Deniz Kaya', amount: null, note: null, reversed: false, fromSale: false, verifiedBy: null, createdByName: 'Ayşe', createdAt: '2026-12-10T09:00:00Z',
    });
    const rows = [tx('1', 'EARN', 1, BRANCH_ID, 'Kadıköy'), tx('2', 'EARN', 2, secondBranch, 'Moda'), tx('3', 'ADJUST', 5, null, null), tx('4', 'EXPIRE', -8, null, null)];
    renderApp('/panel/sadakat/hareketler', { ...signedIn, routes: routes(managerAccess(), {
      'GET /loyalty/scope': two,
      // Sunucunun süzgeci: gönderilen tür ve şube.
      'GET /loyalty/transactions': (r: FakeRequest) => {
        const items = rows.filter((x) => (!r.query.get('kind') || x.kind === r.query.get('kind')) && (!r.query.get('branchId') || x.branchId === r.query.get('branchId')));
        return { total: items.length, from: '2026-12-01', to: '2026-12-23', items };
      },
    }) });
    const shown = async (...expected: string[]) => waitFor(() => {
      const [, ...body] = within(screen.getByRole('table', { name: 'Sadakat hareketleri' })).getAllByRole('row');
      expect(body.map((r) => within(r).getAllByRole('cell')[3].textContent)).toEqual(expected);
    });
    await screen.findByRole('table', { name: 'Sadakat hareketleri' });
    await shown('+1', '+2', '+5', '−8');
    for (const [label, points] of [['Düzeltme', '+5'], ['Süre dolumu', '−8']]) {
      await user.click(screen.getByRole('combobox', { name: 'İşlem' }));
      await user.click(await screen.findByRole('option', { name: label }));
      await shown(points);
      expect(within(screen.getByRole('table')).getByText(label)).toBeInTheDocument();
    }
    await user.click(screen.getByRole('combobox', { name: 'İşlem' }));
    await user.click(await screen.findByRole('option', { name: 'Hepsi' }));
    await user.click(screen.getByRole('switch', { name: 'Bütün şubeler' }));
    await user.click(await screen.findByRole('combobox', { name: 'Şube' }));
    await user.click(await screen.findByRole('option', { name: 'Moda' }));
    await shown('+2');
  }, 20000);

  it('rapor en sık gelen üyeleri sunucunun sırasıyla ziyaret ve bakiyeyle listeler', async () => {
    renderApp('/panel/sadakat/rapor', { ...signedIn, routes: routes(managerAccess(), {
      'GET /loyalty/report': {
        from: '2026-11-24', to: '2026-12-23', programType: 'STAMP', programActive: true, totalMembers: 9, newMembers: 1, activeMembers: 3, visits: 16, returningMembers: 2, returnRate: 0.5,
        earned: 16, redeemed: 0, redemptions: 0, expired: 0, discountGiven: 0, memberSpend: 0, outstandingBalance: 16, daily: [],
        topMembers: [{ id: '1', name: 'Zeynep', code: '10000001', balance: 2, visits: 11 }, { id: '2', name: 'Ali', code: '10000002', balance: 9, visits: 4 }, { id: '3', name: 'Mert', code: '10000003', balance: 1, visits: 1 }],
      },
    }) });
    const table = await screen.findByRole('table', { name: 'En sık gelen üyeler' });
    expect(within(table).getAllByRole('row').map((r) => within(r).getAllByRole('cell').map((c) => c.textContent))).toEqual([
      ['Zeynep10000001', '11 ziyaret', '2 damga'], ['Ali10000002', '4 ziyaret', '9 damga'], ['Mert10000003', '1 ziyaret', '1 damga'],
    ]);
  });
});

describe('işletmenin para birimi', () => {
  const euro: LoyaltyScope = { ...scope, businesses: [{ ...scope.businesses[0]!, programType: 'POINTS', currency: 'EUR' }] };
  const points = program({ type: 'POINTS', minSpend: 500 });
  const eur = (n: number) => fmtMoney(n, 'EUR');

  it('avro işletmesinde üye bakiyesi, kazanım tahmini ve kutu adları avro yazar', async () => {
    const rich = member({ balance: 3000, available: 3000, earnedTotal: 4000, redeemedTotal: 1000 });
    renderApp(`/panel/sadakat/uyeler?uye=${MEMBER_ID}`, {
      ...signedIn,
      routes: routes(managerAccess(), {
        'GET /loyalty/scope': euro, 'GET /loyalty/program': points, 'GET /loyalty/members': { total: 1, items: [rich], searchOnly: false },
        [`GET /loyalty/members/${MEMBER_ID}`]: { ...rich, program: points, transactions: [] },
      }),
    });
    const dialog = await screen.findByRole('dialog', { name: /Deniz Kaya/ });
    const amount = await within(dialog).findByLabelText('Alışveriş tutarı (EUR)');
    expect(dialog).toHaveTextContent(`Kullanılabilir puan: ${eur(3000)}`);
    fireEvent.change(amount, { target: { value: '100' } });
    expect(dialog).toHaveTextContent(eur(500));
    expect(document.body).not.toHaveTextContent('₺');
    expect(document.body).not.toHaveTextContent('(TL)');
  });

  it('program ayarı avro yazar; para birimi göndermeyen eski sunucuda lira kalır', async () => {
    const open = (s: LoyaltyScope) => renderApp('/panel/sadakat/program', { ...signedIn, routes: routes(managerAccess(), { 'GET /loyalty/scope': s, 'GET /loyalty/program': points }) });
    const first = open(euro);
    expect(await screen.findByLabelText('En az harcama (EUR)')).toBeVisible();
    expect(screen.getByRole('main')).toHaveTextContent(`${fmtMoneyWhole(10_000, 'EUR')} alışverişte ${eur(500)} puan.`);
    first.unmount();
    open({ ...euro, businesses: [{ ...euro.businesses[0]!, currency: undefined }] });
    expect(await screen.findByLabelText('En az harcama (TL)')).toBeVisible();
    expect(screen.getByRole('main')).toHaveTextContent(`${fmtMoneyWhole(10_000)} alışverişte ${fmtMoney(500)} puan.`);
  });
});

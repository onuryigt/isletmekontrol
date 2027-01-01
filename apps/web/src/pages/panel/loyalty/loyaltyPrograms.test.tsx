import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { MyAccess } from '../../../api/types';
import type { LoyaltyMember, LoyaltyProgram, LoyaltyScope } from '../../../lib/loyalty';
import type { BranchPrograms, LoyaltyTiers, MovePreview, OwnProgram } from '../../../lib/loyaltyPrograms';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, type FakeRequest, ownerAccess, reply, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const MEMBER_ID = '77777777-7777-4777-8777-777777777777';
const AIRPORT = '88888888-8888-4888-8888-888888888888';

const access = (): MyAccess => {
  const a = ownerAccess();
  return { ...a, permissions: { ...a.permissions, LOYALTY_MANAGE: 'ACCOUNT', LOYALTY_OPERATE: 'ACCOUNT' }, modules: { LOYALTY: true } } as MyAccess;
};

const program: LoyaltyProgram = {
  businessId: BUSINESS_ID, saved: true, type: 'POINTS', typeLabel: 'Para puan', active: true, name: 'Yılmaz Puan', stampThreshold: 10, stampReward: 'Kahve', earnRateBp: 500, minSpend: 0,
  discountRateBp: 1000, discountCap: null, discountFrequency: 'UNLIMITED', discountFrequencyLabel: 'Sınırsız', expiryDays: null, codeFormat: 'QR', cardTitle: null, updatedByName: null, updatedAt: null, canEdit: true, smsEnabled: false,
};
const member: LoyaltyMember = {
  id: MEMBER_ID, businessId: BUSINESS_ID, code: 'SDK-ABCD-1234', name: 'Deniz Kaya', phone: null, hasPhone: false, consentAt: '2026-12-01T09:00:00.000Z', partyId: null, partyName: null, balance: 5000, available: 5000,
  earnedTotal: 5000, redeemedTotal: 0, visitCount: 1, lastVisitAt: null, expiresAt: null, note: null, archivedAt: null, deleted: false, createdByName: null, createdAt: '2026-12-01T09:00:00.000Z',
};
const own: OwnProgram = {
  name: 'Uçuş Puan', active: true, stampThreshold: 10, stampReward: 'Kahve', earnRateBp: 300, minSpend: 0, discountRateBp: 1000, discountCap: null, discountFrequency: 'UNLIMITED', expiryDays: null,
  startedAt: '2026-12-01T09:00:00.000Z', updatedByName: null, updatedAt: null, cards: 12, balance: 90000,
};
const scope = (over: Partial<LoyaltyScope> = {}, split = false): LoyaltyScope => ({
  items: [
    { branchId: BRANCH_ID, branchName: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe', canManage: true, ownProgram: null },
    { branchId: AIRPORT, branchName: 'Havalimanı', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe', canManage: true, ownProgram: split ? { name: 'Uçuş Puan', active: true } : null },
  ],
  businesses: [{ id: BUSINESS_ID, name: 'Yılmaz Kafe', canManage: true, programActive: true, programType: 'POINTS', programName: 'Yılmaz Puan' }],
  smsEnabled: false,
  tiers: true,
  branchPrograms: true,
  ...over,
});
const tiers = (over: Partial<LoyaltyTiers> = {}): LoyaltyTiers => ({ businessId: BUSINESS_ID, branchId: null, programType: 'POINTS', supported: true, enabled: false, resetMonths: null, items: [], updatedByName: null, updatedAt: null, canEdit: true, ...over });
const branches = (split = false): BranchPrograms => ({
  businessId: BUSINESS_ID, programType: 'POINTS', programName: 'Yılmaz Puan', programActive: true, canMove: true,
  items: [
    { branchId: BRANCH_ID, branchName: 'Kadıköy', archived: false, own: null },
    { branchId: AIRPORT, branchName: 'Havalimanı', archived: false, own: split ? own : null },
  ],
});
const preview = (over: Partial<MovePreview> = {}): MovePreview => ({ branchId: AIRPORT, branchName: 'Havalimanı', action: 'SPLIT', moving: { cards: 12, balance: 90000 }, staying: { cards: 7, balance: 45000 }, blocked: null, ...over });

const detail = {
  ...member, program, transactions: [],
  tier: { name: 'Dost', rateBp: 700, spend: 1200000, resetMonths: null, next: { name: 'Can', threshold: 2000000, left: 800000 } },
  branchBalances: [{ branchId: AIRPORT, branchName: 'Havalimanı', programName: 'Uçuş Puan', balance: 700 }],
};

const routes = (split: boolean, extra: Record<string, unknown> = {}) => ({
  ...signedInRoutes(access()),
  'GET /loyalty/scope': scope({}, split),
  'GET /loyalty/program': program,
  'GET /loyalty/tiers': (r: FakeRequest) => tiers({ branchId: r.query.get('branchId') }),
  'GET /loyalty/branch-programs': branches(split),
  'GET /loyalty/members': (r: FakeRequest) => ({ total: 1, items: [r.query.get('branchId') === AIRPORT ? { ...member, balance: 700, available: 700 } : member], searchOnly: false }),
  [`GET /loyalty/members/${MEMBER_ID}`]: detail,
  ...extra,
});

describe('sadakat kademeleri', () => {
  it('kademeler sınırı ve oranıyla kaydedilir; ilk kademe 0 TL’den başlar', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/sadakat/program', { ...signedIn, routes: routes(false, { 'PUT /loyalty/tiers': (r: FakeRequest) => tiers(r.body) }) });
    await user.click(await screen.findByRole('button', { name: 'Kademeleri kur' }));
    await user.click(screen.getByRole('button', { name: 'Kademe ekle' }));
    const fill = async (group: string, values: Record<string, string>) => {
      for (const [label, v] of Object.entries(values)) await user.type(within(screen.getByRole('group', { name: group })).getByLabelText(new RegExp(label)), v);
    };
    await fill('1. kademe', { 'Puan oranı': '0' });
    await fill('1. kademe', { 'Kademe adı': 'Yeni' });
    await fill('2. kademe', { 'Harcama sınırı': '5000', 'Puan oranı': '7,5', 'En çok puan': '100' });
    await user.click(screen.getByRole('button', { name: 'Kademeleri kaydet' }));
    // Adı boş kademe gönderilmez.
    expect(await screen.findByText(/2\. kademe: Kademenin adını yazın/)).toBeInTheDocument();
    expect(api.find('PUT', '/loyalty/tiers')).toHaveLength(0);
    await fill('2. kademe', { 'Kademe adı': 'Dost' });
    await user.click(screen.getByRole('button', { name: 'Kademeleri kaydet' }));
    await screen.findByText('Kademeler kaydedildi.');
    expect(api.find('PUT', '/loyalty/tiers')[0].body).toEqual({
      businessId: BUSINESS_ID,
      enabled: true,
      resetMonths: null,
      items: [
        { name: 'Yeni', threshold: 0, rateBp: 0, minSpend: null, cap: null },
        { name: 'Dost', threshold: 500000, rateBp: 750, minSpend: null, cap: 10000 },
      ],
    });
  });

  it('kademesi düşecek üye günüyle, yükselecek üye kalan tutarıyla yazılır; düşecekler seçili bildirim taslağına taşınır', async () => {
    const user = userEvent.setup();
    const move = (n: number, over = {}) => ({ id: `77777777-7777-4777-8777-00000000000${n}`, name: `Üye ${n}`, code: `K-${n}`, tier: 'Yıldız', to: 'Dost', amount: 30000, on: '2027-01-12', ...over });
    const a = access();
    const { api } = renderApp('/panel/sadakat/program', { ...signedIn, routes: {
      ...routes(false, {
        'GET /loyalty/tiers': tiers({ enabled: true, resetMonths: 12, moves: true, items: [{ name: 'Dost', threshold: 0, rateBp: 300, minSpend: null, cap: null, members: 4 }] }),
        'GET /loyalty/tiers/moves': { days: 30, fallingTotal: 6, nearTotal: 1, falling: [1, 2, 3, 4, 5, 6].map((n) => move(n)), near: [move(7, { tier: 'Dost', to: 'Yıldız', amount: 5000, on: undefined })] },
        'GET /mobile-admin': { business: 'Kafe', program: { active: true, name: 'Kart', type: 'POINTS' }, appToken: 'imza', stats: { members: 5, appUsers: 2, withDevice: 1 }, contents: [], intro: [], articles: [], campaigns: [], permissions: { content: true, notify: true, payment: true, loyalty: true }, features: { selectedMembers: true } },
        'GET /mobile-admin/audience': { members: 5, withDevice: 1 },
        'POST /mobile-admin/audience': { members: 6, withDevice: 2, selected: 6, noConsent: 0 },
      }),
      ...signedInRoutes({ ...a, permissions: { ...a.permissions, MOBILE_NOTIFY: 'ACCOUNT' } } as MyAccess),
    } });
    const falling = await screen.findByRole('region', { name: 'Kademesi düşecek üyeler' });
    expect(within(falling).getAllByText('12 Oca 2027: Yıldız → Dost. Kalması için ₺300,00 harcamalı.')).toHaveLength(5);
    expect(within(falling).getByRole('link', { name: 'Üye 1' })).toHaveAttribute('href', expect.stringContaining('uye=77777777-7777-4777-8777-000000000001'));
    await user.click(within(falling).getByRole('button', { name: 'Hepsini göster' }));
    expect(within(falling).getByText('Üye 6')).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Yükselmesine az kalan üyeler' })).getByText('Dost → Yıldız: ₺50,00 kaldı.')).toBeInTheDocument();
    await user.click(within(falling).getByRole('button', { name: 'Bildirim hazırla' }));
    await waitFor(() => expect((api.find('POST', '/mobile-admin/audience').at(-1)?.body as { memberIds?: string[] } | undefined)?.memberIds).toHaveLength(6), { timeout: 8000 });
    expect(screen.getByLabelText(/^Başlık/)).toHaveValue('Kademeniz düşmeden bekleriz');
    expect(api.find('POST', '/mobile-admin/campaigns')).toHaveLength(0);
  }, 20000);

  it('eski sunucuda kademe ve şube programı görünmez, istenmez', async () => {
    const { api } = renderApp('/panel/sadakat/program', { ...signedIn, routes: routes(false, { 'GET /loyalty/scope': scope({ tiers: undefined, branchPrograms: undefined }) }) });
    await screen.findByRole('button', { name: 'Programı kaydet' });
    expect(screen.queryByText('Kademeler')).not.toBeInTheDocument();
    expect(screen.queryByText('Şubeye özel program')).not.toBeInTheDocument();
    expect(api.calls.filter((c) => /tiers|branch-programs/.test(c.path))).toHaveLength(0);
  });
});

describe('şubenin kendi programı', () => {
  it('ayırma, taşınan ve ortakta kalan kartları gösterip o sayılarla onaylanır; sayı değişirse yeniden sorulur', async () => {
    const user = userEvent.setup();
    let n = 0;
    const { api } = renderApp('/panel/sadakat/program', {
      ...signedIn,
      routes: routes(false, {
        [`GET /loyalty/branch-programs/${AIRPORT}/preview`]: preview(),
        [`POST /loyalty/branch-programs/${AIRPORT}/split`]: () => (n++ ? { branchId: AIRPORT } : reply(409, { statusCode: 409, code: 'LOYALTY_MOVE_CHANGED', message: 'Bakiyeler değişti.', moving: { cards: 13, balance: 91000 } })), // i18n-ignore: test verisi
      }),
    });
    await user.click(await screen.findByRole('button', { name: 'Havalimanı: kendi programına ayır' }));
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText(/Bu şubeye taşınacak: 12 kart/)).toBeInTheDocument();
    expect(within(dialog).getByText(/ortak programda kalır: 7 kart/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Şubeyi ayır' }));
    expect(await within(dialog).findByText(/Bu şubeye taşınacak: 13 kart/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Şubeyi ayır' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(api.find('POST', `/loyalty/branch-programs/${AIRPORT}/split`).map((c) => c.body)).toEqual([{ confirm: { cards: 12, balance: 90000 } }, { confirm: { cards: 13, balance: 91000 } }]);
  });

  it('liste eskiyse ters işlem gönderilmez: ayrılmış şube birleştirilmez, liste yenilenir', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/sadakat/program', { ...signedIn, routes: routes(false, { [`GET /loyalty/branch-programs/${AIRPORT}/preview`]: preview({ action: 'JOIN', staying: null }) }) });
    await user.click(await screen.findByRole('button', { name: 'Havalimanı: kendi programına ayır' }));
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText('Bu şube zaten kendi programına ayrılmış.')).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: /Şubeyi ayır|Ortak programa döndür/ })).not.toBeInTheDocument();
    await waitFor(() => expect(api.find('GET', '/loyalty/branch-programs').length).toBeGreaterThan(1));
    expect(api.calls.filter((c) => c.method === 'POST' && /split|join/.test(c.path))).toHaveLength(0);
  });

  it('ayırma kaydolup yanıtı kaybolursa aynı pencereden birleştirme gitmez', async () => {
    const user = userEvent.setup();
    let saved = false;
    const { api } = renderApp('/panel/sadakat/program', {
      ...signedIn,
      routes: routes(false, {
        [`GET /loyalty/branch-programs/${AIRPORT}/preview`]: () => preview(saved ? { action: 'JOIN', staying: null } : {}),
        [`POST /loyalty/branch-programs/${AIRPORT}/split`]: () => {
          saved = true;
          return reply(502, { statusCode: 502, message: 'Yanıt yok' }); // i18n-ignore: test verisi
        },
      }),
    });
    await user.click(await screen.findByRole('button', { name: 'Havalimanı: kendi programına ayır' }));
    const dialog = await screen.findByRole('dialog');
    await within(dialog).findByText(/Bu şubeye taşınacak/);
    await user.click(within(dialog).getByRole('button', { name: 'Şubeyi ayır' }));
    expect(await within(dialog).findByText('Bu şube zaten kendi programına ayrılmış.')).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'Ortak programa döndür' })).not.toBeInTheDocument();
    expect(api.find('POST', `/loyalty/branch-programs/${AIRPORT}/join`)).toHaveLength(0);
  });

  it('açık adisyon varken nedeni yazılır ve ayırma düğmesi kapalıdır', async () => {
    const user = userEvent.setup();
    renderApp('/panel/sadakat/program', { ...signedIn, routes: routes(false, { [`GET /loyalty/branch-programs/${AIRPORT}/preview`]: preview({ blocked: { code: 'LOYALTY_OPEN_TICKETS', message: 'Önce üyeli açık adisyonları kapatın.' } }) }) }); // i18n-ignore: test verisi
    await user.click(await screen.findByRole('button', { name: 'Havalimanı: kendi programına ayır' }));
    expect(await screen.findByText('Önce üyeli açık adisyonları kapatın.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Şubeyi ayır' })).toBeDisabled();
  });

  it('ayrılmış şubenin kuralı ve kademesi kendi adresinden düzenlenir', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/sadakat/program', { ...signedIn, routes: routes(true, { [`PUT /loyalty/branch-programs/${AIRPORT}`]: own }) });
    await user.click(await screen.findByRole('button', { name: 'Havalimanı: programı düzenle' }));
    const dialog = await screen.findByRole('dialog');
    const rate = within(dialog).getByLabelText('Puan oranı (%)');
    await user.clear(rate);
    await user.type(rate, '4');
    await user.click(within(dialog).getByRole('button', { name: 'Programı kaydet' }));
    await within(dialog).findByText('Program kaydedildi.');
    expect(api.find('PUT', `/loyalty/branch-programs/${AIRPORT}`)[0].body).toEqual({ name: 'Uçuş Puan', active: true, minSpend: 0, expiryDays: null, earnRateBp: 400 });
    expect(api.find('GET', '/loyalty/tiers').some((c) => c.query.get('branchId') === AIRPORT)).toBe(true);
  });

  it('üye kartında kademe, şube bakiyesi ve düzeltilecek program görünür', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(`/panel/sadakat/uyeler?uye=${MEMBER_ID}`, { ...signedIn, routes: routes(true, { [`POST /loyalty/members/${MEMBER_ID}/adjust`]: { ok: true } }) });
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText(/Kademe: Dost \(%7\)/)).toBeInTheDocument();
    expect(within(dialog).getByText(/Havalimanı \(Uçuş Puan\)/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: /düzelt/i }));
    const adjust = (await screen.findAllByRole('dialog')).at(-1)!;
    await user.click(within(adjust).getByRole('combobox', { name: 'Düzeltilecek bakiye' }));
    await user.click(await screen.findByRole('option', { name: 'Havalimanı' }));
    expect(within(adjust).getByText(/Şu anki bakiye: .*7,00/)).toBeInTheDocument();
    await user.type(within(adjust).getByLabelText(/Puan/), '5');
    await user.type(within(adjust).getByLabelText(/Neden/), 'Kasada unutuldu');
    await user.click(within(adjust).getByRole('button', { name: 'Düzeltmeyi kaydet' }));
    await waitFor(() => expect(api.find('POST', `/loyalty/members/${MEMBER_ID}/adjust`)).toHaveLength(1));
    expect(api.find('POST', `/loyalty/members/${MEMBER_ID}/adjust`)[0].body).toMatchObject({ branchId: AIRPORT, points: 500, note: 'Kasada unutuldu' });
  });

  it('kasada ayrılmış şube seçilince o şubenin bakiyesi kullanılır', async () => {
    const user = userEvent.setup();
    renderApp('/m/sadakat', { ...signedIn, routes: routes(true) });
    await user.click(await screen.findByRole('combobox', { name: 'Şube' }));
    await user.click(await screen.findByRole('option', { name: 'Havalimanı' }));
    await user.type(screen.getByLabelText('Üye ara'), 'deniz');
    await user.click(await screen.findByRole('button', { name: 'Deniz Kaya üyesini seç' }));
    expect(await screen.findByText(/Uçuş Puan bakiyesi: .*7,00/)).toBeInTheDocument();
    expect(screen.queryByText(/50,00/)).not.toBeInTheDocument();
  });
});

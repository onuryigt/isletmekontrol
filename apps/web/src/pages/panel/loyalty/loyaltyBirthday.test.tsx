/** k4-sadakat: üyeye doğum günü kutlaması (program ayarı, üye kartı, pano kartı). */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { MyAccess } from '../../../api/types';
import type { LoyaltyMember, LoyaltyProgram, LoyaltyScope } from '../../../lib/loyalty';
import { type BirthdaySend, type BirthdaySettings, type BirthdayToday, daysIn, type MemberBirthday, previewMessage } from '../../../lib/loyaltyBirthday';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, type FakeRequest, ownerAccess, reply, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const MEMBER_ID = '77777777-7777-4777-8777-777777777777';

function managerAccess(on = true, manage = true): MyAccess {
  const a = ownerAccess();
  return { ...a, permissions: { ...a.permissions, ...(manage ? { LOYALTY_MANAGE: 'ACCOUNT' } : {}), LOYALTY_OPERATE: 'ACCOUNT' }, modules: { ...(a as { modules?: object }).modules, LOYALTY: on } } as MyAccess;
}

const program = (over: Partial<LoyaltyProgram> = {}): LoyaltyProgram => ({
  businessId: BUSINESS_ID,
  saved: true,
  type: 'POINTS',
  typeLabel: 'Para puan',
  active: true,
  name: 'Puan kartı',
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
  updatedByName: null,
  updatedAt: null,
  canEdit: true,
  smsEnabled: true,
  ...over,
});

const member = (over: Partial<LoyaltyMember> = {}): LoyaltyMember => ({
  id: MEMBER_ID,
  businessId: BUSINESS_ID,
  code: 'SDK-ABCD-1234',
  name: 'Deniz Kaya',
  phone: '0532 111 22 67',
  hasPhone: true,
  consentAt: '2026-12-01T09:00:00.000Z',
  partyId: null,
  partyName: null,
  balance: 0,
  available: 0,
  earnedTotal: 0,
  redeemedTotal: 0,
  visitCount: 0,
  lastVisitAt: null,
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
  businesses: [{ id: BUSINESS_ID, name: 'Yılmaz Kafe', canManage: true, programActive: true, programType: 'POINTS', programName: 'Puan kartı' }],
  smsEnabled: true,
};

const send = (over: Partial<BirthdaySend> = {}): BirthdaySend => ({
  id: 's1',
  memberId: MEMBER_ID,
  year: 2026,
  trigger: 'MANUAL',
  channel: 'SMS',
  status: 'SENT',
  error: null,
  bonusPoints: 250,
  giftName: null,
  giftCode: null,
  attempts: 1,
  sentByName: 'Ayşe Yılmaz',
  createdAt: '2026-12-21T09:00:00.000Z',
  updatedAt: '2026-12-21T09:00:00.000Z',
  ...over,
});

const settings = (over: Partial<BirthdaySettings> = {}): BirthdaySettings => ({
  businessId: BUSINESS_ID,
  programSaved: true,
  programActive: true,
  programType: 'POINTS',
  enabled: false,
  bonus: 0,
  giftProductId: null,
  message: null,
  defaultMessage: 'Iyi ki dogdun {ad}! {isletme} olarak dogum gununu kutlariz.',
  smsEnabled: true,
  giftProducts: [{ id: 'g1', name: 'Tatlı' }],
  recent: [],
  ...over,
});

const today = (over: Partial<BirthdayToday> = {}): BirthdayToday => ({
  smsEnabled: true,
  businesses: [{ businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe', enabled: true, programActive: true }],
  items: [
    { memberId: MEMBER_ID, name: 'Deniz Kaya', code: 'A1', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe', block: null, send: null },
    { memberId: 'm2', name: 'İzinsiz Üye', code: 'A2', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe', block: 'NO_CONSENT', send: null },
    { memberId: 'm3', name: 'Başarısız Üye', code: 'A3', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe', block: null, send: send({ id: 's3', memberId: 'm3', status: 'FAILED', error: 'Test' }) },
    { memberId: 'm4', name: 'Kutlanan Üye', code: 'A4', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe', block: null, send: send({ id: 's4', memberId: 'm4' }) },
  ],
  ...over,
});

const routes = (a: MyAccess, extra: Record<string, unknown> = {}) => ({
  ...signedInRoutes(a),
  'GET /loyalty/scope': scope,
  'GET /loyalty/program': program(),
  'GET /loyalty/members': { total: 1, items: [member()], searchOnly: false },
  [`GET /loyalty/members/${MEMBER_ID}`]: { ...member(), program: program(), transactions: [] },
  'GET /loyalty/birthday/settings': settings(),
  'GET /loyalty/birthdays/today': today(),
  ...extra,
});

describe('doğum günü yardımcıları', () => {
  it('ay gün sayısı ve mesaj ön izlemesi', () => {
    expect(daysIn(2)).toBe(29);
    expect(daysIn(4)).toBe(30);
    expect(previewMessage('', 'Iyi ki dogdun {ad}! {isletme}', 'Deniz', 'Kafe')).toBe('Iyi ki dogdun Deniz! Kafe');
    expect(previewMessage('Mutlu yıllar {ad}', 'x', 'Ece', 'Kafe')).toBe('Mutlu yıllar Ece');
  });
});

describe('panoda bugün doğum günü olan üyeler', () => {
  it('izinli üyeye elle kutlama gönderir; izinsiz üyede neden yazar; başarısızı yeniden dener; kutlanana düğme yok', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel', {
      ...signedIn,
      routes: routes(managerAccess(), {
        [`POST /loyalty/birthdays/${MEMBER_ID}/send`]: () => send(),
        'POST /loyalty/birthdays/m3/send': () => reply(409, { statusCode: 409, code: 'BIRTHDAY_NO_PHONE', message: 'Üyenin telefonu kayıtlı değil.' }),
      }),
    });
    const card = await screen.findByRole('region', { name: 'Bugün doğum günü olan üyeler' });
    const list = within(card).getByRole('list', { name: 'Bugün doğum günü olan üyeler' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(4);
    expect(within(card).getByText('İletişim izni yok')).toBeInTheDocument();
    expect(within(card).queryByRole('button', { name: 'İzinsiz Üye için kutlama gönder' })).toBeNull();
    expect(within(card).queryByRole('button', { name: 'Kutlanan Üye için kutlama gönder' })).toBeNull();
    expect(within(card).getByText('Gönderildi')).toBeInTheDocument();

    await user.click(within(card).getByRole('button', { name: 'Deniz Kaya için kutlama gönder' }));
    await waitFor(() => expect(api.find('POST', `/loyalty/birthdays/${MEMBER_ID}/send`)).toHaveLength(1));

    const retry = within(card).getByRole('button', { name: 'Başarısız Üye için kutlama gönder' });
    expect(retry).toHaveTextContent('Yeniden dene');
    await user.click(retry);
    expect(await within(card).findByText('Üyenin telefonu kayıtlı değil.')).toBeInTheDocument();
  });

  it('kutlama kapalıyken düğme yok ve programa yönlendirir', async () => {
    renderApp('/panel', {
      ...signedIn,
      routes: routes(managerAccess(), { 'GET /loyalty/birthdays/today': today({ businesses: [{ businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe', enabled: false, programActive: true }] }) }),
    });
    const card = await screen.findByRole('region', { name: 'Bugün doğum günü olan üyeler' });
    expect(within(card).getByRole('link', { name: 'Sadakat programından açın' })).toHaveAttribute('href', '/panel/sadakat/program');
    expect(within(card).queryByRole('button', { name: /kutlama gönder/ })).toBeNull();
  });

  it('modül kapalıyken ya da sadakat yönetme yetkisi yokken kart görünmez, istek atılmaz', async () => {
    for (const a of [managerAccess(false), managerAccess(true, false)]) {
      const { api, unmount } = renderApp('/panel', { ...signedIn, routes: routes(a) });
      await screen.findAllByRole('heading');
      expect(screen.queryByRole('region', { name: 'Bugün doğum günü olan üyeler' })).toBeNull();
      expect(api.find('GET', '/loyalty/birthdays/today')).toHaveLength(0);
      unmount();
    }
  });
});

describe('programda doğum günü kutlaması', () => {
  it('varsayılan kapalı; açıp puan ve hediye koduyla kaydeder; son gönderimleri gösterir', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/sadakat/program', {
      ...signedIn,
      routes: routes(managerAccess(), {
        'GET /loyalty/birthday/settings': settings({ recent: [{ ...send({ giftCode: '123456', giftName: 'Tatlı' }), memberName: 'Deniz Kaya' }] }),
        'PUT /loyalty/birthday/settings': (r: FakeRequest) => ({ ...(r.body as object) }),
      }),
    });
    const card = await screen.findByRole('region', { name: 'Doğum günü kutlaması' });
    const sw = within(card).getByRole('switch', { name: 'Kutlama kapalı' });
    expect(sw).not.toBeChecked();
    await user.click(sw);
    await user.type(within(card).getByLabelText('Hediye puan (kuruş)'), '250');
    await user.click(within(card).getByLabelText('Hediye kodu'));
    await user.click(await screen.findByRole('option', { name: 'Tatlı' }));
    await user.type(within(card).getByLabelText('Mesaj'), 'Mutlu yıllar {{ad}');
    expect(within(card).getByText('Ön izleme: Mutlu yıllar Deniz')).toBeInTheDocument();
    await user.click(within(card).getByRole('button', { name: 'Kutlama ayarını kaydet' }));
    await waitFor(() => expect(api.find('PUT', '/loyalty/birthday/settings')).toHaveLength(1));
    expect(api.find('PUT', '/loyalty/birthday/settings')[0].body).toEqual({ businessId: BUSINESS_ID, enabled: true, bonus: 250, giftProductId: 'g1', message: 'Mutlu yıllar {ad}' });
    const table = within(card).getByRole('table', { name: 'Doğum günü gönderimleri' });
    expect(within(table).getByText('Deniz Kaya')).toBeInTheDocument();
    expect(within(table).getByText('+250 puan · hediye kodu 123456')).toBeInTheDocument();
  });

  it('kaydedince değerler yeniden okunsa da "kaydedildi" bilgisi ekranda kalır', async () => {
    let now = settings();
    const { api } = renderApp('/panel/sadakat/program', { ...signedIn, routes: routes(managerAccess(), {
      'GET /loyalty/birthday/settings': () => now,
      'PUT /loyalty/birthday/settings': (r: FakeRequest) => { now = { ...now, ...(r.body as object) }; return {}; },
    }) });
    const card = await screen.findByRole('region', { name: 'Doğum günü kutlaması' });
    await userEvent.click(within(card).getByRole('switch', { name: 'Kutlama kapalı' }));
    await userEvent.click(within(card).getByRole('button', { name: 'Kutlama ayarını kaydet' }));
    await waitFor(() => expect(api.find('GET', '/loyalty/birthday/settings')).toHaveLength(2));
    await new Promise((r) => setTimeout(r, 100));
    expect(screen.getByText('Kutlama ayarı kaydedildi.')).toBeVisible();
  });

  it('yüzde indirim programında puan ve hediye alanı yok', async () => {
    renderApp('/panel/sadakat/program', { ...signedIn, routes: routes(managerAccess(), { 'GET /loyalty/program': program({ type: 'DISCOUNT' }), 'GET /loyalty/birthday/settings': settings({ programType: 'DISCOUNT' }) }) });
    const card = await screen.findByRole('region', { name: 'Doğum günü kutlaması' });
    expect(within(card).queryByLabelText(/Hediye puan/)).toBeNull();
    expect(within(card).getByText('Yüzde indirim programında yalnız kutlama mesajı gider.')).toBeInTheDocument();
  });
});

describe('üye kartında doğum günü ve iletişim izni', () => {
  it('ay ve gün ile izni kaydeder; geçmişi gösterir', async () => {
    const user = userEvent.setup();
    const mb: MemberBirthday = { memberId: MEMBER_ID, birthMonth: null, birthDay: null, contactConsentAt: null, optedOut: false, hasPhone: true, sends: [send({ year: 2025, status: 'FAILED', bonusPoints: 0, error: 'SMS gönderilemedi.' })] };
    const { api } = renderApp(`/panel/sadakat/uyeler?uye=${MEMBER_ID}`, {
      ...signedIn,
      routes: routes(managerAccess(), {
        [`GET /loyalty/members/${MEMBER_ID}/birthday`]: mb,
        [`PUT /loyalty/members/${MEMBER_ID}/birthday`]: (r: FakeRequest) => r.body,
      }),
    });
    const dialog = await screen.findByRole('dialog', { name: /Deniz Kaya/ });
    expect(await within(dialog).findByText('Doğum günü: belirtilmedi')).toBeInTheDocument();
    expect(within(dialog).getByText('İletişim izni yok: kutlama gönderilmez.')).toBeInTheDocument();
    const history = within(dialog).getByRole('list', { name: 'Kutlama geçmişi' });
    expect(within(history).getByText('Gönderilemedi')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Doğum günü ve izni düzenle' }));
    const edit = await screen.findByRole('dialog', { name: 'Doğum günü ve iletişim izni' });
    await user.click(within(edit).getByLabelText('Ay'));
    await user.click(await screen.findByRole('option', { name: 'Şubat' }));
    // Yalnız ay seçiliyken kaydedilmez.
    expect(within(edit).getByRole('button', { name: 'Kaydet' })).toBeDisabled();
    await user.click(within(edit).getByLabelText('Gün'));
    const days = await screen.findAllByRole('option');
    expect(days.map((o) => o.textContent)).toContain('29');
    expect(days.map((o) => o.textContent)).not.toContain('30');
    await user.click(screen.getByRole('option', { name: '29' }));
    await user.click(within(edit).getByRole('checkbox', { name: /iletişim izni/ }));
    await user.click(within(edit).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PUT', `/loyalty/members/${MEMBER_ID}/birthday`)).toHaveLength(1));
    expect(api.find('PUT', `/loyalty/members/${MEMBER_ID}/birthday`)[0].body).toEqual({ birthMonth: 2, birthDay: 29, contactConsent: true });
  });

  it('k5: iznin kaynağını gösterir (üye kendi kart ekranından verdi)', async () => {
    const mb: MemberBirthday = { memberId: MEMBER_ID, birthMonth: 3, birthDay: 14, contactConsentAt: '2026-12-10T09:00:00.000Z', contactConsentSource: 'MEMBER', optedOut: false, hasPhone: true, sends: [] };
    renderApp(`/panel/sadakat/uyeler?uye=${MEMBER_ID}`, { ...signedIn, routes: routes(managerAccess(), { [`GET /loyalty/members/${MEMBER_ID}/birthday`]: mb }) });
    const dialog = await screen.findByRole('dialog', { name: /Deniz Kaya/ });
    expect(await within(dialog).findByText(/üye kendi kart ekranından verdi/)).toBeInTheDocument();
  });
});

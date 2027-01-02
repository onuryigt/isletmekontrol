import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { MyAccess } from '../../../api/types';
import { Barcode128 } from '../../../components/Barcode128';
import { code128Values, code128Widths } from '../../../lib/code128';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, type FakeRequest, ownerAccess, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';

const owner = ownerAccess();
const access = { ...owner, modules: { POS: true, LOYALTY: true }, permissions: { ...owner.permissions, POS_MANAGE: 'ACCOUNT', LOYALTY_MANAGE: 'ACCOUNT' } } as MyAccess;
const businessId = BUSINESS_ID;
const insights = {
  totals: { members: 4, archived: 0, frozen: 1, withBalance: 3, balance: 12000, newMembers30: 2, withEmail: 2, verified: 1, campaignReady: 1, pendingAdjust: 1 },
  tiers: [{ name: 'Bronz', members: 3, balance: 2000 }, { name: 'Gümüş', members: 1, balance: 10000 }, { name: 'Altın', members: 0, balance: 0 }, { name: 'Platin', members: 0, balance: 0 }, { name: 'Elmas', members: 0, balance: 0 }],
  dormant: { days: 60, members: 1, balance: 500 },
  notes: [{ tone: 'warning', text: '1 üye 60 günden uzun süredir gelmedi.' }],
  programType: 'POINTS', programActive: true, verifyEmail: true, adjustApprovalLimit: 10000, openFlags: 1,
};
const flag = { memberId: 'm1', memberName: 'Hızlı üye', memberCode: '12345678', rule: 'RAPID_REDEEM', ruleLabel: 'Bir saat içinde üç ya da daha çok harcama', windowKey: '2026-12-20', count: 3, firstAt: '2026-12-20T09:00:00Z', lastAt: '2026-12-20T09:40:00Z', frozen: false, review: null };
const request = { id: 'r1', memberId: 'm2', memberName: 'Düzeltme üyesi', memberCode: '87654321', balance: 500, programBranchName: 'Havalimanı', points: 20000, note: 'Fiş kayboldu', status: 'PENDING', requestedByName: 'Ayşe', createdAt: '2026-12-20T10:00:00Z', decidedByName: null, decisionNote: null, mine: false };
const routes = {
  ...signedInRoutes(access),
  'GET /me/branches': [{ id: BRANCH_ID, name: 'Şube', businessId, businessName: 'Deneme' }],
  'GET /loyalty/scope': { businesses: [{ id: businessId, name: 'Deneme' }], items: [] },
  'GET /loyalty/program': { businessId, type: 'POINTS', name: 'Üyelik', active: true, stampThreshold: 10, earnRateBp: 500, discountRateBp: 1000, codeFormat: 'BARCODE' },
  'GET /loyalty/report': { from: '2026-12-01', to: '2026-12-30', programType: 'POINTS', daily: [{ day: '2026-12-05', visits: 6, redemptions: 2 }, { day: '2026-12-20', visits: 3, redemptions: 0 }], visits: 9, returnRate: 0.5, earned: 4000, redeemed: 1000, totalMembers: 4 },
  'GET /loyalty/members': { total: 2, searchOnly: false, items: [
    { id: 'm1', name: 'Hızlı üye', visitCount: 7, balance: 2500, lastVisitAt: '2026-12-20T09:40:00Z' },
    { id: 'm9', name: 'Hiç gelmeyen', visitCount: 0, balance: 0, lastVisitAt: null },
  ] },
  'GET /loyalty/transactions': { total: 1, from: '2026-12-01', to: '2026-12-30', items: [{ id: 't1', memberId: 'm1', memberName: 'Hızlı üye', kind: 'REDEEM', points: -1000, amount: 4000, fromSale: true, source: 'SALE', ticketNumber: 41, verifiedBy: null, reversed: true, createdAt: '2026-12-20T09:40:00Z' }] },
  'GET /pos-admin/loyalty': {
    items: [], canEdit: true, qr: 'data:image/png;base64,AA==', methods: [], count: 4, balance: 12000, withBalance: 3, qrTopUp: false,
    rules: { productMode: false, earn: [], rewards: [], theme: 'Lavanta', icon: 'Kahve', location: '', verifyEmail: true, appleLogo: '', samsungLogo: '', samsungColor: '#123456' },
  },
  'GET /pos-admin/loyalty/control/insights': insights,
  'GET /pos-admin/loyalty/control/flags': (r: FakeRequest) => ({ items: r.query.get('state') === 'reviewed' ? [] : [flag] }),
  'GET /pos-admin/loyalty/control/adjust-requests': { items: [request] },
  'POST /pos-admin/loyalty/control/adjust-requests/r1/approve': { status: 'APPROVED', balance: 20500 },
  'POST /pos-admin/loyalty/control/flags/review': { saved: true },
  'POST /pos-admin/loyalty/control/members/m1/freeze': { frozen: true },
  'PUT /pos-admin/loyalty/control/settings': { saved: true },
  'POST /pos-admin/loyalty/control/reset': { reset: true, membersKept: 4 },
  'GET /pos-admin/loyalty/records': (r: FakeRequest) => ({
    verifyEmail: true,
    items: r.query.get('view') === 'cards' ? [{
      id: 'm3', name: 'Doğrulanacak', code: '11112222', balance: 0, visitCount: 1, lastVisitAt: null, createdAt: '2026-12-01T10:00:00Z', archivedAt: null, frozenAt: null,
      campaignReady: false, posWallet: { email: 'uye@ornek.com', verifiedAt: null, consentAt: '2026-12-01T10:00:00Z' },
    }] : [],
  }),
  'POST /pos-admin/loyalty/control/verify-email': { sent: true, status: 'sent' },
  'GET /pos-admin/loyalty/records/export': 'Tarih;Müşteri\r\n',
};
const setup = () => renderApp('/panel/sadakat/kasa', { token: 'oturum', accountId: ACCOUNT_ID, routes });

describe('Code 128', () => {
  it('sağlama değerini ve sembol genişliklerini kurala göre üretir', () => {
    // B kümesi: başlangıç 104, P=48, J=42, J=42, 1=17, 2=18, 3=19, C=35; sağlama (104+48+84+126+68+90+114+245) % 103 = 55.
    expect(code128Values('PJJ123C')).toEqual([104, 48, 42, 42, 17, 18, 19, 35, 55]);
    // Çift uzunluklu rakam: C kümesi (başlangıç 105), iki hane bir sembol.
    expect(code128Values('12345678')).toEqual([105, 12, 34, 56, 78, (105 + 12 + 68 + 168 + 312) % 103]);
    const w = code128Widths('12345678');
    expect(w.reduce((a, b) => a + b, 0)).toBe(6 * 11 + 13);
    expect(() => code128Values('Ç')).toThrow();
  });

  it('erişilebilir adla çizilir; geçersiz kodda hiçbir şey çizmez', () => {
    const { container, rerender } = render(<Barcode128 value="12345678" />);
    expect(screen.getByRole('img', { name: 'Code 128 barkodu: 12345678' })).toBeVisible();
    expect(container.querySelectorAll('rect').length).toBeGreaterThan(10);
    rerender(<Barcode128 value="Ş" />);
    expect(screen.queryByRole('img')).toBeNull();
  });
});

describe('Kasada sadakat denetimi', () => {
  it('program özeti, barkod önizlemesi, bakiye uyarısı ve sunucuda sıfırlama', async () => {
    const user = userEvent.setup();
    const { api } = setup();
    expect(await screen.findByText('Program özeti')).toBeVisible();
    expect(await screen.findByText('Bekleyen bakiye')).toBeVisible();
    expect(screen.getByRole('list', { name: 'Kademe dağılımı' })).toBeVisible();
    expect(screen.getByRole('button', { name: '1 uyarı · 1 onay bekliyor' })).toBeVisible();
    expect(screen.getByRole('img', { name: 'Örnek kart barkodu 00000001' })).toBeVisible();
    // Bakiyeli üye varken mod değişikliği kaydetmeden önce engellenir.
    await user.click(screen.getByLabelText('Mod'));
    await user.click(await screen.findByRole('option', { name: 'Damga' }));
    expect(screen.getByText(/3 üyenin bakiyesi var/)).toBeVisible();
    expect(screen.getByRole('button', { name: 'Kaydet' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Kurulumu sıfırla' }));
    const dialog = await screen.findByRole('dialog', { name: 'Kurulum sıfırlansın mı?' });
    await user.click(within(dialog).getByRole('button', { name: 'Sıfırla' }));
    await waitFor(() => expect(api.find('POST', '/pos-admin/loyalty/control/reset')).toHaveLength(1));
    expect(api.find('POST', '/pos-admin/loyalty/control/reset')[0].body).toEqual({ businessId });
  }, 20000);

  it('özette günlük ziyaret, son gelen üyeler ve son hareketler vardır', async () => {
    const { api } = setup();
    expect(await screen.findByRole('img', { name: /^Günlük ziyaret/ })).toBeVisible();
    const members = screen.getByRole('region', { name: 'Son gelen üyeler' });
    await waitFor(() => expect(within(members).getAllByRole('listitem')).toHaveLength(1));
    expect(members).toHaveTextContent(/Hızlı üye.*7 ziyaret.*25,00/);
    expect(members).not.toHaveTextContent('Hiç gelmeyen');
    const moves = screen.getByRole('region', { name: 'Son hareketler' });
    await waitFor(() => expect(moves).toHaveTextContent(/Kullanım · Satış #41 · Geri alındı.*−.*10,00/));
    expect(within(moves).getByRole('link', { name: 'Son hareketler: tümünü gör' })).toHaveAttribute('href', '/panel/sadakat/hareketler');
    expect(api.find('GET', '/loyalty/transactions')[0].query.get('limit')).toBe('5');
  });

  it('kurulum yetkisi olmayana adımları değil, kimin kuracağını söyler', async () => {
    renderApp('/panel/sadakat/kasa', { token: 'oturum', accountId: ACCOUNT_ID, routes: { ...routes, 'GET /pos-admin/loyalty': { ...routes['GET /pos-admin/loyalty'], rules: null, canEdit: false } } });
    expect(await screen.findByText(/Programı işletmenin tamamını yöneten kişi kurar/)).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Kuruluma başla' })).toBeNull();
  });

  it('sıfırlamadan sonra kurulum ilk adıma döner, program kapalı ve üyeler yerinde görünür', async () => {
    const user = userEvent.setup();
    let done = false;
    const before = routes['GET /pos-admin/loyalty'];
    renderApp('/panel/sadakat/kasa', { token: 'oturum', accountId: ACCOUNT_ID, routes: {
      ...routes,
      'GET /loyalty/program': () => ({ ...routes['GET /loyalty/program'], active: !done }),
      'GET /pos-admin/loyalty': () => done ? { ...before, rules: null } : before,
      'POST /pos-admin/loyalty/control/reset': () => { done = true; return { reset: true, membersKept: 4 }; },
    } });
    await user.click(await screen.findByRole('tab', { name: 'Kart görünümü' }));
    expect(screen.getByRole('tab', { name: 'Kart görünümü' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.queryByText('Sadakat programı henüz kurulmadı')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Kurulumu sıfırla' }));
    const dialog = await screen.findByRole('dialog', { name: 'Kurulum sıfırlansın mı?' });
    expect(dialog).toHaveTextContent('Üyeler ve bakiyeleri korunur');
    await user.click(within(dialog).getByRole('button', { name: 'Sıfırla' }));
    expect(await screen.findByText('Sadakat programı henüz kurulmadı')).toBeVisible();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByRole('tab', { name: 'Mod seçimi' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText('4 etkin üye')).toBeVisible();
    expect(screen.getByText(/Toplam bakiye 12\.000 · Program kapalı/)).toBeVisible();
  }, 20000);

  it('sıfırlamadan sonra kurulum formu da sıfırlanır: "Program etkin" kapalı görünür', async () => {
    const user = userEvent.setup();
    let done = false;
    const before = { ...routes['GET /pos-admin/loyalty'], qrTopUp: true, methods: [{ id: 'pm1', name: 'Yemek kartı', loyaltyAllowed: false }] };
    const { api } = renderApp('/panel/sadakat/kasa', { token: 'oturum', accountId: ACCOUNT_ID, routes: {
      ...routes,
      'GET /loyalty/program': () => ({ ...routes['GET /loyalty/program'], active: !done }),
      'GET /pos-admin/loyalty': () => done ? { ...before, rules: null, qrTopUp: false, methods: [{ id: 'pm1', name: 'Yemek kartı', loyaltyAllowed: true }] } : before,
      'POST /pos-admin/loyalty/control/reset': () => { done = true; return { reset: true, membersKept: 4 }; },
      'PUT /pos-admin/loyalty': { saved: true },
    } });
    await user.click(await screen.findByRole('button', { name: 'Kurulumu sıfırla' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Sıfırla' }));
    expect(await screen.findByText('Sadakat programı henüz kurulmadı')).toBeVisible();
    // Onay penceresi kapanana kadar sayfa erişilebilirlik ağacında gizlidir.
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByRole('switch', { name: 'Program etkin' })).not.toBeChecked();
    await user.click(screen.getByRole('button', { name: 'Kurulumu tamamla' }));
    await waitFor(() => expect(api.find('PUT', '/pos-admin/loyalty')).toHaveLength(1));
    expect(api.find('PUT', '/pos-admin/loyalty')[0].body).toMatchObject({ name: 'Üyelik', active: false, theme: 'Kahve', earn: [], rewards: [], excluded: [], qrTopUp: false, locationBranchId: null });
  }, 20000);

  it('denetim sekmesi: onay, uyarı incelemesi, dondurma ve eşik ayarı', async () => {
    const user = userEvent.setup();
    const { api } = setup();
    await user.click(await screen.findByRole('tab', { name: 'Denetim' }));
    const requests = await screen.findByRole('table', { name: 'Bakiye düzeltme talepleri' });
    expect(requests).toHaveTextContent('Havalimanı programı');
    await user.click(within(requests).getByRole('button', { name: 'Onayla' }));
    const approve = await screen.findByRole('dialog', { name: 'Düzeltmeyi onayla' });
    await user.type(within(approve).getByLabelText('Not (isteğe bağlı)'), 'Fiş görüldü');
    await user.click(within(approve).getByRole('button', { name: 'Onayla' }));
    await waitFor(() => expect(api.find('POST', '/pos-admin/loyalty/control/adjust-requests/r1/approve')[0]?.body).toEqual({ businessId, note: 'Fiş görüldü' }));

    const flags = await screen.findByRole('table', { name: 'Sadakat uyarıları' });
    await user.click(within(flags).getByRole('button', { name: 'İncele' }));
    const review = await screen.findByRole('dialog');
    await user.type(within(review).getByLabelText('Dondurma nedeni'), 'Kontrol');
    await user.click(within(review).getByRole('button', { name: 'Hesabı dondur' }));
    await waitFor(() => expect(api.find('POST', '/pos-admin/loyalty/control/members/m1/freeze')[0]?.body).toEqual({ businessId, reason: 'Kontrol' }));

    await user.click(within(await screen.findByRole('table', { name: 'Sadakat uyarıları' })).getByRole('button', { name: 'İncele' }));
    const again = await screen.findByRole('dialog');
    await user.click(within(again).getByRole('button', { name: 'Şüpheli olarak işaretle' }));
    await waitFor(() => expect(api.find('POST', '/pos-admin/loyalty/control/flags/review')[0]?.body).toMatchObject({ memberId: 'm1', rule: 'RAPID_REDEEM', windowKey: '2026-12-20', status: 'SUSPICIOUS' }));

    const limit = screen.getByLabelText('Onay gereken düzeltme (TL puan)');
    expect(limit).toHaveValue('100');
    await user.clear(limit);
    await user.type(limit, '250');
    await user.click(screen.getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PUT', '/pos-admin/loyalty/control/settings')[0]?.body).toEqual({ businessId, adjustApprovalLimit: 25000 }));
  }, 30000);

  it('kartlarda doğrulama bekleyen izin, doğrulama gönderimi ve hareketlerde Excel', async () => {
    const user = userEvent.setup();
    const { api } = setup();
    await user.click(await screen.findByRole('tab', { name: 'Kartlar' }));
    const table = await screen.findByRole('table', { name: 'Sadakat kartları' });
    expect(within(table).getByText('Var · doğrulama bekliyor')).toBeVisible();
    expect(screen.getByText(/ve adresini doğrulayan/)).toBeVisible();
    await user.click(within(table).getByRole('button', { name: 'Doğrulanacak kart işlemleri' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Doğrulama bağlantısı gönder' }));
    expect(await screen.findByText(/Doğrulama bağlantısı e-postaya gönderildi/)).toBeVisible();
    expect(api.find('POST', '/pos-admin/loyalty/control/verify-email')[0].body).toEqual({ businessId, memberId: 'm3' });

    await user.click(screen.getByRole('tab', { name: 'Hareketler' }));
    await user.click(await screen.findByRole('button', { name: 'Dışa aktar' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Excel (.xlsx)' }));
    await waitFor(() => expect(api.find('GET', '/pos-admin/loyalty/records/export').some((r) => r.query.get('view') === 'history' && r.query.get('format') === 'xlsx')).toBe(true));
  }, 20000);
});

describe('Sadakat onay eşiği', () => {
  const path = '/pos-admin/loyalty/control/settings';
  const save = () => screen.getByRole('button', { name: 'Kaydet' });
  const open = async (type: 'POINTS' | 'STAMP', put = async () => ({ saved: true })) => {
    const { api } = renderApp('/panel/sadakat/kasa', { token: 'oturum', accountId: ACCOUNT_ID, routes: {
      ...routes,
      'GET /pos-admin/loyalty/control/insights': { ...insights, programType: type },
      [`PUT ${path}`]: put,
    } });
    await userEvent.click(await screen.findByRole('tab', { name: 'Denetim' }));
    const field = await screen.findByLabelText(/^Onay gereken düzeltme/);
    return { api, field, edit: (value: string) => fireEvent.change(field, { target: { value } }) };
  };

  it('geçersiz metin onayı kapatmaz, tutar yuvarlanmaz', async () => {
    const { api, edit } = await open('POINTS');
    for (const invalid of ['abc', '  ', '-10', '1,005', '25,', '1.000,00', '1000000,01']) {
      edit(invalid);
      expect(save(), invalid).toBeDisabled();
    }
    expect(api.find('PUT', path)).toHaveLength(0);
    edit('');
    await userEvent.click(save());
    await waitFor(() => expect(api.find('PUT', path)[0]?.body).toEqual({ businessId, adjustApprovalLimit: null }));
  });

  it('damga için kesirli sayı kabul edilmez', async () => {
    const { api, edit } = await open('STAMP');
    edit('2,6');
    expect(save()).toBeDisabled();
    edit('3');
    await userEvent.click(save());
    await waitFor(() => expect(api.find('PUT', path)[0]?.body).toEqual({ businessId, adjustApprovalLimit: 3 }));
  });

  it('kayıt sürerken ikinci eşik gönderilmez', async () => {
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const { api, field, edit } = await open('POINTS', async () => { await gate; return { saved: true }; });
    try {
      edit('12,34');
      await userEvent.click(save());
      await waitFor(() => expect(api.find('PUT', path)[0]?.body).toEqual({ businessId, adjustApprovalLimit: 1234 }));
      expect(field).toBeDisabled();
      expect(save()).toBeDisabled();
    } finally {
      release();
    }
    await waitFor(() => expect(field).toBeEnabled());
    expect(api.find('PUT', path)).toHaveLength(1);
  });
});

describe('Fişten puan ayarı', () => {
  const path = '/pos-admin/loyalty/control/receipt-claim';
  const open = async (over: object) => {
    const { api } = renderApp('/panel/sadakat/kasa', { token: 'oturum', accountId: ACCOUNT_ID, routes: { ...routes, 'GET /pos-admin/loyalty/control/insights': { ...insights, ...over }, [`PUT ${path}`]: { saved: true } } });
    await userEvent.click(await screen.findByRole('tab', { name: 'Denetim' }));
    await screen.findByLabelText(/^Onay gereken düzeltme/);
    return api;
  };
  const toggle = () => screen.queryByRole('switch', { name: 'Müşteri puanını fişinden alabilsin' });

  it('kapalı gelir, tek dokunuşla açılır', async () => {
    const api = await open({ receiptClaim: false });
    expect(toggle()).not.toBeChecked();
    fireEvent.click(toggle()!);
    await waitFor(() => expect(api.find('PUT', path)[0]?.body).toEqual({ businessId, receiptClaim: true }));
  });

  it('eski sunucuda ve puan yazmayan indirim programında görünmez', async () => {
    await open({});
    expect(toggle()).toBeNull();
    cleanup();
    await open({ receiptClaim: false, programType: 'DISCOUNT' });
    expect(toggle()).toBeNull();
  });
});

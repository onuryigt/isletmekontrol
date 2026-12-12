import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { NotificationItem, Shift, ShiftRequest } from '../api/types';
import { addDays, fmtLongDay, timeOf } from '../lib/format';
import { changeTimes, crossBranchText, expiryText, requestSummary } from '../lib/shiftRequests';
import { ACCOUNT_ID, BRANCH_ID, ownerAccess, signedInRoutes, staffAccess } from '../test/fakeApi';
import { renderApp } from '../test/render';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };

function at(daysFromToday: number, hour: number) {
  const d = addDays(new Date(), daysFromToday);
  d.setHours(hour, 0, 0, 0);
  return d.toISOString();
}

function shift(over: Partial<Shift> = {}): Shift {
  return {
    id: 's1', branchId: BRANCH_ID, branchName: 'Kadıköy', membershipId: 'm-staff', personName: 'Ayşe Yılmaz',
    startsAt: at(2, 9), endsAt: at(2, 17), note: null, ...over,
  };
}

function request(over: Partial<ShiftRequest> = {}): ShiftRequest {
  return {
    id: 'r1', type: 'SWAP', status: 'PENDING', branchId: BRANCH_ID, branchName: 'Kadıköy',
    requesterId: 'm-staff', requesterName: 'Ayşe Yılmaz', targetMembershipId: 'm-2', targetName: 'Can Demir',
    shift: { id: 's1', startsAt: at(2, 9), endsAt: at(2, 17) },
    targetShift: { id: 's2', startsAt: at(3, 9), endsAt: at(3, 17) },
    requestedStartsAt: null, requestedEndsAt: null, note: null, peerRespondedAt: null,
    decidedAt: null, decisionNote: null, createdAt: at(0, 8), ...over,
  };
}

const staffRoutes = (extra: Record<string, unknown> = {}) => ({
  ...signedInRoutes(staffAccess()),
  'GET /shifts': [shift()],
  'GET /shift-requests/mine': [],
  ...extra,
});

describe('vardiya talepleri: ortak mantık', () => {
  it('telefondakiyle aynı özetleri ve saat denetimini kullanır', () => {
    const r = request();
    expect(requestSummary(r, 'MANAGER')).toMatch(/^Ayşe Yılmaz: .* ↔ Can Demir: /);
    expect(requestSummary(r, 'OUT')).toMatch(/^Sizin /);
    expect(requestSummary({ ...r, type: 'HANDOVER', targetShift: null }, 'IN')).toMatch(/size geçer$/);
    const s = shift();
    expect(changeTimes(s, '9:00', '17:00').error).toMatch(/SS:DD/);
    expect(changeTimes(s, '09:00', '17:00').error).toBe('Yeni saatler şimdikiyle aynı.');
    expect(changeTimes(s, '22:00', '06:00').endsAt).toBeTruthy();
  });
});

describe('vardiya talepleri: şubeler arası ve süre', () => {
  it('şubeler arası durumu ve kapanma zamanını yazar', () => {
    const r = request({ crossBranch: true, targetBranchId: 'b2', targetBranchName: 'Bornova', awaitingBranches: [{ id: BRANCH_ID, name: 'Kadıköy' }, { id: 'b2', name: 'Bornova' }] });
    expect(crossBranchText(r)).toBe('Şubeler arası: Kadıköy ↔ Bornova · iki şubenin de onayı gerekiyor');
    expect(crossBranchText({ ...r, awaitingBranches: [{ id: 'b2', name: 'Bornova' }] })).toBe('Şubeler arası: Kadıköy ↔ Bornova · Bornova şubesinin onayı bekleniyor');
    expect(crossBranchText(request())).toBeNull();
    expect(expiryText({ ...r, expiresAt: at(2, 9), expiresReason: 'SHIFT_STARTED' })).toMatch(/^Vardiya başlayınca .* kapanır\.$/);
    expect(expiryText({ ...r, status: 'PENDING_PEER', expiresAt: at(2, 8), expiresReason: 'PEER_TIMEOUT' })).toMatch(/^İş arkadaşı .* yanıt vermezse kapanır\.$/);
    expect(expiryText({ ...r, status: 'EXPIRED', expiredReasonText: '48 saat içinde iş arkadaşından yanıt gelmedi' })).toBe('Kendiliğinden kapandı: 48 saat içinde iş arkadaşından yanıt gelmedi.');
    expect(expiryText({ ...r, status: 'APPROVED' })).toBeNull();
  });
});

describe('personel (V1 mobil web): vardiya talepleri', () => {
  it('devirde başka şubedeki iş arkadaşını şube adıyla gösterir ve iki onayı söyler', async () => {
    const { api } = renderApp('/m/vardiya/talep?vardiya=s1', {
      ...signedIn,
      routes: staffRoutes({
        'GET /shift-requests/options': {
          branchId: BRANCH_ID, branchName: 'Kadıköy',
          colleagues: [{ membershipId: 'm-2', fullName: 'Can Demir', branchId: BRANCH_ID, branchName: 'Kadıköy', otherBranch: false }, { membershipId: 'm-3', fullName: 'Deniz Ak', branchId: 'b2', branchName: 'Bornova', otherBranch: true }],
          shifts: [],
        },
        'POST /shift-requests': request({ id: 'r8', type: 'HANDOVER', targetShift: null }),
      }),
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Devret' }));
    expect(screen.getByRole('radio', { name: 'Can Demir' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('radio', { name: 'Deniz Ak · Bornova' }));
    expect(screen.getByText(/iki şubenin yöneticisi de onaylamalı/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Talebi gönder' }));
    await waitFor(() => expect(api.find('POST', '/shift-requests')).toHaveLength(1));
    expect(api.find('POST', '/shift-requests')[0].body).toEqual({ shiftId: 's1', type: 'HANDOVER', targetMembershipId: 'm-3' });
  });

  it('kendiliğinden kapanan talebin nedenini gösterir', async () => {
    const expired = request({ id: 'r9', status: 'EXPIRED', direction: 'OUT', expiredReason: 'SHIFT_STARTED', expiredReasonText: 'Vardiya başladı, talep artık uygulanamaz' });
    renderApp('/m/vardiya', { ...signedIn, routes: staffRoutes({ 'GET /shift-requests/mine': [expired] }) });
    expect(await screen.findByText('Kendiliğinden kapandı: Vardiya başladı, talep artık uygulanamaz.')).toBeInTheDocument();
    expect(screen.getByText('Süresi doldu')).toBeInTheDocument();
  });

  it('kendi ileri vardiyası için saat değişikliği ister ve talep öne alınmış olarak döner', async () => {
    const created = request({ id: 'r9', type: 'CHANGE', status: 'PENDING', targetMembershipId: null, targetName: null, targetShift: null, direction: 'OUT', canCancel: true });
    const { api } = renderApp('/m/vardiya', { ...signedIn, routes: staffRoutes({ 'POST /shift-requests': created }) });
    const s = shift();
    await userEvent.click(await screen.findByRole('link', { name: `${fmtLongDay(s.startsAt)} ${timeOf(s.startsAt)} vardiyası için değişiklik iste` }));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/m/vardiya/talep'));
    fireEvent.change(await screen.findByLabelText('Yeni başlangıç'), { target: { value: '10:00' } });
    await userEvent.type(screen.getByLabelText('Not (isteğe bağlı)'), 'Doktor randevum var');
    await userEvent.click(screen.getByRole('button', { name: 'Talebi gönder' }));
    await waitFor(() => expect(api.find('POST', '/shift-requests')).toHaveLength(1));
    const body = api.find('POST', '/shift-requests')[0].body;
    expect(body).toMatchObject({ shiftId: 's1', type: 'CHANGE', note: 'Doktor randevum var', endsAt: s.endsAt });
    expect(timeOf(body.startsAt)).toBe('10:00');
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent(/^\/m\/vardiya$/));
  });

  it('takasta iş arkadaşının vardiyasını seçtirir', async () => {
    const { api } = renderApp('/m/vardiya/talep?vardiya=s1', {
      ...signedIn,
      routes: staffRoutes({
        'GET /shift-requests/options': { colleagues: [{ membershipId: 'm-2', fullName: 'Can Demir' }], shifts: [{ id: 's2', membershipId: 'm-2', personName: 'Can Demir', startsAt: at(3, 9), endsAt: at(3, 17) }] },
        'POST /shift-requests': request({ id: 'r2' }),
      }),
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Takas' }));
    await userEvent.click(screen.getByRole('button', { name: 'Talebi gönder' }));
    expect(await screen.findByText('Takas edeceğiniz vardiyayı seçin.')).toBeInTheDocument();
    expect(api.find('POST', '/shift-requests')).toHaveLength(0);
    await userEvent.click(screen.getByRole('radio', { name: /Can Demir/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Talebi gönder' }));
    await waitFor(() => expect(api.find('POST', '/shift-requests')).toHaveLength(1));
    expect(api.find('POST', '/shift-requests')[0].body).toEqual({ shiftId: 's1', type: 'SWAP', targetShiftId: 's2' });
    expect(api.find('GET', '/shift-requests/options')[0].query.get('shiftId')).toBe('s1');
  });

  it('devirde iş arkadaşı yoksa bilgi verir; başkasının vardiyası için form açılmaz', async () => {
    renderApp('/m/vardiya/talep?vardiya=s1', { ...signedIn, routes: staffRoutes({ 'GET /shift-requests/options': { colleagues: [], shifts: [] } }) });
    await userEvent.click(await screen.findByRole('button', { name: 'Devret' }));
    expect(await screen.findByText('Bu işletmenin şubelerinde vardiyayı devredebileceğiniz başka çalışan yok.')).toBeInTheDocument();
  });

  it('başkasının vardiyası için talep formu açılmaz', async () => {
    renderApp('/m/vardiya/talep?vardiya=s1', { ...signedIn, routes: staffRoutes({ 'GET /shifts': [shift({ membershipId: 'm-2', personName: 'Can Demir' })] }) });
    expect(await screen.findByText('Vardiya bulunamadı')).toBeInTheDocument();
  });

  it('açık talebi olan vardiyada düğme yerine durumu, geçmiş vardiyada düğme göstermez', async () => {
    const past = shift({ id: 's0', startsAt: at(0, 0), endsAt: at(0, 1) });
    renderApp('/m/vardiya', {
      ...signedIn,
      routes: staffRoutes({
        'GET /shifts': [past, shift()],
        'GET /shift-requests/mine': [request({ direction: 'OUT', canCancel: true })],
      }),
    });
    expect(await screen.findByText('Takas talebi açık')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /değişiklik iste/ })).not.toBeInTheDocument();
  });

  it('gelen teklifi kabul eder', async () => {
    const offer = request({ id: 'r3', status: 'PENDING_PEER', requesterId: 'm-2', requesterName: 'Can Demir', targetMembershipId: 'm-staff', targetName: 'Ayşe Yılmaz', direction: 'IN', canRespond: true, note: 'Annemin doğum günü' });
    const { api } = renderApp('/m/vardiya', { ...signedIn, routes: staffRoutes({ 'GET /shift-requests/mine': [offer], 'POST /shift-requests/r3/respond': { ...offer, status: 'PENDING' } }) });
    const card = await screen.findByRole('region', { name: 'Can Demir teklifi' });
    expect(within(card).getByText('“Annemin doğum günü”')).toBeInTheDocument();
    await userEvent.click(within(card).getByRole('button', { name: 'Kabul et' }));
    await waitFor(() => expect(api.find('POST', '/shift-requests/r3/respond')).toHaveLength(1));
    expect(api.find('POST', '/shift-requests/r3/respond')[0].body).toEqual({ accept: true });
  });

  it('açtığı talebi geri çeker, reddedilenin notunu gösterir', async () => {
    const mine = request({ direction: 'OUT', canCancel: true });
    const rejected = request({ id: 'r4', type: 'HANDOVER', status: 'REJECTED', targetShift: null, decisionNote: 'Kadro yetersiz', direction: 'OUT' });
    const { api } = renderApp('/m/vardiya', { ...signedIn, routes: staffRoutes({ 'GET /shift-requests/mine': [mine, rejected], 'POST /shift-requests/r1/cancel': { ...mine, status: 'CANCELLED' } }) });
    expect(await screen.findByText('Yönetici notu: Kadro yetersiz')).toBeInTheDocument();
    const card = screen.getByRole('region', { name: 'Takas talebi' });
    await userEvent.click(within(card).getByRole('button', { name: 'Geri çek' }));
    await waitFor(() => expect(api.find('POST', '/shift-requests/r1/cancel')).toHaveLength(1));
  });

  it('bildirimden gelinen talep listede yoksa söyler', async () => {
    renderApp('/m/vardiya?talep=yok', { ...signedIn, routes: staffRoutes() });
    expect(await screen.findByText('Bu talep artık listede yok; vardiya silinmiş olabilir.')).toBeInTheDocument();
  });
});

describe('yönetici (V2 panel): vardiya talepleri', () => {
  const managerRoutes = (open: ShiftRequest[], done: ShiftRequest[] = [], extra: Record<string, unknown> = {}) => ({
    ...signedInRoutes(ownerAccess()),
    'GET /shift-requests': (req: { query: URLSearchParams }) => (req.query.get('state') === 'DONE' ? done : open),
    ...extra,
  });

  it('bekleyen talebi onaylar; menüde onay bekleyen sayısı görünür', async () => {
    const pending = request({ canDecide: true, problem: null, note: 'Sınavım var' });
    const peer = request({ id: 'r5', status: 'PENDING_PEER', canDecide: false });
    const { api } = renderApp('/panel/vardiya-talepleri', { ...signedIn, routes: managerRoutes([peer, pending], [], { 'POST /shift-requests/r1/decide': { ...pending, status: 'APPROVED' } }) });
    const cards = await screen.findAllByRole('region', { name: 'Ayşe Yılmaz vardiya talebi' });
    expect(within(cards[0]).getByText('“Sınavım var”')).toBeInTheDocument();
    expect(within(cards[1]).getByText(/Can Demir henüz yanıt vermedi/)).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Açık (1)' })).toBeInTheDocument();
    await userEvent.click(within(cards[0]).getByRole('button', { name: 'Onayla' }));
    await waitFor(() => expect(api.find('POST', '/shift-requests/r1/decide')).toHaveLength(1));
    expect(api.find('POST', '/shift-requests/r1/decide')[0].body).toEqual({ decision: 'APPROVED' });
    await userEvent.click(screen.getByRole('button', { name: 'Menüyü aç' }));
    const nav = await screen.findByRole('navigation', { name: 'Ana menü' });
    expect(within(nav).getByText('Vardiya talepleri')).toBeInTheDocument();
    expect(within(nav).getByLabelText('1 onay bekliyor')).toBeInTheDocument();
  });

  it('çakışma varsa uyarır ve Onayla kapalı; notla reddeder', async () => {
    const pending = request({ canDecide: true, problem: 'Can Demir aynı saatte başka bir vardiyada.' });
    const { api } = renderApp('/panel/vardiya-talepleri', { ...signedIn, routes: managerRoutes([pending], [], { 'POST /shift-requests/r1/decide': { ...pending, status: 'REJECTED' } }) });
    const card = await screen.findByRole('region', { name: 'Ayşe Yılmaz vardiya talebi' });
    expect(within(card).getByText('Şu an onaylanamaz: Can Demir aynı saatte başka bir vardiyada.')).toBeInTheDocument();
    expect(within(card).getByRole('button', { name: 'Onayla' })).toBeDisabled();
    await userEvent.click(within(card).getByRole('button', { name: 'Reddet…' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText(/Ret nedeni/), 'O gün kadro yetersiz');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Reddet' }));
    await waitFor(() => expect(api.find('POST', '/shift-requests/r1/decide')).toHaveLength(1));
    expect(api.find('POST', '/shift-requests/r1/decide')[0].body).toEqual({ decision: 'REJECTED', note: 'O gün kadro yetersiz' });
  });

  it('şubeler arası talepte bir şube onaylayınca diğerini beklediğini söyler', async () => {
    const half = request({ canDecide: false, crossBranch: true, targetBranchId: 'b2', targetBranchName: 'Bornova', awaitingBranches: [{ id: 'b2', name: 'Bornova' }], sourceApprovedAt: at(0, 9) });
    renderApp('/panel/vardiya-talepleri', { ...signedIn, routes: managerRoutes([half]) });
    const card = await screen.findByRole('region', { name: 'Ayşe Yılmaz vardiya talebi' });
    expect(within(card).getByText('Şubeler arası: Kadıköy ↔ Bornova · Bornova şubesinin onayı bekleniyor')).toBeInTheDocument();
    expect(within(card).getByText('Bir şube onayladı; Bornova şubesinin onayı bekleniyor.')).toBeInTheDocument();
    expect(within(card).queryByRole('button', { name: 'Onayla' })).not.toBeInTheDocument();
  });

  it('kendi talebine karar veremeyen yöneticiye düğme göstermez', async () => {
    renderApp('/panel/vardiya-talepleri', { ...signedIn, routes: managerRoutes([request({ canDecide: false })]) });
    const card = await screen.findByRole('region', { name: 'Ayşe Yılmaz vardiya talebi' });
    expect(within(card).getByText(/Bu talebe siz karar veremezsiniz/)).toBeInTheDocument();
    expect(within(card).queryByRole('button', { name: 'Onayla' })).not.toBeInTheDocument();
  });

  it('bildirimdeki talep sonuçlanmışsa söyler; Sonuçlanan sekmesi geçmişi gösterir', async () => {
    const decided = request({ id: 'r7', status: 'APPROVED', decidedAt: at(0, 10), requesterName: 'Mehmet Kaya' });
    const { api } = renderApp('/panel/vardiya-talepleri?id=r7', { ...signedIn, routes: managerRoutes([], [decided]) });
    expect(await screen.findByText('Mehmet Kaya adlı kişinin bu talebi artık açık değil: onaylandı.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('tab', { name: 'Sonuçlanan' }));
    expect(await screen.findByRole('region', { name: 'Mehmet Kaya vardiya talebi' })).toBeInTheDocument();
    expect(api.find('GET', '/shift-requests').some((c) => c.query.get('state') === 'DONE')).toBe(true);
  });

  it('vardiya planında onay bekleyen talep uyarısı talepler sayfasına götürür', async () => {
    renderApp('/panel/vardiya', {
      ...signedIn,
      routes: managerRoutes([request({ canDecide: true })], [], { 'GET /shifts': [shift()], [`GET /branches/${BRANCH_ID}/staff`]: [] }),
    });
    expect(await screen.findByText('Bu şubede onayınızı bekleyen 1 vardiya talebi var.')).toBeInTheDocument();
    // Plan tablosu yüklenene kadar sayfa bir kez yeniden kurulabiliyor; düğmeyi ondan sonra al.
    await screen.findByRole('table', { name: 'Haftalık vardiya planı' });
    await userEvent.click(await screen.findByRole('button', { name: 'Talepleri aç' }));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/panel/vardiya-talepleri'));
  });

  it('web bildirimine dokununca doğrudan ilgili talep açılır', async () => {
    const pending = request({ id: 'r8', requesterName: 'Zeynep Ak', canDecide: true });
    const items: NotificationItem[] = [
      { id: 'n9', kind: 'SHIFT_REQUEST_PENDING', title: 'Onay bekleyen vardiya talebi', body: null, link: null, entityType: 'SHIFT_REQUEST', entityId: 'r8', read: false, createdAt: at(0, 9) },
    ];
    const { api } = renderApp('/panel', {
      ...signedIn,
      routes: managerRoutes([request({ canDecide: true }), pending], [], {
        'GET /notifications/unread-count': { unread: 1 },
        'GET /notifications': { unread: 1, items },
        'POST /notifications/n9/read': { id: 'n9', read: true },
      }),
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Bildirimler, 1 okunmamış' }));
    await userEvent.click(await screen.findByText('Onay bekleyen vardiya talebi'));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/panel/vardiya-talepleri'));
    const cards = await screen.findAllByRole('region', { name: /vardiya talebi$/ });
    expect(cards[0]).toHaveAccessibleName('Zeynep Ak vardiya talebi');
    expect(api.find('POST', '/notifications/n9/read')).toHaveLength(1);
  });

  it('yetkisi olmayan bağlantıyla gelirse panele döner', async () => {
    const access = ownerAccess();
    access.role = { ...access.role, isOwner: false };
    delete access.permissions.SHIFT_MANAGE;
    renderApp('/panel/vardiya-talepleri', { ...signedIn, routes: { ...signedInRoutes(access) } });
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent(/^\/panel$/));
  });
});

import { fireEvent, screen, waitFor } from '@testing-library/react-native';

import type { MyAccess, ShiftRequest } from '../src/api/types';
import { addDays, dayKey } from '../src/lib/format';
import { managerTools } from '../src/lib/permissions';
import { routeForNotification } from '../src/lib/push';
import { changeTimes, crossBranchText, expiryText, isOpen, requestSummary } from '../src/lib/shiftRequests';
import { HomeScreen } from '../src/screens/HomeScreen';
import { ShiftRequestScreen } from '../src/screens/ShiftRequestScreen';
import { ShiftsScreen } from '../src/screens/ShiftsScreen';
import { ShiftPlanScreen, weekDays } from '../src/screens/manager/ShiftPlanScreen';
import { ShiftRequestsScreen } from '../src/screens/manager/ShiftRequestsScreen';
import { access, fakeFetch, me, renderWithSession, seedSession } from '../test/helpers';

const router = () => require('expo-router').__router as { push: jest.Mock; replace: jest.Mock };

const STAFF = { ATTENDANCE_SELF: 'OWN', TASK_VIEW: 'OWN', LEAVE_REQUEST: 'OWN', SHIFT_VIEW: 'OWN' };
const SHIFT_MANAGER = { ...STAFF, SHIFT_VIEW: 'BRANCH', SHIFT_MANAGE: 'BRANCH' };

/** Yarın (ya da n gün sonra) yerel saatle. */
function at(days: number, hh: number, mm = 0): string {
  const d = addDays(new Date(), days);
  d.setHours(hh, mm, 0, 0);
  return d.toISOString();
}

const shift = (over: object = {}) => ({
  id: 's1',
  branchId: 'b1',
  branchName: 'Merkez',
  membershipId: 'm1',
  personName: 'Ayşe Yılmaz',
  startsAt: at(2, 9),
  endsAt: at(2, 17),
  note: null,
  ...over,
});

const request = (over: Partial<ShiftRequest> = {}): ShiftRequest => ({
  id: 'r1',
  type: 'SWAP',
  status: 'PENDING_PEER',
  branchId: 'b1',
  branchName: 'Merkez',
  requesterId: 'm2',
  requesterName: 'Mehmet Kaya',
  targetMembershipId: 'm1',
  targetName: 'Ayşe Yılmaz',
  shift: { id: 's2', startsAt: at(3, 9), endsAt: at(3, 17) },
  targetShift: { id: 's1', startsAt: at(2, 9), endsAt: at(2, 17) },
  requestedStartsAt: null,
  requestedEndsAt: null,
  note: null,
  peerRespondedAt: null,
  decidedAt: null,
  decisionNote: null,
  createdAt: new Date().toISOString(),
  ...over,
});

describe('vardiya talepleri: yardımcılar', () => {
  it('bildirimden doğru ekrana gider', () => {
    expect(routeForNotification('SHIFT_REQUEST_OFFERED', 'r1')).toBe('/vardiya?talep=r1');
    expect(routeForNotification('SHIFT_REQUEST_APPROVED', 'r1')).toBe('/vardiya?talep=r1');
    expect(routeForNotification('SHIFT_REQUEST_REJECTED')).toBe('/vardiya');
    expect(routeForNotification('SHIFT_REQUEST_DECLINED', 'r1')).toBe('/vardiya?talep=r1');
    expect(routeForNotification('SHIFT_REQUEST_PENDING', 'r1')).toBe('/vardiya-talepleri?id=r1');
    expect(routeForNotification('SHIFT_REQUEST_PENDING', '../x')).toBe('/vardiya-talepleri');
    expect(routeForNotification('SHIFT_REQUEST_EXPIRED', 'r1')).toBe('/vardiya?talep=r1');
    expect(routeForNotification('SHIFT_REQUEST_EXPIRED_MANAGER', 'r1')).toBe('/vardiya-talepleri?id=r1');
  });

  it('vardiya planı yalnız vardiya yöneten role açılır', () => {
    expect(managerTools(access(STAFF) as unknown as MyAccess).map((t) => t.to)).not.toContain('/vardiya-plani');
    expect(managerTools(access(SHIFT_MANAGER) as unknown as MyAccess).map((t) => t.to)).toContain('/vardiya-plani');
  });

  it('saat değişikliğini denetler', () => {
    const s = { startsAt: at(2, 9), endsAt: at(2, 17) };
    const ok = changeTimes(s, '10:00', '18:00');
    expect(ok.error).toBeUndefined();
    expect(new Date(ok.startsAt!).getHours()).toBe(10);
    expect(dayKey(new Date(ok.startsAt!))).toBe(dayKey(new Date(s.startsAt)));
    // Bitiş başlangıçtan önceyse ertesi güne sarkar.
    const night = changeTimes(s, '22:00', '06:00');
    expect(new Date(night.endsAt!).getTime() - new Date(night.startsAt!).getTime()).toBe(8 * 3_600_000);
    expect(changeTimes(s, '9', '17:00').error).toMatch(/SS:DD/);
    expect(changeTimes(s, '09:00', '17:00').error).toMatch(/aynı/);
    expect(changeTimes({ startsAt: at(-1, 9), endsAt: at(-1, 17) }, '10:00', '18:00').error).toMatch(/ileri/);
  });

  it('talebi bakan kişiye göre özetler', () => {
    const r = request();
    expect(requestSummary(r, 'IN')).toMatch(/^Mehmet Kaya: .* ↔ Sizin /);
    expect(requestSummary(r, 'OUT')).toMatch(/^Sizin .* ↔ Ayşe Yılmaz: /);
    expect(requestSummary(request({ type: 'HANDOVER', targetShift: null }), 'MANAGER')).toMatch(/^Mehmet Kaya → Ayşe Yılmaz · /);
    const change = request({ type: 'CHANGE', targetName: null, targetShift: null, requestedStartsAt: at(3, 10), requestedEndsAt: at(3, 18) });
    expect(requestSummary(change, 'MANAGER')).toMatch(/→ 10:00–18:00$/);
    expect(isOpen(request({ status: 'PENDING' }))).toBe(true);
    expect(isOpen(request({ status: 'DECLINED' }))).toBe(false);
  });

  it('şubeler arası durumu ve kendiliğinden kapanmayı yazar', () => {
    const r = request({ status: 'PENDING', crossBranch: true, targetBranchId: 'b2', targetBranchName: 'Bornova', awaitingBranches: [{ id: 'b1', name: 'Merkez' }, { id: 'b2', name: 'Bornova' }] });
    expect(crossBranchText(r)).toBe('Şubeler arası: Merkez ↔ Bornova · iki şubenin de onayı gerekiyor');
    expect(crossBranchText(request())).toBeNull();
    expect(expiryText({ ...r, expiresAt: at(3, 9), expiresReason: 'MANAGER_TIMEOUT' })).toMatch(/karar verilmezse kapanır\.$/);
    expect(expiryText({ ...r, status: 'EXPIRED', expiredReasonText: '72 saat içinde yönetici kararı verilmedi' })).toBe('Kendiliğinden kapandı: 72 saat içinde yönetici kararı verilmedi.');
    expect(isOpen(request({ status: 'EXPIRED' }))).toBe(false);
  });

  it('haftayı yedi güne böler', () => {
    const start = new Date(2026, 11, 14);
    const days = weekDays(start, [shift({ startsAt: new Date(2026, 11, 16, 9).toISOString() }) as never]);
    expect(days).toHaveLength(7);
    expect(days[2].shifts).toHaveLength(1);
    expect(days[0].shifts).toHaveLength(0);
  });
});

describe('Vardiyam', () => {
  it('gelen takas teklifini kabul eder', async () => {
    await seedSession();
    let body: unknown;
    const f = fakeFetch({
      'GET /me': me,
      'GET /me/access': access(STAFF),
      'GET /shifts': [shift()],
      'GET /shift-requests/mine': [request({ direction: 'IN', canRespond: true, note: 'Düğünüm var' })],
      'POST /shift-requests/r1/respond': (c) => {
        body = c.body;
        return { body: request({ status: 'PENDING' }) };
      },
    });
    await renderWithSession(<ShiftsScreen focusRequestId="r1" />, f.impl);
    expect(await screen.findByText('Size gelen teklifler')).toBeTruthy();
    expect(screen.getByText('“Düğünüm var”')).toBeTruthy();
    await fireEvent.press(screen.getByText('Kabul et'));
    await waitFor(() => expect(body).toEqual({ accept: true }));
  });

  it('kendi vardiyası için talep açtırır, açık talepte düğme yerine durum gösterir', async () => {
    await seedSession();
    const f = fakeFetch({
      'GET /me': me,
      'GET /me/access': access(STAFF),
      'GET /shifts': [shift(), shift({ id: 's3', startsAt: at(4, 9), endsAt: at(4, 17) })],
      'GET /shift-requests/mine': [
        request({ id: 'r9', type: 'CHANGE', status: 'PENDING', requesterId: 'm1', requesterName: 'Ayşe Yılmaz', shift: { id: 's3', startsAt: at(4, 9), endsAt: at(4, 17) }, targetShift: null, targetName: null, requestedStartsAt: at(4, 10), requestedEndsAt: at(4, 18), direction: 'OUT', canCancel: true }),
      ],
    });
    await renderWithSession(<ShiftsScreen />, f.impl);
    expect(await screen.findByText('Saat değişikliği talebi açık')).toBeTruthy();
    const buttons = await screen.findAllByText('Değişiklik iste');
    expect(buttons).toHaveLength(1);
    await fireEvent.press(buttons[0]);
    expect(router().push).toHaveBeenCalledWith('/vardiya-talep?vardiya=s1');
    expect(screen.getByText('Yönetici onayı bekleniyor')).toBeTruthy();
  });

  it('açık talebi geri çeker', async () => {
    await seedSession();
    let called = false;
    const f = fakeFetch({
      'GET /me': me,
      'GET /me/access': access(STAFF),
      'GET /shifts': [],
      'GET /shift-requests/mine': [request({ requesterId: 'm1', requesterName: 'Ayşe Yılmaz', targetName: 'Mehmet Kaya', direction: 'OUT', canCancel: true })],
      'POST /shift-requests/r1/cancel': () => {
        called = true;
        return { body: request({ status: 'CANCELLED' }) };
      },
    });
    await renderWithSession(<ShiftsScreen />, f.impl);
    await fireEvent.press(await screen.findByText('Geri çek'));
    await waitFor(() => expect(called).toBe(true));
  });
});

describe('değişiklik iste', () => {
  it('saat değişikliği gönderir ve Vardiyam ekranına döner', async () => {
    await seedSession();
    let body: Record<string, string> | undefined;
    const f = fakeFetch({
      'GET /me': me,
      'GET /me/access': access(STAFF),
      'GET /shifts': [shift()],
      'POST /shift-requests': (c) => {
        body = c.body as Record<string, string>;
        return { body: request({ id: 'r5', type: 'CHANGE' }) };
      },
    });
    await renderWithSession(<ShiftRequestScreen shiftId="s1" />, f.impl);
    await fireEvent.changeText(await screen.findByLabelText('Yeni başlangıç'), '11:00');
    await fireEvent.changeText(screen.getByLabelText('Yeni bitiş'), '19:00');
    await fireEvent.press(screen.getByText('Talebi gönder'));
    await waitFor(() => expect(router().replace).toHaveBeenCalledWith('/vardiya?talep=r5'));
    expect(body).toMatchObject({ shiftId: 's1', type: 'CHANGE' });
    expect(new Date(body!.startsAt).getHours()).toBe(11);
    expect(new Date(body!.endsAt).getHours()).toBe(19);
  });

  it('takas için iş arkadaşının vardiyasını seçtirir', async () => {
    await seedSession();
    let body: unknown;
    const f = fakeFetch({
      'GET /me': me,
      'GET /me/access': access(STAFF),
      'GET /shifts': [shift()],
      'GET /shift-requests/options': {
        colleagues: [{ membershipId: 'm2', fullName: 'Mehmet Kaya' }],
        shifts: [{ id: 's2', membershipId: 'm2', personName: 'Mehmet Kaya', startsAt: at(3, 9), endsAt: at(3, 17) }],
      },
      'POST /shift-requests': (c) => {
        body = c.body;
        return { body: request({ id: 'r6' }) };
      },
    });
    await renderWithSession(<ShiftRequestScreen shiftId="s1" />, f.impl);
    await fireEvent.press(await screen.findByLabelText('Takas'));
    await fireEvent.press(screen.getByText('Talebi gönder'));
    expect(await screen.findByText('Takas edeceğiniz vardiyayı seçin.')).toBeTruthy();
    await fireEvent.press(await screen.findByLabelText(/^Mehmet Kaya · /));
    await fireEvent.changeText(screen.getByLabelText('Not'), 'Teşekkürler');
    await fireEvent.press(screen.getByText('Talebi gönder'));
    await waitFor(() => expect(body).toEqual({ shiftId: 's1', type: 'SWAP', targetShiftId: 's2', note: 'Teşekkürler' }));
    expect(f.calls.some((c) => c.path === '/shift-requests/options?shiftId=s1')).toBe(true);
  });

  it('takasta başka şubenin vardiyasını şube adıyla gösterir ve iki onayı söyler', async () => {
    await seedSession();
    let body: unknown;
    const f = fakeFetch({
      'GET /me': me,
      'GET /me/access': access(STAFF),
      'GET /shifts': [shift()],
      'GET /shift-requests/options': {
        branchId: 'b1',
        branchName: 'Merkez',
        colleagues: [{ membershipId: 'm3', fullName: 'Deniz Ak', branchId: 'b2', branchName: 'Bornova', otherBranch: true }],
        shifts: [{ id: 's3', membershipId: 'm3', personName: 'Deniz Ak', startsAt: at(3, 9), endsAt: at(3, 17), branchId: 'b2', branchName: 'Bornova', otherBranch: true }],
      },
      'POST /shift-requests': (c) => {
        body = c.body;
        return { body: request({ id: 'r7' }) };
      },
    });
    await renderWithSession(<ShiftRequestScreen shiftId="s1" />, f.impl);
    await fireEvent.press(await screen.findByLabelText('Takas'));
    await fireEvent.press(await screen.findByLabelText(/^Deniz Ak · .* · Bornova$/));
    expect(screen.getByText(/iki şubenin yöneticisi de onaylamalı/)).toBeTruthy();
    await fireEvent.press(screen.getByText('Talebi gönder'));
    await waitFor(() => expect(body).toEqual({ shiftId: 's1', type: 'SWAP', targetShiftId: 's3' }));
  });

  it('başkasının vardiyası için form açmaz', async () => {
    await seedSession();
    const f = fakeFetch({ 'GET /me': me, 'GET /me/access': access(STAFF), 'GET /shifts': [shift({ membershipId: 'm2' })] });
    await renderWithSession(<ShiftRequestScreen shiftId="s1" />, f.impl);
    expect(await screen.findByText('Vardiya bulunamadı')).toBeTruthy();
  });
});

describe('yönetici: vardiya talepleri', () => {
  it('bildirimden gelinen talebi öne alır ve onaylar', async () => {
    await seedSession();
    let body: unknown;
    const f = fakeFetch({
      'GET /me': me,
      'GET /me/access': access(SHIFT_MANAGER),
      'GET /shift-requests?state=OPEN': [
        request({ id: 'r0', status: 'PENDING_PEER', requesterName: 'Zeynep Ak' }),
        request({ status: 'PENDING', canDecide: true }),
      ],
      'POST /shift-requests/r1/decide': (c) => {
        body = c.body;
        return { body: request({ status: 'APPROVED' }) };
      },
    });
    await renderWithSession(<ShiftRequestsScreen focusId="r1" />, f.impl);
    expect(await screen.findByText('Açık (1)')).toBeTruthy();
    const cards = screen.getAllByLabelText(/vardiya talebi$/);
    expect(cards[0].props.accessibilityLabel).toBe('Mehmet Kaya vardiya talebi');
    expect(screen.getByText(/henüz yanıt vermedi/)).toBeTruthy();
    await fireEvent.press(screen.getByText('Onayla'));
    await waitFor(() => expect(body).toEqual({ decision: 'APPROVED' }));
  });

  it('şubeler arası talepte bir şube onaylayınca diğerini beklediğini söyler', async () => {
    await seedSession();
    const f = fakeFetch({
      'GET /me': me,
      'GET /me/access': access(SHIFT_MANAGER),
      'GET /shift-requests?state=OPEN': [
        request({ status: 'PENDING', canDecide: false, crossBranch: true, targetBranchId: 'b2', targetBranchName: 'Bornova', awaitingBranches: [{ id: 'b2', name: 'Bornova' }] }),
      ],
    });
    await renderWithSession(<ShiftRequestsScreen />, f.impl);
    expect(await screen.findByText('Şubeler arası: Merkez ↔ Bornova · Bornova şubesinin onayı bekleniyor')).toBeTruthy();
    expect(screen.getByText('Bir şube onayladı; Bornova şubesinin onayı bekleniyor.')).toBeTruthy();
    expect(screen.queryByText('Onayla')).toBeNull();
  });

  it('uygulanamayacak talepte onayı kapatır, notla reddettirir', async () => {
    await seedSession();
    let body: unknown;
    const f = fakeFetch({
      'GET /me': me,
      'GET /me/access': access(SHIFT_MANAGER),
      'GET /shift-requests?state=OPEN': [request({ status: 'PENDING', canDecide: true, problem: 'Ayşe Yılmaz: aynı saatlerde başka bir vardiyası var.' })],
      'POST /shift-requests/r1/decide': (c) => {
        body = c.body;
        return { body: request({ status: 'REJECTED' }) };
      },
    });
    await renderWithSession(<ShiftRequestsScreen />, f.impl);
    expect(await screen.findByText(/Şu an onaylanamaz/)).toBeTruthy();
    await fireEvent.press(screen.getByText('Onayla'));
    expect(body).toBeUndefined();
    await fireEvent.press(screen.getByText('Reddet…'));
    await fireEvent.changeText(screen.getByLabelText('Ret nedeni'), ' Çakışıyor ');
    await fireEvent.press(screen.getByText('Reddet'));
    await waitFor(() => expect(body).toEqual({ decision: 'REJECTED', note: 'Çakışıyor' }));
  });

  it.each([
    ['vardiya talepleri', <ShiftRequestsScreen key="a" />],
    ['vardiya planı', <ShiftPlanScreen key="b" />],
  ])('%s ekranı personele kapalı', async (_n, ui) => {
    await seedSession();
    const f = fakeFetch({ 'GET /me': me, 'GET /me/access': access(STAFF) });
    await renderWithSession(ui, f.impl);
    expect(await screen.findByText('Bu ekran yöneticiler için')).toBeTruthy();
    expect(f.calls.map((c) => c.path).filter((p) => p !== '/me' && p !== '/me/access')).toEqual([]);
  });
});

describe('yönetici: vardiya planı', () => {
  it('şubenin haftasını gösterir, bekleyen talebe yönlendirir', async () => {
    await seedSession();
    const f = fakeFetch({
      'GET /me': me,
      'GET /me/access': access(SHIFT_MANAGER),
      'GET /me/branches?permission=SHIFT_MANAGE': [{ id: 'b1', name: 'Merkez', businessId: 'x1', businessName: 'Deneme Kafe' }],
      'GET /shifts': [shift({ startsAt: new Date().toISOString(), endsAt: new Date(Date.now() + 3_600_000).toISOString(), personName: 'Mehmet Kaya' })],
      'GET /shift-requests?state=OPEN': [request({ status: 'PENDING', canDecide: true })],
    });
    await renderWithSession(<ShiftPlanScreen />, f.impl);
    expect(await screen.findByText('Mehmet Kaya')).toBeTruthy();
    expect(screen.getByText('1 vardiya, 1 kişi')).toBeTruthy();
    expect(screen.getByText('1 vardiya talebi onayınızı bekliyor.')).toBeTruthy();
    expect(f.calls.some((c) => c.path.startsWith('/shifts?branchId=b1&from='))).toBe(true);
    await fireEvent.press(screen.getByText('Talepleri aç'));
    expect(router().push).toHaveBeenCalledWith('/vardiya-talepleri');
    await fireEvent.press(screen.getByText('Sonraki ›'));
    await waitFor(() => expect(f.calls.filter((c) => c.path.startsWith('/shifts?')).length).toBe(2));
  });

  it('ana ekranda bekleyen vardiya taleplerini sayar', async () => {
    await seedSession();
    const f = fakeFetch({
      'GET /me': me,
      'GET /me/access': access(SHIFT_MANAGER),
      'GET /notifications/unread-count': { unread: 0 },
      'GET /shift-requests?state=OPEN': [request({ status: 'PENDING', canDecide: true }), request({ id: 'r2', status: 'PENDING_PEER' })],
    });
    await renderWithSession(<HomeScreen />, f.impl);
    expect(await screen.findByLabelText('Vardiya planı, 1 bekleyen')).toBeTruthy();
  });
});

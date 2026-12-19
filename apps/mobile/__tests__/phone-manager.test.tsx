/**
 * 53. aşama: telefonda yönetici ekranları, uygulama kilidi, profil fotoğrafı
 * ve haftalık özet.
 */
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { AppState, Linking, Text } from 'react-native';

import type { AttentionItem, MyAccess } from '../src/api/types';
import { addDays, dayKey } from '../src/lib/format';
import { LockProvider, parseTimeout, pinError, shouldLock } from '../src/lib/lock';
import { attentionRoute, avatarPath, initials, liveFilter, myAvatarPath, reasonError, telUrl } from '../src/lib/manager';
import { managerTools } from '../src/lib/permissions';
import { routeForNotification } from '../src/lib/push';
import { HomeScreen } from '../src/screens/HomeScreen';
import { avatarProblem, ProfileScreen } from '../src/screens/ProfileScreen';
import { weekLabel, workedChange, WeeklySummaryScreen } from '../src/screens/WeeklySummaryScreen';
import { ApprovalsScreen, bulkText } from '../src/screens/manager/ApprovalsScreen';
import { correctionTimes, CorrectionScreen, recentDays } from '../src/screens/manager/CorrectionScreen';
import { LiveStatusScreen } from '../src/screens/manager/LiveStatusScreen';
import { ManagerHomeScreen } from '../src/screens/manager/ManagerHomeScreen';
import { NewTaskScreen, targetBody } from '../src/screens/manager/NewTaskScreen';
import { ShiftEditorScreen, shiftInput } from '../src/screens/manager/ShiftEditorScreen';
import { ShiftPlanScreen } from '../src/screens/manager/ShiftPlanScreen';
import { PersonCardScreen, StaffListScreen } from '../src/screens/manager/StaffScreens';
import { targetText, TeamTasksScreen } from '../src/screens/manager/TeamTasksScreen';
import { LockGate } from '../src/ui/LockGate';
import { access, fakeFetch, me, renderWithSession, seedSession } from '../test/helpers';

const router = () => require('expo-router').__router as { push: jest.Mock; replace: jest.Mock };
const auth = () => require('expo-local-authentication').__auth as { hardware: boolean; enrolled: boolean; success: boolean };
const store = () => require('expo-secure-store').__store as Map<string, string>;

const STAFF = { ATTENDANCE_SELF: 'OWN', TASK_VIEW: 'OWN', LEAVE_REQUEST: 'OWN', SHIFT_VIEW: 'OWN' };
const MANAGER = {
  ...STAFF,
  ATTENDANCE_VIEW: 'BRANCH',
  ATTENDANCE_MANAGE: 'BRANCH',
  SHIFT_VIEW: 'BRANCH',
  SHIFT_MANAGE: 'BRANCH',
  MEMBER_VIEW: 'BRANCH',
  LEAVE_APPROVE: 'BRANCH',
  TASK_MANAGE: 'BRANCH',
  TASK_VIEW: 'BRANCH',
  SALES_VIEW: 'BRANCH',
};
const b1 = { id: 'b1', name: 'Merkez', businessId: 'x1', businessName: 'Deneme Kafe' };

const attention = (over: Partial<AttentionItem>): AttentionItem => ({
  id: 'a1',
  kind: 'OPEN_SHIFT',
  severity: 'warning',
  branchId: 'b1',
  branchName: 'Merkez',
  at: '2026-12-13T09:00:00Z',
  link: '/panel',
  data: {},
  ...over,
});

const tabs = [
  { key: 'leaves', label: 'İzin', available: true, count: 2, bulkable: true },
  { key: 'corrections', label: 'Düzeltme', available: true, count: 1, bulkable: true },
  { key: 'open-shifts', label: 'Açık vardiya', available: true, count: 0, bulkable: false },
  { key: 'overtime', label: 'Fazla mesai', available: false, count: 0, bulkable: true },
];

describe('yardımcılar', () => {
  it('kilit süresi dolunca kilitler; kapalıyken hiç kilitlemez', () => {
    expect(shouldLock(true, 1_000, 1_000, 0)).toBe(true);
    expect(shouldLock(true, 0, 4 * 60_000, 5)).toBe(false);
    expect(shouldLock(true, 0, 5 * 60_000, 5)).toBe(true);
    expect(shouldLock(false, 0, 60 * 60_000, 5)).toBe(false);
    expect(shouldLock(true, null, 60 * 60_000, 0)).toBe(false);
    expect(parseTimeout(null)).toBe(5);
    expect(parseTimeout('15')).toBe(15);
    expect(parseTimeout('0')).toBe(0);
    expect(parseTimeout('7')).toBe(5);
    expect(pinError('12', '12')).toMatch(/4 ile 6/);
    expect(pinError('1234', '1235')).toMatch(/aynı değil/);
    expect(pinError('1234', '1234')).toBeNull();
  });

  it('canlı durum süzgeci, gerekçe, arama ve fotoğraf adresleri', () => {
    const rows = [
      { state: 'WORKING' as const, lateMinutes: 12 },
      { state: 'ON_BREAK' as const, lateMinutes: 0 },
      { state: 'NOT_ARRIVED' as const, lateMinutes: 20 },
      { state: 'DONE' as const, lateMinutes: 0 },
    ];
    expect(liveFilter(rows, 'INSIDE')).toHaveLength(2);
    expect(liveFilter(rows, 'MISSING').map((r) => r.state)).toEqual(['NOT_ARRIVED']);
    expect(liveFilter(rows, 'ALL')).toHaveLength(4);
    expect(reasonError(' a ')).toMatch(/gerekçe/i);
    expect(reasonError('Unuttu')).toBeNull();
    expect(telUrl('+90 (532) 111 22 33')).toBe('tel:+905321112233');
    expect(avatarPath('m1', null)).toBeNull();
    expect(avatarPath('m1', '2026-12-13T10:00:00Z')).toBe('/members/m1/avatar?v=2026-12-13T10%3A00%3A00Z');
    expect(myAvatarPath('x')).toBe('/me/avatar?v=x');
    expect(initials('ayşe nur yılmaz')).toBe('AY');
  });

  it('dikkat isteyen satırı ilgili ekrana gider', () => {
    expect(attentionRoute(attention({ kind: 'OPEN_SHIFT' }))).toBe('/onaylar?sekme=open-shifts');
    expect(attentionRoute(attention({ kind: 'MISSING_CLOCK_OUT' }))).toBe('/duzeltme');
    expect(attentionRoute(attention({ kind: 'SALES_BEHIND' }))).toBe('/satis?sube=b1');
    expect(attentionRoute(attention({ kind: 'BILINMEYEN' }))).toBeNull();
  });

  it('yeni bildirimler telefondaki ekranları açar', () => {
    expect(routeForNotification('WEEKLY_SUMMARY_READY')).toBe('/haftalik-ozet');
    expect(routeForNotification('ATTENDANCE_CORRECTION_REQUESTED')).toBe('/onaylar?sekme=corrections');
    expect(routeForNotification('OVERTIME_DECLARED')).toBe('/onaylar?sekme=overtime');
    expect(routeForNotification('OPREQ_CREATED')).toBe('/onaylar?sekme=operational');
    expect(routeForNotification('ATTENDANCE_LATE_ARRIVAL_TEAM')).toBe('/durum');
    expect(routeForNotification('ATTENDANCE_CLOCKOUT_FORGOTTEN_TEAM')).toBe('/duzeltme');
  });

  it('yönetim menüsü izne göre yeni ekranları gösterir', () => {
    expect(managerTools(access(STAFF) as unknown as MyAccess)).toEqual([]);
    expect(managerTools(access(MANAGER) as unknown as MyAccess).map((t) => t.to)).toEqual(
      expect.arrayContaining(['/durum', '/duzeltme', '/personel', '/vardiya-plani']),
    );
  });

  it('vardiya ve düzeltme saatleri gece yarısını geçebilir, ileri tarih olmaz', () => {
    const s = shiftInput('2026-12-14', '22:00', '06:00');
    expect(new Date(s.endsAt!).getTime() - new Date(s.startsAt!).getTime()).toBe(8 * 3600_000);
    expect(shiftInput('2026-12-14', '9', '17:00').error).toMatch(/SS:DD/);
    const now = new Date(2026, 11, 13, 12, 0);
    expect(correctionTimes('2026-12-12', '22:00', '02:00', now).clockOutAt).toBe(new Date(2026, 11, 13, 2, 0).toISOString());
    expect(correctionTimes('2026-12-13', '13:00', '', now).error).toMatch(/ileride/);
    expect(correctionTimes('2026-12-13', '09:00', '', now)).toEqual({ clockInAt: new Date(2026, 11, 13, 9, 0).toISOString(), clockOutAt: null });
  });

  it('görev hedefi, haftalık özet ve fotoğraf kontrolleri', () => {
    expect(targetBody('PERSON', [], []).error).toMatch(/kişi/);
    expect(targetBody('ROLE', [], ['r1']).body).toEqual({ targetKind: 'ROLE', roles: [{ roleId: 'r1' }] });
    expect(targetBody('TEAM', ['m1'], []).body).toEqual({ targetKind: 'TEAM' });
    expect(targetText({ targetKind: 'ROLE', roleNames: ['Kasiyer', 'Barista'], assigneeName: null })).toBe('Rol: Kasiyer, Barista');
    expect(weekLabel('2026-12-14', '2026-12-14')).toBe('Bu hafta');
    expect(weekLabel('2026-12-07', '2026-12-14')).toBe('Geçen hafta');
    expect(weekLabel('2026-11-30', '2026-12-14')).toMatch(/30 Kas/);
    expect(workedChange(600, 450)).toBe('Önceki haftaya göre +2 sa 30 dk');
    expect(workedChange(400, 400)).toBe('Önceki haftayla aynı');
    expect(workedChange(400, null)).toBeNull();
    expect(avatarProblem({ fileSize: 3 * 1024 * 1024, mimeType: 'image/jpeg' })).toMatch(/2 MB/);
    expect(avatarProblem({ fileSize: 1000, mimeType: 'image/heic' })).toMatch(/JPEG/);
    expect(avatarProblem({ fileSize: 1000, mimeType: 'image/png' })).toBeNull();
    expect(bulkText({ tab: 'leaves', decision: 'APPROVED', done: 2, failed: 1, results: [{ id: 'x', ok: false, message: 'Çakışma' }] })).toMatch(/2/);
  });
});

describe('Durum ekranı', () => {
  const home = {
    asOf: '2026-12-13T10:00:00Z',
    day: '2026-12-13',
    timeZone: 'Europe/Istanbul',
    branchId: null,
    branches: [b1],
    sales: { net: 1234500, receipts: 40, avgBasket: 30862, previousDaySameTime: 1000000, lastWeekSameTime: null, lastSaleAt: '2026-12-13T09:58:00Z', target: null },
    presence: { inside: 4, onBreak: 1, late: 2, notArrived: 1, absent: 0, planned: 7 },
    attention: { items: [attention({ id: 'a1', kind: 'MISSING_CLOCK_OUT', data: { personName: 'Mehmet Kaya', count: 1 } })], total: 1 },
    approvals: { total: 3, tabs },
    tasks: { total: 5, done: 3, open: 2, overdue: 1 },
  };

  it('ciro, içeride olanlar ve beni bekleyenler; dokununca ilgili ekran', async () => {
    await seedSession();
    const f = fakeFetch({ 'GET /me': me, 'GET /me/access': access(MANAGER), 'GET /overview/mobile/home': home });
    await renderWithSession(<ManagerHomeScreen />, f.impl);
    expect(await screen.findByLabelText('İçeride: 4')).toBeTruthy();
    expect(screen.getByLabelText('Geç kalan: 2')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('İzin, 2 bekleyen'));
    expect(router().push).toHaveBeenCalledWith('/onaylar?sekme=leaves');
    await fireEvent.press(screen.getByLabelText('Geç kalan: 2'));
    expect(router().push).toHaveBeenCalledWith('/durum?filtre=LATE');
  });

  it('personele açılmaz ve sunucuya istek atmaz', async () => {
    await seedSession();
    const f = fakeFetch({ 'GET /me': me, 'GET /me/access': access(STAFF) });
    await renderWithSession(<ManagerHomeScreen />, f.impl);
    expect(await screen.findByText('Bu ekran yöneticiler için')).toBeTruthy();
    expect(f.calls.some((c) => c.path.startsWith('/overview'))).toBe(false);
  });

  it('ana ekranda yöneticiye Durum girişi ve bekleyen sayısı', async () => {
    await seedSession();
    const f = fakeFetch({
      'GET /me': me,
      'GET /me/access': access(MANAGER),
      'GET /notifications/unread-count': { unread: 0 },
      'GET /approvals/summary': { total: 3, tabs },
    });
    await renderWithSession(<HomeScreen />, f.impl);
    await fireEvent.press(await screen.findByLabelText('Durum, 3 onay bekliyor'));
    expect(router().push).toHaveBeenCalledWith('/yonetici');
    await fireEvent.press(screen.getByLabelText('Haftalık özetim'));
    expect(router().push).toHaveBeenCalledWith('/haftalik-ozet');
  });
});

describe('canlı durum', () => {
  const row = (over: object) => ({
    key: 'k1',
    membershipId: 'm2',
    personName: 'Mehmet Kaya',
    roleName: 'Personel',
    branchId: 'b1',
    branchName: 'Merkez',
    state: 'NOT_ARRIVED',
    shiftId: 's1',
    startsAt: '2026-12-13T06:00:00Z',
    endsAt: '2026-12-13T14:00:00Z',
    firstClockIn: null,
    lastClockOut: null,
    lateMinutes: 25,
    unplanned: false,
    phone: '+90 532 111 22 33',
    avatarUpdatedAt: null,
    ...over,
  });

  it('kişiyi arar, kartını açar ve süzer', async () => {
    await seedSession();
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    const f = fakeFetch({
      'GET /me': me,
      'GET /me/access': access(MANAGER),
      'GET /overview/mobile/status': {
        asOf: '2026-12-13T10:00:00Z',
        day: '2026-12-13',
        timeZone: 'Europe/Istanbul',
        branchId: null,
        branches: [b1],
        statusKnown: true,
        visible: true,
        rows: [row({}), row({ key: 'k2', membershipId: 'm3', personName: 'Zeynep Ak', state: 'WORKING', lateMinutes: 0, phone: null })],
      },
    });
    await renderWithSession(<LiveStatusScreen />, f.impl);
    await fireEvent.press(await screen.findByLabelText('Mehmet Kaya kişisini ara'));
    expect(open).toHaveBeenCalledWith('tel:+905321112233');
    expect(screen.queryByLabelText('Zeynep Ak kişisini ara')).toBeNull();
    await fireEvent.press(screen.getByLabelText(/^Zeynep Ak, /));
    expect(router().push).toHaveBeenCalledWith('/kisi?id=m3');
    open.mockRestore();
  });
});

describe('birleşik onay kutusu', () => {
  const item = (over: object) => ({
    id: 'l1',
    tab: 'leaves',
    kind: 'LEAVE',
    kindLabel: 'Yıllık izin',
    membershipId: 'm2',
    personName: 'Mehmet Kaya',
    branchName: 'Merkez',
    detail: '3 gün',
    startsAt: null,
    endsAt: null,
    date: '2026-12-20',
    endDate: '2026-12-22',
    minutes: null,
    note: null,
    warning: null,
    createdAt: '2026-12-12T10:00:00Z',
    expiresAt: null,
    canDecide: true,
    bulkable: true,
    link: '/panel/onaylar',
    openShiftId: null,
    ...over,
  });

  it('tek kaydı onaylar; ret gerekçe ister; toplu onay gönderir', async () => {
    await seedSession();
    const posts: { path: string; body: unknown }[] = [];
    const f = fakeFetch({
      'GET /me': me,
      'GET /me/access': access(MANAGER),
      'GET /approvals/summary': { total: 3, tabs },
      'GET /approvals': { items: [item({}), item({ id: 'l2', personName: 'Zeynep Ak' })], count: 2 },
      'POST /approvals/decide': (c) => {
        posts.push({ path: c.path, body: c.body });
        return { body: { ok: true } };
      },
      'POST /approvals/bulk': (c) => {
        posts.push({ path: c.path, body: c.body });
        return { body: { tab: 'leaves', decision: 'APPROVED', done: 2, failed: 0, results: [] } };
      },
    });
    await renderWithSession(<ApprovalsScreen initialTab="leaves" />, f.impl);
    await screen.findByLabelText('Mehmet Kaya, Yıllık izin');
    expect(f.calls.some((c) => c.path === '/approvals?tab=leaves')).toBe(true);

    await fireEvent.press(screen.getAllByText('Reddet')[0]);
    await fireEvent.press(screen.getByText('Reddi gönder'));
    expect(posts).toHaveLength(0);
    await fireEvent.changeText(screen.getByLabelText('Ret gerekçesi'), 'Yoğun hafta');
    await fireEvent.press(screen.getByText('Reddi gönder'));
    await waitFor(() => expect(posts[0]).toEqual({ path: '/approvals/decide', body: { tab: 'leaves', id: 'l1', decision: 'REJECTED', note: 'Yoğun hafta' } }));

    await fireEvent.press(screen.getByText('Hepsini seç'));
    await fireEvent.press(screen.getByText('Seçilenleri onayla (2)'));
    await waitFor(() => expect(posts[1]).toEqual({ path: '/approvals/bulk', body: { tab: 'leaves', ids: ['l1', 'l2'], decision: 'APPROVED' } }));
  });
});

describe('mesai düzeltme', () => {
  it('birden çok şubede eksik kaydı ilk şubeye yazmaz', async () => {
    await seedSession();
    const post = jest.fn(() => ({ body: {} }));
    const f = fakeFetch({
      'GET /me': me,
      'GET /me/access': access(MANAGER),
      'GET /me/branches': [b1, { ...b1, id: 'b2', name: 'Alsancak' }],
      'GET /personnel/people/m2': { person: { allBranches: true, user: { fullName: 'Mehmet Kaya' } } },
      'GET /attendance': [],
      'POST /attendance': post,
    });
    await renderWithSession(<CorrectionScreen day={recentDays()[1].key} membershipId="m2" />, f.impl);
    await fireEvent.press(await screen.findByText('+ Eksik kaydı ekle'));
    await fireEvent.changeText(screen.getByLabelText('Gerekçe (zorunlu)'), 'Giriş unutuldu');
    await fireEvent.press(screen.getByText('Kaydı ekle'));
    expect(await screen.findByText('Şube seçin.')).toBeTruthy();
    expect(post).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByText(/Alsancak/));
    await fireEvent.press(screen.getByText('Kaydı ekle'));
    await waitFor(() => expect(post).toHaveBeenCalledWith(expect.objectContaining({ body: expect.objectContaining({ branchId: 'b2' }) })));
  });

  it('kaydı gerekçeyle düzeltir; gerekçesiz göndermez', async () => {
    await seedSession();
    const day = recentDays()[1].key;
    const [y, m, d] = day.split('-').map(Number);
    let patched: unknown;
    const f = fakeFetch({
      'GET /me': me,
      'GET /me/access': access(MANAGER),
      'GET /me/branches': [b1],
      'GET /attendance': [
        {
          id: 'r1',
          branchId: 'b1',
          branchName: 'Merkez',
          membershipId: 'm2',
          personName: 'Mehmet Kaya',
          clockInAt: new Date(y, m - 1, d, 9, 0).toISOString(),
          clockOutAt: null,
          note: null,
          edited: false,
        },
      ],
      'PATCH /attendance/r1': (c) => {
        patched = c.body;
        return { body: {} };
      },
    });
    await renderWithSession(<CorrectionScreen day={day} />, f.impl);
    await screen.findByLabelText('Mehmet Kaya kaydı');
    await fireEvent.press(screen.getByText('Düzelt'));
    await fireEvent.changeText(screen.getByLabelText('Çıkış'), '17:30');
    await fireEvent.press(screen.getByText('Kaydet'));
    expect(await screen.findByText('Gerekçe en az 3 karakter olmalı.')).toBeTruthy();
    expect(patched).toBeUndefined();
    await fireEvent.changeText(screen.getByLabelText('Gerekçe (zorunlu)'), 'Çıkış yapmayı unuttu');
    await fireEvent.press(screen.getByText('Kaydet'));
    await waitFor(() =>
      expect(patched).toEqual({
        clockInAt: new Date(y, m - 1, d, 9, 0).toISOString(),
        clockOutAt: new Date(y, m - 1, d, 17, 30).toISOString(),
        reason: 'Çıkış yapmayı unuttu',
      }),
    );
    expect(await screen.findByText('Kayıt düzeltildi.')).toBeTruthy();
  });
});

describe('vardiya yazma', () => {
  const day = dayKey(addDays(new Date(), 1));
  const base = {
    'GET /me': me,
    'GET /me/access': access(MANAGER),
    'GET /me/branches': [b1],
    'GET /branches/b1/staff': [{ membershipId: 'm2', fullName: 'Mehmet Kaya', roleName: 'Personel' }],
  };

  it('uyarı varsa önce gösterir, onaylanınca uyarılara rağmen yazar', async () => {
    await seedSession();
    let created: Record<string, unknown> | undefined;
    const f = fakeFetch({
      ...base,
      'POST /shifts/check': {
        ok: false,
        blocked: false,
        needsConfirmation: true,
        issues: [{ kind: 'AVAILABILITY', severity: 'WARN', message: 'Mehmet bu saatte müsait değil.' }],
        weekMinutes: 2400,
      },
      'POST /shifts': (c) => {
        created = c.body as Record<string, unknown>;
        return { status: 201, body: { id: 's9' } };
      },
    });
    await renderWithSession(<ShiftEditorScreen branchId="b1" membershipId="m2" day={day} />, f.impl);
    await fireEvent.press(await screen.findByText('Vardiyayı yaz'));
    expect(await screen.findByText(/müsait değil/)).toBeTruthy();
    expect(created).toBeUndefined();
    await fireEvent.press(screen.getByText('Uyarılara rağmen kaydet'));
    await waitFor(() => expect(created).toMatchObject({ branchId: 'b1', membershipId: 'm2', allowWarnings: true, allowUnavailable: true }));
    await waitFor(() => expect(router().replace).toHaveBeenCalledWith('/vardiya-plani?sube=b1'));
  });

  it('çakışma varsa yazmaz', async () => {
    await seedSession();
    const f = fakeFetch({
      ...base,
      'POST /shifts/check': { ok: false, blocked: true, needsConfirmation: false, issues: [{ kind: 'OVERLAP', severity: 'BLOCK', message: 'Aynı saatte başka vardiyası var.' }] },
    });
    await renderWithSession(<ShiftEditorScreen branchId="b1" membershipId="m2" day={day} />, f.impl);
    await fireEvent.press(await screen.findByText('Vardiyayı yaz'));
    expect(await screen.findByText(/başka vardiyası var/)).toBeTruthy();
    expect(f.calls.some((c) => c.method === 'POST' && c.path === '/shifts')).toBe(false);
  });

  it('uyarı yoksa doğrudan yazar; vardiya planında ekle ve düzenle', async () => {
    await seedSession();
    const f = fakeFetch({ ...base, 'POST /shifts/check': { ok: true, blocked: false, needsConfirmation: false, issues: [] }, 'POST /shifts': { id: 's9' } });
    await renderWithSession(<ShiftEditorScreen branchId="b1" membershipId="m2" day={day} />, f.impl);
    await fireEvent.press(await screen.findByText('Vardiyayı yaz'));
    await waitFor(() => expect(f.calls.some((c) => c.method === 'POST' && c.path === '/shifts')).toBe(true));
  });

  it('planda "Vardiya ekle" yazma ekranını açar', async () => {
    await seedSession();
    const f = fakeFetch({ ...base, 'GET /shifts': [], 'GET /shift-requests': [] });
    await renderWithSession(<ShiftPlanScreen />, f.impl);
    await fireEvent.press(await screen.findByText('Vardiya ekle'));
    expect(router().push).toHaveBeenCalledWith('/vardiya-duzenle?sube=b1');
  });
});

describe('personel listesi ve kişi kartı', () => {
  const person = {
    id: 'm2',
    status: 'ACTIVE',
    state: 'ACTIVE',
    self: false,
    user: { id: 'u2', fullName: 'Mehmet Kaya', email: 'mehmet@example.com', phone: '+905321112233', avatarUpdatedAt: null },
    role: { id: 'r1', name: 'Personel', isOwner: false },
    allBranches: false,
    branches: [{ id: 'b1', name: 'Merkez', businessName: 'Deneme Kafe' }],
    hiredOn: null,
  };

  const routes = () =>
    fakeFetch({
      'GET /me': me,
      'GET /me/access': access(MANAGER),
      'GET /personnel/people': { counts: { ACTIVE: 1 }, people: [person] },
      'GET /personnel/people/m2': { person: { ...person, leftOn: null } },
      'GET /personnel/people/m2/overview': {
        timeZone: 'Europe/Istanbul',
        today: '2026-12-13',
        week: { from: '2026-12-07', to: '2026-12-13', days: [], plannedMinutes: 600, workedMinutes: 480, breakMinutes: 30 },
        tasks: { open: 2, overdue: 1 },
        leaves: { pending: 0, upcoming: [] },
      },
    });

  it('listeden kişi kartını açar', async () => {
    await seedSession();
    await renderWithSession(<StaffListScreen />, routes().impl);
    await fireEvent.press(await screen.findByLabelText('Mehmet Kaya'));
    expect(router().push).toHaveBeenCalledWith('/kisi?id=m2');
  });

  it('karttan düzeltme ve vardiya yazmaya gider', async () => {
    await seedSession();
    await renderWithSession(<PersonCardScreen id="m2" />, routes().impl);
    await fireEvent.press(await screen.findByText('Mesaisini düzelt'));
    expect(router().push).toHaveBeenCalledWith('/duzeltme?kisi=m2');
    await fireEvent.press(screen.getByText('Vardiya yaz'));
    expect(router().push).toHaveBeenCalledWith('/vardiya-duzenle?kisi=m2');
  });
});

describe('görevler (43. aşamadan kalanlar)', () => {
  it('role görev verir; acil ve açıklama zorunlu işaretlenir', async () => {
    await seedSession();
    let body: unknown;
    const f = fakeFetch({
      'GET /me': me,
      'GET /me/access': access(MANAGER),
      'GET /me/branches': [b1],
      'GET /branches/b1/staff': [],
      'GET /tasks/roles': [{ id: 'r9', name: 'Kasiyer' }],
      'POST /tasks': (c) => {
        body = c.body;
        return { body: {} };
      },
    });
    await renderWithSession(<NewTaskScreen />, f.impl);
    await fireEvent.changeText(await screen.findByLabelText('Görev'), 'Kasa kontrolü');
    await fireEvent.press(screen.getByLabelText('Roller'));
    await fireEvent.press(await screen.findByLabelText('Kasiyer'));
    await fireEvent.press(screen.getByLabelText('Zorunlu'));
    await fireEvent.press(screen.getByLabelText('Acil'));
    await fireEvent.press(screen.getByText('Görevi ver'));
    await waitFor(() =>
      expect(body).toEqual({ branchId: 'b1', title: 'Kasa kontrolü', targetKind: 'ROLE', roles: [{ roleId: 'r9' }], noteRequired: true, urgent: true }),
    );
  });

  it('tamamlanan görevi puanlar', async () => {
    await seedSession();
    let review: unknown;
    const task = {
      id: 't1',
      branchId: 'b1',
      branchName: 'Merkez',
      assigneeId: 'm2',
      assigneeName: 'Mehmet Kaya',
      title: 'Vitrin',
      description: null,
      checklist: [],
      dueAt: null,
      status: 'DONE',
      completedAt: '2026-12-13T09:00:00Z',
      completedByName: 'Mehmet Kaya',
      createdAt: '2026-12-12T09:00:00Z',
      canManage: true,
      canComplete: false,
      photoRequired: false,
      photos: [],
      recurrenceId: null,
      occurrenceDate: null,
      recurrenceLabel: null,
      completionNote: 'Camlar da silindi',
    };
    const f = fakeFetch({
      'GET /me': me,
      'GET /me/access': access(MANAGER),
      'GET /me/branches': [b1],
      'GET /tasks/review-queue': { summary: { pending: 1, late: 0, reviewed7: 0, averageRating30: null, lateAfterHours: 24 }, tasks: [task] },
      'POST /tasks/t1/review': (c) => {
        review = c.body;
        return { body: task };
      },
    });
    await renderWithSession(<TeamTasksScreen initialStatus="REVIEW" />, f.impl);
    expect(await screen.findByText('Not: Camlar da silindi')).toBeTruthy();
    await fireEvent.press(screen.getByText('Değerlendir'));
    expect(await screen.findByText(/puan seçin/)).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('4'));
    await fireEvent.changeText(screen.getByLabelText('Yorum (isteğe bağlı)'), 'Güzel');
    await fireEvent.press(screen.getByText('Değerlendir'));
    await waitFor(() => expect(review).toEqual({ rating: 4, comment: 'Güzel' }));
  });
});

describe('uygulama kilidi', () => {
  function renderLocked(fetchImpl: typeof fetch) {
    return renderWithSession(
      <LockProvider>
        <LockGate>
          <Text>Uygulama içeriği</Text>
        </LockGate>
      </LockProvider>,
      fetchImpl,
    );
  }

  it('açılışta biyometrik doğrulamayla açılır', async () => {
    await seedSession();
    store().set('ik.lock.enabled', '1');
    const f = fakeFetch({ 'GET /me': me });
    await renderLocked(f.impl);
    await waitFor(() => expect(screen.queryByText('Uygulama kilitli')).toBeNull());
    expect(require('expo-local-authentication').authenticateAsync).toHaveBeenCalled();
  });

  it('arka plandan dönünce süre dolmuşsa yeniden kilitler', async () => {
    await seedSession();
    store().set('ik.lock.enabled', '1');
    store().set('ik.lock.timeout', '0');
    const handlers: ((s: string) => void)[] = [];
    const original = AppState.addEventListener;
    AppState.addEventListener = ((_: string, h: (s: string) => void) => {
      handlers.push(h);
      return { remove: jest.fn() };
    }) as never;
    try {
      const f = fakeFetch({ 'GET /me': me });
      await renderLocked(f.impl);
      await waitFor(() => expect(screen.queryByText('Uygulama kilitli')).toBeNull());
      auth().success = false;
      await act(async () => {
        handlers.forEach((h) => h('background'));
        handlers.forEach((h) => h('active'));
      });
      expect(await screen.findByText('Uygulama kilitli')).toBeTruthy();
    } finally {
      AppState.addEventListener = original;
    }
  });

  it('PIN ile açılır; 5 yanlış PIN oturumu kapatır', async () => {
    await seedSession();
    auth().hardware = false;
    store().set('ik.lock.enabled', '1');
    store().set('ik.lock.pin', '2468');
    const f = fakeFetch({ 'GET /me': me, 'DELETE /push/devices': {} });
    await renderLocked(f.impl);
    expect(await screen.findByText('Uygulama kilitli')).toBeTruthy();
    for (let i = 0; i < 4; i++) {
      await fireEvent.changeText(screen.getByLabelText('PIN'), '1111');
      await fireEvent.press(screen.getByText('PIN ile aç'));
      await screen.findByText(new RegExp(`${4 - i} deneme`));
    }
    await fireEvent.changeText(screen.getByLabelText('PIN'), '2468');
    await fireEvent.press(screen.getByText('PIN ile aç'));
    await waitFor(() => expect(screen.queryByText('Uygulama kilitli')).toBeNull());
  });

  it('beşinci yanlış PIN çıkış yaptırır ve kilit ayarlarını siler', async () => {
    await seedSession();
    auth().hardware = false;
    store().set('ik.lock.enabled', '1');
    store().set('ik.lock.pin', '2468');
    const f = fakeFetch({ 'GET /me': me });
    await renderLocked(f.impl);
    expect(await screen.findByText('Uygulama kilitli')).toBeTruthy();
    for (let i = 0; i < 5; i++) {
      await fireEvent.changeText(screen.getByLabelText('PIN'), '1111');
      await fireEvent.press(screen.getByText('PIN ile aç'));
    }
    await waitFor(() => expect(store().has('ik.token')).toBe(false));
    expect(store().has('ik.lock.enabled')).toBe(false);
    expect(store().has('ik.lock.pin')).toBe(false);
  });
});

describe('profilim', () => {
  function renderProfile(fetchImpl: typeof fetch) {
    return renderWithSession(
      <LockProvider>
        <ProfileScreen />
      </LockProvider>,
      fetchImpl,
    );
  }

  it('fotoğrafı seçip hesap seçmeden yükler, sonra kaldırır', async () => {
    await seedSession();
    require('expo-image-picker').__picker.result = { canceled: false, assets: [{ uri: 'file:///a.jpg', mimeType: 'image/jpeg', fileSize: 120_000 }] };
    const f = fakeFetch({
      'GET /me': me,
      'POST /me/avatar': { hasAvatar: true, avatarUpdatedAt: '2026-12-13T10:00:00Z' },
      'DELETE /me/avatar': { hasAvatar: false, avatarUpdatedAt: null },
    });
    await renderProfile(f.impl);
    await fireEvent.press(await screen.findByText('Fotoğraf seç'));
    expect(await screen.findByText('Fotoğrafı kaldır')).toBeTruthy();
    const up = f.calls.find((c) => c.method === 'POST' && c.path === '/me/avatar')!;
    expect(up.headers['X-Account-Id']).toBeUndefined();
    expect(require('expo-image-picker').launchImageLibraryAsync).toHaveBeenCalledWith(expect.objectContaining({ allowsEditing: true, aspect: [1, 1] }));
    await fireEvent.press(screen.getByText('Fotoğrafı kaldır'));
    // Kaldırma onay ister; onaysız istek gitmez.
    expect(f.calls.some((c) => c.method === 'DELETE')).toBe(false);
    await fireEvent.press(await screen.findByText('Evet, fotoğrafı kaldır'));
    expect(await screen.findByText('Fotoğraf seç')).toBeTruthy();
    expect(f.calls.filter((c) => c.method === 'DELETE' && c.path === '/me/avatar')).toHaveLength(1);
  });

  it('2 MB üstü fotoğrafı göndermez', async () => {
    await seedSession();
    require('expo-image-picker').__picker.result = { canceled: false, assets: [{ uri: 'file:///b.jpg', mimeType: 'image/jpeg', fileSize: 5 * 1024 * 1024 }] };
    const f = fakeFetch({ 'GET /me': me });
    await renderProfile(f.impl);
    await fireEvent.press(await screen.findByText('Fotoğraf seç'));
    expect(await screen.findByText('Fotoğraf en fazla 2 MB olabilir. Daha küçük bir fotoğraf seçin.')).toBeTruthy();
    expect(f.calls.some((c) => c.path === '/me/avatar')).toBe(false);
  });

  it('biyometrik doğrulamayla kilidi açar ve süreyi değiştirir', async () => {
    await seedSession();
    const f = fakeFetch({ 'GET /me': me });
    await renderProfile(f.impl);
    await waitFor(() => expect(screen.getByText('Kilidi aç')).toBeTruthy());
    await fireEvent.press(screen.getByText('Kilidi aç'));
    await waitFor(() => expect(store().get('ik.lock.enabled')).toBe('1'));
    await fireEvent.press(await screen.findByLabelText('15 dakika'));
    await waitFor(() => expect(store().get('ik.lock.timeout')).toBe('15'));
  });

  it('biyometrik yoksa PIN belirletir', async () => {
    await seedSession();
    auth().hardware = false;
    const f = fakeFetch({ 'GET /me': me });
    await renderProfile(f.impl);
    await new Promise((r) => setTimeout(r, 0));
    await fireEvent.press(await screen.findByText('Kilidi aç'));
    await fireEvent.changeText(await screen.findByLabelText('PIN'), '1234');
    await fireEvent.changeText(screen.getByLabelText('PIN (tekrar)'), '1243');
    await fireEvent.press(screen.getByText("PIN'i kaydet ve kilidi aç"));
    expect(await screen.findByText('İki PIN aynı değil.')).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText('PIN (tekrar)'), '1234');
    await fireEvent.press(screen.getByText("PIN'i kaydet ve kilidi aç"));
    await waitFor(() => expect(store().get('ik.lock.pin')).toBe('1234'));
    expect(store().get('ik.lock.enabled')).toBe('1');
  });
});

describe('haftalık özetim', () => {
  const summary = {
    weekStart: '2026-12-07',
    weekEnd: '2026-12-13',
    timeZone: 'Europe/Istanbul',
    complete: true,
    currentWeek: '2026-12-14',
    weeks: ['2026-12-14', '2026-12-07', '2026-11-30'],
    shifts: { count: 5, plannedMinutes: 2400 },
    attendance: {
      workedMinutes: 2310,
      daysWorked: 5,
      records: 5,
      missingClockOut: 0,
      lateCount: 1,
      lateMinutes: 12,
      earlyLeaveCount: 0,
      absentCount: 0,
      onLeaveCount: 0,
      onTimeCount: 4,
      breakMinutes: 150,
      breakCount: 5,
      longBreaks: 0,
    },
    previous: { workedMinutes: 2400, lateCount: 0 },
    tasks: { assigned: 6, completed: 5, onTime: 5, overdueOpen: 0, completionRate: 83, completedByMe: 4, averageRating: 4.5, ratedCount: 2 },
    days: Array.from({ length: 7 }, (_, i) => ({ date: `2026-12-${String(7 + i).padStart(2, '0')}`, plannedMinutes: i < 5 ? 480 : 0, workedMinutes: i < 5 ? 462 : 0, late: i === 1, absent: false, onLeave: false })),
    bonus: null,
    hasActivity: true,
  };

  it('geçen haftayı gösterir, başka hafta seçilebilir', async () => {
    await seedSession();
    const f = fakeFetch({ 'GET /me': me, 'GET /me/access': access(STAFF), 'GET /me/weekly-summary': summary });
    await renderWithSession(<WeeklySummaryScreen />, f.impl);
    expect(await screen.findByLabelText('Çalışılan süre: 38 sa 30 dk')).toBeTruthy();
    expect(screen.getByLabelText('Tamamladığım: 4')).toBeTruthy();
    expect(screen.getByText('Önceki haftaya göre -1 sa 30 dk')).toBeTruthy();
    expect(f.calls.some((c) => c.path === '/me/weekly-summary')).toBe(true);
    await fireEvent.press(screen.getByLabelText('Bu hafta'));
    await waitFor(() => expect(f.calls.some((c) => c.path === '/me/weekly-summary?week=2026-12-14')).toBe(true));
  });
});

import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import * as Location from 'expo-location';

import { AttendanceScreen } from '../src/screens/AttendanceScreen';
import { HomeScreen } from '../src/screens/HomeScreen';
import { LeaveScreen } from '../src/screens/LeaveScreen';
import { LoginScreen } from '../src/screens/LoginScreen';
import { NotificationSettingsScreen, quietError } from '../src/screens/NotificationSettingsScreen';
import { NotificationsScreen } from '../src/screens/NotificationsScreen';
import { TasksScreen } from '../src/screens/TasksScreen';
import { access, account, fakeFetch, me, renderWithSession, seedSession, user } from '../test/helpers';

const router = () => require('expo-router').__router as { push: jest.Mock; replace: jest.Mock };

const branch = { id: 'b1', name: 'Merkez', businessName: 'Deneme Kafe', requiresLocation: true, radiusM: 150 };
const attendance = (over: object = {}) => ({ open: null, branches: [branch], recent: [], upcomingShifts: [], ...over });

describe('giriş ekranı', () => {
  it('e-posta ve parolayla giriş yapar, jetonu saklar', async () => {
    const f = fakeFetch({ 'POST /auth/login': { accessToken: 'yeni', user, accounts: [account] } });
    await renderWithSession(<LoginScreen />, f.impl);
    await fireEvent.changeText(screen.getByLabelText('E-posta'), ' Ayse@Example.com ');
    await fireEvent.changeText(screen.getByLabelText('Parola'), 'gizli-parola');
    await fireEvent.press(screen.getByText('Giriş yap'));
    await waitFor(() => expect(router().replace).toHaveBeenCalledWith('/'));
    expect(f.calls[0].body).toEqual({ email: 'ayse@example.com', password: 'gizli-parola' });
    const store = require('expo-secure-store').__store as Map<string, string>;
    expect(store.get('ik.token')).toBe('yeni');
    expect(store.get('ik.account')).toBe('acc-1');
  });

  it('hatalı parolada sunucunun mesajını gösterir', async () => {
    const f = fakeFetch({ 'POST /auth/login': () => ({ status: 401, body: { message: 'E-posta veya parola hatalı.' } }) });
    await renderWithSession(<LoginScreen />, f.impl);
    await fireEvent.changeText(screen.getByLabelText('E-posta'), 'ayse@example.com');
    await fireEvent.changeText(screen.getByLabelText('Parola'), 'yanlis');
    await fireEvent.press(screen.getByText('Giriş yap'));
    expect(await screen.findByText('E-posta veya parola hatalı.')).toBeTruthy();
    expect(router().replace).not.toHaveBeenCalled();
  });
});

describe('ana ekran', () => {
  it('yalnız rolün izin verdiği kartları ve okunmamış bildirim sayısını gösterir', async () => {
    await seedSession();
    const f = fakeFetch({
      'GET /me': me,
      'GET /me/access': access({ ATTENDANCE_SELF: 'OWN', TASK_VIEW: 'OWN' }),
      'GET /notifications/unread-count': { unread: 3 },
    });
    await renderWithSession(<HomeScreen />, f.impl);
    expect(await screen.findByText('Giriş - çıkış')).toBeTruthy();
    expect(screen.getByText('Görevlerim')).toBeTruthy();
    expect(screen.queryByText('İzin talebi')).toBeNull();
    expect(screen.queryByText('Vardiyam')).toBeNull();
    expect(await screen.findByLabelText(/3 okunmamış/)).toBeTruthy();
    await fireEvent.press(screen.getByText('Görevlerim'));
    expect(router().push).toHaveBeenCalledWith('/gorevler');
  });
});

describe('giriş-çıkış', () => {
  it('konumla birlikte giriş yapar', async () => {
    await seedSession();
    let body: unknown;
    const f = fakeFetch({
      'GET /me': me,
      'GET /attendance/me': attendance(),
      'POST /attendance/clock-in': (c) => {
        body = c.body;
        return { body: {} };
      },
    });
    await renderWithSession(<AttendanceScreen />, f.impl);
    expect(await screen.findByText('Giriş için şubenin 150 m yakınında olmalısınız.')).toBeTruthy();
    await fireEvent.press(screen.getByText('Giriş yap'));
    await waitFor(() => expect(body).toEqual({ branchId: 'b1', latitude: 41, longitude: 29, accuracyM: 10 }));
  });

  it('konum izni yoksa giriş göndermez, ne yapılacağını söyler', async () => {
    await seedSession();
    (Location.requestForegroundPermissionsAsync as jest.Mock).mockResolvedValueOnce({ status: 'denied' });
    const f = fakeFetch({ 'GET /me': me, 'GET /attendance/me': attendance() });
    await renderWithSession(<AttendanceScreen />, f.impl);
    await fireEvent.press(await screen.findByText('Giriş yap'));
    expect(await screen.findByText(/Konum izni verilmedi/)).toBeTruthy();
    expect(f.calls.some((c) => c.path === '/attendance/clock-in')).toBe(false);
  });

  it('şube uzaksa sunucunun mesajını gösterir', async () => {
    await seedSession();
    const f = fakeFetch({
      'GET /me': me,
      'GET /attendance/me': attendance(),
      'POST /attendance/clock-in': () => ({ status: 400, body: { message: 'Şubeye 420 m uzaktasınız. Giriş için 150 m yakında olmalısınız.' } }),
    });
    await renderWithSession(<AttendanceScreen />, f.impl);
    await fireEvent.press(await screen.findByText('Giriş yap'));
    expect(await screen.findByText(/420 m uzaktasınız/)).toBeTruthy();
  });

  it('birden çok şubede önce şube seçtirir', async () => {
    await seedSession();
    const other = { ...branch, id: 'b2', name: 'Sahil', requiresLocation: false, radiusM: null };
    let body: unknown;
    const f = fakeFetch({
      'GET /me': me,
      'GET /attendance/me': attendance({ branches: [branch, other] }),
      'POST /attendance/clock-in': (c) => {
        body = c.body;
        return { body: {} };
      },
    });
    await renderWithSession(<AttendanceScreen />, f.impl);
    await fireEvent.press(await screen.findByText('Giriş yap'));
    expect(screen.getByText('Giriş yapacağınız şubeyi seçin')).toBeTruthy();
    expect(f.calls.filter(c => c.method === 'POST')).toHaveLength(0);
    await fireEvent.press(screen.getByLabelText('Deneme Kafe · Sahil'));
    await fireEvent.press(screen.getByText('Giriş yap'));
    await waitFor(() => expect(body).toEqual({ branchId: 'b2' }));
  });

  const coast = { ...branch, id: 'b2', name: 'Sahil', requiresLocation: false, radiusM: null };
  const twoBranches = { branches: [branch, coast], suggestedBranchId: coast.id };

  it('önerilen şubeyi gösterir ve sunucudan tekrar doğrulamasını ister', async () => {
    await seedSession();
    const f = fakeFetch({
      'GET /me': me,
      'GET /attendance/me': attendance(twoBranches),
      'POST /attendance/clock-in': {},
    });
    await renderWithSession(<AttendanceScreen />, f.impl);
    expect(await screen.findByText('Deneme Kafe · Sahil')).toBeTruthy();
    expect(screen.queryByRole('radio')).toBeNull();
    await fireEvent.press(screen.getByText('Giriş yap'));
    await waitFor(() => expect(f.calls.find(c => c.method === 'POST')?.body).toEqual({ branchId: 'b2', automaticBranch: true }));
  });

  it('elle şube değiştirilince o şubenin konum kuralını uygular', async () => {
    await seedSession();
    const f = fakeFetch({
      'GET /me': me,
      'GET /attendance/me': attendance(twoBranches),
      'POST /attendance/clock-in': {},
    });
    await renderWithSession(<AttendanceScreen />, f.impl);
    await fireEvent.press(await screen.findByText('Şubeyi değiştir'));
    await fireEvent.press(screen.getByLabelText('Deneme Kafe · Merkez'));
    await fireEvent.press(screen.getByText('Giriş yap'));
    await waitFor(() => expect(f.calls.find(c => c.method === 'POST')?.body).toEqual({ branchId: 'b1', latitude: 41, longitude: 29, accuracyM: 10 }));
  });

  it('öneri değişince ekranı yeniler ve habersiz tekrar giriş yapmaz', async () => {
    await seedSession();
    let calls = 0;
    const f = fakeFetch({
      'GET /me': me,
      'GET /attendance/me': () => ({ body: attendance({ ...twoBranches, suggestedBranchId: calls++ ? branch.id : coast.id }) }),
      'POST /attendance/clock-in': () => ({ status: 409, body: { code: 'ATTENDANCE_BRANCH_CHANGED', message: 'Vardiya değişti.' } }),
    });
    await renderWithSession(<AttendanceScreen />, f.impl);
    await fireEvent.press(await screen.findByText('Giriş yap'));
    expect(await screen.findByText('Deneme Kafe · Merkez')).toBeTruthy();
    expect(f.calls.filter(c => c.method === 'POST')).toHaveLength(1);
  });

  it('içerideyken çıkış yapar', async () => {
    await seedSession();
    const open = { id: 'r1', branchId: 'b1', branchName: 'Merkez', membershipId: 'm1', personName: 'Ayşe', clockInAt: new Date(Date.now() - 3600_000).toISOString(), clockOutAt: null, clockInDistanceM: 5, clockOutDistanceM: null, source: 'SELF', note: null, edited: false };
    let called = false;
    const f = fakeFetch({
      'GET /me': me,
      'GET /attendance/me': attendance({ ...twoBranches, open }),
      'POST /attendance/clock-out': () => {
        called = true;
        return { body: {} };
      },
    });
    await renderWithSession(<AttendanceScreen />, f.impl);
    expect(await screen.findByText(/Merkez şubesindesiniz/)).toBeTruthy();
    await fireEvent.press(screen.getByText('Çıkış yap'));
    await waitFor(() => expect(called).toBe(true));
  });

  it('içerideyken seçilen türle mola başlatır', async () => {
    await seedSession();
    const open = { id: 'r1', branchId: 'b1', branchName: 'Merkez', membershipId: 'm1', personName: 'Ayşe', clockInAt: new Date(Date.now() - 3600_000).toISOString(), clockOutAt: null, clockInDistanceM: 5, clockOutDistanceM: null, source: 'SELF', note: null, edited: false, openBreak: null, breaks: [] };
    let body: unknown;
    const f = fakeFetch({
      'GET /me': me,
      'GET /attendance/me': attendance({ open, branches: [{ ...branch, businessId: 'biz1' }], breakTypes: [{ id: 'ty1', businessId: 'biz1', name: 'Yemek', paid: false, limitMinutes: 45 }] }),
      'POST /attendance/break/start': (c) => {
        body = c.body;
        return { body: {} };
      },
    });
    await renderWithSession(<AttendanceScreen />, f.impl);
    await fireEvent.press(await screen.findByLabelText('Yemek'));
    await fireEvent.press(screen.getByText('Mola başlat'));
    await waitFor(() => expect(body).toEqual({ breakTypeId: 'ty1' }));
  });

  it('moladayken molayı bitirir, sınır aşıldıysa uyarır', async () => {
    await seedSession();
    const brk = { id: 'br1', breakTypeId: null, typeName: null, paid: false, startedAt: new Date(Date.now() - 40 * 60_000).toISOString(), endedAt: null, minutes: 40, limitMinutes: 30, long: true };
    const open = { id: 'r1', branchId: 'b1', branchName: 'Merkez', membershipId: 'm1', personName: 'Ayşe', clockInAt: new Date(Date.now() - 3600_000).toISOString(), clockOutAt: null, clockInDistanceM: 5, clockOutDistanceM: null, source: 'SELF', note: null, edited: false, openBreak: brk, breaks: [brk] };
    let called = false;
    const f = fakeFetch({
      'GET /me': me,
      'GET /attendance/me': attendance({ open }),
      'POST /attendance/break/end': () => {
        called = true;
        return { body: {} };
      },
    });
    await renderWithSession(<AttendanceScreen />, f.impl);
    expect(await screen.findByText(/30 dakikayı geçti/)).toBeTruthy();
    await fireEvent.press(screen.getByText('Molayı bitir'));
    await waitFor(() => expect(called).toBe(true));
  });
});

describe('izin talebi', () => {
  it('seçilen tür ve tarihlerle talep gönderir', async () => {
    await seedSession();
    let body: { type?: string; startDate?: string; endDate?: string; note?: string } = {};
    const f = fakeFetch({
      'GET /me': me,
      'GET /leaves/mine': [],
      'POST /leaves': (c) => {
        body = c.body as typeof body;
        return { body: {} };
      },
    });
    await renderWithSession(<LeaveScreen />, f.impl);
    expect(await screen.findByText('Henüz talep yok.')).toBeTruthy();
    await fireEvent.press(screen.getByText('Mazeret izni'));
    await fireEvent.press(screen.getByLabelText('Bitiş bir gün sonra'));
    await fireEvent.changeText(screen.getByLabelText('Not (isteğe bağlı)'), ' Doktor ');
    await fireEvent.press(screen.getByText('Talep gönder'));
    expect(await screen.findByText(/Talebiniz gönderildi/)).toBeTruthy();
    expect(body.type).toBe('EXCUSE');
    expect(body.note).toBe('Doktor');
    expect(body.endDate! > body.startDate!).toBe(true);
  });

  it('bekleyen talebi geri çeker', async () => {
    await seedSession();
    const leave = { id: 'l1', membershipId: 'm1', personName: 'Ayşe', type: 'ANNUAL', startDate: '2026-12-20', endDate: '2026-12-22', days: 3, note: null, status: 'PENDING', decidedAt: null, decisionNote: null, createdAt: '2026-12-01T00:00:00Z' };
    const f = fakeFetch({ 'GET /me': me, 'GET /leaves/mine': [leave], 'POST /leaves/l1/cancel': {} });
    await renderWithSession(<LeaveScreen />, f.impl);
    await fireEvent.press(await screen.findByText('Geri çek'));
    await waitFor(() => expect(f.calls.some((c) => c.method === 'POST' && c.path === '/leaves/l1/cancel')).toBe(true));
  });
});

describe('görevler', () => {
  it('görevi tamamlar', async () => {
    await seedSession();
    const task = { id: 't1', branchId: 'b1', branchName: 'Merkez', assigneeId: 'm1', assigneeName: 'Ayşe', title: 'Kasayı say', description: null, checklist: [], dueAt: null, status: 'OPEN', completedAt: null, completedByName: null, createdAt: '2026-12-01T00:00:00Z', canManage: false, canComplete: true, photoRequired: false, photos: [], recurrenceId: null, occurrenceDate: null, recurrenceLabel: null };
    const f = fakeFetch({ 'GET /me': me, 'GET /tasks': [task], 'POST /tasks/t1/complete': {} });
    await renderWithSession(<TasksScreen />, f.impl);
    expect(await screen.findByText('Kasayı say')).toBeTruthy();
    await fireEvent.press(screen.getByText('Tamamladım'));
    await waitFor(() => expect(f.calls.some((c) => c.method === 'POST' && c.path === '/tasks/t1/complete')).toBe(true));
  });

  it('fotoğraf isteyen görevde önce fotoğraf çektirir, sonra tamamlatır', async () => {
    await seedSession();
    const base = { id: 't2', branchId: 'b1', branchName: 'Merkez', assigneeId: null, assigneeName: null, title: 'Vitrin', description: null, checklist: [], dueAt: null, status: 'OPEN', completedAt: null, completedByName: null, createdAt: '2026-12-01T00:00:00Z', canManage: false, canComplete: true, photoRequired: true, recurrenceId: 'r1', occurrenceDate: '2026-12-12', recurrenceLabel: 'Her gün · 09:00' };
    let photos: object[] = [];
    const f = fakeFetch({
      'GET /me': me,
      'GET /tasks': () => ({ body: [{ ...base, photos }] }),
      'POST /tasks/t2/photos': () => {
        photos = [{ id: 'p1', createdAt: '2026-12-12T08:00:00Z', uploadedByName: 'Ayşe', mine: true }];
        return { body: { ...base, photos } };
      },
      'POST /tasks/t2/complete': {},
    });
    await renderWithSession(<TasksScreen />, f.impl);
    expect(await screen.findByText('Fotoğraf gerekli')).toBeTruthy();
    expect(screen.getByText('Tekrarlı · Her gün · 09:00')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Tamamladım' })).toBeDisabled();
    await fireEvent.press(screen.getByText('Fotoğraf çek'));
    await fireEvent.press(await screen.findByText('Çek'));
    await waitFor(() => expect(f.calls.some((c) => c.method === 'POST' && c.path === '/tasks/t2/photos')).toBe(true));
    const up = f.calls.find((c) => c.path === '/tasks/t2/photos')!;
    expect(up.body).toBeInstanceOf(FormData);
    expect(up.headers['Content-Type']).toBeUndefined();
    expect(await screen.findByLabelText(/^Fotoğraf: Ayşe/)).toBeTruthy();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Tamamladım' })).toBeEnabled());
    await fireEvent.press(screen.getByText('Tamamladım'));
    await waitFor(() => expect(f.calls.some((c) => c.method === 'POST' && c.path === '/tasks/t2/complete')).toBe(true));
  });
});

describe('bildirimler', () => {
  it('bildirime dokununca okundu yapar ve ilgili ekranı açar', async () => {
    await seedSession();
    const n = { id: 'n1', kind: 'LEAVE_APPROVED', title: 'İzniniz onaylandı', body: null, link: null, entityType: 'LEAVE', entityId: 'l1', read: false, createdAt: '2026-12-10T09:00:00Z' };
    const f = fakeFetch({ 'GET /me': me, 'GET /notifications': { unread: 1, items: [n] }, 'POST /notifications/n1/read': {}, 'POST /notifications/read-all': {} });
    await renderWithSession(<NotificationsScreen />, f.impl);
    await fireEvent.press(await screen.findByLabelText('Okunmamış: İzniniz onaylandı'));
    await waitFor(() => expect(f.calls.some((c) => c.path === '/notifications/n1/read')).toBe(true));
    expect(router().push).toHaveBeenCalledWith('/izin');
    await fireEvent.press(screen.getByText('Tümünü okundu yap'));
    await waitFor(() => expect(f.calls.some((c) => c.path === '/notifications/read-all')).toBe(true));
  });

  it('bildirim yoksa boş durumu gösterir', async () => {
    await seedSession();
    const f = fakeFetch({ 'GET /me': me, 'GET /notifications': { unread: 0, items: [] } });
    await renderWithSession(<NotificationsScreen />, f.impl);
    expect(await screen.findByText('Bildirim yok')).toBeTruthy();
  });

  it('bildirim ayarlarını açar ve telefon bildirimini kapatır', async () => {
    await seedSession();
    const cats = [
      { code: 'SHIFTS', label: 'Vardiyalar', description: 'Vardiya değişiklikleri.', locked: false, inApp: true, push: true, email: false },
      { code: 'ACCOUNT', label: 'Hesap', description: 'Abonelik ve güvenlik.', locked: true, inApp: true, push: true, email: true },
    ];
    const quietHours = { enabled: false, start: '22:00', end: '08:00', timeZone: 'Europe/Istanbul', mode: 'DIGEST' };
    const base = { devices: 1, pushEnabled: true, emailEnabled: false, quietHours };
    const f = fakeFetch({
      'GET /me': me,
      'GET /notifications/preferences': { ...base, categories: cats },
      'PUT /notifications/preferences': { ...base, categories: [{ ...cats[0], push: false }, cats[1]] },
    });
    await renderWithSession(<NotificationSettingsScreen />, f.impl);
    const sw = await screen.findByLabelText('Vardiyalar: telefonda');
    expect(screen.getByLabelText('Hesap: telefonda').props.disabled).toBe(true);
    await fireEvent(sw, 'valueChange', false);
    await waitFor(() => expect(f.calls.some((c) => c.method === 'PUT' && c.path === '/notifications/preferences')).toBe(true));
    const put = f.calls.find((c) => c.method === 'PUT')!;
    expect(put.body).toEqual({ categories: [{ code: 'SHIFTS', inApp: true, push: false, email: false }] });
    await waitFor(() => expect(screen.getByLabelText('Vardiyalar: telefonda').props.value).toBe(false));
    expect(screen.getByText(/E-posta bildirimleri henüz açılmadı/)).toBeTruthy();

    await fireEvent(screen.getByLabelText('Sessiz saatler'), 'valueChange', true);
    await fireEvent.changeText(screen.getByLabelText('Başlangıç (SS:DD)'), '23:00');
    await fireEvent(screen.getByLabelText('Bitince toplu gönderilsin'), 'valueChange', false);
    await fireEvent.press(screen.getByText('Sessiz saatleri kaydet'));
    await waitFor(() => expect(f.calls.filter((c) => c.method === 'PUT')).toHaveLength(2));
    expect(f.calls.filter((c) => c.method === 'PUT')[1].body).toEqual({
      quietHours: { enabled: true, start: '23:00', end: '08:00', timeZone: 'Europe/Istanbul', mode: 'SKIP' },
    });
  });

  it('sessiz saat formunu doğrular', () => {
    expect(quietError({ enabled: true, start: '22:00', end: '08:00' })).toBeNull();
    expect(quietError({ enabled: true, start: '22', end: '08:00' })).toMatch(/SS:DD/);
    expect(quietError({ enabled: true, start: '08:00', end: '08:00' })).toMatch(/aynı olamaz/);
    expect(quietError({ enabled: false, start: '', end: '' })).toBeNull();
  });
});

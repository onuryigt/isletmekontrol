import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { AttendanceMe, AttendanceRecord, Leave, Shift, StaffPerson, Task } from '../api/types';
import { dayKey, fmtDay, startOfWeek } from '../lib/format';
import { ACCOUNT_ID, BRANCH_ID, ownerAccess, signedInRoutes, staffAccess } from '../test/fakeApi';
import { renderApp } from '../test/render';
import { parseChecklist } from './panel/TasksPanelPage';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };

const workBranch = { id: BRANCH_ID, businessId: 'b1', name: 'Kadıköy', businessName: 'Yılmaz Kafe', requiresLocation: false, radiusM: null };

function attendanceMe(over: Partial<AttendanceMe> = {}): AttendanceMe {
  return { open: null, branches: [workBranch], recent: [], upcomingShifts: [], breakTypes: [], ...over };
}

function record(over: Partial<AttendanceRecord> = {}): AttendanceRecord {
  const clockInAt = over.clockInAt ?? new Date(Date.now() - 2 * 3_600_000).toISOString();
  const gross = Math.round(((over.clockOutAt ? new Date(over.clockOutAt).getTime() : Date.now()) - new Date(clockInAt).getTime()) / 60_000);
  const breakMinutes = over.breakMinutes ?? 0;
  const unpaid = over.unpaidBreakMinutes ?? breakMinutes;
  return {
    grossMinutes: gross,
    breakMinutes,
    unpaidBreakMinutes: unpaid,
    netMinutes: gross - unpaid,
    breaks: [],
    openBreak: null,
    longBreaks: 0,
    id: 'a1',
    branchId: BRANCH_ID,
    branchName: 'Kadıköy',
    membershipId: 'm-staff',
    personName: 'Ayşe Yılmaz',
    clockInAt,
    clockOutAt: null,
    clockInDistanceM: 12,
    clockOutDistanceM: null,
    source: 'SELF',
    note: null,
    edited: false,
    ...over,
  };
}

function task(over: Partial<Task> = {}): Task {
  return {
    id: 't1',
    branchId: BRANCH_ID,
    branchName: 'Kadıköy',
    assigneeId: null,
    assigneeName: null,
    title: 'Açılış kontrolü',
    description: null,
    checklist: [
      { text: 'Kasayı aç', done: false },
      { text: 'Vitrini düzenle', done: false },
    ],
    dueAt: null,
    status: 'OPEN',
    completedAt: null,
    completedByName: null,
    createdAt: '2026-12-10T08:00:00Z',
    canManage: false,
    canComplete: true,
    photoRequired: false,
    photos: [],
    recurrenceId: null,
    occurrenceDate: null,
    recurrenceLabel: null,
    ...over,
  };
}

const staffPeople: StaffPerson[] = [
  { membershipId: 'm-staff', fullName: 'Ayşe Yılmaz', roleName: 'Personel' },
  { membershipId: 'm-2', fullName: 'Can Demir', roleName: 'Personel' },
];

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('personel: giriş-çıkış', () => {
  it('konum istemeyen şubede tek dokunuşla giriş yapar', async () => {
    const { api } = renderApp('/m/giris-cikis', {
      ...signedIn,
      routes: { ...signedInRoutes(staffAccess()), 'GET /attendance/me': attendanceMe(), 'POST /attendance/clock-in': record() },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Giriş yap' }));
    await waitFor(() => expect(api.find('POST', '/attendance/clock-in')).toHaveLength(1));
    expect(api.find('POST', '/attendance/clock-in')[0].body).toEqual({ branchId: BRANCH_ID });
  });

  it('konum gereken şubede konumu gönderir', async () => {
    vi.stubGlobal('navigator', {
      ...navigator,
      geolocation: {
        getCurrentPosition: (ok: PositionCallback) =>
          ok({ coords: { latitude: 40.99, longitude: 29.03, accuracy: 8.4 } } as GeolocationPosition),
      },
    });
    const { api } = renderApp('/m/giris-cikis', {
      ...signedIn,
      routes: {
        ...signedInRoutes(staffAccess()),
        'GET /attendance/me': attendanceMe({ branches: [{ ...workBranch, requiresLocation: true, radiusM: 100 }] }),
        'POST /attendance/clock-in': record(),
      },
    });
    expect(await screen.findByText('Giriş için şubenin 100 m yakınında olmalısınız.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Giriş yap' }));
    await waitFor(() => expect(api.find('POST', '/attendance/clock-in')).toHaveLength(1));
    expect(api.find('POST', '/attendance/clock-in')[0].body).toEqual({ branchId: BRANCH_ID, latitude: 40.99, longitude: 29.03, accuracyM: 8 });
  });

  it('konum alınamazsa giriş göndermez ve ne yapılacağını söyler', async () => {
    vi.stubGlobal('navigator', { ...navigator, geolocation: undefined });
    const { api } = renderApp('/m/giris-cikis', {
      ...signedIn,
      routes: { ...signedInRoutes(staffAccess()), 'GET /attendance/me': attendanceMe({ branches: [{ ...workBranch, requiresLocation: true, radiusM: 100 }] }) },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Giriş yap' }));
    expect(await screen.findByText(/Konumunuz alınamadı/)).toBeInTheDocument();
    expect(api.find('POST', '/attendance/clock-in')).toHaveLength(0);
  });

  it('içerideyken çıkış düğmesi görünür ve sunucu hatasını gösterir', async () => {
    renderApp('/m/giris-cikis', {
      ...signedIn,
      routes: {
        ...signedInRoutes(staffAccess()),
        'GET /attendance/me': attendanceMe({ open: record() }),
        'POST /attendance/clock-out': { status: 409, body: { message: 'Açık bir girişiniz yok.' } },
      },
    });
    expect(await screen.findByText(/Kadıköy şubesindesiniz/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Çıkış yap' }));
    expect(await screen.findByText('Açık bir girişiniz yok.')).toBeInTheDocument();
  });

  it('çıkışı unutulan kayıt için uyarır; giriş düğmesi yine açıktır', async () => {
    renderApp('/m/giris-cikis', {
      ...signedIn,
      routes: {
        ...signedInRoutes(staffAccess()),
        'GET /attendance/me': attendanceMe({ open: null, missingClockOut: { clockInAt: new Date(Date.now() - 20 * 3_600_000).toISOString(), branchName: 'Kadıköy' } }),
      },
    });
    expect(await screen.findByText(/girişinizin \(Kadıköy\) çıkışı yapılmamış/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Giriş yap' })).toBeEnabled();
  });

  it('personel ana ekranında ve alt ekranlarda görünüm düğmesi her zaman görünür', async () => {
    renderApp('/m', { ...signedIn, routes: { ...signedInRoutes(staffAccess()), 'GET /tasks': [] } });
    expect(await screen.findByRole('button', { name: 'Görünüm: Cihaz ayarı' })).toBeInTheDocument();
  });

  it('alt ekranın üst çubuğunda da görünüm düğmesi var', async () => {
    renderApp('/m/giris-cikis', { ...signedIn, routes: { ...signedInRoutes(staffAccess()), 'GET /attendance/me': attendanceMe() } });
    await userEvent.click(await screen.findByRole('button', { name: 'Görünüm: Cihaz ayarı' }));
    await userEvent.click(screen.getByRole('menuitemradio', { name: 'Koyu' }));
    expect(screen.getByRole('button', { name: 'Görünüm: Koyu' })).toBeInTheDocument();
    expect(document.documentElement.style.colorScheme).toBe('dark');
  });

  it('ana ekrandaki kart ilgili sayfayı açar', async () => {
    renderApp('/m', { ...signedIn, routes: { ...signedInRoutes(staffAccess()), 'GET /tasks': [] } });
    const card = await screen.findByRole('region', { name: 'Görevlerim' });
    await userEvent.click(within(card).getByRole('button'));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/m/gorevler'));
  });
});

describe('personel: görev, vardiya ve izin', () => {
  it('kontrol listesini işaretler ve görevi tamamlar', async () => {
    const { api } = renderApp('/m/gorevler', {
      ...signedIn,
      routes: {
        ...signedInRoutes(staffAccess()),
        'GET /tasks': [task()],
        'POST /tasks/t1/checklist/0': task(),
        'POST /tasks/t1/complete': task({ status: 'DONE' }),
      },
    });
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Kasayı aç' }));
    await waitFor(() => expect(api.find('POST', '/tasks/t1/checklist/0')).toHaveLength(1));
    expect(api.find('POST', '/tasks/t1/checklist/0')[0].body).toEqual({ done: true });
    await userEvent.click(screen.getByRole('button', { name: 'Tamamladım' }));
    await waitFor(() => expect(api.find('POST', '/tasks/t1/complete')).toHaveLength(1));
    expect(api.find('POST', '/tasks/t1/complete')[0].body).toEqual({ done: true });
  });

  it('fotoğraf isteyen görev fotoğrafsız tamamlanamaz; fotoğraf yükleyince açılır', async () => {
    let photos: Task['photos'] = [];
    const { api } = renderApp('/m/gorevler', {
      ...signedIn,
      routes: {
        ...signedInRoutes(staffAccess()),
        'GET /tasks': () => [task({ photoRequired: true, checklist: [], photos })],
        'POST /tasks/t1/photos': () => {
          photos = [{ id: 'p1', createdAt: '2026-12-12T08:00:00Z', uploadedByName: 'Ayşe Yılmaz', mine: true }];
          return task({ photoRequired: true, checklist: [], photos });
        },
        'GET /tasks/t1/photos/p1': 'x',
      },
    });
    expect(await screen.findByText('Fotoğraf gerekli')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Tamamladım' })).toBeDisabled();
    const file = new File(['abc'], 'foto.jpg', { type: 'image/jpeg' });
    await userEvent.upload(screen.getByTestId('foto-t1'), file);
    await waitFor(() => expect(api.find('POST', '/tasks/t1/photos')).toHaveLength(1));
    expect(api.find('POST', '/tasks/t1/photos')[0].body).toBeInstanceOf(FormData);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Tamamladım' })).toBeEnabled());
  });

  it('tekrarlı görevin kuralını kartta gösterir', async () => {
    renderApp('/m/gorevler', {
      ...signedIn,
      routes: {
        ...signedInRoutes(staffAccess()),
        'GET /tasks': [task({ recurrenceId: 'r1', occurrenceDate: '2026-12-12', recurrenceLabel: 'Her gün · 09:00' })],
      },
    });
    expect(await screen.findByText('Tekrarlı · Her gün · 09:00')).toBeInTheDocument();
  });

  it('haftalık vardiyalarını gün gün gösterir', async () => {
    const start = new Date();
    start.setHours(9, 0, 0, 0);
    const shift: Shift = {
      id: 's1', branchId: BRANCH_ID, branchName: 'Kadıköy', membershipId: 'm-staff', personName: 'Ayşe Yılmaz',
      startsAt: start.toISOString(), endsAt: new Date(start.getTime() + 8 * 3_600_000).toISOString(), note: 'Açılış',
    };
    renderApp('/m/vardiya', { ...signedIn, routes: { ...signedInRoutes(staffAccess()), 'GET /shifts': [shift] } });
    expect(await screen.findByText('Bugün')).toBeInTheDocument();
    expect(screen.getByText(/09:00/)).toBeInTheDocument();
    expect(screen.getByText(/Açılış/)).toBeInTheDocument();
  });

  it('izin talebi gönderir ve listesinde gösterir', async () => {
    const today = dayKey(new Date());
    const { api } = renderApp('/m/izin', {
      ...signedIn,
      routes: {
        ...signedInRoutes(staffAccess()),
        'GET /leaves/mine': [],
        'POST /leaves': { id: 'l1' },
      },
    });
    await userEvent.type(await screen.findByLabelText('Not (isteğe bağlı)'), 'Düğün');
    await userEvent.click(screen.getByRole('button', { name: 'Talep gönder' }));
    await waitFor(() => expect(api.find('POST', '/leaves')).toHaveLength(1));
    expect(api.find('POST', '/leaves')[0].body).toEqual({ type: 'ANNUAL', startDate: today, endDate: today, note: 'Düğün' });
  });
});

describe('yönetim: vardiya, giriş-çıkış, görev, izin', () => {
  it('panelin üst çubuğunda görünüm düğmesi her zaman görünür', async () => {
    renderApp('/panel/giris-cikis', { ...signedIn, routes: { ...signedInRoutes(ownerAccess()), 'GET /attendance': [] } });
    expect(await screen.findByRole('button', { name: 'Görünüm: Cihaz ayarı' })).toBeInTheDocument();
  });

  it('menüde yeni bölümler yetkiye göre görünür', async () => {
    renderApp('/panel', { ...signedIn, routes: signedInRoutes(ownerAccess()) });
    await userEvent.click(await screen.findByRole('button', { name: 'Menüyü aç' }));
    const nav = await screen.findByRole('navigation', { name: 'Ana menü' });
    for (const label of ['Vardiya planı', 'Giriş-çıkış', 'Görevler', 'İzinler']) expect(within(nav).getByText(label)).toBeInTheDocument();
  });

  it('ekibin giriş-çıkışını yalnız görebilen kişi sayfayı menüde bulur, kayıt ekleyemez', async () => {
    const base = staffAccess();
    const lead = { ...base, permissions: { ...base.permissions, ATTENDANCE_VIEW: 'BRANCH' as const, SHIFT_VIEW: 'BRANCH' as const, TASK_MANAGE: 'BRANCH' as const } };
    renderApp('/panel/giris-cikis', { ...signedIn, routes: { ...signedInRoutes(lead), 'GET /attendance': [] } });
    expect(await screen.findByText('Personelin giriş-çıkışları vardiyasıyla karşılaştırılır: geç giriş, erken çıkış, gelmeyen.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Kayıt ekle' })).not.toBeInTheDocument();
    await userEvent.click(await screen.findByRole('button', { name: 'Menüyü aç' }));
    const nav = await screen.findByRole('navigation', { name: 'Ana menü' });
    for (const label of ['Giriş-çıkış', 'Bugün geç kalanlar']) expect(within(nav).getByText(label)).toBeInTheDocument();
  });

  it('haftalık plana vardiya ekler', async () => {
    const { api } = renderApp('/panel/vardiya', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /shifts': [],
        [`GET /branches/${BRANCH_ID}/staff`]: staffPeople,
        'POST /shifts': { id: 's1' },
      },
    });
    const monday = startOfWeek(new Date());
    await userEvent.click(await screen.findByRole('button', { name: `Can Demir ${fmtDay(monday)} vardiya ekle` }));
    await userEvent.click(screen.getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('POST', '/shifts')).toHaveLength(1));
    const body = api.find('POST', '/shifts')[0].body;
    expect(body.membershipId).toBe('m-2');
    expect(body.branchId).toBe(BRANCH_ID);
    expect(new Date(body.startsAt).getHours()).toBe(9);
    expect(new Date(body.endsAt).getTime() - new Date(body.startsAt).getTime()).toBe(8 * 3_600_000);
    expect(dayKey(new Date(body.startsAt))).toBe(dayKey(monday));
  });

  it('plandaki vardiyayı blok olarak, gün toplamını altta gösterir', async () => {
    const monday = startOfWeek(new Date());
    const at = (h: number) => { const d = new Date(monday); d.setHours(h, 0, 0, 0); return d.toISOString(); };
    renderApp('/panel/vardiya', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /shifts': [{ id: 's9', branchId: BRANCH_ID, branchName: 'Merkez', membershipId: 'm-2', personName: 'Can Demir', startsAt: at(9), endsAt: at(17), note: null }],
        [`GET /branches/${BRANCH_ID}/staff`]: staffPeople,
      },
    });
    // Tam koşuda plan tablosu ağır yükleniyor; varsayılan 1 sn yetmeyebiliyor.
    expect(await screen.findByRole('button', { name: 'Can Demir 09:00–17:00 vardiyasını düzenle' }, { timeout: 5000 })).toBeInTheDocument();
    const footer = screen.getByText('Günlük toplam').closest('tr')!;
    expect(within(footer).getByText('1 kişi · 8 sa')).toBeInTheDocument();
  });

  it('giriş-çıkış listesinde içeridekileri ve süreleri gösterir', async () => {
    const inAt = new Date();
    inAt.setHours(9, 0, 0, 0);
    const done = record({
      id: 'a2', membershipId: 'm-2', personName: 'Can Demir', clockInAt: inAt.toISOString(),
      clockOutAt: new Date(inAt.getTime() + 8.5 * 3_600_000).toISOString(), source: 'MANAGER', note: 'Unutmuş',
    });
    renderApp('/panel/giris-cikis', {
      ...signedIn,
      routes: { ...signedInRoutes(ownerAccess()), 'GET /attendance': [record(), done] },
    });
    const table = await screen.findByRole('table', { name: 'Giriş-çıkış kayıtları' });
    expect(within(table).getByText('İçeride')).toBeInTheDocument();
    expect(within(table).getByText('Elle girildi')).toBeInTheDocument();
    const insideNow = screen.getByRole('region', { name: 'Şu an içeride' });
    expect(insideNow).toHaveTextContent('1 kişi');
    expect(insideNow).toHaveTextContent('Ayşe Yılmaz');
    expect(screen.getByRole('region', { name: 'Bu aralıkta net çalışma' })).toHaveTextContent('8 sa 30 dk');
    const totals = screen.getByRole('table', { name: 'Kişi bazında toplam' });
    expect(within(totals).getByText('8 sa 30 dk')).toBeInTheDocument();
  });

  it('14 saatten uzun açık kaydı unutulmuş çıkış olarak işaretler', async () => {
    const old = record({ id: 'a9', membershipId: 'm-9', personName: 'Deniz Ak', clockInAt: new Date(Date.now() - 20 * 3_600_000).toISOString() });
    renderApp('/panel/giris-cikis', { ...signedIn, routes: { ...signedInRoutes(ownerAccess()), 'GET /attendance': [record(), old] } });
    const table = await screen.findByRole('table', { name: 'Giriş-çıkış kayıtları' });
    expect(within(table).getByText('Çıkış yok')).toBeInTheDocument();
    expect(within(table).getByText('İçeride')).toBeInTheDocument();
    const tile = screen.getByRole('region', { name: 'Çıkış yapmamış' });
    expect(tile).toHaveTextContent('1 kayıt');
    expect(tile).toHaveTextContent('Deniz Ak');
  });

  it('çıkışı yapılmamış kayıtta çıkış saati girilmeden kaydetmez', async () => {
    const inAt = new Date(Date.now() - 30 * 3_600_000).toISOString();
    const missing = record({ id: 'a9', membershipId: 'm-9', personName: 'Deniz Ak', clockInAt: inAt, clockOutAt: inAt, missingClockOut: true, netMinutes: 0 });
    renderApp('/panel/giris-cikis', { ...signedIn, routes: { ...signedInRoutes(ownerAccess()), 'GET /attendance': [missing] } });
    const table = await screen.findByRole('table', { name: 'Giriş-çıkış kayıtları' });
    expect(within(table).getByText('Çıkış yok')).toBeInTheDocument();
    await userEvent.click(within(table).getByRole('button', { name: 'Deniz Ak kaydını düzenle' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/süresi puantaja girmiyor/)).toBeInTheDocument();
    expect(within(dialog).getByText('Çıkış saatini girin.')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Kaydet' })).toBeDisabled();
  });

  it('yönetici kendi kaydını düzeltemez, sahibi düzeltebilir', async () => {
    const access = ownerAccess();
    access.role.isOwner = false;
    access.membershipId = 'm-staff';
    renderApp('/panel/giris-cikis', {
      ...signedIn,
      routes: { ...signedInRoutes(access), 'GET /attendance': [record(), record({ id: 'a2', membershipId: 'm-2', personName: 'Can Demir' })] },
    });
    expect(await screen.findByRole('button', { name: 'Can Demir kaydını düzenle' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Ayşe Yılmaz kaydını düzenle' })).not.toBeInTheDocument();
  });

  it('şubeye kontrol listeli görev ekler', async () => {
    const { api } = renderApp('/panel/gorevler', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /tasks': [],
        [`GET /branches/${BRANCH_ID}/staff`]: staffPeople,
        'POST /tasks': { id: 't9' },
      },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Görev ekle' }));
    await userEvent.type(screen.getByLabelText(/Başlık/), 'Kapanış');
    await userEvent.type(screen.getByLabelText('Kontrol listesi'), 'Kasayı say{enter}{enter}Işıkları kapat');
    await userEvent.click(screen.getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('POST', '/tasks')).toHaveLength(1));
    expect(api.find('POST', '/tasks')[0].body).toEqual({ clientRequestId: expect.any(String), branchId: BRANCH_ID, title: 'Kapanış', checklist: ['Kasayı say', 'Işıkları kapat'], photoRequired: false });
  });

  it('fotoğraf isteyen görev ekler', async () => {
    const { api } = renderApp('/panel/gorevler', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /tasks': [],
        [`GET /branches/${BRANCH_ID}/staff`]: staffPeople,
        'POST /tasks': { id: 't9' },
      },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Görev ekle' }));
    await userEvent.type(screen.getByLabelText(/Başlık/), 'Vitrin');
    await userEvent.click(screen.getByLabelText('Tamamlarken fotoğraf iste'));
    await userEvent.click(screen.getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('POST', '/tasks')).toHaveLength(1));
    expect(api.find('POST', '/tasks')[0].body).toEqual({ clientRequestId: expect.any(String), branchId: BRANCH_ID, title: 'Vitrin', checklist: [], photoRequired: true });
  });

  it('seçilen günlerde tekrarlı görev tanımlar, durdurur', async () => {
    const rule = {
      id: 'r1',
      branchId: BRANCH_ID,
      branchName: 'Kadıköy',
      assigneeId: null,
      assigneeName: null,
      title: 'Kapanış temizliği',
      description: null,
      checklist: ['Yerleri sil'],
      photoRequired: true,
      frequency: 'WEEKDAYS',
      weekdays: [1, 3],
      dueTime: '22:00',
      startsOn: '2026-12-12',
      endsOn: null,
      paused: false,
      label: 'Pzt, Çar · 22:00',
      today: '2026-12-12',
      nextOn: '2026-12-14',
      lastGeneratedOn: null,
      createdAt: '2026-12-12T08:00:00Z',
      canManage: true,
    };
    const { api } = renderApp('/panel/gorevler', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /tasks': [],
        'GET /task-recurrences': [rule],
        [`GET /branches/${BRANCH_ID}/staff`]: staffPeople,
        'POST /task-recurrences': { ...rule, id: 'r2' },
        'PATCH /task-recurrences/r1': { ...rule, paused: true },
      },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Tekrarlı' }));
    expect(await screen.findByText(/Pzt, Çar · 22:00 · Kadıköy · şubedeki herkes/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Kapanış temizliği durdur' }));
    await waitFor(() => expect(api.find('PATCH', '/task-recurrences/r1')).toHaveLength(1));
    expect(api.find('PATCH', '/task-recurrences/r1')[0].body).toEqual({ paused: true });

    await userEvent.click(screen.getByRole('button', { name: 'Tekrarlı görev ekle' }));
    await userEvent.type(screen.getByLabelText(/Başlık/), 'Açılış');
    await userEvent.click(screen.getByRole('button', { name: 'Seçilen günler' }));
    await userEvent.click(screen.getByRole('button', { name: 'Cum' }));
    await userEvent.type(screen.getByLabelText('Kontrol listesi'), 'Kasayı aç');
    await userEvent.click(screen.getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('POST', '/task-recurrences')).toHaveLength(1));
    expect(api.find('POST', '/task-recurrences')[0].body).toEqual({
      branchId: BRANCH_ID,
      title: 'Açılış',
      checklist: ['Kasayı aç'],
      photoRequired: false,
      frequency: 'WEEKDAYS',
      weekdays: [1, 5],
    });
  });

  it('düzenlemede kontrol listesi işaretleri korunur', () => {
    expect(parseChecklist(' A \n\nB\nC', [{ text: 'B', done: true }])).toEqual([
      { text: 'A', done: false },
      { text: 'B', done: true },
      { text: 'C', done: false },
    ]);
  });

  it('bekleyen izni vardiya uyarısıyla gösterir ve onaylar', async () => {
    const leave: Leave = {
      id: 'l1', membershipId: 'm-2', personName: 'Can Demir', type: 'ANNUAL', startDate: '2026-12-20', endDate: '2026-12-22', days: 3,
      note: 'Memlekete gidiyorum', status: 'PENDING', decidedAt: null, decisionNote: null, createdAt: '2026-12-10T08:00:00Z',
      shiftConflicts: 2, canDecide: true,
    };
    const { api } = renderApp('/panel/izinler', {
      ...signedIn,
      routes: { ...signedInRoutes(ownerAccess()), 'GET /leaves': [leave], 'POST /leaves/l1/decide': { ...leave, status: 'APPROVED' } },
    });
    const card = await screen.findByRole('region', { name: 'Can Demir izin talebi' });
    expect(within(card).getByText(/2 vardiyası var/)).toBeInTheDocument();
    await userEvent.click(within(card).getByRole('button', { name: 'Onayla' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Onayla' }));
    await waitFor(() => expect(api.find('POST', '/leaves/l1/decide')).toHaveLength(1));
    expect(api.find('POST', '/leaves/l1/decide')[0].body).toEqual({ decision: 'APPROVED' });
  });
});

describe('parola sıfırlama', () => {
  it('giriş ekranından bağlantı ister; hesap kimliği göndermez', async () => {
    const { api } = renderApp('/giris', { routes: { 'POST /auth/password/forgot': { ok: true } } });
    await userEvent.click(await screen.findByRole('link', { name: 'Parolamı unuttum' }));
    await userEvent.type(await screen.findByLabelText(/E-posta/), 'ayse@ornek.com');
    await userEvent.click(screen.getByRole('button', { name: 'Bağlantı gönder' }));
    expect(await screen.findByText(/yenileme bağlantısı gönderdik/)).toBeInTheDocument();
    const call = api.find('POST', '/auth/password/forgot')[0];
    expect(call.body).toEqual({ email: 'ayse@ornek.com' });
    expect(call.headers['X-Account-Id']).toBeUndefined();
  });

  it('bağlantıdaki anahtarla yeni parolayı kaydeder', async () => {
    const { api } = renderApp('/sifre-yenile#tok1.gizli', { routes: { 'POST /auth/password/reset': { ok: true } } });
    await userEvent.type(await screen.findByLabelText(/^Yeni parola \*/), 'yeniparola1');
    await userEvent.type(screen.getByLabelText(/tekrar/), 'yeniparola2');
    await userEvent.click(screen.getByRole('button', { name: 'Parolayı değiştir' }));
    expect(await screen.findByText('İki parola aynı değil.')).toBeInTheDocument();
    expect(api.find('POST', '/auth/password/reset')).toHaveLength(0);
    await userEvent.clear(screen.getByLabelText(/tekrar/));
    await userEvent.type(screen.getByLabelText(/tekrar/), 'yeniparola1');
    await userEvent.click(screen.getByRole('button', { name: 'Parolayı değiştir' }));
    expect(await screen.findByText(/Parolanız değişti/)).toBeInTheDocument();
    expect(api.find('POST', '/auth/password/reset')[0].body).toEqual({ token: 'tok1.gizli', password: 'yeniparola1' });
  });

  it('anahtarsız açılırsa yeni bağlantı istemeyi önerir', async () => {
    renderApp('/sifre-yenile', { routes: {} });
    expect(await screen.findByText(/Bağlantı eksik görünüyor/)).toBeInTheDocument();
  });
});

describe('mola takibi', () => {
  const openBreak = {
    id: 'br1', attendanceRecordId: 'a1', membershipId: 'm-staff', breakTypeId: 'ty1', typeName: 'Yemek', paid: false,
    startedAt: new Date(Date.now() - 50 * 60_000).toISOString(), endedAt: null, open: true, minutes: 50, limitMinutes: 45,
    long: true, source: 'SELF' as const, edited: false,
  };

  it('içerideki personel mola türü seçip mola başlatır', async () => {
    const { api } = renderApp('/m/giris-cikis', {
      ...signedIn,
      routes: {
        ...signedInRoutes(staffAccess()),
        'GET /attendance/me': attendanceMe({
          open: record(),
          breakTypes: [{ id: 'ty1', businessId: 'b1', name: 'Yemek', paid: false, maxMinutes: 45, limitMinutes: 45 }],
        }),
        'POST /attendance/break/start': openBreak,
      },
    });
    await userEvent.click(await screen.findByRole('combobox', { name: 'Mola türü' }));
    await userEvent.click(await screen.findByRole('option', { name: /Yemek/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Mola başlat' }));
    await waitFor(() => expect(api.find('POST', '/attendance/break/start')).toHaveLength(1));
    expect(api.find('POST', '/attendance/break/start')[0].body).toEqual({ breakTypeId: 'ty1' });
  });

  it('moladaki personel molayı bitirir; sınır aşıldıysa uyarı görür', async () => {
    const { api } = renderApp('/m/giris-cikis', {
      ...signedIn,
      routes: {
        ...signedInRoutes(staffAccess()),
        'GET /attendance/me': attendanceMe({ open: record({ breaks: [openBreak], openBreak, breakMinutes: 50 }) }),
        'POST /attendance/break/end': { ...openBreak, endedAt: new Date().toISOString(), open: false },
      },
    });
    expect(await screen.findByText(/45 dakikayı geçti/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Çıkış yap' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Molayı bitir' }));
    await waitFor(() => expect(api.find('POST', '/attendance/break/end')).toHaveLength(1));
  });

  it('yönetici listesinde net süreyi, molayı ve uzun molayı gösterir', async () => {
    const inAt = new Date();
    inAt.setHours(9, 0, 0, 0);
    const done = record({
      id: 'a2', membershipId: 'm-2', personName: 'Can Demir', clockInAt: inAt.toISOString(),
      clockOutAt: new Date(inAt.getTime() + 9 * 3_600_000).toISOString(), breakMinutes: 60, unpaidBreakMinutes: 60, longBreaks: 1,
    });
    renderApp('/panel/giris-cikis', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /attendance': [record({ breaks: [openBreak], openBreak, breakMinutes: 50 }), done],
        'GET /attendance/breaks': {
          rows: [{ ...openBreak, personName: 'Ayşe Yılmaz', branchId: BRANCH_ID, branchName: 'Kadıköy' }],
          people: [{ membershipId: 'm-staff', personName: 'Ayşe Yılmaz', count: 1, minutes: 50, unpaidMinutes: 50, longCount: 1, onBreak: true }],
        },
      },
    });
    const table = await screen.findByRole('table', { name: 'Giriş-çıkış kayıtları' });
    expect(within(table).getByText('Molada')).toBeInTheDocument();
    expect(within(table).getByText('Uzun mola')).toBeInTheDocument();
    expect(within(table).getByText('8 sa')).toBeInTheDocument();
    expect(screen.getByText(/Şu an molada/)).toBeInTheDocument();
    const totals = screen.getByRole('table', { name: 'Kişi bazında toplam' });
    expect(within(totals).getByText('8 sa')).toBeInTheDocument();
    const breaks = await screen.findByRole('table', { name: 'Uzun molalar' });
    expect(within(breaks).getByText('Yemek')).toBeInTheDocument();
  });

  it('yönetici bir kayda mola ekler', async () => {
    const { api } = renderApp('/panel/giris-cikis', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /attendance': [record({ id: 'a2', membershipId: 'm-2', personName: 'Can Demir' })],
        'GET /attendance/breaks': { rows: [], people: [] },
        'GET /break-types': [],
        'POST /attendance/a2/breaks': { id: 'br9' },
      },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Can Demir molaları' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Mola ekle' }));
    const dialog = screen.getByRole('dialog');
    const end = within(dialog).getByLabelText('Bitiş');
    await userEvent.clear(end);
    const start = (within(dialog).getByLabelText('Başlangıç') as HTMLInputElement).value;
    const endValue = toLocal(new Date(new Date(start).getTime() + 20 * 60_000));
    await userEvent.type(end, endValue);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Molayı kaydet' }));
    await waitFor(() => expect(api.find('POST', '/attendance/a2/breaks')).toHaveLength(1));
    const body = api.find('POST', '/attendance/a2/breaks')[0].body as { startedAt: string; endedAt: string };
    expect(new Date(body.endedAt).getTime() - new Date(body.startedAt).getTime()).toBe(20 * 60_000);
  });
});

function toLocal(d: Date) {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

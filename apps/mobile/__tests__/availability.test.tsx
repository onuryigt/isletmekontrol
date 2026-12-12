import { fireEvent, screen, waitFor, within } from '@testing-library/react-native';
import { Alert } from 'react-native';

import type { AvailableOpenShift, ManagedOpenShift, MyAccess } from '../src/api/types';
import {
  checkRange,
  normalizeClock,
  openShiftLabel,
  ownWarning,
  waitingOpenShifts,
  weekDraftFrom,
  weeklySlotsFrom,
} from '../src/lib/availability';
import { addDays, dayKey } from '../src/lib/format';
import { managerTools } from '../src/lib/permissions';
import { routeForNotification } from '../src/lib/push';
import { AvailabilityScreen } from '../src/screens/AvailabilityScreen';
import { HomeScreen } from '../src/screens/HomeScreen';
import { OpenShiftsScreen } from '../src/screens/OpenShiftsScreen';
import { ShiftsScreen } from '../src/screens/ShiftsScreen';
import { OpenShiftApprovalsScreen } from '../src/screens/manager/OpenShiftApprovalsScreen';
import { ShiftPlanScreen } from '../src/screens/manager/ShiftPlanScreen';
import { access, fakeFetch, me, renderWithSession, seedSession } from '../test/helpers';

const router = () => require('expo-router').__router as { push: jest.Mock; replace: jest.Mock };

const STAFF = { ATTENDANCE_SELF: 'OWN', TASK_VIEW: 'OWN', LEAVE_REQUEST: 'OWN', SHIFT_VIEW: 'OWN' };
const SHIFT_MANAGER = { ...STAFF, SHIFT_VIEW: 'BRANCH', SHIFT_MANAGE: 'BRANCH' };

function at(days: number, hh: number, mm = 0): string {
  const d = addDays(new Date(), days);
  d.setHours(hh, mm, 0, 0);
  return d.toISOString();
}

const slot = (over: object = {}) => ({ id: 'a1', weekday: 1, date: null, start: '09:00', end: '17:00', kind: 'AVAILABLE', note: null, ...over });

const available = (over: Partial<AvailableOpenShift> = {}): AvailableOpenShift => ({
  id: 'o1',
  branchId: 'b1',
  branchName: 'Merkez',
  businessName: 'Deneme Kafe',
  startsAt: at(2, 9),
  endsAt: at(2, 17),
  note: 'Hafta sonu yoğunluğu',
  status: 'OPEN',
  state: 'OPEN',
  filledByMe: false,
  myApplication: null,
  canApply: true,
  conflict: null,
  availability: { status: 'NONE', message: null },
  ...over,
});

const application = (over: object = {}) => ({
  id: 'app1',
  membershipId: 'm2',
  fullName: 'Mehmet Kaya',
  status: 'APPLIED',
  note: null,
  createdAt: new Date().toISOString(),
  decidedAt: null,
  conflict: null,
  availability: { status: 'NONE', message: null },
  ...over,
});

const managed = (over: Partial<ManagedOpenShift> = {}): ManagedOpenShift => ({
  id: 'o1',
  branchId: 'b1',
  branchName: 'Merkez',
  startsAt: at(2, 9),
  endsAt: at(2, 17),
  note: null,
  status: 'OPEN',
  state: 'OPEN',
  filledName: null,
  applicantCount: 1,
  applications: [application() as never],
  ...over,
});

describe('müsaitlik ve açık vardiya: yardımcılar', () => {
  it('bildirimden doğru ekrana gider', () => {
    expect(routeForNotification('SHIFT_OPEN_POSTED', 'o1')).toBe('/acik-vardiyalar?id=o1');
    expect(routeForNotification('SHIFT_OPEN_NOT_SELECTED', 'o1')).toBe('/acik-vardiyalar?id=o1');
    expect(routeForNotification('SHIFT_OPEN_CANCELLED')).toBe('/acik-vardiyalar');
    expect(routeForNotification('SHIFT_OPEN_POSTED', '../x')).toBe('/acik-vardiyalar');
    expect(routeForNotification('SHIFT_OPEN_SELECTED', 's9')).toBe('/vardiya');
    expect(routeForNotification('SHIFT_OPEN_APPLIED', 'o1')).toBe('/acik-vardiya-onay?id=o1');
    expect(routeForNotification('SHIFT_OPEN_APPLIED', 'a b')).toBe('/acik-vardiya-onay');
  });

  it('saatleri düzeltir ve denetler', () => {
    expect(normalizeClock('9:00')).toBe('09:00');
    expect(normalizeClock('0930')).toBe('09:30');
    expect(normalizeClock('24:00')).toBeNull();
    expect(normalizeClock('24:00', { allowEndOfDay: true })).toBe('24:00');
    expect(normalizeClock('25:00', { allowEndOfDay: true })).toBeNull();
    expect(checkRange('17:00', '09:00').error).toMatch(/Bitiş saati/);
    expect(checkRange('9', '17:00').error).toMatch(/SS:DD/);
    expect(checkRange('18:00', '24:00')).toEqual({ start: '18:00', end: '24:00' });
  });

  it('haftalık taslağı sunucu biçimine çevirir, çakışmayı yakalar', () => {
    const draft = weekDraftFrom([slot({ weekday: 3, start: '13:00', end: '18:00' }) as never, slot({ weekday: 3, start: '08:00', end: '12:00', note: 'Sabah' }) as never]);
    expect(draft[3].map((r) => r.start)).toEqual(['08:00', '13:00']);
    expect(draft[1]).toEqual([]);
    expect(weeklySlotsFrom(draft).slots).toEqual([
      { weekday: 3, start: '08:00', end: '12:00', kind: 'AVAILABLE', note: 'Sabah' },
      { weekday: 3, start: '13:00', end: '18:00', kind: 'AVAILABLE' },
    ]);
    draft[3][1].start = '11:00';
    expect(weeklySlotsFrom(draft).error).toBe('Çarşamba günündeki saatler birbiriyle çakışıyor.');
  });

  it('durum etiketlerini ve uyarıyı yazar', () => {
    expect(openShiftLabel(available()).label).toBe('Başvuruya açık');
    expect(openShiftLabel(available({ myApplication: { id: 'x', status: 'APPLIED', note: null, createdAt: '', decidedAt: null } })).label).toBe('Başvurdunuz');
    expect(openShiftLabel(available({ state: 'FILLED', filledByMe: true })).label).toBe('Size verildi');
    expect(openShiftLabel(available({ state: 'FILLED', myApplication: { id: 'x', status: 'NOT_SELECTED', note: null, createdAt: '', decidedAt: null } })).label).toBe('Başka birine verildi');
    expect(openShiftLabel(available({ state: 'CANCELLED', myApplication: { id: 'x', status: 'NOT_SELECTED', note: null, createdAt: '', decidedAt: null } })).label).toBe('Kaldırıldı');
    expect(openShiftLabel(available({ state: 'PAST' })).label).toBe('Süresi geçti');
    expect(ownWarning({ status: 'UNAVAILABLE', message: 'Siz 20 Ara tüm gün uygun olmadığını bildirdi.' })).toBe('Siz 20 Ara tüm gün uygun olmadığınızı bildirdiniz.');
    expect(ownWarning({ status: 'OK', message: null })).toBeNull();
    expect(waitingOpenShifts([managed(), managed({ id: 'o2', applications: [] })])).toBe(1);
  });

  it('açık vardiya başvuruları yalnız vardiya yöneten role açılır', () => {
    expect(managerTools(access(STAFF) as unknown as MyAccess).map((t) => t.to)).not.toContain('/acik-vardiya-onay');
    expect(managerTools(access(SHIFT_MANAGER) as unknown as MyAccess).map((t) => t.to)).toContain('/acik-vardiya-onay');
  });
});

describe('Müsaitliğim', () => {
  it('haftalık müsaitliği kaydeder: tüm gün uygun değilim ve yeni aralık', async () => {
    await seedSession();
    let body: { slots: unknown[] } | undefined;
    const f = fakeFetch({
      'GET /me': me,
      'GET /me/access': access(STAFF),
      'GET /availability/mine': { weekly: [slot()], dates: [] },
      'PUT /availability/mine/weekly': (c) => {
        body = c.body as { slots: unknown[] };
        return { body: { weekly: [slot()], dates: [] } };
      },
    });
    await renderWithSession(<AvailabilityScreen />, f.impl);
    expect(await screen.findByDisplayValue('09:00')).toBeTruthy();
    // Pazartesi saatini düzelt, cumartesiyi tüm gün kapat, pazara akşam aralığı ekle.
    await fireEvent.changeText(screen.getByLabelText('Pazartesi bitiş'), '18:30');
    const saturday = screen.getByLabelText('Cumartesi');
    await fireEvent.press(within(saturday).getByText('Tüm gün uygun değilim'));
    expect(within(saturday).getByText('Tüm gün uygun değil')).toBeTruthy();
    const sunday = screen.getByLabelText('Pazar');
    await fireEvent.press(within(sunday).getByText('Aralık ekle'));
    await fireEvent.changeText(screen.getByLabelText('Pazar başlangıç'), '18:00');
    await fireEvent.changeText(screen.getByLabelText('Pazar bitiş'), '24:00');
    await fireEvent.changeText(screen.getByLabelText('Pazar notu'), ' Akşam ');
    await fireEvent.press(screen.getByText('Kaydet'));
    await waitFor(() => expect(body).toBeDefined());
    expect(body!.slots).toEqual([
      { weekday: 1, start: '09:00', end: '18:30', kind: 'AVAILABLE' },
      { weekday: 6, start: '00:00', end: '24:00', kind: 'UNAVAILABLE' },
      { weekday: 7, start: '18:00', end: '24:00', kind: 'AVAILABLE', note: 'Akşam' },
    ]);
    expect(await screen.findByText('Haftalık müsaitliğiniz kaydedildi.')).toBeTruthy();
  });

  it('hatalı saatle göndermez', async () => {
    await seedSession();
    const f = fakeFetch({ 'GET /me': me, 'GET /me/access': access(STAFF), 'GET /availability/mine': { weekly: [slot()], dates: [] } });
    await renderWithSession(<AvailabilityScreen />, f.impl);
    await fireEvent.changeText(await screen.findByLabelText('Pazartesi bitiş'), '08:00');
    await fireEvent.press(screen.getByText('Kaydet'));
    expect(await screen.findByText(/^Pazartesi: Bitiş saati/)).toBeTruthy();
    expect(f.calls.some((c) => c.method === 'PUT')).toBe(false);
  });

  it('tek seferlik kayıt ekler ve siler', async () => {
    await seedSession();
    let added: Record<string, string> | undefined;
    let deleted = false;
    const tomorrow = dayKey(addDays(new Date(), 1));
    const f = fakeFetch({
      'GET /me': me,
      'GET /me/access': access(STAFF),
      'GET /availability/mine': { weekly: [], dates: [slot({ id: 'd1', weekday: null, date: '2027-01-05', start: '00:00', end: '24:00', kind: 'UNAVAILABLE', note: 'Sınav' })] },
      'POST /availability/mine/dates': (c) => {
        added = c.body as Record<string, string>;
        return { body: { weekly: [], dates: [] } };
      },
      'DELETE /availability/mine/d1': () => {
        deleted = true;
        return { body: { weekly: [], dates: [] } };
      },
    });
    await renderWithSession(<AvailabilityScreen />, f.impl);
    expect(await screen.findByText(/ · Tüm gün$/)).toBeTruthy();
    expect(screen.getByText('Sınav')).toBeTruthy();
    expect(screen.getByText(/haftalık kayıtlarınızın yerine geçer/)).toBeTruthy();

    // Yarın 14:00–18:00 uygunum.
    await fireEvent.press(screen.getByLabelText('Tarih bir gün sonra'));
    const form = screen.getByLabelText('Tek seferlik kayıt ekle');
    await fireEvent.press(within(form).getByLabelText('Uygunum'));
    await fireEvent.press(within(form).getByLabelText('Saat aralığı'));
    await fireEvent.changeText(screen.getByLabelText('Tek seferlik başlangıç'), '14:00');
    await fireEvent.changeText(screen.getByLabelText('Tek seferlik bitiş'), '18:00');
    await fireEvent.press(within(form).getByText('Ekle'));
    await waitFor(() => expect(added).toEqual({ date: tomorrow, kind: 'AVAILABLE', start: '14:00', end: '18:00' }));

    await fireEvent.press(screen.getByText('Sil'));
    await waitFor(() => expect(deleted).toBe(true));
  });

  it('tek seferlik tüm gün uygun değilim gönderir', async () => {
    await seedSession();
    let added: unknown;
    const f = fakeFetch({
      'GET /me': me,
      'GET /me/access': access(STAFF),
      'GET /availability/mine': { weekly: [], dates: [] },
      'POST /availability/mine/dates': (c) => {
        added = c.body;
        return { body: { weekly: [], dates: [] } };
      },
    });
    await renderWithSession(<AvailabilityScreen />, f.impl);
    await fireEvent.changeText(await screen.findByLabelText('Tek seferlik not'), 'Düğün');
    await fireEvent.press(screen.getByText('Ekle'));
    await waitFor(() => expect(added).toEqual({ date: dayKey(new Date()), kind: 'UNAVAILABLE', start: '00:00', end: '24:00', note: 'Düğün' }));
  });
});

describe('açık vardiyalar (personel)', () => {
  it('notla başvurur; bildirimden gelinen vardiyayı öne alır', async () => {
    await seedSession();
    let body: unknown;
    const f = fakeFetch({
      'GET /me': me,
      'GET /me/access': access(STAFF),
      'GET /open-shifts/available': [
        available({ id: 'o0', startsAt: at(1, 9), endsAt: at(1, 17), note: null }),
        available({ availability: { status: 'UNAVAILABLE', message: 'Siz Cmt tüm gün uygun olmadığını bildirdi.' } }),
      ],
      'POST /open-shifts/o1/apply': (c) => {
        body = c.body;
        return { body: { applied: true } };
      },
    });
    await renderWithSession(<OpenShiftsScreen focusId="o1" />, f.impl);
    expect(await screen.findByText('Hafta sonu yoğunluğu')).toBeTruthy();
    const cards = screen.getAllByLabelText(/^Açık vardiya /);
    expect(within(cards[0]).getByText('Hafta sonu yoğunluğu')).toBeTruthy();
    expect(within(cards[0]).getByText('Siz Cmt tüm gün uygun olmadığınızı bildirdiniz.')).toBeTruthy();
    await fireEvent.changeText(within(cards[0]).getByLabelText('Başvuru notu'), ' 20:00e kadar ');
    await fireEvent.press(within(cards[0]).getByText('Başvur'));
    await waitFor(() => expect(body).toEqual({ note: '20:00e kadar' }));
  });

  it('çakışma varsa başvuruyu kapatır, başvurulmuşu geri çektirir, sonuçları gösterir', async () => {
    await seedSession();
    let withdrawn = false;
    const applied = { id: 'x', status: 'APPLIED' as const, note: 'Gelebilirim', createdAt: new Date().toISOString(), decidedAt: null };
    const f = fakeFetch({
      'GET /me': me,
      'GET /me/access': access(STAFF),
      'GET /open-shifts/available': [
        available({ id: 'c1', canApply: false, conflict: 'Sizin aynı saatlerde başka bir vardiyanız var.' }),
        available({ id: 'a1', myApplication: applied, canApply: false }),
        available({ id: 'f1', state: 'FILLED', status: 'FILLED', canApply: false, filledByMe: true, myApplication: { ...applied, status: 'SELECTED' } }),
        available({ id: 'n1', state: 'FILLED', status: 'FILLED', canApply: false, myApplication: { ...applied, status: 'NOT_SELECTED' } }),
        available({ id: 'k1', state: 'CANCELLED', status: 'CANCELLED', canApply: false, myApplication: { ...applied, status: 'NOT_SELECTED' } }),
        available({ id: 'p1', state: 'PAST', canApply: false }),
      ],
      'POST /open-shifts/a1/withdraw': () => {
        withdrawn = true;
        return { body: { withdrawn: true } };
      },
    });
    await renderWithSession(<OpenShiftsScreen />, f.impl);
    expect(await screen.findByText('Başvuramazsınız: Sizin aynı saatlerde başka bir vardiyanız var.')).toBeTruthy();
    const apply = screen.getByRole('button', { name: 'Başvur' });
    expect(apply.props.accessibilityState.disabled).toBe(true);
    expect(screen.queryByLabelText('Başvuru notu')).toBeNull();
    expect(screen.getByText('Başvurdunuz')).toBeTruthy();
    expect(screen.getByText('Size verildi')).toBeTruthy();
    expect(screen.getByText('Başka birine verildi')).toBeTruthy();
    expect(screen.getByText('Kaldırıldı')).toBeTruthy();
    expect(screen.getByText('Süresi geçti')).toBeTruthy();
    expect(screen.getByText('Sonuçlananlar')).toBeTruthy();
    await fireEvent.press(screen.getByText('Geri çek'));
    await waitFor(() => expect(withdrawn).toBe(true));
  });

  const linkRoutes = {
    'GET /me': me,
    'GET /me/access': access(STAFF),
    'GET /shifts': [],
    'GET /shift-requests/mine': [],
    'GET /open-shifts/available': [available(), available({ id: 'o2', canApply: false })],
    'GET /notifications/unread-count': { unread: 0 },
  };

  it('Vardiyam ekranından açılır, başvurulabilecek sayıyı gösterir', async () => {
    await seedSession();
    const f = fakeFetch(linkRoutes);
    await renderWithSession(<ShiftsScreen />, f.impl);
    await fireEvent.press(await screen.findByText('Açık vardiyalar (1)'));
    expect(router().push).toHaveBeenCalledWith('/acik-vardiyalar');
    await fireEvent.press(screen.getByText('Müsaitliğim'));
    expect(router().push).toHaveBeenCalledWith('/musaitlik');
  });

  it('ana ekrandan açılır', async () => {
    await seedSession();
    const f = fakeFetch(linkRoutes);
    await renderWithSession(<HomeScreen />, f.impl);
    await fireEvent.press(await screen.findByLabelText('Müsaitliğim'));
    expect(router().push).toHaveBeenCalledWith('/musaitlik');
    await fireEvent.press(screen.getByLabelText('Açık vardiyalar'));
    expect(router().push).toHaveBeenLastCalledWith('/acik-vardiyalar');
  });
});

describe('yönetici: açık vardiyalar', () => {
  afterEach(() => jest.restoreAllMocks());

  it('uygun olmadığını bildiren kişiyi onayla seçer (Yine de seç)', async () => {
    await seedSession();
    const bodies: unknown[] = [];
    const alert = jest.spyOn(Alert, 'alert');
    const f = fakeFetch({
      'GET /me': me,
      'GET /me/access': access(SHIFT_MANAGER),
      'GET /open-shifts?state=OPEN': [
        managed({ id: 'o0', applications: [], applicantCount: 0 }),
        managed({
          applications: [
            application({ availability: { status: 'UNAVAILABLE', message: 'Mehmet Kaya Cmt tüm gün uygun olmadığını bildirdi.' } }),
            application({ id: 'app2', membershipId: 'm3', fullName: 'Zeynep Ak', conflict: 'Zeynep Ak aynı saatlerde başka bir vardiyada.' }),
          ] as never,
        }),
      ],
      'POST /open-shifts/o1/select': (c) => {
        bodies.push(c.body);
        if (!(c.body as { allowUnavailable?: boolean }).allowUnavailable) {
          return { status: 409, body: { statusCode: 409, code: 'AVAILABILITY', message: 'Mehmet Kaya Cmt tüm gün uygun olmadığını bildirdi.' } };
        }
        return { body: managed({ status: 'FILLED', state: 'FILLED', filledName: 'Mehmet Kaya' }) };
      },
    });
    await renderWithSession(<OpenShiftApprovalsScreen focusId="o1" />, f.impl);
    expect(await screen.findByText('Açık (1)')).toBeTruthy();
    const cards = screen.getAllByLabelText(/^Açık vardiya Merkez/);
    expect(within(cards[0]).getByText('Mehmet Kaya')).toBeTruthy();
    expect(screen.getByText('Uyarı: Mehmet Kaya Cmt tüm gün uygun olmadığını bildirdi.')).toBeTruthy();
    expect(screen.getByText('Seçilemez: Zeynep Ak aynı saatlerde başka bir vardiyada.')).toBeTruthy();
    const zeynep = screen.getByLabelText('Zeynep Ak başvurusu');
    expect(within(zeynep).getByRole('button', { name: 'Seç' }).props.accessibilityState.disabled).toBe(true);

    await fireEvent.press(within(screen.getByLabelText('Mehmet Kaya başvurusu')).getByText('Seç'));
    await waitFor(() => expect(alert).toHaveBeenCalled());
    const [title, message, buttons] = alert.mock.calls[0] as [string, string, { text: string; onPress?: () => void }[]];
    expect(title).toBe('Uygunluk uyarısı');
    expect(message).toMatch(/Mehmet Kaya yine de seçilsin mi\?$/);
    // Uyarı penceresi açıkken aynı hata kartta ayrıca gösterilmez.
    expect(screen.queryByText('Mehmet Kaya Cmt tüm gün uygun olmadığını bildirdi.')).toBeNull();
    buttons.find((b) => b.text === 'Yine de seç')!.onPress!();
    await waitFor(() => expect(bodies).toEqual([{ applicationId: 'app1' }, { applicationId: 'app1', allowUnavailable: true }]));
  });

  it('yayından kaldırmadan önce sorar', async () => {
    await seedSession();
    let cancelled = false;
    const alert = jest.spyOn(Alert, 'alert');
    const f = fakeFetch({
      'GET /me': me,
      'GET /me/access': access(SHIFT_MANAGER),
      'GET /open-shifts?state=OPEN': [managed()],
      'POST /open-shifts/o1/cancel': () => {
        cancelled = true;
        return { body: managed({ status: 'CANCELLED', state: 'CANCELLED' }) };
      },
    });
    await renderWithSession(<OpenShiftApprovalsScreen />, f.impl);
    await fireEvent.press(await screen.findByText('Yayından kaldır'));
    expect(cancelled).toBe(false);
    const [, message, buttons] = alert.mock.calls[0] as [string, string, { text: string; onPress?: () => void }[]];
    expect(message).toMatch(/1 kişi başvurdu/);
    buttons.find((b) => b.text === 'Yayından kaldır')!.onPress!();
    await waitFor(() => expect(cancelled).toBe(true));
  });

  it('sonuçlanan sekmesini ve sonuçlanmış bildirimi gösterir', async () => {
    await seedSession();
    const f = fakeFetch({
      'GET /me': me,
      'GET /me/access': access(SHIFT_MANAGER),
      'GET /open-shifts?state=OPEN': [],
      'GET /open-shifts?state=DONE': [
        managed({ status: 'FILLED', state: 'FILLED', filledName: 'Mehmet Kaya', applications: [application({ status: 'SELECTED' }), application({ id: 'app2', fullName: 'Zeynep Ak', status: 'NOT_SELECTED' })] as never }),
      ],
    });
    await renderWithSession(<OpenShiftApprovalsScreen focusId="o1" />, f.impl);
    expect(await screen.findByText('Bu açık vardiya artık açık değil: verildi: mehmet kaya.')).toBeTruthy();
    await fireEvent.press(screen.getByText('Sonuçlanan'));
    expect(await screen.findByText('Verildi: Mehmet Kaya')).toBeTruthy();
    expect(screen.getByText('Seçildi')).toBeTruthy();
    expect(screen.getByText('Seçilmedi')).toBeTruthy();
    expect(screen.queryByText('Seç')).toBeNull();
    expect(screen.queryByText('Yayından kaldır')).toBeNull();
  });

  it('personele kapalı', async () => {
    await seedSession();
    const f = fakeFetch({ 'GET /me': me, 'GET /me/access': access(STAFF) });
    await renderWithSession(<OpenShiftApprovalsScreen />, f.impl);
    expect(await screen.findByText('Bu ekran yöneticiler için')).toBeTruthy();
    expect(f.calls.some((c) => c.path.startsWith('/open-shifts'))).toBe(false);
  });

  const shiftAt = (over: object) => ({
    branchId: 'b1',
    branchName: 'Merkez',
    startsAt: new Date().toISOString(),
    endsAt: new Date(Date.now() + 3_600_000).toISOString(),
    note: null,
    ...over,
  });

  it('vardiya planında müsaitlik uyarısını ve açık vardiya bağlantısını gösterir', async () => {
    await seedSession();
    const f = fakeFetch({
      'GET /me': me,
      'GET /me/access': access(SHIFT_MANAGER),
      'GET /me/branches?permission=SHIFT_MANAGE': [{ id: 'b1', name: 'Merkez', businessId: 'x1', businessName: 'Deneme Kafe' }],
      'GET /shifts': [
        shiftAt({ id: 's1', membershipId: 'm2', personName: 'Mehmet Kaya', availability: { status: 'OUTSIDE', message: 'Mehmet Kaya Pzt yalnız 09:00–12:00 uygun olduğunu bildirdi.' } }),
        shiftAt({ id: 's2', membershipId: 'm3', personName: 'Zeynep Ak', availability: { status: 'OK', message: null } }),
      ],
      'GET /shift-requests?state=OPEN': [],
    });
    await renderWithSession(<ShiftPlanScreen />, f.impl);
    expect(await screen.findByText('Uyarı: Mehmet Kaya Pzt yalnız 09:00–12:00 uygun olduğunu bildirdi.')).toBeTruthy();
    expect(screen.queryByLabelText('Zeynep Ak müsaitlik uyarısı')).toBeNull();
    await fireEvent.press(screen.getByText('Açık vardiyalar'));
    expect(router().push).toHaveBeenCalledWith('/acik-vardiya-onay');
  });

  it('ana ekranda bekleyen başvurulu açık vardiyaları sayar', async () => {
    await seedSession();
    const f = fakeFetch({
      'GET /me': me,
      'GET /me/access': access(SHIFT_MANAGER),
      'GET /shift-requests?state=OPEN': [],
      'GET /open-shifts?state=OPEN': [managed(), managed({ id: 'o2', applications: [] })],
      'GET /notifications/unread-count': { unread: 0 },
    });
    await renderWithSession(<HomeScreen />, f.impl);
    await fireEvent.press(await screen.findByLabelText('Açık vardiya başvuruları, 1 bekleyen'));
    expect(router().push).toHaveBeenCalledWith('/acik-vardiya-onay');
  });
});

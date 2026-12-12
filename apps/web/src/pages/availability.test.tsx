import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { MyAvailability, OpenShift, OpenShiftApplication, OpenShiftApplicationStatus, Shift, StaffOpenShift } from '../api/types';
import { availabilityWarning, dayRowsError, staffOpenShiftStatus } from '../lib/availability';
import { addDays, dayKey, fmtDay, fmtLongDay, startOfWeek, timeOf } from '../lib/format';
import { ACCOUNT_ID, BRANCH_ID, ownerAccess, reply, signedInRoutes, staffAccess } from '../test/fakeApi';
import { renderApp } from '../test/render';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };

function at(daysFromToday: number, hour: number) {
  const d = addDays(new Date(), daysFromToday);
  d.setHours(hour, 0, 0, 0);
  return d.toISOString();
}

const cardName = (startsAt: string, endsAt: string) => `${fmtLongDay(startsAt)} ${timeOf(startsAt)}–${timeOf(endsAt)} açık vardiya`;

const AVAILABILITY_409 = (message: string) =>
  reply(409, { statusCode: 409, code: 'AVAILABILITY', message, availability: { status: 'UNAVAILABLE', message } });

// ---------------------------------------------------------------------------

describe('müsaitlik: ortak mantık', () => {
  it('günün aralıklarını denetler, uyarı ve durum metinlerini verir', () => {
    expect(dayRowsError(1, [{ start: '09:00', end: '17:00' }, { start: '16:00', end: '24:00' }])).toBe('Pazartesi günündeki saatler birbiriyle çakışıyor.');
    expect(dayRowsError(2, [{ start: '18:00', end: '09:00' }])).toBe('Salı: bitiş saati başlangıçtan sonra olmalı.');
    expect(dayRowsError(3, [{ start: '09:00', end: '12:00' }, { start: '12:00', end: '24:00' }])).toBeNull();
    expect(availabilityWarning({ status: 'OK', message: null })).toBeNull();
    expect(availabilityWarning({ status: 'OUTSIDE', message: 'Uygun saatlerin dışında.' })).toBe('Uygun saatlerin dışında.');
    const base = staffOpen();
    expect(staffOpenShiftStatus(base)).toBeNull();
    expect(staffOpenShiftStatus({ ...base, myApplication: app('APPLIED') })?.label).toBe('Başvurdunuz');
    expect(staffOpenShiftStatus({ ...base, status: 'FILLED', state: 'FILLED', filledByMe: true })?.label).toBe('Size verildi');
    expect(staffOpenShiftStatus({ ...base, status: 'FILLED', state: 'FILLED', myApplication: app('NOT_SELECTED') })?.label).toBe('Başka birine verildi');
    expect(staffOpenShiftStatus({ ...base, status: 'CANCELLED', state: 'CANCELLED', myApplication: app('NOT_SELECTED') })?.label).toBe('Kaldırıldı');
    expect(staffOpenShiftStatus({ ...base, state: 'PAST' })?.label).toBe('Süresi geçti');
  });
});

// ---------------------------------------------------------------------------

describe('personel (V1 mobil web): müsaitliğim', () => {
  const tomorrow = dayKey(addDays(new Date(), 1));
  const mine: MyAvailability = {
    weekly: [
      { id: 'w1', weekday: 1, date: null, start: '09:00', end: '17:00', kind: 'AVAILABLE', note: null },
      { id: 'w2', weekday: 2, date: null, start: '00:00', end: '24:00', kind: 'UNAVAILABLE', note: 'Okul' },
    ],
    dates: [{ id: 'd1', weekday: null, date: tomorrow, start: '00:00', end: '24:00', kind: 'UNAVAILABLE', note: 'Sınav' }],
  };
  const routes = (extra: Record<string, unknown> = {}) => ({
    ...signedInRoutes(staffAccess()),
    'GET /availability/mine': mine,
    ...extra,
  });

  it('haftalık kayıtları yükler, değiştirir ve bütünüyle kaydeder', async () => {
    const { api } = renderApp('/m/musaitlik', { ...signedIn, routes: routes({ 'PUT /availability/mine/weekly': mine }) });
    const monday = await screen.findByRole('region', { name: 'Pazartesi' });
    expect(within(monday).getByLabelText('Başlangıç')).toHaveValue('09:00');
    expect(within(monday).getByRole('button', { name: 'Uygunum' })).toHaveAttribute('aria-pressed', 'true');
    const tuesday = screen.getByRole('region', { name: 'Salı' });
    expect(within(tuesday).getByLabelText('Tüm gün uygun değilim')).toBeChecked();
    expect(within(tuesday).getByLabelText('Not (isteğe bağlı)')).toHaveValue('Okul');
    expect(screen.getByText(/o günün haftalık kaydının yerine geçer/)).toBeInTheDocument();

    // Pazartesi akşamı ikinci aralık: gece yarısına kadar uygun değil.
    await userEvent.click(within(monday).getByRole('button', { name: 'Pazartesi için aralık ekle' }));
    const starts = within(monday).getAllByLabelText('Başlangıç');
    const ends = within(monday).getAllByLabelText('Bitiş');
    fireEvent.change(starts[1], { target: { value: '18:00' } });
    fireEvent.change(ends[1], { target: { value: '00:00' } });
    await userEvent.click(within(monday).getAllByRole('button', { name: 'Uygun değilim' })[1]);
    // Çarşamba tüm gün uygun değil.
    await userEvent.click(within(screen.getByRole('region', { name: 'Çarşamba' })).getByLabelText('Tüm gün uygun değilim'));

    await userEvent.click(screen.getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PUT', '/availability/mine/weekly')).toHaveLength(1));
    expect(api.find('PUT', '/availability/mine/weekly')[0].body).toEqual({
      slots: [
        { weekday: 1, start: '09:00', end: '17:00', kind: 'AVAILABLE' },
        { weekday: 1, start: '18:00', end: '24:00', kind: 'UNAVAILABLE' },
        { weekday: 2, start: '00:00', end: '24:00', kind: 'UNAVAILABLE', note: 'Okul' },
        { weekday: 3, start: '00:00', end: '24:00', kind: 'UNAVAILABLE' },
      ],
    });
    expect(await screen.findByText('Haftalık müsaitliğiniz kaydedildi.')).toBeInTheDocument();
  });

  it('çakışan aralıkları göndermeden uyarır', async () => {
    const { api } = renderApp('/m/musaitlik', { ...signedIn, routes: routes() });
    const monday = await screen.findByRole('region', { name: 'Pazartesi' });
    await userEvent.click(within(monday).getByRole('button', { name: 'Pazartesi için aralık ekle' }));
    await userEvent.click(screen.getByRole('button', { name: 'Kaydet' }));
    expect(await screen.findByText('Pazartesi günündeki saatler birbiriyle çakışıyor.')).toBeInTheDocument();
    expect(api.find('PUT', '/availability/mine/weekly')).toHaveLength(0);
  });

  it('tek seferlik kayıt ekler ve siler', async () => {
    const later = dayKey(addDays(new Date(), 5));
    const { api } = renderApp('/m/musaitlik', {
      ...signedIn,
      routes: routes({ 'POST /availability/mine/dates': mine, 'DELETE /availability/mine/d1': { ...mine, dates: [] } }),
    });
    const form = await screen.findByRole('form', { name: 'Tek seferlik kayıt ekle' });
    fireEvent.change(within(form).getByLabelText('Tarih'), { target: { value: later } });
    await userEvent.click(within(form).getByLabelText('Tüm gün'));
    fireEvent.change(within(form).getByLabelText('Başlangıç'), { target: { value: '12:00' } });
    fireEvent.change(within(form).getByLabelText('Bitiş'), { target: { value: '15:00' } });
    await userEvent.type(within(form).getByLabelText('Not (isteğe bağlı)'), 'Doktor');
    await userEvent.click(within(form).getByRole('button', { name: 'Ekle' }));
    await waitFor(() => expect(api.find('POST', '/availability/mine/dates')).toHaveLength(1));
    expect(api.find('POST', '/availability/mine/dates')[0].body).toEqual({ date: later, start: '12:00', end: '15:00', kind: 'UNAVAILABLE', note: 'Doktor' });

    await userEvent.click(screen.getByRole('button', { name: /Tüm gün kaydını sil$/ }));
    await waitFor(() => expect(api.find('DELETE', '/availability/mine/d1')).toHaveLength(1));
  });

  it('ana ekrandan ve Vardiyam ekranından açılır', async () => {
    renderApp('/m/vardiya', {
      ...signedIn,
      routes: routes({ 'GET /shifts': [], 'GET /shift-requests/mine': [], 'GET /open-shifts/available': [staffOpen(), staffOpen({ id: 'o2', canApply: false })] }),
    });
    expect(await screen.findByRole('link', { name: 'Açık vardiyalar (1)' })).toHaveAttribute('href', '/m/acik-vardiyalar');
    await userEvent.click(screen.getByRole('link', { name: 'Müsaitliğim' }));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/m/musaitlik'));
    expect(await screen.findByRole('region', { name: 'Pazartesi' })).toBeInTheDocument();
  });
});

// ---------------------------------------------------------------------------

function app(status: OpenShiftApplicationStatus) {
  return { id: 'a1', status, note: null, createdAt: at(0, 8), decidedAt: null };
}

function staffOpen(over: Partial<StaffOpenShift> = {}): StaffOpenShift {
  return {
    id: 'o1', branchId: BRANCH_ID, branchName: 'Kadıköy', businessName: 'Yılmaz Kafe', startsAt: at(3, 18), endsAt: at(3, 23), note: 'Akşam servisi',
    status: 'OPEN', state: 'OPEN', filledShiftId: null, filledAt: null, cancelledAt: null, createdAt: at(0, 8),
    filledByMe: false, myApplication: null, canApply: true, conflict: null, availability: { status: 'OK', message: null }, ...over,
  };
}

describe('personel (V1 mobil web): açık vardiyalar', () => {
  const routes = (list: StaffOpenShift[], extra: Record<string, unknown> = {}) => ({
    ...signedInRoutes(staffAccess()),
    'GET /open-shifts/available': list,
    ...extra,
  });

  it('notla başvurur; müsaitlik uyarısını gösterir', async () => {
    const o = staffOpen({ availability: { status: 'OUTSIDE', message: 'Siz bu gün yalnız 09:00–17:00 arası uygunsunuz.' } });
    const { api } = renderApp('/m/acik-vardiyalar', { ...signedIn, routes: routes([o], { 'POST /open-shifts/o1/apply': { applied: true } }) });
    const card = await screen.findByRole('region', { name: cardName(o.startsAt, o.endsAt) });
    expect(within(card).getByText('Akşam servisi')).toBeInTheDocument();
    expect(within(card).getByText('Siz bu gün yalnız 09:00–17:00 arası uygunsunuz.')).toBeInTheDocument();
    await userEvent.click(within(card).getByRole('button', { name: 'Başvur' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText('Not (isteğe bağlı)'), '19:00 gibi gelebilirim');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Başvur' }));
    await waitFor(() => expect(api.find('POST', '/open-shifts/o1/apply')).toHaveLength(1));
    expect(api.find('POST', '/open-shifts/o1/apply')[0].body).toEqual({ note: '19:00 gibi gelebilirim' });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('başvuruyu geri çeker; çakışma varsa başvurulamaz; sonuçları gösterir', async () => {
    const applied = staffOpen({ myApplication: app('APPLIED') });
    const blocked = staffOpen({ id: 'o2', startsAt: at(4, 9), endsAt: at(4, 17), canApply: false, conflict: 'Sizin bu saatlerde başka bir vardiyanız var.' });
    const won = staffOpen({ id: 'o3', startsAt: at(-2, 9), endsAt: at(-2, 17), status: 'FILLED', state: 'FILLED', filledByMe: true, myApplication: app('SELECTED') });
    const lost = staffOpen({ id: 'o4', startsAt: at(-3, 9), endsAt: at(-3, 17), status: 'FILLED', state: 'FILLED', myApplication: app('NOT_SELECTED') });
    const gone = staffOpen({ id: 'o5', startsAt: at(-4, 9), endsAt: at(-4, 17), status: 'CANCELLED', state: 'CANCELLED', myApplication: app('NOT_SELECTED') });
    const { api } = renderApp('/m/acik-vardiyalar', {
      ...signedIn,
      routes: routes([applied, blocked, won, lost, gone], { 'POST /open-shifts/o1/withdraw': { withdrawn: true } }),
    });
    const card = await screen.findByRole('region', { name: cardName(applied.startsAt, applied.endsAt) });
    expect(within(card).getByText('Başvurdunuz')).toBeInTheDocument();
    await userEvent.click(within(card).getByRole('button', { name: 'Başvuruyu geri çek' }));
    await waitFor(() => expect(api.find('POST', '/open-shifts/o1/withdraw')).toHaveLength(1));

    const blockedCard = screen.getByRole('region', { name: cardName(blocked.startsAt, blocked.endsAt) });
    expect(within(blockedCard).getByText('Başvuramazsınız: Sizin bu saatlerde başka bir vardiyanız var.')).toBeInTheDocument();
    expect(within(blockedCard).getByRole('button', { name: 'Başvur' })).toBeDisabled();

    expect(within(screen.getByRole('region', { name: cardName(won.startsAt, won.endsAt) })).getByText('Size verildi')).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: cardName(lost.startsAt, lost.endsAt) })).getByText('Başka birine verildi')).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: cardName(gone.startsAt, gone.endsAt) })).getByText('Kaldırıldı')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Sonuçlananlar' })).toBeInTheDocument();
  });

  it('bildirimden gelinen vardiyayı öne alır; listede yoksa söyler', async () => {
    const first = staffOpen();
    const second = staffOpen({ id: 'o2', startsAt: at(5, 9), endsAt: at(5, 17) });
    const { unmount } = renderApp('/m/acik-vardiyalar?id=o2', { ...signedIn, routes: routes([first, second]) });
    const cards = await screen.findAllByRole('region', { name: /açık vardiya$/ });
    expect(cards[0]).toHaveAccessibleName(cardName(second.startsAt, second.endsAt));
    unmount();
    renderApp('/m/acik-vardiyalar?id=yok', { ...signedIn, routes: routes([first]) });
    expect(await screen.findByText('Bu açık vardiya artık listede yok.')).toBeInTheDocument();
  });

  it('ana ekranda kart ve başvurulabilecek sayı görünür', async () => {
    renderApp('/m', { ...signedIn, routes: routes([staffOpen(), staffOpen({ id: 'o2' })]) });
    const card = await screen.findByRole('region', { name: 'Açık vardiyalar' });
    expect(await within(card).findByText('2 vardiya başvuruya açık.')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Müsaitliğim' })).toBeInTheDocument();
  });
});

// ---------------------------------------------------------------------------

function application(over: Partial<OpenShiftApplication> = {}): OpenShiftApplication {
  return {
    id: 'a1', membershipId: 'm-staff', fullName: 'Ayşe Yılmaz', status: 'APPLIED', note: null, createdAt: at(0, 9), decidedAt: null,
    conflict: null, availability: { status: 'OK', message: null }, ...over,
  };
}

function openShift(over: Partial<OpenShift> = {}): OpenShift {
  return {
    id: 'o1', branchId: BRANCH_ID, branchName: 'Kadıköy', businessName: 'Yılmaz Kafe', startsAt: at(3, 18), endsAt: at(3, 23), note: 'Akşam servisi',
    status: 'OPEN', state: 'OPEN', filledShiftId: null, filledAt: null, cancelledAt: null, createdAt: at(0, 8),
    filledMembershipId: null, filledName: null, applicantCount: 0, applications: [], ...over,
  };
}

describe('yönetici (V2 panel): açık vardiyalar', () => {
  const routes = (open: OpenShift[], done: OpenShift[] = [], extra: Record<string, unknown> = {}) => ({
    ...signedInRoutes(ownerAccess()),
    'GET /open-shifts': (req: { query: URLSearchParams }) => (req.query.get('state') === 'DONE' ? done : open),
    ...extra,
  });

  it('açık vardiya yayınlar (bitiş önceyse ertesi gün); menüde görünür', async () => {
    const { api } = renderApp('/panel/acik-vardiyalar', { ...signedIn, routes: routes([], [], { 'POST /open-shifts': openShift() }) });
    expect(await screen.findByText('Açık vardiya yok')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Açık vardiya yayınla' }));
    const dialog = await screen.findByRole('dialog');
    const day = dayKey(addDays(new Date(), 2));
    fireEvent.change(within(dialog).getByLabelText('Gün'), { target: { value: day } });
    fireEvent.change(within(dialog).getByLabelText('Başlangıç'), { target: { value: '22:00' } });
    fireEvent.change(within(dialog).getByLabelText('Bitiş'), { target: { value: '06:00' } });
    expect(within(dialog).getByText('Ertesi gün biter.')).toBeInTheDocument();
    await userEvent.type(within(dialog).getByLabelText('Not'), 'Gece');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Yayınla' }));
    await waitFor(() => expect(api.find('POST', '/open-shifts')).toHaveLength(1));
    const body = api.find('POST', '/open-shifts')[0].body;
    expect(body).toMatchObject({ branchId: BRANCH_ID, note: 'Gece' });
    expect(dayKey(new Date(body.startsAt))).toBe(day);
    expect(timeOf(body.startsAt)).toBe('22:00');
    expect(new Date(body.endsAt).getTime() - new Date(body.startsAt).getTime()).toBe(8 * 3_600_000);

    await userEvent.click(screen.getByRole('button', { name: 'Menüyü aç' }));
    const nav = await screen.findByRole('navigation', { name: 'Ana menü' });
    expect(within(nav).getByText('Açık vardiyalar')).toBeInTheDocument();
  });

  it('başvuranı seçer; kişi uygun değilse onay sorar ve "Yine de ata" ile yineler', async () => {
    const o = openShift({
      applicantCount: 2,
      applications: [
        application({ note: 'Gelebilirim', availability: { status: 'UNAVAILABLE', message: 'Ayşe Yılmaz bu gün uygun olmadığını bildirdi.' } }),
        application({ id: 'a2', membershipId: 'm-2', fullName: 'Can Demir', conflict: 'Can Demir bu saatlerde başka bir vardiyada.' }),
      ],
    });
    const { api } = renderApp('/panel/acik-vardiyalar', {
      ...signedIn,
      routes: routes([o], [], {
        'POST /open-shifts/o1/select': (req: { body: { allowUnavailable?: boolean } }) =>
          req.body.allowUnavailable ? { ...o, status: 'FILLED', state: 'FILLED' } : AVAILABILITY_409('Ayşe Yılmaz bu gün uygun olmadığını bildirdi.'),
      }),
    });
    const card = await screen.findByRole('region', { name: cardName(o.startsAt, o.endsAt) });
    const ayse = within(card).getByRole('listitem', { name: 'Ayşe Yılmaz başvurusu' });
    expect(within(ayse).getByText('“Gelebilirim”')).toBeInTheDocument();
    expect(within(ayse).getByText('Ayşe Yılmaz bu gün uygun olmadığını bildirdi.')).toBeInTheDocument();
    const can = within(card).getByRole('listitem', { name: 'Can Demir başvurusu' });
    expect(within(can).getByText('Seçilemez: Can Demir bu saatlerde başka bir vardiyada.')).toBeInTheDocument();
    expect(within(can).getByRole('button', { name: 'Seç' })).toBeDisabled();

    await userEvent.click(within(ayse).getByRole('button', { name: 'Seç' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/Ayşe Yılmaz bu gün uygun olmadığını bildirdi\. Yine de atamak istiyor musunuz\?/)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Yine de ata' }));
    await waitFor(() => expect(api.find('POST', '/open-shifts/o1/select')).toHaveLength(2));
    expect(api.find('POST', '/open-shifts/o1/select').map((c) => c.body)).toEqual([{ applicationId: 'a1' }, { applicationId: 'a1', allowUnavailable: true }]);
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('başka bir 409 hatasını kartta gösterir; yayından kaldırır', async () => {
    const o = openShift({ applicantCount: 1, applications: [application()] });
    const { api } = renderApp('/panel/acik-vardiyalar', {
      ...signedIn,
      routes: routes([o], [], {
        'POST /open-shifts/o1/select': reply(409, { message: 'Bu vardiyaya zaten biri seçildi.' }),
        'POST /open-shifts/o1/cancel': { ...o, status: 'CANCELLED', state: 'CANCELLED' },
      }),
    });
    const card = await screen.findByRole('region', { name: cardName(o.startsAt, o.endsAt) });
    await userEvent.click(within(card).getByRole('button', { name: 'Seç' }));
    expect(await within(card).findByText('Bu vardiyaya zaten biri seçildi.')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await userEvent.click(within(card).getByRole('button', { name: 'Yayından kaldır' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/başvuran 1 kişiye bildirim gider/)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Yayından kaldır' }));
    await waitFor(() => expect(api.find('POST', '/open-shifts/o1/cancel')).toHaveLength(1));
  });

  it('bildirimdeki vardiya sonuçlanmışsa söyler; Sonuçlanan sekmesi geçmişi gösterir', async () => {
    const filled = openShift({ id: 'o9', status: 'FILLED', state: 'FILLED', filledName: 'Ayşe Yılmaz', applications: [application({ status: 'SELECTED' })] });
    const { api } = renderApp('/panel/acik-vardiyalar?id=o9', { ...signedIn, routes: routes([], [filled]) });
    expect(await screen.findByText('Bu açık vardiya artık açık değil: verildi (Ayşe Yılmaz).')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('tab', { name: 'Sonuçlanan' }));
    const card = await screen.findByRole('region', { name: cardName(filled.startsAt, filled.endsAt) });
    expect(within(card).getByText('Verildi: Ayşe Yılmaz')).toBeInTheDocument();
    expect(within(card).getByText('Seçildi')).toBeInTheDocument();
    expect(within(card).queryByRole('button', { name: 'Seç' })).not.toBeInTheDocument();
    expect(api.find('GET', '/open-shifts').some((c) => c.query.get('state') === 'DONE')).toBe(true);
  });

  it('yetkisi olmayan bağlantıyla gelirse panele döner', async () => {
    const access = ownerAccess();
    access.role = { ...access.role, isOwner: false };
    delete access.permissions.SHIFT_MANAGE;
    renderApp('/panel/acik-vardiyalar', { ...signedIn, routes: { ...signedInRoutes(access) } });
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent(/^\/panel$/));
  });
});

// ---------------------------------------------------------------------------

describe('yönetici (V2 panel): vardiya planında müsaitlik', () => {
  const monday = startOfWeek(new Date());
  const people = [
    { membershipId: 'm-staff', fullName: 'Ayşe Yılmaz', roleName: 'Garson' },
    { membershipId: 'm-2', fullName: 'Can Demir', roleName: 'Barista' },
  ];
  const planShift = (over: Partial<Shift> = {}): Shift => {
    const start = new Date(monday);
    start.setHours(8, 0, 0, 0);
    return {
      id: 's1', branchId: BRANCH_ID, branchName: 'Kadıköy', membershipId: 'm-2', personName: 'Can Demir',
      startsAt: start.toISOString(), endsAt: new Date(start.getTime() + 6 * 3_600_000).toISOString(), note: null, ...over,
    };
  };
  const branchAvailability = () => {
    const days = Array.from({ length: 7 }, (_, i) => dayKey(addDays(monday, i)));
    return {
      branchId: BRANCH_ID, from: days[0], to: days[6],
      people: [
        {
          membershipId: 'm-staff', fullName: 'Ayşe Yılmaz', hasWeekly: true,
          days: days.map((date, i) => ({
            date,
            source: i === 0 ? ('DATE' as const) : i === 1 ? ('WEEKLY' as const) : null,
            slots:
              i === 0
                ? [{ id: 'd1', weekday: null, date, start: '00:00', end: '24:00', kind: 'UNAVAILABLE' as const, note: 'Sınav' }]
                : i === 1
                  ? [{ id: 'w1', weekday: 2, date: null, start: '10:00', end: '16:00', kind: 'AVAILABLE' as const, note: null }]
                  : [],
          })),
        },
        { membershipId: 'm-2', fullName: 'Can Demir', hasWeekly: false, days: days.map((date) => ({ date, source: null, slots: [] })) },
      ],
    };
  };
  const routes = (extra: Record<string, unknown> = {}) => ({
    ...signedInRoutes(ownerAccess()),
    'GET /shifts': [planShift({ availability: { status: 'OUTSIDE', message: 'Can Demir bu saatlerde uygun olduğunu bildirmedi.' } })],
    [`GET /branches/${BRANCH_ID}/staff`]: people,
    'GET /availability': branchAvailability(),
    ...extra,
  });

  it('kişilerin günlük müsaitliğini ve uyarılı vardiyayı gösterir', async () => {
    const { api } = renderApp('/panel/vardiya', { ...signedIn, routes: routes() });
    const table = await screen.findByRole('table', { name: 'Haftalık vardiya planı' });
    expect(await within(table).findByText('Uygun değil')).toBeInTheDocument();
    expect(within(table).getByText('10:00–16:00')).toBeInTheDocument();
    expect(within(table).getByLabelText('Müsaitlik uyarısı')).toBeInTheDocument();
    const q = api.find('GET', '/availability')[0].query;
    expect(q.get('branchId')).toBe(BRANCH_ID);
    expect(q.get('from')).toBe(dayKey(monday));
    expect(q.get('to')).toBe(dayKey(addDays(monday, 6)));
    await userEvent.click(screen.getByLabelText('Müsaitliği göster'));
    expect(within(table).queryByText('Uygun değil')).not.toBeInTheDocument();
  });

  it('kişi uygun değilse vardiya yazarken onay sorar ve "Yine de ata" ile yineler', async () => {
    const { api } = renderApp('/panel/vardiya', {
      ...signedIn,
      routes: routes({
        'POST /shifts': (req: { body: { allowUnavailable?: boolean } }) =>
          req.body.allowUnavailable ? planShift({ id: 's2', membershipId: 'm-staff' }) : AVAILABILITY_409('Ayşe Yılmaz bu gün uygun olmadığını bildirdi (Sınav).'),
      }),
    });
    await userEvent.click(await screen.findByRole('button', { name: `Ayşe Yılmaz ${fmtDay(monday)} vardiya ekle` }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Müsaitlik (tek seferlik): Uygun değil · tüm gün')).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    const confirm = await screen.findByRole('dialog', { name: 'Kişi bu saatlerde uygun değil' });
    expect(within(confirm).getByText(/Sınav\)\. Yine de atamak istiyor musunuz\?/)).toBeInTheDocument();
    await userEvent.click(within(confirm).getByRole('button', { name: 'Yine de ata' }));
    await waitFor(() => expect(api.find('POST', '/shifts')).toHaveLength(2));
    const [first, second] = api.find('POST', '/shifts').map((c) => c.body);
    expect(first.allowUnavailable).toBeUndefined();
    expect(second).toEqual({ ...first, allowUnavailable: true });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('onay penceresinde vazgeçince vardiya yazılmaz', async () => {
    const { api } = renderApp('/panel/vardiya', {
      ...signedIn,
      routes: routes({ 'POST /shifts': AVAILABILITY_409('Ayşe Yılmaz bu gün uygun olmadığını bildirdi.') }),
    });
    await userEvent.click(await screen.findByRole('button', { name: `Ayşe Yılmaz ${fmtDay(monday)} vardiya ekle` }));
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Kaydet' }));
    const confirm = await screen.findByRole('dialog', { name: 'Kişi bu saatlerde uygun değil' });
    await userEvent.click(within(confirm).getByRole('button', { name: 'Vazgeç' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Kişi bu saatlerde uygun değil' })).not.toBeInTheDocument());
    expect(screen.getByRole('dialog', { name: 'Vardiya ekle' })).toBeInTheDocument();
    expect(api.find('POST', '/shifts')).toHaveLength(1);
  });
});

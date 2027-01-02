import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { ShiftList, WorkingHoursReport, WorkingHoursRow } from '../../api/phase41';
import type { AttendanceRecord, MissedShift, Shift } from '../../api/types';
import { addDays, dayKey, fmtDay, startOfWeek } from '../../lib/format';
import { hoursLabel } from '../../lib/phase41';
import { ACCOUNT_ID, BRANCH_ID, ownerAccess, reply, signedInRoutes, staffAccess } from '../../test/fakeApi';
import '../../test/gunOrtasi';
import { renderApp } from '../../test/render';
import { attendancePreset, rolesIn } from './attendanceInsights';
import { parseQuickHours } from './ShiftPlanExtras';
import { hoursPreset } from './WorkingHoursPage';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const monday = startOfWeek(new Date());
const at = (h: number, dayOffset = 0) => {
  const d = addDays(monday, dayOffset);
  d.setHours(h, 0, 0, 0);
  return d.toISOString();
};

const person = (over: Partial<WorkingHoursRow> = {}): WorkingHoursRow => ({
  membershipId: 'm-1',
  personName: 'Ayşe Yılmaz',
  roleId: 'r-garson',
  roleName: 'Garson',
  branchNames: ['Kadıköy'],
  shiftCount: 2,
  workedDays: 1,
  missedShifts: 1,
  plannedMinutes: 960,
  presenceMinutes: 570,
  breakMinutes: 30,
  activeMinutes: 540,
  limitedMinutes: 450,
  differenceMinutes: -510,
  days: [
    { day: '2026-12-01', shiftCount: 1, recordCount: 1, plannedMinutes: 480, presenceMinutes: 570, breakMinutes: 30, activeMinutes: 540, limitedMinutes: 450, differenceMinutes: -30 },
    { day: '2026-12-02', shiftCount: 1, recordCount: 0, plannedMinutes: 480, presenceMinutes: 0, breakMinutes: 0, activeMinutes: 0, limitedMinutes: 0, differenceMinutes: -480 },
  ],
  ...over,
});
const can = person({
  membershipId: 'm-2', personName: 'Can Demir', roleId: 'r-barista', roleName: 'Barista', shiftCount: 1, workedDays: 1, missedShifts: 0,
  plannedMinutes: 480, presenceMinutes: 480, breakMinutes: 0, activeMinutes: 480, limitedMinutes: 480, differenceMinutes: 0, days: [],
});
const report = (rows: WorkingHoursRow[]): WorkingHoursReport => ({
  from: '2026-12-01',
  to: '2026-12-13',
  timeZone: 'Europe/Istanbul',
  scope: 'branches',
  roles: [
    { id: 'r-barista', name: 'Barista' },
    { id: 'r-garson', name: 'Garson' },
  ],
  rows,
  totals: { people: rows.length, shiftCount: 3, missedShifts: 1, plannedMinutes: 1440, presenceMinutes: 1050, breakMinutes: 30, activeMinutes: 1020, limitedMinutes: 930, differenceMinutes: -510 },
});

describe('çalışma saatleri: ortak mantık', () => {
  it('saati yazar ve hazır dönemleri hesaplar', () => {
    expect(hoursLabel(450)).toBe('7,5 sa');
    expect(hoursLabel(-510)).toBe('−8,5 sa');
    expect(hoursLabel(0)).toBe('0 sa');
    const now = new Date(2026, 11, 13); // 13 Aralık 2026 Pazar
    expect(hoursPreset('this-month', now)).toEqual({ from: '2026-12-01', to: '2026-12-13' });
    expect(hoursPreset('last-month', now)).toEqual({ from: '2026-11-01', to: '2026-11-30' });
    expect(hoursPreset('last-week', now)).toEqual({ from: '2026-11-30', to: '2026-12-06' });
    expect(attendancePreset('last-month', now)).toEqual({ from: '2026-11-01', to: '2026-11-30' });
  });

  it('hücreye yazılan saat aralığını çözer', () => {
    expect(parseQuickHours('9-17')).toEqual({ start: '09:00', end: '17:00' });
    expect(parseQuickHours('09:30 – 18:15')).toEqual({ start: '09:30', end: '18:15' });
    expect(parseQuickHours('9.30 18')).toEqual({ start: '09:30', end: '18:00' });
    expect(parseQuickHours('0900-1730')).toEqual({ start: '09:00', end: '17:30' });
    expect(parseQuickHours('22-06')).toEqual({ start: '22:00', end: '06:00' });
    expect(parseQuickHours('16-24')).toEqual({ start: '16:00', end: '00:00' });
    for (const bad of ['', '9', '9-9', '25-3', '9:70-12', 'sabah-akşam', '9-12-15']) expect(parseQuickHours(bad)).toBeNull();
  });

  it('kayıtlardaki rolleri ada göre sıralar', () => {
    expect(rolesIn([{ roleId: 'b', roleName: 'Garson' }, { roleId: 'a', roleName: 'Barista' }, { roleId: 'b', roleName: 'Garson' }, {}])).toEqual([
      { id: 'a', name: 'Barista' },
      { id: 'b', name: 'Garson' },
    ]);
  });
});

describe('çalışma saatleri raporu', () => {
  const routes = (extra: Record<string, unknown> = {}) => ({
    ...signedInRoutes(ownerAccess()),
    'GET /reports/working-hours': (req: any) => (req.query.get('format') ? 'dosya' : report(req.query.get('roleId') === 'r-barista' ? [can] : [person(), can])),
    ...extra,
  });

  it('altı sütunu, toplamı ve gün gün dökümü gösterir', async () => {
    const { api } = renderApp('/panel/calisma-saatleri?bas=2026-12-01&bit=2026-12-13', { ...signedIn, routes: routes() });
    const table = await screen.findByRole('table', { name: 'Çalışma saatleri' });
    for (const h of ['Tanımlı vardiya', 'Vardiyada geçen', 'Mola', 'Aktif çalışma', 'Vardiyayla sınırlı', 'Fark']) {
      expect(within(table).getByRole('columnheader', { name: h })).toBeInTheDocument();
    }
    const row = within(table).getByRole('link', { name: 'Ayşe Yılmaz' }).closest('tr')!;
    expect(row).toHaveTextContent('Garson · Kadıköy · 2 vardiya · 1 gün gelinmedi');
    expect(within(row).getAllByRole('cell').slice(2).map((c) => c.textContent)).toEqual(['16 sa', '9,5 sa', '0,5 sa', '9 sa', '7,5 sa', '−8,5 sa']);
    const foot = within(table).getByText('Toplam (2 kişi)').closest('tr')!;
    expect(foot).toHaveTextContent('24 sa');
    expect(foot).toHaveTextContent('−8,5 sa');
    expect(screen.getByRole('region', { name: 'Gelinmeyen vardiya günü' })).toHaveTextContent('1');
    expect(api.find('GET', '/reports/working-hours')[0].query.get('from')).toBe('2026-12-01');

    await userEvent.click(within(table).getByRole('button', { name: 'Ayşe Yılmaz gün gün dökümü aç' }));
    const days = screen.getByRole('table', { name: 'Ayşe Yılmaz gün gün döküm' });
    expect(within(days).getAllByRole('row')).toHaveLength(3);
    expect(within(days).getByText('Gelinmedi')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Sütunlar nasıl hesaplanır?' }));
    expect(screen.getByText(/Erken giriş ve geç çıkış sayılmaz/)).toBeInTheDocument();
  });

  it('role göre süzer, sıralar, arar ve Excel indirir', async () => {
    const { api } = renderApp('/panel/calisma-saatleri?bas=2026-12-01&bit=2026-12-13', { ...signedIn, routes: routes() });
    const table = await screen.findByRole('table', { name: 'Çalışma saatleri' });
    const names = () => within(table).getAllByRole('link').map((l) => l.textContent);
    expect(names()).toEqual(['Ayşe Yılmaz', 'Can Demir']);
    await userEvent.click(within(table).getByRole('button', { name: 'Fark' }));
    expect(names()).toEqual(['Ayşe Yılmaz', 'Can Demir']);
    await userEvent.click(within(table).getByRole('button', { name: 'Fark' }));
    expect(names()).toEqual(['Can Demir', 'Ayşe Yılmaz']);

    await userEvent.type(screen.getByRole('textbox', { name: 'Kişi ara' }), 'can');
    await waitFor(() => expect(names()).toEqual(['Can Demir']));
    expect(within(table).getByText('Toplam (1 kişi)')).toBeInTheDocument();
    await userEvent.clear(screen.getByRole('textbox', { name: 'Kişi ara' }));

    await userEvent.click(screen.getByRole('button', { name: 'Excel indir' }));
    await waitFor(() => expect(api.find('GET', '/reports/working-hours').some((c) => c.query.get('format') === 'xlsx' && c.query.get('to') === '2026-12-13')).toBe(true));

    await userEvent.click(screen.getByRole('combobox', { name: 'Rol' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Barista' }));
    await waitFor(() => expect(api.find('GET', '/reports/working-hours').some((c) => c.query.get('roleId') === 'r-barista')).toBe(true));
    await waitFor(() => expect(screen.queryByRole('link', { name: 'Ayşe Yılmaz' })).not.toBeInTheDocument());
  });

  it('kayıt yoksa boş durumu gösterir; menüde yer alır', async () => {
    renderApp('/panel/calisma-saatleri', { ...signedIn, routes: routes({ 'GET /reports/working-hours': report([]) }) });
    expect(await screen.findByText('Bu dönemde kayıt yok')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Excel indir' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Bu ay' })).toHaveAttribute('aria-pressed', 'true');
    await userEvent.click(screen.getByRole('button', { name: 'Menüyü aç' }));
    expect(within(await screen.findByRole('navigation', { name: 'Ana menü' })).getByRole('link', { name: 'Çalışma saatleri' })).toBeInTheDocument();
  });

  it('ters aralıkta uyarır ve sorgu atmaz', async () => {
    const { api } = renderApp('/panel/calisma-saatleri?bas=2026-12-13&bit=2026-12-01', { ...signedIn, routes: routes() });
    expect(await screen.findByText('Bitiş, başlangıçtan önce olamaz.')).toBeInTheDocument();
    expect(api.find('GET', '/reports/working-hours')).toHaveLength(0);
  });
});

describe('vardiya planı: klavyeyle saat, haftaya kopyalama, liste', () => {
  const people = [
    { membershipId: 'm-staff', fullName: 'Ayşe Yılmaz', roleName: 'Garson' },
    { membershipId: 'm-2', fullName: 'Can Demir', roleName: 'Barista' },
  ];
  const shift: Shift = { id: 's1', branchId: BRANCH_ID, branchName: 'Kadıköy', membershipId: 'm-staff', personName: 'Ayşe Yılmaz', startsAt: at(9), endsAt: at(17), note: 'Açılış' };
  const routes = (extra: Record<string, unknown> = {}) => ({
    ...signedInRoutes(ownerAccess()),
    'GET /shifts': [],
    [`GET /branches/${BRANCH_ID}/staff`]: people,
    ...extra,
  });

  it('hücreye saat yazıp Enter ile vardiya ekler; okunmayan aralıkta uyarır', async () => {
    const { api } = renderApp('/panel/vardiya', { ...signedIn, routes: routes({ 'POST /shifts': reply(201, shift) }) });
    await userEvent.click(await screen.findByRole('switch', { name: 'Klavyeyle saat yaz' }));
    const box = await screen.findByRole('textbox', { name: `Can Demir ${fmtDay(addDays(monday, 1))} saat yaz` });
    await userEvent.type(box, 'öğlen{Enter}');
    expect(await screen.findByText(/Saat aralığı okunamadı/)).toBeInTheDocument();
    expect(api.find('POST', '/shifts')).toHaveLength(0);
    await userEvent.clear(box);
    await userEvent.type(box, '9.30-18{Enter}');
    await waitFor(() => expect(api.find('POST', '/shifts')).toHaveLength(1));
    const body = api.find('POST', '/shifts')[0].body as { membershipId: string; branchId: string; startsAt: string; endsAt: string };
    expect(body).toMatchObject({ membershipId: 'm-2', branchId: BRANCH_ID });
    const start = new Date(body.startsAt);
    expect([dayKey(start), start.getHours(), start.getMinutes()]).toEqual([dayKey(addDays(monday, 1)), 9, 30]);
    expect(new Date(body.endsAt).getHours()).toBe(18);
    await waitFor(() => expect(box).toHaveValue(''));
    // Aşağı ok alttaki satıra geçmez (son satır), yukarı ok üstteki kişiye geçer.
    box.focus();
    await userEvent.keyboard('{ArrowUp}');
    expect(screen.getByRole('textbox', { name: `Ayşe Yılmaz ${fmtDay(addDays(monday, 1))} saat yaz` })).toHaveFocus();
  });

  it('sunucu uyarıyla geri çevirirse ayrıntılı pencere aynı saatlerle açılır', async () => {
    renderApp('/panel/vardiya', {
      ...signedIn,
      routes: routes({
        'POST /shifts': reply(409, { statusCode: 409, message: 'Bu vardiya için 1 uyarı var.', code: 'SHIFT_WARNING', issues: [{ kind: 'REST', severity: 'WARN', message: 'Kısa dinlenme.' }] }),
        'POST /shifts/check': { ok: true, blocked: false, needsConfirmation: false, issues: [], weekMinutes: 0, alternatives: [] },
      }),
    });
    await userEvent.click(await screen.findByRole('switch', { name: 'Klavyeyle saat yaz' }));
    await userEvent.type(await screen.findByRole('textbox', { name: `Ayşe Yılmaz ${fmtDay(monday)} saat yaz` }), '7-15{Enter}');
    const dialog = await screen.findByRole('dialog', { name: 'Vardiya ekle' });
    expect(within(dialog).getByLabelText('Başlangıç')).toHaveValue('07:00');
    expect(within(dialog).getByLabelText('Bitiş')).toHaveValue('15:00');
  });

  it('bir vardiyayı haftanın seçilen günlerine kopyalar ve her günün sonucunu yazar', async () => {
    let calls = 0;
    const { api } = renderApp('/panel/vardiya', {
      ...signedIn,
      routes: routes({
        'GET /shifts': [shift, { ...shift, id: 's2', startsAt: at(9, 2), endsAt: at(17, 2) }],
        'POST /shifts/check': { ok: true, blocked: false, needsConfirmation: false, issues: [], weekMinutes: 0, alternatives: [] },
        'POST /shifts': () => {
          calls += 1;
          return calls === 2
            ? reply(409, { statusCode: 409, message: 'Çakışma', code: 'SHIFT_CONFLICT', issues: [{ kind: 'LEAVE', severity: 'BLOCK', message: 'Ayşe Yılmaz o gün izinli.' }] })
            : reply(201, shift);
        },
      }),
    });
    await userEvent.click((await screen.findAllByRole('button', { name: 'Ayşe Yılmaz 09:00–17:00 vardiyasını düzenle' }))[0]);
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'Vardiyayı düzenle' })).getByRole('button', { name: 'Haftaya kopyala' }));
    const dialog = await screen.findByRole('dialog', { name: 'Vardiyayı haftaya kopyala' });
    const boxes = within(dialog).getAllByRole('checkbox');
    // Altı gün + "uyarı çıkan günlere de ekle"; vardiyası olan çarşamba işaretsiz gelir.
    expect(boxes).toHaveLength(7);
    expect(boxes.map((b) => (b as HTMLInputElement).checked)).toEqual([true, false, true, true, true, true, false]);
    expect(within(dialog).getByText('Bu gün vardiyası var')).toBeInTheDocument();
    await userEvent.click(boxes[4]);
    await userEvent.click(boxes[5]);
    await userEvent.click(within(dialog).getByRole('button', { name: '3 güne kopyala' }));
    expect(await within(dialog).findByText('3 günden 2 tanesine vardiya eklendi.')).toBeInTheDocument();
    expect(within(dialog).getByText('Ayşe Yılmaz o gün izinli.')).toBeInTheDocument();
    const posts = api.find('POST', '/shifts').map((c) => c.body as { startsAt: string; note: string; allowWarnings?: boolean });
    expect(posts.map((p) => dayKey(new Date(p.startsAt)))).toEqual([dayKey(addDays(monday, 1)), dayKey(addDays(monday, 3)), dayKey(addDays(monday, 4))]);
    expect(posts.every((p) => p.note === 'Açılış' && p.allowWarnings === undefined && new Date(p.startsAt).getHours() === 9)).toBe(true);
  });

  it('haftaya kopyalarken bağlantı kopunca kalan günler beklenmez', async () => {
    let calls = 0;
    const { api } = renderApp('/panel/vardiya', { ...signedIn, routes: routes({
      'GET /shifts': [shift],
      'POST /shifts/check': { ok: true, blocked: false, needsConfirmation: false, issues: [], weekMinutes: 0, alternatives: [] },
      'POST /shifts': () => { if (++calls > 1) throw new TypeError('Failed to fetch'); return reply(201, shift); },
    }) });
    await userEvent.click((await screen.findAllByRole('button', { name: 'Ayşe Yılmaz 09:00–17:00 vardiyasını düzenle' }))[0]);
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'Vardiyayı düzenle' })).getByRole('button', { name: 'Haftaya kopyala' }));
    const dialog = await screen.findByRole('dialog', { name: 'Vardiyayı haftaya kopyala' });
    await userEvent.click(within(dialog).getByRole('button', { name: '6 güne kopyala' }));
    expect(await within(dialog).findByText('6 günden 1 tanesine vardiya eklendi.')).toBeInTheDocument();
    expect(within(dialog).getAllByText('Bağlantı koptuğu için gönderilmedi.')).toHaveLength(4);
    expect(api.find('POST', '/shifts')).toHaveLength(2);
  });

  it('vardiya listesini personele gönderir (u-personel)', async () => {
    const { api } = renderApp('/panel/vardiya', { ...signedIn, routes: routes({ 'POST /shift-list/send': { people: 3, emailed: 2, notified: 3, noEmail: ['Ayşe Yılmaz'], failed: [] } }) });
    await userEvent.click(await screen.findByRole('button', { name: 'Vardiya listesi' }));
    const items = within(await screen.findByRole('menu')).getAllByRole('menuitem');
    await userEvent.click(items[6]);
    const dialog = await screen.findByRole('dialog', { name: 'Vardiya listesini personele gönder' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Gönder' }));
    expect(await within(dialog).findByText(/3 kişiye gönderildi/)).toBeInTheDocument();
    const body = api.find('POST', '/shift-list/send')[0].body as { from: string; to: string; branchId: string };
    expect(body).toEqual({ from: dayKey(monday), to: dayKey(addDays(monday, 6)), branchId: BRANCH_ID });
  });

  it('vardiya listesini haftalık ve aylık Excel olarak indirir; yazdırma görünümüne bağlanır', async () => {
    const { api } = renderApp('/panel/vardiya', { ...signedIn, routes: routes({ 'GET /shift-list': 'dosya' }) });
    await userEvent.click(await screen.findByRole('button', { name: 'Vardiya listesi' }));
    const menu = await screen.findByRole('menu');
    const items = within(menu).getAllByRole('menuitem');
    // Excel (hafta, ay), sunucu PDF'i (hafta, ay), yazdırma görünümü (hafta, ay), personele gönder (hafta, ay; u-personel).
    expect(items).toHaveLength(8);
    expect(items[6]).toHaveTextContent('personele gönder');
    expect(items[4]).toHaveAttribute('href', `/vardiya-listesi/yazdir?bas=${dayKey(monday)}&bit=${dayKey(addDays(monday, 6))}&sube=${BRANCH_ID}`);
    expect(items[5].getAttribute('href')).toContain(`bas=${dayKey(new Date(monday.getFullYear(), monday.getMonth(), 1))}`);
    await userEvent.click(items[1]);
    await waitFor(() => expect(api.find('GET', '/shift-list')).toHaveLength(1));
    const q = api.find('GET', '/shift-list')[0].query;
    expect([q.get('format'), q.get('branchId'), q.get('from'), q.get('to')]).toEqual([
      'xlsx',
      BRANCH_ID,
      dayKey(new Date(monday.getFullYear(), monday.getMonth(), 1)),
      dayKey(new Date(monday.getFullYear(), monday.getMonth() + 1, 0)),
    ]);
  });

  it('vardiya listesini sunucuda üretilen imzalı PDF olarak indirir', async () => {
    const { api } = renderApp('/panel/vardiya', { ...signedIn, routes: routes({ 'GET /shift-list': 'dosya' }) });
    await userEvent.click(await screen.findByRole('button', { name: 'Vardiya listesi' }));
    const menu = await screen.findByRole('menu');
    await userEvent.click(within(menu).getByRole('menuitem', { name: /Hafta.*PDF indir/ }));
    await waitFor(() => expect(api.find('GET', '/shift-list')).toHaveLength(1));
    const q = api.find('GET', '/shift-list')[0].query;
    expect([q.get('format'), q.get('signatures'), q.get('from'), q.get('to')]).toEqual(['pdf', 'true', dayKey(monday), dayKey(addDays(monday, 6))]);
  });
});

describe('yazdırılabilir vardiya listesi', () => {
  const list: ShiftList = {
    from: '2026-12-07',
    to: '2026-12-08',
    timeZone: 'Europe/Istanbul',
    days: ['2026-12-07', '2026-12-08'],
    title: 'Örnek Kafe · Kadıköy',
    roles: [{ id: 'r-garson', name: 'Garson' }],
    rows: [
      {
        membershipId: 'm-1', personName: 'Ayşe Yılmaz', roleId: 'r-garson', roleName: 'Garson', shiftCount: 2, totalMinutes: 720,
        cells: { '2026-12-07': { text: '09:00–13:00, 17:00–21:00', minutes: 480, items: [] }, '2026-12-08': { text: '09:00–13:00', minutes: 240, items: [] } },
      },
    ],
    dayTotals: { '2026-12-07': { people: 1, minutes: 480 }, '2026-12-08': { people: 1, minutes: 240 } },
    totals: { people: 1, shiftCount: 2, totalMinutes: 720 },
  };

  it('personel kendi listesini tablo olarak görür', async () => {
    const { api } = renderApp('/vardiya-listesi/yazdir?bas=2026-12-07&bit=2026-12-08&sube=b-1', { ...signedIn, routes: { ...signedInRoutes(staffAccess()), 'GET /shift-list': list } });
    const table = await screen.findByRole('table', { name: 'Vardiya listesi' });
    expect(screen.getByText(/Örnek Kafe · Kadıköy/)).toHaveTextContent('1 kişi, 2 vardiya, 12 sa');
    const row = within(table).getByRole('rowheader', { name: /Ayşe Yılmaz/ }).closest('tr')!;
    expect(within(row).getAllByRole('cell').map((c) => c.textContent)).toEqual(['09:00–13:0017:00–21:00', '09:00–13:00', '12 sa']);
    expect(within(table).getByRole('rowheader', { name: 'Günlük toplam' }).closest('tr')).toHaveTextContent('1 kişi8 sa');
    expect(screen.getByRole('button', { name: 'Yazdır ya da PDF olarak kaydet' })).toBeEnabled();
    const q = api.find('GET', '/shift-list')[0].query;
    expect([q.get('from'), q.get('to'), q.get('branchId')]).toEqual(['2026-12-07', '2026-12-08', 'b-1']);
  });

  it('dönem verilmemişse sorgu atmadan yol gösterir', async () => {
    const { api } = renderApp('/vardiya-listesi/yazdir', { ...signedIn, routes: signedInRoutes(ownerAccess()) });
    expect(await screen.findByText('Dönem seçilmedi')).toBeInTheDocument();
    expect(api.find('GET', '/shift-list')).toHaveLength(0);
  });
});

describe('giriş-çıkış: rol süzgeci ve geçen ay', () => {
  const rec = (over: Partial<AttendanceRecord>): AttendanceRecord =>
    ({
      id: 'a1', branchId: BRANCH_ID, branchName: 'Kadıköy', membershipId: 'm-1', personName: 'Ayşe Yılmaz', roleId: 'r-garson', roleName: 'Garson',
      clockInAt: at(9), clockOutAt: at(17), clockInDistanceM: null, clockOutDistanceM: null, source: 'SELF', note: null, edited: false,
      grossMinutes: 480, breakMinutes: 0, unpaidBreakMinutes: 0, netMinutes: 480, breaks: [], openBreak: null, longBreaks: 0, plan: null,
      ...over,
    }) as AttendanceRecord;
  const missed: MissedShift = { shiftId: 'x1', membershipId: 'm-2', personName: 'Can Demir', roleId: 'r-barista', branchId: BRANCH_ID, branchName: 'Kadıköy', startsAt: at(9), endsAt: at(10), state: 'ABSENT' };

  it('role göre kayıtları ve özetleri süzer; seçim adres çubuğunda durur', async () => {
    renderApp('/panel/giris-cikis', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /attendance': [rec({}), rec({ id: 'a2', membershipId: 'm-2', personName: 'Can Demir', roleId: 'r-barista', roleName: 'Barista', plan: { shiftId: 's', startsAt: at(9), endsAt: at(17), lateMinutes: 0, earlyLeaveMinutes: 0 } })],
        'GET /attendance/missed': [missed],
        'GET /attendance/breaks': { rows: [], people: [] },
      },
    });
    const table = await screen.findByRole('table', { name: 'Giriş-çıkış kayıtları' });
    expect(within(table).getByText('Can Demir')).toBeInTheDocument();
    expect(await screen.findByRole('region', { name: 'Gelmedi' })).toHaveTextContent('1 vardiya');
    await userEvent.click(screen.getByRole('combobox', { name: 'Rol' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Garson' }));
    await waitFor(() => expect(within(screen.getByRole('table', { name: 'Giriş-çıkış kayıtları' })).queryByText('Can Demir')).not.toBeInTheDocument());
    expect(within(screen.getByRole('table', { name: 'Giriş-çıkış kayıtları' })).getByText('Ayşe Yılmaz')).toBeInTheDocument();
    expect(screen.queryByRole('table', { name: 'Gelmeyen vardiyalar' })).not.toBeInTheDocument();
  });

  it('adres çubuğundaki rol seçimiyle açılır', async () => {
    renderApp('/panel/giris-cikis?rol=r-barista', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /attendance': [rec({}), rec({ id: 'a2', membershipId: 'm-2', personName: 'Can Demir', roleId: 'r-barista', roleName: 'Barista' })],
        'GET /attendance/missed': [],
        'GET /attendance/breaks': { rows: [], people: [] },
      },
    });
    const table = await screen.findByRole('table', { name: 'Giriş-çıkış kayıtları' });
    expect(within(table).getByText('Can Demir')).toBeInTheDocument();
    expect(within(table).queryByText('Ayşe Yılmaz')).not.toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Rol' })).toHaveTextContent('Barista');
  });

  it('onaylardaki düzeltme isteği kaydın gününü açar', async () => {
    const at = new Date(2026, 4, 7, 9, 30);
    const { api } = renderApp('/panel/giris-cikis?an=' + encodeURIComponent(at.toISOString()), { ...signedIn, routes: { ...signedInRoutes(ownerAccess()), 'GET /attendance': [], 'GET /attendance/missed': [] } });
    await waitFor(() => expect(api.calls.filter((c) => c.path === '/attendance').at(-1)?.query.get('from')).toBe(new Date(2026, 4, 7).toISOString()));
    expect(api.calls.filter((c) => c.path === '/attendance').at(-1)?.query.get('to')).toBe(new Date(2026, 4, 8).toISOString());
  });

  it('geçen ay hazır aralığı geçen ayın tamamını sorgular', async () => {
    const { api } = renderApp('/panel/giris-cikis', { ...signedIn, routes: { ...signedInRoutes(ownerAccess()), 'GET /attendance': [], 'GET /attendance/missed': [] } });
    await userEvent.click(await screen.findByRole('button', { name: 'Geçen ay' }));
    const now = new Date();
    const first = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const end = new Date(now.getFullYear(), now.getMonth(), 1);
    await waitFor(() => expect(api.find('GET', '/attendance').some((c) => c.query.get('from') === first.toISOString() && c.query.get('to') === end.toISOString())).toBe(true));
    expect(screen.getByRole('button', { name: 'Geçen ay' })).toHaveAttribute('aria-pressed', 'true');
  });
});

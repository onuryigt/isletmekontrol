import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { QuickShift } from '../../api/phase41';
import type { Shift, ShiftWeekSummary } from '../../api/types';
import { addDays, dayKey, startOfWeek } from '../../lib/format';
import { formBody } from './PlanningLimits';
import type { PersonLimits, RoleLimits, SuggestionPreview, SuggestionRun } from '../../lib/shiftSuggest';
import { fmtHours, hoursToMinutes, targetText } from '../../lib/shiftSuggest';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, ownerAccess, reply, signedInRoutes } from '../../test/fakeApi';
import { detailRoutes, ID } from '../../test/personnelFixtures';
import '../../test/gunOrtasi';
import { renderApp } from '../../test/render';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const monday = dayKey(startOfWeek(new Date()));
const wed = dayKey(addDays(new Date(`${monday}T00:00:00`), 2));
const at = (day: string, hm: string) => new Date(`${day}T${hm}:00`).toISOString();
const staff = [
  { membershipId: 'm-1', fullName: 'Ayşe Yılmaz', roleName: 'Garson' },
  { membershipId: 'm-2', fullName: 'Can Demir', roleName: 'Garson' },
  { membershipId: 'm-3', fullName: 'Ece Kaya', roleName: 'Barista' },
];
const shifts: Shift[] = [
  { id: 'sh1', branchId: BRANCH_ID, branchName: 'Kadıköy', membershipId: 'm-1', personName: 'Ayşe Yılmaz', startsAt: at(monday, '09:00'), endsAt: at(monday, '17:00'), note: null },
];
const opening: QuickShift = {
  id: 'q-1', businessId: BUSINESS_ID, name: 'Açılış', startMinute: 420, endMinute: 900, start: '07:00', end: '15:00', overnight: false, durationMinutes: 480,
  stationId: 'st-bar', stationName: 'Bar', sortOrder: 0, archived: false,
};

function summary(): ShiftWeekSummary {
  return {
    branchId: BRANCH_ID,
    weekStart: monday,
    timeZone: 'Europe/Istanbul',
    weeklyLimitMinutes: 2700,
    costVisible: false,
    salesVisible: false,
    lookbackWeeks: 4,
    people: [
      { membershipId: 'm-1', personName: 'Ayşe Yılmaz', branchMinutes: 480, weekMinutes: 480, shiftCount: 1, overLimit: false, limitMinutes: 1200, limitSource: 'PERSON', targetMinutes: 1200, workMode: 'PART_TIME' },
      { membershipId: 'm-2', personName: 'Can Demir', branchMinutes: 0, weekMinutes: 0, shiftCount: 0, overLimit: false, limitMinutes: 2700, limitSource: 'BUSINESS', targetMinutes: null, workMode: null },
    ],
    leaves: [],
    days: Array.from({ length: 7 }, (_, i) => ({
      date: dayKey(addDays(new Date(`${monday}T00:00:00`), i)),
      weekday: i + 1,
      plannedMinutes: 0,
      people: 0,
      coverage: Array(24).fill(0),
      plannedCost: null,
      expectedNet: null,
      expectedHours: null,
      basisDays: 0,
      ratio: null,
    })),
    missingRates: [],
    totals: { plannedMinutes: 480, plannedCost: null, expectedNet: null, ratio: null, overLimit: 0 },
  };
}

const item = (over: Partial<SuggestionPreview['items'][number]>): SuggestionPreview['items'][number] => ({
  key: 'k',
  membershipId: 'm-2',
  personName: 'Can Demir',
  day: wed,
  weekday: 3,
  startsAt: at(wed, '07:00'),
  endsAt: at(wed, '15:00'),
  minutes: 480,
  quickShiftId: 'q-1',
  label: 'Açılış',
  stationId: 'st-bar',
  stationName: 'Bar',
  reasons: ['Müsait', 'Haftada 0 sa planlı'],
  kind: 'STAFFING',
  ruleId: 'sr-1',
  start: '07:00',
  end: '15:00',
  ...over,
});

const preview: SuggestionPreview = {
  branchId: BRANCH_ID,
  branchName: 'Kadıköy',
  weekStart: monday,
  timeZone: 'Europe/Istanbul',
  summary: 'Bu hafta için 2 vardiya öneriliyor (16 sa).',
  counts: { items: 2, minutes: 960, people: 2, uncovered: 1, staffingRules: 1, quickShifts: 1, staff: 3 },
  items: [
    item({ key: 'a' }),
    item({ key: 'b', membershipId: 'm-1', personName: 'Ayşe Yılmaz', kind: 'TARGET', ruleId: null, reasons: ['Haftalık hedef 20 sa, planlı 8 sa'], stationId: null, stationName: null, label: null, quickShiftId: null }),
  ],
  uncovered: [{ ruleId: 'sr-1', day: wed, start: '12:00', end: '15:00', required: 3, planned: 2, message: 'Uygun kişi kalmadı.' }],
  people: [
    { membershipId: 'm-1', personName: 'Ayşe Yılmaz', plannedMinutes: 480, suggestedMinutes: 480, targetMinutes: 1200, limitMinutes: 1200 },
    { membershipId: 'm-2', personName: 'Can Demir', plannedMinutes: 0, suggestedMinutes: 480, targetMinutes: null, limitMinutes: 2700 },
  ],
  skipped: { UNAVAILABLE: 1 },
};

const run: SuggestionRun = {
  id: 'run-1', weekStart: monday, status: 'APPLIED', shiftCount: 2, minutes: 960, notified: 0, removed: 0, kept: 0,
  createdAt: '2026-12-13T08:00:00Z', createdByName: 'Ayşe Yılmaz', undoneAt: null, undoneByName: null, canUndo: true,
};

const routes = (extra: Record<string, unknown> = {}) => ({
  ...signedInRoutes(ownerAccess()),
  'GET /shifts': shifts,
  'GET /shifts/week-summary': summary(),
  [`GET /branches/${BRANCH_ID}/staff`]: staff,
  'GET /planning/quick-shifts': [opening],
  'GET /planning/stations': [],
  'GET /shift-suggestions': [],
  'POST /shift-suggestions/preview': preview,
  ...extra,
});

describe('planlama sınırı yardımcıları', () => {
  it('saatleri çevirir ve formu doğrular', () => {
    expect(hoursToMinutes('37,5')).toBe(2250);
    expect(hoursToMinutes('')).toBeNull();
    expect(Number.isNaN(hoursToMinutes('-'))).toBe(true);
    expect(fmtHours(1230)).toBe('20,5 sa');
    expect(targetText({ targetMinutes: null })).toBe('Hedef yok');
    expect(targetText({ targetMinutes: 1200 })).toBe('Hedef 20 sa');
    const base = { workMode: '' as const, target: '', weeklyMax: '', dailyMax: '', minRest: '', consecutive: '', workDays: [], stationIds: [], note: '' };
    expect(formBody({ ...base, target: '30', weeklyMax: '20' }).error).toBe('Haftalık hedef, haftalık en fazla süreyi geçemez.');
    expect(formBody({ ...base, dailyMax: '30' }).error).toMatch(/Günlük en fazla/);
    expect(formBody({ ...base, workMode: 'PART_TIME', target: '20', workDays: [1, 3], note: ' Okul ' }).body).toEqual({
      workMode: 'PART_TIME', weeklyTargetMinutes: 1200, weeklyMaxMinutes: null, dailyMaxMinutes: null, minRestHours: null, maxConsecutiveDays: null, workDays: [1, 3], stationIds: [], note: 'Okul',
    });
  });
});

describe('vardiya planı: plan öner', () => {
  it('kişinin hedefini, planı olmayanları ve hazır vardiya şeridini gösterir', async () => {
    const { api } = renderApp('/panel/vardiya', { ...signedIn, routes: routes({ 'POST /shifts': reply(201, shifts[0]) }) });
    const targets = await screen.findAllByTestId('person-target');
    expect(targets.map((t) => t.textContent)).toEqual(['Hedef 20 sa', 'Hedef yok', 'Hedef yok']);
    expect(screen.getByText(/Bu hafta planı olmayan 2 kişi: Can Demir, Ece Kaya/)).toBeInTheDocument();

    const strip = await screen.findByRole('group', { name: 'Hazır vardiya şeridi' });
    await userEvent.click(within(strip).getByRole('button', { name: 'Açılış 07:00–15:00 · Bar' }));
    expect(within(strip).getByRole('button', { name: 'Açılış 07:00–15:00 · Bar' })).toHaveAttribute('aria-pressed', 'true');
    const cells = screen.getAllByRole('button', { name: /Can Demir .* Açılış ekle/ });
    await userEvent.click(cells[2]);
    await waitFor(() => expect(api.find('POST', '/shifts')).toHaveLength(1));
    const body = api.find('POST', '/shifts')[0].body as { membershipId: string; stationId: string; startsAt: string; endsAt: string };
    expect(body).toMatchObject({ branchId: BRANCH_ID, membershipId: 'm-2', stationId: 'st-bar' });
    expect(new Date(body.startsAt).getHours()).toBe(7);
    expect(dayKey(new Date(body.startsAt))).toBe(wed);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('tek dokunuşta uyarı gelirse ayrıntılı pencereyi aynı saatlerle açar', async () => {
    renderApp('/panel/vardiya', {
      ...signedIn,
      routes: routes({
        'POST /shifts': reply(409, { statusCode: 409, code: 'SHIFT_WARNING', message: 'Uyarı var.', issues: [{ kind: 'REST', severity: 'WARN', message: 'Dinlenme kısa.' }] }),
        'POST /shifts/check': { ok: true, blocked: false, needsConfirmation: false, issues: [], weekMinutes: 0, alternatives: [] },
      }),
    });
    const strip = await screen.findByRole('group', { name: 'Hazır vardiya şeridi' });
    await userEvent.click(within(strip).getByRole('button', { name: /Açılış/ }));
    await userEvent.click(screen.getAllByRole('button', { name: /Can Demir .* Açılış ekle/ })[0]);
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByLabelText('Başlangıç')).toHaveValue('07:00');
    expect(within(dialog).getByLabelText('Bitiş')).toHaveValue('15:00');
  });

  it.each([0, 2])('hedef dolmamışken boş öneriyi başarı gibi göstermez (hazır vardiya %i)', async quickShifts => {
    const empty = {
      ...preview, items: [], uncovered: [], summary: 'Haftalık hedefler dolu.',
      counts: { ...preview.counts, quickShifts, items: 0, uncovered: 0, minutes: 0 },
      people: [
        { ...preview.people[0], plannedMinutes: 0, suggestedMinutes: 0, targetMinutes: 1440 },
        { ...preview.people[1], plannedMinutes: 0, suggestedMinutes: 0, targetMinutes: null },
      ],
    };
    renderApp('/panel/vardiya', { ...signedIn, routes: routes({ 'POST /shift-suggestions/preview': empty }) });
    await userEvent.click(await screen.findByRole('button', { name: 'Plan öner' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Plan öner' }));
    const gap = await dialog.findByText(/1 kişinin haftalık hedefi için toplam 24 sa eksik/);
    expect(gap.closest('[role="alert"]')).toHaveClass('MuiAlert-colorWarning');
    expect(dialog.queryByText('Haftalık hedefler dolu.')).toBeNull();
    if (quickShifts === 0) expect(gap).toHaveTextContent('Önce hazır vardiya ekleyin.');
    else expect(gap).not.toHaveTextContent('Önce hazır vardiya ekleyin.');
    await userEvent.click(dialog.getByRole('switch', {name: /Haftalık hedefi dolmayanlara/}));
    expect(await dialog.findByText(/Hedefleri doldurma seçeneği kapalı/)).toBeVisible();
    expect(dialog.queryByText(/Önce hazır vardiya ekleyin/)).toBeNull();
  });

  it('onay sırasında son taslak yayınlanırsa geri alma isteği göndermez', async () => {
    let allowed = true;
    const { api } = renderApp('/panel/vardiya', { ...signedIn, routes: routes({
      'GET /shift-suggestions': () => [{ ...run, target: 'draft', canUndo: allowed }],
    }) });
    await userEvent.click(await screen.findByRole('button', { name: 'Plan öner' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Plan öner' }));
    await userEvent.click(await dialog.findByRole('button', { name: 'Geri al' }));
    const confirm = await screen.findByRole('dialog', { name: 'Öneri geri alınsın mı?' });
    allowed = false;
    await userEvent.click(within(confirm).getByRole('button', { name: 'Geri al' }));
    await waitFor(() => expect(confirm).not.toBeInTheDocument());
    expect(dialog.queryByRole('button', { name: 'Geri al' })).toBeNull();
    expect(api.find('POST', '/shift-suggestions/run-1/undo')).toHaveLength(0);
    expect(await dialog.findByText(/Plan siz bakarken değişti/)).toBeVisible();
  });

  it('öneriyi gösterir, seçileni uygular ve bildirim tercihini gönderir', async () => {
    const { api } = renderApp('/panel/vardiya', {
      ...signedIn,
      routes: routes({ 'POST /shift-suggestions/apply': reply(201, { id: 'run-2', created: 1, minutes: 480, notified: 1, warnings: [], warningCount: 0 }) }),
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Plan öner' }));
    const dialog = await screen.findByRole('dialog', { name: 'Plan öner' });
    expect(await within(dialog).findByText('Bu hafta için 2 vardiya öneriliyor (16 sa).')).toBeInTheDocument();
    expect(api.find('POST', '/shift-suggestions/preview')[0].body).toEqual({ branchId: BRANCH_ID, weekStart: monday, fillTargets: true });
    const table = within(dialog).getByRole('table', { name: 'Önerilen vardiyalar' });
    expect(within(table).getByText('Kadro açığı')).toBeInTheDocument();
    expect(within(table).getByText('Haftalık hedef 20 sa, planlı 8 sa')).toBeInTheDocument();
    expect(within(dialog).getByText(/3 kişi\. Uygun kişi kalmadı\./)).toBeInTheDocument();
    expect(within(within(dialog).getByRole('table', { name: 'Kişilere göre öneri' })).getByText('Hedef yok')).toBeInTheDocument();

    await userEvent.click(within(table).getByRole('checkbox', { name: /Ayşe Yılmaz/ }));
    // Varsayılan taslağa yazmaktır; bildirim anahtarı yalnız hemen yayınlarken görünür.
    expect(within(dialog).queryByRole('switch', { name: 'Kişilere bildir' })).not.toBeInTheDocument();
    await userEvent.click(within(dialog).getByLabelText('Hemen yayınla'));
    await userEvent.click(within(dialog).getByRole('switch', { name: 'Kişilere bildir' }));
    await userEvent.click(within(dialog).getByRole('button', { name: '1 vardiyayı ekle (8 sa)' }));
    await waitFor(() => expect(api.find('POST', '/shift-suggestions/apply')).toHaveLength(1));
    expect(api.find('POST', '/shift-suggestions/apply')[0].body).toEqual({
      branchId: BRANCH_ID,
      weekStart: monday,
      notify: true,
      items: [{ membershipId: 'm-2', startsAt: at(wed, '07:00'), endsAt: at(wed, '15:00'), stationId: 'st-bar', label: 'Açılış' }],
    });
    expect(await screen.findByText(/1 önerilen vardiya eklendi \(8 sa\), 1 kişiye bildirim gitti/)).toBeInTheDocument();
  });

  it('varsayılan olarak taslağa yazar; yazılan ve atlanan satırları nedeniyle gösterir', async () => {
    const { api } = renderApp('/panel/vardiya', {
      ...signedIn,
      routes: routes({
        'POST /shift-suggestions/apply': reply(201, {
          id: 'run-3',
          target: 'draft',
          created: 1,
          minutes: 480,
          notified: false,
          warnings: [],
          warningCount: 0,
          skippedCount: 1,
          skipped: [{ id: null, membershipId: 'm-1', personName: 'Ayşe Yılmaz', startsAt: at(wed, '09:00'), endsAt: at(wed, '17:00'), reason: 'Ayşe Yılmaz: o tarihte onaylı izinde.' }],
        }),
      }),
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Plan öner' }));
    const dialog = await screen.findByRole('dialog', { name: 'Plan öner' });
    await within(dialog).findByRole('table', { name: 'Önerilen vardiyalar' });
    expect(within(dialog).getByLabelText('Taslağa yaz (önerilen)')).toBeChecked();
    await userEvent.click(within(dialog).getByRole('button', { name: '2 vardiyayı taslağa yaz (16 sa)' }));
    await waitFor(() => expect(api.find('POST', '/shift-suggestions/apply')).toHaveLength(1));
    const body = api.find('POST', '/shift-suggestions/apply')[0].body as { target: string; notify?: boolean; items: unknown[] };
    expect(body.target).toBe('draft');
    expect(body.notify).toBeUndefined();
    expect(body.items).toHaveLength(2);
    expect(await within(dialog).findByText(/1 vardiya taslağa yazıldı\. 1 satır atlandı\./)).toBeInTheDocument();
    expect(within(within(dialog).getByRole('list', { name: 'Atlanan satırlar' })).getByText(/onaylı izinde/)).toBeInTheDocument();
    expect(screen.getByText(/1 önerilen vardiya taslağa yazıldı \(8 sa\), 1 satır atlandı/)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Taslakları göster' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Plan öner' })).not.toBeInTheDocument());
  });

  it('taslağa yazılmış öneri geri alınırken taslak dili kullanılır', async () => {
    const { api } = renderApp('/panel/vardiya', {
      ...signedIn,
      routes: routes({ 'GET /shift-suggestions': [{ ...run, target: 'draft' }], 'POST /shift-suggestions/run-1/undo': reply(201, { id: 'run-1', removed: 1, kept: 1 }) }),
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Plan öner' }));
    const dialog = await screen.findByRole('dialog', { name: 'Plan öner' });
    expect(await within(dialog).findByText(/Ayşe Yılmaz · 2 taslak, 16 sa/)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Geri al' }));
    const confirm = await screen.findByRole('dialog', { name: 'Öneri geri alınsın mı?' });
    expect(within(confirm).getByText(/yazılan taslaklar silinir/)).toBeInTheDocument();
    await userEvent.click(within(confirm).getByRole('button', { name: 'Geri al' }));
    await waitFor(() => expect(api.find('POST', '/shift-suggestions/run-1/undo')).toHaveLength(1));
    expect(await screen.findByText(/Öneri geri alındı: 1 taslak silindi, 1 taslak onaylandığı ya da değiştirildiği için yerinde kaldı/)).toBeInTheDocument();
  });

  it('hedef doldurmayı kapatınca yeniden önizler; önceki öneriyi onayla geri alır', async () => {
    const { api } = renderApp('/panel/vardiya', {
      ...signedIn,
      routes: routes({ 'GET /shift-suggestions': [run], 'POST /shift-suggestions/run-1/undo': reply(201, { id: 'run-1', removed: 2, kept: 0 }) }),
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Plan öner' }));
    const dialog = await screen.findByRole('dialog', { name: 'Plan öner' });
    await userEvent.click(await within(dialog).findByRole('switch', { name: 'Haftalık hedefi dolmayanlara da vardiya öner' }));
    await waitFor(() => expect(api.find('POST', '/shift-suggestions/preview').some((c) => (c.body as { fillTargets: boolean }).fillTargets === false)).toBe(true));

    expect(await within(dialog).findByText(/Ayşe Yılmaz · 2 vardiya, 16 sa/)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Geri al' }));
    const confirm = await screen.findByRole('dialog', { name: 'Öneri geri alınsın mı?' });
    expect(api.find('POST', '/shift-suggestions/run-1/undo')).toHaveLength(0);
    await userEvent.click(within(confirm).getByRole('button', { name: 'Geri al' }));
    await waitFor(() => expect(api.find('POST', '/shift-suggestions/run-1/undo')).toHaveLength(1));
  });
});

describe('planlama sınırları', () => {
  const limits: PersonLimits = {
    membershipId: ID,
    personName: 'Ali Demir',
    roleId: 'r-garson',
    roleName: 'Garson',
    canEdit: true,
    person: { workMode: 'PART_TIME', weeklyTargetMinutes: 1200, weeklyMaxMinutes: 1500, dailyMaxMinutes: null, minRestHours: null, maxConsecutiveDays: null, workDays: [1, 3, 5], stationIds: [], note: 'Okul günleri öğleden sonra' },
    role: null,
    business: { weeklyLimitMinutes: 2700, minRestHours: 11, maxConsecutiveDays: 6, businesses: ['Yılmaz Kafe'] },
    effective: {
      workMode: { value: 'PART_TIME', source: 'PERSON' },
      weeklyTargetMinutes: { value: 1200, source: 'PERSON' },
      weeklyMaxMinutes: { value: 1500, source: 'PERSON' },
      dailyMaxMinutes: { value: null, source: 'BUSINESS' },
      workDays: { value: [1, 3, 5], source: 'PERSON' },
      stationIds: { value: [], source: 'BUSINESS' },
      minRestHours: { value: 11, source: 'BUSINESS' },
      maxConsecutiveDays: { value: 6, source: 'BUSINESS' },
    },
    stations: [],
  };

  it('kişi kartında geçerli sınırları kaynağıyla gösterir ve düzenler', async () => {
    const { api } = renderApp(`/panel/kisiler/${ID}?sekme=vardiyalar`, {
      ...signedIn,
      routes: { ...detailRoutes(ownerAccess()), [`GET /planning/limits/people/${ID}`]: limits, [`PUT /planning/limits/people/${ID}`]: limits },
    });
    const table = await screen.findByRole('table', { name: 'Mesai planlama sınırları' });
    expect(within(table).getByText('Yarı zamanlı (kişiye özel)')).toBeInTheDocument();
    expect(within(table).getByText('20 sa (kişiye özel)')).toBeInTheDocument();
    expect(within(table).getByText('11 sa (işletmeden)')).toBeInTheDocument();
    expect(within(table).getByText('Pzt, Çar, Cum (kişiye özel)')).toBeInTheDocument();
    expect(within(table).getByText('Okul günleri öğleden sonra')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Sınırları düzenle' }));
    const dialog = await screen.findByRole('dialog', { name: 'Ali Demir: mesai planlama' });
    expect(within(dialog).getByLabelText('Haftalık hedef (saat)')).toHaveValue('20');
    await userEvent.clear(within(dialog).getByLabelText('Günlük en fazla (saat)'));
    await userEvent.type(within(dialog).getByLabelText('Günlük en fazla (saat)'), '6');
    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Cmt' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PUT', `/planning/limits/people/${ID}`)).toHaveLength(1));
    expect(api.find('PUT', `/planning/limits/people/${ID}`)[0].body).toEqual({
      workMode: 'PART_TIME', weeklyTargetMinutes: 1200, weeklyMaxMinutes: 1500, dailyMaxMinutes: 360, minRestHours: null, maxConsecutiveDays: null, workDays: [1, 3, 5, 6], stationIds: [], note: 'Okul günleri öğleden sonra',
    });
  });

  it('planlama ayarlarında rol sınırlarını düzenler; sunucu hatasını gösterir', async () => {
    const roles: RoleLimits = {
      canEdit: true,
      roles: [
        { id: 'r-owner', name: 'Hesap Sahibi', isOwner: true, members: 1, limits: null },
        { id: 'r-part', name: 'Yarı zamanlı', isOwner: false, members: 3, limits: null },
      ],
      stations: [],
    };
    const { api } = renderApp('/panel/planlama-ayarlari?sekme=rol-sinirlari', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /planning/stations': [],
        'GET /planning/limits/roles': roles,
        'PUT /planning/limits/roles/r-part': reply(400, { statusCode: 400, code: 'PLANNING_LIMIT_INVALID', message: 'Haftalık en fazla süre işletmenin haftalık süresini (45 sa) geçemez.' }),
      },
    });
    const table = await screen.findByRole('table', { name: 'Rol planlama sınırları' });
    expect(within(table).queryByText('Hesap Sahibi')).not.toBeInTheDocument();
    await userEvent.click(within(table).getByRole('button', { name: 'Yarı zamanlı sınırlarını düzenle' }));
    const dialog = await screen.findByRole('dialog', { name: 'Yarı zamanlı rolü: planlama sınırları' });
    await userEvent.type(within(dialog).getByLabelText('Haftalık en fazla (saat)'), '50');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PUT', '/planning/limits/roles/r-part')).toHaveLength(1));
    expect((api.find('PUT', '/planning/limits/roles/r-part')[0].body as { weeklyMaxMinutes: number }).weeklyMaxMinutes).toBe(3000);
    expect(await within(dialog).findByText(/işletmenin haftalık süresini \(45 sa\) geçemez/)).toBeInTheDocument();
  });
});

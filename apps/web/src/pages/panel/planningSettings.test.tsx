import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { PlanningRules, QuickShift, StaffingGaps, StaffingRule, Station } from '../../api/phase41';
import type { MyAccess, Shift } from '../../api/types';
import { addDays, dayKey, startOfWeek } from '../../lib/format';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, ownerAccess, reply, signedInRoutes, staffAccess } from '../../test/fakeApi';
import '../../test/gunOrtasi';
import { renderApp } from '../../test/render';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const monday = startOfWeek(new Date());
const at = (h: number, dayOffset = 0) => {
  const d = addDays(monday, dayOffset);
  d.setHours(h, 0, 0, 0);
  return d.toISOString();
};

const bar: Station = { id: 'st-bar', businessId: BUSINESS_ID, name: 'Bar', color: '#1565C0', sortOrder: 0, archived: false };
const kasa: Station = { id: 'st-kasa', businessId: BUSINESS_ID, name: 'Kasa', color: null, sortOrder: 1, archived: false };
const opening: QuickShift = {
  id: 'q-1', businessId: BUSINESS_ID, name: 'Açılış', startMinute: 420, endMinute: 900, start: '07:00', end: '15:00', overnight: false, durationMinutes: 480,
  stationId: 'st-bar', stationName: 'Bar', sortOrder: 0, archived: false,
};
const night: QuickShift = {
  id: 'q-2', businessId: BUSINESS_ID, name: 'Gece', startMinute: 1320, endMinute: 360, start: '22:00', end: '06:00', overnight: true, durationMinutes: 480,
  stationId: null, stationName: null, sortOrder: 1, archived: false,
};
const lunch: StaffingRule = {
  id: 'sr-1', branchId: BRANCH_ID, weekday: 5, startMinute: 720, endMinute: 900, start: '12:00', end: '15:00', minPeople: 2, maxPeople: 4, mode: 'BLOCK', modeLabel: 'Engelle',
  note: 'Öğle yoğunluğu', label: 'Cuma 12:00–15:00', archived: false,
};
const values = { minRestHours: 11, restMode: 'WARN', maxConsecutiveDays: null, consecutiveMode: 'WARN' } as const;
const rules = (over: Partial<PlanningRules> = {}): PlanningRules => ({ businessId: BUSINESS_ID, saved: false, canManage: true, defaults: values, ...values, ...over });

/** Şube kapsamında planlama yetkisi olan yönetici. */
function branchManager(): MyAccess {
  const a = staffAccess();
  return { ...a, role: { ...a.role, name: 'Şube Müdürü' }, permissions: { ...a.permissions, SHIFT_VIEW: 'BRANCH', SHIFT_MANAGE: 'BRANCH' } };
}

const routes = (extra: Record<string, unknown> = {}, access: MyAccess = ownerAccess()) => ({
  ...signedInRoutes(access),
  'GET /planning/stations': [bar, kasa],
  'GET /planning/quick-shifts': [opening, night],
  'GET /planning/staffing-rules': [lunch],
  'GET /planning/rules': rules(),
  ...extra,
});

describe('planlama ayarları', () => {
  it('istasyonları listeler, yenisini ekler ve onay alarak arşive kaldırır', async () => {
    const { api } = renderApp('/panel/planlama-ayarlari', {
      ...signedIn,
      routes: routes({ 'POST /planning/stations': reply(201, { ...bar, id: 'st-new', name: 'Mutfak' }), 'POST /planning/stations/st-kasa/archive': reply(201, { ...kasa, archived: true }) }),
    });
    const table = await screen.findByRole('table', { name: 'İstasyonlar' });
    expect(within(table).getByText('Bar')).toBeInTheDocument();
    expect(api.find('GET', '/planning/stations')[0].query.get('businessId')).toBe(BUSINESS_ID);

    await userEvent.click(screen.getByRole('button', { name: 'İstasyon ekle' }));
    const dialog = await screen.findByRole('dialog', { name: 'İstasyon ekle' });
    expect(within(dialog).getByRole('button', { name: 'Kaydet' })).toBeDisabled();
    await userEvent.type(within(dialog).getByLabelText(/İstasyon adı/), ' Mutfak ');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('POST', '/planning/stations')).toHaveLength(1));
    expect(api.find('POST', '/planning/stations')[0].body).toMatchObject({ businessId: BUSINESS_ID, name: 'Mutfak' });

    await userEvent.click(within(within(table).getByText('Kasa').closest('tr')!).getByRole('button', { name: 'Arşive kaldır' }));
    const confirm = await screen.findByRole('dialog', { name: 'Arşive kaldırılsın mı?' });
    expect(within(confirm).getByText(/"Kasa" listelerden kalkar/)).toBeInTheDocument();
    expect(api.find('POST', '/planning/stations/st-kasa/archive')).toHaveLength(0);
    await userEvent.click(within(confirm).getByRole('button', { name: 'Arşive kaldır' }));
    await waitFor(() => expect(api.find('POST', '/planning/stations/st-kasa/archive')).toHaveLength(1));
  });

  it('arşiv sekmesinde geri alır; boş durumu gösterir; aynı ad hatasını pencerede yazar', async () => {
    const { api } = renderApp('/panel/planlama-ayarlari', {
      ...signedIn,
      routes: routes({
        'GET /planning/stations': (req: { query: URLSearchParams }) => (req.query.get('archived') === 'true' ? [{ ...kasa, archived: true }] : []),
        'POST /planning/stations/st-kasa/restore': reply(201, kasa),
        'POST /planning/stations': reply(409, { statusCode: 409, code: 'NAME_TAKEN', message: 'Bu adda bir istasyon zaten var.' }),
      }),
    });
    expect(await screen.findByText('Henüz istasyon yok')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'İstasyon ekle' }));
    const dialog = await screen.findByRole('dialog', { name: 'İstasyon ekle' });
    await userEvent.type(within(dialog).getByLabelText(/İstasyon adı/), 'Kasa');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    expect(await within(dialog).findByText('Bu adda bir istasyon zaten var.')).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Vazgeç' }));

    await userEvent.click(screen.getByRole('button', { name: 'Arşiv' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Geri al' }));
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'Arşivden geri alınsın mı?' })).getByRole('button', { name: 'Geri al' }));
    await waitFor(() => expect(api.find('POST', '/planning/stations/st-kasa/restore')).toHaveLength(1));
  });

  it('hazır vardiyaları gösterir ve dakika olarak kaydeder', async () => {
    const { api } = renderApp('/panel/planlama-ayarlari?sekme=hazir-vardiyalar', { ...signedIn, routes: routes({ 'POST /planning/quick-shifts': reply(201, opening) }) });
    const table = await screen.findByRole('table', { name: 'Hazır vardiyalar' });
    expect(within(table).getByText('07:00–15:00')).toBeInTheDocument();
    expect(within(table).getByText('ertesi gün biter')).toBeInTheDocument();
    expect(within(within(table).getByText('Açılış').closest('tr')!).getByText('8 sa')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Hazır vardiya ekle' }));
    const dialog = await screen.findByRole('dialog', { name: 'Hazır vardiya ekle' });
    await userEvent.type(within(dialog).getByLabelText(/^Ad/), 'Kapanış');
    await userEvent.clear(within(dialog).getByLabelText('Başlangıç'));
    await userEvent.type(within(dialog).getByLabelText('Başlangıç'), '16:00');
    await userEvent.clear(within(dialog).getByLabelText('Bitiş'));
    await userEvent.type(within(dialog).getByLabelText('Bitiş'), '00:30');
    expect(within(dialog).getByText('Ertesi gün biter.')).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('combobox', { name: 'İstasyon' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Kasa' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('POST', '/planning/quick-shifts')).toHaveLength(1));
    expect(api.find('POST', '/planning/quick-shifts')[0].body).toEqual({ businessId: BUSINESS_ID, name: 'Kapanış', startMinute: 960, endMinute: 30, stationId: 'st-kasa' });
  });

  it('kadro kuralını doğrular: ters saat ve boş kişi sayısı kaydedilmez, geçerli kural gönderilir', async () => {
    const { api } = renderApp('/panel/planlama-ayarlari?sekme=kadro', { ...signedIn, routes: routes({ 'POST /planning/staffing-rules': reply(201, lunch) }) });
    const table = await screen.findByRole('table', { name: 'Kadro kuralları' });
    const row = within(table).getByText('Cuma').closest('tr')!;
    expect(within(row).getByText('2 kişi')).toBeInTheDocument();
    expect(within(row).getByText('Engelle')).toBeInTheDocument();
    expect(api.find('GET', '/planning/staffing-rules')[0].query.get('branchId')).toBe(BRANCH_ID);

    await userEvent.click(screen.getByRole('button', { name: 'Kadro kuralı ekle' }));
    const dialog = await screen.findByRole('dialog', { name: 'Kadro kuralı ekle' });
    const save = within(dialog).getByRole('button', { name: 'Kaydet' });
    await userEvent.clear(within(dialog).getByLabelText('En az kişi'));
    expect(within(dialog).getByText('En az ya da en çok kişi sayısından biri girilmeli.')).toBeInTheDocument();
    expect(save).toBeDisabled();
    await userEvent.type(within(dialog).getByLabelText('En az kişi'), '3');
    await userEvent.type(within(dialog).getByLabelText('En çok kişi'), '2');
    expect(within(dialog).getByText('En çok kişi sayısı en az kişi sayısından küçük olamaz.')).toBeInTheDocument();
    await userEvent.clear(within(dialog).getByLabelText('En çok kişi'));
    await userEvent.type(within(dialog).getByLabelText('En çok kişi'), '5');
    await userEvent.clear(within(dialog).getByLabelText('Bitiş'));
    await userEvent.type(within(dialog).getByLabelText('Bitiş'), '11:00');
    expect(within(dialog).getByText(/Bitiş saati başlangıçtan sonra olmalı/)).toBeInTheDocument();
    await userEvent.clear(within(dialog).getByLabelText('Bitiş'));
    await userEvent.type(within(dialog).getByLabelText('Bitiş'), '14:30');
    await userEvent.click(within(dialog).getByRole('radio', { name: /Engelle/ }));
    await userEvent.click(within(dialog).getByRole('combobox', { name: 'Gün' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Cumartesi' }));
    await userEvent.click(save);
    await waitFor(() => expect(api.find('POST', '/planning/staffing-rules')).toHaveLength(1));
    expect(api.find('POST', '/planning/staffing-rules')[0].body).toEqual({ branchId: BRANCH_ID, weekday: 6, startMinute: 720, endMinute: 870, minPeople: 3, maxPeople: 5, mode: 'BLOCK', note: null });
  });

  it('dinlenme ve ardışık gün kurallarını kaydeder; varsayılanı ve sınır dışı değeri bildirir', async () => {
    const { api } = renderApp('/panel/planlama-ayarlari?sekme=kurallar', {
      ...signedIn,
      routes: routes({ 'PUT /planning/rules': rules({ saved: true, minRestHours: 12, restMode: 'BLOCK', maxConsecutiveDays: 6, consecutiveMode: 'WARN' }) }),
    });
    expect(await screen.findByText(/varsayılanlar geçerli: 11 saat dinlenme uyarısı/)).toBeInTheDocument();
    const rest = screen.getByLabelText('En az dinlenme (saat)');
    expect(rest).toHaveValue('11');
    await userEvent.clear(rest);
    await userEvent.type(rest, '30');
    expect(screen.getByText('Dinlenme süresi 0 ile 24 saat arasında tam sayı olmalı.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Kuralları kaydet' })).toBeDisabled();
    await userEvent.clear(rest);
    await userEvent.type(rest, '12');
    await userEvent.click(within(screen.getByRole('radiogroup', { name: 'Süre kısa kalırsa' })).getByRole('radio', { name: /Engelle/ }));
    await userEvent.click(screen.getByRole('switch', { name: 'Ardışık gün sınırı uygula' }));
    expect(screen.getByLabelText('Üst üste en fazla gün')).toHaveValue('6');
    await userEvent.click(screen.getByRole('button', { name: 'Kuralları kaydet' }));
    await waitFor(() => expect(api.find('PUT', '/planning/rules')).toHaveLength(1));
    expect(api.find('PUT', '/planning/rules')[0].body).toEqual({ businessId: BUSINESS_ID, minRestHours: 12, restMode: 'BLOCK', maxConsecutiveDays: 6, consecutiveMode: 'WARN' });
    expect(await screen.findByText('Planlama kuralları kaydedildi.')).toBeInTheDocument();
  });

  it('şube yöneticisi işletme tanımlarını görür ama değiştiremez; kuralları salt okunur görür', async () => {
    renderApp('/panel/planlama-ayarlari', { ...signedIn, routes: routes({ 'GET /planning/rules': rules({ canManage: false }) }, branchManager()) });
    expect(await screen.findByRole('table', { name: 'İstasyonlar' })).toBeInTheDocument();
    expect(screen.getByText(/yalnız işletme genelinde planlama yetkisi olanlar değiştirebilir/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'İstasyon ekle' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Arşive kaldır' })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('tab', { name: 'Dinlenme ve ardışık gün' }));
    expect(await screen.findByLabelText('En az dinlenme (saat)')).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Kuralları kaydet' })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('tab', { name: 'Kadro kuralları' }));
    expect(await screen.findByRole('button', { name: 'Kadro kuralı ekle' })).toBeInTheDocument();
  });

  it('planlama yetkisi olmayan personel sayfayı açamaz; yetkili menüde görür', async () => {
    const staff = renderApp('/panel/planlama-ayarlari', { ...signedIn, routes: routes({}, staffAccess()) });
    await waitFor(() => expect(staff.api.find('GET', '/me/access').length).toBeGreaterThan(0));
    await waitFor(() => expect(screen.queryByRole('progressbar')).not.toBeInTheDocument());
    expect(screen.queryByRole('heading', { name: 'Planlama ayarları' })).not.toBeInTheDocument();
    expect(staff.api.find('GET', '/planning/stations')).toHaveLength(0);
    staff.unmount();

    renderApp('/panel/planlama-ayarlari', { ...signedIn, routes: routes() });
    expect(await screen.findByRole('heading', { name: 'Planlama ayarları' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Menüyü aç' }));
    expect(within(await screen.findByRole('navigation', { name: 'Ana menü' })).getByRole('link', { name: 'Planlama ayarları' })).toBeInTheDocument();
  });

  it('satışa göre kadro önerir: satır çıkarılır, sayı değişir, seçilenler birlikte eklenir', async () => {
    const item = { startMinute: 720, endMinute: 840, minPeople: 3, hourlyNet: 850000, plannedPeople: 1.6 };
    const { api } = renderApp('/panel/planlama-ayarlari?sekme=kadro', {
      ...signedIn,
      routes: routes({
        'GET /planning/staffing-rules/suggestions': {
          branchId: BRANCH_ID, weeks: 8, currency: 'TRY', status: 'OK', perPersonHour: 280000,
          items: [{ ...item, weekdays: [1, 2, 3, 4, 5, 6, 7] }, { ...item, weekdays: [5, 6], startMinute: 1080, endMinute: 1260 }, { ...item, weekdays: [7], startMinute: 600, endMinute: 780 }],
        },
        'POST /planning/staffing-rules/bulk': reply(201, { created: [], skipped: 0 }),
      }),
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Satışa göre öner' }));
    const dialog = await screen.findByRole('dialog', { name: 'Satışa göre kadro önerisi' });
    expect(await within(dialog).findByText(/bir kişi saatte ortalama ₺2\.800 ciroya yetişmiş/)).toBeInTheDocument();
    expect(within(dialog).getAllByText('saatte ortalama ₺8.500, planda ortalama 1,6 kişi')).toHaveLength(3);
    expect(api.find('GET', '/planning/staffing-rules/suggestions')[0].query.get('branchId')).toBe(BRANCH_ID);

    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Pazar 10:00–13:00' }));
    const people = within(dialog).getByRole('textbox', { name: 'Cuma, Cumartesi 18:00–21:00 en az kişi' });
    await userEvent.clear(people);
    expect(within(dialog).getByRole('button', { name: 'Seçilenleri ekle (2)' })).toBeDisabled();
    await userEvent.type(people, '4');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Seçilenleri ekle (2)' }));
    await waitFor(() => expect(api.find('POST', '/planning/staffing-rules/bulk')).toHaveLength(1));
    expect(api.find('POST', '/planning/staffing-rules/bulk')[0].body).toEqual({
      branchId: BRANCH_ID,
      items: [
        { weekday: null, startMinute: 720, endMinute: 840, minPeople: 3 },
        { weekday: 5, startMinute: 1080, endMinute: 1260, minPeople: 4 },
        { weekday: 6, startMinute: 1080, endMinute: 1260, minPeople: 4 },
      ],
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('öneri çıkmıyorsa nedenini söyler', async () => {
    renderApp('/panel/planlama-ayarlari?sekme=kadro', {
      ...signedIn,
      routes: routes({ 'GET /planning/staffing-rules/suggestions': { branchId: BRANCH_ID, weeks: 8, currency: 'TRY', status: 'NO_SHIFTS', perPersonHour: null, items: [] } }),
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Satışa göre öner' }));
    expect(await screen.findByText('Geçmişte vardiya planı yok')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Seçilenleri ekle/ })).not.toBeInTheDocument();
  });
});

describe('vardiya planı: hazır vardiya, istasyon ve kadro uyarısı', () => {
  const people = [{ membershipId: 'm-staff', fullName: 'Ayşe Yılmaz', roleName: 'Garson' }];
  const shift: Shift = { id: 's1', branchId: BRANCH_ID, branchName: 'Kadıköy', membershipId: 'm-staff', personName: 'Ayşe Yılmaz', startsAt: at(9), endsAt: at(17), note: null, stationId: 'st-bar' };
  const gaps: StaffingGaps = {
    branchId: BRANCH_ID,
    weekStart: dayKey(monday),
    ruleCount: 1,
    under: 1,
    over: 0,
    items: [{ ruleId: 'sr-1', day: dayKey(addDays(monday, 4)), kind: 'UNDER', start: '12:00', end: '15:00', required: 2, planned: 1, mode: 'BLOCK', message: '12:00–15:00 arasında en az 2 kişi gerekli; planlanan en az 1 kişi.' }],
  };
  const planRoutes = (extra: Record<string, unknown> = {}) =>
    routes({
      'GET /shifts': [shift],
      [`GET /branches/${BRANCH_ID}/staff`]: people,
      'POST /shifts/check': { ok: true, blocked: false, needsConfirmation: false, issues: [], weekMinutes: 0, alternatives: [] },
      'GET /planning/staffing-gaps': gaps,
      ...extra,
    });

  it('hazır vardiya saatleri ve istasyonu forma yazar; istasyon vardiyayla gönderilir', async () => {
    const { api } = renderApp('/panel/vardiya', { ...signedIn, routes: planRoutes({ 'PATCH /shifts/s1': shift }) });
    await userEvent.click(await screen.findByRole('button', { name: 'Ayşe Yılmaz 09:00–17:00 vardiyasını düzenle' }));
    const dialog = await screen.findByRole('dialog', { name: 'Vardiyayı düzenle' });
    expect(await within(dialog).findByRole('combobox', { name: 'İstasyon' })).toHaveTextContent('Bar');
    await userEvent.click(within(await within(dialog).findByRole('group', { name: 'Hazır vardiyalar' })).getByRole('button', { name: 'Gece 22:00–06:00' }));
    expect(within(dialog).getByLabelText('Başlangıç')).toHaveValue('22:00');
    expect(within(dialog).getByLabelText('Bitiş')).toHaveValue('06:00');
    await userEvent.click(within(dialog).getByRole('combobox', { name: 'İstasyon' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Kasa' }));
    await userEvent.click(within(dialog).getByRole('button', { name: /Kaydet|Yine de kaydet/ }));
    await waitFor(() => expect(api.find('PATCH', '/shifts/s1')).toHaveLength(1));
    const body = api.find('PATCH', '/shifts/s1')[0].body as { stationId: string; startsAt: string };
    expect(body.stationId).toBe('st-kasa');
    expect(new Date(body.startsAt).getHours()).toBe(22);
  });

  it('kadro kuralı uyarısını çakışma penceresinde gösterir ve onayla kaydeder', async () => {
    const { api } = renderApp('/panel/vardiya', {
      ...signedIn,
      routes: planRoutes({
        'POST /shifts/check': {
          ok: false, blocked: false, needsConfirmation: true, weekMinutes: 480, alternatives: [],
          issues: [
            { kind: 'STAFFING', severity: 'WARN', message: 'Cuma 12:00–15:00 arasında en çok 4 kişi çalışabilir; bu vardiyayla 5 kişi olur.' },
            { kind: 'CONSECUTIVE_DAYS', severity: 'WARN', message: 'Ayşe Yılmaz üst üste 7 gün çalışmış olur (sınır 6 gün).' },
          ],
        },
        'PATCH /shifts/s1': shift,
      }),
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Ayşe Yılmaz 09:00–17:00 vardiyasını düzenle' }));
    const dialog = await screen.findByRole('dialog', { name: 'Vardiyayı düzenle' });
    await userEvent.click(within(await within(dialog).findByRole('group', { name: 'Hazır vardiyalar' })).getByRole('button', { name: 'Açılış 07:00–15:00' }));
    expect(await within(dialog).findByText(/en çok 4 kişi çalışabilir/)).toBeInTheDocument();
    expect(within(dialog).getByText(/üst üste 7 gün/)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Yine de kaydet' }));
    await waitFor(() => expect(api.find('PATCH', '/shifts/s1')).toHaveLength(1));
    expect(api.find('PATCH', '/shifts/s1')[0].body).toMatchObject({ allowWarnings: true });
  });

  it('planın üstünde eksik kadroyu bildirir ve ayrıntıyı açar', async () => {
    const { api } = renderApp('/panel/vardiya', { ...signedIn, routes: planRoutes() });
    expect(await screen.findByText(/Kadro kurallarına göre bu hafta 1 aralıkta kadro eksik/)).toBeInTheDocument();
    expect(api.find('GET', '/planning/staffing-gaps')[0].query.get('weekStart')).toBe(dayKey(monday));
    await userEvent.click(screen.getByRole('button', { name: 'Ayrıntı' }));
    expect(within(screen.getByRole('list', { name: 'Kadro uyarıları' })).getByText(/en az 2 kişi gerekli/)).toBeInTheDocument();
  });
});

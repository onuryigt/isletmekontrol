/** Çalışma bölümleri: tanım, girişten sonra seçim, kayıtta düzeltme ve bölüm bazında saat. */
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { DepartmentHours } from '../../api/phase41';
import { sumDepartments } from '../../lib/departments';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, type FakeRequest, ownerAccess, reply, signedInRoutes, staffAccess } from '../../test/fakeApi';
import '../../test/gunOrtasi';
import { renderApp } from '../../test/render';
import { editedTimes } from './AttendancePanelPage';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const KITCHEN = 'aaaaaaaa-0000-4000-8000-000000000001';
const HALL = 'aaaaaaaa-0000-4000-8000-000000000002';
const dep = (id: string, name: string, sortOrder: number) => ({ id, businessId: BUSINESS_ID, name, sortOrder, archived: false });
const list = [dep(KITCHEN, 'Mutfak', 0), dep(HALL, 'Servis', 1)];
const hours = (departmentId: string | null, departmentName: string | null, activeMinutes: number): DepartmentHours => ({ departmentId, departmentName, recordCount: 1, presenceMinutes: activeMinutes + 30, breakMinutes: 30, activeMinutes });
const rec = (minutesAgo: number, over = {}) => ({
  id: 'r1', branchId: BRANCH_ID, branchName: 'Kadıköy', membershipId: 'm-9', personName: 'Ali Kaya', clockInAt: new Date(Date.now() - minutesAgo * 60_000).toISOString(), clockOutAt: null,
  clockInDistanceM: null, clockOutDistanceM: null, source: 'SELF', note: null, edited: false, grossMinutes: 0, breakMinutes: 0, unpaidBreakMinutes: 0, netMinutes: 0, breaks: [], openBreak: null, longBreaks: 0,
  departmentId: null, departmentName: null, ...over,
});

it('kişi süzülünce bölüm toplamı görünen kişilerden hesaplanır; bölümsüz sonda kalır', () => {
  const order = [hours(KITCHEN, 'Mutfak', 0), hours(HALL, 'Servis', 0), hours(null, null, 0)];
  const rows = [{ departments: [hours(null, null, 60), hours(KITCHEN, 'Mutfak', 120)] }, { departments: [hours(KITCHEN, 'Mutfak', 30)] }, {}];
  expect(sumDepartments(rows, order).map((d) => [d.departmentName, d.activeMinutes, d.people])).toEqual([['Mutfak', 150, 2], [null, 60, 1]]);
});

describe('bölüm tanımı', () => {
  const rules = (over: Record<string, unknown> = {}) => ({
    ...signedInRoutes(ownerAccess()),
    'GET /break-rules': [],
    'GET /break-allowances': { business: null, roles: [], members: [], counts: { role: 0, member: 0 } },
    'GET /departments': list,
    ...over,
  });

  it('ekler, sırasını değiştirir ve arşivler', async () => {
    const { api } = renderApp('/panel/mesai-kurallari', {
      ...signedIn,
      routes: rules({
        'POST /departments': reply(409, { code: 'NAME_TAKEN', message: 'Bu adda bir çalışma bölümü zaten var.' }),
        [`PATCH /departments/${KITCHEN}`]: list[0],
        [`PATCH /departments/${HALL}`]: list[1],
        [`POST /departments/${KITCHEN}/archive`]: list[0],
      }),
    });
    const rows = await screen.findByRole('list', { name: 'Çalışma bölümleri' });
    expect(within(rows).getAllByRole('listitem')).toHaveLength(2);
    expect(screen.getByRole('button', { name: 'Mutfak: yukarı taşı' })).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: 'Servis: yukarı taşı' }));
    await waitFor(() => expect(api.find('PATCH', `/departments/${KITCHEN}`)).toHaveLength(1));
    expect(api.find('PATCH', `/departments/${HALL}`)[0].body).toEqual({ sortOrder: 0 });
    expect(api.find('PATCH', `/departments/${KITCHEN}`)[0].body).toEqual({ sortOrder: 1 });

    await userEvent.click(screen.getByRole('button', { name: 'Bölüm ekle' }));
    const dialog = await screen.findByRole('dialog', { name: 'Bölüm ekle' });
    await userEvent.type(within(dialog).getByLabelText(/Bölüm adı/), '  Mutfak ');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    expect(await within(dialog).findByText('Bu adda bir çalışma bölümü zaten var.')).toBeInTheDocument();
    expect(api.find('POST', '/departments')[0].body).toEqual({ businessId: BUSINESS_ID, name: 'Mutfak' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Vazgeç' }));

    await userEvent.click(await screen.findByRole('button', { name: 'Mutfak: arşivle' }));
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'Bölümü arşivle' })).getByRole('button', { name: 'Arşivle' }));
    await waitFor(() => expect(api.find('POST', `/departments/${KITCHEN}/archive`)).toHaveLength(1));
  });

  it('eski sunucuda bölüm kartı görünmez', async () => {
    renderApp('/panel/mesai-kurallari', { ...signedIn, routes: rules({ 'GET /departments': reply(404, { message: 'yok' }) }) });
    await screen.findByText('Henüz mola hakkı kuralı yok');
    await waitFor(() => expect(screen.queryByText('Çalışma bölümleri')).toBeNull());
  });
});

describe('girişten sonra bölüm seçimi', () => {
  const branch = { id: BRANCH_ID, businessId: BUSINESS_ID, name: 'Kadıköy', businessName: 'Yılmaz Kafe', requiresLocation: false, radiusM: null, departments: [{ id: KITCHEN, name: 'Mutfak' }, { id: HALL, name: 'Servis' }] };
  const mine = (me: () => unknown, over: Record<string, unknown> = {}) => ({ ...signedInRoutes(staffAccess()), 'GET /attendance/me': me, 'GET /operational-requests/mine': [], 'GET /overtime/mine': [], 'GET /attendance-corrections': [], ...over });
  const me = (open: unknown) => ({ open, breakTypes: [], upcomingShifts: [], recent: [], branches: [branch] });

  it('ilk 10 dakikada sorar, seçimi kaydeder', async () => {
    let open = rec(2);
    const { api } = renderApp('/m/giris-cikis', {
      ...signedIn,
      routes: mine(() => me(open), { 'POST /attendance/department': (r: FakeRequest) => { open = rec(2, { departmentId: r.body.departmentId, departmentName: 'Servis' }); return open; } }),
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Servis' }));
    expect(await screen.findByText('Bölümünüz: Servis')).toBeInTheDocument();
    expect(api.find('POST', '/attendance/department')[0].body).toEqual({ departmentId: HALL });
    expect(screen.getByRole('button', { name: 'Servis' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('süre geçince düğmeler yerine yalnız seçilen bölüm yazar', async () => {
    renderApp('/m/giris-cikis', { ...signedIn, routes: mine(() => me(rec(11, { departmentId: KITCHEN, departmentName: 'Mutfak' }))) });
    expect(await screen.findByText('Bölümünüz: Mutfak')).toBeInTheDocument();
    expect(screen.queryByText('Bugün hangi bölümde çalışıyorsunuz?')).toBeNull();
  });
});

it('yönetici yalnız bölümü değiştirince neden istenmez, saat gönderilmez', async () => {
  const a = ownerAccess();
  const { api } = renderApp('/panel/giris-cikis', {
    ...signedIn,
    routes: {
      ...signedInRoutes(a),
      'GET /attendance': [rec(120, { departmentId: 'eski', departmentName: 'Eski bölüm' })],
      'GET /attendance/missed': [],
      'GET /attendance/breaks': [],
      'GET /attendance-corrections': [],
      'GET /departments': list,
      'PATCH /attendance/r1': rec(120),
    },
  });
  expect(await screen.findByText('Eski bölüm')).toBeInTheDocument();
  await userEvent.click(await screen.findByRole('button', { name: 'Ali Kaya kaydını düzenle' }));
  const dialog = await screen.findByRole('dialog');
  await userEvent.click(await within(dialog).findByRole('combobox', { name: 'Çalışma bölümü' }));
  await userEvent.click(await screen.findByRole('option', { name: 'Mutfak' }));
  await userEvent.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
  await waitFor(() => expect(api.find('PATCH', '/attendance/r1')).toHaveLength(1));
  expect(api.find('PATCH', '/attendance/r1')[0].body).toEqual({ departmentId: KITCHEN });
});

it('yönetici düzeltmesi: dolu not silinirse null gider; açık kayıtta boş çıkış gönderilmez', async () => {
  const a = ownerAccess();
  const { api } = renderApp('/panel/giris-cikis', {
    ...signedIn,
    routes: {
      ...signedInRoutes(a),
      'GET /attendance': [rec(120, { departmentId: null, departmentName: null, note: 'Eski not', clockOutAt: null })],
      'GET /attendance/missed': [],
      'GET /attendance/breaks': [],
      'GET /attendance-corrections': [],
      'GET /departments': list,
      'PATCH /attendance/r1': rec(120),
    },
  });
  await userEvent.click(await screen.findByRole('button', { name: 'Ali Kaya kaydını düzenle' }));
  const dialog = await screen.findByRole('dialog');
  await userEvent.clear(within(dialog).getByRole('textbox', { name: 'Not' }));
  fireEvent.change(within(dialog).getByLabelText(/^Giriş/), { target: { value: '03:03' } });
  await userEvent.type(within(dialog).getByRole('textbox', { name: /Düzeltme nedeni/ }), 'Geç okuttu');
  await userEvent.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
  await waitFor(() => expect(api.find('PATCH', '/attendance/r1')).toHaveLength(1));
  const body = api.find('PATCH', '/attendance/r1')[0].body as Record<string, unknown>;
  expect(body).toMatchObject({ note: null, reason: 'Geç okuttu', clockInAt: expect.any(String) });
  expect(body).not.toHaveProperty('clockOutAt');
});

describe('yönetici düzeltmesi yalnız değişen saati gönderir', () => {
  // Yerel saatle 10:01:47 – 18:21:39; pencere yalnız saat ve dakikayı gösterir.
  const inAt = new Date(2026, 11, 28, 10, 1, 47).toISOString();
  const outAt = new Date(2026, 11, 28, 18, 21, 39).toISOString();
  const at = (day: number, h: number, m: number) => new Date(2026, 11, day, h, m).toISOString();
  const edit = async (change: [RegExp, string][]) => {
    const { api } = renderApp('/panel/giris-cikis', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /attendance': [rec(0, { departmentId: null, departmentName: null, clockInAt: inAt, clockOutAt: outAt })],
        'GET /attendance/missed': [],
        'GET /attendance/breaks': [],
        'GET /attendance-corrections': [],
        'GET /departments': list,
        'PATCH /attendance/r1': rec(0),
      },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Ali Kaya kaydını düzenle' }));
    const dialog = await screen.findByRole('dialog');
    for (const [label, value] of change) fireEvent.change(within(dialog).getByLabelText(label), { target: { value } });
    await userEvent.type(within(dialog).getByRole('textbox', { name: /Düzeltme nedeni/ }), 'Yanlış okuttu');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PATCH', '/attendance/r1')).toHaveLength(1));
    return api.find('PATCH', '/attendance/r1')[0].body;
  };
  const reason = 'Yanlış okuttu';
  const IN = /^Giriş/, OUT = /^Çıkış/, DAY = /^Gün/;

  it('yalnız giriş', async () => expect(await edit([[IN, '09:30']])).toEqual({ clockInAt: at(28, 9, 30), reason }));
  it('yalnız çıkış', async () => expect(await edit([[OUT, '19:00']])).toEqual({ clockOutAt: at(28, 19, 0), reason }));
  it('çıkışı silmek null gönderir', async () => expect(await edit([[OUT, '']])).toEqual({ clockOutAt: null, reason }));
  it('gün değişince ikisi de o kadar kayar, saniyeler kalır', async () =>
    expect(await edit([[DAY, '2026-12-27']])).toEqual({ clockInAt: new Date(2026, 11, 27, 10, 1, 47).toISOString(), clockOutAt: new Date(2026, 11, 27, 18, 21, 39).toISOString(), reason }));
  it('girişi çıkışın dakikasına ya da sonrasına almak çıkışa gün eklemez', async () => expect(await edit([[IN, '18:21']])).toEqual({ clockInAt: at(28, 18, 21), reason }));
});

describe('editedTimes', () => {
  const d = (day: number, h: number, m: number, s = 0) => new Date(2026, 11, day, h, m, s).toISOString();
  const night = { clockInAt: d(28, 22, 0, 5), clockOutAt: d(29, 6, 0, 9) };
  const form = { day: '2026-12-28', inTime: '22:00', outTime: '06:00' };
  it('gece vardiyası: giriş değişince çıkış ertesi günde kalır; giriş gece yarısından sonraya alınırsa aynı güne gelir', () => {
    expect(editedTimes(night, form, { ...form, inTime: '21:30' })).toEqual({ clockInAt: d(28, 21, 30), clockOutAt: night.clockOutAt });
    expect(editedTimes(night, form, { ...form, inTime: '00:30' })).toEqual({ clockInAt: d(28, 0, 30), clockOutAt: d(28, 6, 0, 9) });
    expect(editedTimes(night, form, { ...form, day: '2026-12-29', inTime: '00:30' })).toEqual({ clockInAt: d(29, 0, 30), clockOutAt: d(29, 6, 0, 9) });
  });
  it('yazılan çıkış girişten küçükse ertesi gündür, aynı dakikaysa değildir', () => {
    expect(editedTimes(night, form, { ...form, outTime: '05:00' }).clockOutAt).toBe(d(29, 5, 0));
    expect(editedTimes(night, form, { ...form, outTime: '22:00' }).clockOutAt).toBe(d(28, 22, 0));
  });
  it('yeni kayıt: gece yarısını aşan çıkış ertesi gündür, aynı dakika 24 saat sayılmaz', () => {
    expect(editedTimes(null, form, form)).toEqual({ clockInAt: d(28, 22, 0), clockOutAt: d(29, 6, 0) });
    expect(editedTimes(null, form, { ...form, outTime: '22:00' }).clockOutAt).toBe(d(28, 22, 0));
    expect(editedTimes(null, form, { ...form, outTime: '' }).clockOutAt).toBeNull();
  });
});

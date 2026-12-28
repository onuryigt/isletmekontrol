import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { type FixedShift, weeklyFixedMinutes } from '../../../lib/fixedShifts';
import { dayKey, startOfWeek } from '../../../lib/format';
import { BRANCH_ID, ownerAccess, reply } from '../../../test/fakeApi';
import { card, detailRoutes, ID, signedIn } from '../../../test/personnelFixtures';
import { renderApp } from '../../../test/render';

const monday = dayKey(startOfWeek(new Date()));
const PATH = `/panel/kisiler/${ID}?sekme=vardiyalar`;

const row = (over: Partial<FixedShift> = {}): FixedShift => ({
  id: 'fs-1',
  branchId: BRANCH_ID,
  branchName: 'Kadıköy',
  membershipId: ID,
  personName: 'Ali Demir',
  personActive: true,
  weekday: 2,
  start: '09:00',
  end: '17:00',
  overnight: false,
  minutes: 480,
  createsShift: true,
  note: 'Açılış',
  stationId: null,
  taskTitle: 'Vitrin düzeni',
  taskDescription: null,
  startsOn: '2026-01-05',
  endsOn: null,
  paused: false,
  canManage: true,
  updatedAt: '2026-01-05T08:00:00Z',
  weeks: [{ weekStart: monday, status: 'CREATED', reasons: [], startsAt: null, endsAt: null, shiftId: 'sh-1', taskId: 'tk-1' }],
  ...over,
});

const routes = (items: FixedShift[], extra: Record<string, unknown> = {}, access = ownerAccess()) => ({
  ...detailRoutes(access),
  'GET /shifts': [],
  'GET /fixed-shifts': { items },
  ...extra,
});
const withTasks = () => {
  const a = ownerAccess();
  return { ...a, permissions: { ...a.permissions, TASK_MANAGE: 'ACCOUNT' as const } };
};
const section = () => screen.findByRole('region', { name: 'Sabit mesai' });

describe('sabit haftalık mesai', () => {
  it('haftalık toplamı duraklatılan, bitmiş ve yalnız görev açan satır olmadan hesaplar', () => {
    const rows = [row(), row({ paused: true }), row({ endsOn: '2026-02-01' }), row({ createsShift: false }), row({ startsOn: '2099-01-01' })];
    expect(weeklyFixedMinutes(rows, '2026-12-28')).toBe(480);
  });

  it('programı ve haftanın sonucunu gösterir; yazılmayan haftanın nedeni okunur', async () => {
    renderApp(PATH, {
      ...signedIn,
      routes: routes([row(), row({ id: 'fs-2', weekday: 1, taskTitle: null, weeks: [{ weekStart: monday, status: 'SKIPPED', reasons: ['LEAVE', 'YENI_KOD'], startsAt: null, endsAt: null, shiftId: null, taskId: null }] })]),
    });
    const table = await within(await section()).findByRole('table', { name: 'Sabit mesai' });
    const [, first, second] = within(table).getAllByRole('row');
    expect(first).toHaveTextContent('Pazartesi');
    expect(first).toHaveTextContent('Bu hafta: yazılmadı: onaylı izni var');
    expect(first).not.toHaveTextContent('YENI_KOD');
    expect(second).toHaveTextContent('Salı');
    expect(second).toHaveTextContent('Vitrin düzeni');
    expect(second).toHaveTextContent('Bu hafta: vardiya ve görev hazır');
    expect(await section()).toHaveTextContent('Haftada 16 sa');
  });

  it('seçilen günler tek istekle gider ve kaç vardiya yazıldığı söylenir', async () => {
    const user = userEvent.setup({ delay: null });
    const { api } = renderApp(PATH, { ...signedIn, routes: routes([], { 'POST /fixed-shifts': reply(201, { items: [row()], created: { shifts: 2, tasks: 2 } }) }, withTasks()) });
    await user.click(await within(await section()).findByRole('button', { name: 'Sabit mesai ekle' }));
    const dialog = await screen.findByRole('dialog', { name: 'Sabit mesai ekle' });
    await user.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    expect(within(dialog).getByText('En az bir gün seçin.')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('checkbox', { name: 'Perşembe' }));
    await user.click(within(dialog).getByRole('checkbox', { name: 'Salı' }));
    await user.type(within(dialog).getByLabelText('Her hafta açılacak görev (isteğe bağlı)'), 'Vitrin düzeni');
    await user.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    expect(await screen.findByText('Sabit mesai eklendi. 2 vardiya yazıldı. 2 görev açıldı.')).toBeInTheDocument();
    expect(api.find('POST', '/fixed-shifts')[0].body).toMatchObject({ branchId: BRANCH_ID, membershipId: ID, weekdays: [2, 4], start: '09:00', end: '17:00', createsShift: true, taskTitle: 'Vitrin düzeni', endsOn: null });
  });

  it('görev verme yetkisi yoksa görev alanı çıkmaz ve görev bilgisi gönderilmez', async () => {
    const user = userEvent.setup({ delay: null });
    const access = ownerAccess();
    const { TASK_MANAGE: _yok, ...permissions } = access.permissions as Record<string, never>;
    const { api } = renderApp(PATH, { ...signedIn, routes: routes([], { 'POST /fixed-shifts': reply(201, { items: [row()], created: { shifts: 1, tasks: 0 } }) }, { ...access, permissions }) });
    await user.click(await within(await section()).findByRole('button', { name: 'Sabit mesai ekle' }));
    const dialog = await screen.findByRole('dialog', { name: 'Sabit mesai ekle' });
    expect(within(dialog).queryByLabelText(/görev/)).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole('checkbox', { name: 'Cuma' }));
    await user.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('POST', '/fixed-shifts')).toHaveLength(1));
    expect(api.find('POST', '/fixed-shifts')[0].body).not.toHaveProperty('taskTitle');
  });

  it('düzenlemede yalnız değişen alan gider; dokunulmayan hafta sayısı söylenir', async () => {
    const user = userEvent.setup({ delay: null });
    // Gece yarısı biten satır saat kutusunda 00:00 görünür; dokunulmadıkça gönderilmez.
    const { api } = renderApp(PATH, { ...signedIn, routes: routes([row({ end: '24:00' })], { 'PATCH /fixed-shifts/fs-1': { item: row(), created: { shifts: 1, tasks: 0 }, removed: 1, kept: 1 } }, withTasks()) });
    await user.click(await within(await section()).findByRole('button', { name: /Salı 09:00–24:00 sabit mesaisini düzenle/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Sabit mesaiyi düzenle' });
    const note = within(dialog).getByLabelText('Not');
    await user.clear(note);
    await user.type(note, 'Kapanış');
    await user.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    expect(await screen.findByText(/1 hafta elle değiştirildiği ya da başladığı için olduğu gibi kaldı/)).toBeInTheDocument();
    expect(api.find('PATCH', '/fixed-shifts/fs-1')[0].body).toEqual({ note: 'Kapanış', applyToUpcoming: true });
  });

  it('silerken oluşmuş vardiyalar ancak istenirse kaldırılır', async () => {
    const user = userEvent.setup({ delay: null });
    const { api } = renderApp(PATH, { ...signedIn, routes: routes([row()], { 'DELETE /fixed-shifts/fs-1': { deleted: true, removed: 1, kept: 0 } }) });
    await user.click(await within(await section()).findByRole('button', { name: /sabit mesaisini sil/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Sabit mesaiyi sil' });
    const box = within(dialog).getByRole('checkbox');
    expect(box).not.toBeChecked();
    await user.click(box);
    await user.click(within(dialog).getByRole('button', { name: 'Sil' }));
    expect(await screen.findByText('Sabit mesai silindi. 1 haftanın vardiyası kaldırıldı.')).toBeInTheDocument();
    expect(api.find('DELETE', '/fixed-shifts/fs-1')[0].query.get('removeUpcoming')).toBe('true');
  });

  it('çakışma hatası pencerede kalır, yazılan saat kaybolmaz', async () => {
    const user = userEvent.setup({ delay: null });
    renderApp(PATH, { ...signedIn, routes: routes([], { 'POST /fixed-shifts': reply(409, { code: 'FIXED_SHIFT_OVERLAP', message: 'Kişinin salı 08:00–12:00 sabit mesaisi var.' }) }) });
    await user.click(await within(await section()).findByRole('button', { name: 'Sabit mesai ekle' }));
    const dialog = await screen.findByRole('dialog', { name: 'Sabit mesai ekle' });
    await user.click(within(dialog).getByRole('checkbox', { name: 'Salı' }));
    await user.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    expect(await within(dialog).findByText('Kişinin salı 08:00–12:00 sabit mesaisi var.')).toBeInTheDocument();
    expect(within(dialog).getByRole('checkbox', { name: 'Salı' })).toBeChecked();
  });

  it('eski sunucuda ve düzenleyemeyen kişide boş kart çizilmez', async () => {
    const { api } = renderApp(PATH, { ...signedIn, routes: { ...detailRoutes(ownerAccess(), card()), 'GET /shifts': [] } });
    await waitFor(() => expect(api.find('GET', '/fixed-shifts').length).toBeGreaterThan(0));
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Sabit mesai' })).not.toBeInTheDocument());
  });
});

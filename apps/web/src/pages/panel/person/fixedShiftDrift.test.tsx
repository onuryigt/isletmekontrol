/** Sabit program gerçekle uyuşuyor mu: kişi sayfasında ve plan ekranında öneri, dayanak, onayla düzeltme. */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { BRANCH_ID, ownerAccess, reply } from '../../../test/fakeApi';
import { detailRoutes, ID, signedIn } from '../../../test/personnelFixtures';
import { renderApp } from '../../../test/render';
import type { DriftItem } from './FixedShiftDrift';

const PATH = `/panel/kisiler/${ID}?sekme=vardiyalar`;
const rule = { id: 'fs-1', branchId: BRANCH_ID, branchName: 'Kadıköy', membershipId: ID, personName: 'Ali Demir', personActive: true, weekday: 2, start: '09:00', end: '17:00', overnight: false, minutes: 480, createsShift: true, note: null, stationId: null, taskTitle: null, taskDescription: null, startsOn: '2026-01-05', endsOn: null, paused: false, canManage: true, updatedAt: '2026-01-05T08:00:00Z', weeks: [] };
const item = (over: Partial<DriftItem> = {}): DriftItem => ({
  fixedShiftId: 'fs-1', membershipId: ID, personName: 'Ali Demir', branchId: BRANCH_ID, branchName: 'Kadıköy', weekday: 2, start: '09:00', end: '17:00', kind: 'HOURS', weeks: 5, offWeeks: 4,
  suggest: { start: '09:45', end: '18:00', minutesDelta: 15 }, hasTask: false, canManage: true,
  facts: [{ day: '2027-02-23', kind: 'WORKED', from: '09:43', to: '18:02' }, { day: '2027-02-16', kind: 'WORKED', from: '09:50', to: null }, { day: '2027-02-09', kind: 'ABSENT', from: null, to: null }],
  ...over,
});
const open = (drift: unknown, extra: object = {}, access = ownerAccess()) =>
  renderApp(PATH, { ...signedIn, routes: { ...detailRoutes(access), 'GET /shifts': [], 'GET /fixed-shifts': { items: [rule] }, 'GET /fixed-shifts/drift': drift as object, ...extra } });
const part = () => screen.findByRole('region', { name: 'Sabit program gerçekle uyuşuyor mu?' });

describe('sabit program ile gerçeğin farkı', () => {
  it('alıştığı saati ve dayanağını gösterir; onayla görülen saatle birlikte gider', async () => {
    const user = userEvent.setup({ delay: null });
    let left = [item()];
    const { api } = open(() => ({ weeks: 8, items: left }), { 'PATCH /fixed-shifts/fs-1': () => { left = []; return { item: rule, created: { shifts: 1, tasks: 0 }, removed: 1, kept: 1 }; } });
    const s = await part();
    expect(s).toHaveTextContent('Salı 09:00–17:00');
    expect(s).toHaveTextContent('5 haftanın 4 tanesinde başka saatte çalıştı; alıştığı saat 09:45–18:00.');
    await user.click(within(s).getByRole('button', { name: /^Ayrıntı/ }));
    expect(s).toHaveTextContent('giriş 09:43, çıkış 18:02');
    expect(s).toHaveTextContent('giriş 09:50, çıkış yok');
    expect(s).toHaveTextContent('gelmedi ya da vardiyası silindi');
    expect(s).not.toHaveTextContent('önce konuşun');
    await user.click(within(s).getByRole('button', { name: /programı 09:45–18:00 yap/ }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent(/Haftalık süre 15 dk artar/);
    expect(api.find('PATCH', '/fixed-shifts/fs-1')).toHaveLength(0);
    await user.click(within(dialog).getByRole('button', { name: 'Programı değiştir' }));
    expect(await screen.findByText('Ali Demir programı güncellendi. 1 hafta elle değiştirildiği ya da başladığı için olduğu gibi kaldı.')).toBeInTheDocument();
    expect(api.find('PATCH', '/fixed-shifts/fs-1')[0].body).toEqual({ start: '09:45', end: '18:00', expectedWeekday: 2, expectedStart: '09:00', expectedEnd: '17:00', applyToUpcoming: true });
    await waitFor(() => expect(screen.queryByRole('button', { name: /programı 09:45–18:00 yap/ })).toBeNull());
  });

  it('başlangıç gece yarısından önceye kayınca günü de yazar ve gönderir', async () => {
    const user = userEvent.setup({ delay: null });
    const { api } = open({ weeks: 8, items: [item({ start: '00:00', end: '08:00', suggest: { weekday: 1, start: '23:30', end: '08:00', minutesDelta: 30 } })] }, { 'POST /fixed-shifts/fs-1/preview': { lost: [] }, 'PATCH /fixed-shifts/fs-1': reply(409, { statusCode: 409, message: 'x' }) });
    await user.click(within(await part()).getByRole('button', { name: /programı Pazartesi 23:30–08:00 yap/ }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Salı 00:00–08:00 yerine Pazartesi 23:30–08:00 yazılır.');
    await user.click(within(dialog).getByRole('button', { name: 'Programı değiştir' }));
    await waitFor(() => expect(api.find('PATCH', '/fixed-shifts/fs-1')[0]?.body).toMatchObject({ weekday: 1, start: '23:30', end: '08:00' }));
  });

  it('gelinmeyen günde durdurmayı önerir ve görevin de duracağını söyler; süreyi kısaltan öneride konuşun der', async () => {
    const user = userEvent.setup({ delay: null });
    const { api } = open({ weeks: 8, items: [item({ kind: 'ABSENT', suggest: null, hasTask: true }), item({ fixedShiftId: 'fs-2', weekday: 3, suggest: { start: '09:45', end: '17:00', minutesDelta: -45 } })] }, { 'PATCH /fixed-shifts/fs-1': reply(409, { statusCode: 409, code: 'FIXED_SHIFT_CHANGED', message: 'Bu arada değişmiş.' }) });
    const [first, second] = within(await part()).getAllByRole('listitem');
    await user.click(within(second).getByRole('button', { name: /^Ayrıntı/ }));
    expect(second).toHaveTextContent('programı değiştirmeden önce konuşun');
    await user.click(within(first).getByRole('button', { name: /programı durdur/ }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Bu programın açtığı görev de durur.');
    await user.click(within(dialog).getByRole('button', { name: 'Programı durdur' }));
    expect(await within(dialog).findByText('Bu arada değişmiş.')).toBeInTheDocument();
    expect(api.find('PATCH', '/fixed-shifts/fs-1')[0].body).toEqual({ paused: true, expectedWeekday: 2, expectedStart: '09:00', expectedEnd: '17:00', applyToUpcoming: true });
  });

  it('düzenleyemeyene düğme çıkmaz; mesai kaydını göremeyene ve eski sunucuda bölüm çıkmaz', async () => {
    const first = open({ weeks: 8, items: [item({ canManage: false })] });
    expect(within(await part()).queryByRole('button', { name: /programı/ })).toBeNull();
    first.unmount();

    const old = open(reply(404, { statusCode: 404, message: 'Cannot GET' }));
    await waitFor(() => expect(old.api.find('GET', '/fixed-shifts/drift').length).toBeGreaterThan(0));
    expect(screen.queryByText('Cannot GET')).toBeNull();
    old.unmount();

    const a = ownerAccess();
    const { ATTENDANCE_VIEW: _yok, ...permissions } = a.permissions as Record<string, never>;
    const blind = open({ weeks: 8, items: [item()] }, {}, { ...a, permissions });
    await screen.findByRole('region', { name: 'Sabit mesai' });
    expect(blind.api.find('GET', '/fixed-shifts/drift')).toHaveLength(0);
  });

  it('plan ekranında kişinin adıyla ve seçili şubeyle gelir', async () => {
    const { api } = renderApp('/panel/vardiya', { ...signedIn, routes: { ...detailRoutes(ownerAccess()), 'GET /shifts': [], 'GET /fixed-shifts/drift': { weeks: 8, items: [item()] } } });
    const s = await part();
    expect(within(s).queryByRole('listitem')).toBeNull();
    await userEvent.click(within(s).getByRole('button', { name: 'Göster' }));
    expect(within(s).getByRole('link', { name: 'Ali Demir' })).toHaveAttribute('href', `/panel/kisiler/${ID}?sekme=vardiyalar`);
    expect(api.find('GET', '/fixed-shifts/drift')[0].query.get('branchId')).toBeTruthy();
  });

  it('yeni saatle yazılamayacak vardiya onaydan önce ve sonra söylenir', async () => {
    const user = userEvent.setup({ delay: null });
    const lost = [{ startsAt: '2027-03-09T06:00:00.000Z', reasons: ['WEEKLY_HOURS'] }, { startsAt: '2027-03-16T06:00:00.000Z', reasons: ['WEEKLY_HOURS'] }];
    const { api } = open({ weeks: 8, items: [item()] }, { 'POST /fixed-shifts/fs-1/preview': { lost }, 'PATCH /fixed-shifts/fs-1': { item: rule, created: { shifts: 0, tasks: 0 }, removed: 2, kept: 0, lost } });
    await user.click(within(await part()).getByRole('button', { name: /programı 09:45–18:00 yap/ }));
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText(/önümüzdeki 2 vardiya kaldırılacak ama yeni saatle yazılamayacak \(haftalık süre sınırı aşılıyor\)/)).toBeInTheDocument();
    expect(api.find('POST', '/fixed-shifts/fs-1/preview')[0].body).toMatchObject({ start: '09:45', end: '18:00', expectedStart: '09:00', applyToUpcoming: true });
    await user.click(within(dialog).getByRole('button', { name: 'Programı değiştir' }));
    expect(await screen.findByText(/2 vardiya kaldırıldı ama yeni saatle yazılamadı/)).toBeInTheDocument();
  });
});

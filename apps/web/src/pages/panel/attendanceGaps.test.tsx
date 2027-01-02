/** Tamamlanacak giriş çıkış kayıtları: dayanaklı öneri, tek ve toplu onay, elle saat. */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { ACCOUNT_ID, BRANCH_ID, ownerAccess, reply, signedInRoutes } from '../../test/fakeApi';
import { renderApp } from '../../test/render';
import type { AttendanceGap } from './AttendanceGaps';

const local = (hm: string) => new Date(`2026-12-12T${hm}:00`).toISOString();
const gap = (over: Partial<AttendanceGap> = {}): AttendanceGap => ({
  kind: 'NO_CLOCK_OUT', id: 'a1', recordId: 'a1', membershipId: 'm-1', personName: 'Ayşe Yılmaz', branchId: BRANCH_ID, branchName: 'Kadıköy', at: local('09:02'),
  shift: { startsAt: local('09:00'), endsAt: local('17:00') }, till: { first: local('09:10'), last: local('16:52'), count: 14 }, usualOut: null,
  suggest: { clockInAt: local('09:02'), clockOutAt: local('17:00'), sure: true, minutes: 478 }, ...over,
});
const noRecord = gap({ kind: 'NO_RECORD', id: 's2', recordId: null, membershipId: 'm-2', personName: 'Can Demir', at: local('10:00'), shift: { startsAt: local('10:00'), endsAt: local('18:00') }, suggest: { clockInAt: local('10:00'), clockOutAt: local('18:00'), sure: true, minutes: 480 } });
const record = { id: 'a1', branchId: BRANCH_ID, branchName: 'Kadıköy', membershipId: 'm-1', personName: 'Ayşe Yılmaz', clockInAt: local('09:02'), clockOutAt: local('09:02'), missingClockOut: true, clockInDistanceM: null, clockOutDistanceM: null, source: 'SELF', note: null, edited: false, grossMinutes: 0, breakMinutes: 0, unpaidBreakMinutes: 0, netMinutes: 0, breaks: [], openBreak: null, longBreaks: 0, plan: null };
const open = (gaps: unknown, extra: object = {}, access = ownerAccess()) =>
  renderApp('/panel/giris-cikis', { token: 'tok', accountId: ACCOUNT_ID, routes: { ...signedInRoutes(access), 'GET /attendance': [record], 'GET /attendance/missed': [], 'GET /attendance/gaps': gaps as object, ...extra } });
const part = () => screen.findByRole('region', { name: 'Tamamlanacak kayıtlar' });

describe('tamamlanacak kayıtlar', () => {
  it('dayanağını söyler; onayla yazar ve dayanağı neden olarak gönderir', async () => {
    const user = userEvent.setup({ delay: null });
    let left = [gap()];
    const { api } = open(() => ({ items: left }), { 'PATCH /attendance/a1': () => { left = []; return record; } });
    const s = await part();
    expect(s).toHaveTextContent('giriş 09:02, çıkış yok');
    expect(s).toHaveTextContent('Dayanak: vardiya bitişi 17:00, kasada son işlem 16:52.');
    expect(within(s).queryByRole('button', { name: /birlikte tamamla/ })).toBeNull();
    await user.click(within(s).getByRole('button', { name: /Çıkışı 17:00 yaz/ }));
    expect(api.find('PATCH', '/attendance/a1')).toHaveLength(0);
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('09:02–17:00');
    await user.click(within(dialog).getByRole('button', { name: 'Tamamla' }));
    expect(await screen.findByText('1 kayıt tamamlandı.')).toBeInTheDocument();
    expect(api.find('PATCH', '/attendance/a1')[0].body).toEqual({ clockOutAt: local('17:00'), reason: 'Unutulan çıkış: vardiya bitişi 17:00, kasada son işlem 16:52', onlyIfMissing: true });
  });

  it('sağlam öneriler birlikte yazılır; birinin hatası ötekini durdurmaz, emin olunmayan katılmaz', async () => {
    const user = userEvent.setup({ delay: null });
    const unsure = gap({ id: 'a3', recordId: 'a3', personName: 'Ece Kaya', shift: null, suggest: { clockInAt: local('09:02'), clockOutAt: local('16:52'), sure: false, minutes: 470 } });
    const { api } = open({ items: [gap(), noRecord, unsure] }, { 'PATCH /attendance/a1': reply(409, { statusCode: 409, code: 'ATTENDANCE_COMPLETED', message: 'Bu arada yazılmış.' }), 'POST /attendance': reply(201, record) });
    const s = await part();
    const rows = within(s).getAllByRole('listitem');
    expect(rows[1]).toHaveTextContent('kasada 14 işlem, 09:10–16:52');
    expect(rows[2]).toHaveTextContent('Kesin değil, saati siz girin.');
    expect(within(rows[2]).queryByRole('button', { name: /yaz$/ })).toBeNull();
    await user.click(within(s).getByRole('button', { name: 'Dayanağı sağlam 2 kaydı birlikte tamamla' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Tamamla' }));
    expect(await screen.findByText('1 kayıt tamamlandı.')).toBeInTheDocument();
    expect(screen.getByText(/Ayşe Yılmaz.*Bu arada yazılmış\./)).toBeInTheDocument();
    expect(api.find('POST', '/attendance')[0].body).toMatchObject({ membershipId: 'm-2', branchId: BRANCH_ID, clockInAt: local('10:00'), clockOutAt: local('18:00') });
  });

  it('bağlantı kopunca sıradaki kayıtlar beklenmez, gönderilmediği yazar', async () => {
    const user = userEvent.setup({ delay: null });
    const { api } = open({ items: [gap(), noRecord] }, { 'PATCH /attendance/a1': () => { throw new TypeError('Failed to fetch'); }, 'POST /attendance': reply(201, record) });
    await user.click(within(await part()).getByRole('button', { name: 'Dayanağı sağlam 2 kaydı birlikte tamamla' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Tamamla' }));
    expect(await screen.findByText(/Can Demir.*Bağlantı koptuğu için gönderilmedi\./)).toBeInTheDocument();
    expect(screen.getByText(/Ayşe Yılmaz.*Sunucuya ulaşılamadı/)).toBeInTheDocument();
    expect(api.find('POST', '/attendance')).toHaveLength(0);
  });

  it('çıkarken okutulan girişte iki saati birden yazar', async () => {
    const user = userEvent.setup({ delay: null });
    const swapped = gap({ at: local('17:04'), swapped: true, till: { first: local('09:12'), last: local('16:50'), count: 9 }, suggest: { clockInAt: local('09:00'), clockOutAt: local('17:04'), sure: true, minutes: 484 } });
    const { api } = open({ items: [swapped] }, { 'PATCH /attendance/a1': record });
    const s = await part();
    expect(s).toHaveTextContent('Dayanak: vardiya 09:00–17:00, kasada 9 işlem, 09:12–16:50.');
    expect(s).toHaveTextContent('Giriş unutulmuş, okutulan saat çıkış görünüyor.');
    await user.click(within(s).getByRole('button', { name: /Giriş 09:00, çıkış 17:04 yaz/ }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Tamamla' }));
    await waitFor(() => expect(api.find('PATCH', '/attendance/a1')[0]?.body).toMatchObject({ clockInAt: local('09:00'), clockOutAt: local('17:04'), onlyIfMissing: true }));
  });

  it('başka saat: pencere önerilen çıkışla dolu açılır ve neden ister', async () => {
    const user = userEvent.setup({ delay: null });
    const { api } = open({ items: [gap()] }, { 'PATCH /attendance/a1': record, 'GET /attendance/a1/history': [] });
    await user.click(within(await part()).getByRole('button', { name: /Başka saat gir/ }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByLabelText(/^Çıkış/)).toHaveValue('17:00');
    expect(within(dialog).getByRole('button', { name: 'Kaydet' })).toBeDisabled();
    await user.type(within(dialog).getByLabelText(/Düzeltme nedeni/), 'Kamera kaydı');
    await user.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PATCH', '/attendance/a1')[0]?.body).toMatchObject({ clockOutAt: local('17:00'), reason: 'Kamera kaydı' }));
  });

  it('eski sunucuda ve düzeltme yetkisi olmayanda bölüm çıkmaz', async () => {
    const old = open(reply(404, { statusCode: 404, message: 'Cannot GET' }));
    await waitFor(() => expect(old.api.find('GET', '/attendance/gaps').length).toBeGreaterThan(0));
    expect(screen.queryByText('Cannot GET')).toBeNull();
    old.unmount();
    const a = ownerAccess();
    const { ATTENDANCE_MANAGE: _yok, ...permissions } = a.permissions as Record<string, never>;
    const viewer = open({ items: [gap()] }, {}, { ...a, permissions });
    await screen.findByRole('table', { name: 'Giriş-çıkış kayıtları' });
    expect(viewer.api.find('GET', '/attendance/gaps')).toHaveLength(0);
  });
});

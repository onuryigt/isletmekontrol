import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { MissedShift } from '../../api/types';
import { ACCOUNT_ID, BRANCH_ID, ownerAccess, reply, signedInRoutes } from '../../test/fakeApi';
import { renderApp } from '../../test/render';

const at = (h: number, m = 0) => new Date(2026, 11, 15, h, m).toISOString();
const row = (over: Partial<MissedShift> = {}): MissedShift => ({ shiftId: 's1', membershipId: 'm-3', personName: 'Deniz Ak', branchId: BRANCH_ID, branchName: 'Kadıköy', startsAt: at(9), endsAt: at(18), state: 'NOT_ARRIVED', cover: null, ...over });
const person = (over: object) => ({ membershipId: 'm-1', personName: 'Ece Su', roleName: 'Garson', weekMinutes: 1200, warnings: [], presence: 'HERE', phone: '+90 555 111 22 33', ...over });
const warn = { kind: 'WEEKLY_HOURS', severity: 'WARN', message: 'Haftalık 45 saati aşar.' };
const options = (over: object = {}) => ({
  shiftId: 's1', personName: 'Deniz Ak', branchId: BRANCH_ID, branchName: 'Kadıköy', stationId: null, earliestStart: at(10, 15), startsAt: at(10, 15), endsAt: at(18), short: false,
  candidates: [person({}), person({ membershipId: 'm-2', personName: 'Can Er', presence: 'OUT', phone: null, weekMinutes: 0, warnings: [warn] })],
  gaps: [{ day: '2026-12-15', start: '10:15', end: '18:00', required: 2, before: 2, after: 1, branchId: BRANCH_ID, branchName: 'Kadıköy' }],
  ...over,
});
const open = (rows: MissedShift[], routes: object = {}, access = ownerAccess()) =>
  renderApp('/panel/giris-cikis', {
    token: 'tok',
    accountId: ACCOUNT_ID,
    routes: { ...signedInRoutes(access), 'GET /attendance': [], 'GET /attendance/missed': rows, 'GET /attendance/breaks': { rows: [], people: [] }, 'GET /shifts/s1/cover': options(), ...routes },
  });
const box = () => screen.findByRole('status', { name: 'Vardiyası başladı, giriş yok' });

describe('gelmeyenin yerine', () => {
  it('uygun kişiler, neden uygun oldukları ve arama; seçilen kişiye kalan saat yazılır', async () => {
    const { api } = open([row()], { 'POST /shifts': { id: 'n1' } });
    await userEvent.click(within(await box()).getByRole('button', { name: 'Deniz Ak yerine kim gelebilir' }));
    const d = await screen.findByRole('dialog', { name: 'Deniz Ak yerine kim gelebilir?' });
    expect(await within(d).findByText(/kalan saat 10:15–18:00/)).toBeInTheDocument();
    expect(within(d).getByText(/en az 2 kişi gerekli, 1 kişi kalır/)).toBeInTheDocument();
    expect(within(d).getByText('Şu an bu şubede · Garson · bu hafta 20 saat')).toBeInTheDocument();
    expect(within(d).getByRole('link', { name: 'Ece Su kişisini ara' })).toHaveAttribute('href', 'tel:+905551112233');
    expect(within(d).queryByRole('link', { name: 'Can Er kişisini ara' })).not.toBeInTheDocument();
    const write = within(d).getByRole('button', { name: 'Vardiyayı yaz' });
    expect(write).toBeDisabled();
    await userEvent.click(within(d).getByRole('radio', { name: /Ece Su/ }));
    await userEvent.dblClick(write);
    expect(await screen.findByText('Ece Su için 10:15–18:00 vardiyası yazıldı ve bildirim gönderildi.')).toBeInTheDocument();
    const sent = api.find('POST', '/shifts');
    expect(sent).toHaveLength(1);
    expect(sent[0].body).toMatchObject({ membershipId: 'm-1', coversShiftId: 's1', startsAt: at(10, 15), endsAt: at(18), note: 'Deniz Ak yerine', allowWarnings: false });
  });

  it('dışarıdan gelecek kişi için başlangıç ileri alınır, uygun kişiler o saate göre yeniden sorulur', async () => {
    const { api } = open([row()], {
      'GET /shifts/s1/cover': (c: { query: URLSearchParams }) => options({ startsAt: c.query.get('start') ?? at(10, 15) }),
      'POST /shifts': { id: 'n1' },
    });
    await userEvent.click(within(await box()).getByRole('button', { name: /yerine kim gelebilir/ }));
    const d = await screen.findByRole('dialog');
    await userEvent.click(await within(d).findByRole('combobox', { name: 'Başlangıç' }));
    expect(screen.getAllByRole('option')).toHaveLength(9);
    await userEvent.click(screen.getByRole('option', { name: '11:00' }));
    expect(await within(d).findByText(/kalan saat 11:00–18:00/)).toBeInTheDocument();
    await userEvent.click(within(d).getByRole('radio', { name: /Ece Su/ }));
    await userEvent.click(within(d).getByRole('button', { name: 'Vardiyayı yaz' }));
    await waitFor(() => expect(api.find('POST', '/shifts')[0]?.body).toMatchObject({ startsAt: at(11), endsAt: at(18) }));
  });

  it('uyarısı olan kişi uyarı görülerek yazılır; başkası yazmışsa nedeni görünür', async () => {
    const { api } = open([row()], { 'POST /shifts': reply(409, { code: 'SHIFT_COVERED', message: 'Bu vardiyanın yerine Ali yazılmış.' }) });
    await userEvent.click(within(await box()).getByRole('button', { name: /yerine kim gelebilir/ }));
    const d = await screen.findByRole('dialog');
    await userEvent.click(await within(d).findByRole('radio', { name: /Can Er/ }));
    expect(within(d).getByText('Haftalık 45 saati aşar.')).toBeInTheDocument();
    await userEvent.click(within(d).getByRole('button', { name: 'Yine de kaydet' }));
    expect(await within(d).findByText('Bu vardiyanın yerine Ali yazılmış.')).toBeInTheDocument();
    expect(api.find('POST', '/shifts')[0].body).toMatchObject({ allowWarnings: true });
  });

  it('sunucu yazarken uyarı bulursa önce gösterilir', async () => {
    const { api } = open([row()], { 'POST /shifts': reply(409, { code: 'SHIFT_WARNING', message: 'Uyarı', issues: [warn] }) });
    await userEvent.click(within(await box()).getByRole('button', { name: /yerine kim gelebilir/ }));
    const d = await screen.findByRole('dialog');
    await userEvent.click(await within(d).findByRole('radio', { name: /Ece Su/ }));
    await userEvent.click(within(d).getByRole('button', { name: 'Vardiyayı yaz' }));
    await userEvent.click(await within(d).findByRole('button', { name: 'Yine de kaydet' }));
    await waitFor(() => expect(api.find('POST', '/shifts').map((c) => (c.body as { allowWarnings: boolean }).allowWarnings)).toEqual([false, true]));
  });

  it('kimse yoksa ve yarım saatten az kaldıysa söylenir', async () => {
    open([row()], { 'GET /shifts/s1/cover': options({ candidates: [], short: true, gaps: [] }) });
    await userEvent.click(within(await box()).getByRole('button', { name: /yerine kim gelebilir/ }));
    expect(await screen.findByText(/yarım saatten az kaldı/)).toBeInTheDocument();
  });

  it('yazılmış olan görünür, düğmesi kalkar; beşten fazlası istenince açılır', async () => {
    open([row({ cover: { personName: 'Ece Su', startsAt: at(10), endsAt: at(18) } }), ...[2, 3, 4, 5, 6, 7].map((n) => row({ shiftId: `s${n}`, personName: `Kişi ${n}` }))]);
    const b = await box();
    expect(within(b).getByText('Yerine Ece Su yazıldı, 10:00–18:00')).toBeInTheDocument();
    expect(within(b).getAllByRole('button', { name: /yerine kim gelebilir/ })).toHaveLength(4);
    await userEvent.click(within(b).getByRole('button', { name: '2 kişi daha' }));
    expect(within(b).getAllByRole('button', { name: /yerine kim gelebilir/ })).toHaveLength(6);
  });

  it('eski sunucuda ve planlama yetkisi olmayanda düğme yok', async () => {
    const { unmount } = open([row({ cover: undefined })]);
    expect(await box()).toHaveTextContent('Deniz Ak (09:00, Kadıköy)');
    expect(within(await box()).queryByRole('button')).not.toBeInTheDocument();
    unmount();
    const access = ownerAccess();
    delete access.permissions.SHIFT_MANAGE;
    access.role = { ...access.role, isOwner: false };
    open([row()], {}, access);
    expect(within(await box()).queryByRole('button')).not.toBeInTheDocument();
  });
});

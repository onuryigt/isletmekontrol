import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { ApiError } from '../../api/client';
import type { Shift, ShiftCheck, ShiftIssue } from '../../api/types';
import { fmtDay, startOfWeek } from '../../lib/format';
import { blockingIssues, hoursText, shiftBlockConflict, shiftWarningConflict, warningIssues } from '../../lib/shiftIssues';
import { ACCOUNT_ID, BRANCH_ID, ownerAccess, reply, signedInRoutes } from '../../test/fakeApi';
import '../../test/gunOrtasi';
import { renderApp } from '../../test/render';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const monday = startOfWeek(new Date());
const at = (h: number) => {
  const d = new Date(monday);
  d.setHours(h, 0, 0, 0);
  return d.toISOString();
};

const people = [
  { membershipId: 'm-staff', fullName: 'Ayşe Yılmaz', roleName: 'Garson' },
  { membershipId: 'm-2', fullName: 'Can Demir', roleName: 'Barista' },
];

const OVERLAP: ShiftIssue = {
  kind: 'OVERLAP',
  severity: 'BLOCK',
  message: 'Ayşe Yılmaz: aynı saatlerde başka bir vardiyası var: 14 Aralık Pazartesi 12:00–20:00 · Moda.',
  shift: { id: 's-other', branchId: 'b-2', branchName: 'Moda', startsAt: at(12), endsAt: at(20) },
};
const REST: ShiftIssue = {
  kind: 'REST',
  severity: 'WARN',
  message: 'Ayşe Yılmaz bir önceki vardiyasından 8 saat sonra başlıyor. İki vardiya arasında en az 11 saat dinlenme önerilir.',
  restMinutes: 480,
  requiredRestMinutes: 660,
};
const WEEKLY: ShiftIssue = {
  kind: 'WEEKLY_HOURS',
  severity: 'WARN',
  message: 'Ayşe Yılmaz bu vardiyayla o hafta 53 saat planlanmış oluyor; haftalık normal çalışma 45 saat.',
  plannedMinutes: 53 * 60,
  limitMinutes: 45 * 60,
};

const checkOf = (over: Partial<ShiftCheck> = {}): ShiftCheck => ({ ok: true, blocked: false, needsConfirmation: false, issues: [], weekMinutes: 0, alternatives: [], ...over });
const CAN = { membershipId: 'm-2', personName: 'Can Demir', roleName: 'Barista', weekMinutes: 16 * 60, warnings: [] };

const planShift = (over: Partial<Shift> = {}): Shift => ({
  id: 's1', branchId: BRANCH_ID, branchName: 'Kadıköy', membershipId: 'm-staff', personName: 'Ayşe Yılmaz', startsAt: at(9), endsAt: at(17), note: null, ...over,
});

const routes = (extra: Record<string, unknown> = {}) => ({
  ...signedInRoutes(ownerAccess()),
  'GET /shifts': [],
  [`GET /branches/${BRANCH_ID}/staff`]: people,
  ...extra,
});

async function openAdd(name = 'Ayşe Yılmaz') {
  await userEvent.click(await screen.findByRole('button', { name: `${name} ${fmtDay(monday)} vardiya ekle` }));
  return screen.findByRole('dialog', { name: 'Vardiya ekle' });
}

describe('vardiya uyarıları: ortak mantık', () => {
  it('süreyi yazar, engel ve uyarıyı ayırır', () => {
    expect(hoursText(480)).toBe('8 saat');
    expect(hoursText(510)).toBe('8 saat 30 dk');
    expect(hoursText(30)).toBe('30 dk');
    expect(blockingIssues([OVERLAP, REST])).toEqual([OVERLAP]);
    expect(warningIssues([OVERLAP, REST])).toEqual([REST]);
  });

  it('sunucu yanıtından uyarı ve engelleri çıkarır', () => {
    const warn = new ApiError(409, 'Bu vardiya için 2 uyarı var.', 'SHIFT_WARNING', { issues: [REST, WEEKLY] });
    expect(shiftWarningConflict(warn)).toEqual([REST, WEEKLY]);
    expect(shiftBlockConflict(warn)).toBeNull();
    const block = new ApiError(409, OVERLAP.message, 'SHIFT_CONFLICT', { issues: [OVERLAP, REST] });
    expect(shiftBlockConflict(block)).toEqual([OVERLAP]);
    expect(shiftWarningConflict(block)).toBeNull();
    // Ayrıntı gelmediyse mesaj tek sorun olarak gösterilir.
    expect(shiftWarningConflict(new ApiError(409, 'Uyarı var.', 'SHIFT_WARNING'))).toEqual([expect.objectContaining({ severity: 'WARN', message: 'Uyarı var.' })]);
    expect(shiftBlockConflict(new ApiError(409, 'Çakışıyor.', 'SHIFT_CONFLICT'))).toEqual([expect.objectContaining({ severity: 'BLOCK', message: 'Çakışıyor.' })]);
    expect(shiftWarningConflict(new ApiError(409, 'x', 'AVAILABILITY'))).toBeNull();
    expect(shiftBlockConflict(new Error('x'))).toBeNull();
  });
});

describe('yönetici (V2 panel): vardiya yazarken çakışma ve uyarılar', () => {
  it('çakışmayı kaydetmeden gösterir; uygun kişiye geçince kaydedilir', async () => {
    const { api } = renderApp('/panel/vardiya', {
      ...signedIn,
      routes: routes({
        'POST /shifts/check': (req: { body: { membershipId: string } }) =>
          req.body.membershipId === 'm-staff' ? checkOf({ ok: false, blocked: true, issues: [OVERLAP], alternatives: [CAN] }) : checkOf({ weekMinutes: 16 * 60 }),
        'POST /shifts': planShift({ id: 's2', membershipId: 'm-2', personName: 'Can Demir' }),
      }),
    });
    const dialog = await openAdd();
    const box = await within(dialog).findByRole('alert', { name: 'Bu vardiya yazılamaz' });
    expect(within(box).getByText('Aynı saatte vardiya:')).toBeInTheDocument();
    expect(within(box).getByText(/12:00–20:00 · Moda/)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Kaydet' })).toBeDisabled();
    const sent = api.find('POST', '/shifts/check')[0].body;
    expect(sent).toMatchObject({ branchId: BRANCH_ID, membershipId: 'm-staff' });
    expect(sent.exceptShiftId).toBeUndefined();
    expect(new Date(sent.endsAt).getTime() - new Date(sent.startsAt).getTime()).toBe(8 * 3_600_000);

    expect(within(dialog).getByText('Bu saatte uygun olanlar')).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Can Demir kişisine ver (Barista, bu hafta 16 saat)' }));
    await waitFor(() => expect(within(dialog).queryByRole('alert', { name: 'Bu vardiya yazılamaz' })).not.toBeInTheDocument());
    expect(await within(dialog).findByText('Bu vardiyayla haftalık plan: 24 saat')).toBeInTheDocument();
    const save = within(dialog).getByRole('button', { name: 'Kaydet' });
    await waitFor(() => expect(save).toBeEnabled());
    await userEvent.click(save);
    await waitFor(() => expect(api.find('POST', '/shifts')).toHaveLength(1));
    const body = api.find('POST', '/shifts')[0].body;
    expect(body.membershipId).toBe('m-2');
    expect(body.allowWarnings).toBeUndefined();
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('uygun kimse yoksa söyler', async () => {
    renderApp('/panel/vardiya', {
      ...signedIn,
      routes: routes({ 'POST /shifts/check': checkOf({ ok: false, blocked: true, issues: [OVERLAP] }) }),
    });
    const dialog = await openAdd();
    expect(await within(dialog).findByText(/Bu saatte uygun başka kişi görünmüyor/)).toBeInTheDocument();
    expect(within(dialog).queryByText('Bu saatte uygun olanlar')).not.toBeInTheDocument();
  });

  it('uyarıları formda gösterir; "Yine de kaydet" onayla gönderir', async () => {
    const { api } = renderApp('/panel/vardiya', {
      ...signedIn,
      routes: routes({
        'POST /shifts/check': checkOf({ ok: false, needsConfirmation: true, issues: [REST, WEEKLY], weekMinutes: 45 * 60, alternatives: [CAN] }),
        'POST /shifts': planShift({ id: 's2' }),
      }),
    });
    const dialog = await openAdd();
    const box = await within(dialog).findByRole('status', { name: 'Kaydetmeden önce bakın' });
    expect(within(box).getByText('Kısa dinlenme:')).toBeInTheDocument();
    expect(within(box).getByText('Haftalık süre:')).toBeInTheDocument();
    expect(within(box).getByText(/53 saat planlanmış/)).toBeInTheDocument();
    expect(within(dialog).getByText('Bunun yerine verebileceğiniz kişiler')).toBeInTheDocument();
    expect(within(dialog).getByText('Bu vardiyayla haftalık plan: 53 saat')).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'Kaydet' })).not.toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Yine de kaydet' }));
    await waitFor(() => expect(api.find('POST', '/shifts')).toHaveLength(1));
    expect(api.find('POST', '/shifts')[0].body).toMatchObject({ membershipId: 'm-staff', branchId: BRANCH_ID, allowWarnings: true });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('önizleme yanıt vermezse sunucunun uyarısını pencerede sorar ve onayla yineler', async () => {
    const { api } = renderApp('/panel/vardiya', {
      ...signedIn,
      routes: routes({
        'POST /shifts': (req: { body: { allowWarnings?: boolean } }) =>
          req.body.allowWarnings ? planShift({ id: 's2' }) : reply(409, { statusCode: 409, code: 'SHIFT_WARNING', message: REST.message, issues: [REST] }),
      }),
    });
    const dialog = await openAdd();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    const confirm = await screen.findByRole('dialog', { name: 'Bu vardiyada uyarı var' });
    expect(within(confirm).getByText(/8 saat sonra başlıyor/)).toBeInTheDocument();
    // Hata şeridi ayrıca gösterilmez: uyarı pencerede.
    expect(within(dialog).queryByRole('alert')).not.toBeInTheDocument();
    await userEvent.click(within(confirm).getByRole('button', { name: 'Yine de kaydet' }));
    await waitFor(() => expect(api.find('POST', '/shifts')).toHaveLength(2));
    const [first, second] = api.find('POST', '/shifts').map((c) => c.body);
    expect(first.allowWarnings).toBeUndefined();
    expect(second).toEqual({ ...first, allowWarnings: true });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('uyarı penceresinde vazgeçince vardiya yazılmaz', async () => {
    const { api } = renderApp('/panel/vardiya', {
      ...signedIn,
      routes: routes({ 'POST /shifts': reply(409, { statusCode: 409, code: 'SHIFT_WARNING', message: 'Bu vardiya için 2 uyarı var.', issues: [REST, WEEKLY] }) }),
    });
    const dialog = await openAdd();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    const confirm = await screen.findByRole('dialog', { name: 'Bu vardiyada uyarı var' });
    await userEvent.click(within(confirm).getByRole('button', { name: 'Vazgeç' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Bu vardiyada uyarı var' })).not.toBeInTheDocument());
    expect(screen.getByRole('dialog', { name: 'Vardiya ekle' })).toBeInTheDocument();
    expect(api.find('POST', '/shifts')).toHaveLength(1);
  });

  it('kaydederken çıkan çakışmayı ayrıntısıyla gösterir', async () => {
    renderApp('/panel/vardiya', {
      ...signedIn,
      routes: routes({
        'POST /shifts/check': checkOf(),
        'POST /shifts': reply(409, { statusCode: 409, code: 'SHIFT_CONFLICT', message: OVERLAP.message, issues: [OVERLAP] }),
      }),
    });
    const dialog = await openAdd();
    await within(dialog).findByText('Bu vardiyayla haftalık plan: 8 saat');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    const box = await within(dialog).findByRole('alert', { name: 'Bu vardiya yazılamaz' });
    expect(within(box).getByText(/12:00–20:00 · Moda/)).toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: 'Vardiya ekle' })).toBeInTheDocument();
  });

  it('düzenlerken vardiyanın kendisini saymaz; yalnız not değişiyorsa yeniden onay istemez', async () => {
    const { api } = renderApp('/panel/vardiya', {
      ...signedIn,
      routes: routes({
        'GET /shifts': [planShift()],
        'POST /shifts/check': checkOf({ ok: false, needsConfirmation: true, issues: [REST], weekMinutes: 8 * 60 }),
        'PATCH /shifts/s1': planShift({ note: 'kasa' }),
      }),
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Ayşe Yılmaz 09:00–17:00 vardiyasını düzenle' }));
    const dialog = await screen.findByRole('dialog', { name: 'Vardiyayı düzenle' });
    expect(await within(dialog).findByRole('status', { name: 'Bu vardiyadaki uyarılar' })).toBeInTheDocument();
    expect(api.find('POST', '/shifts/check')[0].body.exceptShiftId).toBe('s1');
    await userEvent.type(within(dialog).getByLabelText('Not'), 'kasa');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PATCH', '/shifts/s1')).toHaveLength(1));
    const body = api.find('PATCH', '/shifts/s1')[0].body;
    expect(body.note).toBe('kasa');
    expect(body.allowWarnings).toBeUndefined();
  });
});

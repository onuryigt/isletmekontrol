/** Yetki, PIN ve açık iş kuralları kişi kartında nasıl görünür? */
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { MemberOverrides } from '../../../api/phase54';
import type { PersonRights, Role } from '../../../api/types';
import { BRANCH_ID, gate, ownerAccess, reply, STAFF_ROLE } from '../../../test/fakeApi';
import { card, detailRoutes, ID, signedIn } from '../../../test/personnelFixtures';
import { renderApp } from '../../../test/render';

const manager: Role = { id: 'r-mudur', name: 'Müdür', description: null, isOwner: false, templateKey: null, permissions: [{ permission: 'POS_APPROVE', scope: 'BRANCH' }] };
const staff: Role = { ...manager, id: STAFF_ROLE, name: 'Personel', permissions: [] };
const busy = reply(409, { code: 'POS_PIN_BUSY', message: 'Biraz sonra yeniden deneyin.' });
const work = (over: object = {}) => ({ openAttendance: null, openDrawers: [], openTickets: 0, openTicketsElsewhere: false, openCourierShifts: [], hasPin: false, ...over });
const base = card();
const withRights = (can: Partial<PersonRights>) => ({ ...base, can: { ...base.can, ...can } });

function open(extra: Record<string, unknown> = {}, tab = 'hesap', c = base) {
  return renderApp(`/panel/kisiler/${ID}?sekme=${tab}`, {
    ...signedIn,
    routes: { ...detailRoutes(ownerAccess(), c), 'GET /roles': [staff, manager], [`GET /personnel/people/${ID}/departure-check`]: work(), ...extra },
  });
}
async function memberForm() {
  await userEvent.click(await screen.findByRole('button', { name: 'Rol ve birimleri düzenle' }));
  return within(await screen.findByRole('dialog', { name: 'Ali Demir' }));
}
async function pickManager(dialog: Awaited<ReturnType<typeof memberForm>>) {
  await userEvent.click(dialog.getByRole('combobox', { name: 'Rol' }));
  await userEvent.click(await screen.findByRole('option', { name: 'Müdür' }));
}

describe('PIN\'i kaldırılan kişi', () => {
  it('rol değişince yeni PIN\'ini kendisinin belirleyeceği söylenir; PIN durumu yenilenir', async () => {
    const access = ownerAccess();
    const status = `/pos/staff/${ID}/pin-status`;
    const { api } = open({
      'GET /me/access': { ...access, permissions: { ...access.permissions, POS_MANAGE: 'ACCOUNT' } },
      [`GET ${status}`]: { eligible: true, canManage: true, hasPin: true },
      [`PATCH /members/${ID}`]: { id: ID, pinRemoved: true },
    });
    const dialog = await memberForm();
    await waitFor(() => expect(api.find('GET', status)).toHaveLength(1));
    await pickManager(dialog);
    await userEvent.click(dialog.getByRole('button', { name: 'Kaydet' }));
    expect(await screen.findByText(/Ali Demir adlı kişinin satış ekranı PIN'i kaldırıldı.*Hesabım/)).toBeInTheDocument();
    expect(api.find('GET', status)).toHaveLength(2);
    await userEvent.click(screen.getByRole('button', { name: 'Tamam' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('PIN kalkmadıysa pencere sessizce kapanır', async () => {
    open({ [`PATCH /members/${ID}`]: { id: ID } });
    const dialog = await memberForm();
    await pickManager(dialog);
    await userEvent.click(dialog.getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.queryByText(/PIN'i kaldırıldı/)).not.toBeInTheDocument();
  });

  const overrides = (over: Partial<MemberOverrides> = {}): MemberOverrides => ({
    membershipId: ID, fullName: 'Ali Demir', role: { id: STAFF_ROLE, name: 'Personel', isOwner: false }, rolePermissions: {}, effectivePermissions: {}, canManage: true, sensitivePermissions: [],
    overrides: [{ id: 'o1', permission: 'POS_VOID', label: 'İptal et', group: 'Satış ekranı', effect: 'REVOKE', scope: null, expiresAt: null, expired: false, note: null, sensitive: false, createdByName: null, createdAt: '2026-12-01T00:00:00Z' }],
    ...over,
  });
  const overrideRoutes = (extra: Record<string, unknown> = {}) => ({
    'GET /permissions': [{ key: 'POS_APPROVE', label: 'Onayla', group: 'Satış ekranı', scopes: ['BRANCH'] }],
    [`GET /members/${ID}/permission-overrides`]: overrides(),
    ...extra,
  });

  it('geçici yetki eklenince ve kaldırılınca da söylenir; meşgulse form durur', async () => {
    let n = 0;
    const { api } = open(overrideRoutes({
      [`PUT /members/${ID}/permission-overrides/POS_APPROVE`]: () => (n++ ? { id: 'o2', pinRemoved: true } : busy),
      [`DELETE /members/${ID}/permission-overrides/POS_VOID`]: { removed: true, pinRemoved: true },
    }), 'izin-istisnalari');
    await userEvent.click(await screen.findByRole('button', { name: 'İstisna ekle' }));
    const dialog = within(await screen.findByRole('dialog'));
    await userEvent.click(dialog.getByRole('combobox', { name: 'İzin' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Onayla' }));
    await userEvent.click(dialog.getByRole('combobox', { name: 'Kapsam' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Bağlı şubeleri' }));
    await userEvent.type(dialog.getByLabelText('Not (isteğe bağlı)'), 'Bayram');
    await userEvent.click(dialog.getByRole('button', { name: 'Kaydet' }));
    await userEvent.click(await dialog.findByRole('button', { name: 'Tekrar dene' }));
    const notice = /Ali Demir adlı kişinin satış ekranı PIN'i kaldırıldı/;
    expect(await screen.findByText(notice)).toBeInTheDocument();
    expect(api.find('PUT', `/members/${ID}/permission-overrides/POS_APPROVE`).map((c) => c.body.note)).toEqual(['Bayram', 'Bayram']);

    await userEvent.click(await screen.findByRole('button', { name: 'Kaldır' }));
    expect(screen.queryByText(notice)).not.toBeInTheDocument();
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'İstisna kaldırılsın mı?' })).getByRole('button', { name: 'Kaldır' }));
    expect(await screen.findByText(notice)).toBeInTheDocument();
  });

  it('yetkisi daha geniş kişide istisna düğmeleri görünmez', async () => {
    open(overrideRoutes(), 'izin-istisnalari', withRights({ changeRole: false }));
    expect(await screen.findByRole('table', { name: 'İzin istisnaları' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'İstisna ekle' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Kaldır' })).not.toBeInTheDocument();
  });
});

describe('kişi kaydında sunucu kuralları', () => {
  it('PIN sırası doluysa seçim durur ve yeniden denenir', async () => {
    let n = 0;
    const { api } = open({ [`PATCH /members/${ID}`]: () => (n++ ? { id: ID } : busy) });
    const dialog = await memberForm();
    await pickManager(dialog);
    await userEvent.click(dialog.getByRole('button', { name: 'Kaydet' }));
    expect(await dialog.findByText('Biraz sonra yeniden deneyin.')).toBeInTheDocument();
    expect(dialog.getByRole('combobox', { name: 'Rol' })).toHaveTextContent('Müdür');
    await userEvent.click(dialog.getByRole('button', { name: 'Tekrar dene' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(api.find('PATCH', `/members/${ID}`).map((c) => c.body.roleId)).toEqual(['r-mudur', 'r-mudur']);
  });

  it.each([
    [403, 'MEMBER_WIDER_RIGHTS', 'Bu kişinin yetkileri sizinkinden geniş.'],
    [409, 'MEMBER_COURIER_SHIFT_OPEN', 'Önce elindeki nakdi teslim alıp vardiyayı kapatın.'],
  ])('%s %s iletisi pencerede görünür', async (status, code, message) => {
    open({ [`PATCH /members/${ID}`]: reply(status, { code, message }) });
    const dialog = await memberForm();
    await userEvent.click(dialog.getByRole('switch'));
    await userEvent.click(dialog.getByRole('button', { name: 'Kaydet' }));
    expect(await dialog.findByText(message)).toBeInTheDocument();
    expect(dialog.queryByRole('button', { name: 'Tekrar dene' })).not.toBeInTheDocument();
  });

  it('düğmeler: rolü değiştiremeyen yalnız durumu düzenler; ayrılışı da kaydedemeyen düğmeyi görmez', async () => {
    const first = open({}, 'hesap', withRights({ changeRole: false }));
    await userEvent.click(await screen.findByRole('button', { name: 'Durumu düzenle' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Ali Demir' }));
    expect(dialog.queryByRole('combobox', { name: 'Rol' })).not.toBeInTheDocument();
    expect(dialog.getByRole('switch')).toBeEnabled();
    first.unmount();

    open({}, 'hesap', withRights({ changeRole: false, depart: false }));
    expect(await screen.findByText('Bu kişinin ayrılışını kaydetme yetkiniz yok.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /düzenle/ })).not.toBeInTheDocument();
  });

  it('kapatılmış şubesi kapsam dışında kalan kişi yalnız pasife alınır; pasifse düğme görünmez', async () => {
    const first = open({}, 'hesap', withRights({ editMember: false, changeRole: true, depart: true }));
    await userEvent.click(await screen.findByRole('button', { name: 'Durumu düzenle' }));
    expect(within(await screen.findByRole('dialog', { name: 'Ali Demir' })).queryByRole('combobox', { name: 'Rol' })).not.toBeInTheDocument();
    first.unmount();

    const c = withRights({ editMember: false, changeRole: true, depart: true });
    open({}, 'hesap', { ...c, person: { ...c.person, status: 'DISABLED', state: 'PASSIVE' } });
    expect(await screen.findByText('Hesap ve rol')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /düzenle/ })).not.toBeInTheDocument();
  });
});

describe('ayrılış ve pasife almada açık işler', () => {
  const now = '2026-12-09T06:02:00Z';
  const busyWork = work({
    openAttendance: { branchName: 'Başka bir şube', clockInAt: now, elsewhere: true },
    openDrawers: [{ branchName: 'Kadıköy', terminalName: 'Kasa 1', openedAt: now }, { branchName: 'Başka bir şube', terminalName: 'Kasa', openedAt: now, elsewhere: true }],
    openTickets: 2,
    openTicketsElsewhere: true,
    openCourierShifts: [
      { branchName: 'Moda', openedAt: now, hasCash: true, packages: 3 },
      { branchName: 'Başka bir şube', openedAt: now, hasCash: null, packages: null, elsewhere: true },
    ],
    hasPin: null,
  });
  const lines = (dialog: { getAllByText(m: RegExp): HTMLElement[] }) => dialog.getAllByText(/ · /).map((e) => e.textContent ?? '');

  it('ayrılış: kurye vardiyası ve başka şubedeki işler görünür; başka şubede saat ve nakit yazmaz', async () => {
    open({ [`GET /personnel/people/${ID}/departure-check`]: busyWork });
    await userEvent.click(await screen.findByRole('button', { name: 'İşten ayrılışı kaydet' }));
    const dialog = within(await screen.findByRole('dialog'));
    await dialog.findByText(/Açık adisyon sayısı/);
    const text = lines(dialog);
    expect(text).toContain('Açık mesai · Başka bir şube');
    expect(text).toContain('Açık kasa · Başka bir şube');
    expect(text).toContain('Açık kurye vardiyası · Başka bir şube');
    expect(text.find((x) => x.includes('Moda'))).toMatch(/^Açık kurye vardiyası · Moda · .*\d\d:\d\d · Üzerinde nakit var · Paket: 3$/);
    expect(text.find((x) => x.includes('Kadıköy'))).toMatch(/Kasa 1 · .*\d\d:\d\d/);
    expect(dialog.getByText('Başka bir şubede de açık adisyonu var.')).toBeInTheDocument();
    expect(dialog.getByText(/önce satış ekranında paketleri sonuçlandırın/)).toBeInTheDocument();
    expect(dialog.queryByText(/PIN/)).not.toBeInTheDocument();
  });

  it('eski sunucunun yanıtı da açılır; meşgul yanıtında ayrılış formu durur', async () => {
    let n = 0;
    const { api } = open({
      [`GET /personnel/people/${ID}/departure-check`]: { openAttendance: null, openDrawers: [], openTickets: 0, hasPin: true },
      [`POST /personnel/people/${ID}/departure`]: () => (n++ ? base.person : busy),
    });
    await userEvent.click(await screen.findByRole('button', { name: 'İşten ayrılışı kaydet' }));
    const dialog = within(await screen.findByRole('dialog'));
    expect(await dialog.findByText('Ayrılış kaydedilince PIN kaldırılır.')).toBeInTheDocument();
    expect(dialog.queryByText(/kurye/)).not.toBeInTheDocument();
    await userEvent.type(dialog.getByLabelText('Not'), 'Taşındı');
    await userEvent.click(dialog.getByRole('button', { name: 'Ayrılışı kaydet' }));
    await userEvent.click(await dialog.findByRole('button', { name: 'Tekrar dene' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(api.find('POST', `/personnel/people/${ID}/departure`).map((c) => c.body.note)).toEqual(['Taşındı', 'Taşındı']);
  });

  it('pasife alırken açık iş yanıtı gelmeden kaydetmez, yanıt gelince bir kez kaydeder', async () => {
    const pending = gate(work());
    const { api } = open({
      [`GET /personnel/people/${ID}/departure-check`]: pending.route,
      [`PATCH /members/${ID}`]: { id: ID },
    });
    const dialog = await memberForm();
    await userEvent.click(dialog.getByRole('switch'));
    const save = dialog.getByRole('button', { name: 'Kaydet' });
    expect(save).toBeDisabled();
    fireEvent.click(save);
    expect(api.find('PATCH', `/members/${ID}`)).toHaveLength(0);
    pending.open();
    await waitFor(() => expect(save).toBeEnabled());
    await userEvent.click(save);
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(api.find('PATCH', `/members/${ID}`).map((c) => c.body.status)).toEqual(['DISABLED']);
  });

  it('önceki PIN hatasının yeniden denemesi açık iş denetimini atlamaz', async () => {
    const pending = gate(work());
    const { api } = open({
      [`GET /personnel/people/${ID}/departure-check`]: pending.route,
      [`PATCH /members/${ID}`]: busy,
    });
    const dialog = await memberForm();
    await pickManager(dialog);
    await userEvent.click(dialog.getByRole('button', { name: 'Kaydet' }));
    await dialog.findByRole('button', { name: 'Tekrar dene' });
    await userEvent.click(dialog.getByRole('switch'));
    expect(dialog.queryByRole('button', { name: 'Tekrar dene' })).not.toBeInTheDocument();
    expect(dialog.getByRole('button', { name: 'Kaydet' })).toBeDisabled();
    expect(api.find('PATCH', `/members/${ID}`)).toHaveLength(1);
    pending.open();
    expect(await dialog.findByRole('button', { name: 'Tekrar dene' })).toBeEnabled();
  });

  it('pasife alma: açık işler yalnız anahtar kapatılınca sorulur; PIN\'in durduğu söylenir', async () => {
    const { api } = open({ [`GET /personnel/people/${ID}/departure-check`]: { ...busyWork, hasPin: true } }, 'hesap', card({ units: [{ businessId: null, branchId: BRANCH_ID }] }));
    const dialog = await memberForm();
    expect(api.find('GET', `/personnel/people/${ID}/departure-check`)).toHaveLength(0);
    await userEvent.click(dialog.getByRole('switch'));
    expect(await dialog.findByText(/Açık kurye vardiyası · Moda/)).toBeInTheDocument();
    expect(dialog.getByText("Satış ekranı PIN'i durur; kişi yeniden etkinleşince geçerli olur.")).toBeInTheDocument();
    expect(dialog.queryByText('Ayrılış kaydedilince PIN kaldırılır.')).not.toBeInTheDocument();
    await userEvent.click(dialog.getByRole('switch'));
    expect(dialog.queryByText(/Açık kurye vardiyası/)).not.toBeInTheDocument();
  });
});

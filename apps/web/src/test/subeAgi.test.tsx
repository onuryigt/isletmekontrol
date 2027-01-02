/** Şube ağı: eksik belgeyi tek dokunuşla ekleme, silmeden önce sorma, dağıtılmış görevlerin önde durması. */
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { ACCOUNT_ID, gate, ownerAccess, signedInRoutes } from './fakeApi';
import { renderApp } from './render';

const sube = (id: string, name: string, canEdit: boolean) => ({
  branchId: id, branchName: name, businessId: 'i1', businessName: 'Kıyı', regionId: null, regionName: null, areaId: null, areaName: null, formatId: null, formatName: null,
  status: 'ACTIVE', statusLabel: 'Açık', statusSince: null, nextStatuses: [], openedOn: null, ageDays: null, areaM2: null, seats: null, phone: null, managerMembershipId: null, managerName: null, note: null,
  compliance: { requiredCount: 2, met: 0, percent: 0, missing: ['Ruhsat', 'Kira sözleşmesi'], expired: [], expiring: [] }, opening: null, canEdit,
});
const overview = { canManageNetwork: true, branches: [sube('s1', 'Alsancak', true), sube('s2', 'Bornova', false)], regions: [], formats: [], statuses: [{ key: 'ACTIVE', count: 2 }] };
const belgeler = {
  kinds: [{ key: 'RUHSAT', label: 'Ruhsat', required: true, hasExpiry: true }, { key: 'KIRA', label: 'Kira sözleşmesi', required: true, hasExpiry: true }, { key: 'DIGER', label: 'Diğer', required: false, hasExpiry: false }],
  counts: { expired: 0, expiring: 0, total: 1 },
  documents: [{ id: 'd1', branchId: 's1', branchName: 'Alsancak', kind: 'DIGER', kindLabel: 'Diğer', title: 'Tabela izni', number: null, issuedOn: null, expiresOn: null, warnDays: 30, note: null, status: 'VALID', daysLeft: null, hasFile: true, fileName: 'a.pdf', canEdit: true }],
  compliance: overview.branches.map((b) => ({ branchId: b.branchId, branchName: b.branchName, ...b.compliance })),
};
const ac = (sekme: string, routes: Record<string, unknown>) => renderApp(`/panel/sube-agi?sekme=${sekme}`, { token: 'tok', accountId: ACCOUNT_ID, routes: { ...signedInRoutes(ownerAccess()), 'GET /network/overview': overview, 'GET /network/documents': belgeler, ...routes } as never });

describe('Şube ağı', () => {
  it('eksik belgeye dokununca o şube ve tür dolu açılır; tür değişince ad da değişir', async () => {
    const user = userEvent.setup();
    const { api } = ac('belgeler', { 'POST /network/documents': { id: 'd2' } });
    await user.click(await screen.findByRole('button', { name: 'Alsancak: Kira sözleşmesi ekle' }));
    // Düzenleyemediği şubenin eksiği yalnız yazı olarak durur.
    expect(screen.queryByRole('button', { name: /^Bornova:/, hidden: true })).toBeNull();
    const form = await screen.findByRole('dialog');
    const ad = within(form).getByLabelText(/^Belge adı/);
    expect(ad).toHaveValue('Kira sözleşmesi');
    await user.click(within(form).getByLabelText(/^Tür/));
    await user.click(await screen.findByRole('option', { name: 'Ruhsat (zorunlu)' }));
    expect(ad).toHaveValue('Ruhsat');
    await user.clear(ad);
    await user.type(ad, '2027 ruhsatı');
    await user.click(within(form).getByLabelText(/^Tür/));
    await user.click(await screen.findByRole('option', { name: 'Diğer' }));
    expect(ad).toHaveValue('2027 ruhsatı');
    await user.click(within(form).getByRole('button', { name: 'Kaydet' }));
    await screen.findByText('Zorunlu belge uyumu');
    await expect.poll(() => api.find('POST', '/network/documents').length).toBe(1);
    expect(api.find('POST', '/network/documents')[0].body).toMatchObject({ branchId: 's1', kind: 'DIGER', title: '2027 ruhsatı' });
  });

  it('belge silinmeden önce sorulur', async () => {
    const user = userEvent.setup();
    const { api } = ac('belgeler', { 'DELETE /network/documents/d1': { deleted: true } });
    await user.click((await screen.findAllByRole('button', { name: 'Tabela izni sil' }))[0]);
    const soru = await screen.findByRole('dialog');
    expect(soru).toHaveTextContent('Alsancak şubesinin belgesi, yüklenen dosyasıyla birlikte kalıcı olarak silinir.');
    expect(api.find('DELETE', '/network/documents/d1')).toHaveLength(0);
    await user.click(within(soru).getByRole('button', { name: 'Sil' }));
    await expect.poll(() => api.find('DELETE', '/network/documents/d1').length).toBe(1);
  });

  it('dağıtılmış görev varken form kapalı gelir, istenince açılır', async () => {
    const user = userEvent.setup();
    ac('gorev', { 'GET /network/dispatches': [{ id: 'g1', title: 'Vitrini yenile', targetLabel: '2 şube', createdAt: '2027-01-01T10:00:00Z', createdByName: null, dueAt: null, done: 1, visible: 2, awaitingApproval: 0, late: 0, percent: 50, branches: [] }] });
    expect(await screen.findByText('Vitrini yenile')).toBeInTheDocument();
    expect(screen.queryByText('Şubelere görev dağıt')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Yeni görev' }));
    expect(screen.getByText('Şubelere görev dağıt')).toBeInTheDocument();
    expect(screen.getByText('Dağıtmak için bölge, format ya da şube seçin.')).toBeInTheDocument();
  });

  it('belge kaydedilirken pencere kapanmaz; aynı kayıt ikinci kez gönderilemez', async () => {
    const user = userEvent.setup();
    const bekle = gate({ id: 'd2' });
    const { api } = ac('belgeler', { 'POST /network/documents': bekle.route });
    await user.click(await screen.findByRole('button', { name: 'Alsancak: Kira sözleşmesi ekle' }));
    const form = await screen.findByRole('dialog');
    await user.click(within(form).getByRole('button', { name: 'Kaydet' }));
    await expect.poll(() => within(form).getByRole('button', { name: 'Vazgeç' }).hasAttribute('disabled')).toBe(true);
    await user.keyboard('{Escape}');
    expect(form).toBeInTheDocument();
    bekle.open();
    await expect.poll(() => screen.queryByRole('dialog')).toBeNull();
    expect(api.find('POST', '/network/documents')).toHaveLength(1);
  });

  it('görev dağıtılırken vazgeçilemez; aynı görev iki kez açılmaz', async () => {
    const user = userEvent.setup();
    const bekle = gate({ created: 1, skipped: [] });
    const { api } = ac('gorev', { 'POST /network/dispatches': bekle.route, 'GET /network/dispatches': [{ id: 'g1', title: 'Vitrini yenile', targetLabel: '2 şube', createdAt: '2027-01-01T10:00:00Z', createdByName: null, dueAt: null, done: 1, visible: 2, awaitingApproval: 0, late: 0, percent: 50, branches: [] }] });
    await user.click(await screen.findByRole('button', { name: 'Yeni görev' }));
    await user.type(screen.getByLabelText(/^Görev/), 'Menüyü as');
    await user.click(screen.getByLabelText(/^Şubeler/));
    await user.click(await screen.findByRole('option', { name: /Alsancak/ }));
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('button', { name: 'Dağıt' }));
    await expect.poll(() => screen.getByRole('button', { name: 'Vazgeç' }).hasAttribute('disabled')).toBe(true);
    bekle.open();
    expect(await screen.findByText('1 şubeye görev açıldı.')).toBeInTheDocument();
    expect(api.find('POST', '/network/dispatches')).toHaveLength(1);
  });

  it('hiç görev yokken form doğrudan açıktır', async () => {
    ac('gorev', { 'GET /network/dispatches': [] });
    expect(await screen.findByText('Şubelere görev dağıt')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Yeni görev' })).toBeNull();
  });
});

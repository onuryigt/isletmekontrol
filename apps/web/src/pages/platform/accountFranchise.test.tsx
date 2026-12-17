import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { ACCOUNT_ID, accountSummary, ownerAccess, reply, type FakeRequest, type Route, user } from '../../test/fakeApi';
import { renderApp } from '../../test/render';
import { PLATFORM_SESSION_KEY } from './platformApi';

const account = '/platform/accounts/' + ACCOUNT_ID;
const path = account + '/franchise';
const rule = { payer: 'BRANCH', approvalRequired: false, allowed: true };
const catalog = {
  branches: [{ id: 'b1', label: 'Deneme / Sahil' }, { id: 'b2', label: 'Deneme / Çarşı' }],
  modules: [{ key: 'POS', label: 'Satış ekranı' }],
  rules: [
    { module: 'POS', branchId: null, revision: 2, payer: 'MASTER', allowed: false, approvalRequired: true },
    { module: 'POS', branchId: 'b1', revision: 3, ...rule },
    { module: 'POS', branchId: 'b2', revision: 4, payer: null, approvalRequired: null, allowed: null },
  ],
};
const reason = 'İşletme sahibinin kayıtlı talebi';
function setup(role: 'ADMIN' | 'OPERATIONS' | 'SUPPORT', extra: Record<string, Route> = {}) {
  sessionStorage.setItem(PLATFORM_SESSION_KEY, JSON.stringify({
    token: 'psess', expiresAt: new Date(Date.now() + 60000).toISOString(),
  }));
  const { api } = renderApp('/yonetim/hesaplar/' + ACCOUNT_ID, { token: 'tok', routes: {
    'GET /me': { user, accounts: [accountSummary(ownerAccess())] },
    'GET /platform/me': { isPlatformAdmin: true, role, twoFactorEnabled: true, sessionMinutes: 120 },
    ['GET ' + account]: {
      account: { id: ACCOUNT_ID, name: 'Deneme Lokantası', status: 'TRIAL', effective: { status: 'TRIAL' }, createdAt: '2026-01-01T12:00:00Z' },
      businesses: [], branches: [], members: [], subscription: null, payments: [], invoices: [], notices: [], audits: [], views: [],
    },
    ['GET ' + path]: catalog,
    ['PUT ' + path + '/POS']: ({ body }: FakeRequest) => ({revision: body.revision + 1}),
    ...extra,
  } });
  return { api, u: userEvent.setup() };
}
afterEach(() => sessionStorage.clear());

describe('Firma yöneticisi franchise kuralları', () => {
  it.each(['SUPPORT', 'OPERATIONS'] as const)('%s için kurallar yüklenmez', async role => {
    const { api } = setup(role);
    await screen.findByText('Deneme Lokantası');
    expect(screen.queryByText('Franchise kuralları')).toBeNull();
    expect(api.find('GET', path)).toHaveLength(0);
  });

  it('silinen şube kuralının sürümünü korur ve gerekçeli onaydan önce yazmaz', async () => {
    const { api, u } = setup('ADMIN');
    const show = await screen.findByText('Franchise kurallarını göster');
    expect(api.find('GET', path)).toHaveLength(0);
    await u.click(show);
    await u.selectOptions(await screen.findByLabelText('Kural kapsamı'), 'b2');
    expect(screen.getByText('Talep kapalı')).toBeVisible();
    await u.click(screen.getByLabelText('Satış ekranı kuralını düzenle'));
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByText(/Deneme Lokantası · Deneme \/ Çarşı/)).toBeVisible();
    await u.selectOptions(dialog.getByLabelText('Modül talebi'), 'open');
    await u.selectOptions(dialog.getByLabelText('Ödeme sorumlusu'), 'BRANCH');
    await u.selectOptions(dialog.getByLabelText('Merkez onayı'), 'no');
    const field = dialog.getByLabelText(/Değişiklik gerekçesi/);
    fireEvent.change(field, { target: { value: '     kısa     ' } });
    const save = dialog.getByText('Onayla ve kaydet');
    expect(save).toBeDisabled();
    fireEvent.change(field, { target: { value: '  ' + reason + '  ' } });
    expect(api.find('PUT', path + '/POS')).toHaveLength(0);
    await u.click(save);
    await screen.findByText(/Satış ekranı kuralı güncellendi/);
    const writes = api.find('PUT', path + '/POS');
    expect(writes).toHaveLength(1);
    expect(writes[0].headers['X-Platform-Session']).toBe('psess');
    expect(writes[0].body).toEqual({ branchId: 'b2', expectedDefaultRevision: 2, revision: 4, rule, reason });
  });

  it('şube istisnasını kaldırırken hesap kuralını gösterir ve çakışmada tekrar yazmadan yeniler', async () => {
    const { api, u } = setup('ADMIN', { ['PUT ' + path + '/POS']: reply(409, { message: 'Kural değişti.' }) });
    await u.click(await screen.findByText('Franchise kurallarını göster'));
    await u.selectOptions(await screen.findByLabelText('Kural kapsamı'), 'b1');
    await u.click(screen.getByLabelText('Satış ekranı · Hesap kuralına dön'));
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByText('Yeni kural · Talep kapalı')).toBeVisible();
    fireEvent.change(dialog.getByLabelText(/Değişiklik gerekçesi/), { target: { value: reason } });
    await u.click(dialog.getByText('Onayla ve kaydet'));
    expect(await screen.findByText('Kural değişti.')).toBeVisible();
    await waitFor(() => expect(api.find('GET', path).length).toBeGreaterThan(1));
    expect(api.find('PUT', path + '/POS').map(call => call.body)).toEqual([{ branchId: 'b1', expectedDefaultRevision: 2, revision: 3, rule: null, reason }]);
    expect(screen.queryByText(/kuralı güncellendi/)).toBeNull();
  });

  it('eski şube sürümü döndüğünde kaydı doğrulanmış göstermez', async () => {
    const { api, u } = setup('ADMIN', { ['PUT ' + path + '/POS']: { revision: 3 } });
    await u.click(await screen.findByText('Franchise kurallarını göster'));
    await u.selectOptions(await screen.findByLabelText('Kural kapsamı'), 'b1');
    await u.click(screen.getByLabelText('Satış ekranı · Hesap kuralına dön'));
    const dialog = within(await screen.findByRole('dialog'));
    fireEvent.change(dialog.getByLabelText(/Değişiklik gerekçesi/), { target: { value: reason } });
    await u.click(dialog.getByText('Onayla ve kaydet'));
    expect(await screen.findByText(/Kural sürümü doğrulanamadı/)).toBeVisible();
    expect(api.find('PUT', path + '/POS')).toHaveLength(1);
    expect(screen.queryByText(/kuralı güncellendi/)).toBeNull();
  });

  it('hesap sıfırlamasında şube kimliği göndermez', async () => {
    const { api, u } = setup('ADMIN');
    await u.click(await screen.findByText('Franchise kurallarını göster'));
    await u.click(await screen.findByLabelText('Satış ekranı · Sistem kuralına dön'));
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByText(/özel kuralı olmayan tüm şubeleri/)).toBeVisible();
    fireEvent.change(dialog.getByLabelText(/Değişiklik gerekçesi/), { target: { value: reason } });
    await u.click(dialog.getByText('Onayla ve kaydet'));
    await screen.findByText(/Satış ekranı kuralı güncellendi/);
    expect(api.find('PUT', path + '/POS')[0].body).toEqual({ revision: 2, rule: null, reason });
  });
});

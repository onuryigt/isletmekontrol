import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { ACCOUNT_ID, BRANCH_ID, branch, ownerAccess, reply, signedInRoutes, type Route } from '../../test/fakeApi';
import { renderApp } from '../../test/render';

const page = '/panel/market/api';
const path = '/open-api/branches/' + BRANCH_ID + '/keys';
const runtime = '/modules/branches/' + BRANCH_ID + '/runtime';
const first = { ...branch, businessName: 'Test firması' };
const config = { branchId: BRANCH_ID, modules: { API_ACCESS: true, SALES: true, POS: true } };
const key = {
  id: 'k1', name: 'Rapor sunucusu', scopes: ['sales:read'], prefix: 'iko_12345678',
  createdAt: '2025-01-02T09:00:00Z', expiresAt: '2099-01-02T09:00:00Z', revokedAt: null,
};
function access() {
  const owner = ownerAccess();
  owner.permissions.API_MANAGE = 'ACCOUNT';
  owner.permissions.POS_MANAGE = 'ACCOUNT';
  return owner;
}
function mount(extra: Record<string, Route> = {}) {
  return renderApp(page, { token: 'tok', accountId: ACCOUNT_ID, routes: {
    ...signedInRoutes(access()), 'GET /me/branches': [first],
    ['GET ' + runtime]: config, ['GET ' + path]: { items: [] }, ...extra,
  } }).api;
}

describe('Şube API anahtarları', () => {
  it('yönetim yetkisi yokken liste yüklenmez', async () => {
    const api = mount(signedInRoutes(ownerAccess()));
    await waitFor(() => expect(screen.getByTestId('location').textContent).toBe('/panel'));
    expect(api.find('GET', path)).toHaveLength(0);
  });

  it('şube seçilmeden liste veya örnek istek gönderilmez, kapsam izinle sınırlıdır', async () => {
    const user = userEvent.setup();
    const auth = access();
    delete auth.permissions.POS_MANAGE;
    const api = mount({ ...signedInRoutes(auth), 'GET /me/branches': [first, { ...first, id: 'b2', name: 'Diğer' }] });
    const input = await screen.findByLabelText('Bağlanacak şube');
    expect(api.find('GET', path)).toHaveLength(0);
    expect(screen.getByText(/external\/v1\/products\?limit=50/)).toHaveTextContent('$SUBE_API_KEY');
    expect(api.calls.some(c => c.path.includes('/external/v1'))).toBe(false);
    await user.selectOptions(input, BRANCH_ID);
    await user.click(await screen.findByRole('button', { name: 'Yeni anahtar' }));
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByRole('checkbox', { name: 'Günlük satış özeti' })).toBeEnabled();
    expect(dialog.queryByLabelText('Ürünler ve fiyatlar')).toBeNull();
  });

  it('süre ve izin gerektirir, sır yalnızca açık pencerede görünür', async () => {
    const user = userEvent.setup();
    const secret = key.prefix + '_onetime';
    let created = false;
    const api = mount({
      ['GET ' + path]: () => ({ items: created ? [key] : [] }),
      ['POST ' + path]: () => { created = true; return { key: secret, item: key }; },
    });
    await user.click(await screen.findByRole('button', { name: 'Yeni anahtar' }));
    const form = within(await screen.findByRole('dialog'));
    await user.type(form.getByLabelText('Uygulama adı'), '  Rapor sunucusu  ');
    const submit = form.getByRole('button', { name: 'Anahtar oluştur' });
    expect(submit).toBeDisabled();
    await user.click(form.getByLabelText('Günlük satış özeti'));
    const days = form.getByRole('spinbutton');
    await user.clear(days);
    await user.type(days, '366');
    expect(submit).toBeDisabled();
    await user.clear(days);
    await user.type(days, '14');
    await user.click(submit);
    const token = await form.findByLabelText('API anahtarı');
    expect(token).toHaveValue(secret);
    expect(api.find('POST', path).map(c => c.body)).toEqual([{ name: key.name, scopes: key.scopes, expiresInDays: 14 }]);
    expect(JSON.stringify([localStorage, sessionStorage, api.calls])).not.toContain(secret);
    await user.click(form.getByRole('button', { name: 'Anahtarı kopyala' }));
    expect(await navigator.clipboard.readText()).toBe(secret);
    await user.keyboard('{Escape}');
    expect(token).toBeVisible();
    const close = form.getByRole('button', { name: 'Kapat' });
    expect(close).toBeDisabled();
    await user.click(form.getByLabelText(/Anahtarı kaydettim/));
    await user.click(close);
    expect(screen.queryByDisplayValue(secret)).toBeNull();
    expect(document.body.textContent).not.toContain(secret);
    expect(await screen.findByText(key.prefix + '…')).toBeVisible();
  });

  it('modül şubede kapalıyken yeni anahtar oluşturmaz, onayla iptal eder ve listeyi yeniler', async () => {
    const user = userEvent.setup();
    let revokedAt: string | null = null;
    const api = mount({
      ['GET ' + runtime]: { ...config, modules: { ...config.modules, POS: false } },
      ['GET ' + path]: () => ({ items: [{ ...key, revokedAt }, { ...key, id: 'k2', name: 'Eski', expiresAt: key.createdAt }] }),
      ['DELETE ' + path + '/k1']: () => { revokedAt = '2026-01-01T00:00:00Z'; return { ok: true }; },
    });
    await screen.findByText(/Bu şubede dış erişim kapalı/);
    expect(screen.queryByText('Yeni anahtar')).toBeNull();
    expect(await screen.findByText('Süresi doldu')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Eski anahtarını iptal et' })).toBeNull();
    await user.click(screen.getByRole('button', { name: key.name + ' anahtarını iptal et' }));
    expect(api.find('DELETE', path + '/k1')).toHaveLength(0);
    await user.click(within(await screen.findByRole('dialog')).getByText('Anahtarı iptal et'));
    expect(await screen.findByText('İptal edildi')).toBeVisible();
    expect(api.find('DELETE', path + '/k1')).toHaveLength(1);
  });

  it('sunucu reddinde sahte başarı veya anahtar göstermez', async () => {
    const user = userEvent.setup();
    mount({ ['POST ' + path]: reply(403, { message: 'Şube kapsamı değişti.' }) });
    await user.click(await screen.findByText('Yeni anahtar'));
    const form = within(await screen.findByRole('dialog'));
    await user.type(form.getByLabelText('Uygulama adı'), 'Stok');
    await user.click(form.getByLabelText('Ürünler ve fiyatlar'));
    await user.click(form.getByText('Anahtar oluştur'));
    expect(await form.findByText('Şube kapsamı değişti.')).toBeVisible();
    expect(form.queryByLabelText('API anahtarı')).toBeNull();
  });
});

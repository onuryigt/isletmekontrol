import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { ACCOUNT_ID, BRANCH_ID, branch, ownerAccess, reply, signedInRoutes, type FakeRequest, type Route } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';

const path = '/modules/franchise';
const put = path + '/SALES';
const base = { payer: 'MASTER', allowed: true, approvalRequired: true };
const local = { payer: 'BRANCH', allowed: true, approvalRequired: false };
function policy(branchId: string | null, revision: number, override: typeof base | null = null, rule = base) {
  return { branchId, simulation: true, canCheckout: true, items: [{
    key: 'SALES', label: 'Satış raporları', default: rule, defaultConfigured: true, revision, defaultRevision: 8, override,
    preview: { decision: rule.allowed ? 'AWAIT_PAYMENT' : 'DENY', reason: rule.allowed ? 'Abonelik bekleniyor.' : 'Talep alınamaz.',
      payer: (override ?? rule).payer, entitled: false },
  }] };
}
function mount(extra: Record<string, Route> = {}) {
  return renderApp('/panel/market/franchise', {
    token: 'tok', accountId: ACCOUNT_ID,
    routes: {
      ...signedInRoutes(ownerAccess()), 'GET /me/branches': [{ ...branch, businessName: 'Karaali' }],
      ['GET ' + path]: ({ query }: FakeRequest) => policy(query.get('branchId'), query.has('branchId') ? 1 : 8), ...extra,
    },
  }).api;
}
describe('Franchise kuralları', () => {
  it('hesap yetkisi olmayan kasa yetkilisine kuralları açmaz', async () => {
    const access = ownerAccess();
    access.role.isOwner = false;
    delete access.permissions.ACCOUNT_MANAGE;
    access.permissions.POS_MANAGE = 'ACCOUNT';
    const api = mount(signedInRoutes(access));
    await waitFor(() => expect(screen.getByTestId('location').textContent).toBe('/panel'));
    expect(api.find('GET', path)).toHaveLength(0);
  });
  it('hesap kuralını ödeme almadan kaydeder ve sunucunun önizlemesini gösterir', async () => {
    const user = userEvent.setup();
    const rule = { ...base, allowed: false };
    const api = mount({ ['PUT ' + put]: policy(null, 9, null, rule) });
    expect(await screen.findByText(/Şube adına satın alma yapılmaz/)).toBeVisible();
    expect(await screen.findByText('Abonelik bekleniyor.')).toBeVisible();
    await user.click(screen.getByText('Kuralı düzenle'));
    await user.click(screen.getByLabelText('Modül talebine izin ver'));
    expect(screen.getByLabelText('Ödemeyi üstlenen')).toBeDisabled();
    expect(api.find('PUT', put)).toHaveLength(0);
    await user.click(screen.getByText('Kuralı kaydet'));
    expect(await screen.findByText('Talep alınamaz.')).toBeVisible();
    expect(api.find('PUT', put)[0].body).toEqual({ revision: 8, rule });
    expect(api.calls.filter(c => c.method === 'POST')).toHaveLength(0);
  });
  it('şube kuralını kendi sürümüyle yazar, sonra yeni sürümle hesap kuralına döner', async () => {
    const user = userEvent.setup();
    const api = mount({ ['PUT ' + put]: ({ body }: FakeRequest) => policy(BRANCH_ID, body.revision + 1, body.rule) });
    await screen.findByRole('option', { name: /Karaali/ });
    await user.selectOptions(await screen.findByLabelText('Kural kapsamı'), BRANCH_ID);
    await user.click(await screen.findByText('Şubeye özel kural'));
    expect(api.find('GET', path).at(-1)?.query.get('branchId')).toBe(BRANCH_ID);
    await user.selectOptions(screen.getByLabelText('Ödemeyi üstlenen'), 'BRANCH');
    await user.click(screen.getByLabelText('Merkez onayı iste'));
    await user.click(screen.getByText('Kuralı kaydet'));
    await user.click(await screen.findByText('Hesap kuralına dön'));
    await user.click(within(await screen.findByRole('dialog')).getByText('Kuralı kaydet'));
    expect(await screen.findByText('Hesaptan')).toBeVisible();
    expect(api.find('PUT', put).map(r => r.body)).toEqual([
      { branchId: BRANCH_ID, expectedDefaultRevision: 8, revision: 1, rule: local },
      { branchId: BRANCH_ID, expectedDefaultRevision: 8, revision: 2, rule: null },
    ]);
  });
  it('şube sürümü artsa bile farklı ödeme kuralı dönerse başarı göstermez', async () => {
    const user = userEvent.setup();
    const api = mount({ ['PUT ' + put]: policy(BRANCH_ID, 2, base) });
    await screen.findByRole('option', { name: /Karaali/ });
    await user.selectOptions(screen.getByLabelText('Kural kapsamı'), BRANCH_ID);
    await user.click(await screen.findByText('Şubeye özel kural'));
    await user.selectOptions(screen.getByLabelText('Ödemeyi üstlenen'), 'BRANCH');
    await user.click(screen.getByText('Kuralı kaydet'));
    await user.click(await screen.findByText('Kuralları yenile'));
    await waitFor(() => expect(api.find('GET', path)).toHaveLength(3));
    expect(api.find('PUT', put)).toHaveLength(1);
    expect(screen.queryByText(/için kural güncellendi/)).toBeNull();
  });
  it('sürüm çakışmasında eski kuralı tekrar göndermez', async () => {
    const user = userEvent.setup();
    const api = mount({ ['PUT ' + put]: reply(409) });
    await user.click(await screen.findByText('Sistem ayarına dön'));
    await user.click(screen.getByText('Kuralı kaydet'));
    await user.click(await screen.findByText('Kuralları yenile'));
    await waitFor(() => expect(api.find('GET', path)).toHaveLength(2));
    expect(api.find('PUT', put)).toHaveLength(1);
  });
  it('sunucu tanıyorsa modülü zorunlu yapar; talep kapanınca zorunluluk da kalkar', async () => {
    const user = userEvent.setup();
    const flagged = (revision: number, rule: typeof base & { mandatory?: boolean }) => {
      const p = policy(null, revision, null, rule);
      return { ...p, items: p.items.map((i) => ({ ...i, mandatory: !!rule.mandatory, enabled: false, preview: { ...i.preview, decision: 'ALLOW' } })) };
    };
    const api = mount({ ['GET ' + path]: flagged(8, base), ['PUT ' + put]: ({ body }: FakeRequest) => flagged(body.revision + 1, body.rule) });
    await user.click(await screen.findByText('Kuralı düzenle'));
    await user.click(screen.getByLabelText('Şubede zorunlu olsun'));
    await user.click(screen.getByText('Kuralı kaydet'));
    expect(await screen.findByText(/Zorunlu modül şu an kapalı/)).toBeVisible();
    expect(api.find('PUT', put)[0].body).toEqual({ revision: 8, rule: { ...base, mandatory: true } });
    await user.click(screen.getByText('Kuralı düzenle'));
    await user.click(screen.getByLabelText('Modül talebine izin ver'));
    expect(screen.getByLabelText('Şubede zorunlu olsun')).not.toBeChecked();
    await user.click(screen.getByText('Kuralı kaydet'));
    await waitFor(() => expect(api.find('PUT', put)).toHaveLength(2));
    expect(api.find('PUT', put)[1].body.rule).toEqual({ ...base, allowed: false, mandatory: false });
  });
});

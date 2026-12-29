import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { ACCOUNT_ID, accountSummary, ownerAccess, reply, type Route, user } from '../../test/fakeApi';
import { renderApp } from '../../test/render';
import { PLATFORM_SESSION_KEY } from './platformApi';

const account = '/platform/accounts/' + ACCOUNT_ID;
const path = account + '/free-grants';
const day = 86_400_000;
const at = (days: number) => new Date(Date.now() + days * day).toISOString();
const row = { amount: 1, unit: 'MONTH', reason: 'Tanıtım', createdAt: at(-1), revokedAt: null, branch: null };
const catalog = {
  items: [
    { ...row, id: 'g1', membership: 'STANDARD', startsAt: at(-1), endsAt: at(29) },
    { ...row, id: 'g2', membership: 'STOCK', startsAt: at(5), endsAt: at(35), branch: { id: 'b1', name: 'Sahil', businessName: 'Deneme' } },
    { ...row, id: 'g3', membership: 'STOCK', startsAt: at(-60), endsAt: at(-30) },
  ],
  branches: [{ id: 'b1', name: 'Sahil', businessName: 'Deneme' }],
  memberships: [{ key: 'STANDARD', label: 'Standart abonelik' }, { key: 'STOCK', label: 'Stok' }],
};

function setup(role: 'ADMIN' | 'OPERATIONS' | 'SUPPORT', extra: Record<string, Route> = {}) {
  sessionStorage.setItem(PLATFORM_SESSION_KEY, JSON.stringify({ token: 'psess', expiresAt: at(1) }));
  const { api } = renderApp('/yonetim/hesaplar/' + ACCOUNT_ID, { token: 'tok', routes: {
    'GET /me': { user, accounts: [accountSummary(ownerAccess())] },
    'GET /platform/me': { isPlatformAdmin: true, role, twoFactorEnabled: true, sessionMinutes: 120 },
    ['GET ' + account]: {
      account: { id: ACCOUNT_ID, name: 'Deneme Lokantası', status: 'TRIAL', effective: { status: 'TRIAL' }, createdAt: '2026-01-01T12:00:00Z' },
      businesses: [], branches: [], members: [], subscription: null, payments: [], invoices: [], notices: [], audits: [], views: [],
    },
    ['GET ' + path]: catalog,
    ['POST ' + path]: { id: 'g4', startsAt: at(0), endsAt: at(20) },
    ['DELETE ' + path + '/g1']: { ok: true },
    ...extra,
  } });
  return { api, u: userEvent.setup() };
}
afterEach(() => sessionStorage.clear());

describe('HQ: ücretsiz süre', () => {
  it.each(['SUPPORT', 'OPERATIONS'] as const)('%s ücretsiz süre tanımlayamaz', async role => {
    const { api } = setup(role);
    await screen.findByText('Deneme Lokantası');
    expect(screen.queryByText('Ücretsiz süre tanımla')).toBeNull();
    expect(api.find('GET', path)).toHaveLength(0);
  });

  it('seçilen şubeye, seçilen modüle gün verir; onaydan önce yazmaz', async () => {
    const { api, u } = setup('ADMIN');
    await u.click(await screen.findByRole('button', { name: 'Ücretsiz süre tanımla' }));
    await u.selectOptions(await screen.findByLabelText('Üyelik'), 'STOCK');
    await u.selectOptions(screen.getByLabelText('Şube'), 'b1');
    await u.clear(screen.getByLabelText('Süre'));
    await u.type(screen.getByLabelText('Süre'), '20');
    await u.selectOptions(screen.getByLabelText('Birim'), 'DAY');
    const review = screen.getByRole('button', { name: 'Süreyi gözden geçir' });
    expect(review).toBeDisabled();
    await u.type(screen.getByLabelText('Gerekçe'), 'Tanıtım anlaşması');
    await u.click(review);
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByText('Deneme Lokantası · Deneme / Sahil · Stok · 20 gün.')).toBeVisible();
    expect(api.find('POST', path)).toHaveLength(0);
    await u.click(dialog.getByRole('button', { name: 'Tanımla' }));
    await waitFor(() => expect(api.find('POST', path)).toHaveLength(1));
    expect(api.find('POST', path)[0].body).toEqual({ id: expect.any(String), membership: 'STOCK', branchId: 'b1', amount: 20, unit: 'DAY', reason: 'Tanıtım anlaşması' });
    expect(await screen.findByText(/Stok, Deneme \/ Sahil: .* arasında ücretsiz\./)).toBeVisible();
  });

  it('bütün şubelere verilen sürede şube göndermez; on yılı aşan süreyi kabul etmez', async () => {
    const { api, u } = setup('ADMIN');
    await u.click(await screen.findByRole('button', { name: 'Ücretsiz süre tanımla' }));
    await u.type(await screen.findByLabelText('Gerekçe'), 'Kurucu müşteri');
    await u.selectOptions(screen.getByLabelText('Birim'), 'YEAR');
    await u.clear(screen.getByLabelText('Süre'));
    await u.type(screen.getByLabelText('Süre'), '11');
    expect(screen.getByRole('button', { name: 'Süreyi gözden geçir' })).toBeDisabled();
    await u.clear(screen.getByLabelText('Süre'));
    await u.type(screen.getByLabelText('Süre'), '2');
    await u.click(screen.getByRole('button', { name: 'Süreyi gözden geçir' }));
    await u.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Tanımla' }));
    await waitFor(() => expect(api.find('POST', path)).toHaveLength(1));
    expect(api.find('POST', path)[0].body).toEqual({ id: expect.any(String), membership: 'STANDARD', amount: 2, unit: 'YEAR', reason: 'Kurucu müşteri' });
  });

  async function confirmMonth(u: ReturnType<typeof userEvent.setup>) {
    await u.type(await screen.findByLabelText('Gerekçe'), 'Kurucu müşteri');
    await u.click(screen.getByRole('button', { name: 'Süreyi gözden geçir' }));
    await u.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Tanımla' }));
  }

  it('kayıt yazılıp yanıtı kaybolursa listeden doğrular, yeniden göndermez', async () => {
    const items = [...catalog.items];
    const { api, u } = setup('ADMIN', {
      ['GET ' + path]: () => ({ ...catalog, items: [...items] }),
      ['POST ' + path]: (req: { body?: unknown }) => {
        items.unshift({ ...row, ...(req.body as object), startsAt: at(29), endsAt: at(59) } as (typeof items)[number]);
        return reply(504, { message: 'Zaman aşımı' });
      },
    });
    await u.click(await screen.findByRole('button', { name: 'Ücretsiz süre tanımla' }));
    await confirmMonth(u);
    expect(await screen.findByText(/Standart abonelik, bütün şubeler: .* arasında ücretsiz\./)).toBeVisible();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(api.find('POST', path)).toHaveLength(1);
    // Aynı içerikte ikinci tanım bilerek yapılabilir; kimliği yenidir.
    await confirmMonth(u);
    await waitFor(() => expect(api.find('POST', path)).toHaveLength(2));
    const [a, b] = api.find('POST', path).map(r => (r.body as { id: string }).id);
    expect(a).not.toBe(b);
  });

  it('yanıtı kaybolan tanım bu arada kaldırılmışsa başarı göstermez; yeni onay yeni kimlik alır', async () => {
    const items = [...catalog.items];
    const { api, u } = setup('ADMIN', {
      ['GET ' + path]: () => ({ ...catalog, items: [...items] }),
      ['POST ' + path]: (req: { body?: unknown }) => {
        items.unshift({ ...row, ...(req.body as object), startsAt: at(0), endsAt: at(30), revokedAt: at(0) } as unknown as (typeof items)[number]);
        return reply(504, { message: 'Zaman aşımı' });
      },
    });
    await u.click(await screen.findByRole('button', { name: 'Ücretsiz süre tanımla' }));
    await confirmMonth(u);
    expect(await screen.findByText(/süre tanımlandı ama sonra kaldırıldı, geçerli değil/)).toBeVisible();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.queryByText(/arasında ücretsiz\./)).toBeNull();
    expect(screen.getByText('Kaldırıldı')).toBeVisible();
    await u.click(screen.getByRole('button', { name: 'Süreyi gözden geçir' }));
    await u.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Tanımla' }));
    await waitFor(() => expect(api.find('POST', path)).toHaveLength(2));
    const [a, b] = api.find('POST', path).map(r => (r.body as { id: string }).id);
    expect(a).not.toBe(b);
  });

  it('sonuç belirsizken yeniden basınca aynı kimlikle gönderir', async () => {
    let calls = 0;
    const { api, u } = setup('ADMIN', {
      ['POST ' + path]: () => (++calls === 1 ? reply(504, { message: 'Zaman aşımı' }) : { id: 'g4', startsAt: at(0), endsAt: at(30) }),
    });
    await u.click(await screen.findByRole('button', { name: 'Ücretsiz süre tanımla' }));
    await confirmMonth(u);
    const dialog = within(await screen.findByRole('dialog'));
    await dialog.findByRole('alert');
    await u.click(dialog.getByRole('button', { name: 'Tanımla' }));
    expect(await screen.findByText(/bütün şubeler: .* arasında ücretsiz\./)).toBeVisible();
    const [a, b] = api.find('POST', path).map(r => r.body);
    expect(b).toEqual(a);
  });

  it('aynı adlı şubelerin tanımlarını işletme ve tarihle ayırır', async () => {
    const twin = (id: string, businessName: string) => ({ ...row, id, membership: 'STOCK', startsAt: at(-1), endsAt: at(29), branch: { id: 'b' + id, name: 'Merkez', businessName } });
    const { u } = setup('ADMIN', { ['GET ' + path]: { ...catalog, items: [twin('1', 'Kafe A'), twin('2', 'Kafe B')] } });
    await u.click(await screen.findByRole('button', { name: 'Ücretsiz süre tanımla' }));
    expect(await screen.findByText(/^Kafe A \/ Merkez · .+ – /)).toBeVisible();
    await u.click(screen.getByRole('button', { name: /Kafe B \/ Merkez/ }));
    expect(within(await screen.findByRole('dialog')).getByText(/^Stok · Kafe B \/ Merkez · .+ – .+\. Süre hemen biter/)).toBeVisible();
  });

  it('durumları gösterir; süren tanımı gerekçeyle kaldırır', async () => {
    const { api, u } = setup('ADMIN');
    await u.click(await screen.findByRole('button', { name: 'Ücretsiz süre tanımla' }));
    for (const label of ['Sürüyor', 'Başlayacak', 'Bitti']) expect(await screen.findByText(label)).toBeVisible();
    await u.click(screen.getByRole('button', { name: /^Standart abonelik ücretsiz süresini kaldır/ }));
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByRole('button', { name: 'Kaldır' })).toBeDisabled();
    await u.type(dialog.getByLabelText('Kaldırma gerekçesi'), 'Yanlış hesap');
    await u.click(dialog.getByRole('button', { name: 'Kaldır' }));
    await waitFor(() => expect(api.find('DELETE', path + '/g1')).toHaveLength(1));
    expect(api.find('DELETE', path + '/g1')[0].body).toEqual({ reason: 'Yanlış hesap' });
    expect(await screen.findByText('Standart abonelik için ücretsiz süre kaldırıldı.')).toBeVisible();
  });
});

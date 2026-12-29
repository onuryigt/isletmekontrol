import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { MyAccess } from '../../../api/types';
import { POS_PATHS } from '../../../lib/posPanel';
import { VIEW_KEY } from '../../../lib/session';
import { readSharedBranch, writeSharedBranch } from '../../../lib/sharedBranch';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, type FakeRequest, ownerAccess, signedInRoutes, staffAccess } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';

const SECOND = '66666666-6666-4666-8666-666666666666';
const SECOND_BUSINESS = '77777777-7777-4777-8777-777777777777';
const LOST = '88888888-8888-4888-8888-888888888888';
const QR = '/panel/satis-ekrani/paket/menu';
const names: Record<string, string> = { [BRANCH_ID]: 'Merkez', [SECOND]: 'Bahçe' };
const link = (sube: string, isletme: string, rehber = '1') => '?sube=' + sube + '&isletme=' + isletme + '&rehber=' + rehber;

const withPos = (access: MyAccess): MyAccess => ({ ...access, permissions: { ...access.permissions, POS_MANAGE: 'ACCOUNT' }, modules: { POS: true } });
const report = { timezone: 'UTC', range: { from: '2026-01-01', to: '2026-01-30' }, answerSeconds: null, hours: [], products: [], feedback: [] };

function open(path: string, access = withPos(ownerAccess())) {
  return renderApp(path, {
    token: 'tok', accountId: ACCOUNT_ID,
    routes: {
      ...signedInRoutes(access),
      'GET /me/branches': [
        { id: BRANCH_ID, name: 'Merkez', businessId: BUSINESS_ID, businessName: 'Kafe' },
        { id: SECOND, name: 'Bahçe', businessId: SECOND_BUSINESS, businessName: 'Fırın' },
      ],
      'GET /pos/floor-plan': (r: FakeRequest) => {
        const id = r.query.get('branchId')!;
        return { branch: { id, name: names[id], businessId: BUSINESS_ID }, defaultColorRules: [], areas: [] };
      },
      ['GET /pos/delivery/' + BRANCH_ID + '/report']: report,
      ['GET /pos/delivery/' + SECOND + '/report']: report,
    },
  });
}
type Calls = { calls: FakeRequest[] };
/** Verilen şubeye giden bütün istekler: yolda, sorguda ya da gövdede. */
const callsTo = (api: Calls, id: string) => api.calls.filter(c => (c.path + '?' + c.query + JSON.stringify(c.body ?? '')).includes(id));

describe('Kurulum rehberinden gelen şube bağlantısı', () => {
  it.each([
    { reason: 'yetkisi kalkmış şube', page: POS_PATHS.floor, search: link(LOST, BUSINESS_ID) },
    { reason: 'yetkisi kalkmış şube (QR menü)', page: QR, search: link(LOST, BUSINESS_ID) },
    { reason: 'başka işletmeyle eşleşen şube', page: POS_PATHS.floor, search: link(SECOND, BUSINESS_ID) },
    { reason: 'işletmesi yazmayan bağlantı', page: POS_PATHS.floor, search: '?sube=' + SECOND + '&rehber=1' },
    { reason: 'şubesi yazmayan bağlantı', page: POS_PATHS.floor, search: '?isletme=' + BUSINESS_ID + '&rehber=1' },
    { reason: 'iki şube yazan bağlantı', page: POS_PATHS.floor, search: link(SECOND, SECOND_BUSINESS) + '&sube=' + BRANCH_ID },
    { reason: 'iki işletme yazan bağlantı', page: POS_PATHS.floor, search: link(SECOND, SECOND_BUSINESS) + '&isletme=' + BUSINESS_ID },
    { reason: 'bilinmeyen rehber sürümü', page: POS_PATHS.floor, search: link(SECOND, SECOND_BUSINESS, '2') },
  ])('$reason: hiçbir şubeyi açmaz, kurulum rehberine döndürür', async ({ page, search }) => {
    writeSharedBranch(ACCOUNT_ID, BRANCH_ID);
    const { api } = open(page + search);
    expect(await screen.findByText('Şube bilgileri doğrulanamadı. Bağlantıyı ve yetkinizi kontrol edin.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Kurulum rehberi' })).toHaveAttribute('href', '/panel?kurulum=1');
    expect(screen.queryByRole('combobox', { name: 'Şube' })).toBeNull();
    for (const id of [LOST, BRANCH_ID, SECOND]) expect(callsTo(api, id)).toEqual([]);
  });

  it.each([POS_PATHS.floor, QR])('geçerli bağlantı son seçilen şubeyi değil yazan şubeyi açar (%s)', async page => {
    writeSharedBranch(ACCOUNT_ID, BRANCH_ID);
    const { api } = open(page + link(SECOND, SECOND_BUSINESS));
    expect(await screen.findByRole('combobox', { name: 'Şube' })).toHaveTextContent('Bahçe');
    await waitFor(() => expect(callsTo(api, SECOND).length).toBeGreaterThan(0));
    expect(callsTo(api, BRANCH_ID)).toEqual([]);
  });

  it('rehberden gelen ekranda şube değişince adres ve istekler yeni şubeye geçer', async () => {
    const user = userEvent.setup();
    const { api } = open(POS_PATHS.floor + link(SECOND, SECOND_BUSINESS));
    await user.click(await screen.findByRole('combobox', { name: 'Şube' }));
    await user.click(screen.getByRole('option', { name: /Merkez/ }));
    expect(await screen.findByText(/^Merkez şubesinde henüz bölüm yok/)).toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveAttribute('data-search', link(BRANCH_ID, BUSINESS_ID));
    expect(api.find('GET', '/pos/floor-plan').map(c => c.query.get('branchId'))).toEqual([SECOND, BRANCH_ID]);
  });

  it('rehber işareti olmayan eski bağlantıda erişilemeyen şube sorgulanmaz', async () => {
    const { api } = open(POS_PATHS.floor + '?sube=' + LOST);
    expect(await screen.findByText(/^Merkez şubesinde henüz bölüm yok/)).toBeInTheDocument();
    expect(callsTo(api, LOST)).toEqual([]);
  });
});

describe('Kurulum rehberini açamayan kişide geçersiz bağlantı', () => {
  const manager = () => withPos(staffAccess());
  const frozenOwner = () => {
    const access = withPos(ownerAccess());
    return { ...access, account: { ...access.account, status: 'READ_ONLY' as const } };
  };

  it.each([
    { reason: 'hesap sahibi olmayan yönetici, yetkisi kalkmış şube', access: manager, page: POS_PATHS.floor, search: link(LOST, BUSINESS_ID) },
    { reason: 'hesap sahibi olmayan yönetici, QR menü', access: manager, page: QR, search: link(LOST, BUSINESS_ID) },
    { reason: 'hesap sahibi olmayan yönetici, iki şube yazan bağlantı', access: manager, page: POS_PATHS.floor, search: link(SECOND, SECOND_BUSINESS) + '&sube=' + BRANCH_ID },
    { reason: 'hesap sahibi olmayan yönetici, bilinmeyen rehber sürümü', access: manager, page: POS_PATHS.floor, search: link(BRANCH_ID, BUSINESS_ID, '2') },
    { reason: 'salt okunur hesabın sahibi', access: frozenOwner, page: POS_PATHS.floor, search: link(LOST, BUSINESS_ID) },
  ])('$reason: şube seçtirir, seçimden önce hiçbir şubeyi sorgulamaz', async ({ access, page, search }) => {
    const user = userEvent.setup();
    writeSharedBranch(ACCOUNT_ID, BRANCH_ID);
    const { api } = open(page + search, access());
    const picker = await screen.findByRole('combobox', { name: 'Şube' });
    expect(screen.getByText('Şube bilgileri doğrulanamadı. Bağlantıyı ve yetkinizi kontrol edin.')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Kurulum rehberi' })).toBeNull();
    // Hatırlanan şube bile kendiliğinden seçilmez.
    expect(picker).not.toHaveTextContent(/Merkez|Bahçe/);
    await user.click(picker);
    expect(screen.getAllByRole('option').map(o => o.textContent)).toEqual(['Kafe · Merkez', 'Fırın · Bahçe']);
    for (const id of [LOST, BRANCH_ID, SECOND]) expect(callsTo(api, id)).toEqual([]);

    await user.click(screen.getByRole('option', { name: 'Fırın · Bahçe' }));
    await waitFor(() => expect(callsTo(api, SECOND).length).toBeGreaterThan(0));
    expect(await screen.findByRole('combobox', { name: 'Şube' })).toHaveTextContent('Bahçe');
    expect(screen.queryByText('Şube bilgileri doğrulanamadı. Bağlantıyı ve yetkinizi kontrol edin.')).toBeNull();
    expect(screen.getByTestId('location')).toHaveAttribute('data-search', link(SECOND, SECOND_BUSINESS));
    for (const id of [LOST, BRANCH_ID]) expect(callsTo(api, id)).toEqual([]);
  });
});

describe('Paket ve QR sekmelerinde şube', () => {
  const PAGE = '/panel/satis-ekrani/paket/';
  const tabs = () => within(screen.getByRole('navigation', { name: 'Paket ve QR yönetimi' }));
  const picker = () => screen.findByRole('combobox', { name: 'Şube' });
  const kinds = [
    { kind: 'rehber bağlantısı', scope: link },
    { kind: 'yalnız ?sube= yazan bağlantı', scope: (sube: string) => '?sube=' + sube },
    { kind: 'işletmesi de yazan rehbersiz bağlantı', scope: (sube: string, isletme: string) => '?sube=' + sube + '&isletme=' + isletme },
  ];

  /** Sekmeye tıklar; açılan sekmenin sorgusu, adresi ve seçicisi beklenen şubede olmalı. */
  async function goTo(api: Calls, label: string, section: string, expected: { search: string; id: string; other: string }) {
    const before = api.calls.length;
    await userEvent.click(tabs().getByRole('link', { name: label }));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent(PAGE + section));
    expect(await picker()).toHaveTextContent(names[expected.id]);
    expect(tabs().getByRole('link', { name: label })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByTestId('location')).toHaveAttribute('data-search', expected.search);
    const fresh = { get calls() { return api.calls.slice(before); } };
    await waitFor(() => expect(callsTo(fresh, expected.id).length).toBeGreaterThan(0));
    expect(callsTo(fresh, expected.other)).toEqual([]);
  }

  it.each(kinds)('$kind: sekmeler hatırlanan şubeye geçmez, bütün istekler bağlantıdaki şubeye gider', async ({ scope }) => {
    writeSharedBranch(ACCOUNT_ID, BRANCH_ID);
    const search = scope(SECOND, SECOND_BUSINESS);
    const { api } = open(QR + search);
    expect(await picker()).toHaveTextContent('Bahçe');
    const expected = { search, id: SECOND, other: BRANCH_ID };
    await goTo(api, 'Kanal fiyatları', 'fiyatlar', expected);
    await goTo(api, 'Geçmiş siparişler', 'gecmis', expected);
    await goTo(api, 'QR raporları', 'rapor', expected);
    // Raporun içindeki form bağlantısı sayfayı yeniden yükler; şubeyi o da taşımalı.
    const forms = (await screen.findAllByRole('link', { name: 'Geri bildirim formları' })).filter(a => a.closest('section'));
    expect(forms.map(a => a.getAttribute('href'))).toEqual([PAGE + 'formlar' + search]);
    await goTo(api, 'QR ve mobil menü', 'menu', expected);
    for (const a of tabs().getAllByRole('link')) expect(a.getAttribute('href')).toMatch(new RegExp('^' + PAGE + '[a-z]+' + search.replace('?', '\\?') + '$'));
    expect(callsTo(api, BRANCH_ID)).toEqual([]);
  });

  it.each(kinds)('$kind: seçicide değiştirilen şube sonraki sekmelerde de kalır', async ({ scope }) => {
    writeSharedBranch(ACCOUNT_ID, BRANCH_ID);
    const { api } = open(QR + scope(SECOND, SECOND_BUSINESS));
    await userEvent.click(await picker());
    await userEvent.click(screen.getByRole('option', { name: /Merkez/ }));
    await waitFor(() => expect(callsTo(api, BRANCH_ID).length).toBeGreaterThan(0));
    expect(await picker()).toHaveTextContent('Merkez');
    const expected = { search: scope(BRANCH_ID, BUSINESS_ID), id: BRANCH_ID, other: SECOND };
    expect(screen.getByTestId('location')).toHaveAttribute('data-search', expected.search);
    await goTo(api, 'Kanal fiyatları', 'fiyatlar', expected);
    await goTo(api, 'Geri bildirim formları', 'formlar', expected);
  });

  it('destekte sekme değişince seçili şube korunur ve işletmenin kayıtlı şubesi değişmez', async () => {
    writeSharedBranch(ACCOUNT_ID, BRANCH_ID);
    sessionStorage.setItem(VIEW_KEY, JSON.stringify({
      token: 'view', accountId: ACCOUNT_ID, accountName: 'Örnek', expiresAt: new Date(Date.now() + 60_000).toISOString(), sessionId: 'v',
    }));
    try {
      const { api } = open(QR);
      await userEvent.click(await picker());
      await userEvent.click(screen.getByRole('option', { name: /Bahçe/ }));
      await waitFor(() => expect(callsTo(api, SECOND).length).toBeGreaterThan(0));
      await goTo(api, 'Kanal fiyatları', 'fiyatlar', { search: '?sube=' + SECOND, id: SECOND, other: BRANCH_ID });
      expect(readSharedBranch(ACCOUNT_ID)).toBe(BRANCH_ID);
    } finally {
      sessionStorage.removeItem(VIEW_KEY);
    }
  });

  it('menüden girilince geri tuşu seçicide değiştirilen şubeyi eskisine döndürmez', async () => {
    writeSharedBranch(ACCOUNT_ID, BRANCH_ID);
    const { api } = open(PAGE + 'menu');
    expect(await picker()).toHaveTextContent('Merkez');
    const first = { search: '', id: BRANCH_ID, other: SECOND };
    await goTo(api, 'Kanal fiyatları', 'fiyatlar', first);
    await goTo(api, 'Geçmiş siparişler', 'gecmis', first);
    await userEvent.click(await picker());
    await userEvent.click(screen.getByRole('option', { name: /Bahçe/ }));
    await waitFor(() => expect(callsTo(api, SECOND).length).toBeGreaterThan(0));
    const before = api.calls.length;
    await userEvent.click(screen.getByTestId('location'));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent(PAGE + 'fiyatlar'));
    expect(await picker()).toHaveTextContent('Bahçe');
    const fresh = { get calls() { return api.calls.slice(before); } };
    await waitFor(() => expect(callsTo(fresh, SECOND).length).toBeGreaterThan(0));
    expect(callsTo(fresh, BRANCH_ID)).toEqual([]);
  });

  it.each(['?sube=', '?sube=bozuk', '?sube=' + LOST])('bozuk bağlantı (%s) ilk şubeyi değil hatırlanan şubeyi açar', async search => {
    writeSharedBranch(ACCOUNT_ID, SECOND);
    const { api } = open(QR + search);
    expect(await picker()).toHaveTextContent('Bahçe');
    await waitFor(() => expect(callsTo(api, SECOND).length).toBeGreaterThan(0));
    expect(callsTo(api, BRANCH_ID)).toEqual([]);
  });
});

describe('Terminaller sayfasında geçersiz rehber bağlantısı', () => {
  it('şube seçilmeden terminal ve ayar istemez', async () => {
    writeSharedBranch(ACCOUNT_ID, BRANCH_ID);
    const { api } = open('/panel/satis-ekrani/terminaller' + link(LOST, BUSINESS_ID));
    expect(await screen.findByText('Şube bilgileri doğrulanamadı. Bağlantıyı ve yetkinizi kontrol edin.')).toBeInTheDocument();
    expect(api.calls.filter(c => /^\/pos\/(terminals|settings)/.test(c.path))).toEqual([]);
  });
});

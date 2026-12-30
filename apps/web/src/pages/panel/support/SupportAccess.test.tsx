import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ACCOUNT_ID, accountSummary, ownerAccess, reply, type Route, signedInRoutes, staffAccess, user } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';
import { PLATFORM_SESSION_KEY } from '../../platform/platformApi';

const expiresAt = new Date(Date.now() + 600_000).toISOString();
const code = 'ABCD2345EFGH';
const issued = { id: '1', expiresAt, minutes: 30, code };
const empty = { pending: null, sessions: [] };
const url = '/support/access';
const ownerPanel = (routes: Record<string, Route>, owner = true) => {
  const access = owner ? ownerAccess() : staffAccess();
  access.permissions.SUPPORT_CREATE = 'ACCOUNT';
  if (!owner) access.permissions.MEMBER_VIEW = 'BRANCH';
  return renderApp('/panel/destek', { token: 'tok', accountId: ACCOUNT_ID, routes: {
    ...signedInRoutes(access), 'GET /support/tickets': { items: [], seesAll: owner }, ['GET ' + url]: empty, ...routes,
  } });
};
afterEach(() => { sessionStorage.clear(); vi.restoreAllMocks(); });

it('hesap sahibi süreyi seçip izin vermeden kod oluşmaz, tek kullanımlık kod iptal edilebilir', async () => {
  const { api } = ownerPanel({ ['POST ' + url]: issued, ['POST ' + url + '/revoke']: { ok: true } });
  const create = await screen.findByRole('button', { name: 'Destek kodu oluştur' });
  await waitFor(() => expect(create).toBeEnabled());
  fireEvent.click(create);
  const dialog = within(await screen.findByRole('dialog'));
  fireEvent.click(dialog.getByRole('button', { name: '30 dk' }));
  expect(api.find('POST', url)).toHaveLength(0);
  fireEvent.click(dialog.getByText('Onayla ve kod oluştur'));
  expect(await screen.findByText('ABCD 2345 EFGH')).toBeVisible();
  expect(api.find('POST', url)[0].body).toEqual({ minutes: 30 });
  expect(api.find('POST', url)[0].headers['X-Account-Id']).toBe(ACCOUNT_ID);
  expect(JSON.stringify(localStorage) + JSON.stringify(sessionStorage)).not.toContain(code);
  fireEvent.click(await screen.findByRole('button', { name: 'Kodu iptal et' }));
  await screen.findByText(/Destek erişimi kapatıldı/);
  expect(api.find('POST', url + '/revoke')).toHaveLength(1);
  expect(screen.queryByText('ABCD 2345 EFGH')).toBeNull();
});

it('kullanılmış kodu göstermez, bağlı görevli ile nedeni gösterir ve erişimi iptal eder', async () => {
  const { api } = ownerPanel({
    ['GET ' + url]: { pending: null, sessions: [{ id: 's1', staffName: 'Kaya', reason: 'Adisyon ayarları', startedAt: new Date().toISOString(), expiresAt }] },
    ['POST ' + url + '/revoke']: { ok: true },
  });
  await screen.findByText('Kaya');
  expect(screen.getByText('Adisyon ayarları')).toBeVisible();
  expect(screen.queryByText('Destek kodu oluştur')).toBeNull();
  fireEvent.click(screen.getByText('Erişimi sonlandır'));
  await screen.findByText(/Destek erişimi kapatıldı/);
  expect(screen.queryByText('Kaya')).toBeNull();
  expect(api.find('POST', url + '/revoke')).toHaveLength(1);
});

it('başka sekmedeki kodu göstermez ve başarısız iptal sonrasında erişimi kapalı göstermez', async () => {
  ownerPanel({
    ['GET ' + url]: { pending: issued, sessions: [] },
    ['POST ' + url + '/revoke']: reply(503, { message: 'İptal edilemedi' }),
  });
  await screen.findByText(/Kod güvenlik için tekrar gösterilmez/);
  expect(screen.queryByText('ABCD 2345 EFGH')).toBeNull();
  fireEvent.click(screen.getByText('Kodu iptal et'));
  await screen.findByText('İptal edilemedi');
  expect(screen.queryByText(/Destek erişimi kapatıldı/)).toBeNull();
});

it('hesap sahibi olmayan personel talep açabilir ama kod veremez', async () => {
  const { api } = ownerPanel({}, false);
  await screen.findByText('Yeni destek talebi');
  expect(screen.queryByText('Destek kodu oluştur')).toBeNull();
  expect(api.find('GET', url)).toHaveLength(0);
});

it('açılır pencere engellendiğinde kod harcamaz, destek kaydında yanlış hesabın kodunu açmaz', async () => {
  const open = vi.spyOn(window, 'open').mockReturnValue(null);
  sessionStorage.setItem(PLATFORM_SESSION_KEY, JSON.stringify({ token: 'psess', expiresAt }));
  const { api } = renderApp('/yonetim/destek/abc', { token: 'tok', routes: {
    'GET /me': { user, accounts: [accountSummary(ownerAccess())] },
    'GET /platform/me': { isPlatformAdmin: true, role: 'SUPPORT', twoFactorEnabled: true, sessionMinutes: 120 },
    'GET /platform/support/tickets/abc': {
      id: 'abc', number: 22, subject: 'Yazıcı', status: 'OPEN', category: 'TECHNICAL', categoryLabel: 'Teknik',
      createdByName: 'Test', createdAt: expiresAt, messages: [], context: null, account: { id: ACCOUNT_ID, name: 'Beta' },
    },
    'POST /platform/support/access': { viewToken: 'wrong', accountId: 'other', accountName: 'other', viewSessionId: 'x', expiresAt },
  } });
  fireEvent.click(await screen.findByText('Destek koduyla bağlan'));
  const dialog = within(await screen.findByRole('dialog'));
  fireEvent.change(dialog.getByLabelText('Destek kodu'), { target: { value: code } });
  fireEvent.click(dialog.getByText('Paneli görüntüle'));
  await dialog.findByText(/Yeni sekme engellendi/);
  expect(api.find('POST', '/platform/support/access')).toHaveLength(0);
  const tab = { document: { body: {} }, sessionStorage: { clear: vi.fn(), setItem: vi.fn() }, close: vi.fn() };
  open.mockReturnValue(tab as unknown as Window);
  fireEvent.click(dialog.getByText('Paneli görüntüle'));
  await dialog.findByText(/Kod kullanıldı ancak panel açılamadı/);
  expect(api.find('POST', '/platform/support/access')[0].body).toEqual({ expectedAccountId: ACCOUNT_ID, reason: 'Destek talebi #22', code });
  expect(tab.sessionStorage.setItem).not.toHaveBeenCalled();
  expect(tab.close).toHaveBeenCalled();
});

it('60 dakika seçilir; bağlanan görevli 8 saniyelik yenilemeyle kendiliğinden görünür', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    let connected = false;
    const pending = { id: '1', expiresAt, minutes: 60 };
    const session = { id: 's1', staffName: 'Kaya', reason: 'Yazıcı ayarı', startedAt: new Date().toISOString(), expiresAt };
    let issuedCode = false;
    const { api } = ownerPanel({
      ['GET ' + url]: () => connected ? { pending: null, sessions: [session] } : issuedCode ? { pending, sessions: [] } : empty,
      ['POST ' + url]: () => { issuedCode = true; return { ...pending, code }; },
    });
    const create = await screen.findByRole('button', { name: 'Destek kodu oluştur' });
    await waitFor(() => expect(create).toBeEnabled());
    fireEvent.click(create);
    const dialog = within(await screen.findByRole('dialog'));
    fireEvent.click(dialog.getByRole('button', { name: '60 dk' }));
    fireEvent.click(dialog.getByText('Onayla ve kod oluştur'));
    await screen.findByText('ABCD 2345 EFGH');
    expect(api.find('POST', url)[0].body).toEqual({ minutes: 60 });
    expect(screen.getByText(/Bağlantı süresi 60 dakika/)).toBeVisible();
    connected = true;
    await act(() => vi.advanceTimersByTimeAsync(8_500));
    expect(screen.getByText('Kaya')).toBeVisible();
    expect(screen.getByText('Yazıcı ayarı')).toBeVisible();
    expect(screen.queryByText('ABCD 2345 EFGH')).toBeNull();
  } finally {
    vi.useRealTimers();
  }
});

it('başka panel sayfasında görevlinin baktığı şeritte yazar, "Yönet" destek sayfasını açar', async () => {
  renderApp('/panel/kisiler', { token: 'tok', accountId: ACCOUNT_ID, routes: {
    ...signedInRoutes(ownerAccess()),
    ['GET ' + url]: { pending: null, sessions: [{ id: 's1', staffName: 'Kaya', reason: 'Adisyon ayarları', startedAt: new Date().toISOString(), expiresAt }] },
  } });
  const text = await screen.findByText('Kaya panelinizi görüntülüyor.');
  expect(within(text.closest<HTMLElement>('[role=status]')!).getByRole('link', { name: 'Yönet' })).toHaveAttribute('href', '/panel/destek');
});

it('birden çok işletmede sahip izni tek işletmeyle sınırlar; kod ve bağlantı hangi işletme olduğunu söyler', async () => {
  const businesses = [{ id: 'b1', name: 'Fırın' }, { id: 'b2', name: 'Kafe' }];
  const { api } = ownerPanel({
    ['GET ' + url]: { ...empty, businesses },
    ['POST ' + url]: { ...issued, businessId: 'b2', businessName: 'Kafe' },
  });
  const create = await screen.findByRole('button', { name: 'Destek kodu oluştur' });
  await waitFor(() => expect(create).toBeEnabled());
  fireEvent.click(create);
  const dialog = within(await screen.findByRole('dialog'));
  expect(dialog.getByText(/hesabınızın tüm şubelerini/)).toBeVisible();
  fireEvent.mouseDown(dialog.getByRole('combobox', { name: 'Görebileceği yer' }));
  fireEvent.click(await screen.findByRole('option', { name: 'Kafe' }));
  expect(dialog.queryByText(/hesabınızın tüm şubelerini/)).toBeNull();
  expect(dialog.getByText(/yalnız bu işletmenin şubelerini/)).toBeVisible();
  fireEvent.click(dialog.getByText('Onayla ve kod oluştur'));
  await screen.findByText('ABCD 2345 EFGH');
  expect(api.find('POST', url)[0].body).toEqual({ minutes: 15, businessId: 'b2' });
  expect(screen.getByText('Görebileceği yer: Kafe')).toBeVisible();
});

it('birden çok işletmede seçim yapılmazsa izin bütün hesabı kapsar, istek değişmez', async () => {
  const { api } = ownerPanel({
    ['GET ' + url]: { pending: null, sessions: [], businesses: [{ id: 'b1', name: 'Fırın' }, { id: 'b2', name: 'Kafe' }] },
    ['POST ' + url]: issued,
  });
  const create = await screen.findByRole('button', { name: 'Destek kodu oluştur' });
  await waitFor(() => expect(create).toBeEnabled());
  fireEvent.click(create);
  fireEvent.click(within(await screen.findByRole('dialog')).getByText('Onayla ve kod oluştur'));
  await screen.findByText('ABCD 2345 EFGH');
  expect(api.find('POST', url)[0].body).toEqual({ minutes: 15 });
  expect(screen.queryByText(/Görebileceği yer/)).toBeNull();
});

it('bağlı görevlinin hangi işletmeyle sınırlı olduğu yazar', async () => {
  ownerPanel({ ['GET ' + url]: { pending: null, sessions: [{ id: 's1', staffName: 'Kaya', reason: 'Adisyon', startedAt: new Date().toISOString(), expiresAt, businessId: 'b2', businessName: 'Kafe' }] } });
  await screen.findByText('Kaya');
  expect(screen.getByText('Görebileceği yer: Kafe')).toBeVisible();
});

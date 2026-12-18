import { fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { accountSummary, ownerAccess, reply, type Route, user } from '../../test/fakeApi';
import { renderApp } from '../../test/render';
import { PLATFORM_SESSION_KEY, type PlatformRole } from './platformApi';

const current = {
  revision: 8, updatedAt: null, appName: 'İşletme', issuer: 'Firma', sessionMinutes: 120,
  apiPerMinute: 300, supportFileMb: 10, slideVideoMb: 25,
};
function show(role: PlatformRole, put: Route = { ...current, revision: 9, supportFileMb: 3 }) {
  return renderApp('/yonetim/ayarlar', { token: 'tok', routes: {
    'GET /me': { user, accounts: [accountSummary(ownerAccess())] },
    'GET /platform/me': { isPlatformAdmin: true, role, twoFactorEnabled: true, sessionMinutes: 120 },
    'GET /platform/settings': current,
    'PUT /platform/settings': put,
  } }).api;
}
beforeEach(() => sessionStorage.setItem(PLATFORM_SESSION_KEY, JSON.stringify({
  token: 'test-session', expiresAt: new Date(Date.now() + 60000).toISOString(),
})));
afterEach(() => sessionStorage.clear());

it.each(['SUPPORT', 'OPERATIONS'] as const)('%s rolü platform ayarlarını okuyamaz', async role => {
  const api = show(role);
  await screen.findByText('Bu sayfa için yetkiniz yok.');
  expect(api.find('GET', '/platform/settings')).toHaveLength(0);
});

it('ayar dizininde Türkçe arar ve ilgili yönetim sayfasına yönlendirir', async () => {
  show('ADMIN');
  const links = within(await screen.findByRole('region', { name: 'Ayar dizini' }));
  expect(links.getAllByRole('link').map(a => a.getAttribute('href'))).toEqual(
    ['market', 'iletisim', 'yapay-zeka', 'guncellemeler', 'ekip', 'hesaplar', 'tanilama', 'kayit'].map(path => '/yonetim/' + path),
  );
  fireEvent.change(links.getByLabelText('Ayarlarda ara'), { target: { value: 'GONDERICI' } });
  expect(links.getByRole('link')).toHaveAttribute('href', '/yonetim/iletisim');
});

async function prepare() {
  const field = await screen.findByLabelText('Destek dosyası');
  fireEvent.change(field, { target: { value: '3' } });
  fireEvent.click(screen.getByText('Değişiklikleri incele'));
  const dialog = within(await screen.findByRole('dialog'));
  expect(dialog.getByText('10 MB → 3 MB')).toBeVisible();
  const submit = dialog.getByText('Ayarları uygula');
  expect(submit).toBeDisabled();
  fireEvent.change(dialog.getByLabelText('Değişiklik gerekçesi'), { target: { value: '  Destek dosya sınırı  ' } });
  return submit;
}

it('sınırları uygular, gerekçe ve onaydan sonra yönetici oturumuyla sürümü iletir', async () => {
  const api = show('ADMIN');
  const button = await screen.findByText('Değişiklikleri incele');
  expect(button).toBeDisabled();
  for (const [name, bad, good] of [
    ['Destek dosyası', '11', '10'], ['Dış API istekleri', '0', '300'], ['Müşteri ekranı videosu', '1.5', '25'],
    ['Yönetici oturumu', '721', '120'], ['Doğrulayıcıda görünen ad', 'Test:ad', 'Firma'],
  ]) {
    const field = screen.getByLabelText(name);
    fireEvent.change(field, { target: { value: bad } });
    expect(field).toHaveAttribute('aria-invalid', 'true');
    expect(button).toBeDisabled();
    fireEvent.change(field, { target: { value: good } });
  }
  const submit = await prepare();
  expect(api.find('PUT', '/platform/settings')).toHaveLength(0);
  fireEvent.click(submit);
  await screen.findByText('Platform ayarları güncellendi.');
  const req = api.find('PUT', '/platform/settings')[0];
  expect(req.headers['X-Platform-Session']).toBe('test-session');
  expect(req.headers['X-Account-Id']).toBeUndefined();
  expect(req.body).toEqual({
    revision: 8, appName: 'İşletme', issuer: 'Firma', sessionMinutes: 120,
    apiPerMinute: 300, supportFileMb: 3, slideVideoMb: 25, reason: 'Destek dosya sınırı',
  });
});

it('ayarlar değişmişse taslağı saklar ve yayımlanmış kaydın üzerine yazmaz', async () => {
  const api = show('ADMIN', reply(409, { message: 'Sürüm değişti.' }));
  fireEvent.click(await prepare());
  await screen.findByText(/Taslağınız korundu/);
  expect(screen.getByLabelText('Destek dosyası')).toHaveValue('3');
  expect(screen.getByText('Değişiklikleri incele')).toBeDisabled();
  expect(api.find('PUT', '/platform/settings')).toHaveLength(1);
});

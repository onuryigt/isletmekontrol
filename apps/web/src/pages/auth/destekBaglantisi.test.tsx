import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';

import { moduleTarget } from '../../lib/staffSite';
import { accountSummary, ownerAccess, signedInRoutes, user } from '../../test/fakeApi';
import { renderApp } from '../../test/render';

const path = '/panel/destek/aaaaaaaa-0000-4000-8000-000000000009';

function signIn(extra: ReturnType<typeof accountSummary>[] = []) {
  const access = ownerAccess();
  access.permissions.SUPPORT_CREATE = 'ACCOUNT';
  const accounts = [accountSummary(access), ...extra];
  return { open: async (at: string) => {
    renderApp(at, { routes: { ...signedInRoutes(access), 'GET /me': { user, accounts }, 'POST /auth/login': { accessToken: 'tok', user, accounts } } });
    await userEvent.type(await screen.findByLabelText(/E-posta/), user.email);
    await userEvent.type(screen.getByLabelText(/Parola/), 'gizli-parola');
    await userEvent.click(screen.getByRole('button', { name: 'Giriş yap' }));
  } };
}

it('yanıt e-postasındaki talep bağlantısı girişten sonra talebi açar', async () => {
  await signIn().open(path);
  await screen.findByRole('button', { name: 'Menüyü aç' });
  expect(screen.getByTestId('location')).toHaveTextContent(path);
});

it('birden çok hesapta talep, hesap seçildikten sonra açılır', async () => {
  const first = accountSummary(ownerAccess());
  await signIn([{ ...first, id: 'other', name: 'İkinci Hesap' }]).open(path);
  await screen.findByText('İkinci Hesap');
  await userEvent.click(screen.getByText(first.name));
  await screen.findByRole('button', { name: 'Menüyü aç' });
  expect(screen.getByTestId('location')).toHaveTextContent(path);
});

it('talep adresine eklenen sorgu girişten sonra taşınmaz', async () => {
  await signIn().open(path + '?next=https://example.com');
  await screen.findByRole('button', { name: 'Menüyü aç' });
  expect(screen.getByTestId('location')).toHaveTextContent(new RegExp('^' + path + '$'));
});

it('girişten sonra dönüş yalnız bilinen panel adreslerine olur', () => {
  expect(moduleTarget(path)).toBe(path);
  const id = path.slice('/panel/destek/'.length);
  for (const bad of [
    'https://example.com' + path, 'https:' + path, '//example.com' + path, '/' + path, '\\\\example.com' + path, '/\\example.com' + path,
    '%2F%2Fexample.com' + path, '/%2Fexample.com' + path, '/%5Cexample.com', 'javascript:alert(1)//' + path, ' ' + path, '\t' + path, path + '\n', path + ' ',
    path + '/', path + '/..', path + '/../../../davet', path + '%2F..', path + '?next=//example.com', path + '#ek', '/panel/destek//' + id, '/panel/destek/%2F%2Fexample.com', '/panel/destek/../abonelik', '/panel\\destek\\' + id,
    '/panel/destek/' + id + id, '/panel/destek/yeni',
    '/cikis', '/logout', '/davet', '/davet#jeton', '/goruntule', '/baglan/yapay-zeka', '/sifre-yenile', '/eposta-degistir', '/yonetim', '/yonetim/destek/' + id, '/giris',
    null, undefined, {}, [path],
  ]) expect(moduleTarget(bad), String(bad)).toBeNull();
});

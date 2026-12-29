/** Girişten sonra açılmak istenen panel ve personel sayfasına dönüş. */
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';

import { returnTarget } from '../../lib/staffSite';
import { accountSummary, ACCOUNT_ID, ownerAccess, reply, signedInRoutes, user } from '../../test/fakeApi';
import { renderApp } from '../../test/render';

const PAGE = '/panel/duyurular';
const access = ownerAccess();
const accounts = [accountSummary(access)];
const signIn = async () => {
  await userEvent.type(await screen.findByLabelText(/E-posta/), user.email);
  await userEvent.type(screen.getByLabelText(/Parola/), 'gizli-parola');
  await userEvent.click(screen.getByRole('button', { name: 'Giriş yap' }));
};
const routes = (list = accounts) => ({ ...signedInRoutes(access), 'GET /me': { user, accounts: list }, 'POST /auth/login': { accessToken: 'yeni', user, accounts: list } });

it('oturumsuz açılan panel bağlantısı girişten sonra aynı sayfayı açar; sorgu taşınmaz', async () => {
  renderApp(PAGE + '?next=//example.com', { routes: routes() });
  await signIn();
  await screen.findByRole('button', { name: 'Menüyü aç' });
  expect(screen.getByTestId('location')).toHaveTextContent(new RegExp('^' + PAGE + '$'));
});

it('birden çok hesapta sayfa, hesap seçilince açılır', async () => {
  renderApp(PAGE, { routes: routes([...accounts, { ...accounts[0], id: 'other', name: 'İkinci Hesap' }]) });
  await signIn();
  await screen.findByText('İkinci Hesap');
  await userEvent.click(screen.getByText(accounts[0].name));
  await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent(new RegExp('^' + PAGE + '$')));
});

it('ertesi gün açılan bağlantıda eski oturum düşünce de aynı sayfaya dönülür', async () => {
  let fresh = false;
  renderApp(PAGE, { token: 'eski', accountId: ACCOUNT_ID, routes: { ...routes(),
    'GET /me': () => (fresh ? { user, accounts } : reply(401, { code: 'SESSION_EXPIRED', message: 'Oturum süresi doldu.' })),
    'POST /auth/login': () => { fresh = true; return { accessToken: 'yeni', user, accounts }; } } });
  await signIn();
  await screen.findByRole('button', { name: 'Menüyü aç' });
  expect(screen.getByTestId('location')).toHaveTextContent(new RegExp('^' + PAGE + '$'));
});

it('kendi isteğiyle çıkan kişinin sayfası sonraki girişte açılmaz', async () => {
  renderApp(PAGE, { token: 'tok', accountId: ACCOUNT_ID, routes: { ...routes(), 'POST /auth/logout': {} } });
  await screen.findByRole('button', { name: 'Menüyü aç' });
  await userEvent.click(screen.getByRole('button', { name: 'Kullanıcı menüsü' }));
  await userEvent.click(await screen.findByRole('menuitem', { name: 'Çıkış yap' }));
  await signIn();
  await screen.findByRole('button', { name: 'Menüyü aç' });
  expect(screen.getByTestId('location')).not.toHaveTextContent(PAGE);
});

it('dönüş yalnız kendi panel ve personel sayfalarına olur', () => {
  for (const ok of [PAGE, '/panel/personel/aaaaaaaa-0000-4000-8000-000000000009', '/m/vardiya/talep']) expect(returnTarget(ok)).toBe(ok);
  for (const bad of [
    'https://example.com/panel/x', '//example.com/panel/x', '/\\example.com', '/panel//example.com', '/panel/%2Fexample.com', '/panel/..', '/panel/../yonetim', '/panel/x/..',
    '/panel/x?next=//example.com', '/panel/x#ek', '/panel/x ', '/panel/x\n', '/panelx', '/panel\\x', '/m/baglan', '/m/baglan/x', '/M/baglan', '/yonetim', '/giris', '/davet', '/satis/masalar', '/panel', '/m',
    null, undefined, {}, [PAGE],
  ]) expect(returnTarget(bad), String(bad)).toBeNull();
});

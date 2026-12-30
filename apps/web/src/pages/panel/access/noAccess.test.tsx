import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { MyAccess } from '../../../api/types';
import { ACCOUNT_ID, ownerAccess, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';
import { deniedOf, pageLabel } from './NoAccess';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };

/** Hesap sahibi olmayan, kişileri göremeyen yönetici. */
function manager(): MyAccess {
  const a = ownerAccess();
  a.role = { ...a.role, isOwner: false, name: 'Şube Müdürü' };
  delete a.permissions.MEMBER_VIEW;
  return a;
}

const explanation = {
  roleName: 'Şube Müdürü',
  reasons: [{ code: 'PERMISSION', text: 'Rolünüz (Şube Müdürü) bu sayfa için gereken "Kişileri gör" iznini içermiyor.' }],
  canRequest: true,
  blockedBy: null,
};

describe('bu sayfayı neden göremiyorum', () => {
  it('yetkisiz sayfada nedeni anlatır ve notla erişim isteği gönderir', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/kisiler/kisi-1', {
      ...signedIn,
      routes: {
        ...signedInRoutes(manager()),
        'POST /notifications/access-explain': explanation,
        'POST /notifications/access-request': { sent: true, reason: null, explanation },
      },
    });
    expect(await screen.findByRole('heading', { name: '"Kişiler" sayfasını açamıyorsunuz' })).toBeInTheDocument();
    // Adres panele döner (eski bağlantı davranışı); kutu panelin başında.
    expect(screen.getByTestId('location').textContent).toBe('/panel');
    expect(await screen.findByText(/"Kişileri gör" iznini içermiyor/)).toBeInTheDocument();
    expect(api.find('POST', '/notifications/access-explain')[0].body).toEqual({ permissions: ['MEMBER_VIEW'], module: null });
    await user.type(screen.getByLabelText('Hesap sahibine not (isteğe bağlı)'), 'Personel dosyalarına bakacağım');
    await user.click(screen.getByRole('button', { name: 'Hesap sahibinden erişim iste' }));
    await waitFor(() => expect(api.find('POST', '/notifications/access-request')).toHaveLength(1));
    expect(api.find('POST', '/notifications/access-request')[0].body).toEqual({
      permissions: ['MEMBER_VIEW'],
      module: null,
      path: '/panel/kisiler/kisi-1',
      label: 'Kişiler',
      note: 'Personel dosyalarına bakacağım',
    });
    expect(await screen.findByText(/İsteğiniz hesap sahibine bildirim olarak gitti/)).toBeInTheDocument();
  });

  it('başka işletmede de kaydı varsa oraya geçmeyi önerir; tek işletmede çıkmaz', async () => {
    const user = userEvent.setup();
    const routes = { ...signedInRoutes(manager()), 'POST /notifications/access-explain': explanation };
    const one = renderApp('/panel/kisiler/kisi-1', { ...signedIn, routes });
    await screen.findByText(/"Kişileri gör" iznini içermiyor/);
    expect(screen.queryByText('Yanlış işletmede olabilirsiniz')).not.toBeInTheDocument();
    one.unmount();
    const mine = { ...manager().account, role: manager().role };
    renderApp('/panel/kisiler/kisi-1', {
      ...signedIn,
      routes: { ...routes, 'GET /me': { user: { id: 'u1', email: 'a@b.co', fullName: 'Ayşe', phone: null }, accounts: [mine, { ...mine, id: 'acc-iki', name: 'Moda Kafe' }] } },
    });
    expect(await screen.findByText('Yanlış işletmede olabilirsiniz')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Moda Kafe' }));
    await waitFor(() => expect(localStorage.getItem('ik.account')).toBe('acc-iki'));
  });

  it('çok işletmesi olan kişi geçeceği işletmeyi arar', async () => {
    const user = userEvent.setup();
    const mine = { ...manager().account, role: manager().role };
    const names = ['Moda', 'Bebek', 'Etiler', 'Levent', 'Suadiye', 'Şişli İncirli'];
    renderApp('/panel/kisiler/kisi-1', {
      ...signedIn,
      routes: { ...signedInRoutes(manager()), 'POST /notifications/access-explain': explanation, 'GET /me': { user: { id: 'u1', email: 'a@b.co', fullName: 'Ayşe', phone: null }, accounts: [mine, ...names.map((name, i) => ({ ...mine, id: `acc-${i}`, name }))] } },
    });
    const box = await screen.findByRole('searchbox', { name: 'İşletme ara' });
    expect(screen.queryByRole('button', { name: 'Şişli İncirli' })).toBeNull();
    await user.type(box, 'zzz');
    expect(screen.getByText('Bu ada uyan işletme yok.')).toBeInTheDocument();
    await user.clear(box);
    await user.type(box, 'incir');
    await user.click(screen.getByRole('button', { name: 'Şişli İncirli' }));
    await waitFor(() => expect(localStorage.getItem('ik.account')).toBe('acc-5'));
  });

  it('24 saat içinde tekrar istenmişse bunu söyler', async () => {
    const user = userEvent.setup();
    renderApp('/panel/kisiler/kisi-1', {
      ...signedIn,
      routes: {
        ...signedInRoutes(manager()),
        'POST /notifications/access-explain': explanation,
        'POST /notifications/access-request': { sent: false, reason: 'RECENT', explanation },
      },
    });
    await user.click(await screen.findByRole('button', { name: 'Hesap sahibinden erişim iste' }));
    expect(await screen.findByText(/son 24 saatte zaten istek gönderdiniz/)).toBeInTheDocument();
  });

  it('yalnız hesap sahibinin sayfasında istek düğmesi yok, nedeni yazar', async () => {
    renderApp('/panel/abonelik', {
      ...signedIn,
      routes: {
        ...signedInRoutes(manager()),
        'POST /notifications/access-explain': {
          roleName: 'Şube Müdürü',
          reasons: [{ code: 'OWNER_ONLY', text: 'Bu sayfayı yalnız hesap sahibi açabilir; abonelik ve ödeme bilgilerini içerir.' }],
          canRequest: false,
          blockedBy: 'OWNER_ONLY',
        },
      },
    });
    expect(await screen.findByText(/yalnız hesap sahibi açabilir/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Hesap sahibinden erişim iste' })).not.toBeInTheDocument();
  });

  it('kapatılınca kutu gider; panele doğrudan gelende kutu yok', async () => {
    const user = userEvent.setup();
    renderApp('/panel/kisiler/kisi-1', { ...signedIn, routes: { ...signedInRoutes(manager()), 'POST /notifications/access-explain': explanation } });
    await user.click(await screen.findByRole('button', { name: 'Açıklamayı kapat' }));
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Bu sayfayı neden göremiyorum?' })).toBeNull());
  });

  it('adres durumundan yalnız panel içi geçerli bilgi okunur', () => {
    expect(deniedOf({ denied: { from: '/panel/kisiler', need: { permissions: ['MEMBER_VIEW'] } } })?.from).toBe('/panel/kisiler');
    expect(deniedOf({ denied: { from: 'https://kotu.example', need: { permissions: [] } } })).toBeNull();
    expect(deniedOf(null)).toBeNull();
  });

  it('sayfa adı menüdeki en uzun eşleşmeden gelir', () => {
    expect(pageLabel('/panel/kisiler/abc')).toBe('Kişiler');
    expect(pageLabel('/panel/bilinmeyen-yer')).toBe('/panel/bilinmeyen-yer');
    expect(pageLabel('/panel')).toBe('Genel bakış');
  });
});

import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { BRAND } from '../../config';
import { COLOR_PREF_KEY } from '../../lib/colorMode';
import { accountSummary, ACCOUNT_ID, ownerAccess, reply, signedInRoutes, staffAccess, user } from '../../test/fakeApi';
import { renderApp } from '../../test/render';
import { readInviteToken } from './AcceptInvitePage';
import { validateSignup } from './SignupPage';
import { PROVINCES } from '../../lib/provinces';

async function login(email = 'ayse@ornek.com', password = 'gizli-parola') {
  await userEvent.type(screen.getByLabelText(/E-posta/), email);
  await userEvent.type(screen.getByLabelText(/Parola/), password);
  await userEvent.click(screen.getByRole('button', { name: 'Giriş yap' }));
}

describe('giriş', () => {
  it('marka bağlantısı ve görünüm seçimi giriş bilgilerini kaybetmeden kullanılabilir', async () => {
    renderApp('/giris', { routes: {} });
    const email = await screen.findByLabelText(/E-posta/);
    expect(screen.getByRole('main')).toContainElement(email);
    expect(screen.getByRole('link', { name: `${BRAND} ana sayfa` })).toHaveAttribute('href', '/');
    await userEvent.type(email, 'ayse@ornek.com');
    await userEvent.click(screen.getByRole('button', { name: /Görünüm/ }));
    await userEvent.click(screen.getByRole('menuitemradio', { name: 'Koyu' }));
    expect(localStorage.getItem(COLOR_PREF_KEY)).toBe('dark');
    expect(email).toHaveValue('ayse@ornek.com');
    expect(screen.getByRole('button', { name: 'Giriş yap' })).toBeDisabled();
  });

  it('oturum yoksa panel giriş ekranına yönlenir', async () => {
    renderApp('/panel', { routes: {} });
    expect(await screen.findByRole('button', { name: 'Giriş yap' })).toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent('/giris');
  });

  it('hesap sahibi giriş yapınca yönetim paneline gider', async () => {
    const access = ownerAccess();
    const { api } = renderApp('/giris', {
      routes: { ...signedInRoutes(access), 'POST /auth/login': { accessToken: 'tok', user, accounts: [accountSummary(access)] } },
    });
    await login();
    expect(await screen.findByRole('heading', { name: 'Merhaba Ayşe' })).toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent('/panel');
    expect(api.find('POST', '/auth/login')[0].body).toEqual({ email: 'ayse@ornek.com', password: 'gizli-parola' });
    expect(api.find('GET', '/me/access')[0].headers['X-Account-Id']).toBe(ACCOUNT_ID);
    expect(localStorage.getItem('ik.token')).toBe('tok');
  });

  it('personel giriş yapınca mobil görünüme gider', async () => {
    const access = staffAccess();
    renderApp('/giris', {
      routes: { ...signedInRoutes(access), 'POST /auth/login': { accessToken: 'tok', user, accounts: [accountSummary(access)] } },
    });
    await login();
    expect(await screen.findByRole('region', { name: 'Giriş - çıkış' })).toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent('/m');
  });

  it('birden çok hesabı olan kişiye hesap seçtirir', async () => {
    const a = accountSummary(ownerAccess());
    const b = { ...a, id: '99999999-9999-4999-8999-999999999999', name: 'İkinci Hesap' };
    renderApp('/giris', {
      routes: { 'GET /me': { user, accounts: [a, b] }, 'POST /auth/login': { accessToken: 'tok', user, accounts: [a, b] } },
    });
    await login();
    expect(await screen.findByText('İkinci Hesap')).toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent('/hesaplar');
  });

  it('destek talebi bağlantısıyla gelen kişi girişten sonra aynı sayfaya döner', async () => {
    const access = ownerAccess();
    access.permissions.SUPPORT_CREATE = 'ACCOUNT';
    renderApp('/panel/destek', {
      routes: {
        ...signedInRoutes(access),
        'GET /support/tickets': { items: [], seesAll: true },
        'POST /auth/login': { accessToken: 'tok', user, accounts: [accountSummary(access)] },
      },
    });
    await screen.findByRole('button', { name: 'Giriş yap' });
    expect(screen.getByTestId('location')).toHaveTextContent('/giris');
    await login();
    expect(await screen.findByRole('button', { name: 'Yeni destek talebi' })).toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent('/panel/destek');
  });

  it('hatalı parolada mesaj gösterir', async () => {
    renderApp('/giris', { routes: { 'POST /auth/login': reply(401, { message: 'E-posta veya parola hatalı.' }) } });
    await login();
    expect(await screen.findByText('E-posta veya parola hatalı.')).toBeInTheDocument();
  });
});

describe('kayıt', () => {
  it('formu doğrular', () => {
    const ok = { fullName: 'Ayşe Yılmaz', email: 'a@b.co', password: '12345678', businessName: 'Kafe', phone: '0532 123 45 67' };
    expect(validateSignup(ok)).toEqual({});
    expect(Object.keys(validateSignup({ ...ok, email: 'yok', password: '123', phone: 'abc' })).sort()).toEqual(['email', 'password', 'phone']);
    expect(validateSignup({ ...ok, phone: ' ' })).toEqual({ phone: 'Telefon numaranızı yazın.' });
  });

  it.each([[['marketingEmails', 'source'], true], [undefined, false]])('tanıtım izni boş gelir ve kampanya adı eklenir; sunucu desteklemiyorsa (%s) ikisi de gönderilmez', async (accepts, sent) => {
    const { api } = renderApp('/kayit?utm_source=google&utm_campaign=yeni-yil&gclid=abc', { routes: { 'GET /auth/signup/form': { formToken: 'f', accepts }, 'POST /auth/signup': reply(400, { message: 'Dur' }) } });
    for (const [label, text] of [['Ad soyad', 'Ayşe Yılmaz'], [/^E-posta/, 'ayse@ornek.com'], [/^Parola/, 'gizli-parola'], [/^Cep telefonu/, '0532 123 45 67'], ['İşletme adı', 'Yılmaz Kafe']] as const) await userEvent.type(screen.getByLabelText(text === 'ayse@ornek.com' ? /^E-posta$/ : label), text);
    await userEvent.click(screen.getByRole('checkbox', { name: /Kullanım koşullarını/ }));
    await userEvent.click(screen.getByRole('checkbox', { name: /KVKK aydınlatma metnini/ }));
    const box = screen.queryByRole('checkbox', { name: /kampanya e-postası almak istiyorum/ });
    expect(!!box).toBe(sent);
    if (box) expect(box).not.toBeChecked();
    const post = async (n: number) => {
      await userEvent.click(screen.getByRole('button', { name: 'Hesabımı oluştur' }));
      await waitFor(() => expect(api.find('POST', '/auth/signup')).toHaveLength(n));
      return api.find('POST', '/auth/signup')[n - 1].body as Record<string, unknown>;
    };
    const body = await post(1);
    if (!sent) { expect(body).not.toHaveProperty('marketingEmails'); expect(body).not.toHaveProperty('source'); return; }
    expect(body).toMatchObject({ marketingEmails: false, source: { source: 'google', campaign: 'yeni-yil' } });
    await screen.findByText('Dur');
    await userEvent.click(box!);
    expect(await post(2)).toMatchObject({ marketingEmails: true });
  });

  it('kayıt olan kişi yönetim paneline düşer', async () => {
    const access = ownerAccess();
    const { api } = renderApp('/kayit', {
      routes: {
        ...signedInRoutes(access),
        'POST /auth/signup': {
          accessToken: 'yeni',
          user,
          account: access.account,
          business: { id: 'b', name: 'Yılmaz Kafe' },
          branch: { id: 's', name: 'Yılmaz Kafe' },
        },
      },
    });
    // Şube adı sorulmaz: tek şube işletmenin adıyla açılır.
    expect(screen.queryByLabelText(/şube adı/i)).not.toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Ad soyad'), 'Ayşe Yılmaz');
    await userEvent.type(screen.getByLabelText(/^E-posta/), 'ayse@ornek.com');
    await userEvent.type(screen.getByLabelText(/^Parola/), 'gizli-parola');
    await userEvent.type(screen.getByLabelText(/^Cep telefonu/), '0532 123 45 67');
    await userEvent.type(screen.getByLabelText('İşletme adı'), 'Yılmaz Kafe');
    // İl listeden, Türkçe harf yazmadan da bulunur.
    expect(PROVINCES).toHaveLength(81);
    await userEvent.type(screen.getByRole('combobox', { name: 'İl (isteğe bağlı)' }), 'sanli');
    await userEvent.click(await screen.findByRole('option', { name: 'Şanlıurfa' }));
    await userEvent.type(screen.getByLabelText('İlçe (isteğe bağlı)'), 'Haliliye');
    await userEvent.click(screen.getByRole('button', { name: 'Hesabımı oluştur' }));
    expect(await screen.findByText('Devam etmek için iki kutuyu da işaretleyin.')).toBeInTheDocument();
    expect(api.find('POST', '/auth/signup')).toHaveLength(0);
    expect(screen.getByRole('link', { name: 'Kullanım koşullarını' })).toHaveAttribute('href', '/kullanim-kosullari');
    expect(screen.getByRole('link', { name: 'KVKK aydınlatma metnini' })).toHaveAttribute('target', '_blank');
    await userEvent.click(screen.getByRole('checkbox', { name: /Kullanım koşullarını/ }));
    await userEvent.click(screen.getByRole('checkbox', { name: /KVKK aydınlatma metnini/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Hesabımı oluştur' }));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/panel'));
    expect(api.find('POST', '/auth/signup')[0].body).toMatchObject({
      fullName: 'Ayşe Yılmaz',
      email: 'ayse@ornek.com',
      phone: '0532 123 45 67',
      businessName: 'Yılmaz Kafe',
      acceptTerms: true,
      acceptPrivacyNotice: true,
    });
    expect(api.find('POST', '/auth/signup')[0].body).toMatchObject({ city: 'Şanlıurfa', district: 'Haliliye' });
    expect(api.find('POST', '/auth/signup')[0].body).not.toHaveProperty('branchName');
  });
});

describe('kayıt: deneme daha önce kullanılmışsa', () => {
  it('hesap denemesiz açılır; panel nedenini ve aboneliğe giden düğmeyi gösterir', async () => {
    const access = ownerAccess();
    access.account = { ...access.account, status: 'READ_ONLY', statusReason: 'TRIAL_NOT_AVAILABLE' };
    renderApp('/kayit', {
      routes: {
        ...signedInRoutes(access),
        'POST /auth/signup': {
          accessToken: 'yeni',
          user,
          account: { ...access.account, status: 'READ_ONLY', statusReason: 'TRIAL_NOT_AVAILABLE', trialAvailable: false },
          business: { id: 'b', name: 'Yılmaz Kafe' },
          branch: { id: 's', name: 'Merkez' },
        },
      },
    });
    await userEvent.type(screen.getByLabelText('Ad soyad'), 'Ayşe Yılmaz');
    await userEvent.type(screen.getByLabelText(/^E-posta/), 'ayse@ornek.com');
    await userEvent.type(screen.getByLabelText(/^Cep telefonu/), '0532 123 45 67');
    await userEvent.type(screen.getByLabelText(/^Parola/), 'gizli-parola');
    await userEvent.type(screen.getByLabelText('İşletme adı'), 'Yılmaz Kafe');
    await userEvent.click(screen.getByRole('checkbox', { name: /Kullanım koşullarını/ }));
    await userEvent.click(screen.getByRole('checkbox', { name: /KVKK aydınlatma metnini/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Hesabımı oluştur' }));
    expect(await screen.findByText(/daha önce ücretsiz deneme kullanıldı/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Aboneliğe git' })).toHaveAttribute('href', '/panel/abonelik');
  });
});

describe('davet', () => {
  it('jetonu bağlantının # kısmından veya ?t= parametresinden okur', () => {
    expect(readInviteToken('#a.b.c', '')).toBe('a.b.c');
    expect(readInviteToken('', '?t=a.b.c')).toBe('a.b.c');
    expect(readInviteToken('', '')).toBe('');
  });

  it('yeni kişi adını ve parolasını yazıp ekibe katılır', async () => {
    const access = staffAccess();
    const token = `${ACCOUNT_ID}.inv.secret`;
    const { api } = renderApp(`/davet#${token}`, {
      routes: {
        ...signedInRoutes(access),
        'POST /invitations/preview': { accountName: 'Yılmaz Gıda', email: 'mehmet@ornek.com', roleName: 'Personel', expiresAt: '2026-12-18T00:00:00Z', hasUser: false },
        'POST /invitations/accept': { accessToken: 'davetli', accountId: ACCOUNT_ID },
      },
    });
    expect(await screen.findByText(/Yılmaz Gıda/)).toBeInTheDocument();
    expect(api.find('POST', '/invitations/preview')[0].body.token).toBe(token);
    await userEvent.type(screen.getByLabelText('Ad soyad'), 'Mehmet Kaya');
    await userEvent.type(screen.getByLabelText('Parola belirleyin'), 'parola-123');
    expect(screen.getByRole('button', { name: 'Katıl' })).toBeDisabled();
    await userEvent.click(screen.getByRole('checkbox', { name: /Kullanım koşullarını/ }));
    await userEvent.click(screen.getByRole('checkbox', { name: /KVKK aydınlatma metnini/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Katıl' }));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/m'));
    expect(api.find('POST', '/invitations/accept')[0].body).toMatchObject({ token, fullName: 'Mehmet Kaya', password: 'parola-123', acceptTerms: true, acceptPrivacyNotice: true });
  });
});

describe('davet: hesabı olan kişi ve kullanılamayan bağlantı', () => {
  const token = `${ACCOUNT_ID}.inv.secret`;
  const preview = { accountName: 'Yılmaz Gıda', email: user.email, roleName: 'Personel', expiresAt: '2026-12-30T00:00:00Z', hasUser: true };

  it('hesabı olan kişi parolasıyla girip daveti kabul eder ve o hesaba geçer', async () => {
    const access = staffAccess();
    const other = { ...accountSummary(ownerAccess()), id: '99999999-9999-4999-8999-999999999999', name: 'Eski İşyeri' };
    let joined = false;
    const { api } = renderApp(`/davet#${token}`, {
      routes: {
        ...signedInRoutes(access),
        'GET /me': () => ({ user, accounts: joined ? [other, accountSummary(access)] : [other] }),
        'POST /invitations/preview': preview,
        'POST /auth/login': { accessToken: 'tok', user, accounts: [other] },
        'POST /invitations/accept': () => { joined = true; return { accountId: ACCOUNT_ID }; },
      },
    });
    expect(await screen.findByRole('heading', { name: 'Giriş yapıp katılın' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Ad soyad')).not.toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Parola'), 'gizli-parola');
    await userEvent.click(screen.getByRole('button', { name: 'Giriş yap' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Daveti kabul et' }));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/m'));
    expect(api.find('POST', '/auth/login')[0].body).toEqual({ email: user.email, password: 'gizli-parola' });
    const accept = api.find('POST', '/invitations/accept');
    expect(accept).toHaveLength(1);
    expect(accept[0].body).toEqual({ token });
    expect(accept[0].headers.Authorization).toBe('Bearer tok');
    expect(localStorage.getItem('ik.account')).toBe(ACCOUNT_ID);
  });

  it('yönetici rolüyle davet edilen kişi panele girer', async () => {
    const access = ownerAccess();
    renderApp(`/davet#${token}`, { token: 'tok', routes: { ...signedInRoutes(access), 'POST /invitations/preview': { ...preview, roleName: 'Şube Müdürü' }, 'POST /invitations/accept': { accountId: ACCOUNT_ID } } });
    await userEvent.click(await screen.findByRole('button', { name: 'Daveti kabul et' }));
    expect(await screen.findByRole('heading', { name: 'Merhaba Ayşe' })).toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent(/^\/panel$/);
  });

  it('başka hesapla girilmişse söyler, kabul ettirmez; çıkış yapınca davet açık kalır', async () => {
    const { api } = renderApp(`/davet#${token}`, {
      token: 'tok',
      routes: { ...signedInRoutes(ownerAccess()), 'POST /invitations/preview': { ...preview, email: 'mehmet@ornek.com', hasUser: false }, 'POST /auth/logout': {} },
    });
    expect(await screen.findByText('Şu an ayse@ornek.com ile giriş yaptınız. Bu davet başka bir e-posta adresine gönderildi.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Daveti kabul et' })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Çıkış yap ve devam et' }));
    expect(await screen.findByRole('heading', { name: 'Ekibe katılın' })).toBeInTheDocument();
    expect(localStorage.getItem('ik.token')).toBeNull();
    expect(api.find('POST', '/invitations/accept')).toHaveLength(0);
  });

  it.each([
    ['geçersiz ya da süresi dolmuş', `/davet#${token}`, 'Davet geçersiz', /bulunamadı, kullanılmış ya da süresi dolmuş/],
    ['eksik', '/davet', 'Davet bağlantısı eksik', /Bağlantının tamamını açtığınızdan emin olun/],
  ])('%s bağlantıda ne yapılacağını söyler, form göstermez', async (_, path, title, text) => {
    renderApp(path, { routes: { 'POST /invitations/preview': reply(404, { message: 'Davet bulunamadı veya süresi doldu.' }) } });
    expect(await screen.findByRole('heading', { name: title })).toBeInTheDocument();
    expect(screen.getByText(text)).toHaveTextContent('yeni bir bağlantı isteyin');
    expect(document.querySelector('form')).toBeNull();
  });
});

describe('işletmesi olmayan kişi', () => {
  it('hesap seçiminden çıkış yapar', async () => {
    const { api } = renderApp('/hesaplar', { token: 'tok', routes: { 'GET /me': { user, accounts: [] }, 'POST /auth/logout': {} } });
    expect(await screen.findByText('Henüz bir hesaba üye değilsiniz')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Yeni hesap aç' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Çıkış yap' }));
    expect(await screen.findByRole('button', { name: 'Giriş yap' })).toBeInTheDocument();
    expect(api.find('POST', '/auth/logout')[0].headers.Authorization).toBe('Bearer tok');
    expect(localStorage.getItem('ik.token')).toBeNull();
  });
});

describe('yasal metinler', () => {
  it('kullanım koşulları oturum açmadan okunur ve taslak olduğu yazar', async () => {
    renderApp('/kullanim-kosullari', { routes: {} });
    expect(await screen.findByRole('heading', { name: 'Kullanım Koşulları' })).toBeInTheDocument();
    expect(screen.getByText(/TASLAK\./)).toBeInTheDocument();
    expect(screen.getByText(/avukat incelemesinden geçmedi/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'KVKK Aydınlatma Metni' })).toHaveAttribute('href', '/kvkk');
  });

  it('KVKK aydınlatma metni hakları ve başvuru yolunu içerir', async () => {
    renderApp('/kvkk', { routes: {} });
    expect(await screen.findByRole('heading', { name: 'KVKK Aydınlatma Metni' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '8. Haklarınız' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '9. Başvuru' })).toBeInTheDocument();
    expect(screen.getAllByText(/\[ŞİRKET UNVANI\]/).length).toBeGreaterThan(0);
  });
});

describe('Deneme ortamında hesap erişimi', () => {
  it.each([['/kayit', 'Hesabımı oluştur'], ['/sifremi-unuttum', 'Bağlantı gönder']])('standart kurulumda %s açık kalır', async (path, name) => {
    renderApp(path, { routes: {} });
    expect(await screen.findByRole('button', { name })).toBeVisible();
  });
  it('bozuk parola bağlantısında yeni bağlantı istenebilir', async () => {
    renderApp('/sifre-yenile#%zz', { routes: {} });
    expect(await screen.findByRole('link', { name: 'Yeni bağlantı iste' })).toHaveAttribute('href', '/sifremi-unuttum');
  });
  it.each(['/kayit', '/sifremi-unuttum', '/sifre-yenile', '/sifre-yenile#ornek', '/giris'])('%s kullanılmayan hesap işlemlerini sunmaz', async path => {
    const env = window as Window & { __APP_ENV__?: string };
    const initial = env.__APP_ENV__;
    env.__APP_ENV__ = 'demo';
    try {
      renderApp(path, { routes: {} });
      if (path === '/giris') {
        expect(await screen.findByRole('button', { name: 'Giriş yap' })).toBeVisible();
        expect(document.querySelector('a[href="/kayit"],a[href="/sifremi-unuttum"]')).toBeNull();
      } else {
        expect(await screen.findByText(path === '/kayit' ? /yeni hesap oluşturulamaz/ : /parola yenileme e-postası gönderilmez/)).toBeVisible();
        expect(document.querySelector('form')).toBeNull();
        expect(screen.getByRole('link', { name: 'Giriş yap' })).toHaveAttribute('href', '/giris');
      }
    } finally {
      if (initial === undefined) delete env.__APP_ENV__;
      else env.__APP_ENV__ = initial;
      localStorage.removeItem('ik.demo.last');
    }
  });
});

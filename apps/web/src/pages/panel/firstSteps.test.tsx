/** Kurulumdan sonraki ilk adımlar, süren kurulum bilgisi, kayıt koruması ve bağlantı denetimi. */
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { OnboardingState } from '../../api/types';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, ownerAccess, reply, signedInRoutes, staffAccess, user } from '../../test/fakeApi';
import { renderApp } from '../../test/render';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const SOLD = '2026-12-25T09:10:00.000Z';

function state(activation?: OnboardingState['activation'], over: Partial<OnboardingState> = {}): OnboardingState {
  return {
    steps: [
      { key: 'BUSINESS', title: 'İşletme bilgileri', status: 'DONE' },
      { key: 'TEAM', title: 'Ekibinizi davet edin', status: 'DONE' },
      { key: 'EMAIL', title: 'E-posta', status: 'DONE' },
    ],
    nextStep: null, doneCount: 3, total: 3, finished: true, complete: true, autoOpen: false, dismissed: false,
    email: user.email, emailVerified: true,
    business: { id: BUSINESS_ID, name: 'Yılmaz Kafe', sector: null, legalName: null, taxNumber: null, taxOffice: null, timezone: 'Europe/Istanbul', currency: 'TRY' },
    branch: { id: BRANCH_ID, name: 'Yılmaz Kafe' }, team: { invitations: 0, members: 2 },
    activation, ...over,
  };
}
function owner() {
  const access = ownerAccess();
  access.modules = { POS: true, SALES: true };
  access.permissions.POS_MANAGE = 'ACCOUNT';
  return access;
}
const panel = (onboarding: unknown, routes = {}, access = owner()) =>
  renderApp('/panel', { ...signedIn, routes: { ...signedInRoutes(access), 'GET /onboarding': onboarding, ...routes } });

describe('ilk adımlar', () => {
  it('denenmemiş yazıcı sayısıyla söylenir ve yazıcı sayfasına götürür', async () => {
    panel(state({ printers: { total: 3, untested: 2 }, firstSale: null }));
    expect(await screen.findByText('Hiç çıktı vermemiş yazıcı: 2. Satıştan önce deneme çıktısı alın.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Yazıcıyı dene' })).toHaveAttribute('href', '/panel/satis-ekrani/yazicilar');
  });

  it('masası olmayan şubede masa düzeni ya da masasız çalışma önerilir', async () => {
    panel(state({ printers: { total: 1, untested: 0 }, tables: { needed: true, total: 0 }, firstSale: null }));
    expect(await screen.findByRole('link', { name: 'Masaları ekle' })).toHaveAttribute('href', '/panel/satis-ekrani/salon');
    expect(screen.getByRole('link', { name: 'Masasız çalışıyorum' })).toHaveAttribute('href', '/panel/satis-ekrani/ayarlar');
  });

  it.each([
    ['masa istemez', state({ printers: { total: 0, untested: 0 }, tables: { needed: false, total: 0 }, firstSale: null })],
    ['satış başladı', state({ printers: { total: 0, untested: 0 }, tables: { needed: true, total: 0 }, firstSale: { at: SOLD, isNew: false } })],
    ['yazıcı yok', state({ printers: { total: 0, untested: 0 }, firstSale: null })],
    ['hepsi denendi', state({ printers: { total: 2, untested: 0 }, firstSale: null })],
    ['kurulum kartı gizlendi', state({ printers: { total: 2, untested: 1 }, firstSale: null }, { dismissed: true })],
    ['eski sunucu', state()],
  ])('uyarı çıkmaz: %s', async (_, current) => {
    panel(current);
    await screen.findByRole('button', { name: 'Kurulum asistanı' });
    expect(screen.queryByRole('link', { name: 'Yazıcıyı dene' })).not.toBeInTheDocument();
    expect(screen.queryByText('İlk satışınız kaydedildi')).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Masaları ekle' })).not.toBeInTheDocument();
  });

  it('kasayı yönetemeyen ya da modülü kapalı hesapta yazıcı uyarısı çıkmaz', async () => {
    const access = owner();
    access.modules = { POS: false, SALES: true };
    panel(state({ printers: { total: 1, untested: 1 }, firstSale: null }), {}, access);
    await screen.findByRole('button', { name: 'Kurulum asistanı' });
    expect(screen.queryByRole('link', { name: 'Yazıcıyı dene' })).not.toBeInTheDocument();
  });

  it('ilk satış bir kez kutlanır: kapatınca sunucuya yazılır ve kart kalkar', async () => {
    const { api } = panel(state({ printers: { total: 0, untested: 0 }, firstSale: { at: SOLD, isNew: true } }), { 'POST /onboarding/first-sale/seen': {} });
    expect(await screen.findByText('İlk satışınız kaydedildi')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Satışları gör' })).toHaveAttribute('href', '/panel/satislar');
    await userEvent.click(screen.getByRole('button', { name: 'Kutlamayı kapat' }));
    await waitFor(() => expect(screen.queryByText('İlk satışınız kaydedildi')).not.toBeInTheDocument());
    expect(api.find('POST', '/onboarding/first-sale/seen')).toHaveLength(1);
  });

  it('görüldü bilgisi yazılamazsa kart yine kapanır, hata gösterilmez', async () => {
    panel(state({ printers: { total: 0, untested: 0 }, firstSale: { at: SOLD, isNew: true } }), { 'POST /onboarding/first-sale/seen': reply(500, { message: 'Hata' }) });
    await userEvent.click(await screen.findByRole('button', { name: 'Kutlamayı kapat' }));
    await waitFor(() => expect(screen.queryByText('İlk satışınız kaydedildi')).not.toBeInTheDocument());
    expect(screen.queryByText('Hata')).not.toBeInTheDocument();
  });

  it('daha önce görülen ilk satış yeniden kutlanmaz', async () => {
    panel(state({ printers: { total: 0, untested: 0 }, firstSale: { at: SOLD, isNew: false } }));
    await screen.findByRole('button', { name: 'Kurulum asistanı' });
    expect(screen.queryByText('İlk satışınız kaydedildi')).not.toBeInTheDocument();
  });
});

describe('kurulumu süren işletme', () => {
  const text = 'İşletmenizin kurulumu sürüyor. Bazı bilgiler ve ekranlar henüz hazır olmayabilir.';
  it('çalışan bilgi bandını görür, ekranı kilitlenmez; kurulum bitince band çıkmaz', async () => {
    const access = { ...staffAccess(), setupInProgress: true };
    renderApp('/m', { ...signedIn, routes: signedInRoutes(access) });
    expect(await screen.findByText(text)).toBeInTheDocument();
    expect(await screen.findByRole('region', { name: 'Giriş - çıkış' })).toBeInTheDocument();
  });
  it('bayrak yoksa band çıkmaz', async () => {
    renderApp('/m', { ...signedIn, routes: signedInRoutes(staffAccess()) });
    await screen.findByRole('region', { name: 'Giriş - çıkış' });
    expect(screen.queryByText(text)).not.toBeInTheDocument();
  });
});

describe('kayıt koruması', () => {
  async function fill() {
    await userEvent.type(screen.getByLabelText('Ad soyad'), 'Ayşe Yılmaz');
    await userEvent.type(screen.getByLabelText(/^E-posta/), 'ayse@ornek.com');
    await userEvent.type(screen.getByLabelText(/^Cep telefonu/), '0532 123 45 67');
    await userEvent.type(screen.getByLabelText(/^Parola/), 'gizli-parola');
    await userEvent.type(screen.getByLabelText('İşletme adı'), 'Yılmaz Kafe');
    await userEvent.click(screen.getByRole('checkbox', { name: /Kullanım koşullarını/ }));
    await userEvent.click(screen.getByRole('checkbox', { name: /KVKK aydınlatma metnini/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Hesabımı oluştur' }));
  }
  it('formun imzalı zamanını ve görünmeyen alanı gönderir; alan klavyeyle ve ekran okuyucuyla bulunmaz', async () => {
    const { api, container } = renderApp('/kayit', { routes: { 'GET /auth/signup/form': { formToken: 'zaman.imza' }, 'POST /auth/signup': reply(400, { message: 'Kayıt tamamlanamadı.' }) } });
    const trap = container.querySelector<HTMLInputElement>('input[name="referralNote"]')!;
    expect(trap.tabIndex).toBe(-1);
    expect(trap).toHaveAttribute('autocomplete', 'off');
    expect(trap.closest('[aria-hidden="true"]')).not.toBeNull();
    await fill();
    await waitFor(() => expect(api.find('POST', '/auth/signup')).toHaveLength(1));
    expect(api.find('POST', '/auth/signup')[0].body).toMatchObject({ formToken: 'zaman.imza', referralNote: '' });
    expect(api.find('GET', '/auth/signup/form')).toHaveLength(1);
  });
  it('imzalı zaman alınamazsa kayıt yine yapılır', async () => {
    const { api } = renderApp('/kayit', { routes: { 'GET /auth/signup/form': reply(500, {}), 'POST /auth/signup': reply(400, { message: 'Kayıt tamamlanamadı.' }) } });
    await fill();
    await waitFor(() => expect(api.find('POST', '/auth/signup')).toHaveLength(1));
    expect(api.find('POST', '/auth/signup')[0].body).not.toHaveProperty('formToken');
  });
});

describe('bağlantı denetimi', () => {
  it('süresi dolan parola bağlantısında form yerine yeni bağlantı istenir', async () => {
    const { api } = renderApp('/sifre-yenile#eski', { routes: { 'POST /auth/password/reset/check': { valid: false } } });
    expect(await screen.findByText('Bu bağlantının süresi dolmuş ya da bağlantı daha önce kullanılmış. Yeni bir bağlantı isteyin.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Yeni bağlantı iste' })).toHaveAttribute('href', '/sifremi-unuttum');
    expect(screen.queryByLabelText(/^Yeni parola/)).not.toBeInTheDocument();
    expect(api.find('POST', '/auth/password/reset/check')[0].body).toEqual({ token: 'eski' });
  });
  it.each([['geçerli', { valid: true }], ['denetlenemedi', reply(500, {})]])('parola formu açılır: %s', async (_, response) => {
    renderApp('/sifre-yenile#iyi', { routes: { 'POST /auth/password/reset/check': response } });
    expect(await screen.findByLabelText(/^Yeni parola \(tekrar\)/)).toBeInTheDocument();
  });
  it('davet anahtarı adreste gönderilmez', async () => {
    const { api } = renderApp('/davet#a.b.c', { routes: { 'POST /invitations/preview': reply(404, { message: 'Davet bulunamadı veya süresi doldu.' }) } });
    expect(await screen.findByRole('heading', { name: 'Davet geçersiz' })).toBeInTheDocument();
    expect(api.find('POST', '/invitations/preview')[0].body).toEqual({ token: 'a.b.c' });
    expect(api.find('GET', '/invitations/preview')).toHaveLength(0);
  });
});

import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import type { BusinessModel, MyAccess } from '../../api/types';
import { ACCOUNT_ID, accountSummary, branch, ownerAccess, signedInRoutes, staffAccess, user, type FakeRequest, type Route } from '../../test/fakeApi';
import { renderApp } from '../../test/render';
import { PLATFORM_SESSION_KEY } from '../platform/platformApi';
import { navFor } from './PanelLayout';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };

function withModel(model: BusinessModel, base: MyAccess = ownerAccess()): MyAccess {
  return { ...base, account: { ...base.account, businessModel: model } };
}
const labels = (a: MyAccess) => navFor(a).groups.flatMap((g) => g.items.map((i) => i.label));

describe('işletme türüne göre menü', () => {
  it('tek işletmede franchise ve şube yönetimi gizli, işletme ve şube tek girişte', () => {
    const items = labels(withModel('SINGLE'));
    expect(items).toContain('İşletme bilgileri');
    expect(items).not.toContain('İşletmeler');
    expect(items).not.toContain('Şubeler');
    expect(items).not.toContain('Modül talepleri');
    expect(navFor(withModel('SINGLE')).locked).toEqual([]);
  });

  it('çok şubelide şube yönetimi açık, franchise gizli', () => {
    const items = labels(withModel('MULTI_BRANCH'));
    expect(items).toEqual(expect.arrayContaining(['İşletmeler', 'Şubeler']));
    expect(items).not.toContain('İşletme bilgileri');
    expect(items).not.toContain('Modül talepleri');
  });

  it('franchise ve türü bilinmeyen (eski sunucu) hesapta bugünkü menü kalır', () => {
    for (const a of [withModel('FRANCHISE'), ownerAccess()]) {
      const items = labels(a);
      expect(items).toEqual(expect.arrayContaining(['İşletmeler', 'Şubeler', 'Modül talepleri']));
      expect(items).not.toContain('İşletme bilgileri');
    }
    expect(labels(withModel('FRANCHISE', staffAccess()))).not.toContain('Modül talepleri');
  });
});

describe('işletme türüne göre sayfalar', () => {
  it.each(['SINGLE', 'MULTI_BRANCH'] as const)('%s hesap franchise sayfalarına adresle girince panele döner', async (model) => {
    for (const path of ['/panel/market/talepler', '/panel/market/franchise']) {
      const view = renderApp(path, { ...signedIn, routes: signedInRoutes(withModel(model)) });
      await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent(/^\/panel$/));
      view.unmount();
    }
  });

  it('franchise hesap modül taleplerini açar; başlık menüyle aynı', async () => {
    renderApp('/panel/market/talepler', { ...signedIn, routes: {
      ...signedInRoutes(withModel('FRANCHISE')),
      'GET /modules/franchise-requests': { items: [], branches: [], modules: [], master: true },
    } });
    expect(await screen.findByRole('heading', { name: 'Modül talepleri' })).toBeInTheDocument();
  });

  it('tek işletmede Modüller sayfasında şube ayarları sekmesi yok, çok şubelide var', async () => {
    const modules = { 'GET /modules': [] } as Record<string, Route>;
    const single = renderApp('/panel/ayarlar/moduller', { ...signedIn, routes: { ...signedInRoutes(withModel('SINGLE')), ...modules } });
    expect(await screen.findByRole('heading', { name: 'Modüller' })).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: 'Şube ayarları' })).toBeNull();
    single.unmount();
    renderApp('/panel/ayarlar/moduller', { ...signedIn, routes: { ...signedInRoutes(withModel('MULTI_BRANCH')), ...modules } });
    expect(await screen.findByRole('tab', { name: 'Şube ayarları' })).toBeInTheDocument();
  });
});

describe('tek işletmeden çok şubeliye geçiş', () => {
  it('sahip onay penceresinde neyin değişeceğini görür ve geçer', async () => {
    const { api } = renderApp('/panel/isletmeler', { ...signedIn, routes: {
      ...signedInRoutes(withModel('SINGLE')),
      'PUT /account/business-model': ({ body }: FakeRequest) => ({ businessModel: body.businessModel, changed: true }),
    } });
    expect(await screen.findByRole('heading', { name: 'İşletme bilgileri' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'İşletme ekle' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Birden fazla şubem var' }));
    const dialog = await screen.findByRole('dialog', { name: 'Çok şubeli yapıya geçilsin mi?' });
    expect(within(dialog).getByText(/Verileriniz, modülleriniz ve aboneliğiniz değişmez/)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Vazgeç' }));
    expect(api.find('PUT', '/account/business-model')).toHaveLength(0);
    await userEvent.click(screen.getByRole('button', { name: 'Birden fazla şubem var' }));
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Çok şubeliye geç' }));
    await waitFor(() => expect(api.find('PUT', '/account/business-model')).toHaveLength(1));
    expect(api.find('PUT', '/account/business-model')[0].body).toEqual({ businessModel: 'MULTI_BRANCH', expected: 'SINGLE' });
  });

  it('tek işletmede "Şube ekle" önce aynı onayı ister, sonra şube formunu açar', async () => {
    const { api } = renderApp('/panel/subeler', { ...signedIn, routes: {
      ...signedInRoutes(withModel('SINGLE')),
      'PUT /account/business-model': { businessModel: 'MULTI_BRANCH', changed: true },
    } });
    await userEvent.click(await screen.findByRole('button', { name: 'Şube ekle' }));
    const dialog = await screen.findByRole('dialog', { name: 'Çok şubeli yapıya geçilsin mi?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Çok şubeliye geç' }));
    await waitFor(() => expect(api.find('PUT', '/account/business-model')).toHaveLength(1));
    expect(await screen.findByRole('dialog', { name: /Yeni şube/ })).toBeInTheDocument();
  });

  it('çok şubelide tek şube kaldıysa geri dönüş sunulur; sahip olmayana hiç gösterilmez', async () => {
    const owner = renderApp('/panel/isletmeler', { ...signedIn, routes: { ...signedInRoutes(withModel('MULTI_BRANCH')), 'GET /branches': [branch] } });
    expect(await screen.findByRole('button', { name: 'Tek işletmeye dön' })).toBeInTheDocument();
    owner.unmount();
    renderApp('/panel/isletmeler', { ...signedIn, routes: { ...signedInRoutes(withModel('SINGLE', staffAccess())) } });
    await screen.findByTestId('location');
    expect(screen.queryByRole('button', { name: 'Birden fazla şubem var' })).toBeNull();
  });
});

describe('kayıtta işletme yapısı', () => {
  const routes = (access = ownerAccess()) => ({
    ...signedInRoutes(access),
    'POST /auth/signup': { accessToken: 'yeni', user, account: access.account, business: { id: 'b', name: 'Kafe' }, branch: { id: 's', name: 'Kafe' } },
  });
  async function fill() {
    await userEvent.type(screen.getByLabelText('Ad soyad'), 'Ayşe Yılmaz');
    await userEvent.type(screen.getByLabelText(/^E-posta/), 'ayse@ornek.com');
    await userEvent.type(screen.getByLabelText(/^Parola/), 'gizli-parola');
    await userEvent.type(screen.getByLabelText(/^Cep telefonu/), '0532 123 45 67');
    await userEvent.type(screen.getByLabelText('İşletme adı'), 'Yılmaz Kafe');
    await userEvent.click(screen.getByRole('checkbox', { name: /Kullanım koşullarını/ }));
    await userEvent.click(screen.getByRole('checkbox', { name: /KVKK aydınlatma metnini/ }));
  }

  it('varsayılan tek işletme; seçim gövdeye yazılır', async () => {
    const { api } = renderApp('/kayit', { routes: routes() });
    expect(await screen.findByRole('radio', { name: /Tek işletme/ })).toBeChecked();
    expect(screen.queryByRole('radio', { name: /Franchise/i })).toBeNull();
    await fill();
    await userEvent.click(screen.getByRole('radio', { name: /Birden fazla şubem var/ }));
    expect(screen.getByText(/Diğer şubelerinizi panelde Şubeler sayfasından eklersiniz/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Hesabımı oluştur' }));
    await waitFor(() => expect(api.find('POST', '/auth/signup')).toHaveLength(1));
    expect(api.find('POST', '/auth/signup')[0].body).toMatchObject({ businessModel: 'MULTI_BRANCH' });
  });

  it('fiyat sayfasından birden fazla şubeyle gelince çok şubeli ön seçili', async () => {
    renderApp('/kayit?sube=3&donem=yillik', { routes: routes() });
    expect(await screen.findByRole('radio', { name: /Birden fazla şubem var/ })).toBeChecked();
  });

  it('fiyat sayfasından tek şubeyle gelince tek işletme seçili', async () => {
    renderApp('/kayit?sube=1', { routes: routes() });
    expect(await screen.findByRole('radio', { name: /Tek işletme/ })).toBeChecked();
  });
});

describe('platform: franchise\'a çevir', () => {
  afterEach(() => sessionStorage.clear());
  const account = '/platform/accounts/' + ACCOUNT_ID;
  function setup(model: BusinessModel, branches: { id: string; archivedAt: string | null }[]) {
    sessionStorage.setItem(PLATFORM_SESSION_KEY, JSON.stringify({ token: 'psess', expiresAt: new Date(Date.now() + 60000).toISOString() }));
    return renderApp('/yonetim/hesaplar/' + ACCOUNT_ID, { token: 'tok', routes: {
      'GET /me': { user, accounts: [accountSummary(ownerAccess())] },
      'GET /platform/me': { isPlatformAdmin: true, role: 'ADMIN', twoFactorEnabled: true, sessionMinutes: 120 },
      ['GET ' + account]: {
        account: { id: ACCOUNT_ID, name: 'Deneme Lokantası', status: 'TRIAL', businessModel: model, effective: { status: 'TRIAL' }, createdAt: '2026-01-01T12:00:00Z' },
        businesses: [], branches: branches.map((b) => ({ ...b, name: b.id, businessId: 'x', createdAt: '2026-01-01T12:00:00Z' })),
        members: [], subscription: null, payments: [], invoices: [], notices: [], audits: [], views: [],
      },
      ['PUT ' + account + '/franchise/business-model']: ({ body }: FakeRequest) => ({ businessModel: body.businessModel, changed: true }),
    } }).api;
  }

  it('yönetici gerekçeyle çevirir; kısa gerekçede kaydetmez', async () => {
    const api = setup('MULTI_BRANCH', [{ id: 'b1', archivedAt: null }, { id: 'b2', archivedAt: null }]);
    expect((await screen.findAllByText('Çok şubeli')).length).toBeGreaterThan(0);
    await userEvent.click(screen.getByRole('button', { name: "Franchise'a çevir" }));
    const dialog = await screen.findByRole('dialog');
    const save = within(dialog).getByRole('button', { name: 'Onayla ve kaydet' });
    await userEvent.type(within(dialog).getByLabelText(/Değişiklik gerekçesi/), 'kısa');
    expect(save).toBeDisabled();
    await userEvent.type(within(dialog).getByLabelText(/Değişiklik gerekçesi/), ' gerekçe yazıldı');
    await userEvent.click(save);
    await waitFor(() => expect(api.find('PUT', account + '/franchise/business-model')).toHaveLength(1));
    expect(api.find('PUT', account + '/franchise/business-model')[0].body).toEqual({
      businessModel: 'FRANCHISE', expected: 'MULTI_BRANCH', reason: 'kısa gerekçe yazıldı',
    });
  });

  it('franchise geri alınırken tek işletme yalnız tek etkin şubede sunulur', async () => {
    setup('FRANCHISE', [{ id: 'b1', archivedAt: null }, { id: 'b2', archivedAt: null }]);
    expect(await screen.findByRole('button', { name: 'Çok şubeli yap' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Tek işletme yap' })).toBeNull();
  });
});

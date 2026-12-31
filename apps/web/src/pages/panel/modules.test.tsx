import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';

import type { AccountModule, MyAccess } from '../../api/types';
import { moduleBlocking, moduleOn } from '../../lib/modules';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, ownerAccess, signedInRoutes } from '../../test/fakeApi';
import { renderApp } from '../../test/render';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };

/** Sunucunun yaptığı gibi: modül kapalıysa satış izinleri gelmez. */
function salesOff(): MyAccess {
  const a = ownerAccess();
  delete a.permissions.SALES_VIEW;
  delete a.permissions.SALES_MANAGE;
  a.modules = { SALES: false };
  return a;
}

const salesModule = (enabled: boolean): AccountModule => ({
  key: 'SALES',
  label: 'Satış ve kasa',
  description: 'Kasa satışlarını içeri alır.',
  enabled,
  defaultEnabled: false,
  updatedAt: enabled ? '2026-12-12T10:00:00Z' : null,
});

beforeEach(() => localStorage.clear());

/** Dar ekranda menü çekmecesi düğmeyle açılır. */
async function openMenu() {
  await userEvent.click(await screen.findByRole('button', { name: 'Menüyü aç' }));
  return screen.findByRole('navigation', { name: 'Ana menü' });
}

describe('modül yardımcıları', () => {
  it('modül bilgisi yoksa açık sayılır; kapalı modül izni engeller', () => {
    expect(moduleOn(ownerAccess(), 'SALES')).toBe(true);
    expect(moduleOn(salesOff(), 'SALES')).toBe(false);
    expect(moduleBlocking(salesOff(), 'SALES_VIEW')).toBe('SALES');
    expect(moduleBlocking(salesOff(), 'SHIFT_MANAGE')).toBeUndefined();
    expect(moduleBlocking(ownerAccess(), 'SALES_VIEW')).toBeUndefined();
  });
});

describe('modül kapalıyken menü ve sayfalar', () => {
  it('satış menüleri gizli, Modüller menüde', async () => {
    renderApp('/panel', { ...signedIn, routes: { ...signedInRoutes(salesOff()), 'GET /onboarding': { finished: true, dismissed: true, steps: [] } } });
    const nav = await openMenu();
    expect(within(nav).getByText('Modüller')).toBeInTheDocument();
    expect(within(nav).getByText('Personel maliyeti')).toBeInTheDocument();
    expect(within(nav).queryByText('Satışlar')).not.toBeInTheDocument();
    expect(within(nav).queryByText('Satış kaynakları')).not.toBeInTheDocument();
  });

  it('bağlantıyla gelince "modül kapalı" anlatılır ve Modüller sayfasına yol gösterilir', async () => {
    renderApp('/panel/satislar', { ...signedIn, routes: signedInRoutes(salesOff()) });
    expect(await screen.findByText(/Satış ve kasa modülü bu hesapta kapalı/)).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Satış ve kasa' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('link', { name: 'Modüller' }));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/panel/ayarlar/moduller'));
  });

  it('Satış ekranı modülü kapalıyken QR geri bildirim formları ekranı da kilitlidir', async () => {
    const a = ownerAccess();
    a.modules = { POS: false };
    const { api } = renderApp('/panel/satis-ekrani/paket/formlar', { ...signedIn, routes: signedInRoutes(a) });
    expect(await screen.findByText(/Satış ekranı modülü bu hesapta kapalı/)).toBeInTheDocument();
    expect(api.calls.some((c) => c.path.startsWith('/pos/'))).toBe(false);
  });

  it('Satış ekranı modülü kapalıyken QR menü ekranı kilitlidir, menüde yalnız kilitli bağlantı kalır', async () => {
    const a = ownerAccess();
    a.modules = { POS: false };
    const { api, unmount } = renderApp('/panel/satis-ekrani/paket/menu', { ...signedIn, routes: signedInRoutes(a) });
    expect(await screen.findByText(/Satış ekranı modülü bu hesapta kapalı/)).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Paket ve QR' })).not.toBeInTheDocument();
    expect(api.calls.some((c) => c.path.startsWith('/pos/'))).toBe(false);
    const nav = await openMenu();
    expect(within(nav).queryByText('QR menü')).not.toBeInTheDocument();
    expect(within(nav).getAllByRole('link').filter((l) => l.getAttribute('href') === '/panel/ayarlar/moduller?modul=POS')).toHaveLength(1);
    unmount();
    // Modül açılınca aynı adres ekranı gösterir.
    const on = ownerAccess();
    on.modules = { POS: true };
    on.permissions.POS_MANAGE = 'ACCOUNT';
    renderApp('/panel/satis-ekrani/paket/menu', { ...signedIn, routes: { ...signedInRoutes(on), 'GET /me/branches': [{ id: BRANCH_ID, name: 'Şube', businessId: BUSINESS_ID, businessName: 'Deneme' }] } });
    expect(await screen.findByRole('heading', { name: 'Paket ve QR' })).toBeInTheDocument();
    expect(screen.queryByText(/modülü bu hesapta kapalı/)).not.toBeInTheDocument();
  });

  it('hesap ayarı izni olmayan kişiye sahibiyle görüşmesi söylenir', async () => {
    const a = salesOff();
    a.role.isOwner = false;
    delete a.permissions.ACCOUNT_MANAGE;
    renderApp('/panel/satis-kaynaklari', { ...signedIn, routes: signedInRoutes(a) });
    expect(await screen.findByText(/hesap sahibiyle görüşün/)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Modüller' })).not.toBeInTheDocument();
  });

  it('hesap ayarı izni olmayan kişi modülü hesap sahibinden ister; tekrar isterse bunu öğrenir', async () => {
    const a = salesOff();
    a.role.isOwner = false;
    delete a.permissions.ACCOUNT_MANAGE;
    let first = true;
    const routes = {
      ...signedInRoutes(a),
      'POST /notifications/access-request': () => { const sent = first; first = false; return { sent, reason: sent ? null : 'RECENT' }; },
    };
    const { api, unmount } = renderApp('/panel/satis-kaynaklari', { ...signedIn, routes });
    await userEvent.click(await screen.findByRole('button', { name: 'Hesap sahibinden açmasını iste' }));
    expect(await screen.findByText('İsteğiniz hesap sahibine bildirim olarak gitti.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Hesap sahibinden açmasını iste' })).not.toBeInTheDocument();
    const sent = api.find('POST', '/notifications/access-request');
    expect(sent).toHaveLength(1);
    expect(sent[0].body).toEqual({ permissions: ['SALES_MANAGE'], module: 'SALES', path: '/panel/satis-kaynaklari', label: 'Satış kaynakları' });
    unmount();

    renderApp('/panel/satis-kaynaklari', { ...signedIn, routes });
    await userEvent.click(await screen.findByRole('button', { name: 'Hesap sahibinden açmasını iste' }));
    expect(await screen.findByText('Bu sayfa için son 24 saatte zaten istek gönderdiniz.')).toBeInTheDocument();
  });

  it('modül açıkken eskisi gibi: menüde satışlar var', async () => {
    const a = ownerAccess();
    a.modules = { SALES: true };
    renderApp('/panel/ayarlar/moduller', { ...signedIn, routes: { ...signedInRoutes(a), 'GET /modules': [salesModule(true)] } });
    const nav = await openMenu();
    expect(within(nav).getByText('Satışlar')).toBeInTheDocument();
    expect(within(nav).getByText('Satış kaynakları')).toBeInTheDocument();
  });
});

describe('Ayarlar > Modüller', () => {
  it('kapalı modül tek dokunuşla açılır', async () => {
    let enabled = false;
    const { api } = renderApp('/panel/ayarlar/moduller', {
      ...signedIn,
      routes: {
        ...signedInRoutes(salesOff()),
        'GET /modules': () => [salesModule(enabled)],
        'PUT /modules/SALES': (req: any) => {
          enabled = req.body.enabled;
          return [salesModule(enabled)];
        },
      },
    });
    const card = (await screen.findByRole('heading', { name: 'Satış ve kasa' })).closest('.MuiCard-root') as HTMLElement;
    expect(within(card).getAllByText('Kapalı').length).toBeGreaterThan(0);
    await userEvent.click(within(card).getByRole('switch', { name: 'Satış ve kasa modülü' }));
    await waitFor(() => expect(api.find('PUT', '/modules/SALES')).toHaveLength(1));
    expect(api.find('PUT', '/modules/SALES')[0].body).toEqual({ enabled: true });
    // Menü ve izinler yeniden yüklenir.
    await waitFor(() => expect(api.find('GET', '/me/access').length).toBeGreaterThan(1));
  });

  it('kapatmadan önce sorar; vazgeçilirse istek gitmez', async () => {
    const a = ownerAccess();
    a.modules = { SALES: true };
    const { api } = renderApp('/panel/ayarlar/moduller', {
      ...signedIn,
      routes: { ...signedInRoutes(a), 'GET /modules': [salesModule(true)], 'PUT /modules/SALES': [salesModule(false)] },
    });
    await userEvent.click(await screen.findByRole('switch', { name: 'Satış ve kasa modülü' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/Satış verileri silinmez/)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Vazgeç' }));
    expect(api.find('PUT', '/modules/SALES')).toHaveLength(0);
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    await userEvent.click(screen.getByRole('switch', { name: 'Satış ve kasa modülü' }));
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Kapat' }));
    await waitFor(() => expect(api.find('PUT', '/modules/SALES')).toHaveLength(1));
    expect(api.find('PUT', '/modules/SALES')[0].body).toEqual({ enabled: false });
  });
});

describe('genel bakış önerisi', () => {
  it('satış modülü kapalıyken sahibe öneri çıkar, kapatılınca bir daha çıkmaz', async () => {
    const routes = { ...signedInRoutes(salesOff()), 'GET /onboarding': { finished: true, dismissed: true, steps: [] }, 'GET /overview/daily': { day: '2026-12-12', previousDay: '2026-12-11', lastWeekDay: '2026-12-05', timeZone: 'Europe/Istanbul', isToday: true, asOf: '2026-12-12T09:00:00Z', sales: null, labor: null, target: null } };
    const first = renderApp('/panel', { ...signedIn, routes });
    const hint = await screen.findByText(/Satış ve kasa modülünü açın/);
    await userEvent.click(within(hint.closest('.MuiAlert-root') as HTMLElement).getByRole('button', { name: 'Öneriyi kapat' }));
    await waitFor(() => expect(screen.queryByText(/Satış ve kasa modülünü açın/)).not.toBeInTheDocument());
    first.unmount();
    renderApp('/panel', { ...signedIn, routes });
    await screen.findByText(/Merhaba/);
    expect(screen.queryByText(/Satış ve kasa modülünü açın/)).not.toBeInTheDocument();
  });
});

describe('modül kategorileri (57. aşama)', () => {
  const mod = (key: string, label: string, category: string, categoryLabel: string): AccountModule => ({ key, label, category, categoryLabel, description: `${label} açıklaması.`, enabled: false, defaultEnabled: false, updatedAt: null });
  const list = [
    mod('SALES', 'Satış ve kasa', 'sales', 'Satış ve müşteri'),
    mod('POS_HUB', 'Kasa bağlantı merkezi', 'sales', 'Satış ve müşteri'),
    mod('BONUS', 'Prim ve hedef', 'staff', 'Personel'),
    mod('FINANCE', 'Gider ve kasa', 'finance', 'Finans ve stok'),
    mod('STOCK', 'Stok', 'finance', 'Finans ve stok'),
  ];

  it('kategori düğmeleri sayılarıyla gelir; seçilen kategori adrese yazılır ve kartları süzer', async () => {
    renderApp('/panel/ayarlar/moduller', { ...signedIn, routes: { ...signedInRoutes(ownerAccess()), 'GET /modules': list } });
    const group = await screen.findByRole('group', { name: 'Kategoriler' });
    expect(within(group).getByRole('button', { name: 'Hepsi (5)' })).toHaveAttribute('aria-pressed', 'true');
    // Modülü olmayan kategori gösterilmez.
    expect(within(group).queryByRole('button', { name: /Bağlantılar/ })).not.toBeInTheDocument();
    expect(screen.getAllByRole('heading', { level: 2 })).toHaveLength(5);
    await userEvent.click(within(group).getByRole('button', { name: 'Finans ve stok (2)' }));
    await waitFor(() => expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual(['Gider ve kasa', 'Stok']));
    expect(new URLSearchParams(screen.getByTestId('location').getAttribute('data-search') ?? '').get('kategori')).toBe('finans');
    expect(screen.getAllByText('Finans ve stok').length).toBeGreaterThanOrEqual(2);
    await userEvent.click(within(group).getByRole('button', { name: 'Hepsi (5)' }));
    await waitFor(() => expect(screen.getAllByRole('heading', { level: 2 })).toHaveLength(5));
  });

  it('adresteki kategoriyle açılır; tanınmayan kategori hepsini gösterir', async () => {
    const first = renderApp('/panel/ayarlar/moduller?kategori=personel', { ...signedIn, routes: { ...signedInRoutes(ownerAccess()), 'GET /modules': list } });
    await waitFor(() => expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual(['Prim ve hedef']));
    first.unmount();
    renderApp('/panel/ayarlar/moduller?kategori=yok', { ...signedIn, routes: { ...signedInRoutes(ownerAccess()), 'GET /modules': list } });
    await waitFor(() => expect(screen.getAllByRole('heading', { level: 2 })).toHaveLength(5));
  });
});

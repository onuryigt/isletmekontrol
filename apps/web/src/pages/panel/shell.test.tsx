import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { AccountModule, MyAccess } from '../../api/types';
import { readSharedBranch, writeSharedBranch } from '../../lib/sharedBranch';
import { ACCOUNT_ID, branch, BRANCH_ID, ownerAccess, signedInRoutes, staffAccess } from '../../test/fakeApi';
import { renderApp } from '../../test/render';
import { navFor } from './PanelLayout';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };

function salesOff(): MyAccess {
  const a = ownerAccess();
  delete a.permissions.SALES_VIEW;
  delete a.permissions.SALES_MANAGE;
  a.modules = { SALES: false };
  return a;
}

describe('panel menüsü', () => {
  it('satış raporunu yetki kapsamına göre satış ekranı grubunda gösterir', () => {
    const { groups, locked } = navFor(ownerAccess());
    expect(groups.map((g) => g.label)).toEqual(['Genel', 'Satış ve kasa', 'Satış ekranı', 'Personel', 'Muhasebe', 'Raporlar', 'Yapay zekâ ve entegrasyonlar', 'Yönetim', 'Yardım ve destek']);
    expect(groups.find((g) => g.label === 'Personel')!.items.map((i) => i.label)).toContain('Vardiya planı');
    expect(groups.find(g => g.label === 'Satış ekranı')?.items.map(item => item.label)).toContain('Ödeme raporları');
    expect(locked).toEqual([]);
  });

  it('insan kaynakları çalışanı izinleri ve ekibin vardiyasını menüde bulur; yalnız kendi vardiyasını gören bulmaz', () => {
    const menu = (permissions: object) => navFor({ ...staffAccess(), permissions } as MyAccess).groups.flatMap((g) => g.items.map((i) => i.to));
    expect(menu({ SHIFT_VIEW: 'BRANCH', LEAVE_MANAGE: 'BRANCH' })).toEqual(expect.arrayContaining(['/panel/vardiya', '/panel/izinler']));
    const own = menu({ SHIFT_VIEW: 'OWN', LEAVE_REQUEST: 'OWN' });
    expect(own).not.toContain('/panel/vardiya');
    expect(own).not.toContain('/panel/izinler');
  });

  it('kapalı modül, modülleri açabilen kişiye kilitli görünür; bir kez', () => {
    const { groups, locked } = navFor(salesOff());
    expect(groups.flatMap((g) => g.items).some((i) => i.to === '/panel/satislar')).toBe(false);
    expect(locked.map((l) => l.module)).toEqual(['SALES']);
  });

  it('modül açma yetkisi olmayan kişiye paket dışı öğe gösterilmez', () => {
    const a = salesOff();
    delete a.permissions.ACCOUNT_MANAGE;
    a.role.isOwner = false;
    expect(navFor(a).locked).toEqual([]);
    expect(navFor(staffAccess()).locked).toEqual([]);
    expect(navFor(staffAccess()).groups.flatMap((g) => g.items).map((i) => i.label)).not.toContain('Modüller');
  });

  it('menüde etkin sayfa ve seçilen hesap ayırt edilir', async () => {
    renderApp('/panel', { ...signedIn, routes: signedInRoutes(ownerAccess()) });
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Menüyü aç' }));
    const nav = await screen.findByRole('navigation', { name: 'Ana menü' });
    expect(within(nav).getByRole('link', { current: 'page' })).toHaveAttribute('href', '/panel');
    const button = screen.getByRole('button', { name: 'Hesap değiştir' });
    expect(button).toHaveAttribute('aria-expanded', 'false');
    await user.click(button);
    const menu = await screen.findByRole('menu');
    expect(button).toHaveAttribute('aria-expanded', 'true');
    expect(within(menu).getByRole('menuitem', { current: true })).toHaveTextContent(ownerAccess().account.name);
    await user.keyboard('{Escape}');
    await waitFor(() => expect(button).toHaveAttribute('aria-expanded', 'false'));
  });

  it('cihaz koyu temadaysa panel koyu açılır; üst çubuktan açık seçilir, "Cihaz ayarı" koyuya döner', async () => {
    const original = window.matchMedia;
    window.matchMedia = ((query: string) => ({ ...original(query), matches: query.includes('prefers-color-scheme: dark') })) as typeof window.matchMedia;
    const scheme = () => document.documentElement.style.colorScheme;
    try {
      renderApp('/panel', { ...signedIn, routes: signedInRoutes(ownerAccess()) });
      const pick = async (from: string, to: string) => {
        await userEvent.click(await within(screen.getByRole('banner')).findByRole('button', { name: `Görünüm: ${from}` }));
        await userEvent.click(await screen.findByRole('menuitemradio', { name: to }));
      };
      await screen.findByRole('banner');
      expect(scheme()).toBe('dark');
      await pick('Cihaz ayarı', 'Açık');
      expect(scheme()).toBe('light');
      await pick('Açık', 'Cihaz ayarı');
      expect(scheme()).toBe('dark');
    } finally {
      window.matchMedia = original;
    }
  });

  it('boş grup başlığı çizilmez ve "Ekle" modül sayfasına götürür', async () => {
    const mod: AccountModule = { key: 'SALES', label: 'Satış ve kasa', description: 'Kasa satışlarını içeri alır.', enabled: false, defaultEnabled: false, updatedAt: null };
    renderApp('/panel', { ...signedIn, routes: { ...signedInRoutes(salesOff()), 'GET /modules': [mod] } });
    await userEvent.click(await screen.findByRole('button', { name: 'Menüyü aç' }));
    const nav = await screen.findByRole('navigation', { name: 'Ana menü' });
    expect(within(nav).getByText('Personel')).toBeInTheDocument();
    expect(within(nav).getByText('Paketinizde yok')).toBeInTheDocument();
    await userEvent.click(within(nav).getByRole('link', { name: 'Satış ve kasa: paketinizde yok, ekleyin' }));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/panel/ayarlar/moduller'));
    expect(await screen.findByText('Menüden seçtiğiniz ekranlar bu modülle açılır.')).toBeInTheDocument();
  });
});

describe('ekranlar arası şube seçimi', () => {
  it('hesaba özgü saklanır, geçersiz değer yok sayılır', () => {
    writeSharedBranch(ACCOUNT_ID, BRANCH_ID);
    expect(readSharedBranch(ACCOUNT_ID)).toBe(BRANCH_ID);
    expect(readSharedBranch('baska-hesap')).toBe('');
    localStorage.setItem(`secili-sube:${ACCOUNT_ID}`, 'bozuk');
    expect(readSharedBranch(ACCOUNT_ID)).toBe('');
    writeSharedBranch(ACCOUNT_ID, '');
    expect(localStorage.getItem(`secili-sube:${ACCOUNT_ID}`)).toBeNull();
  });

  it('son seçilen şubeyle açılır', async () => {
    writeSharedBranch(ACCOUNT_ID, BRANCH_ID);
    const { api } = renderApp('/panel/giris-cikis', { ...signedIn, routes: { ...signedInRoutes(ownerAccess()), 'GET /attendance': [] } });
    await waitFor(() => expect(api.find('GET', '/attendance').some((c) => c.query.get('branchId') === BRANCH_ID)).toBe(true));
  });

  it('listede olmayan (silinmiş ya da yetki dışı) şubeyle açılmaz', async () => {
    writeSharedBranch(ACCOUNT_ID, '99999999-9999-4999-8999-999999999999');
    const { api } = renderApp('/panel/giris-cikis', { ...signedIn, routes: { ...signedInRoutes(ownerAccess()), 'GET /attendance': [], 'GET /branches': [branch] } });
    await waitFor(() => expect(api.find('GET', '/attendance').length).toBeGreaterThan(0));
    await waitFor(() => {
      const last = api.find('GET', '/attendance').at(-1)!;
      expect(last.query.get('branchId')).toBeNull();
    });
  });
});

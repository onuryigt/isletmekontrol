import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { activeItem, filterMenu, initialOpen, isNew, pushRecent, readOpenGroups, readRecent, sectionsOf, writeOpenGroups } from '../../lib/navMenu';
import { ACCOUNT_ID, ownerAccess, signedInRoutes, staffAccess } from '../../test/fakeApi';
import { renderApp } from '../../test/render';
import { tourMinutes } from '../../components/shell/PageGuideChip';
import { NAV_GROUPS, navFor } from './PanelLayout';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const group = (id: string, items: { to: string; label: string; section?: string; end?: boolean; keywords?: string }[], pinned = false) => ({ id, label: id, items, pinned });

describe('menü mantığı', () => {
  const groups = [
    group('genel', [{ to: '/panel', label: 'Genel bakış' }], true),
    group('Personel', [{ to: '/panel/kisiler', label: 'Kişiler', section: 'Ekip' }, { to: '/panel/vardiya', label: 'Vardiya planı', section: 'Planlama' }, { to: '/panel/belgeler', label: 'Belge takibi', section: 'Ekip' }]),
    group('Denetim', [{ to: '/panel/denetimler', label: 'Denetimler', end: true }, { to: '/panel/denetimler/rapor', label: 'Denetim raporu' }]),
  ];

  it('etkin sayfanın öğesini ve grubunu bulur; alt sayfa ve "end" kuralına uyar', () => {
    expect(activeItem(groups, '/panel')?.item.label).toBe('Genel bakış');
    expect(activeItem(groups, '/panel/kisiler/123')?.group.id).toBe('Personel');
    expect(activeItem(groups, '/panel/denetimler/rapor')?.item.label).toBe('Denetim raporu');
    expect(activeItem(groups, '/panel/denetimler/abc')).toBeUndefined();
    expect(activeItem(groups, '/panel/bilinmeyen')).toBeUndefined();
  });

  it('alt başlıkları sırayı koruyarak bir araya toplar', () => {
    const s = sectionsOf(groups[1]!.items);
    expect(s.map((x) => x.section)).toEqual(['Ekip', 'Planlama']);
    expect(s[0]!.items.map((i) => i.label)).toEqual(['Kişiler', 'Belge takibi']);
  });

  it('süzgeç Türkçe harfe duyarsızdır, grup adı tutarsa grubun hepsi kalır', () => {
    expect(filterMenu(groups, 'vardıya').flatMap((g) => g.items.map((i) => i.label))).toEqual(['Vardiya planı']);
    expect(filterMenu(groups, 'kisi').flatMap((g) => g.items.map((i) => i.label))).toEqual(['Kişiler']);
    expect(filterMenu(groups, 'personel')[0]!.items).toHaveLength(3);
    expect(filterMenu(groups, 'zzz')).toEqual([]);
    expect(filterMenu(groups, '  ')).toBe(groups);
  });

  it('"Yeni" etiketi son gün dahil görünür, sonra kendiliğinden kalkar', () => {
    const day = new Date(2027, 2, 31, 23, 0);
    expect(isNew({ newUntil: '2027-03-31' }, day)).toBe(true);
    expect(isNew({ newUntil: '2027-03-31' }, new Date(2027, 3, 1, 0, 1))).toBe(false);
    expect(isNew({}, day)).toBe(false);
  });

  it('açık gruplar hesaba özgü saklanır, bozuk değer yok sayılır, etkin grup hep açılır', () => {
    expect(readOpenGroups('m1')).toBeNull();
    writeOpenGroups('m1', ['stok']);
    expect(readOpenGroups('m1')).toEqual(['stok']);
    expect(readOpenGroups('m2')).toBeNull();
    localStorage.setItem('panel.menu.acik.m3', '{bozuk');
    expect(readOpenGroups('m3')).toBeNull();
    expect(initialOpen(['stok'], 'personel')).toEqual(['stok', 'personel']);
    expect(initialOpen(['stok'], 'stok')).toEqual(['stok']);
    expect(initialOpen(null, undefined)).toEqual([]);
  });

  it('son açılanlar tekrarsız, en yeni başta ve en çok altı', () => {
    for (const p of ['/panel/a', '/panel/b', '/panel/c', '/panel/d', '/panel/e', '/panel/f', '/panel/g', '/panel/b']) pushRecent('m1', p);
    expect(readRecent('m1')).toEqual(['/panel/b', '/panel/g', '/panel/f', '/panel/e', '/panel/d', '/panel/c']);
    localStorage.setItem('panel.son-sayfalar.m2', JSON.stringify(['https://kotu.example', '/panel/x', 5]));
    expect(readRecent('m2')).toEqual(['/panel/x']);
  });

  it('rehber süresi adım sayısından hesaplanır, en az bir dakika', () => {
    expect(tourMinutes({ steps: [] })).toBe(1);
    expect(tourMinutes({ steps: Array(9).fill({ title: '', text: '' }) })).toBe(3);
  });
});

describe('menü grupları', () => {
  it('her grubun kalıcı anahtarı ve (sabit grup dışında) simgesi var, anahtarlar tekil', () => {
    const ids = NAV_GROUPS.map((g) => g.id);
    expect(ids.every(Boolean)).toBe(true);
    expect(new Set(ids).size).toBe(ids.length);
    expect(NAV_GROUPS.filter((g) => !g.pinned).every((g) => g.icon)).toBe(true);
    expect(ids).toEqual(expect.arrayContaining(['qr', 'sadakat', 'entegrasyon', 'stok', 'gider', 'cari', 'personel', 'raporlar', 'satis-ekrani']));
  });

  it('stok, reçete, satın alma, üretim, fatura ve satış aynı panel menüsündedir', () => {
    const a = ownerAccess();
    const keys = ['STOCK_VIEW', 'STOCK_MANAGE', 'PRODUCTION_MANAGE', 'POS_MANAGE', 'SALES_VIEW', 'FINANCE_VIEW'];
    const nav = navFor({ ...a, permissions: { ...a.permissions, ...Object.fromEntries(keys.map((k) => [k, 'ACCOUNT'])) }, modules: { STOCK: true, POS: true, SALES: true, FINANCE: true } } as typeof a);
    const pages = nav.groups.flatMap((g) => g.items.map((i) => `${i.label} ${i.to}`));
    expect(pages).toEqual(expect.arrayContaining([
      'Stok durumu /panel/stok/durum', 'Reçeteler /panel/stok/receteler', 'Satın alma /panel/stok/satin-alma', 'Üretim /panel/stok/uretim',
      'Satıştan düşüm /panel/stok/satis-dusumu', 'Faturalar /panel/finans/faturalar', 'Satışlar /panel/satislar', 'Satış kataloğu /panel/satis-ekrani/katalog',
    ]));
  });

  it('yetki ve işletme türü kapıları gruplamadan sonra da geçerli; boş grup düşer', () => {
    const owner = navFor(ownerAccess());
    expect(owner.groups.map((g) => g.id)).toEqual(['genel', 'satis', 'satis-ekrani', 'personel', 'muhasebe', 'raporlar', 'entegrasyon', 'yonetim', 'yardim']);
    expect(owner.groups.find((g) => g.id === 'qr')).toBeUndefined();
    const labels = owner.groups.flatMap((g) => g.items.map((i) => i.label));
    // İşletme türüne göre ya "İşletme bilgileri" ya "İşletmeler" çıkar, ikisi birden asla.
    expect(labels.filter((l) => l === 'İşletme bilgileri' || l === 'İşletmeler')).toHaveLength(1);
    const staff = navFor(staffAccess()).groups.flatMap((g) => g.items.map((i) => i.to));
    expect(staff).not.toContain('/panel/kisiler');
    expect(staff).not.toContain('/panel/market');
  });

  it('işletmenin ortak ayarları, izni yalnız kendi şubesinde geçen müdürün menüsünde görünmez', () => {
    const a = ownerAccess();
    const links = (scope: 'BUSINESS' | 'BRANCH') =>
      navFor({ ...a, permissions: { ...a.permissions, POS_MANAGE: scope }, modules: { ...a.modules, POS: true } } as typeof a).groups.flatMap((g) => g.items.map((i) => i.to));
    const shared = ['ayarlar', 'odeme-yontemleri', 'islem-kurallari', 'promosyonlar', 'fis-sablonlari', 'etiketler'].map((x) => '/panel/satis-ekrani/' + x);
    expect(links('BUSINESS')).toEqual(expect.arrayContaining(shared));
    const branch = links('BRANCH');
    // Kendi şubesinin kayıtlarını okuyabilir.
    expect(branch).toEqual(expect.arrayContaining(['/panel/satis-ekrani/islem-gunlugu', '/panel/satis-ekrani/onaylar/gecmis']));
    expect(branch.filter((x) => shared.includes(x))).toEqual([]);
    expect(branch).toEqual(expect.arrayContaining(['/panel/satis-ekrani/salon', '/panel/satis-ekrani/terminaller', '/panel/satis-ekrani/tukenenler']));
  });
});

describe('açılır menü', () => {
  async function openMenu() {
    await userEvent.click(await screen.findByRole('button', { name: 'Menüyü aç' }));
    return screen.findByRole('navigation', { name: 'Ana menü' });
  }

  it('etkin sayfanın grubu kendiliğinden açık, diğerleri kapalı; açılan grup hatırlanır', async () => {
    const first = renderApp('/panel/kisiler', { ...signedIn, routes: signedInRoutes(ownerAccess()) });
    let nav = await openMenu();
    expect(within(nav).getByRole('button', { name: 'Personel' })).toHaveAttribute('aria-expanded', 'true');
    const sales = within(nav).getByRole('button', { name: 'Satış ve kasa' });
    expect(sales).toHaveAttribute('aria-expanded', 'false');
    expect(within(nav).queryByRole('link', { name: 'Satışlar' })).not.toBeInTheDocument();
    await userEvent.click(sales);
    expect(sales).toHaveAttribute('aria-expanded', 'true');
    expect(await within(nav).findByRole('link', { name: 'Satışlar' })).toBeVisible();
    expect(readOpenGroups('m-owner')).toContain('satis');
    first.unmount();

    renderApp('/panel', { ...signedIn, routes: signedInRoutes(ownerAccess()) });
    nav = await openMenu();
    expect(within(nav).getByRole('button', { name: 'Satış ve kasa' })).toHaveAttribute('aria-expanded', 'true');
    // Çalışırken açık kalan grup da hatırlanır; hiç açılmamış grup kapalı gelir.
    expect(within(nav).getByRole('button', { name: 'Personel' })).toHaveAttribute('aria-expanded', 'true');
    expect(within(nav).getByRole('button', { name: 'Yönetim' })).toHaveAttribute('aria-expanded', 'false');
    // Sabit grup (Genel) daraltılamaz ve hep görünür.
    expect(within(nav).getByRole('link', { name: 'Genel bakış' })).toBeVisible();
  });

  it('"Bütün grupları daralt" yalnız etkin grubu açık bırakır', async () => {
    writeOpenGroups('m-owner', ['satis', 'yonetim']);
    renderApp('/panel/kisiler', { ...signedIn, routes: signedInRoutes(ownerAccess()) });
    const nav = await openMenu();
    await userEvent.click(within(nav).getByRole('button', { name: 'Bütün grupları daralt' }));
    expect(within(nav).getByRole('button', { name: 'Satış ve kasa' })).toHaveAttribute('aria-expanded', 'false');
    expect(within(nav).getByRole('button', { name: 'Personel' })).toHaveAttribute('aria-expanded', 'true');
    expect(readOpenGroups('m-owner')).toEqual(['personel']);
  });

  it('menü süzgeci eşleşen sayfaları grupları açarak gösterir; sonuç yoksa genel aramaya yönlendirir', async () => {
    renderApp('/panel', { ...signedIn, routes: signedInRoutes(ownerAccess()) });
    const nav = await openMenu();
    const box = within(nav).getByRole('searchbox', { name: 'Menüde ara' });
    await userEvent.type(box, 'puantaj');
    expect(within(nav).getByRole('link', { name: 'Puantaj' })).toBeVisible();
    expect(within(nav).queryByRole('button', { name: 'Satış ve kasa' })).not.toBeInTheDocument();
    await userEvent.clear(box);
    await userEvent.type(box, 'qqqq');
    expect(within(nav).getByText('Menüde "qqqq" ile eşleşen sayfa yok.')).toBeInTheDocument();
    await userEvent.click(within(nav).getByRole('button', { name: /Her yerde ara/ }));
    expect(await screen.findByRole('combobox', { name: 'Komut paletinde ara' })).toBeInTheDocument();
  });

  it('palet boş aramada son açılan sayfaları gösterir', async () => {
    pushRecent('m-owner', '/panel/puantaj');
    pushRecent('m-owner', '/panel/bilinmeyen-sayfa');
    renderApp('/panel', { ...signedIn, routes: signedInRoutes(ownerAccess()) });
    await screen.findByRole('button', { name: 'Menüyü aç' });
    await userEvent.keyboard('{Control>}k{/Control}');
    const list = await screen.findByRole('listbox');
    expect(within(list).getByText('Son açılanlar')).toBeInTheDocument();
    const options = within(list).getAllByRole('option').map((o) => o.textContent);
    expect(options.some((t) => t?.startsWith('Genel bakış'))).toBe(true);
    expect(options.some((t) => t?.startsWith('Puantaj'))).toBe(true);
    expect(options.some((t) => t?.includes('bilinmeyen'))).toBe(false);
  });
});

describe('sayfa rehberi çipi', () => {
  it('turu olan sayfada süreyi gösterir, kartından başlatılır ve atlanır', async () => {
    const progress = { suggestionsOff: true, items: [], done: 0 };
    const { api } = renderApp('/panel/kisiler', {
      ...signedIn,
      routes: { ...signedInRoutes(ownerAccess()), 'GET /guides/progress': progress, 'PUT /guides/progress/kisiler': { ...progress, items: [{ guideKey: 'kisiler', status: 'SKIPPED', step: 0, remindAt: null, completedAt: null, updatedAt: '2026-12-21T00:00:00Z', suggest: false }] } },
    });
    const chip = await screen.findByTestId('page-guide');
    expect(chip).toHaveAccessibleName(/Sayfa rehberi: .*, ~\d+ dk, bitirilmedi/);
    await userEvent.click(chip);
    const card = await screen.findByRole('dialog');
    expect(within(card).getByRole('button', { name: 'Başlat' })).toBeInTheDocument();
    expect(within(card).getByRole('link', { name: 'Tüm rehberler' })).toHaveAttribute('href', '/panel/rehberler');
    const key = api.find('GET', '/guides/progress').length;
    expect(key).toBeGreaterThan(0);
    await userEvent.click(within(card).getByRole('button', { name: 'Atla' }));
    await waitFor(() => expect(api.calls.some((c) => c.method === 'PUT' && c.path.startsWith('/guides/progress/'))).toBe(true));
    const put = api.calls.find((c) => c.method === 'PUT' && c.path.startsWith('/guides/progress/'))!;
    expect(put.body).toMatchObject({ status: 'SKIPPED' });
  });

  it('elle yazılmış turu olmayan sayfada menüden türeyen kısa sayfa tanıtımı çipi çıkar', async () => {
    renderApp('/panel/kisiler/u-1', { ...signedIn, routes: { ...signedInRoutes(ownerAccess()), 'GET /guides/progress': { suggestionsOff: true, items: [], done: 0 } } });
    const chip = await screen.findByTestId('page-guide');
    expect(chip).toHaveAccessibleName(/Sayfa rehberi: Kişiler,/);
    await userEvent.click(chip);
    const card = await screen.findByRole('dialog');
    expect(within(card).getByText('Kısa sayfa tanıtımı')).toBeInTheDocument();
  });
});

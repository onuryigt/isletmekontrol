/** Satış kataloğu listesinde süzgeç ve sütun seçimi; toplu fiyatta tutar ve istisna. */
import { fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';

import type { MyAccess } from '../../../api/types';
import type { MenuAdmin, MenuItem as PosMenuItem } from '../../../lib/pos';
import { applyAmount, parseAmount } from '../../../lib/posCatalog';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, ownerAccess, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const PATH = '/panel/satis-ekrani/katalog';
const CAT = '88888888-8888-4888-8888-888888888888';
const id = (n: number) => `77777777-7777-4777-8777-77777777777${n}`;

const item = (n: number, name: string, over: Partial<PosMenuItem> = {}): PosMenuItem => ({
  id: id(n), name, code: null, barcode: null, productKey: name, menuCategoryId: CAT, productCategoryId: null, price: 8500, taxRateBp: 1000, color: null, sortOrder: n,
  active: true, archived: false, updatedByName: null, updatedAt: '2026-12-10T09:00:00.000Z', recipe: null, marginBp: null, branchPrices: [], kind: 'ITEM',
  optionGroupIds: [], setSlots: [], setCost: null, saleUnit: 'PIECE', imageUrl: null, barcodes: [], nameI18n: {}, scheduledPrices: [], ...over,
});

const menu: MenuAdmin = {
  business: { id: BUSINESS_ID, name: 'Yılmaz Kafe', currency: 'TRY' },
  canEditCatalog: true,
  branches: [{ id: BRANCH_ID, name: 'Kadıköy', editable: true }],
  productCategories: [],
  categories: [{ id: CAT, name: 'Kahveler', color: null, sortOrder: 0, productCategoryId: null, archived: false, itemCount: 4, parentId: null, showOnPos: true, nameI18n: {} }],
  items: [
    item(1, 'Latte', { barcode: '8690000000017', recipe: { id: 'r1', name: 'Latte', cost: 2000, incomplete: false } }),
    item(2, 'Bira', { taxRateBp: 2000, active: false }),
    item(3, 'Peynir', { taxRateBp: 100, saleUnit: 'KG', price: 300 }),
    item(4, 'Kahvaltı menüsü', { kind: 'SET' }),
  ],
};

const routes = () => {
  const a = ownerAccess();
  return {
    ...signedInRoutes({ ...a, permissions: { ...a.permissions, POS_MANAGE: 'ACCOUNT', POS_SELL: 'ACCOUNT' }, modules: { POS: true } } as MyAccess),
    'GET /me/branches': [{ id: BRANCH_ID, name: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe' }],
    'GET /pos/menu': menu,
    'GET /pos/menu/link-options': { recipes: [], soldProducts: [] },
    'GET /pos/option-groups': { groups: [] },
    'GET /pos/set-slots': { slots: [] },
    'GET /pos/menu/sales': { days: 30, items: [] },
  };
};

const names = () => within(screen.getByRole('table', { name: 'Ürünler' })).getAllByRole('row').slice(1).map((r) => within(r).getAllByRole('link')[0].textContent);
const pick = async (user: ReturnType<typeof userEvent.setup>, label: string, option: string) => {
  await user.click(screen.getByLabelText(label));
  await user.click(await screen.findByRole('option', { name: option }));
};

beforeEach(() => localStorage.clear());

describe('ürün listesi süzgeçleri', () => {
  it('KDV, tür, satış durumu ve reçeteye göre süzer; süzgeç adreste kalır, temizlenir', async () => {
    const user = userEvent.setup();
    renderApp(PATH, { ...signedIn, routes: routes() });
    await screen.findByRole('table', { name: 'Ürünler' });
    expect(names()).toEqual(['Latte', 'Bira', 'Peynir', 'Kahvaltı menüsü']);

    await user.click(screen.getByRole('button', { name: 'Süzgeçler' }));
    await pick(user, 'KDV oranı', '%20');
    expect(names()).toEqual(['Bira']);
    expect(screen.getByTestId('location').getAttribute('data-search')).toContain('kdv=2000');
    await pick(user, 'KDV oranı', 'Bütün oranlar');

    await pick(user, 'Ürün türü', 'Menü');
    expect(names()).toEqual(['Kahvaltı menüsü']);
    expect(screen.getByText('KDV bileşenlerden')).toBeInTheDocument();
    await pick(user, 'Ürün türü', 'Kilogramla satılan');
    expect(names()).toEqual(['Peynir']);
    await pick(user, 'Ürün türü', 'Bütün türler');

    await pick(user, 'Satış durumu', 'Satışa kapalı');
    expect(names()).toEqual(['Bira']);
    await pick(user, 'Reçete', 'Reçetesi yok');
    expect(names()).toEqual(['Bira']);
    expect(screen.getByRole('button', { name: 'Süzgeçler (2)' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Süzgeçleri temizle' }));
    expect(names()).toHaveLength(4);
    // Menü ürününün reçetesi bileşenlerindendir; reçetesiz sayılmaz.
    await pick(user, 'Reçete', 'Reçetesi yok');
    expect(names()).toEqual(['Bira', 'Peynir']);
  });

  it('süzgeç açıkken sıralama kapanır; yoksa gizli ürünlerin sırası bozulurdu', async () => {
    renderApp(`${PATH}?kategori=${CAT}&kdv=1000`, { ...signedIn, routes: routes() });
    await screen.findByRole('table', { name: 'Ürünler' });
    // Menü ürününün KDV'si bileşenlerindendir; tek orana girmez.
    expect(names()).toEqual(['Latte']);
    expect(screen.getByText('Aramadayken ya da süzerken sıralama kapalı.')).toBeInTheDocument();
    // Süzgeçle açılan bağlantıda panel kendiliğinden görünür.
    expect(screen.getByLabelText('KDV oranı')).toBeVisible();
  });
});

describe('sütun seçimi', () => {
  it('sütun gizlenir ve eklenir; seçim sonraki açılışta hatırlanır', async () => {
    const user = userEvent.setup();
    const first = renderApp(PATH, { ...signedIn, routes: routes() });
    const heads = () => within(screen.getByRole('table', { name: 'Ürünler' })).getAllByRole('columnheader').map((h) => h.textContent);
    await screen.findByRole('table', { name: 'Ürünler' });
    expect(heads()).toEqual(['Ürün', 'Kategori', 'Fiyat · KDV', 'Maliyet ve marj', 'Satışta', 'İşlemler']);

    await user.click(screen.getByRole('button', { name: 'Sütunlar' }));
    const list = await screen.findByRole('menu', { name: 'Sütunlar' });
    await user.click(within(list).getByRole('menuitemcheckbox', { name: 'Maliyet ve marj' }));
    await user.click(within(list).getByRole('menuitemcheckbox', { name: 'Barkod' }));
    await user.keyboard('{Escape}');
    expect(heads()).toEqual(['Ürün', 'Kategori', 'Barkod', 'Fiyat · KDV', 'Satışta', 'İşlemler']);
    expect(screen.getByRole('cell', { name: '8690000000017' })).toBeInTheDocument();
    first.unmount();

    renderApp(PATH, { ...signedIn, routes: routes() });
    await screen.findByRole('table', { name: 'Ürünler' });
    expect(heads()).toEqual(['Ürün', 'Kategori', 'Barkod', 'Fiyat · KDV', 'Satışta', 'İşlemler']);
  });
});

describe('toplu fiyatta tutar', () => {
  it('tutar okunur ve yuvarlanır', () => {
    expect(parseAmount('5')).toBe(500);
    expect(parseAmount('-2,50')).toBe(-250);
    expect(parseAmount('−1 TL')).toBe(-100);
    expect(parseAmount('1.250,00')).toBe(125000);
    expect(parseAmount('-1.250')).toBe(-125000);
    expect(parseAmount('0')).toBeNull();
    expect(parseAmount('beş')).toBeNull();
    expect(applyAmount(4520, 500, 50)).toBe(5000);
    expect(applyAmount(4520, 500)).toBe(5020);
    // Fiyatı sıfıra ya da altına indiren indirim uygulanmaz.
    expect(applyAmount(300, -300)).toBeNull();
    expect(applyAmount(300, -500, 50)).toBeNull();
    // Yuvarlama kalan fiyatı sıfırlamaz.
    expect(applyAmount(300, -290, 100)).toBe(100);
  });

  it('listelenenlerin hepsi seçilir, istisna çıkarılır, tutar uygulanır; sıfıra inecek ürün değişmez ve söylenir', async () => {
    const user = userEvent.setup();
    renderApp(`${PATH}?gorunum=toplu`, { ...signedIn, routes: routes() });
    await screen.findByRole('table', { name: 'Kahveler ürünleri' });
    // Menü ürününün fiyatı da elle değişir ama toplu seçime girmez.
    await user.click(screen.getByRole('button', { name: 'Listelenen 3 ürünü seç' }));
    expect(screen.getByText('Seçili 3 ürüne')).toBeInTheDocument();
    await user.click(screen.getByRole('checkbox', { name: 'Bira seç' }));

    await pick(user, 'Değişiklik türü', 'Tutar (TL)');
    fireEvent.change(screen.getByLabelText('Tutar'), { target: { value: '-3' } });
    await user.click(screen.getByRole('button', { name: 'Uygula' }));
    expect(screen.getByLabelText('Latte: fiyat')).toHaveValue('82');
    expect(screen.getByLabelText('Bira: fiyat')).toHaveValue('85');
    expect(screen.getByLabelText('Peynir: fiyat')).toHaveValue('3');
    expect(screen.getByRole('alert')).toHaveTextContent('1 ürünün fiyatı sıfıra ya da altına ineceği için değişmedi: Peynir');

    await user.click(screen.getByRole('button', { name: 'Seçimi temizle' }));
    expect(screen.getByText('Seçili 0 ürüne')).toBeInTheDocument();
  });

  it('Uygula iki kez basılınca artış bir kez girer, ne uygulandığı yazılır', async () => {
    const user = userEvent.setup();
    renderApp(`${PATH}?gorunum=toplu`, { ...signedIn, routes: routes() });
    await screen.findByRole('table', { name: 'Kahveler ürünleri' });
    await user.click(screen.getByRole('checkbox', { name: 'Latte seç' }));
    await pick(user, 'Değişiklik türü', 'Tutar (TL)');
    fireEvent.change(screen.getByLabelText('Tutar'), { target: { value: '5' } });
    await user.dblClick(screen.getByRole('button', { name: 'Uygula' }));
    expect(screen.getByLabelText('Latte: fiyat')).toHaveValue('90');
    expect(screen.getByLabelText('Tutar')).toHaveValue('');
    expect(screen.getByText('1 ürüne uygulandı: +5 TL. Kaydetmeden geçerli olmaz.')).toBeVisible();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});

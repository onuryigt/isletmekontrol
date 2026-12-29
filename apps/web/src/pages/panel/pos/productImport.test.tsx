/** Excel ile yeni ürün içe aktarma ve tam katalog dışa aktarımı (panel). */
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { MyAccess } from '../../../api/types';
import type { MenuAdmin } from '../../../lib/pos';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, type FakeRequest, ownerAccess, reply, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';
import { mapProductHeaders, productImportRows, productMappingProblem, productTextColumns, type ProductImportResult } from './productImport';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const PATH = '/panel/satis-ekrani/katalog';
const CAT = '88888888-8888-4888-8888-888888888888';

function posAccess(): MyAccess {
  const a = ownerAccess();
  return { ...a, permissions: { ...a.permissions, POS_MANAGE: 'ACCOUNT', POS_SELL: 'ACCOUNT' }, modules: { POS: true } } as MyAccess;
}

const menu: MenuAdmin = {
  business: { id: BUSINESS_ID, name: 'Yılmaz Kafe', currency: 'TRY' },
  canEditCatalog: true,
  branches: [{ id: BRANCH_ID, name: 'Kadıköy', editable: true }],
  productCategories: [],
  categories: [{ id: CAT, name: 'Kahveler', color: null, sortOrder: 0, productCategoryId: null, archived: false, itemCount: 0, parentId: null, showOnPos: true, nameI18n: {} }],
  items: [],
};

const routes = (extra: Record<string, unknown> = {}) => ({
  ...signedInRoutes(posAccess()),
  'GET /me/branches': [{ id: BRANCH_ID, name: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe' }],
  'GET /pos/menu': menu,
  'GET /pos/menu/link-options': { recipes: [], soldProducts: [] },
  'GET /pos/option-groups': { groups: [] },
  'GET /pos/set-slots': { slots: [] },
  ...extra,
});

const preview: ProductImportResult = {
  summary: { create: 2, exists: 1, errors: 1, newCategories: 2 },
  rows: [
    { row: 2, status: 'create', name: 'Americano', category: 'Kahveler', newCategory: false, price: 7550, taxRateBp: 1000, unit: 'PIECE', message: null },
    { row: 3, status: 'create', name: 'Kola', category: 'İçecekler › Meşrubat', newCategory: true, price: 4000, taxRateBp: 2000, unit: 'PIECE', message: null },
    { row: 4, status: 'exists', name: 'Latte', category: 'Kahveler', newCategory: false, price: 9000, taxRateBp: 1000, unit: 'PIECE', message: '"Latte" zaten katalogda; atlanır.' },
    { row: 5, status: 'error', name: 'Simit', category: null, newCategory: false, price: null, taxRateBp: null, unit: null, message: 'Kategori boş.' },
  ],
  newCategories: [
    { name: 'İçecekler', parent: null },
    { name: 'Meşrubat', parent: 'İçecekler' },
  ],
  created: 0,
  categoriesCreated: 0,
};

async function openTab(user: ReturnType<typeof userEvent.setup>, tab: string) {
  await user.click(await screen.findByRole('button', { name: 'Excel ile fiyat' }));
  await screen.findByRole('dialog', { name: 'Excel ile fiyat' });
  await user.click(screen.getByRole('tab', { name: tab }));
}

describe('ürün içe aktarma: başlık ve satırlar', () => {
  it('başlıkları eşler (Alt kategori Kategori ile karışmaz), eksik zorunlu sütunu söyler', () => {
    const m = mapProductHeaders(['Üst kategori', 'Alt kategori', 'Ürün adı', 'Barkod', 'Ek barkodlar', 'Birim', 'Satış fiyatı', 'KDV oranı']);
    expect(m).toEqual({ category: 0, subCategory: 1, name: 2, barcode: 3, extraBarcodes: 4, unit: 5, price: 6, tax: 7 });
    expect(productMappingProblem(m)).toBeNull();
    expect(productMappingProblem(mapProductHeaders(['Ürün', 'Barkod']))).toBe('Dosyada "Fiyat (TL)", "Kategori" sütunları yok. Örnek dosyadaki başlıkları kullanın.');
    const rows = productImportRows(
      [
        ['Kategori', 'Ürün', 'Barkod', 'Fiyat'],
        ['Kahveler', 'Latte', 8690000000017, 85.5],
        [null, null, null, null],
        ['Tatlı', ' Sütlaç ', null, '60,00'],
      ],
      mapProductHeaders(['Kategori', 'Ürün', 'Barkod', 'Fiyat']),
    );
    expect(rows).toEqual([
      { row: 2, category: 'Kahveler', name: 'Latte', barcode: '8690000000017', price: 85.5 },
      { row: 4, category: 'Tatlı', name: 'Sütlaç', barcode: null, price: '60,00' },
    ]);
  });

  it('dışa aktarımdaki dil sütunlarını okur; boş hücre ve bilinmeyen dil gönderilmez', () => {
    const headers = ['Kategori', 'Ürün', 'Fiyat', 'Ürün (de)', 'Açıklama (de)', 'Ürün (AR)', 'Ürün (xx)'];
    expect(mapProductHeaders(headers)).toEqual({ category: 0, name: 1, price: 2 });
    expect(productTextColumns(headers).map((c) => c.label)).toEqual(['Ürün (de)', 'Açıklama (de)', 'Ürün (ar)']);
    expect(productImportRows([headers, ['Çaylar', 'Çay', 40, 'Tee', 'Schwarz', 'شاي', 'Te'], ['Çaylar', 'Ihlamur', 50, null, ' ', null, null]], mapProductHeaders(headers))).toEqual([
      { row: 2, category: 'Çaylar', name: 'Çay', price: 40, nameI18n: { de: 'Tee', ar: 'شاي' }, descriptionI18n: { de: 'Schwarz' } },
      { row: 3, category: 'Çaylar', name: 'Ihlamur', price: 50 },
    ]);
  });
});

describe('Excel ile ürün içe aktarma (panel)', () => {
  it('dosyayı okur, ön izler (yeni kategoriler, satır no ve neden), yalnız geçerlileri içe alır', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(PATH, {
      ...signedIn,
      routes: routes({ 'POST /pos/menu/items-import': (r: FakeRequest) => (r.body.dryRun ? preview : { ...preview, created: 2, categoriesCreated: 2 }) }),
    });
    await openTab(user, 'Yeni ürünleri içe al');
    const dialog = await screen.findByRole('dialog', { name: 'Excel ile ürün içe aktarma' });
    const d = within(dialog);
    expect(d.getByRole('button', { name: 'Örnek dosyayı indir' })).toBeInTheDocument();

    const csv = ['Kategori;Alt kategori;Ürün;Fiyat (TL);KDV (%)', 'Kahveler;;Americano;75,50;10', 'İçecekler;Meşrubat;Kola;40;20', 'Kahveler;;Latte;90;10', ';;Simit;20;10'].join('\n');
    fireEvent.change(d.getByLabelText('Ürün dosyası'), { target: { files: [new File([csv], 'urunler.csv', { type: 'text/csv' })] } });
    expect(await d.findByText(/Tanınan sütunlar: Kategori, Alt kategori, Ürün, Fiyat \(TL\), KDV \(%\)/)).toBeInTheDocument();
    await user.click(await d.findByRole('button', { name: 'Ön izle (4 satır)' }));
    await waitFor(() => expect(api.find('POST', '/pos/menu/items-import')).toHaveLength(1));
    const dry = api.find('POST', '/pos/menu/items-import')[0].body;
    expect(dry).toMatchObject({ businessId: BUSINESS_ID, dryRun: true });
    expect(dry.rows[1]).toEqual({ row: 3, category: 'İçecekler', subCategory: 'Meşrubat', name: 'Kola', price: '40', taxPercent: '20' });

    const summary = await d.findByLabelText('İçe aktarma özeti');
    expect(summary).toHaveTextContent('2 eklenecek');
    expect(summary).toHaveTextContent('1 zaten var');
    expect(summary).toHaveTextContent('1 hatalı');
    expect(d.getByText('Oluşturulacak kategoriler: İçecekler, İçecekler › Meşrubat')).toBeInTheDocument();
    const creates = d.getByRole('table', { name: 'Eklenecek ürün satırları' });
    expect(within(creates).getByText('İçecekler › Meşrubat · yeni')).toBeInTheDocument();
    expect(within(creates).getByText('₺75,50')).toBeInTheDocument();
    await user.click(d.getByRole('tab', { name: 'Hatalı (1)' }));
    const errors = d.getByRole('table', { name: 'Hatalı ürün satırları' });
    expect(within(errors).getByText('5')).toBeInTheDocument();
    expect(within(errors).getByText('Kategori boş.')).toBeInTheDocument();

    await user.click(d.getByRole('button', { name: 'İçe al (2 ürün)' }));
    await waitFor(() => expect(api.find('POST', '/pos/menu/items-import')).toHaveLength(2));
    expect(api.find('POST', '/pos/menu/items-import')[1].body).toMatchObject({ dryRun: false });
    expect(await d.findByText(/2 ürün eklendi, 2 kategori oluşturuldu; 1 ürün zaten vardı; 1 hatalı satır atlandı\./)).toBeInTheDocument();
  });

  it('5.000 satır ön izlenebilir; 5.001 satırlık dosya sunucuya gitmeden reddedilir', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(PATH, { ...signedIn, routes: routes({ 'POST /pos/menu/items-import': preview }) });
    await openTab(user, 'Yeni ürünleri içe al');
    const d = within(await screen.findByRole('dialog', { name: 'Excel ile ürün içe aktarma' }));
    const file = (n: number) => new File([['Kategori;Ürün;Fiyat', ...Array.from({ length: n }, (_, i) => `Kahveler;Ürün ${i + 1};10`)].join('\n')], `u${n}.csv`, { type: 'text/csv' });
    fireEvent.change(d.getByLabelText('Ürün dosyası'), { target: { files: [file(5001)] } });
    expect(await d.findByText('Dosyada 5001 satır var; bir seferde en çok 5000 satır alınır.')).toBeInTheDocument();
    expect(d.queryByRole('button', { name: /^Ön izle/ })?.hasAttribute('disabled') ?? true).toBe(true);
    fireEvent.change(d.getByLabelText('Ürün dosyası'), { target: { files: [file(5000)] } });
    await user.click(await d.findByRole('button', { name: 'Ön izle (5000 satır)' }));
    await waitFor(() => expect(api.find('POST', '/pos/menu/items-import')).toHaveLength(1));
    expect(api.find('POST', '/pos/menu/items-import')[0].body.rows).toHaveLength(5000);
  });

  it('zorunlu sütun eksikse sunucuya gitmez; iki dosya bırakılırsa uyarır', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(PATH, { ...signedIn, routes: routes({ 'POST /pos/menu/items-import': preview }) });
    await openTab(user, 'Yeni ürünleri içe al');
    const dialog = await screen.findByRole('dialog', { name: 'Excel ile ürün içe aktarma' });
    fireEvent.change(within(dialog).getByLabelText('Ürün dosyası'), { target: { files: [new File(['Ürün;Barkod\nLatte;123'], 'eksik.csv')] } });
    // Eksik zorunlu alanı artık ortak sütun eşleme aracı söyler.
    expect(await within(dialog).findByText(/Zorunlu alan seçilmedi: (?=.*Fiyat \(TL\))(?=.*Kategori)/)).toBeInTheDocument();
    const file = new File(['Kategori;Ürün;Fiyat\nKahve;Latte;90'], 'a.csv');
    fireEvent.drop(within(dialog).getByRole('group', { name: 'Ürün dosyası bırakma alanı' }), { dataTransfer: { files: [file, file] } });
    expect(await within(dialog).findByText('Her seferinde bir ürün dosyası bırakın.')).toBeInTheDocument();
    expect(api.find('POST', '/pos/menu/items-import')).toHaveLength(0);
  });
});

describe('Kataloğu dışa aktar (panel)', () => {
  it('Excel ve CSV indirir; arşivdekiler isteğe bağlı', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(PATH, { ...signedIn, routes: routes({ 'GET /pos/menu/export': 'dosya' }) });
    await openTab(user, 'Kataloğu dışa aktar');
    const dialog = await screen.findByRole('dialog', { name: 'Kataloğu dışa aktar' });
    const d = within(dialog);
    await user.click(d.getByRole('button', { name: "Kataloğu Excel'e aktar" }));
    await waitFor(() => expect(api.find('GET', '/pos/menu/export')).toHaveLength(1));
    let q = api.find('GET', '/pos/menu/export')[0].query;
    expect([q.get('businessId'), q.get('format'), q.get('includeArchived')]).toEqual([BUSINESS_ID, 'xlsx', null]);
    await user.click(d.getByRole('checkbox', { name: 'Arşivdeki ürün ve kategorileri de ekle' }));
    await user.click(d.getByRole('button', { name: 'CSV olarak indir' }));
    await waitFor(() => expect(api.find('GET', '/pos/menu/export')).toHaveLength(2));
    q = api.find('GET', '/pos/menu/export')[1].query;
    expect([q.get('format'), q.get('includeArchived')]).toEqual(['csv', 'true']);
  });

  it('indirme hatasını gösterir', async () => {
    const user = userEvent.setup();
    renderApp(PATH, { ...signedIn, routes: routes({ 'GET /pos/menu/export': reply(403, { message: 'Bu işletmenin satış kataloğunu görme yetkiniz yok.' }) }) });
    await openTab(user, 'Kataloğu dışa aktar');
    const dialog = await screen.findByRole('dialog', { name: 'Kataloğu dışa aktar' });
    await user.click(within(dialog).getByRole('button', { name: "Kataloğu Excel'e aktar" }));
    expect(await within(dialog).findByText(/görme yetkiniz yok/)).toBeInTheDocument();
  });
});

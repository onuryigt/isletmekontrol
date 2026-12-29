import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { MyAccess } from '../../../api/types';
import { notificationTarget } from '../../../components/NotificationBell';
import { isManager } from '../../../lib/permissions';
import {
  convertQty,
  costChangePct,
  criticalRatio,
  findByCode,
  fmtQty,
  fmtUnitCost,
  importReportCsv,
  mapImportRows,
  matchProduct,
  parseQty,
  presetRange,
  productPath,
  qtyInput,
  shiftDay,
  showQty,
  stockQs,
} from '../../../lib/stock';
import { BRANCH_ID, BUSINESS_ID, type FakeRequest, ownerAccess, reply, signedInRoutes, staffAccess } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';
import { visibleCards } from '../../staff/StaffHome';
import { navFor } from '../PanelLayout';
import { kurusOf, sortRows, tlInput, unitsOfFamily } from './common';
import { lineTotal } from './EntriesPage';
import { ADET, baseRoutes, branchManagerAccess, G, KG, KOLI, lookup, meta, movement, overview, product, productList, signedIn, stockAccess, wasteOnlyAccess, WH_BAR, WH_MAIN } from './fixtures';
import { signedQty } from './MovementsPage';

describe('stok yardımcıları', () => {
  it('miktar metni sayıya, sayı gösterim birimine çevrilir', () => {
    expect(parseQty('12,5')).toBe(12.5);
    expect(parseQty('1.250,75')).toBe(1250.75);
    expect(parseQty('2,125')).toBe(2.125);
    // Noktalı üç hane 2125 mi 2,125 mi belli değil: kaydedilmez.
    expect(parseQty('2.125')).toBeNull();
    expect(parseQty('0')).toBe(0);
    expect(parseQty('')).toBeNull();
    expect(parseQty('-3')).toBeNull();
    expect(parseQty('1,23456')).toBeNull();
    expect(parseQty('abc')).toBeNull();
    expect(qtyInput(12.5)).toBe('12,5');
    expect(qtyInput(null)).toBe('');
    expect(fmtQty(1250.5)).toBe('1.250,5');
    expect(convertQty(2, KOLI, ADET)).toBe(48);
    expect(convertQty(2500, G, KG)).toBe(2.5);
    expect(showQty(2500, G, KG)).toBe('2,5 kg');
    expect(showQty(48, ADET, null)).toBe('48 adet');
    // Gösterim birimi başka ailedeyse yok sayılır.
    expect(showQty(48, ADET, KG)).toBe('48 adet');
    expect(signedQty(25000, 'g')).toBe('+25.000 g');
    expect(signedQty(-3, 'adet')).toBe('-3 adet');
    expect(fmtUnitCost(null)).toBe('–');
    expect(fmtUnitCost(2.5)).toMatch(/0,025/);
    expect(unitsOfFamily([KG, G, ADET], 'WEIGHT', 'u-kg').map((u) => u.abbreviation)).toEqual(['kg', 'g']);
  });

  it('tutar, satır tutarı ve fiyat değişimi', () => {
    expect(kurusOf('1.250,50')).toBe(125050);
    expect(kurusOf('abc')).toBeNull();
    expect(tlInput(125050)).toBe('1250,50');
    expect(lineTotal('2,5', '40')).toBe(10000);
    expect(lineTotal('', '40')).toBeNull();
    expect(lineTotal('2', '')).toBeNull();
    expect(costChangePct(100, 110)).toBe(10);
    expect(costChangePct(200, 150)).toBe(-25);
    expect(costChangePct(null, 150)).toBeNull();
    expect(costChangePct(0, 150)).toBeNull();
    expect(criticalRatio(2500, 5000)).toBe(0.5);
    expect(criticalRatio(2500, null)).toBeNull();
  });

  it('tarih aralıkları, sorgu ve adresler', () => {
    expect(shiftDay('2026-12-01', -1)).toBe('2026-11-30');
    // 13 Aralık 2026 pazar: hafta pazartesi (7 Aralık) başlar.
    expect(presetRange('week', '2026-12-13')).toEqual({ from: '2026-12-07', to: '2026-12-13' });
    expect(presetRange('month', '2026-12-13')).toEqual({ from: '2026-12-01', to: '2026-12-13' });
    expect(presetRange('last30', '2026-12-13')).toEqual({ from: '2026-11-14', to: '2026-12-13' });
    expect(presetRange('today', '2026-12-13')).toEqual({ from: '2026-12-13', to: '2026-12-13' });
    expect(stockQs({ branchId: '', critical: false, q: 'un', page: 2, archived: true, x: undefined })).toBe('?q=un&page=2&archived=true');
    expect(stockQs({})).toBe('');
    expect(productPath('p-1')).toBe('/panel/stok/urunler/p-1');
    expect(productPath('p-1', 'hareketler')).toBe('/panel/stok/urunler/p-1?sekme=hareketler');
    expect(sortRows([{ n: 'Çay', v: 2 }, { n: 'Ayran', v: null }, { n: 'Un', v: 1 }], { key: 'v', dir: 'asc' }, (r) => r.v).map((r) => r.n)).toEqual(['Un', 'Çay', 'Ayran']);
    expect(sortRows([{ n: 'Çay' }, { n: 'Ayran' }, { n: 'Un' }], { key: 'n', dir: 'desc' }, (r) => r.n).map((r) => r.n)).toEqual(['Un', 'Çay', 'Ayran']);
  });

  it('barkod ya da stok kodu birebir eşleşince ürün bulunur; arama ad, kod, marka ve barkoda bakar', () => {
    expect(findByCode(lookup.items, '86900024')?.name).toBe('Süt');
    expect(findByCode(lookup.items, ' 86900017 ')?.name).toBe('Un');
    expect(findByCode(lookup.items, 'stk-0002')?.name).toBe('Süt');
    expect(findByCode(lookup.items, '869')).toBeUndefined();
    expect(findByCode(lookup.items, '')).toBeUndefined();
    expect(matchProduct(lookup.items[0], 'söke')).toBe(true);
    expect(matchProduct(lookup.items[0], '900017')).toBe(true);
    expect(matchProduct(lookup.items[0], 'süt')).toBe(false);
    expect(matchProduct(lookup.items[1], '')).toBe(true);
  });

  it('içe aktarma başlıkları eşler, boş satırları atar ve rapor üretir', () => {
    const mapped = mapImportRows(
      [
        ['STOK KODU', 'ürün adı ', 'Renk', 'Kategori'],
        ['STK-1', 'Un', 'beyaz', 'Kuru gıda'],
        [null, '', null, null],
        ['', 'Şeker', null, 'Kuru gıda'],
      ],
      meta.productColumns,
    );
    expect(mapped.rows).toEqual([
      { code: 'STK-1', name: 'Un', category: 'Kuru gıda' },
      { code: '', name: 'Şeker', category: 'Kuru gıda' },
    ]);
    expect(mapped.missing).toEqual(['Stok birimi']);
    expect(mapped.unknown).toEqual(['Renk']);
    const csv = importReportCsv([
      { row: 2, action: 'CREATE', name: 'Un', code: 'STK-1', messages: [] },
      { row: 3, action: 'ERROR', name: 'Şeker', code: '', messages: ['Birim bulunamadı: "çuval".'] },
    ]);
    expect(csv.split('\r\n')).toEqual(['Satır;Stok kodu;Ürün adı;Sonuç;Açıklama', '2;STK-1;Un;Eklenecek;', '3;;Şeker;Hata;"Birim bulunamadı: ""çuval""."']);
  });

  it('kritik stok bildirimi stok durumunu şube ve kritik süzgeciyle açar', () => {
    const link = `/panel/stok/durum?sube=${BRANCH_ID}&kritik=1`;
    expect(notificationTarget({ kind: 'STOCK_CRITICAL', entityType: 'STOCK_PRODUCT', link }, 'panel')).toBe(link);
    expect(notificationTarget({ kind: 'STOCK_CRITICAL', entityType: 'STOCK_PRODUCT', link: 'https://ornek.com/x' }, 'panel')).toBe('/panel/stok/durum');
    expect(notificationTarget({ kind: 'STOCK_CRITICAL', entityType: 'STOCK_PRODUCT', link }, 'staff')).toBeNull();
  });
});

const FULL_STOCK_MENU = [
  'Stok genel bakış',
  'Stok durumu',
  'Stok girişi',
  'Zayi',
  'Ürün kartları',
  'Envanter sayımı',
  'Depo transferi',
  'Ürün talepleri',
  'Satın alma',
  'Reçeteler',
  'Birim maliyetler',
  'Satıştan düşüm',
  'Stok hareketleri',
  'Tüketim',
  'Partiler ve geri çağırma',
  'Stok tanımları',
  'Üretim',
];

describe('stok menüsü', () => {
  const labels = (a: MyAccess) =>
    navFor(a)
      .groups.filter((g) => g.label === 'Stok')
      .flatMap((g) => g.items.map((i) => i.label));

  it('herkes yalnızca izni olan ekranları görür', () => {
    expect(labels(stockAccess())).toEqual(FULL_STOCK_MENU);
    expect(labels(branchManagerAccess())).toEqual(FULL_STOCK_MENU);
    expect(labels(wasteOnlyAccess())).toEqual(['Zayi', 'Stok tanımları']);
    expect(isManager(branchManagerAccess())).toBe(true);
    // Zayi ekranı panelde açılır; personel ana ekranındaki kart da oraya götürür.
    expect(isManager(wasteOnlyAccess())).toBe(true);
    expect(visibleCards(wasteOnlyAccess()).map((c) => c.to)).toContain('/panel/stok/zayi');
    expect(visibleCards(staffAccess()).map((c) => c.key)).not.toContain('waste');
    expect(labels(staffAccess())).toEqual([]);
    // Modül bilgisi olmayan (eski) oturumda izin yoksa grup da yoktur.
    expect(labels(ownerAccess())).toEqual([]);
  });

  it('modül kapalıyken menüde kilitli görünür, sayfa modülün kapalı olduğunu söyler', async () => {
    const off = { ...ownerAccess(), modules: { STOCK: false } } as MyAccess;
    expect(navFor(off).locked.filter((l) => l.module === 'STOCK')).toHaveLength(1);
    expect(navFor(off).groups.some((g) => g.label === 'Stok')).toBe(false);
    expect(navFor({ ...staffAccess(), modules: { STOCK: false } } as MyAccess).locked).toEqual([]);

    renderApp('/panel/stok/durum', { ...signedIn, routes: signedInRoutes(off) });
    expect(await screen.findByText(/Stok modülü bu hesapta kapalı/)).toBeInTheDocument();
  });

  it('izni olmayan kişi stok ekranını açamaz', async () => {
    const { api } = renderApp('/panel/stok/urunler', { ...signedIn, routes: baseRoutes(wasteOnlyAccess()) });
    await waitFor(() => expect(screen.getByTestId('location')).not.toHaveTextContent('/panel/stok/urunler'));
    expect(api.find('GET', '/stock/products')).toHaveLength(0);
  });
});

describe('stok genel bakış', () => {
  it('stok değeri, kritik ürünler, haftanın zayisi ve son hareketler görünür', async () => {
    const { api } = renderApp('/panel/stok/genel', { ...signedIn, routes: { ...baseRoutes(stockAccess()), 'GET /stock/overview': overview() } });
    expect(await screen.findByRole('heading', { name: 'Stok', level: 1 })).toBeInTheDocument();
    const value = await screen.findByRole('region', { name: 'Stok değeri' });
    expect(within(value).getByText(/2\.235,00/)).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Kritik seviyede' })).getByText('1')).toBeInTheDocument();
    // Zayi geçen haftaya göre azaldı.
    const waste = screen.getByRole('region', { name: 'Bu hafta zayi' });
    expect(screen.getByText('Haftanın zayisi: nedene göre')).toBeInTheDocument();
    expect(within(waste).getByText(/135,00/)).toBeInTheDocument();
    expect(within(waste).getByText(/−.*65,00/)).toBeInTheDocument();
    expect(screen.getByText('3.000 / 5.000 g')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Tümünü gör' })).toHaveAttribute('href', '/panel/stok/durum?kritik=1');
    const recent = screen.getByRole('list', { name: 'Son hareketler' });
    expect(within(recent).getByText('+25.000 g')).toBeInTheDocument();
    expect(within(recent).getByText('-3 adet')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Stok girişi yap' })).toHaveAttribute('href', '/panel/stok/giris');
    expect(api.find('GET', '/stock/overview')).not.toHaveLength(0);
  });

  it('ürün yokken ilk adımı gösterir', async () => {
    renderApp('/panel/stok/genel', {
      ...signedIn,
      routes: { ...baseRoutes(stockAccess()), 'GET /stock/overview': overview({ productCount: 0, criticalCount: 0, critical: [], recentMovements: [], stockValue: 0 }) },
    });
    expect(await screen.findByText('Stok takibine başlayın')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Ürün kartlarına git' })).toHaveAttribute('href', '/panel/stok/urunler');
  });
});

describe('ürün kartları', () => {
  it('listeyi, toplamları ve süzgeçleri gösterir; süzgeç adreste ve sorguda tutulur', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/stok/urunler', { ...signedIn, routes: { ...baseRoutes(stockAccess()), 'GET /stock/products': productList() } });
    const table = await screen.findByRole('table', { name: 'Ürün kartları' });
    expect(within(table).getByText('Un')).toBeInTheDocument();
    // Stok g ile tutulur, liste gösterim birimiyle (kg) yazar.
    expect(within(table).getByText('3 kg')).toBeInTheDocument();
    expect(within(table).getByText('48 adet')).toBeInTheDocument();
    expect(within(table).getByText('Kritik')).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Kritik seviyede' })).getByText('1')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Arşiv (1)' })).toBeInTheDocument();
    expect(api.find('GET', '/stock/products')[0].query.get('businessId')).toBe(BUSINESS_ID);

    await user.click(screen.getByText('Yalnızca kritik seviyedekiler'));
    await waitFor(() => expect(api.find('GET', '/stock/products').some((c) => c.query.get('critical') === 'true')).toBe(true));
    expect(screen.getByTestId('location').dataset.search).toContain('kritik=1');

    // Sıralama: miktara göre azalan.
    await user.click(within(table).getByText('Miktar'));
    await user.click(within(table).getByText('Miktar'));
    expect(screen.getByTestId('location').dataset.search).toContain('sirala=quantity%3Aazalan');
    const names = within(screen.getByRole('table', { name: 'Ürün kartları' })).getAllByRole('row').slice(1).map((r) => within(r).getAllByRole('cell')[1].textContent);
    expect(names[0]).toContain('Un');
  });

  it('ürün eklerken barkod okuyucu her Enter ile bir barkod ekler; kart doğru gövdeyle kaydedilir', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/stok/urunler', {
      ...signedIn,
      routes: {
        ...baseRoutes(stockAccess()),
        'GET /stock/products': productList({ items: [], total: { count: 0, criticalCount: 0, stockValue: 0, unpricedCount: 0, archivedCount: 0 } }),
        'GET /stock/categories': { canManage: true, items: [{ id: 'c-kuru', name: 'Kuru gıda', sortOrder: 0, archived: false, productCount: 0 }] },
        'POST /stock/products': (r: FakeRequest) => ({ ...product(), ...(r.body as object) }),
      },
    });
    expect(await screen.findByText('Henüz ürün kartı yok')).toBeInTheDocument();
    await user.click(screen.getAllByRole('button', { name: 'Ürün ekle' })[0]);
    const dialog = await screen.findByRole('dialog', { name: 'Ürün kartı ekle' });
    await user.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    expect(within(dialog).getByText('Ürün adını yazın.')).toBeInTheDocument();

    await user.type(within(dialog).getByLabelText(/Ürün adı/), 'Pirinç');
    await user.click(within(dialog).getByLabelText(/Kategori/));
    await user.click(await screen.findByRole('option', { name: 'Kuru gıda' }));
    const stockUnit = within(dialog).getByRole('combobox', { name: /^Stok birimi/ });
    const displayUnit = within(dialog).getByRole('combobox', { name: /^Gösterim birimi/ });
    expect(displayUnit).toHaveTextContent('Stok birimiyle aynı');
    expect(displayUnit).toHaveAttribute('aria-disabled', 'true');
    await user.click(stockUnit);
    await user.click(await screen.findByRole('option', { name: 'Gram (g)' }));
    await user.click(within(dialog).getByLabelText(/Gösterim birimi/));
    // Gösterim birimi yalnızca aynı aileden seçilir.
    expect(screen.queryByRole('option', { name: 'Adet (adet)' })).toBeNull();
    await user.click(await screen.findByRole('option', { name: 'Kilogram (kg)' }));
    await user.type(within(dialog).getByLabelText('Kritik seviye'), '2500');
    await user.type(within(dialog).getByLabelText('Liste fiyatı'), '0,04');
    // Barkod okuyucu: yazar ve Enter gönderir; form gönderilmez, barkod eklenir.
    await user.type(within(dialog).getByLabelText('Barkod ekle'), '86900031{Enter}86900048{Enter}');
    await user.type(within(dialog).getByLabelText('Barkod ekle'), '86900031{Enter}');
    expect(within(dialog).getByText('Bu barkod zaten ekli.')).toBeInTheDocument();
    expect(within(within(dialog).getByLabelText('Ekli barkodlar')).getAllByText(/^869/)).toHaveLength(2);
    expect(api.find('POST', '/stock/products')).toHaveLength(0);

    await user.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('POST', '/stock/products')).toHaveLength(1));
    expect(api.find('POST', '/stock/products')[0].body).toEqual({
      businessId: BUSINESS_ID,
      categoryId: 'c-kuru',
      unitId: 'u-g',
      name: 'Pirinç',
      type: 'RAW',
      displayUnitId: 'u-kg',
      criticalLevel: 2500,
      maxLevel: null,
      listPrice: 4,
      barcodes: ['86900031', '86900048'],
      brand: null,
      notes: null,
      trackLots: false,
      requestable: false,
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('arşivleme onay ister', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/stok/urunler', {
      ...signedIn,
      routes: { ...baseRoutes(stockAccess()), 'GET /stock/products': productList(), 'POST /stock/products/p-sut/archive': reply(409, { statusCode: 409, message: 'Bu ürünün depolarda bakiyesi var. Önce bakiyeyi sıfırlayın.' }) },
    });
    const table = await screen.findByRole('table', { name: 'Ürün kartları' });
    const row = within(table).getByText('Süt').closest('tr')!;
    await user.click(within(row).getByRole('button', { name: 'Arşivle' }));
    const confirm = await screen.findByRole('dialog', { name: 'Ürün kartı arşivlensin mi?' });
    expect(api.find('POST', '/stock/products/p-sut/archive')).toHaveLength(0);
    await user.click(within(confirm).getByRole('button', { name: 'Arşivle' }));
    expect(await within(confirm).findByText(/depolarda bakiyesi var/)).toBeInTheDocument();
  });

  it('içe aktarma önce dener, satır satır sonucu gösterir, sonra hatasız satırları işler', async () => {
    const user = userEvent.setup();
    const result = (dryRun: boolean) => ({
      dryRun,
      summary: { total: 3, create: 1, update: 1, error: 1, newCategories: ['İçecek'] },
      rows: [
        { row: 2, action: 'UPDATE', name: 'Un', code: 'STK-0001', messages: [] },
        { row: 3, action: 'CREATE', name: 'Kola', code: '', messages: ['"İçecek" kategorisi açılacak.'] },
        { row: 4, action: 'ERROR', name: 'Şeker', code: '', messages: ['Stok birimi bulunamadı: "çuval".'] },
      ],
    });
    const { api } = renderApp('/panel/stok/urunler', {
      ...signedIn,
      routes: { ...baseRoutes(stockAccess()), 'GET /stock/products': productList(), 'POST /stock/products/import': (r: FakeRequest) => result((r.body as { dryRun: boolean }).dryRun) },
    });
    await screen.findByRole('table', { name: 'Ürün kartları' });
    await user.click(screen.getByRole('button', { name: 'İçe aktar' }));
    const dialog = await screen.findByRole('dialog', { name: 'Ürün kartlarını içe aktar' });
    expect(within(dialog).getByRole('button', { name: 'Ön izle' })).toBeDisabled();

    // Zorunlu alan (Ürün adı) eşlenmeden deneme yapılmaz; eşleme seçicisi uyarır (k-cihaz).
    await user.upload(within(dialog).getByLabelText('İçe aktarılacak dosya'), new File(['Stok kodu;Kategori\nSTK-1;Kuru gıda\n'], 'eksik.csv', { type: 'text/csv' }));
    expect(await within(dialog).findByText(/Zorunlu alan seçilmedi: Ürün adı/)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Ön izle' })).toBeDisabled();

    const csv = 'Stok kodu;Ürün adı;Kategori;Stok birimi;Raf\nSTK-0001;Un;Kuru gıda;g;A1\n;Kola;İçecek;adet;B2\n;Şeker;Kuru gıda;çuval;A2\n';
    await user.upload(within(dialog).getByLabelText('İçe aktarılacak dosya'), new File([csv], 'urunler.csv', { type: 'text/csv' }));
    expect(await within(dialog).findByText(/urunler\.csv · 3 satır/)).toBeInTheDocument();
    expect(within(dialog).getByText(/Adından tanınmayan sütunlar: Raf/)).toBeInTheDocument();
    expect(within(dialog).getByRole('group', { name: 'Sütun eşleme' })).toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: 'Ön izle' }));
    const preview = await within(dialog).findByRole('table', { name: 'İçe aktarma ön izlemesi' });
    const sent = api.find('POST', '/stock/products/import')[0].body as { dryRun: boolean; businessId: string; rows: Record<string, unknown>[] };
    expect(sent.dryRun).toBe(true);
    expect(sent.businessId).toBe(BUSINESS_ID);
    expect(sent.rows).toEqual([
      { code: 'STK-0001', name: 'Un', category: 'Kuru gıda', unit: 'g' },
      { code: null, name: 'Kola', category: 'İçecek', unit: 'adet' },
      { code: null, name: 'Şeker', category: 'Kuru gıda', unit: 'çuval' },
    ]);
    expect(within(dialog).getByText(/henüz hiçbir şey kaydedilmedi.*3 satırdan 1 eklenecek, 1 güncellenecek, 1 hatalı.*Yeni kategoriler: İçecek/)).toBeInTheDocument();
    expect(within(preview).getByText(/Stok birimi bulunamadı/)).toBeInTheDocument();
    expect(within(preview).getAllByRole('row')).toHaveLength(4);
    await user.click(within(dialog).getByText('Yalnızca hatalı satırlar (1)'));
    expect(within(preview).getAllByRole('row')).toHaveLength(2);

    await user.click(within(dialog).getByRole('button', { name: 'Hatasız 2 satırı içe aktar' }));
    expect(await within(dialog).findByText(/İçe aktarma tamamlandı: 1 satır eklendi, 1 satır güncellendi, 1 hatalı satır işlenmedi/)).toBeInTheDocument();
    expect(api.find('POST', '/stock/products/import').map((c) => (c.body as { dryRun: boolean }).dryRun)).toEqual([true, false]);
    expect(within(dialog).getByRole('button', { name: 'Kapat' })).toBeInTheDocument();
  });

  it('ürün ayrıntısı sekmelerle açılır: özet, hareketler, depo bakiyeleri', async () => {
    const user = userEvent.setup();
    const p = product();
    const detail = {
      product: p,
      levels: [
        { warehouseId: WH_MAIN, warehouseName: 'Ana depo', isSales: true, branchId: BRANCH_ID, branchName: 'Kadıköy', quantity: 2500, stockValue: 6250, updatedAt: '2026-12-12T09:30:00Z' },
        { warehouseId: WH_BAR, warehouseName: 'Bar deposu', isSales: false, branchId: BRANCH_ID, branchName: 'Kadıköy', quantity: 500, stockValue: 1250, updatedAt: null },
      ],
      byBranch: [{ branchId: BRANCH_ID, branchName: 'Kadıköy', quantity: 3000, critical: true, stockValue: 7500 }],
      summary: {
        quantity: 3000, stockValue: 7500, critical: true, movementCount: 4, lastMovementAt: '2026-12-12T09:30:00Z', entryCount: 2,
        lastEntry: { entryId: 'e-1', entryDate: '2026-12-10', supplierName: 'Güven Toptan', invoiceNo: 'A-778', quantity: 25, unit: 'kg', unitPrice: 2500 },
        waste30: { count: 1, quantity: 500, cost: 1250 },
      },
      canManage: true,
    };
    const { api } = renderApp('/panel/stok/urunler/p-un', {
      ...signedIn,
      routes: {
        ...baseRoutes(stockAccess()),
        'GET /stock/products/p-un': detail,
        'GET /stock/movements': { from: '2026-09-15', to: '2026-12-13', page: 1, pageSize: 100, count: 1, items: [movement()], byType: [{ type: 'PURCHASE', label: 'Stok girişi', count: 1, quantity: 25000 }], types: [{ type: 'PURCHASE', label: 'Stok girişi', reserved: false }, { type: 'WASTE', label: 'Zayi', reserved: false }] },
      },
    });
    expect(await screen.findByRole('heading', { name: 'Un', level: 1 })).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Toplam miktar' })).getByText('3 kg')).toBeInTheDocument();
    expect(screen.getByText('8690000000017')).toBeInTheDocument();
    expect(screen.getByText(/Güven Toptan · Fatura A-778/)).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: 'Hareketler' }));
    const table = await screen.findByRole('table', { name: 'Stok hareketleri' });
    expect(within(table).getByText('+25.000 g')).toBeInTheDocument();
    expect(within(table).getByText('25 kg olarak girildi')).toBeInTheDocument();
    expect(api.find('GET', '/stock/movements')[0].query.get('productId')).toBe('p-un');
    expect(screen.getByTestId('location').dataset.search).toBe('?sekme=hareketler');
    // Tür seçilince sorguya yazılır, ürün süzgeci kalır.
    expect(api.find('GET', '/stock/movements')[0].query.has('types')).toBe(false);
    await user.click(screen.getByRole('combobox', { name: 'Hareket türü' }));
    await user.click(await screen.findByRole('option', { name: 'Zayi' }));
    await waitFor(() => expect(Object.fromEntries(api.find('GET', '/stock/movements').at(-1)!.query)).toMatchObject({ productId: 'p-un', types: 'WASTE' }));
    expect(await screen.findByRole('table', { name: 'Stok hareketleri' })).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: 'Depo bakiyeleri' }));
    const levelsTable = await screen.findByRole('table', { name: 'Depo bakiyeleri' });
    expect(within(levelsTable).getByText('2,5 kg')).toBeInTheDocument();
    expect(within(levelsTable).getByText('Satış deposu')).toBeInTheDocument();
  });
});


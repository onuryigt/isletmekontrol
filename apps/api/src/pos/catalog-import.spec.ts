import { catalogFileBase } from './catalog-export.service';
import { foldName, type PlanContext, planImport, splitBarcodes, splitCategory, unitOf } from './catalog-import.service';

const KAHVE = '11111111-1111-4111-8111-111111111111';
const SOGUK = '11111111-1111-4111-8111-111111111112';
const TATLI = '11111111-1111-4111-8111-111111111113';
const ESKI = '11111111-1111-4111-8111-111111111114';

const ctx = (over: Partial<PlanContext> = {}): PlanContext => ({
  categories: [
    { id: KAHVE, name: 'Kahveler', parentId: null, archived: false },
    { id: SOGUK, name: 'Soğuk kahveler', parentId: KAHVE, archived: false },
    { id: TATLI, name: 'Tatlılar', parentId: null, archived: false },
    { id: ESKI, name: 'Eski menü', parentId: null, archived: true },
  ],
  items: [
    { name: 'Latte', productKey: 'c:lt', code: 'LT', archived: false },
    { name: 'Salep', productKey: 'n:salep', code: null, archived: true },
  ],
  barcodes: new Map([['8690000000017', '"Latte" ürününde']]),
  ...over,
});

describe('Excel ile ürün içe aktarma: satır denetimi', () => {
  it('yardımcılar: kategori bölme, birim, ek barkod, ad karşılaştırma, dosya adı', () => {
    expect(splitCategory('Kahveler › Soğuk kahveler', null)).toEqual(['Kahveler', 'Soğuk kahveler']);
    expect(splitCategory('Kahveler > Buzlu', '')).toEqual(['Kahveler', 'Buzlu']);
    expect(splitCategory('  Tatlılar ', ' Sütlü ')).toEqual(['Tatlılar', 'Sütlü']);
    expect(splitCategory(null, 'Sütlü')).toEqual([null, 'Sütlü']);
    expect([unitOf(null), unitOf('Adet'), unitOf('KG'), unitOf('kilo'), unitOf('litre')]).toEqual(['PIECE', 'PIECE', 'KG', 'KG', null]);
    expect(splitBarcodes('111; 222,333  111')).toEqual(['111', '222', '333']);
    expect(foldName('  SOĞUK   Kahveler')).toBe(foldName('soğuk kahveler'));
    expect(foldName('IĞDIR')).toBe('ığdır');
    expect(catalogFileBase('Çınar Kafe & Şarküteri')).toBe('katalog-cinar-kafe-sarkuteri');
  });

  it('var olan kategoriye adla bağlar (büyük/küçük harf, alt kategori), yoksa oluşturur', () => {
    const plan = planImport(
      [
        { row: 2, category: 'KAHVELER', name: 'Americano', price: '75,50', taxPercent: '10' },
        { row: 3, category: 'Kahveler', subCategory: 'soğuk kahveler', name: 'Buzlu latte', price: 90 },
        { row: 4, category: 'Soğuk kahveler', name: 'Cold brew', price: '95' },
        { row: 5, category: 'İçecekler › Meşrubat', name: 'Kola', price: '40', unit: 'adet' },
        { row: 6, category: 'içecekler', subCategory: 'meşrubat', name: 'Gazoz', price: '35' },
        { row: 7, category: 'Kahveler', subCategory: 'Sıcak', name: 'Türk kahvesi', price: '60', taxPercent: 0.1 },
        { row: 8, category: 'Eski menü', name: 'Boza', price: '30' },
      ],
      ctx(),
    );
    expect(plan.rows.map((r) => [r.row, r.status, r.category, r.newCategory])).toEqual([
      [2, 'create', 'Kahveler', false],
      [3, 'create', 'Kahveler › Soğuk kahveler', false],
      [4, 'create', 'Kahveler › Soğuk kahveler', false],
      [5, 'create', 'İçecekler › Meşrubat', true],
      [6, 'create', 'İçecekler › Meşrubat', true],
      [7, 'create', 'Kahveler › Sıcak', true],
      // Arşivdeki kategoriye bağlanmaz; aynı adla yenisi açılır.
      [8, 'create', 'Eski menü', true],
    ]);
    expect(plan.items.map((i) => [i.name, i.price, i.taxRateBp, i.categoryKey])).toEqual([
      ['Americano', 7550, 1000, `id:${KAHVE}`],
      ['Buzlu latte', 9000, 1000, `id:${SOGUK}`],
      ['Cold brew', 9500, 1000, `id:${SOGUK}`],
      ['Kola', 4000, 1000, `new:${foldName('İçecekler')}/${foldName('Meşrubat')}`],
      ['Gazoz', 3500, 1000, `new:${foldName('İçecekler')}/${foldName('Meşrubat')}`],
      ['Türk kahvesi', 6000, 1000, `new:${foldName('Kahveler')}/${foldName('Sıcak')}`],
      ['Boza', 3000, 1000, `new:${foldName('Eski menü')}`],
    ]);
    // Yeni kategoriler bir kez; üst kategori var olansa yalnız alt kategori açılır.
    expect(plan.newCategories.map((c) => [c.name, c.parentKey])).toEqual([
      ['İçecekler', null],
      ['Meşrubat', `new:${foldName('İçecekler')}`],
      ['Sıcak', `id:${KAHVE}`],
      ['Eski menü', null],
    ]);
    expect(plan.summary).toEqual({ create: 7, exists: 0, errors: 0, newCategories: 4 });
  });

  it('hatalı satırları satır numarası ve nedeniyle bildirir; diğerlerini engellemez', () => {
    const plan = planImport(
      [
        { row: 2, category: 'Tatlılar', name: '', price: '10' },
        { row: 3, category: null, name: 'Sütlaç', price: '10' },
        { row: 4, category: 'Tatlılar', name: 'Kazandibi', price: null },
        { row: 5, category: 'Tatlılar', name: 'Künefe', price: 'yüz' },
        { row: 6, category: 'Tatlılar', name: 'Baklava', price: '120', taxPercent: 'on' },
        { row: 7, category: 'Tatlılar', name: 'Dondurma', price: '50', unit: 'litre' },
        { row: 8, category: 'Tatlılar', name: 'Profiterol', price: '80', barcode: '8690000000017' },
        { row: 9, category: 'Tatlılar', name: 'Supangle', price: '70', barcode: '86900001' },
        { row: 10, category: 'Tatlılar', name: 'Tiramisu', price: '90', extraBarcodes: '86900001' },
        { row: 11, category: 'Tatlılar', name: 'Magnolia', price: '85', barcode: 'b@d' },
        { row: 12, category: 'Tatlılar', name: 'Sufle', price: '95', code: 'lt' },
        { row: 13, category: 'Tatlılar', name: 'Supangle', price: '70' },
        { row: 14, category: 'Tatlılar', name: 'Salep', price: '50' },
        { row: 15, category: 'Kahveler', name: 'latte', price: '85' },
        { row: 16, category: 'Kahveler', name: 'Mocha', price: '95', code: 'LT' },
        { row: 17, category: 'Yeni kategori', name: 'Ayran', price: 'yok' },
      ],
      ctx(),
    );
    const by = new Map(plan.rows.map((r) => [r.row, r]));
    expect(by.get(2)).toMatchObject({ status: 'error', message: 'Ürün adı boş.' });
    expect(by.get(3)!.message).toMatch(/^Kategori boş/);
    expect(by.get(4)!.message).toBe('Fiyat boş. Örnek: 45,50');
    expect(by.get(5)!.message).toBe('Fiyat okunamadı: "yüz". Örnek: 45,50');
    expect(by.get(6)!.message).toBe('KDV okunamadı: "on". Örnek: 10');
    expect(by.get(7)!.message).toMatch(/Birim okunamadı: "litre"/);
    expect(by.get(8)!.message).toBe('8690000000017 barkodu "Latte" ürününde kullanılıyor; bir barkod tek ürünü gösterir.');
    expect(by.get(9)!.status).toBe('create');
    expect(by.get(10)!.message).toBe('86900001 barkodu 9. satırda da var.');
    expect(by.get(11)!.message).toMatch(/^Barkod geçersiz: "b@d"/);
    // Kod "LT" Latte'nin ürün anahtarıyla aynı: zaten var sayılır.
    expect(by.get(12)).toMatchObject({ status: 'exists' });
    expect(by.get(13)!.message).toBe('Bu ürün 9. satırda da var.');
    expect(by.get(14)!.message).toMatch(/arşivde duruyor/);
    expect(by.get(15)).toMatchObject({ status: 'exists', message: '"Latte" adında bir ürün zaten katalogda; atlanır.' });
    expect(by.get(16)).toMatchObject({ status: 'exists' });
    // Yalnız hatalı satırın istediği kategori açılmaz.
    expect(by.get(17)).toMatchObject({ status: 'error', newCategory: false });
    expect(plan.newCategories).toEqual([]);
    expect(plan.summary).toEqual({ create: 1, exists: 3, errors: 12, newCategories: 0 });
  });

  it('aynı kodu iki satırda ve başka üründe kullanılan kodu reddeder; ek barkodlar asıl barkodu tekrar etmez', () => {
    const plan = planImport(
      [
        { row: 2, category: 'Tatlılar', name: 'Kek', code: 'K1', price: '40', barcode: '12345', extraBarcodes: '12345, 67890' },
        { row: 3, category: 'Tatlılar', name: 'Kurabiye', code: 'k1', price: '30' },
      ],
      ctx({ items: [{ name: 'Simit', productKey: 'n:simit', code: 'SM', archived: false }] }),
    );
    expect(plan.items[0]).toMatchObject({ code: 'K1', barcode: '12345', extraBarcodes: ['67890'], productKey: 'c:k1' });
    // productKeyOf aynı anahtarı verir: dosya içi tekrar.
    expect(plan.rows[1]).toMatchObject({ status: 'error', message: 'Bu ürün 2. satırda da var.' });

    const other = planImport([{ row: 2, category: 'Tatlılar', name: 'Sufle', code: 'sm2', price: '40' }], ctx({ items: [{ name: 'Simit', productKey: 'n:simit', code: 'SM2', archived: false }] }));
    expect(other.rows[0]).toMatchObject({ status: 'error', message: '"sm2" kodu "Simit" ürününde kullanılıyor.' });
  });

  it('yalnız alt kategori adı birden çok yerde geçiyorsa üst kategoriyi ister', () => {
    const cats = [
      { id: KAHVE, name: 'Kahveler', parentId: null, archived: false },
      { id: TATLI, name: 'Tatlılar', parentId: null, archived: false },
      { id: SOGUK, name: 'Soğuk', parentId: KAHVE, archived: false },
      { id: ESKI, name: 'Soğuk', parentId: TATLI, archived: false },
    ];
    const plan = planImport([{ row: 2, category: 'Soğuk', name: 'Frappe', price: '80' }], ctx({ categories: cats }));
    expect(plan.rows[0].message).toMatch(/birden çok alt kategori var/);
  });

  it('çevrilmiş ad ve açıklamayı ürüne taşır; bilinmeyen dil ve uzun ad yalnız o satırı düşürür', () => {
    const row = (n: number, name: string, extra: object) => ({ row: n, category: 'Kahveler', name, price: 40, ...extra });
    const plan = planImport([
      row(2, 'Mocha', { nameI18n: { de: ' Mokka ', fr: '', ar: 'موكا' }, descriptionI18n: { de: 'Mit Kakao' } }),
      row(3, 'Cortado', { nameI18n: { xx: 'y' } }),
      row(4, 'Ristretto', { nameI18n: { de: 'x'.repeat(121) } }),
      row(5, 'Lungo', { descriptionI18n: { fr: 'x'.repeat(1001) } }),
      row(6, 'Espresso', {}),
    ], ctx());
    expect(plan.items.map((i) => [i.name, i.nameI18n, i.descriptionI18n])).toEqual([
      ['Mocha', { de: 'Mokka', ar: 'موكا' }, { de: 'Mit Kakao' }],
      ['Espresso', null, null],
    ]);
    expect(plan.rows.filter((r) => r.status === 'error').map((r) => [r.row, r.message])).toEqual([
      [3, 'Desteklenmeyen dil: xx'],
      [4, 'Diğer dildeki ürün adı en çok 120 karakter olabilir (de).'],
      [5, 'Diğer dildeki açıklama en çok 1000 karakter olabilir (fr).'],
    ]);
  });
});

/**
 * Demo verisi: stok (49. aşama).
 *
 * Ana kurulumun sonunda çağrılır; her şey diğer veriler gibi API üzerinden
 * yazılır, yani hareket defteri, son alış fiyatı ve kritik stok bildirimi
 * gerçek akışla oluşur. İçerik uydurmadır: tedarikçi adları, fatura
 * numaraları ve barkodlar gerçek bir firmaya ya da ürüne ait değildir.
 *
 * Ne ekler: Stok modülünü açar; ilk şubeye ikinci bir depo, altı kategori,
 * 41 ürün kartı, her şubeye üç teslimatlık stok girişi, son haftaya yayılmış
 * zayi kayıtları ve birkaç ürünü kritik seviyenin altına düşüren sayım
 * düzeltmeleri.
 */

interface DemoSession {
  token: string;
  accountId: string;
}

export interface DemoStockContext {
  call<T = any>(session: DemoSession, method: string, path: string, body?: unknown): Promise<T>;
  owner: DemoSession;
  businessId: string;
  /** Şubeler, kurulum sırasıyla. */
  branchIds: string[];
  /** Bugün (şubenin yerel günü, YYYY-AA-GG). */
  today: string;
  addDays(day: string, n: number): string;
  bump(key: string, n?: number): void;
  log(line: string): void;
}

const CATEGORIES = ['Kahve ve çay', 'Süt ürünleri', 'Unlu mamul ve tatlı', 'Meyve ve sebze', 'İçecek ve şurup', 'Ambalaj ve sarf'] as const;

/** Kategori başına uydurma tedarikçi ve fatura numarası ön eki. */
const SUPPLIERS: { name: string; prefix: string }[] = [
  { name: 'Ege Kavurma Evi', prefix: 'EKE' },
  { name: 'Yeşilova Süt Çiftliği', prefix: 'YSC' },
  { name: 'Körfez Gıda Toptan', prefix: 'KGT' },
  { name: 'Hal İçi Manav', prefix: 'HIM' },
  { name: 'Körfez Gıda Toptan', prefix: 'KGT' },
  { name: 'Bornova Ambalaj', prefix: 'BAM' },
];

interface DemoProduct {
  name: string;
  /** CATEGORIES sırası. */
  cat: number;
  /** Stok birimi kısaltması. */
  unit: 'kg' | 'lt' | 'adet';
  critical: number;
  /** Bir teslimatta gelen miktar (stok birimiyle). */
  qty: number;
  /** Stok birimi başına alış fiyatı, kuruş. */
  price: number;
  type?: 'RAW' | 'SEMI' | 'FINISHED';
  barcode?: string;
}

const PRODUCTS: DemoProduct[] = [
  { name: 'Espresso çekirdeği', cat: 0, unit: 'kg', critical: 4, qty: 10, price: 82_000 },
  { name: 'Filtre kahve çekirdeği', cat: 0, unit: 'kg', critical: 3, qty: 6, price: 76_000 },
  { name: 'Türk kahvesi', cat: 0, unit: 'kg', critical: 2, qty: 4, price: 54_000 },
  { name: 'Siyah çay', cat: 0, unit: 'kg', critical: 2, qty: 5, price: 32_000 },
  { name: 'Yeşil çay', cat: 0, unit: 'kg', critical: 0.5, qty: 1, price: 61_000 },
  { name: 'Sıcak çikolata tozu', cat: 0, unit: 'kg', critical: 1, qty: 3, price: 38_000 },
  { name: 'Salep tozu', cat: 0, unit: 'kg', critical: 0.5, qty: 1, price: 92_000 },
  { name: 'Tam yağlı süt', cat: 1, unit: 'lt', critical: 20, qty: 60, price: 3_800 },
  { name: 'Laktozsuz süt', cat: 1, unit: 'lt', critical: 6, qty: 12, price: 5_400 },
  { name: 'Yulaf sütü', cat: 1, unit: 'lt', critical: 6, qty: 12, price: 9_500 },
  { name: 'Badem sütü', cat: 1, unit: 'lt', critical: 4, qty: 8, price: 11_500 },
  { name: 'Krema', cat: 1, unit: 'lt', critical: 3, qty: 6, price: 16_500 },
  { name: 'Tereyağı', cat: 1, unit: 'kg', critical: 2, qty: 5, price: 52_000 },
  { name: 'Beyaz peynir', cat: 1, unit: 'kg', critical: 2, qty: 4, price: 36_000 },
  { name: 'Kaşar peyniri', cat: 1, unit: 'kg', critical: 2, qty: 4, price: 42_000 },
  { name: 'Un', cat: 2, unit: 'kg', critical: 10, qty: 25, price: 2_600 },
  { name: 'Toz şeker', cat: 2, unit: 'kg', critical: 8, qty: 25, price: 4_200 },
  { name: 'Esmer şeker', cat: 2, unit: 'kg', critical: 2, qty: 5, price: 7_800 },
  { name: 'Kakao', cat: 2, unit: 'kg', critical: 1, qty: 2, price: 34_000 },
  { name: 'Bitter çikolata', cat: 2, unit: 'kg', critical: 2, qty: 5, price: 48_000 },
  { name: 'Yumurta', cat: 2, unit: 'adet', critical: 60, qty: 180, price: 650 },
  { name: 'Kruvasan (donuk)', cat: 2, unit: 'adet', critical: 30, qty: 80, price: 2_200, type: 'SEMI' },
  { name: 'Simit', cat: 2, unit: 'adet', critical: 20, qty: 60, price: 1_200, type: 'FINISHED' },
  { name: 'Cheesecake dilimi', cat: 2, unit: 'adet', critical: 8, qty: 24, price: 9_500, type: 'FINISHED' },
  { name: 'Limon', cat: 3, unit: 'kg', critical: 2, qty: 5, price: 4_500 },
  { name: 'Portakal', cat: 3, unit: 'kg', critical: 8, qty: 20, price: 3_000 },
  { name: 'Muz', cat: 3, unit: 'kg', critical: 3, qty: 6, price: 6_500 },
  { name: 'Çilek', cat: 3, unit: 'kg', critical: 2, qty: 4, price: 14_000 },
  { name: 'Taze nane (demet)', cat: 3, unit: 'adet', critical: 5, qty: 12, price: 2_500 },
  { name: 'Domates', cat: 3, unit: 'kg', critical: 3, qty: 8, price: 4_000 },
  { name: 'Su 0,5 lt', cat: 4, unit: 'adet', critical: 48, qty: 144, price: 600, type: 'FINISHED', barcode: '2990000000017' },
  { name: 'Maden suyu', cat: 4, unit: 'adet', critical: 24, qty: 96, price: 1_200, type: 'FINISHED', barcode: '2990000000024' },
  { name: 'Vanilya şurubu', cat: 4, unit: 'lt', critical: 1, qty: 3, price: 26_000, barcode: '2990000000031' },
  { name: 'Karamel şurubu', cat: 4, unit: 'lt', critical: 1, qty: 3, price: 26_000, barcode: '2990000000048' },
  { name: 'Fındık şurubu', cat: 4, unit: 'lt', critical: 1, qty: 2, price: 26_000, barcode: '2990000000055' },
  { name: 'Karton bardak 8 oz', cat: 5, unit: 'adet', critical: 300, qty: 1000, price: 180 },
  { name: 'Karton bardak 12 oz', cat: 5, unit: 'adet', critical: 300, qty: 1000, price: 220 },
  { name: 'Bardak kapağı', cat: 5, unit: 'adet', critical: 300, qty: 1000, price: 90 },
  { name: 'Peçete (paket)', cat: 5, unit: 'adet', critical: 10, qty: 40, price: 3_500 },
  { name: 'Pipet', cat: 5, unit: 'adet', critical: 200, qty: 1000, price: 40 },
  { name: 'Paket servis poşeti', cat: 5, unit: 'adet', critical: 100, qty: 500, price: 150 },
];

/** Teslimat günleri (bugünden geriye) ve o teslimatın fiyat katsayısı: fiyat zamanla artar. */
const DELIVERIES = [
  { daysAgo: 19, price: 0.94 },
  { daysAgo: 11, price: 0.97 },
  { daysAgo: 4, price: 1 },
];

/** Zayi: ürün adı, miktar, hazır neden adı, kaç gün önce, şube sırası. */
const WASTES: { product: string; qty: number; reason: string; daysAgo: number; branch: number; note?: string }[] = [
  { product: 'Tam yağlı süt', qty: 4, reason: 'Son kullanma tarihi geçti', daysAgo: 6, branch: 0 },
  { product: 'Kruvasan (donuk)', qty: 6, reason: 'Hatalı üretim', daysAgo: 5, branch: 0, note: 'Fırın ısısı yüksek kalmış.' },
  { product: 'Çilek', qty: 0.8, reason: 'Bozulma', daysAgo: 5, branch: 1 },
  { product: 'Yumurta', qty: 12, reason: 'Kırılma ya da dökülme', daysAgo: 4, branch: 2, note: 'Teslimatta bir viyol düştü.' },
  { product: 'Cheesecake dilimi', qty: 3, reason: 'Son kullanma tarihi geçti', daysAgo: 3, branch: 0 },
  { product: 'Muz', qty: 1.2, reason: 'Bozulma', daysAgo: 3, branch: 2 },
  { product: 'Simit', qty: 9, reason: 'Son kullanma tarihi geçti', daysAgo: 2, branch: 1 },
  { product: 'Krema', qty: 1, reason: 'Kırılma ya da dökülme', daysAgo: 2, branch: 0 },
  { product: 'Vanilya şurubu', qty: 0.7, reason: 'Kırılma ya da dökülme', daysAgo: 1, branch: 1, note: 'Şişe tezgâhtan düştü.' },
  { product: 'Domates', qty: 1.5, reason: 'Bozulma', daysAgo: 1, branch: 0 },
  { product: 'Laktozsuz süt', qty: 2, reason: 'Son kullanma tarihi geçti', daysAgo: 0, branch: 2 },
  { product: 'Simit', qty: 7, reason: 'Son kullanma tarihi geçti', daysAgo: 0, branch: 0 },
];

/** Sayım düzeltmeleri: ürünü kritik seviyenin altına düşürür (bildirim de buradan doğar). */
const COUNTS: { product: string; newQty: number; branch: number }[] = [
  { product: 'Yulaf sütü', newQty: 4, branch: 0 },
  { product: 'Karton bardak 12 oz', newQty: 180, branch: 0 },
  { product: 'Espresso çekirdeği', newQty: 2.5, branch: 1 },
  { product: 'Portakal', newQty: 5, branch: 2 },
];

export async function seedDemoStock(ctx: DemoStockContext) {
  const { call, owner, businessId, branchIds, today, addDays, bump, log } = ctx;
  if (!branchIds.length) return;
  log('Stok dolduruluyor…');

  await call(owner, 'PUT', '/modules/STOCK', { enabled: true });

  // ---- Depolar: her şubenin satış deposu hazır gelir; ilk şubeye bir depo daha.
  const list = await call<{ items: { id: string; branchId: string; isSales: boolean }[] }>(owner, 'GET', '/stock/warehouses');
  const salesWarehouse = branchIds.map((branchId) => list.items.find((w) => w.branchId === branchId && w.isSales)!.id);
  const dry = await call<{ id: string }>(owner, 'POST', '/stock/warehouses', { branchId: branchIds[0], name: 'Kuru Depo' });
  bump('depo', list.items.length + 1);

  // ---- Birimler ve zayi nedenleri (hazır gelenler) -------------------------
  const units = await call<{ items: { id: string; abbreviation: string }[] }>(owner, 'GET', '/stock/units');
  const unitId = (abbr: string) => units.items.find((u) => u.abbreviation === abbr)!.id;
  const reasons = await call<{ items: { id: string; name: string }[] }>(owner, 'GET', `/stock/waste-reasons?businessId=${businessId}`);
  const reasonId = (name: string) => reasons.items.find((x) => x.name === name)!.id;

  // ---- Kategoriler ve ürün kartları ----------------------------------------
  const categoryIds: string[] = [];
  for (const name of CATEGORIES) categoryIds.push((await call<{ id: string }>(owner, 'POST', '/stock/categories', { businessId, name })).id);
  const productIds = new Map<string, string>();
  for (const [i, p] of PRODUCTS.entries()) {
    const created = await call<{ id: string }>(owner, 'POST', '/stock/products', {
      businessId,
      categoryId: categoryIds[p.cat],
      name: p.name,
      code: `STK-${String(i + 1).padStart(3, '0')}`,
      type: p.type ?? 'RAW',
      unitId: unitId(p.unit),
      criticalLevel: p.critical,
      // Ambalaj ayda bir gelir: dört teslimatlık seviye aylarca yeter ve binlerce bardak önerilirdi.
      maxLevel: p.cat === 5 ? p.qty * 1.5 : p.qty * 4,
      listPrice: p.price,
      barcodes: p.barcode ? [p.barcode] : [],
    });
    productIds.set(p.name, created.id);
    bump('stok ürünü');
  }

  // ---- Stok girişleri: şube başına üç teslimat, tedarikçi başına bir belge --
  let invoice = 100;
  for (const [b] of branchIds.entries()) {
    for (const [d, delivery] of DELIVERIES.entries()) {
      for (const [cat, supplier] of SUPPLIERS.entries()) {
        // Ambalaj ayda bir gelir; kuru gıda ilk şubede Kuru Depo'ya iner.
        if (cat === 5 && d !== 1) continue;
        const lines = PRODUCTS.filter((p) => p.cat === cat).map((p, i) => ({
          productId: productIds.get(p.name)!,
          quantity: Math.round(p.qty * (1 + ((i + b + d) % 3) * 0.25) * 100) / 100,
          unitId: unitId(p.unit),
          unitPrice: Math.round(p.price * delivery.price),
        }));
        await call(owner, 'POST', '/stock/entries', {
          warehouseId: b === 0 && cat === 2 ? dry.id : salesWarehouse[b],
          entryDate: addDays(today, -delivery.daysAgo),
          supplierName: supplier.name,
          invoiceNo: `${supplier.prefix}${today.slice(0, 4)}${String(++invoice).padStart(6, '0')}`,
          lines,
        });
        bump('stok girişi');
      }
    }
  }

  // ---- Zayi ------------------------------------------------------------------
  for (const w of WASTES) {
    const b = w.branch % branchIds.length;
    const p = PRODUCTS.find((x) => x.name === w.product)!;
    await call(owner, 'POST', '/stock/wastes', {
      warehouseId: b === 0 && p.cat === 2 ? dry.id : salesWarehouse[b],
      wasteDate: addDays(today, -w.daysAgo),
      lines: [{ productId: productIds.get(p.name)!, quantity: w.qty, unitId: unitId(p.unit), reasonId: reasonId(w.reason), note: w.note ?? null }],
    });
    bump('zayi');
  }

  // ---- Sayım düzeltmeleri: birkaç ürün kritik seviyenin altında --------------
  for (const c of COUNTS) {
    const b = c.branch % branchIds.length;
    await call(owner, 'POST', '/stock/adjustments', {
      warehouseId: salesWarehouse[b],
      productId: productIds.get(c.product)!,
      newQuantity: c.newQty,
      reasonCode: 'COUNT_DIFF',
      note: 'Haftalık sayım',
    });
    bump('stok düzeltmesi');
  }
}

/**
 * Demo verisi: reçete, maliyet, satın alma ve gider (bkz. `demo-ornek.ts`).
 *
 * Sayıların birbirini tutması için sıra önemlidir:
 *  1. Satılan 20 ürüne reçete yazılır; geçmiş satışların tüketimi hesaplanır.
 *  2. Son haftanın tüketimi kadar mal, alış faturalarıyla stoğa girer (stoğu
 *     fatura onayı yazar). Böylece düşümden sonra stok önceki düzeyinde kalır ve
 *     kritik uyarılar yerinde durur. Daha eski haftaların malzemesi yalnız fatura
 *     ve giderdir.
 *  3. Satıştan düşüm açılır, son haftanın satışları geriye dönük düşülür.
 *  4. Önceki adımın serbest metin tedarikçili girişlerine karşılık gelen faturalar
 *     stoğa bağlanmadan yazılır (mal ikinci kez girmesin), vadesi gelenler ödenir.
 *  5. Kasa kapanışları o günün sayımından ve sistem tutarından doldurulur; kasadan
 *     çıkan paralar gider olur.
 */
import { MENU } from './demo-data';
import type { OrnekContext, OrnekMember } from './demo-ornek';

interface NewProduct {
  name: string;
  unit: 'kg' | 'lt' | 'adet';
  critical: number;
  qty: number;
  price: number;
}

const FOOD_CATEGORY = 'Et ve mutfak';
const FOOD_SUPPLIER = 'Sahil Et ve Şarküteri';

/** Mutfak reçetelerinin istediği, önceki adımda olmayan kartlar (fiyat: kuruş, KDV hariç). */
export const ORNEK_PRODUCTS: NewProduct[] = [
  { name: 'Tavuk göğsü', unit: 'kg', critical: 4, qty: 10, price: 19_000 },
  { name: 'Dana kıyma', unit: 'kg', critical: 4, qty: 10, price: 52_000 },
  { name: 'Fettuccine', unit: 'kg', critical: 3, qty: 8, price: 9_500 },
  { name: 'Marul', unit: 'kg', critical: 2, qty: 5, price: 6_000 },
  { name: 'Avokado', unit: 'adet', critical: 10, qty: 30, price: 4_500 },
  { name: 'Tost ekmeği (dilim)', unit: 'adet', critical: 40, qty: 120, price: 500 },
  { name: 'Krem peynir', unit: 'kg', critical: 2, qty: 6, price: 24_000 },
  { name: 'Parmesan', unit: 'kg', critical: 0.5, qty: 2, price: 68_000 },
  { name: 'Siyah zeytin', unit: 'kg', critical: 1, qty: 4, price: 26_000 },
  { name: 'Bal', unit: 'kg', critical: 1, qty: 3, price: 34_000 },
];

/** Menü kodu → [malzeme, bir satışta kullanılan miktar (stok birimiyle)]. */
export const RECIPES: Record<string, [string, number][]> = {
  SI01: [['Türk kahvesi', 0.007], ['Toz şeker', 0.005]],
  SI02: [['Espresso çekirdeği', 0.018], ['Tam yağlı süt', 0.22]],
  SI03: [['Espresso çekirdeği', 0.018], ['Tam yağlı süt', 0.16]],
  SI04: [['Filtre kahve çekirdeği', 0.016]],
  SI05: [['Espresso çekirdeği', 0.018]],
  SI06: [['Siyah çay', 0.003], ['Toz şeker', 0.006]],
  SO01: [['Espresso çekirdeği', 0.018], ['Tam yağlı süt', 0.2], ['Karton bardak 12 oz', 1], ['Pipet', 1], ['Bardak kapağı', 1]],
  SO02: [['Limon', 0.18], ['Toz şeker', 0.04], ['Taze nane (demet)', 0.1]],
  SO03: [['Portakal', 0.45]],
  KH01: [['Yumurta', 4], ['Beyaz peynir', 0.12], ['Kaşar peyniri', 0.1], ['Siyah zeytin', 0.08], ['Bal', 0.05], ['Tereyağı', 0.04], ['Domates', 0.25], ['Simit', 2], ['Siyah çay', 0.006]],
  KH02: [['Yumurta', 3], ['Domates', 0.25], ['Tereyağı', 0.02]],
  KH03: [['Avokado', 1], ['Tost ekmeği (dilim)', 2], ['Beyaz peynir', 0.04], ['Limon', 0.02]],
  AY01: [['Tavuk göğsü', 0.16], ['Marul', 0.15], ['Parmesan', 0.02], ['Tost ekmeği (dilim)', 1], ['Yumurta', 1]],
  AY02: [['Dana kıyma', 0.2], ['Domates', 0.1], ['Marul', 0.05]],
  AY03: [['Fettuccine', 0.13], ['Krema', 0.12], ['Parmesan', 0.03], ['Tavuk göğsü', 0.08], ['Tereyağı', 0.015]],
  TT01: [['Cheesecake dilimi', 1]],
  TT02: [['Krem peynir', 0.12], ['Yumurta', 1], ['Krema', 0.05], ['Toz şeker', 0.03]],
  TT03: [['Bitter çikolata', 0.04], ['Tereyağı', 0.025], ['Un', 0.02], ['Yumurta', 0.5], ['Toz şeker', 0.03], ['Kakao', 0.005]],
  FR01: [['Kruvasan (donuk)', 1]],
  PR01: [['Filtre kahve çekirdeği', 0.25], ['Paket servis poşeti', 1]],
};

/** Tedarikçi carileri. Önceki adımın serbest metin adlarıyla aynıdır; e-posta uydurma, telefon hiçbir hatta ait olamaz (000 ile başlayan yerel numara). */
const SUPPLIERS: { name: string; prefix: string; contact: string; phone: string; mail: string; term: number; vat: number; weekdays: number[]; lead: number }[] = [
  { name: 'Ege Kavurma Evi', prefix: 'EKE', contact: 'Nihat Kavak', phone: '0232 000 10 01', mail: 'siparis@egekavurma.test', term: 15, vat: 10, weekdays: [2, 5], lead: 2 },
  { name: 'Yeşilova Süt Çiftliği', prefix: 'YSC', contact: 'Hatice Ova', phone: '0232 000 10 02', mail: 'siparis@yesilovasut.test', term: 7, vat: 1, weekdays: [1, 3, 5], lead: 1 },
  { name: 'Körfez Gıda Toptan', prefix: 'KGT', contact: 'Serkan Liman', phone: '0232 000 10 03', mail: 'siparis@korfezgida.test', term: 15, vat: 10, weekdays: [1, 4], lead: 2 },
  { name: 'Hal İçi Manav', prefix: 'HIM', contact: 'Yusuf Bahçe', phone: '0232 000 10 04', mail: 'siparis@halicimanav.test', term: 7, vat: 1, weekdays: [1, 2, 3, 4, 5, 6], lead: 1 },
  { name: 'Bornova Ambalaj', prefix: 'BAM', contact: 'Derya Koli', phone: '0232 000 10 05', mail: 'siparis@bornovaambalaj.test', term: 30, vat: 20, weekdays: [3], lead: 3 },
  { name: FOOD_SUPPLIER, prefix: 'SES', contact: 'Kemal Deniz', phone: '0232 000 10 06', mail: 'siparis@sahilet.test', term: 15, vat: 1, weekdays: [2, 6], lead: 1 },
];
/** Son faturası vadesi geçtiği hâlde ödenmeyen tedarikçi: "vadesi geçen" listesi boş kalmasın. */
const LATE_SUPPLIER = 'Hal İçi Manav';

/** Önceki adımın kategorileri → tedarikçi. */
const SUPPLIER_OF_CATEGORY: Record<string, string> = {
  'Kahve ve çay': 'Ege Kavurma Evi',
  'Süt ürünleri': 'Yeşilova Süt Çiftliği',
  'Unlu mamul ve tatlı': 'Körfez Gıda Toptan',
  'Meyve ve sebze': 'Hal İçi Manav',
  'İçecek ve şurup': 'Körfez Gıda Toptan',
  'Ambalaj ve sarf': 'Bornova Ambalaj',
  [FOOD_CATEGORY]: FOOD_SUPPLIER,
};

/** Kritik seviyenin altında bırakılan kartlar (şube sırası): tüketimleri yuvarlanmadan karşılanır. */
const KEEP_CRITICAL: [string, number][] = [
  ['Yulaf sütü', 0],
  ['Karton bardak 12 oz', 0],
  ['Espresso çekirdeği', 1],
  ['Portakal', 2],
];

/**
 * Satıştan stok düşümü son bir haftadır açıktır. Düşüm fiş fiş işlendiği için
 * dört haftanın tamamı kurulumu birkaç kat uzatırdı. Önceki haftaların malzemesi
 * stok takibi açılmadan alınıp kullanılmış sayılır: faturası ve gideri vardır,
 * stok hareketi yoktur.
 */
const DEDUCT_DAYS = 7;
/** Stoğa giren alışların günü (bugünden geriye). */
const LINKED_BUYS = [7, 3];
/** Takip öncesi haftaların malzeme faturaları. */
const OLDER_BUYS = [24, 17, 10];

interface Card {
  id: string;
  name: string;
  unitId: string;
  unit: string;
  category: string;
  price: number;
}

const up = (n: number, step: number) => Math.round(Math.ceil(n / step - 1e-9) * step * 1000) / 1000;

export async function seedOrnekMal(ctx: OrnekContext) {
  const { call, owner, businessId, branches, today, addDays, bump } = ctx;
  const lead = (branchId: string) => ctx.members.find((m) => m.branchId === branchId && m.person?.position === 'SHIFT_LEAD')!;
  const boss = (branchId: string) => ctx.members.find((m) => m.branchId === branchId && m.person?.position === 'BRANCH_MANAGER')!;

  // ---- Tedarikçi carileri ve teslim günleri ----------------------------------
  const party = new Map<string, string>();
  for (const s of SUPPLIERS) {
    const created = await call<{ id: string }>(owner, 'POST', '/finance/parties', {
      businessId, name: s.name, isSupplier: true, isCustomer: false, contactName: s.contact, phone: s.phone, email: s.mail, city: 'İzmir', paymentTermDays: s.term,
    });
    party.set(s.name, created.id);
    await call(owner, 'PUT', `/purchasing/schedules/${created.id}`, { businessId, weekdays: s.weekdays, leadDays: s.lead });
    bump('tedarikçi');
  }
  const service = await call<{ id: string }>(owner, 'POST', '/finance/parties', {
    businessId, name: 'Usta Makine Servisi', isSupplier: true, isCustomer: false, contactName: 'Orhan Usta', phone: '0232 000 10 07', email: 'servis@ustamakine.test', city: 'İzmir', paymentTermDays: 15,
  });

  // ---- Eksik stok kartları ---------------------------------------------------
  const units = await call<{ items: { id: string; abbreviation: string }[] }>(owner, 'GET', '/stock/units');
  const unitId = (abbr: string) => units.items.find((u) => u.abbreviation === abbr)!.id;
  const food = await call<{ id: string }>(owner, 'POST', '/stock/categories', { businessId, name: FOOD_CATEGORY });
  for (const [i, p] of ORNEK_PRODUCTS.entries()) {
    await call(owner, 'POST', '/stock/products', {
      businessId, categoryId: food.id, name: p.name, code: `STK-${String(101 + i)}`, type: 'RAW', unitId: unitId(p.unit), criticalLevel: p.critical, maxLevel: p.qty * 4, listPrice: p.price, barcodes: [],
    });
    bump('stok ürünü');
  }
  const cards = await loadCards(ctx);
  const card = (name: string) => {
    const c = cards.get(name);
    if (!c) throw new Error(`Stok kartı yok: ${name}`);
    return c;
  };

  // ---- Reçeteler -------------------------------------------------------------
  const soldProducts = await call<{ items: { key: string; name: string }[] }>(owner, 'GET', `/stock/recipes/sale-products?businessId=${businessId}`);
  for (const m of MENU) {
    const key = soldProducts.items.find((x) => x.name === m.name)?.key;
    await call(owner, 'POST', '/stock/recipes', {
      businessId, kind: 'MENU', ...(key ? { productKey: key } : { productCode: m.code }), name: m.name, category: m.category, salePrice: m.price * 100,
      lines: RECIPES[m.code].map(([name, quantity]) => ({ productId: card(name).id, quantity, unitId: card(name).unitId })),
    });
    bump('reçete');
  }

  // ---- Haftalık alışlar: satışın tükettiği kadar mal, fatura onayıyla girer ----
  const categories = await call<{ items: { id: string; systemKey?: string | null; name: string }[] }>(owner, 'GET', `/finance/categories?businessId=${businessId}`);
  const category = (name: string) => categories.items.find((c) => c.name.startsWith(name))!.id;
  const supplies = category('Malzeme');
  const since = [ctx.start, addDays(today, 1 - DEDUCT_DAYS)].sort().at(-1)!;
  let documentNo = 500;
  const nextNo = (supplier: string) => `${SUPPLIERS.find((s) => s.name === supplier)!.prefix}${today.slice(0, 4)}${String(++documentNo).padStart(6, '0')}`;
  const invoice = async (branchId: string, supplier: string, day: string, no: string, lines: { card?: Card; name: string; unit: string; quantity: number; unitPrice: number }[], linked: boolean, stop: 'APPROVED' | 'PENDING' = 'APPROVED') => {
    const s = SUPPLIERS.find((x) => x.name === supplier)!;
    const inv = await call<{ id: string; grandTotal: number }>(owner, 'POST', '/finance/invoices', {
      branchId, kind: 'PURCHASE', partyType: 'SUPPLIER', partyId: party.get(supplier), documentNo: no, documentDate: day, dueDate: addDays(day, s.term), expenseCategoryId: supplies, submit: true,
      lines: lines.map((l) => ({ productName: l.name, quantity: l.quantity, unit: l.unit, unitPrice: l.unitPrice, vatRate: s.vat, ...(linked && l.card ? { stockProductId: l.card.id, stockUnitId: l.card.unitId } : {}) })),
    });
    if (stop === 'APPROVED') await call(owner, 'POST', `/finance/invoices/${inv.id}/approve`, { acknowledgePriceDeviation: true });
    bump('alış faturası');
    return inv;
  };

  // Fatura onayı yeni giriş yazmadan önce okunur: yalnız önceki adımın girişleri.
  const entries = await loadEntries(ctx, addDays(today, -60));
  type Line = { card: Card; quantity: number };
  const buy = async (branchId: string, ago: number, rate: number, bySupplier: Map<string, Line[]>, linked: boolean) => {
    for (const s of SUPPLIERS) {
      const lines = bySupplier.get(s.name);
      if (lines?.length) await invoice(branchId, s.name, addDays(today, -ago), nextNo(s.name), lines.map((l) => ({ card: l.card, name: l.card.name, unit: l.card.unit, quantity: l.quantity, unitPrice: Math.round(l.card.price * rate) })), linked);
    }
  };
  const put = (to: Map<string, Line[]>, line: Line) => {
    const supplier = SUPPLIER_OF_CATEGORY[line.card.category];
    if (line.quantity > 0) to.set(supplier, [...(to.get(supplier) ?? []), line]);
  };
  for (const [b, branch] of branches.entries()) {
    const before = consumption(ctx, branch.key, ctx.start, addDays(since, -1));
    const older = OLDER_BUYS.filter((d) => addDays(today, -d) >= ctx.start);
    for (const d of older) {
      const lines = new Map<string, Line[]>();
      for (const c of cards.values()) put(lines, { card: c, quantity: up((before.get(c.name) ?? 0) / older.length, stepOf(c)) });
      await buy(branch.id, d, d >= 21 ? 0.95 : 0.97, lines, false);
    }
    const used = consumption(ctx, branch.key, since, today);
    for (const [i, d] of LINKED_BUYS.entries()) {
      const lines = new Map<string, Line[]>();
      for (const c of cards.values()) {
        const need = used.get(c.name) ?? 0;
        if (KEEP_CRITICAL.some(([name, at]) => name === c.name && at === b)) {
          // Alışların toplamı tüketime tam eşittir: kritik uyarı olduğu yerde kalır.
          const half = Math.floor((need * 1000) / 2) / 1000;
          const first = c.unit === 'adet' ? Math.floor(need / 2) : half;
          put(lines, { card: c, quantity: Math.round((i === 0 ? first : need - first) * 1000) / 1000 });
          continue;
        }
        const extra = ORNEK_PRODUCTS.find((p) => p.name === c.name)?.qty ?? 0;
        // İlk şubede kuru gıda Kuru Depo'da durur; satış deposuna günlük kullanım için bir miktar daha iner.
        const shelf = b === 0 && c.category === 'Unlu mamul ve tatlı' && need > 0 ? (c.unit === 'adet' ? 40 : 6) : 0;
        put(lines, { card: c, quantity: up(need / LINKED_BUYS.length + (i === 0 ? extra + shelf : 0), stepOf(c)) });
      }
      await buy(branch.id, d, 1, lines, true);
    }
  }

  // ---- Önceki adımın stok girişlerinin faturaları (stoğa bağlanmadan) ----------
  const warehouses = await call<{ items: { id: string; branchId: string; isSales: boolean }[] }>(owner, 'GET', '/stock/warehouses');
  for (const e of entries) await invoice(e.branchId, e.supplierName, e.entryDate, e.invoiceNo, e.lines, false);

  ctx.log('  reçeteler ve alış faturaları yazıldı');

  // ---- Satıştan stok düşümü ve geçmiş satışlar ---------------------------------
  await call(owner, 'PUT', '/stock/sale-deduction/settings', { businessId, saleDeduction: true, allowNegative: true, restockReturns: false, deductSince: since });
  // Bu bölümün en uzun adımı. Gün gün ve sırayla: stok defteri kart satırlarını kilitler, yan yana çalışan iki şube birbirini bekler.
  for (const branch of branches)
    for (let day = since; day <= today; day = addDays(day, 1)) {
      const r = await call<{ result: { processed: number } | null }>(owner, 'POST', '/stock/sale-deduction/backfill', { businessId, branchId: branch.id, from: day, to: day });
      bump('stoktan düşülen fiş', r.result?.processed ?? 0);
    }
  await call(owner, 'POST', '/stock/costs/recalculate', { businessId });

  ctx.log('  geçmiş satışlar stoktan düşüldü');

  await seedTransfersAndCount(ctx, card, warehouses.items, lead);
  await seedOrders(ctx, { card, party, warehouses: warehouses.items, lead, boss, invoice, nextNo });
  await seedPayments(ctx, party);
  await seedExpenses(ctx, category, service.id);
  await seedClosings(ctx, category, boss);
}

const stepOf = (c: Card) => (c.unit === 'adet' ? 5 : 0.5);

/** Şubenin verilen günlerdeki satışlarının reçeteye göre tükettiği malzeme. */
function consumption(ctx: OrnekContext, branchKey: string, from: string, to: string) {
  const out = new Map<string, number>();
  for (const [key, day] of ctx.sold) {
    const [branch, date] = key.split('|');
    if (branch !== branchKey || date < from || date > to) continue;
    for (const [code, n] of day.qty) for (const [name, q] of RECIPES[code] ?? []) out.set(name, (out.get(name) ?? 0) + q * n);
  }
  return out;
}

async function loadCards(ctx: OrnekContext) {
  const list = await ctx.call<{ items: any[] }>(ctx.owner, 'GET', `/stock/products?businessId=${ctx.businessId}`);
  const out = new Map<string, Card>();
  for (const p of list.items) {
    out.set(p.name, { id: p.id, name: p.name, unitId: p.unit.id, unit: p.unit.abbreviation, category: p.category?.name ?? '', price: Math.round(Number(p.lastCost ?? p.listPrice)) });
  }
  return out;
}

/** Önceki adımın stok girişleri (satır satır, sayfalı gelir), giriş başına toplanmış. */
async function loadEntries(ctx: OrnekContext, from: string) {
  type Entry = { branchId: string; entryDate: string; supplierName: string; invoiceNo: string; lines: { name: string; unit: string; quantity: number; unitPrice: number }[] };
  const out = new Map<string, Entry>();
  for (let page = 1, seen = 0; ; page++) {
    const list = await ctx.call<{ items: any[]; count: number }>(ctx.owner, 'GET', `/stock/entries?businessId=${ctx.businessId}&from=${from}&to=${ctx.today}&status=ACTIVE&page=${page}`);
    for (const l of list.items) {
      if (!l.invoiceNo || !SUPPLIERS.some((s) => s.name === l.supplierName)) continue;
      const e: Entry = out.get(l.entryId) ?? { branchId: l.branchId, entryDate: String(l.entryDate).slice(0, 10), supplierName: l.supplierName, invoiceNo: l.invoiceNo, lines: [] };
      e.lines.push({ name: l.productName, unit: l.unit, quantity: Number(l.quantity), unitPrice: l.unitPrice });
      out.set(l.entryId, e);
    }
    seen += list.items.length;
    if (!list.items.length || seen >= list.count) return [...out.values()];
  }
}

/** Depolar arası iki transfer (biri yolda) ve onay bekleyen bir stok sayımı. */
async function seedTransfersAndCount(ctx: OrnekContext, card: (name: string) => Card, warehouses: { id: string; branchId: string; isSales: boolean }[], lead: (branchId: string) => OrnekMember) {
  const { call, owner, branches, today, addDays, bump } = ctx;
  const shop = (i: number) => warehouses.find((w) => w.branchId === branches[i].id && w.isSales)!.id;
  const dry = warehouses.find((w) => w.branchId === branches[0].id && !w.isSales);
  const transfer = async (from: string, to: string, day: string, items: [string, number][], note: string, receiveNow: boolean) => {
    await call(owner, 'POST', '/stock/transfers', { sourceWarehouseId: from, targetWarehouseId: to, transferDate: day, note, receiveNow, lines: items.map(([name, quantity]) => ({ productId: card(name).id, unitId: card(name).unitId, quantity })) });
    bump('stok transferi');
  };
  if (dry) await transfer(dry.id, shop(0), addDays(today, -2), [['Un', 3], ['Toz şeker', 4]], 'Mutfağa indirildi.', true);
  if (branches.length < 2) return;
  await transfer(shop(0), shop(branches.length - 1), today, [['Vanilya şurubu', 1], ['Peçete (paket)', 2]], 'Akşam servisiyle gidiyor.', false);

  // Sayılan miktarlar beklenene yakındır; onaylanmadığı için stoğu değiştirmez.
  const opened = await call<{ created: string[] }>(owner, 'POST', '/stock/counts', { warehouseIds: [shop(1)], productIds: ['Tam yağlı süt', 'Kaşar peyniri', 'Domates', 'Limon', 'Filtre kahve çekirdeği'].map((n) => card(n).id), note: 'Haftalık soğuk dolap sayımı' });
  const id = opened.created[0];
  const sheet = await call<{ lines: { productId: string; expectedQuantity: number }[] }>(owner, 'GET', `/stock/counts/${id}`);
  const counter = lead(branches[1].id).session;
  await call(counter, 'POST', `/stock/counts/${id}/entries`, { entries: sheet.lines.map((l, i) => ({ productId: l.productId, quantity: Math.max(0, Math.round((l.expectedQuantity - (i % 2 ? 0.4 : 0)) * 10) / 10) })) });
  await call(counter, 'POST', `/stock/counts/${id}/submit`);
  bump('stok sayımı');
}

interface OrderKit {
  card(name: string): Card;
  party: Map<string, string>;
  warehouses: { id: string; branchId: string; isSales: boolean }[];
  lead(branchId: string): OrnekMember;
  boss(branchId: string): OrnekMember;
  invoice(branchId: string, supplier: string, day: string, no: string, lines: { card?: Card; name: string; unit: string; quantity: number; unitPrice: number }[], linked: boolean, stop?: 'APPROVED' | 'PENDING'): Promise<{ id: string }>;
  nextNo(supplier: string): string;
}

/** Satın alma: her durumda en az bir sipariş, onaylı ve bekleyen talep. */
async function seedOrders(ctx: OrnekContext, kit: OrderKit) {
  const { call, owner, businessId, branches, addDays, bump, db, accountId } = ctx;
  // Sipariş uçları saatin gününü kullanır ve geçmiş teslim gününü reddeder.
  const today = ctx.clockDay();
  await call(owner, 'PUT', '/purchasing/settings', { businessId, approvalLimit: 2_500_000, coverDays: 7, historyDays: 28, priceTolerance: 5 });
  const depot = (i: number) => kit.warehouses.find((w) => w.branchId === branches[i % branches.length].id && w.isSales)!.id;
  type Order = { id: string; lines: { id: string }[] };
  const order = async (i: number, supplier: string, items: [string, number][], note: string, expected: number | null) => {
    const body = { warehouseId: depot(i), supplierId: kit.party.get(supplier), note, expectedDate: expected === null ? null : addDays(today, expected), lines: items.map(([name, quantity]) => ({ productId: kit.card(name).id, unitId: kit.card(name).unitId, quantity, unitPrice: kit.card(name).price })) };
    // Siparişi işletme müdürü açar, hesap sahibi onaylar.
    bump('satın alma siparişi');
    return call<Order>(ctx.manager, 'POST', '/purchasing/orders', body);
  };
  const approve = (o: Order) => call(owner, 'POST', `/purchasing/orders/${o.id}/approve`);
  const send = async (o: Order) => {
    await approve(o);
    await call(owner, 'POST', `/purchasing/orders/${o.id}/send`);
  };

  // Taslak: onay bekler. Onaylı: gönderilecek. Gönderilmiş: yarın bekleniyor.
  await order(0, 'Bornova Ambalaj', [['Karton bardak 12 oz', 1000], ['Bardak kapağı', 1000]], 'Bardak kritik seviyenin altında.', 3);
  await approve(await order(1, 'Ege Kavurma Evi', [['Espresso çekirdeği', 12], ['Türk kahvesi', 3]], 'Hafta sonu öncesi gelsin.', 2));
  await send(await order(2, 'Hal İçi Manav', [['Portakal', 25], ['Limon', 8]], 'Sabah teslim.', 1));

  // Kısmen gelen: sütün bir bölümü teslim edildi, kalanı bekleniyor.
  const partial = await order(0, 'Yeşilova Süt Çiftliği', [['Tam yağlı süt', 80], ['Yulaf sütü', 12]], 'Yulaf sütü stokta yokmuş, yarın gelecek.', 1);
  await send(partial);
  await call(owner, 'POST', `/purchasing/orders/${partial.id}/receipts`, { receiptDate: today, note: 'Yulaf sütü eksik', lines: [{ orderLineId: partial.lines[0].id, quantity: 48 }] });

  // Tamamen gelen ve faturasıyla eşlenen: açılış günü geriye çekilir (uç yalnız bugünü yazar).
  const items: [string, number][] = [['Fettuccine', 6], ['Dana kıyma', 8]];
  const done = await order(1, FOOD_SUPPLIER, items, 'Haftalık et siparişi.', 0);
  await send(done);
  const orderDay = addDays(today, -3);
  await db.run({ accountId }, (tx) => tx.$executeRaw`UPDATE purchase_orders SET order_date = ${new Date(`${orderDay}T00:00:00Z`)}, expected_date = ${new Date(`${addDays(today, -1)}T00:00:00Z`)}, created_at = created_at - interval '3 days', approved_at = approved_at - interval '3 days', sent_at = sent_at - interval '3 days' WHERE id = ${done.id}::uuid`);
  await call(owner, 'POST', `/purchasing/orders/${done.id}/receipts`, { receiptDate: addDays(today, -1), lines: items.map(([, quantity], i) => ({ orderLineId: done.lines[i].id, quantity })) });
  const matched = await kit.invoice(branches[1 % branches.length].id, FOOD_SUPPLIER, addDays(today, -1), kit.nextNo(FOOD_SUPPLIER), items.map(([name, quantity]) => ({ card: kit.card(name), name, unit: kit.card(name).unit, quantity, unitPrice: kit.card(name).price })), true, 'PENDING');
  // Önce eşlenir, sonra onaylanır: mal teslimle girdiği için fatura stoğa ikinci kez yazmaz.
  await call(owner, 'POST', `/purchasing/orders/${done.id}/matches`, { invoiceId: matched.id });
  await call(owner, 'POST', `/finance/invoices/${matched.id}/approve`, { acknowledgePriceDeviation: true });

  const cancelled = await order(2, 'Körfez Gıda Toptan', [['Vanilya şurubu', 6]], 'Yanlış ürün seçilmiş.', 4);
  await call(owner, 'POST', `/purchasing/orders/${cancelled.id}/close`, { reason: 'Yanlış ürün seçildi, yeniden açılacak.' });

  // Talepler: biri onay bekliyor, biri onaylandı.
  const request = (i: number, name: string, quantity: number, note: string) => {
    bump('satın alma talebi');
    return call<{ id: string }>(kit.boss(branches[i % branches.length].id).session, 'POST', '/purchasing/requests', { warehouseId: depot(i), neededBy: addDays(today, 3), note, lines: [{ productId: kit.card(name).id, unitId: kit.card(name).unitId, quantity }] });
  };
  await request(0, 'Yulaf sütü', 24, 'Kritik seviyenin altında, müşteri çok soruyor.');
  const ok = await request(2, 'Paket servis poşeti', 500, 'Paket siparişleri arttı.');
  await call(owner, 'POST', `/purchasing/requests/${ok.id}/approve`, { note: 'Uygun.' });
}

/** Vadesi gelen alış faturaları ödenir; bir tedarikçi bilerek geciktirilir. Cari müşteriye fatura ve tahsilat. */
async function seedPayments(ctx: OrnekContext, party: Map<string, string>) {
  const { call, owner, businessId, branches, today, addDays, bump } = ctx;
  for (const s of SUPPLIERS) {
    const open = await call<any>(owner, 'GET', `/finance/invoices/open?partyId=${party.get(s.name)}&kind=PAYMENT`);
    const due = (open.items as { id: string; branchName: string; dueDate: string | null; open: number }[]).filter((i) => i.dueDate && i.dueDate < today);
    for (const branch of branches) {
      const all = due.filter((i) => i.branchName === branch.name);
      // Liste vadeye göre sıralı gelir. Geciken tedarikçide vadesi en son geçen fatura açık kalır.
      const mine = s.name === LATE_SUPPLIER ? all.slice(0, -1) : all;
      if (!mine.length) continue;
      const pay = await call<{ id: string }>(owner, 'POST', '/finance/invoices', {
        branchId: branch.id, kind: 'PAYMENT', partyType: 'SUPPLIER', partyId: party.get(s.name), documentDate: mine.at(-1)!.dueDate, paymentMethod: 'BANK_TRANSFER', amount: mine.reduce((a, i) => a + i.open, 0), description: 'Vadesi gelen faturaların ödemesi',
        allocations: mine.map((i) => ({ invoiceId: i.id, amount: i.open })), submit: true,
      });
      await call(owner, 'POST', `/finance/invoices/${pay.id}/approve`, {});
      bump('tedarikçi ödemesi');
    }
  }
  const customers = await call<{ items: { id: string; name: string }[] }>(owner, 'GET', `/finance/parties?businessId=${businessId}&role=CUSTOMER`);
  const office = customers.items.find((c) => c.name.startsWith('Ege Mimarlık'));
  if (!office) return;
  const sale = await call<{ id: string }>(owner, 'POST', '/finance/invoices', {
    branchId: branches[0].id, kind: 'SALES', partyType: 'CUSTOMER', partyId: office.id, documentNo: `KYK${today.slice(0, 4)}000001`, documentDate: addDays(today, -9), dueDate: addDays(today, 21), description: 'Toplantı ikramı (veresiye)',
    lines: [{ productName: 'Toplantı ikramı, 20 kişilik', quantity: 1, unit: 'adet', unitPrice: 600_000, vatRate: 10 }], submit: true,
  });
  await call(owner, 'POST', `/finance/invoices/${sale.id}/approve`, {});
  const got = await call<{ id: string }>(owner, 'POST', '/finance/invoices', {
    branchId: branches[0].id, kind: 'COLLECTION', partyType: 'CUSTOMER', partyId: office.id, documentDate: addDays(today, -2), paymentMethod: 'BANK_TRANSFER', amount: 300_000, description: 'Ara ödeme', autoAllocate: true, submit: true,
  });
  await call(owner, 'POST', `/finance/invoices/${got.id}/approve`, {});
  bump('müşteri faturası');
  bump('tahsilat');
}

/** Kira, fatura ve küçük giderler; sabit maliyetler ve banka hesabı. */
async function seedExpenses(ctx: OrnekContext, category: (name: string) => string, serviceId: string) {
  const { call, owner, branches, today, addDays, bump } = ctx;
  const expense = async (branchId: string, cat: string, ago: number, amount: number, description: string, paymentMethod = 'BANK_TRANSFER', extra: object = {}) => {
    await call(owner, 'POST', '/finance/expenses', { branchId, categoryId: category(cat), businessDate: addDays(today, -ago), amount, paymentMethod, description, ...extra });
    bump('gider');
  };
  // Sabit maliyetler: ayın 1'i kira, 5'i internet. Son dönem ödendi, gelecek dönem bekliyor.
  const rent = [24_000_000, 17_000_000, 19_000_000];
  const monthAgo = addDays(today, -31);
  const pending: { id: string; dueDate: string }[] = [];
  for (const [b, branch] of branches.entries()) {
    for (const [name, cat, amount, day] of [['Kira', 'Kira', rent[b % rent.length], 1], ['İnternet ve telefon', 'İnternet', 145_000, 5]] as const) {
      const cost = await call<{ id: string }>(owner, 'POST', '/finance/recurring-costs', { branchId: branch.id, categoryId: category(cat), name, amount, schedule: 'MONTHLY', monthDays: [day], paymentMethod: 'BANK_TRANSFER', startDate: monthAgo });
      bump('sabit maliyet');
      const list = await call<{ items: any[] }>(owner, 'GET', `/finance/recurring-costs/occurrences?branchId=${branch.id}&from=${monthAgo}&to=${today}&status=PENDING`);
      for (const o of list.items.filter((x) => (x.costId ?? x.recurringCostId ?? x.cost?.id) === cost.id)) pending.push({ id: o.id, dueDate: String(o.dueDate).slice(0, 10) });
    }
    await expense(branch.id, 'Elektrik', 12, [1_840_000, 1_260_000, 1_420_000][b % 3], 'Elektrik faturası');
    await expense(branch.id, 'Elektrik', 9, [410_000, 285_000, 330_000][b % 3], 'Su faturası');
    await expense(branch.id, 'Temizlik', 6, 187_500, 'Deterjan ve temizlik malzemesi', 'CARD');
    // Maaşlar gider yazılmaz: kâr raporu personel maliyetini çalışma kayıtlarından kendisi ekler.
    await expense(branch.id, 'Personel (', 4, [1_850_000, 1_400_000, 1_400_000][b % 3], 'Yemek ve yol ödemeleri');
  }
  for (const o of pending) await call(owner, 'POST', `/finance/recurring-costs/occurrences/${o.id}/pay`, { paidDate: o.dueDate });
  await expense(branches[0].id, 'Reklam', 5, 350_000, 'Sosyal medya reklamı', 'CARD');
  await expense(branches[0].id, 'Muhasebe', 8, 600_000, 'Mali müşavir');
  await expense(branches[1 % branches.length].id, 'Bakım', 0, 95_000, 'Klima filtresi değişimi', 'CARD');
  await expense(branches[0].id, 'Kargo', 1, 42_000, 'Şubeler arası kurye', 'CARD');
  // Onay bekleyen fatura: yönetimin önünde bir iş dursun.
  await call(owner, 'POST', '/finance/invoices', {
    branchId: branches[0].id, kind: 'PURCHASE', partyType: 'SUPPLIER', partyId: serviceId, documentNo: `UMS${today.slice(0, 4)}000041`, documentDate: addDays(today, -1), dueDate: addDays(today, 14), expenseCategoryId: category('Bakım'), description: 'Espresso makinesi bakımı', submit: true,
    lines: [{ productName: 'Yıllık bakım ve conta değişimi', quantity: 1, unit: 'adet', unitPrice: 480_000, vatRate: 20 }],
  });
  bump('onay bekleyen fatura');
  const bank = await call<{ id: string }>(owner, 'POST', '/finance/bank-accounts', { branchId: branches[0].id, name: 'İşletme hesabı', bankName: 'Örnek Banka', openingBalance: 185_000_000, openingDate: addDays(today, -30) });
  bump('banka hesabı');
  // Ekstre: karşılığı kayıtlı üç ödeme, eşlenmeyi bekler.
  await call(owner, 'POST', `/finance/bank-accounts/${bank.id}/imports`, {
    fileName: 'ekstre-ornek.csv',
    rows: [
      { date: addDays(today, -12), description: 'ELEKTRİK FATURASI ALSANCAK', amount: -1_840_000 },
      { date: addDays(today, -9), description: 'SU FATURASI ALSANCAK', amount: -410_000 },
      { date: addDays(today, -8), description: 'MALİ MÜŞAVİR ÖDEMESİ', amount: -600_000 },
    ],
  });
  bump('banka hareketi', 3);
}

/** Ertesi güne bırakılan kasa: 2.000 TL. */
const DAILY_FLOAT = 200_000;

/** Son iki haftanın kasa kapanışları: sayılan nakit gün sonu sayımından, kart tutarı sistemden. */
async function seedClosings(ctx: OrnekContext, category: (name: string) => string, boss: (branchId: string) => OrnekMember) {
  const { call, owner, branches, today, addDays, bump } = ctx;
  for (const branch of branches) {
    const who = boss(branch.id).session;
    let float = DAILY_FLOAT;
    for (let d = -14; d <= -1; d++) {
      const day = addDays(today, d);
      const form = await call<any>(owner, 'GET', `/finance/closings/form?branchId=${branch.id}&businessDate=${day}`);
      if (!form.blindCount) continue;
      for (const out of form.blindCount.cashOuts as { amount: number; note: string | null }[]) {
        await call(who, 'POST', '/finance/expenses', { branchId: branch.id, categoryId: category(out.note?.startsWith('Temizlik') ? 'Temizlik' : 'Malzeme'), businessDate: day, amount: out.amount, paymentMethod: 'CASH_REGISTER', description: out.note ?? 'Kasadan ödeme', fromClosing: true });
        bump('gider');
      }
      // Devir sayılan nakitten büyük olamaz (küçük ölçekli kurulumda kasa 2.000 TL'nin altında kalabilir).
      const carryOver = Math.min(DAILY_FLOAT, form.blindCount.countedCash);
      const base = { branchId: branch.id, businessDate: day, openingFloat: float, countedCash: form.blindCount.countedCash, carryOver, countSessionId: form.blindCount.sessionId };
      // Taslak kaydı kalem kalem sistem tutarını döndürür; kart ve yemek kartı beyanı ondan yazılır.
      const draft = await call<any>(owner, 'PUT', '/finance/closings', { ...base, lines: [] });
      const lines = (draft.lines as any[]).filter((l) => l.kind !== 'CASH' && (l.system ?? 0) > 0).map((l) => ({ lineId: l.lineId, declared: l.system }));
      const saved = await call<any>(who, 'PUT', '/finance/closings', { ...base, lines, submit: true, acknowledgeWarnings: true });
      float = carryOver;
      // Dünkü kapanış onay bekler; öncekiler onaylı.
      if (d < -1) await call(owner, 'POST', `/finance/closings/${saved.id}/approve`, { overrideStale: true, reason: 'Kasa verisi tamam, günlük kontrol yapıldı.' });
      bump('kasa kapanışı');
    }
  }
}

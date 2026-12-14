/**
 * Demo verisi: satış ekranı (POS-1).
 *
 * Ana kurulumun sonunda çağrılır ve her şeyi API üzerinden yazar. Satış ekranı
 * modülünü açar; kasadan gelmiş demo ürünlerini satış kataloğuna kategori
 * kategori alır (ürün anahtarı korunur: raporlar ve reçeteler aynı ürünü
 * görür) ve her şubeye bir terminal ekler (eşleme kodu panelden alınır).
 *
 * POS-2: kahvelere boy (porsiyon), süt ve ekstralar; köfteye pişme derecesi;
 * "Öğle menüsü" set menüsü (ana yemek + içecek ya da tatlı) ve hazır notlar.
 *
 * POS-3: terminal profilleri (Kasa, Salon el terminali), her şubede Salon ve
 * Bahçe bölümleri, masalar ve krokide kasa/kapı; ilk şubeye bir el terminali.
 *
 * POS-4: indirim türleri (Öğrenci, Personel, Sadık müşteri), izinli indirim
 * oranları, masada otomatik %10 servis ücreti, onay kuralları (iptal ve
 * zayi 250 ₺ üstü, adisyon iptali her zaman), Vardiya Sorumlusu rolüne limit.
 */

import { randomInt } from 'node:crypto';
import { pinProblem } from '../pos/pin';

interface DemoSession {
  token: string;
  accountId: string;
}

export interface DemoPosContext {
  call<T = any>(session: DemoSession, method: string, path: string, body?: unknown): Promise<T>;
  owner: DemoSession;
  businessId: string;
  branchIds: string[];
  bump(key: string, n?: number): void;
  log(line: string): void;
}

const PALETTE = ['#1F5FBF', '#0F7A2E', '#B42318', '#8A5300', '#6D28D9', '#0E7490', '#BE185D', '#5C5A55'];

export async function seedDemoPos(ctx: DemoPosContext) {
  const { call, owner, businessId } = ctx;
  await call(owner, 'PUT', '/modules/POS', { enabled: true });
  const opts = await call<{ soldProducts: { productKey: string; name: string; category: string | null; lastPrice: number }[] }>(owner, 'GET', `/pos/menu/link-options?businessId=${businessId}`);
  const byCategory = new Map<string, typeof opts.soldProducts>();
  for (const p of opts.soldProducts.slice(0, 60)) {
    const key = p.category?.trim() || 'Diğer';
    byCategory.set(key, [...(byCategory.get(key) ?? []), p]);
  }
  let i = 0;
  for (const [name, products] of byCategory) {
    const cat = await call<{ id: string }>(owner, 'POST', '/pos/menu/categories', { businessId, name, color: PALETTE[i % PALETTE.length] });
    i += 1;
    const res = await call<{ created: number }>(owner, 'POST', '/pos/menu/import', {
      businessId,
      items: products.map((p) => ({ productKey: p.productKey, name: p.name, price: p.lastPrice, menuCategoryId: cat.id })),
    });
    ctx.bump('posMenuItems', res.created);
  }
  // Hazır ödeme yöntemleri ilk okumada açılır.
  await call(owner, 'GET', `/pos/payment-methods?businessId=${businessId}`);
  for (const [n, branchId] of ctx.branchIds.entries()) {
    await call(owner, 'POST', '/pos/terminals', { branchId, name: n === 0 ? 'Ana kasa' : 'Kasa' });
    ctx.bump('posTerminals');
  }
  const extras = await seedDemoOptions(ctx);
  const floor = await seedDemoFloor(ctx);
  const ops = await seedDemoOps(ctx);
  ctx.log(`Satış ekranı: ${byCategory.size} kategori, ${ctx.branchIds.length} terminal, ${extras}, ${floor}, ${ops}`);
}

type MenuRow = { id: string; name: string; menuCategoryId: string | null };

/** POS-2 demo: seçim grupları, set menü ve hazır notlar (adı bulunmayan ürün atlanır). */
async function seedDemoOptions(ctx: DemoPosContext): Promise<string> {
  const { call, owner, businessId } = ctx;
  const menu = await call<{ items: MenuRow[]; categories: { id: string; name: string }[] }>(owner, 'GET', `/pos/menu?businessId=${businessId}`);
  const byName = new Map(menu.items.map((i) => [i.name, i]));
  const ids = (...names: string[]) => names.map((n) => byName.get(n)?.id).filter((x): x is string => !!x);
  const group = async (body: Record<string, unknown>, itemNames: string[]) => {
    const g = await call<{ id: string }>(owner, 'POST', '/pos/option-groups', { businessId, ...body });
    const itemIds = ids(...itemNames);
    if (itemIds.length) await call(owner, 'PATCH', `/pos/option-groups/${g.id}`, { itemIds });
    ctx.bump('posOptionGroups');
    return g.id;
  };
  const coffees = ['Latte', 'Cappuccino', 'Americano', 'Buzlu Latte', 'Filtre Kahve'];
  await group({ name: 'Boy', kind: 'PORTION', minSelect: 1, maxSelect: 1, options: [{ name: 'Küçük', priceDelta: -1_500 }, { name: 'Orta', isDefault: true }, { name: 'Büyük', priceDelta: 2_000 }] }, coffees);
  await group({ name: 'Süt', prompt: 'Hangi süt olsun?', minSelect: 1, maxSelect: 1, options: [{ name: 'Normal süt', isDefault: true }, { name: 'Laktozsuz süt', priceDelta: 1_500 }, { name: 'Yulaf sütü', priceDelta: 2_500 }] }, ['Latte', 'Cappuccino', 'Buzlu Latte']);
  await group({ name: 'Ekstralar', minSelect: 0, maxSelect: 3, allowRepeat: true, options: [{ name: 'Ekstra shot', priceDelta: 3_000 }, { name: 'Karamel şurup', priceDelta: 2_000 }, { name: 'Vanilya şurup', priceDelta: 2_000 }, { name: 'Tarçın' }] }, coffees);
  await group({ name: 'Pişme derecesi', minSelect: 1, maxSelect: 1, options: [{ name: 'Az pişmiş' }, { name: 'Orta', isDefault: true }, { name: 'İyi pişmiş' }] }, ['Izgara Köfte']);

  let sets = 0;
  const [ana, icecek, tatli] = [ids('Izgara Köfte', 'Tavuklu Sezar Salata', 'Fettuccine Alfredo'), ids('Ev Yapımı Limonata', 'Çay'), ids('Cheesecake', 'Brownie')];
  if (ana.length && icecek.length && tatli.length) {
    const slot = (name: string, items: { menuItemId: string; priceDelta?: number; isDefault?: boolean }[]) => call<{ id: string }>(owner, 'POST', '/pos/set-slots', { businessId, name, items });
    const sAna = await slot('Ana yemek', ana.map((menuItemId, i) => ({ menuItemId, isDefault: i === 0 })));
    const sIcecek = await slot('İçecek', icecek.map((menuItemId) => ({ menuItemId })));
    const sTatli = await slot('Tatlı', tatli.map((menuItemId, i) => ({ menuItemId, priceDelta: i === 0 ? 4_000 : 0 })));
    const categoryId = byName.get('Izgara Köfte')?.menuCategoryId ?? null;
    const set = await call<{ id: string }>(owner, 'POST', '/pos/menu/items', { businessId, name: 'Öğle Menüsü', price: 49_500, taxRateBp: 1000, kind: 'SET', menuCategoryId: categoryId, color: '#0E7490' });
    await call(owner, 'PUT', `/pos/menu/items/${set.id}/set-slots`, { slots: [{ slotId: sAna.id }, { slotId: sIcecek.id, alternativeGroup: 'Yanında' }, { slotId: sTatli.id, alternativeGroup: 'Yanında' }] });
    sets = 1;
    ctx.bump('posSetMenus');
  }
  const notes = ['Soğansız', 'Acısız', 'Sos ayrı', 'Buzsuz', 'Paket olacak'];
  for (const text of notes) await call(owner, 'POST', '/pos/note-presets', { businessId, text });
  return `4 seçim grubu, ${sets} set menü, ${notes.length} hazır not`;
}

/** POS-3 demo: profiller, bölümler, masalar, kroki aksesuarları, el terminali. */
async function seedDemoFloor(ctx: DemoPosContext): Promise<string> {
  const { call, owner, businessId } = ctx;
  await call(owner, 'PUT', '/pos/settings', { businessId, settings: { askGuestCount: true, colorRules: [{ minutes: 45, color: '#E6A700' }, { minutes: 90, color: '#D14343' }] } });
  const kasa = await call<{ id: string }>(owner, 'POST', '/pos/terminal-profiles', { businessId, name: 'Kasa', role: 'CASHIER', settings: { startPage: 'TABLES' } });
  const el = await call<{ id: string }>(owner, 'POST', '/pos/terminal-profiles', { businessId, name: 'Salon el terminali', role: 'ORDER', settings: { startPage: 'TABLES', afterOrder: 'TABLES', autoLockSec: 30, quickSales: false } });
  let tables = 0;
  for (const [n, branchId] of ctx.branchIds.entries()) {
    const terminals = await call<{ id: string; branchId: string }[]>(owner, 'GET', `/pos/terminals?branchId=${branchId}`);
    for (const t of terminals) await call(owner, 'PATCH', `/pos/terminals/${t.id}`, { profileId: kasa.id });
    if (n === 0) {
      const added = await call<{ terminal: { id: string } }>(owner, 'POST', '/pos/terminals', { branchId, name: 'El terminali 1' });
      await call(owner, 'PATCH', `/pos/terminals/${added.terminal.id}`, { profileId: el.id });
      ctx.bump('posTerminals');
    }
    const bahce = await call<{ id: string }>(owner, 'POST', '/pos/areas', { branchId, name: 'Bahçe', gridCols: 8, gridRows: 5 });
    await call(owner, 'POST', `/pos/areas/${bahce.id}/tables`, { count: 6, prefix: 'B', seats: 4 });
    const salon = await call<{ id: string }>(owner, 'POST', '/pos/areas', { branchId, name: 'Salon', gridCols: 10, gridRows: 5 });
    const filled = await call<{ layoutVersion: number; tables: { id: string; name: string; shape: string; x: number; y: number; w: number; h: number; rotation: number; seats: number }[] }>(owner, 'POST', `/pos/areas/${salon.id}/tables`, { count: 8, prefix: 'Masa', seats: 4 });
    // Masaları iki sıraya aralıklı diz, kapı ve kasa ekle.
    const placed = filled.tables.map((t, i) => ({ id: t.id, name: t.name, shape: i % 4 === 3 ? 'ROUND' : 'RECT', x: (i % 4) * 2, y: i < 4 ? 0 : 2, w: 1, h: 1, rotation: 0, seats: i % 4 === 3 ? 2 : 4 }));
    await call(owner, 'PUT', `/pos/areas/${salon.id}/layout`, {
      layoutVersion: filled.layoutVersion,
      tables: placed,
      fixtures: [
        { id: 'kasa', kind: 'CASHIER', x: 9, y: 0, w: 1, h: 2, rotation: 0 },
        { id: 'kapi', kind: 'DOOR_OPEN', x: 9, y: 4, w: 1, h: 1, rotation: 0 },
        { id: 'wc', kind: 'WC', x: 8, y: 4, w: 1, h: 1, rotation: 0 },
      ],
    });
    tables += 14;
  }
  ctx.bump('posTables', tables);
  return `${tables} masa, 2 terminal profili`;
}

/** POS-4 demo: indirim türleri, servis ücreti, onay kuralları, rol limiti, açıklama zorunluluğu. */
async function seedDemoOps(ctx: DemoPosContext): Promise<string> {
  const { call, owner, businessId } = ctx;
  for (const d of [
    { name: 'Öğrenci', type: 'PERCENT', value: 1000, scope: 'TICKET' },
    { name: 'Personel', type: 'PERCENT', value: 2000, scope: 'TICKET' },
    { name: 'Sadık müşteri', type: 'AMOUNT', value: 5000, scope: 'ANY' },
  ]) {
    await call(owner, 'POST', '/pos/ops/discounts', { businessId, ...d });
  }
  await call(owner, 'PUT', '/pos/ops/policy', { businessId, serviceChargeType: 'PERCENT', serviceChargeValue: 1000, serviceChargeAuto: true, serviceChargeOrderTypes: ['DINE_IN'], allowedDiscountRates: [5, 10, 15, 20], onlyDefinedDiscounts: false });
  // Etkin kurallardan önce demo sahibine PIN tanımla. Sahibi panelden kendi PIN'ini seçebilir.
  let pin: string;
  do { pin = String(randomInt(100_000, 1_000_000)); } while (pinProblem(pin));
  await call(owner, 'PUT', '/pos/me/pin', { pin });
  await call(owner, 'PUT', '/pos/ops/rules', {
    businessId,
    rules: [
      { action: 'LINE_VOID', enabled: true, threshold: 25_000 },
      { action: 'WASTE', enabled: true, threshold: 25_000 },
      { action: 'TICKET_CANCEL', enabled: true, threshold: 0 },
    ],
  });
  const roles = await call<{ id: string; name: string }[]>(owner, 'GET', '/roles');
  const lead = roles.find((r) => r.name === 'Vardiya Sorumlusu');
  if (lead) await call(owner, 'PUT', '/pos/ops/limits', { businessId, limits: [{ roleId: lead.id, maxDiscountPercent: 10, maxTreatDaily: 50_000, maxVoidCountDaily: 10 }] });
  // Ayar katmanı bütün olarak yazılır: işletmenin var olan anahtarları korunur.
  const current = await call<{ settings: Record<string, unknown> }>(owner, 'GET', `/pos/settings?businessId=${businessId}`);
  await call(owner, 'PUT', '/pos/settings', { businessId, settings: { ...current.settings, noteOnCancel: true, noteOnWaste: true } });
  // Promosyon motoru: hafta içi happy hour (içecek kategorileri) ve 3 al 2 öde.
  const menu = await call<{ categories: { id: string; name: string }[] }>(owner, 'GET', `/pos/menu?businessId=${businessId}`);
  const drinks = menu.categories.filter((c) => /içecek|kahve|çay|meşrubat/i.test(c.name)).map((c) => c.id);
  await call(owner, 'POST', '/pos/ops/promotions', { businessId, name: 'Happy hour', description: 'Hafta içi 17:00–19:00 içeceklerde %20', priority: 10, categoryIds: drinks, weekdays: [1, 2, 3, 4, 5], dailyStart: '17:00', dailyEnd: '19:00', effectType: 'PERCENT', effectValue: 2000 });
  await call(owner, 'POST', '/pos/ops/promotions', { businessId, name: 'İçecekte 3 al 2 öde', priority: 5, categoryIds: drinks, effectType: 'BUY_X_PAY_Y', buyQty: 3, payQty: 2, active: false });
  return '3 indirim türü, 2 promosyon, servis ücreti ve onay kuralları';
}

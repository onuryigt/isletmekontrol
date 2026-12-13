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
 */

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
  ctx.log(`Satış ekranı: ${byCategory.size} kategori, ${ctx.branchIds.length} terminal, ${extras}`);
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

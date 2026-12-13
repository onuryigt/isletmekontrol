/**
 * Demo verisi: satış ekranı (POS-1).
 *
 * Ana kurulumun sonunda çağrılır ve her şeyi API üzerinden yazar. Satış ekranı
 * modülünü açar; kasadan gelmiş demo ürünlerini satış kataloğuna kategori
 * kategori alır (ürün anahtarı korunur: raporlar ve reçeteler aynı ürünü
 * görür) ve her şubeye bir terminal ekler (eşleme kodu panelden alınır).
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
  ctx.log(`Satış ekranı: ${byCategory.size} kategori, ${ctx.branchIds.length} terminal`);
}

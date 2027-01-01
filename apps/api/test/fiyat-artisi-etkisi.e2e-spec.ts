/** Fiyatı artan ürünün satışı: değişiklik kataloğun kendisinden yazılır, satışlar gerçek tablodan okunur, kim görür. */
import { addDays } from '../src/workforce/availability';
import { Kisi, merkezKit, MerkezKit } from './merkez-kit';
import { istanbulDay } from './saat-kit';

const today = istanbulDay();
const ago = (n: number) => addDays(today, -n);
const RISE = 20;

describe('fiyatı artan ürünün satışı', () => {
  let k: MerkezKit;
  let mudur: Kisi;
  let calisan: Kisi;
  const id: Record<string, string> = {};
  const list = async (who: { token: string } = k.A) => (await k.api(who).get(`/pos/menu/price-effects?businessId=${k.A.businessId}`).expect(200)).body;

  beforeAll(async () => {
    k = await merkezKit('Zam Etkisi');
    for (const a of [k.A, k.B]) await k.api(a, a).put('/modules/POS').send({ enabled: true }).expect(200);
    for (const ad of ['Börek', 'Çorba', 'Ayran']) {
      id[ad] = (await k.api(k.A).post('/pos/menu/items').send({ businessId: k.A.businessId, name: ad, price: 10_000, taxRateBp: 1000 }).expect(201)).body.id;
      if (ad !== 'Ayran') await k.api(k.A).patch(`/pos/menu/items/${id[ad]}`).send({ price: 12_000 }).expect(200);
    }
    await k.db.query(`UPDATE sale_price_changes SET changed_at = ($2::date + interval '12 hours') AT TIME ZONE 'Europe/Istanbul' AT TIME ZONE 'UTC' WHERE account_id = $1`, [k.A.accountId, ago(RISE)]);
    // Merkez şubede her gün 20 adisyon. Börek zamdan önce her adisyonda, sonra beşte birinde; çorba hep her adisyonda.
    await k.db.query(
      `WITH src AS (SELECT id FROM sales_sources WHERE account_id = $1 AND branch_id = $2 LIMIT 1),
       s AS (
         INSERT INTO sales (id, account_id, business_id, branch_id, source_id, external_id, sold_at, total, business_date, updated_at)
         SELECT gen_random_uuid(), $1, $3, $2, src.id, 'zam-' || n || '-' || t, $4::date - n + interval '9 hours', 22000, $4::date - n, now()
         FROM src, generate_series(1, 48) n, generate_series(1, 20) t RETURNING id, external_id)
       INSERT INTO sale_items (id, account_id, sale_id, name, quantity, unit_price, total, product_key, tax_rate_bp)
       SELECT gen_random_uuid(), $1, s.id, m.name, 1, p.price, p.price, m.product_key, 1000
       FROM s JOIN pos_menu_items m ON m.id = ANY($5::uuid[])
       CROSS JOIN LATERAL (SELECT split_part(s.external_id, '-', 2)::int AS n, split_part(s.external_id, '-', 3)::int AS t) x
       CROSS JOIN LATERAL (SELECT CASE WHEN x.n < ${RISE} THEN 12000 ELSE 10000 END AS price) p
       WHERE m.name = 'Çorba' OR x.n >= ${RISE} OR x.t <= 4`,
      [k.A.accountId, k.A.branchId, k.A.businessId, today, [id['Börek'], id['Çorba']]],
    );
    mudur = await k.davet('Şube Müdürü', 'Müdür', [{ branchId: k.sube2 }]);
    calisan = await k.davet('Personel', 'Çalışan', [{ branchId: k.A.branchId }]);
  }, 120_000);
  afterAll(() => k.kapat());

  it('satışı düşen önce, tutan sonra; maliyet bilinmiyorsa ciroya bakılır; fiyatı değişmeyen yazılmaz', async () => {
    const d = await list();
    expect(d).toMatchObject({ currency: 'TRY', costKnown: false });
    expect(d.items).toEqual([
      { menuItemId: id['Börek'], name: 'Börek', saleUnit: 'PIECE', day: ago(RISE), oldPrice: 10_000, newPrice: 12_000, branchNames: [expect.any(String)], verdict: 'WORSE', change: -80, expectedPerDay: 20, perDay: 4, monthly: (4 * 12_000 - 20 * 10_000) * 30, basis: 'REVENUE', category: null, excused: false, tickets: 0 },
      expect.objectContaining({ name: 'Çorba', verdict: 'HELD', change: 0, monthly: 20 * 2_000 * 30 }),
    ]);
  });

  it('kategorinin fiyatı değişmeyen ürünleri de düştüyse zamma yazılmaz', async () => {
    const cat = (await k.api(k.A).post('/pos/menu/categories').send({ businessId: k.A.businessId, name: 'Sabah' }).expect(201)).body.id;
    const setCat = (ad: string, menuCategoryId: string | null) => k.db.query('UPDATE pos_menu_items SET menu_category_id = $2 WHERE id = $1', [id[ad], menuCategoryId]);
    await setCat('Börek', cat);
    await setCat('Ayran', cat);
    // Ayran da zam gününden sonra beşte birine iner.
    await k.db.query(
      `INSERT INTO sale_items (id, account_id, sale_id, name, quantity, unit_price, total, product_key, tax_rate_bp)
       SELECT gen_random_uuid(), $1, s.id, m.name, 1, 1000, 1000, m.product_key, 1000 FROM sales s JOIN pos_menu_items m ON m.id = $2
       WHERE s.account_id = $1 AND (split_part(s.external_id, '-', 2)::int >= ${RISE} OR split_part(s.external_id, '-', 3)::int <= 4)`,
      [k.A.accountId, id['Ayran']],
    );
    expect((await list()).items.find((i: any) => i.name === 'Börek')).toMatchObject({ verdict: 'HELD', change: 0, category: -80, excused: true });
    await setCat('Börek', null);
  });

  it('kayda yazılmadan (lansmanla) açılan ürünün eski kapanışı bugüne uzamaz', async () => {
    await k.api(k.A).patch(`/pos/menu/items/${id['Çorba']}`).send({ active: false }).expect(200);
    const r = await k.db.query(`UPDATE audit_logs SET created_at = ($2::date + interval '12 hours') WHERE account_id = $1 AND action = 'pos.item_updated' AND entity_id = $3 AND jsonb_typeof(meta->'changes'->'active') = 'object'`, [k.A.accountId, ago(12), id['Çorba']]);
    expect(r.rowCount).toBe(1);
    await k.db.query('UPDATE pos_menu_items SET active = true WHERE id = $1', [id['Çorba']]);
    expect((await list()).items.map((i: any) => i.name)).toContain('Çorba');
  });

  it('şubede "Satışta" kapalıyken geçen günler sayılmaz', async () => {
    const put = (available: boolean) => k.api(k.A).put(`/pos/menu/items/${id['Çorba']}/branches/${k.A.branchId}`).send({ available }).expect(200);
    await put(false);
    await k.db.query(`UPDATE audit_logs SET created_at = ($2::date + interval '12 hours') WHERE account_id = $1 AND action = 'pos.branch_price_set'`, [k.A.accountId, ago(12)]);
    const names = async () => (await list()).items.map((i: any) => i.name);
    expect(await names()).toEqual(['Börek']);
    // Bugün açılması geçen kapalı günleri geri getirmez.
    await put(true);
    expect(await names()).toEqual(['Börek']);
  });

  it('satışa kapalı geçen günler sayılmaz', async () => {
    await k.api(k.A).put('/pos/branch-stock-outs').send({ branchId: k.A.branchId, menuItemId: id['Börek'], out: true, reason: 'SOLD_OUT' }).expect(200);
    await k.db.query(`UPDATE audit_logs SET created_at = ($2::date + interval '12 hours') WHERE account_id = $1 AND action = 'pos.stock_out'`, [k.A.accountId, ago(10)]);
    expect((await list()).items).toEqual([]);
  });

  it('müdür yalnız kendi şubesine bakar; yetkisiz çalışan ve başka hesap göremez', async () => {
    expect((await list(mudur)).items).toEqual([]);
    await k.api(calisan).get(`/pos/menu/price-effects?businessId=${k.A.businessId}`).expect(403);
    await k.api(k.B, k.B).get(`/pos/menu/price-effects?businessId=${k.A.businessId}`).expect(404);
  });
});

/** Yeni ürün tuttu mu: ürünler katalogdan açılır, satışlar gerçek tablodan okunur, kim görür. */
import { addDays } from '../src/workforce/availability';
import { Kisi, merkezKit, MerkezKit } from './merkez-kit';
import { istanbulDay } from './saat-kit';

const today = istanbulDay();
const ago = (n: number) => addDays(today, -n);

describe('yeni ürün tuttu mu', () => {
  let k: MerkezKit;
  let mudur: Kisi;
  let calisan: Kisi;
  const id: Record<string, string> = {};
  const list = async (who: { token: string } = k.A) => (await k.api(who).get(`/pos/menu/new-items?businessId=${k.A.businessId}`).expect(200)).body;
  /** Günde 20 adisyonun ilk `first`, 14 günden sonra ilk `later` tanesinde; `start` gün önce başlar. */
  const sell = (ad: string, start: number, first: number, later = first) =>
    k.db.query(
      `INSERT INTO sale_items (id, account_id, sale_id, name, quantity, unit_price, total, product_key, tax_rate_bp)
       SELECT gen_random_uuid(), $1, s.id, m.name, 1, 10000, 10000, m.product_key, 1000
       FROM sales s JOIN pos_menu_items m ON m.id = $2
       CROSS JOIN LATERAL (SELECT split_part(s.external_id, '-', 2)::int AS n, split_part(s.external_id, '-', 3)::int AS t) x
       WHERE s.account_id = $1 AND x.n <= $3 AND x.t <= CASE WHEN x.n > $3 - 14 THEN $4::int ELSE $5::int END`,
      [k.A.accountId, id[ad], start, first, later],
    );

  beforeAll(async () => {
    k = await merkezKit('Yeni Ürün');
    for (const a of [k.A, k.B]) await k.api(a, a).put('/modules/POS').send({ enabled: true }).expect(200);
    const menuCategoryId = (await k.api(k.A).post('/pos/menu/categories').send({ businessId: k.A.businessId, name: 'Tatlılar' }).expect(201)).body.id;
    for (const ad of ['Sütlaç', 'Kazandibi', 'Profiterol', 'Tiramisu', 'Ekler', 'Taze']) id[ad] = (await k.api(k.A).post('/pos/menu/items').send({ businessId: k.A.businessId, name: ad, price: 10_000, taxRateBp: 1000, menuCategoryId }).expect(201)).body.id;
    // Kaynağı fiyat değişikliği açar.
    await k.api(k.A).patch(`/pos/menu/items/${id['Sütlaç']}`).send({ price: 11_000 }).expect(200);
    await k.db.query(
      `INSERT INTO sales (id, account_id, business_id, branch_id, source_id, external_id, sold_at, total, business_date, updated_at)
       SELECT gen_random_uuid(), $1, $3, $2, src.id, 'yeni-' || n || '-' || t, $4::date - n + interval '9 hours', 20000, $4::date - n, now()
       FROM (SELECT id FROM sales_sources WHERE account_id = $1 AND branch_id = $2 LIMIT 1) src, generate_series(1, 110) n, generate_series(1, 20) t`,
      [k.A.accountId, k.A.branchId, k.A.businessId, today],
    );
    for (const ad of ['Sütlaç', 'Kazandibi', 'Profiterol']) await sell(ad, 110, 10);
    await sell('Tiramisu', 40, 16);
    await sell('Ekler', 40, 20, 5);
    await sell('Taze', 10, 10);
    mudur = await k.davet('Şube Müdürü', 'Müdür', [{ branchId: k.sube2 }]);
    calisan = await k.davet('Personel', 'Çalışan', [{ branchId: k.A.branchId }]);
  }, 120_000);
  afterAll(() => k.kapat());

  it('sönen önce, tutan sonra; eski ve iki haftadan yeni ürün yazılmaz', async () => {
    const d = await list();
    expect(d.currency).toBe('TRY');
    expect(d.items).toEqual([
      { menuItemId: id['Ekler'], name: 'Ekler', saleUnit: 'PIECE', categoryName: 'Tatlılar', start: ago(40), verdict: 'FADING', perDay: 5, firstPerDay: 20, sameShopsPerDay: 5, change: -75, tickets: 0, monthly: 5 * 10_000 * 30, rank: 6, of: 6, taken: false },
      expect.objectContaining({ name: 'Tiramisu', verdict: 'GOOD', perDay: 16, firstPerDay: 16, change: 0, rank: 1, of: 6 }),
    ]);
  });

  it('müdür yalnız kendi şubesine bakar; yetkisiz çalışan ve başka hesap göremez', async () => {
    expect((await list(mudur)).items).toEqual([]);
    await k.api(calisan).get(`/pos/menu/new-items?businessId=${k.A.businessId}`).expect(403);
    await k.api(k.B, k.B).get(`/pos/menu/new-items?businessId=${k.A.businessId}`).expect(404);
  });
});

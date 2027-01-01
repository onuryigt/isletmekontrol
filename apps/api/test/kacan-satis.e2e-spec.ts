/** Tükendiği için kaçan satış: işaretler ve satışlar gerçek kayıttan okunur, kim görür. */
import { addDays } from '../src/workforce/availability';
import { Kisi, merkezKit, MerkezKit } from './merkez-kit';
import { istanbulDay } from './saat-kit';

const today = istanbulDay();
const ago = (n: number) => addDays(today, -n);

describe('tükendiği için kaçan satış', () => {
  let k: MerkezKit;
  let calisan: Kisi;
  let mudur: Kisi;
  const id: Record<string, string> = {};
  const lost = async (who: { token: string }, branchId = k.A.branchId, account = k.A) => (await k.api(who, account).get(`/pos/stock-outs/lost-sales?branchId=${branchId}`).expect(200)).body;
  const mark = (ad: string, out: boolean, body: object = {}) => k.api(k.A).put('/pos/branch-stock-outs').send({ branchId: k.A.branchId, menuItemId: id[ad], out, ...body }).expect(200);
  /** Son yazılan kaydı şube saatiyle geçmişe taşır. */
  const back = (day: string, hour: number) =>
    k.db.query(`UPDATE audit_logs SET created_at = ($2::date + $3 * interval '1 hour') AT TIME ZONE 'Europe/Istanbul' AT TIME ZONE 'UTC' WHERE id = (SELECT id FROM audit_logs WHERE account_id = $1 AND action IN ('pos.stock_out', 'pos.stock_back') ORDER BY created_at DESC LIMIT 1)`, [k.A.accountId, day, hour]);

  beforeAll(async () => {
    k = await merkezKit('Kaçan Satış');
    await k.api(k.A).put('/modules/POS').send({ enabled: true }).expect(200);
    await k.api(k.B, k.B).put('/modules/POS').send({ enabled: true }).expect(200);
    for (const [ad, price] of [['Börek', 5_000], ['Çorba', 8_000], ['Kaldırılan', 9_000]] as const) id[ad] = (await k.api(k.A).post('/pos/menu/items').send({ businessId: k.A.businessId, name: ad, price, taxRateBp: 1000 }).expect(201)).body.id;
    // Altı hafta, her gün 10:00 ile 19:00 arası her saat birer adet; 2 gün önce 15:00'te börek ve çorba bitti, öteki ürün kaldırıldı.
    await k.db.query(
      `WITH t AS (
         INSERT INTO pos_tickets (id, account_id, branch_id, business_id, number, status, opened_at, updated_at, opened_by_name)
         SELECT gen_random_uuid(), $1, $2, $3, n, 'PAID', ($4::date - n + interval '12 hours') AT TIME ZONE 'Europe/Istanbul' AT TIME ZONE 'UTC', now(), 'Kasa' FROM generate_series(1, 42) n RETURNING id, number)
       INSERT INTO pos_ticket_lines (id, account_id, ticket_id, menu_item_id, name, product_key, tax_rate_bp, unit_price, quantity, total, added_by_name, created_at, updated_at)
       SELECT gen_random_uuid(), $1, t.id, i.id, i.name, 'x', 1000, i.p, 1, i.p, 'Kasa', ($4::date - t.number + h * interval '1 hour') AT TIME ZONE 'Europe/Istanbul' AT TIME ZONE 'UTC', now()
       FROM t, generate_series(10, 19) h, (VALUES ($5::uuid, 'Börek', 5000), ($6::uuid, 'Çorba', 8000), ($7::uuid, 'Kaldırılan', 9000)) i(id, name, p)
       WHERE NOT (t.number = 2 AND h >= 15)`,
      [k.A.accountId, k.A.branchId, k.A.businessId, today, id['Börek'], id['Çorba'], id['Kaldırılan']],
    );
    for (const ad of ['Börek', 'Çorba', 'Kaldırılan']) {
      await mark(ad, true, { reason: ad === 'Kaldırılan' ? 'CLOSED_PERMANENTLY' : 'SOLD_OUT' });
      await back(ago(2), 15);
      await mark(ad, false);
      await back(ago(1), 9);
    }
    mudur = await k.davet('Şube Müdürü', 'Müdür Merkez', [{ branchId: k.A.branchId }]);
    calisan = await k.davet('Personel', 'Çalışan Bir', [{ branchId: k.A.branchId }]);
  }, 120_000);
  afterAll(() => k.kapat());

  it('kapalı saatlerdeki olağan satış, tutarı ve günü; bilerek kaldırılan yazılmaz', async () => {
    const d = await lost(k.A);
    expect(d).toMatchObject({ to: today, from: ago(27), currency: 'TRY', count: 2, amount: 65_000 });
    expect(d.items).toEqual([
      { menuItemId: id['Çorba'], name: 'Çorba', saleUnit: 'PIECE', days: 1, quantity: 5, perDay: 5, amount: 40_000, usualStart: null },
      { menuItemId: id['Börek'], name: 'Börek', saleUnit: 'PIECE', days: 1, quantity: 5, perDay: 5, amount: 25_000, usualStart: null },
    ]);
    expect(await lost(k.A, k.sube2)).toMatchObject({ count: 0, amount: 0, items: [] });
  });

  it('gün sonunda topluca açılan ürün o anda açılmış sayılır; iş günü gece yarısında bölünmez', async () => {
    // Açılış kaydı hiç yazılmamış: 2 gün önce biten ürün dünün sonuna dek kapalı görünürdü.
    await k.db.query(`DELETE FROM audit_logs WHERE account_id = $1 AND action = 'pos.stock_back' AND entity_id = ANY($2)`, [k.A.accountId, [id['Börek'], id['Çorba']]]);
    await k.db.query(`INSERT INTO pos_drawers (id, account_id, branch_id, is_main, reset_stock) VALUES (gen_random_uuid(), $1, $2, true, true) ON CONFLICT DO NOTHING`, [k.A.accountId, k.A.branchId]);
    await k.db.query('UPDATE pos_drawers SET reset_stock = true WHERE branch_id = $1', [k.A.branchId]);
    const end = (day: string, hour: number) => k.db.query(
      `INSERT INTO pos_day_closes (id, account_id, business_id, branch_id, business_date, total, origin, created_at, updated_at)
       VALUES (gen_random_uuid(), $1, $2, $3, $4::date, 0, 'PUSH', ($4::date + $5 * interval '1 hour') AT TIME ZONE 'Europe/Istanbul' AT TIME ZONE 'UTC', now())`, [k.A.accountId, k.A.businessId, k.A.branchId, day, hour]);
    expect((await lost(k.A)).count).toBe(0);
    await end(ago(2), 17);
    expect((await lost(k.A)).items.map((i: any) => [i.name, i.days, i.quantity])).toEqual([['Çorba', 1, 2], ['Börek', 1, 2]]);
    // İş günü saat 6'da dönünce gündüzün sonucu değişmez.
    await k.db.query('UPDATE branches SET day_cutoff_hour = 6 WHERE id = $1', [k.A.branchId]);
    expect((await lost(k.A)).items.map((i: any) => [i.name, i.days, i.quantity])).toEqual([['Çorba', 1, 2], ['Börek', 1, 2]]);
    await k.db.query('UPDATE branches SET day_cutoff_hour = NULL WHERE id = $1', [k.A.branchId]);
  });

  it('müdür kendi şubesini görür; başka şube, yetkisiz çalışan ve başka hesap göremez', async () => {
    expect((await lost(mudur)).count).toBeGreaterThan(0);
    await k.api(mudur).get(`/pos/stock-outs/lost-sales?branchId=${k.sube2}`).expect(403);
    await k.api(calisan).get(`/pos/stock-outs/lost-sales?branchId=${k.A.branchId}`).expect(403);
    await k.api(k.B, k.B).get(`/pos/stock-outs/lost-sales?branchId=${k.A.branchId}`).expect(404);
  });
});

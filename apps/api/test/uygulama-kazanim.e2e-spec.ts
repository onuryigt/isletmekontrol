/** Üyenin uygulama sepetinde bu siparişle ne kazanacağı (docs/sozlesme/uygulama-kazanim.md). */
import { randomUUID } from 'node:crypto';
import { mobileKit, type MobileKit } from './mobil-tekrar-kit';

jest.setTimeout(180_000);
describe('uygulama sepetinde kazanım', () => {
  let k: MobileKit;
  let m: Awaited<ReturnType<MobileKit['member']>>;
  const program = (body: object) => k.a.api.put('/loyalty/program').send({ businessId: k.a.businessId, type: 'POINTS', active: true, name: 'Puan', earnRateBp: 500, ...body }).expect(200);
  const quote = async (quantity = 1, extra: object = {}) => {
    const menu = (await k.http().get(`/mobile-app/pickup/${k.a.branchId}`).set(m.h).expect(200)).body;
    return (await m.post(`/pickup/${k.a.branchId}/quote`, { session: randomUUID(), requestId: randomUUID(), ticketToken: menu.ticketToken, lines: [{ ...k.a.line, quantity }], ...extra }).expect(200)).body;
  };
  beforeAll(async () => { k = await mobileKit(); m = await k.member('Kazanan Üye'); });
  afterAll(async () => { await k?.db.end(); await k?.app.close(); });

  it('indirim programında alan gelmez', async () => {
    await program({ type: 'DISCOUNT', discountRateBp: 1000 });
    expect(await quote()).not.toHaveProperty('earn');
  });

  it('damga: ödüle kaç damga kaldığını, en az harcamanın altında ne kadar eksik olduğunu söyler', async () => {
    await program({ type: 'STAMP', stampThreshold: 3, stampReward: 'Kahve', minSpend: 15_000 });
    expect((await quote()).earn).toEqual({ type: 'STAMP', points: 0, missing: 5_000 });
    expect((await quote(2)).earn).toEqual({ type: 'STAMP', points: 1, left: 2 });
    // İptal edilen satıştan eksiye düşmüş kartta kalan damga eksi bakiyeden sayılır.
    await k.db.query('UPDATE loyalty_members SET balance = -1 WHERE id = $1', [m.id]);
    expect((await quote(2)).earn).toEqual({ type: 'STAMP', points: 1, left: 3 });
    await k.db.query('UPDATE loyalty_members SET balance = 0 WHERE id = $1', [m.id]);
  });

  it('yalnız seçilen ürünler kazandırıyorsa seçim dışı sepet kazandırmaz', async () => {
    await program({ earnScope: { itemIds: [k.a.item], categoryIds: [] }, minSpend: 0 });
    expect((await quote()).earn).toEqual({ type: 'POINTS', points: 500 });
    await k.db.query(`UPDATE loyalty_scopes SET earn = $1 WHERE business_id = $2`, [JSON.stringify({ itemIds: [randomUUID()], categoryIds: [] }), k.a.businessId]);
    expect(await quote()).not.toHaveProperty('earn');
    await program({ earnScope: null });
  });

  it('puan: sepette söylenen puan, sipariş teslim edilince karta aynen yazılır', async () => {
    await program({ minSpend: 0 });
    expect((await quote()).earn).toEqual({ type: 'POINTS', points: 500 });
    expect((await quote(2)).earn).toEqual({ type: 'POINTS', points: 1000 });
    await deliver();
    expect((await m.me()).member.balance).toBe(500);
  });

  it('oranı sıfır olan üyeye "daha ekleyin" denmez: eklemek kazandırmaz', async () => {
    const [{ earn_rate_bp: rate }] = await k.rows('SELECT earn_rate_bp FROM loyalty_programs WHERE business_id = $1', k.a.businessId);
    await k.db.query('UPDATE loyalty_programs SET earn_rate_bp = 0, min_spend = 15000 WHERE business_id = $1', [k.a.businessId]);
    expect(await quote()).not.toHaveProperty('earn');
    await k.db.query('UPDATE loyalty_programs SET earn_rate_bp = $1, min_spend = 0 WHERE business_id = $2', [rate, k.a.businessId]);
  });

  it('eve servis: kazanım, karta yazılan gibi teslimat ücretli toplamdan hesaplanır', async () => {
    const delivery = { address: 'Moda Cad. No 5', neighborhood: 'Caferağa', phone: '05321112233' };
    await k.a.api.put(k.a.panel + '/app').send({ delivery: true }).expect(200);
    await k.a.save('/zones', { name: 'Yakın', neighborhoods: ['Caferağa'], minimum: 0, fee: 2500, taxRateBp: 2000 });
    await k.db.query('UPDATE loyalty_programs SET min_spend = 12000 WHERE business_id = $1', [k.a.businessId]);
    const before = (await m.me()).member.balance;
    expect(await quote(1, { delivery })).toMatchObject({ total: 12_500, earn: { type: 'POINTS', points: 625 } });
    await deliver({ delivery }, ['approve', 'prepared', 'handover', 'deliver']);
    expect((await m.me()).member.balance - before).toBe(625);
    await k.db.query('UPDATE loyalty_programs SET min_spend = 0 WHERE business_id = $1', [k.a.businessId]);
  });

  it('ürün puanı: kural ürün başınaysa sepet ve kart aynı puanı yazar', async () => {
    // Ayar, puan hareketi olan programda değiştirilemediği için doğrudan yazılır.
    await k.db.query(`INSERT INTO pos_ops_policies (id, account_id, business_id, loyalty_rules, updated_at) SELECT gen_random_uuid(), account_id, id, $1, now() FROM businesses WHERE id = $2
      ON CONFLICT (business_id) DO UPDATE SET loyalty_rules = excluded.loyalty_rules`, [JSON.stringify({ productMode: true, earn: [{ itemId: k.a.item, points: 300 }], rewards: [], excluded: [] }), k.a.businessId]);
    const before = (await m.me()).member.balance;
    expect((await quote(2)).earn).toEqual({ type: 'POINTS', points: 600 });
    await deliver();
    expect((await m.me()).member.balance - before).toBe(300);
  });

  async function deliver(extra: object = {}, steps = ['approve', 'prepared', 'deliver']) {
    const p = await k.pickup(m, extra);
    await p.send().expect(201);
    const { delivery_id: id } = (await k.rows('SELECT delivery_id FROM mobile_orders WHERE client_op_id = $1', p.requestId))[0];
    for (const step of steps) await k.a.act(id, step);
  }
});

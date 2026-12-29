/**
 * Açık adisyon ya da açık kasa varken işletmenin para birimi değişmez: 90 liralık
 * hesap 90 avro sayılmasın. Hepsi kapanınca değişir; başka alanlar hep kaydedilir.
 */
import { Pos5, pos5Setup } from './pos5-kit';

jest.setTimeout(120_000);

describe('açık hesap varken para birimi', () => {
  let k: Pos5;
  const patch = (body: object) => k.kit.api(k.A).patch('/businesses/' + k.A.businessId).send(body);
  const current = async () => (await k.db.query('SELECT currency FROM businesses WHERE id = $1', [k.A.businessId])).rows[0].currency;
  const blocked = async (counts: object) => {
    expect((await patch({ currency: 'EUR' }).expect(409)).body).toMatchObject({ code: 'CURRENCY_IN_USE', ...counts });
    expect(await current()).toBe('TRY');
  };

  beforeAll(async () => { k = await pos5Setup('Birim değişimi', [], false); });
  afterAll(async () => k?.close());

  it('açık adisyon ve açık kasa kapanana kadar değişmez', async () => {
    const drawer = (await k.M().get('/pos/day-end').expect(200)).body;
    await k.M().post('/pos/drawers/' + drawer.id + '/open').send({ opening: 0 }).expect(200);
    const t = await k.ticketWith(k.M(), [[k.items.cay, 1]]);
    await blocked({ openTickets: 1, openDrawers: 1 });
    await k.kit.api(k.A).put('/onboarding/business').send({ name: 'Birim değişimi', currency: 'EUR' }).expect(409);

    // Birim aynıysa ya da gönderilmediyse engel yok.
    await patch({ currency: 'TRY', taxOffice: 'Kadıköy' }).expect(200);
    await patch({ taxOffice: 'Beşiktaş' }).expect(200);

    await k.kit.cmd(k.M(), t, { type: 'PAY', paymentMethodId: k.methods.cash.id });
    await blocked({ openTickets: 0, openDrawers: 1 });
    await k.db.query('UPDATE pos_drawer_sessions SET closed_at = now() WHERE branch_id = $1', [k.A.branchId]);
    expect((await patch({ currency: 'EUR' }).expect(200)).body.currency).toBe('EUR');
  });

  it('aynı anda açılan adisyon beklenir ve görülür', async () => {
    await patch({ currency: 'TRY' }).expect(200);
    const t = await k.ticketWith(k.M(), [[k.items.cay, 1]]).catch(() => null);
    const id = t?.id ?? (await k.db.query('SELECT id FROM pos_tickets WHERE account_id = $1 LIMIT 1', [k.A.accountId])).rows[0].id;
    await k.db.query(`UPDATE pos_tickets SET status = 'CANCELLED', closed_at = now() WHERE account_id = $1 AND status = 'OPEN'`, [k.A.accountId]);
    // Yeni adisyon işletme satırını paylaşımlı kilitler; henüz kesinleşmemişken gelen değişiklik bekler.
    await k.db.query('BEGIN');
    await k.db.query('SELECT 1 FROM businesses WHERE id = $1 FOR KEY SHARE', [k.A.businessId]);
    await k.db.query(`UPDATE pos_tickets SET status = 'OPEN', closed_at = NULL WHERE id = $1`, [id]);
    const change = patch({ currency: 'EUR' }).then((r) => r);
    await new Promise((r) => setTimeout(r, 1_000));
    await k.db.query('COMMIT');
    expect([(await change).status, (await change).body.code]).toEqual([409, 'CURRENCY_IN_USE']);
  });

  it('birim değişirken açılan kasa değişikliğin bitmesini bekler', async () => {
    await k.db.query(`UPDATE pos_tickets SET status = 'CANCELLED', closed_at = now() WHERE account_id = $1 AND status = 'OPEN'`, [k.A.accountId]);
    const till = (await k.M().post('/pos/drawers').send({ name: 'Bar' })).body.id ?? (await k.M().get('/pos/day-end').expect(200)).body.id;
    let done = false;
    await k.db.query('BEGIN');
    await k.db.query(`UPDATE businesses SET currency = 'EUR' WHERE id = $1`, [k.A.businessId]);
    const open = k.M().post('/pos/drawers/' + till + '/open').send({ opening: 0 }).then((r) => { done = true; return r; });
    await new Promise((r) => setTimeout(r, 1_500));
    const early = done;
    await k.db.query('COMMIT');
    expect([(await open).status, early]).toEqual([200, false]);
  });
});

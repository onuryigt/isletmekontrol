/**
 * Fişsiz iade ve adisyonsuz zayi, kasiyerin gördüğü para biriminde yazılır:
 * işletmenin birimi bu arada değiştiyse hiçbir şey yazılmaz. Yanıtı kaybolan
 * işlem yeniden gönderilince birim değişmiş olsa da ilk kaydın sonucu döner.
 */
import { randomUUID } from 'node:crypto';

import { Pos5, pos5Setup } from './pos5-kit';

jest.setTimeout(120_000);

describe('fişsiz kayıtlarda beklenen para birimi', () => {
  let k: Pos5;
  // Kasa açıkken panel birimi değiştirmez; yarışın kendisi veritabanından kurulur.
  const setCurrency = (currency: string) => k.db.query('UPDATE businesses SET currency = $2 WHERE id = $1', [k.A.businessId, currency]);
  const items = () => [{ menuItemId: k.items.kebap, quantity: 1 }];
  const kinds = [
    ['loose-refunds', () => ({ methodId: k.methods.cash.id, reason: 'Hatalı tahsilat', ...k.approve() }), () => k.W()],
    ['waste', () => ({ reason: 'Bozulma' }), () => k.M()],
  ] as const;
  const counts = async () => (await k.db.query('SELECT (SELECT count(*) FROM pos_tickets WHERE account_id = $1)::int AS t, (SELECT count(*) FROM sales WHERE account_id = $1)::int AS s', [k.A.accountId])).rows[0];

  beforeAll(async () => {
    k = await pos5Setup('Beklenen Birim');
    await k.putSettings({ looseRefund: true });
  });
  afterAll(async () => k?.close());

  it.each(kinds)('%s: birim değiştiyse yazmaz; yazılmış işlemin tekrarı kendi birimiyle döner', async (path, extra, who) => {
    await setCurrency('EUR');
    const send = (body: object) => who().post('/pos/' + path).send({ items: items(), ...extra(), ...body });
    const status = async (id: string) => (await who().get('/pos/ops/' + id).expect(200)).body;
    const first = { clientOpId: randomUUID(), expectedCurrency: 'EUR' };
    const done = (await send(first).expect(200)).body;
    expect(done).toMatchObject({ currency: 'EUR', amount: 30_000, duplicate: false });

    await setCurrency('USD');
    const before = await counts();
    const stale = { clientOpId: randomUUID(), expectedCurrency: 'EUR' };
    expect((await send(stale).expect(409)).body).toMatchObject({ code: 'POS_CURRENCY_CHANGED', currency: 'USD', expectedCurrency: 'EUR' });
    expect(await counts()).toEqual(before);
    expect(await status(stale.clientOpId)).toMatchObject({ applied: false });

    // Yanıtı kaybolmuş ilk işlem: yeni kayıt açılmaz, sonuç eski biriminde.
    expect((await send(first).expect(200)).body).toMatchObject({ ticketId: done.ticketId, currency: 'EUR', duplicate: true });
    // Birimi saklanmamış eski kayıt için yazmadan sorgu.
    expect(await status(first.clientOpId)).toMatchObject({ applied: true, loose: { ticketId: done.ticketId, number: done.number, amount: 30_000, currency: 'EUR' } });
    expect(await counts()).toEqual(before);

    // Alan verilmezse eskisi gibi çalışır.
    expect((await send({ clientOpId: randomUUID() }).expect(200)).body.currency).toBe('USD');
  });

  it('oturum okunduktan sonra değişen birim de yakalanır; yazılan kayıt işlem anındaki birimdedir', async () => {
    await setCurrency('EUR');
    // İşletme satırı tutulurken gelen istek bekler, sonra yeni birimi görür.
    await k.db.query('BEGIN');
    await k.db.query(`UPDATE businesses SET currency = 'USD' WHERE id = $1`, [k.A.businessId]);
    const req = (expectedCurrency?: string) => k.M().post('/pos/waste').send({ clientOpId: randomUUID(), reason: 'Bozulma', items: items(), expectedCurrency }).then((r) => r);
    const pending = [req('EUR'), req()];
    await new Promise((r) => setTimeout(r, 1_500));
    await k.db.query('COMMIT');
    const [stale, free] = await Promise.all(pending);
    expect([stale.status, stale.body.code]).toEqual([409, 'POS_CURRENCY_CHANGED']);
    expect([free.status, free.body.currency]).toEqual([200, 'USD']);
    expect((await k.saleOf(free.body.ticketId)).currency).toBe('USD');
  });

  it.each(kinds)('%s: sonucu bilinmeyen işlem kapatılınca geç gelen istek yazılmaz; yazılmış işlem kapatılmaz', async (path, extra, who) => {
    const send = (clientOpId: string) => who().post('/pos/' + path).send({ clientOpId, items: items(), ...extra() });
    const close = (id: string) => who().post('/pos/ops/' + id + '/close').send({}).expect(200);
    const id = randomUUID();
    const before = await counts();
    expect((await close(id)).body).toMatchObject({ applied: false, closed: true });
    expect((await close(id.toUpperCase())).body).toMatchObject({ applied: false, closed: true });
    expect((await send(id).expect(409)).body.code).toBe('POS_OPERATION_CLOSED');
    expect(await counts()).toEqual(before);
    expect((await who().get('/pos/ops/' + id).expect(200)).body).toMatchObject({ applied: false, closed: true });
    expect((await k.db.query("SELECT count(*)::int AS n FROM audit_logs WHERE account_id = $1 AND action = 'pos.op_closed' AND entity_id = $2", [k.A.accountId, id])).rows[0].n).toBe(1);

    // Bekleyen kayıt cihazda süresiz durur: günlük eskiyip silinse de kapatılan kimlik kapalı kalır.
    await k.db.query("DELETE FROM audit_logs WHERE account_id = $1 AND action = 'pos.op_closed'", [k.A.accountId]);
    expect((await send(id).expect(409)).body.code).toBe('POS_OPERATION_CLOSED');
    expect((await who().get('/pos/ops/' + id).expect(200)).body).toMatchObject({ applied: false, closed: true });
    expect(await counts()).toEqual(before);

    const written = randomUUID();
    const done = (await send(written).expect(200)).body;
    const res = (await close(written)).body;
    expect(res).toMatchObject({ applied: true, loose: { ticketId: done.ticketId } });
    expect(res.closed).toBeUndefined();

    // İkisi aynı anda gelirse ya yazılır ya kapanır, ikisi birden olmaz.
    const race = randomUUID();
    const [w, c] = await Promise.all([send(race).then((r) => r), close(race)]);
    expect([w.status, c.body.applied, !!c.body.closed]).toEqual(w.status === 200 ? [200, true, false] : [409, false, true]);
  });

  it('kapatılan kimlik ödeme olarak da işlenmez; aynı anda gelirse ya ödenir ya kapanır', async () => {
    const pay = async (id: string) => {
      const t = await k.ticketWith(k.M(), [[k.items.cay, 1]]);
      return { t, send: () => k.M().post('/pos/tickets/' + t.id + '/commands').send({ type: 'PAY', clientOpId: id, version: t.version, paymentMethodId: k.methods.cash.id }) };
    };
    const close = (id: string) => k.M().post('/pos/ops/' + id + '/close').send({}).expect(200);
    const id = randomUUID();
    const first = await pay(id);
    expect((await close(id)).body).toMatchObject({ applied: false, closed: true });
    expect((await first.send().expect(409)).body.code).toBe('POS_OPERATION_CLOSED');
    expect((await k.db.query('SELECT status, paid_total FROM pos_tickets WHERE id = $1', [first.t.id])).rows[0]).toEqual({ status: 'OPEN', paid_total: 0 });

    for (let i = 0; i < 6; i++) {
      const race = randomUUID();
      const next = await pay(race);
      const [w, c] = await Promise.all([next.send().then((r) => r), close(race)]);
      expect([w.status, c.body.applied, !!c.body.closed]).toEqual(w.status === 200 ? [200, true, false] : [409, false, true]);
    }
  });
});

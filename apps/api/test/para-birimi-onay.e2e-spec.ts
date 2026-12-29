/**
 * Avroyla çalışan işletmede onay yazıları avrodur: kasadaki açıklama, onay
 * kaydı ve yöneticiye giden bildirim. Kapanmış satışın iadesi, işletmenin
 * bugünkü ayarına değil satışın kayıtlı birimine göre yazılır.
 */
import { randomUUID } from 'node:crypto';

import { Pos5, pos5Setup } from './pos5-kit';

jest.setTimeout(120_000);

describe('onay yazılarında para birimi', () => {
  let k: Pos5;
  const owner = () => k.kit.api(k.A);
  // Açık kasada panel birimi değiştirmez (`CURRENCY_IN_USE`); kuraldan önce oluşmuş karışık günler veritabanından kurulur.
  const setCurrency = (currency: string) => k.db.query('UPDATE businesses SET currency = $2 WHERE id = $1', [k.A.businessId, currency]);
  const paid = async () => (await k.kit.cmd(k.M(), await k.ticketWith(k.M(), [[k.items.buyuk, 1]]), { type: 'PAY', paymentMethodId: k.methods.cash.id })).ticket;

  beforeAll(async () => {
    k = await pos5Setup('Birim onayı');
    await owner().put('/pos/ops/rules').send({ businessId: k.A.businessId, rules: [{ action: 'REFUND', enabled: true, threshold: 50_000 }] }).expect(200);
    await owner().put('/pos/approvals/settings/' + k.A.branchId).send({ minutes: 5, timeout: 'WAIT', roles: [], people: [{ membershipId: k.manager.membershipId }], rules: [] }).expect(200);
    await setCurrency('EUR');
  });
  afterAll(async () => k?.close());

  it('ödeme silme onayı avro yazar: açıklama, onay kaydı ve bildirim', async () => {
    const t = (await k.kit.cmd(k.M(), await paid(), { type: 'REOPEN', reason: 'Ödeme düzeltme' })).ticket;
    const del = { type: 'PAYMENT_VOID', paymentId: t.payments[0].id, reason: 'Yanlış tutar' };
    const need = await k.kit.cmd(k.M(), t, del, 403);
    expect(need.summary).toContain('1.000,00 €');
    expect(need.details.join(' ')).toContain('500,00 €');
    expect(JSON.stringify(need)).not.toMatch(/₺|\bTL\b/);
    const { id } = (await k.M().post('/pos/terminal/approvals/ticket/' + t.id).send({ ...del, clientOpId: randomUUID(), version: t.version }).expect(201)).body;
    const row = (await owner().get('/pos/approvals').expect(200)).body.rows.find((r: any) => r.id === id);
    expect(row.summary).toContain('1.000,00 €');
    // Onaylayanın ekranı tutarları bu birimle yazar.
    expect(row.snapshot.currency).toBe('EUR');
    // Birim saklanmadan önce açılmış talep, adisyonun satışındaki birimi alır; satışı yoksa tahmin edilmez.
    await k.db.query(`UPDATE pos_approval_requests SET snapshot = snapshot - 'currency' WHERE id = $1`, [id]);
    const again = async () => (await owner().get('/pos/approvals').expect(200)).body.rows.find((r: any) => r.id === id).snapshot;
    const saleId = (await k.db.query('SELECT sale_id FROM pos_tickets WHERE id = $1', [t.id])).rows[0].sale_id;
    expect(saleId).toBeTruthy();
    await setCurrency('USD');
    expect((await again()).currency).toBe('EUR');
    await k.db.query('UPDATE pos_tickets SET sale_id = NULL WHERE id = $1', [t.id]);
    expect((await again()).currency).toBeUndefined();
    await k.db.query('UPDATE pos_tickets SET sale_id = $2 WHERE id = $1', [t.id, saleId]);
    await setCurrency('EUR');
    const note = (await k.db.query(`SELECT body FROM notifications WHERE account_id = $1 AND entity_id = $2`, [k.A.accountId, id])).rows;
    expect(note.length).toBeGreaterThan(0);
    for (const n of note) expect(n.body).toContain('1.000,00 €');
  });

  it('günlük iptal ve kişi özeti birimlere ayrılır; karışık günde günlük tutarın birimi gelmez', async () => {
    const ask = async () => {
      const t = (await k.kit.cmd(k.M(), await paid(), { type: 'REOPEN', reason: 'Ödeme düzeltme' })).ticket;
      const { id } = (await k.M().post('/pos/terminal/approvals/ticket/' + t.id).send({ type: 'PAYMENT_VOID', paymentId: t.payments[0].id, reason: 'Yanlış tutar', clientOpId: randomUUID(), version: t.version }).expect(201)).body;
      const { rows, requesters } = (await owner().get('/pos/approvals').expect(200)).body;
      return { snapshot: rows.find((r: any) => r.id === id).snapshot, requesters };
    };
    const treat = async () => {
      const t = await k.ticketWith(k.M(), [[k.items.cay, 1]]);
      await k.kit.cmd(k.M(), t, { type: 'TREAT', lineId: t.lines[0].id, reason: 'Sadık müşteri' });
    };
    await treat();
    const euro = await ask();
    expect(euro.snapshot.treats).toMatchObject({ count: 1, currency: 'EUR' });
    // Hiç işlem yoksa birim yine bellidir.
    expect(euro.snapshot.voids).toEqual({ count: 0, amount: 0, currency: 'EUR' });
    const [mine] = euro.requesters;
    expect(mine.amounts).toEqual([{ currency: 'EUR', amount: mine.amount }]);

    // Avro satışı yazılmış adisyondaki ikram avro kalır, yeni ikram dolardır.
    await k.db.query(`UPDATE pos_tickets SET sale_id = (SELECT id FROM sales WHERE account_id = $1 AND currency = 'EUR' LIMIT 1)
      WHERE id IN (SELECT ticket_id FROM pos_ticket_events WHERE account_id = $1 AND type = 'TREAT')`, [k.A.accountId]);
    await setCurrency('USD');
    await treat();
    const mixed = await ask();
    expect(mixed.snapshot.treats).toMatchObject({ count: 2 });
    expect(mixed.snapshot.treats.currency).toBeUndefined();
    expect(mixed.requesters[0].amounts.map((a: any) => a.currency)).toEqual(['EUR', 'USD']);
    await setCurrency('EUR');
  });

  it('birim liraya dönse de avro satışın iadesi avro yazılır', async () => {
    const t = await paid();
    await setCurrency('TRY');
    const need = await k.kit.cmd(k.M(), t, { type: 'REFUND', reason: 'Hatalı tahsilat', restock: false }, 403);
    expect(need.summary).toContain('1.000,00 €');
    expect(need.details.join(' ')).toContain('500,00 €');
  });
});

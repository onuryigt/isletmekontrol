import { randomUUID } from 'node:crypto';

import { pos5Setup, Pos5 } from './pos5-kit';

jest.setTimeout(120_000);

describe('Ayrı cihaz ve oturumlarla eşzamanlı tahsilat', () => {
  let k: Pos5;
  let other: ReturnType<Pos5['W']>;
  beforeAll(async () => {
    k = await pos5Setup('Çift Kasa');
    const { deviceToken } = await k.kit.pairedTerminal(k.A, k.A.branchId, 'İkinci kasa');
    expect(deviceToken).not.toBe(k.deviceToken);
    other = k.kit.terminal(deviceToken, await k.kit.login(deviceToken, k.manager.membershipId, '8642'));
  });
  afterAll(async () => k?.close());
  beforeEach(() => k.fake.reset());

  const send = (device: typeof other, t: { id: string; version: number }, data: Record<string, unknown>) =>
    device.post(`/pos/tickets/${t.id}/commands`).send({ version: t.version, clientOpId: randomUUID(), ...data });
  const pay = () => ({ type: 'PAY', paymentMethodId: k.methods.cash.id, mode: 'FULL' });
  async function verifySale(id: string) {
    const rows = await k.db.query('SELECT amount, status FROM pos_ticket_payments WHERE ticket_id = $1', [id]);
    expect(rows.rows).toEqual([{ amount: 2000, status: 'SUCCESS' }]);
    expect((await k.db.query('SELECT id FROM sales WHERE external_id = $1', [id])).rowCount).toBe(1);
  }

  it('iki kasa aynı adisyonu aynı anda öderse tek satış oluşur', async () => {
    const t = await k.ticketWith(k.W(), [[k.items.cay, 1]]);
    const res = await Promise.all([send(k.W(), t, pay()), send(other, t, pay())]);
    expect(res.map(r => r.status).sort()).toEqual([200, 409]);
    expect(res.find(r => r.status === 409)?.body).toMatchObject({ code: 'TICKET_VERSION', ticket: { id: t.id, status: 'PAID', remaining: 0 } });
    await verifySale(t.id);
  });

  it('yeniden bağlanınca aynı kart komutunun iki kasada tekrarı yalnız bir cihaz çekimi yapar', async () => {
    const t = await k.ticketWith(k.W(), [[k.items.cay, 1]]);
    const data = { ...pay(), paymentMethodId: k.methods.card.id, clientOpId: randomUUID() };
    const results = await Promise.all([send(k.W(), t, data).expect(200), send(other, t, data).expect(200)]);
    expect(results.map(r => r.body.duplicate).sort()).toEqual([false, true]);
    const status = await other.get(`/pos/ops/${data.clientOpId}`).expect(200);
    expect(status.body).toMatchObject({ applied: true, ticketId: t.id, payment: { amount: 2000, status: 'SUCCESS' } });
    const retry = await send(other, t, data).expect(200);
    expect(retry.body).toMatchObject({ duplicate: true, ticket: { status: 'PAID', remaining: 0 } });
    expect(k.fake.calls.filter(c => c.op === 'charge')).toHaveLength(1);
    await verifySale(t.id);
  });

  it('iki kasa elle kapatmayı birlikte denediğinde tek satış oluşur', async () => {
    await k.putSettings({ autoCloseOnPaid: false });
    try {
      let t = await k.ticketWith(k.W(), [[k.items.cay, 1]]);
      t = (await send(k.W(), t, pay()).expect(200)).body.ticket;
      t = (await k.W().post(`/pos/tickets/${t.id}/unlock`).expect(200)).body.ticket;
      expect(t).toMatchObject({ status: 'OPEN', remaining: 0 });
      const jobs = [k.W(), other].map(device => ({ device, data: { type: 'CLOSE', clientOpId: randomUUID() } }));
      const res = await Promise.all(jobs.map(j => send(j.device, t, j.data)));
      expect(res.map(r => r.status).sort()).toEqual([200, 409]);
      const winner = jobs[res.findIndex(r => r.status === 200)];
      expect((await send(winner.device, t, winner.data).expect(200)).body).toMatchObject({ duplicate: true, ticket: { status: 'PAID' } });
      await verifySale(t.id);
    } finally {
      await k.putSettings({ autoCloseOnPaid: null });
    }
  });

  it('aynı işlem kimliği diğer adisyonda başarı gibi dönmez', async () => {
    const a = await k.ticketWith(k.W(), [[k.items.cay, 1]]);
    const b = await k.ticketWith(other, [[k.items.cay, 1]]);
    const data = { ...pay(), clientOpId: randomUUID() };
    const res = await Promise.all([send(k.W(), a, data), send(other, b, data)]);
    expect(res.map(r => r.status).sort()).toEqual([200, 409]);
    const winner = res.findIndex(r => r.status === 200);
    const settled = [a, b][winner];
    await verifySale(settled.id);
    const close = await send(other, settled, { type: 'CLOSE', clientOpId: data.clientOpId }).expect(409);
    expect(close.body.code).toBe('POS_OPERATION_CONFLICT');
    const open = await other.post('/pos/tickets').send({ clientOpId: data.clientOpId }).expect(409);
    expect(open.body.code).toBe('POS_OPERATION_CONFLICT');
    const loser = [b, a][winner];
    expect((await send(other, loser, data).expect(409)).body.code).toBe('POS_OPERATION_CONFLICT');
    expect((await k.db.query('SELECT id FROM pos_ticket_payments WHERE ticket_id = $1', [loser.id])).rowCount).toBe(0);
  });
});

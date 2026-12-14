import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import request from 'supertest';
import { sha256 } from '../src/pos/pos-auth.service';
import { createTestApp, signup, SignedUp, testEnv } from './helpers';
import { posKit } from './pos-helpers';

jest.setTimeout(120_000);

describe('G1 · terminal, tahsilat ve hesap ayrımı', () => {
  let app: INestApplication;
  let a: SignedUp;
  let b: SignedUp;
  const { api, terminal, login, pairedTerminal, cmd } = posKit(() => app, () => a);
  let db: Client;
  const path = '/pos/terminal/activation';
  const start = (code: string) => request(app.getHttpServer()).post(path).send({ code });
  const status = (deviceToken: string) => request(app.getHttpServer()).post(path + '/status').send({ deviceToken }).expect(200);
  const confirm = (code: string, name: string, branchId = a.branchId) =>
    api(a).post(path + '/confirm').send({ code, name, branchId });

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    a = await signup(app, 'Deneme Bir');
    b = await signup(app, 'Deneme İki');
    for (const owner of [a, b]) {
      await api(owner, owner).put('/modules/SALES').send({ enabled: true }).expect(200);
      await api(owner, owner).put('/modules/POS').send({ enabled: true }).expect(200);
      await api(owner, owner).put('/pos/me/pin').send({ pin: '2580' }).expect(200);
    }
  });
  afterAll(async () => { await db?.end(); await app?.close(); });

  async function session(owner: SignedUp) {
    const { deviceToken } = await pairedTerminal(owner, owner.branchId, 'Deneme kasası');
    const home = (await terminal(deviceToken).get('/pos/terminal').expect(200)).body;
    const staffToken = await login(deviceToken, home.staff[0].membershipId, '2580');
    return { deviceToken, staffToken, client: terminal(deviceToken, staffToken) };
  }

  it('A·P-97/05,10 · başka şube, çakışma, eşzamanlı onay, süre ve tekrar', async () => {
    await start('12345').expect(400);
    const code = '012345';
    const { deviceToken } = (await start(code).expect(201)).body;
    await start(code).expect(400);
    expect((await status(deviceToken)).body).toEqual({ status: 'pending' });
    expect([403, 404]).toContain((await confirm(code, 'Yabancı şube', b.branchId)).status);
    const responses = await Promise.all([confirm(code, 'Kasa A'), confirm(code, 'Kasa B')]);
    expect(responses.map(r => r.status).sort()).toEqual([201, 400]);
    expect((await status(deviceToken)).body).toEqual({ status: 'paired' });
    expect((await terminal(deviceToken).get('/pos/terminal').expect(200)).body.terminal.id).toBe(responses.find(r => r.status === 201)!.body.id);
    await api(b, b).post(path + '/confirm').send({ branchId: b.branchId, name: 'Tekrar', code }).expect(400);
    const late = (await start('987654').expect(201)).body;
    await db.query("UPDATE pos_activations SET expires_at = TIMESTAMP '2000-01-01 00:00:00' WHERE token_hash = $1", [sha256(late.deviceToken)]);
    expect((await status(late.deviceToken)).body).toEqual({ status: 'expired' });
    await confirm('987654', 'Geç').expect(400);
  });

  it('A·P-87/21,31,32 · ad ve tür kilidi sunucuda, başka hesap düzenleyemez', async () => {
    const base = '/pos/payment-methods';
    const { id } = (await api(a).post(base).send({ businessId: a.businessId, kind: 'UNPAID', name: 'Ödenmez' }).expect(201)).body;
    const methods = (await api(a).get(base).query({ businessId: a.businessId }).expect(200)).body.methods;
    expect(methods.find((m: { id: string }) => m.id === id).system).toBe(true);
    await api(a).patch(base + '/' + id).send({ name: 'Başka ad' }).expect(400);
    await api(a).patch(base + '/' + id).send({ kind: 'CASH' }).expect(400);
    await api(b, b).patch(base + '/' + id).send({ name: 'Başka ad' }).expect(404);
  });

  it('X-10/03,04 ve X-03/11,13 · ölçüm kalıcı, kuruş değişmez, oturum başka hesapta geçmez', async () => {
    const first = await session(a);
    const other = await session(b);
    await terminal(first.deviceToken, other.staffToken).get('/pos/terminal/subscription').expect(401);
    const summary = (await first.client.get('/pos/terminal/subscription').expect(200)).body;
    expect(summary).toMatchObject({ visible: true, due: false, payment: null });
    expect(typeof summary.missing).toBe('boolean');
    const product = (await api(a).post('/pos/menu/items').send({
      businessId: a.businessId, name: 'Tartım', saleUnit: 'KG', price: 12000,
    }).expect(201)).body;
    const opened = (await first.client.post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    const add = { type: 'ADD_ITEM', menuItemId: product.id, quantity: 0.351, measuredKg: 0.35056 };
    await cmd(first.client, opened, { ...add, quantity: 0.35 }, 400);
    await cmd(first.client, opened, { ...add, measuredKg: undefined, quantity: 2501 }, 400);
    await cmd(first.client, opened, add);
    const read = async () => (await first.client.get('/pos/tickets/' + opened.id).expect(200)).body;
    const saved = await read();
    expect(saved.lines[0]).toMatchObject({ measuredKg: 0.35056, quantity: 0.351, total: 4212 });
    await cmd(first.client, saved, { type: 'SET_QUANTITY', lineId: saved.lines[0].id, quantity: 0.4, measuredKg: 0.40004 });
    expect((await read()).lines[0]).toMatchObject({ measuredKg: 0.40004, quantity: 0.4, total: 4800 });
    await other.client.get('/pos/tickets/' + opened.id).expect(404);
    // C·P3-11/09 · başka hesap cihaz bilgisini göremez, devralma cihaz kilidini aşamaz.
    await db.query(`INSERT INTO pos_fiscal_tickets (ticket_id,account_id,branch_id,state,updated_at)
      VALUES ($1,$2,$3,'BUSY',NOW()) ON CONFLICT (ticket_id) DO UPDATE SET state='BUSY'`, [opened.id, a.accountId, a.branchId]);
    const lock = '/pos/tickets/' + opened.id + '/lock';
    await other.client.post(lock).send({}).expect(404);
    expect((await first.client.post(lock).send({ takeover: true }).expect(423)).body.code).toBe('TICKET_FISCAL_LOCKED');
  });
});

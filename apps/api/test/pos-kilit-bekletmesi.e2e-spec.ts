import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { as, SignedUp, signup, testEnv } from './helpers';
import { Till, tillKit } from './pos-kasa-gun-kit';

jest.setTimeout(120000);

/** Küçük sunucu: 5 bağlantı. Bir şubenin kasa kilidi başka işletmeyi bekletmez. */
describe('Kasa kilidinde bekleyen şube', () => {
  let k: Till, gate: Client, other: SignedUp;
  beforeAll(async () => {
    k = await tillKit('Kilitli kafe', [], 5);
    other = await signup(k.app, 'Komşu kafe');
    gate = new Client({ connectionString: testEnv().ownerUrl });
    await gate.connect();
    await k.open(0);
  });
  afterAll(async () => { await gate?.end(); await k?.close(); });

  const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
  const hold = async () => {
    await gate.query('BEGIN');
    await gate.query(`SELECT pg_advisory_xact_lock(hashtextextended('pos-kasa:' || $1, 0))`, [k.A.branchId]);
  };
  const pay = (t: { id: string; version: number }) => {
    const body = { type: 'PAY', paymentMethodId: k.methods.cash.id, clientOpId: randomUUID(), version: t.version };
    return () => k.M().post(`/pos/tickets/${t.id}/commands`).send(body).then(r => ({ status: r.status, body: r.body }));
  };
  const payments = (ids: string[]) => k.db.query('SELECT ticket_id FROM pos_ticket_payments WHERE ticket_id = ANY($1::uuid[])', [ids]).then(r => r.rows.length);
  const tickets = async (n: number) => {
    const list = [];
    for (let i = 0; i < n; i++) list.push(await k.k.ticketWith(k.M(), [[k.items.cay, 1]]));
    return list;
  };

  it('kilit sürerken başka işletme hemen yanıt alır; süresi dolan ödeme aynı kimlikle bir kez yazılır', async () => {
    const list = await tickets(8), sends = list.map(pay);
    await hold();
    const started = Date.now();
    const waiting = Promise.all(sends.map(async send => ({ ...await send(), ms: Date.now() - started })));
    await sleep(600);
    // İki kez: ilk bekleyenlerin süresi dolup sıradakiler geçince de yer kalmalı.
    const neighbour: { status: number; ms: number }[] = [];
    for (const wait of [0, 5000]) {
      await sleep(wait);
      const at = Date.now();
      const res = await as(k.app, other.token, other.accountId).get('/branches');
      neighbour.push({ status: res.status, ms: Date.now() - at });
    }
    await sleep(Math.max(0, 7000 - (Date.now() - started)));
    await gate.query('COMMIT');
    const first = await waiting;
    console.log('LAYOUT', JSON.stringify(neighbour), first.map(r => `${r.status}/${r.ms}`).join(' '));
    for (const r of neighbour) {
      expect(r.status).toBe(200);
      expect(r.ms).toBeLessThan(1000);
    }
    // Bekleyemeyen istek açık ve yeniden denenebilir yanıt alır, hiçbir şey yazmaz.
    const late = first.filter(r => r.status !== 200);
    expect(late.length).toBeGreaterThan(0);
    for (const r of late) expect(r).toMatchObject({ status: 503, body: { code: 'BUSY', message: expect.any(String) } });
    expect(await payments(list.map(t => t.id))).toBe(8 - late.length);
    // Kasa aynı işlem kimliğiyle yeniden gönderir: satış kaybolmaz, ikilenmez.
    const again = await Promise.all(sends.map(send => send()));
    expect(again.map(r => r.status)).toEqual(Array(8).fill(200));
    expect(await payments(list.map(t => t.id))).toBe(8);
  });

  it('kilitte bekleyen kuyruk aktarımı işlemi geri verir, sonra bir kez uygular', async () => {
    const [t] = await tickets(1);
    const op = { kind: 'COMMAND', ticketId: t.id, body: { type: 'PAY', paymentMethodId: k.methods.cash.id, clientOpId: randomUUID(), version: t.version, offline: true,
      clientAt: new Date().toISOString(), mode: 'AMOUNT', amount: 2000, tendered: 2000, expectedRemaining: 2000 } };
    const replay = () => k.M().post('/pos/replay').send({ ops: [op] }).expect(200).then(r => r.body.results[0]);
    await hold();
    const waiting = replay();
    await sleep(6500);
    await gate.query('COMMIT');
    const first = await waiting;
    expect(first).toMatchObject({ status: 'error' });
    // Cihaz kuyruğu yalnız 5xx yanıtı kendiliğinden yeniden dener.
    expect(first.error.status).toBeGreaterThanOrEqual(500);
    expect(await payments([t.id])).toBe(0);
    expect((await replay()).status).toBe('ok');
    expect((await replay()).status).toBe('duplicate');
    expect(await payments([t.id])).toBe(1);
  });
});

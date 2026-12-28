import { randomUUID } from 'node:crypto';
import { request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Client } from 'pg';
import { testEnv } from './helpers';
import { Till, tillKit } from './pos-kasa-gun-kit';

jest.setTimeout(240000);
const CHANGED = 'POS_DRAWER_SESSION_CHANGED';

/** Cari tahsilat tekrarının bağımsız denetimi: kopan bağlantı, süresi geçen kasa, limit, gün sonu toplamları. */
describe('Cari tahsilat tekrarı: denetim', () => {
  let k: Till, method: string;
  const query = async (sql: string, values: unknown[] = []) => (await k.db.query(sql, values)).rows;
  const party = async (debt = 100000) => {
    const { id } = (await k.M().post('/pos/accounts').send({ name: 'Cari ' + randomUUID().slice(0, 8) }).expect(200)).body;
    if (debt) await query("INSERT INTO pos_account_entries(id,account_id,business_id,branch_id,party_id,kind,amount,by_name) VALUES($1,$2,$3,$4,$5,'CHARGE',$6,'Deneme')",
      [randomUUID(), k.A.accountId, k.A.businessId, k.A.branchId, id, -debt]);
    return id as string;
  };
  const collect = (id: string, body: object, t = k.M()) => t.post(`/pos/accounts/${id}/collect`).send(body);
  const pay = (extra: object = {}) => ({ clientRequestId: randomUUID(), amount: 5000, method: 'CASH', ...extra });
  const rows = (id: string) => query("SELECT * FROM pos_account_entries WHERE party_id=$1 AND kind<>'CHARGE' ORDER BY created_at, id", [id]);
  const result = async (id: string) => (await k.M().get('/pos/accounts/requests/' + id).expect(200)).body;

  beforeAll(async () => {
    k = await tillKit('Denetim kafe', ['FINANCE']);
    const { api } = k.kit;
    await api(k.A).put('/pos/ops/policy').send({ businessId: k.A.businessId, serviceChargeType: 'NONE', serviceChargeValue: 0, serviceChargeAuto: false,
      serviceChargeOrderTypes: ['DINE_IN'], allowedDiscountRates: [], onlyDefinedDiscounts: false, accountsEnabled: true }).expect(200);
    method = (await api(k.A).post('/pos/payment-methods').send({ businessId: k.A.businessId, kind: 'ACCOUNT', name: 'Cari' }).expect(201)).body.id;
  });
  afterAll(async () => k?.close());

  it('boş (null) gönderilen isteğe bağlı alanlar yok sayılır', async () => {
    const id = await party(), open = (await k.open(0)).id;
    const first = (await collect(id, { clientRequestId: null, sessionId: null, discount: null, note: null, amount: 100, method: 'CASH' }).expect(200)).body;
    expect(first).toMatchObject({ net: 100, discount: 0, entry: { note: null } });
    const body = pay({ amount: 100, note: '   ', discount: 0 });
    await collect(id, body).expect(200);
    for (const same of [{ note: null, discount: null }, { note: undefined, discount: undefined }]) expect((await collect(id, { ...body, ...same }).expect(200)).body.duplicate).toBe(true);
    expect(await rows(id)).toHaveLength(2);
    await collect(id, { ...body, currency: 'EUR' }).expect(400);
    await k.count(open, { cash: 200, endDay: false });
  });

  it('bağlantı yanıttan önce kopsa da sonuç sorusu kesin yanıt verir, tekrar ikinci kez yazmaz', async () => {
    const id = await party(), open = (await k.open(0)).id;
    const server = k.app.getHttpServer();
    if (!server.listening) await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
    const port = (server.address() as AddressInfo).port;
    const prefix = new URL((await k.M().get('/pos/accounts')).request.url).pathname.replace('/pos/accounts', '');
    const headers = { authorization: 'Bearer ' + k.deviceToken, 'x-pos-session': await k.kit.login(k.deviceToken, k.manager.membershipId, '8642'), 'content-type': 'application/json' };
    // Yazılan istek cari satırında bekletilir; yanıt okunmadan bağlantı kesilir.
    const body = pay({ amount: 700, discount: 50, sessionId: open });
    const holder = new Client({ connectionString: testEnv().ownerUrl });
    await holder.connect();
    try {
      await holder.query('BEGIN');
      await holder.query('SELECT id FROM ledger_parties WHERE id=$1 FOR UPDATE', [id]);
      const lost = request({ host: '127.0.0.1', port, method: 'POST', path: `${prefix}/pos/accounts/${id}/collect`, headers });
      lost.on('error', () => undefined);
      lost.end(JSON.stringify(body));
      const waiting = async () => (await query("SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock'"))[0].n;
      for (let i = 0; i < 100 && !(await waiting()); i++) await new Promise(r => setTimeout(r, 50));
      expect(await waiting()).toBe(1);
      lost.destroy();
      // Sonuç sorusu süren isteği bekler; "yazılmadı" demez.
      let answered = false;
      const asked = result(body.clientRequestId).then(r => { answered = true; return r; }), again = collect(id, body).then(r => r);
      await new Promise(r => setTimeout(r, 500));
      expect(answered).toBe(false);
      await holder.query('COMMIT');
      expect(await asked).toMatchObject({ recorded: true, amount: 700, discount: 50, net: 650, sessionId: open });
      expect(await again).toMatchObject({ status: 200, body: { duplicate: true, net: 650 } });
    } finally { await holder.end(); }
    expect((await rows(id)).map(r => [r.kind, r.amount])).toEqual([['COLLECTION', 650], ['ADJUST', 50]]);
    await k.count(open, { cash: 650, endDay: false });
  });

  it('aynı borcu kapatan iki ayrı indirimli tahsilattan biri yazılır; reddedilen kimlik yazılmamış görünür', async () => {
    const id = await party(10000), open = (await k.open(0)).id;
    const two = [pay({ amount: 10000, discount: 1000, sessionId: open }), pay({ amount: 10000, discount: 1000, sessionId: open })];
    const got = await Promise.all([...two, ...two].map(b => collect(id, b)));
    expect(got.map(r => r.status).sort()).toEqual([200, 200, 400, 400]);
    expect((await Promise.all(two.map(b => result(b.clientRequestId)))).map(r => r.recorded).sort()).toEqual([false, true]);
    expect((await rows(id)).map(r => r.amount)).toEqual([9000, 1000]);
    await k.count(open, { cash: 9000, endDay: false });
  });

  it('ekrandaki bakiye değiştiyse tahsilat yazılmaz: iki kasa aynı borcu iki kez tahsil edemez', async () => {
    const id = await party(30000), open = (await k.open(0)).id;
    const seen = (await k.M().get(`/pos/accounts/${id}`).expect(200)).body;
    expect(seen).toMatchObject({ acceptsExpectedBalance: true, branchId: k.A.branchId, account: { balance: -30000 } });
    expect((await k.M().get('/pos/accounts').expect(200)).body.acceptsExpectedBalance).toBe(true);
    const two = [1, 2].map(() => pay({ amount: 20000, method: 'EFT', sessionId: open, expectedBalance: -30000 }));
    const got = await Promise.all(two.map(b => collect(id, b)));
    expect(got.map(r => r.status).sort()).toEqual([200, 409]);
    const [won, lost] = got[0].status === 200 ? [0, 1] : [1, 0];
    expect(got[lost].body).toMatchObject({ code: 'ACCOUNT_BALANCE_CHANGED', expectedBalance: -30000, balance: -10000 });
    expect(await rows(id)).toHaveLength(1);
    // Yazılan isteğin tekrarı bakiye değişmiş olsa da ilk sonucu alır.
    expect((await collect(id, two[won]).expect(200)).body.duplicate).toBe(true);
    // Reddedilen kimlik tükenmez: kişi yeni bakiyeyi görüp onaylayınca aynı kimlikle yazılır. Avans yine alınabilir.
    expect((await collect(id, { ...two[lost], expectedBalance: -10000 }).expect(200)).body.account.balance).toBe(10000);
    await collect(id, pay({ amount: 100, method: 'EFT', expectedBalance: 0 })).expect(409);
    await collect(id, pay({ amount: 100, method: 'EFT', expectedBalance: 10000 })).expect(200);
    // Alanı bilmeyen ekran eskisi gibi çalışır.
    await collect(id, pay({ amount: 100, method: 'EFT', expectedBalance: null })).expect(200);
    await collect(id, pay({ amount: 100, method: 'EFT' })).expect(200);
    await collect(id, pay({ amount: 100, method: 'EFT', expectedBalance: 1.5 })).expect(400);
    await k.count(open, { cash: 0, endDay: false });
  });

  it('tekrar edilen tahsilat cari limitini iki kez açmaz', async () => {
    const id = await party(0), open = (await k.open(0)).id;
    await k.kit.api(k.A).patch(`/finance/parties/${id}`).send({ allowNegative: true, creditLimit: 30000 }).expect(200);
    const [full, next] = [await k.ticketWith(k.M(), [[k.items.kebap, 1]]), await k.ticketWith(k.M(), [[k.items.kebap, 1]])];
    const onAccount = (status: number, ticket = next) => k.pay(ticket, { id: method }, { partyId: id }, status);
    await onAccount(200, full);
    expect(await onAccount(422)).toMatchObject({ code: 'ACCOUNT_LIMIT', remainingLimit: 0 });
    const body = pay({ amount: 15000, sessionId: open });
    const first = (await collect(id, body).expect(200)).body;
    expect(first.account).toMatchObject({ balance: -15000, remainingLimit: 15000 });
    expect((await collect(id, body).expect(200)).body).toEqual({ ...first, duplicate: true });
    expect(await onAccount(422)).toMatchObject({ code: 'ACCOUNT_LIMIT', remainingLimit: 15000 });
    await collect(id, pay({ amount: 15000, sessionId: open })).expect(200);
    await onAccount(200);
    await k.count(open, { cash: 30000, endDay: false });
  });

  it('cariye yazılan ödeme sonradan iade edilse de tekrar o anki bakiyeyi gösterir', async () => {
    const id = await party(0), open = (await k.open(0)).id;
    await query('UPDATE ledger_parties SET allow_negative=true WHERE id=$1', [id]);
    const paid = await k.pay(await k.ticketWith(k.M(), [[k.items.kebap, 1]]), { id: method }, { partyId: id });
    const body = pay({ amount: 10000, sessionId: open });
    const first = (await collect(id, body).expect(200)).body;
    expect(first.entry.balanceAfter).toBe(-20000);
    await k.kit.cmd(k.M(), paid, { type: 'REFUND', reason: 'Ürün hatalı', restock: false });
    expect((await collect(id, body).expect(200)).body).toMatchObject({ duplicate: true, entry: first.entry, account: { balance: 10000 } });
    await k.count(open, { cash: 10000, endDay: false });
  });

  it('gün sonunda her yöntem bir kez, kasasız alınan kart sıradaki kasada bir kez sayılır', async () => {
    const id = await party(1000000);
    // Kasa kapalıyken alınan kart: sıradaki kasaya taşınır.
    const carried = pay({ amount: 1003, method: 'CARD' });
    for (let i = 0; i < 2; i++) await collect(id, carried).expect(200);
    expect(await result(carried.clientRequestId)).toMatchObject({ recorded: true, sessionId: null });
    const before = (await k.rows("SELECT coalesce(sum(amount),0)::int AS n FROM pos_account_entries WHERE branch_id=$1 AND kind='COLLECTION'"))[0].n;
    const open = (await k.open(0)).id;
    await k.sell(k.items.cay);
    const euro = await k.sell(k.items.tatli, k.methods.card);
    await query("UPDATE sales SET currency='EUR' WHERE external_id=$1", ['pos:' + euro.id]);
    const sent = [pay({ amount: 777, discount: 76 }), pay({ amount: 2002, method: 'CARD' }), pay({ amount: 4004, method: 'EFT' }), pay({ amount: 8008, method: 'PAID_TO_ACCOUNT' }), pay({ amount: 16016, method: 'OTHER' })]
      .map(b => ({ ...b, sessionId: open }));
    await Promise.all([...sent, ...sent, ...sent].map(b => collect(id, b).expect(200)));
    const net = 701 + 2002 + 4004 + 8008 + 16016;
    const counted = await k.count(open, { cash: 2701, reason: 'Döviz kartı', endDay: false });
    expect(counted.system).toMatchObject({ cash: 2701 });
    // Kapanan kasaya bağlanan kayıtlar tekrarla değişmez ve ilk yanıt korunur.
    const all = await rows(id);
    for (const b of [carried, ...sent]) expect((await collect(id, b).expect(200)).body.duplicate).toBe(true);
    expect(await rows(id)).toEqual(all);
    expect((await result(carried.clientRequestId)).sessionId).toBe(all.find(r => r.id === carried.clientRequestId).drawer_session_id);
    const now = (await k.rows("SELECT coalesce(sum(amount),0)::int AS n FROM pos_account_entries WHERE branch_id=$1 AND kind='COLLECTION'"))[0].n;
    expect(now - before).toBe(net);
    const [session] = await query("SELECT coalesce(sum(amount),0)::int AS n FROM pos_account_entries WHERE drawer_session_id=$1 AND kind='COLLECTION'", [open]);
    expect(session.n).toBe(net + 1003);
    expect(counted.system.collections).toBe(net + 1003);
    const day = await k.finish();
    expect(day.system.collections).toBe(now);
  });

  it('gün kapanınca tekrar ilk yanıtı alır, yeni tahsilat yazılmaz', async () => {
    const [last] = await k.rows("SELECT * FROM pos_account_entries WHERE branch_id=$1 AND kind='COLLECTION' AND method='EFT' ORDER BY created_at DESC LIMIT 1");
    const again = { clientRequestId: last.id, amount: last.amount, method: last.method };
    expect((await collect(last.party_id, again).expect(200)).body).toMatchObject({ duplicate: true, net: last.amount });
    for (const m of ['CASH', 'CARD']) {
      const body = pay({ method: m });
      expect((await collect(last.party_id, body).expect(409)).body.code).toBe('DAY_CLOSED');
      expect(await result(body.clientRequestId)).toEqual({ recorded: false });
    }
  });
});

describe('Cari tahsilat tekrarı: süresi geçen kasa', () => {
  let k: Till;
  beforeAll(async () => {
    k = await tillKit('Unutulan kafe', ['FINANCE']);
    await k.kit.api(k.A).put('/pos/ops/policy').send({ businessId: k.A.businessId, serviceChargeType: 'NONE', serviceChargeValue: 0, serviceChargeAuto: false,
      serviceChargeOrderTypes: ['DINE_IN'], allowedDiscountRates: [], onlyDefinedDiscounts: false, accountsEnabled: true }).expect(200);
  });
  afterAll(async () => k?.close());

  it('unutulan kasaya nakit yazılmaz; önceki kayıt tekrarda aynı kalır, sayımdan sonra yeni kasaya geçmez', async () => {
    const { id } = (await k.M().post('/pos/accounts').send({ name: 'Cari' }).expect(200)).body;
    const collect = (body: object) => k.M().post(`/pos/accounts/${id}/collect`).send(body);
    const old = (await k.open(0)).id;
    const kept = { clientRequestId: randomUUID(), amount: 1234, method: 'CASH', sessionId: old }, late = { ...kept, clientRequestId: randomUUID(), amount: 4321 };
    await collect(kept).expect(200);
    await k.dayBack();
    await k.dayBack();
    await k.login();
    expect((await collect(late).expect(409)).body).toMatchObject({ code: 'DRAWER_REQUIRED', reason: 'EXPIRED' });
    const again = (await collect(kept).expect(200)).body;
    expect(again).toMatchObject({ duplicate: true, net: 1234, account: { balance: 1234 }, entry: { balanceAfter: 1234 } });
    const counted = await k.count(old, { cash: 1234, endDay: false });
    expect(counted.system.cash).toBe(1234);
    const now = (await k.open(0)).id;
    expect((await collect(late).expect(409)).body.code).toBe(CHANGED);
    expect((await collect({ ...late, method: 'CARD' }).expect(409)).body.code).toBe(CHANGED);
    expect((await k.M().get('/pos/accounts/requests/' + kept.clientRequestId).expect(200)).body).toMatchObject({ recorded: true, sessionId: old });
    expect((await k.count(now, { cash: 0, endDay: false })).system).toMatchObject({ cash: 0, collections: 0 });
  });
});

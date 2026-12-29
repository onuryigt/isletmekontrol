import { randomUUID } from 'node:crypto';
import { signup } from './helpers';
import { Till, tillKit } from './pos-kasa-gun-kit';

jest.setTimeout(240000);
const CHANGED = 'POS_DRAWER_SESSION_CHANGED';
const REUSED = { code: 'REQUEST_ID_REUSED', message: 'Bu istek kimliği daha önce başka bir kayıtta kullanılmış. Kayıtları kontrol edin; işlem yoksa yeniden girin.' };

/** Yanıtı kaybolan cari tahsilat aynı kimlikle yeniden gönderilir; borçtan ikinci kez düşmez, yeni açılan kasaya geçmez. */
describe('Cari tahsilat tekrarı ve kasa oturumu', () => {
  let k: Till, method: string, kebap: string;
  const query = async (sql: string, values: unknown[] = [k.A.accountId]) => (await k.db.query(sql, values)).rows;
  const party = async (name = 'Cari ' + randomUUID().slice(0, 8), debt = 100000) => {
    const { id } = (await k.M().post('/pos/accounts').send({ name }).expect(200)).body;
    if (debt) await query("INSERT INTO pos_account_entries(id,account_id,business_id,branch_id,party_id,kind,amount,by_name) VALUES($1,$2,$3,$4,$5,'CHARGE',$6,'Deneme')",
      [randomUUID(), k.A.accountId, k.A.businessId, k.A.branchId, id, -debt]);
    return id as string;
  };
  const collect = (id: string, body: object, t = k.M()) => t.post(`/pos/accounts/${id}/collect`).send(body);
  const pay = (extra: object = {}) => ({ clientRequestId: randomUUID(), amount: 5000, method: 'CASH', ...extra });
  const entries = (id: string) => query('SELECT * FROM pos_account_entries WHERE party_id=$1 ORDER BY created_at, id', [id]);
  const balance = async (id: string) => (await query('SELECT coalesce(sum(amount),0)::int AS n FROM pos_account_entries WHERE party_id=$1 AND reversed_at IS NULL', [id]))[0].n;
  const everything = async () => JSON.stringify([await query('SELECT * FROM pos_account_entries ORDER BY id', []), await query('SELECT id FROM pos_cash_movements ORDER BY id', []),
    await query("SELECT count(*)::int AS n FROM audit_logs WHERE account_id=$1 AND action='ledger.party_updated'")]);
  const policy = (businessId: string) => ({ businessId, serviceChargeType: 'NONE', serviceChargeValue: 0, serviceChargeAuto: false,
    serviceChargeOrderTypes: ['DINE_IN'], allowedDiscountRates: [], onlyDefinedDiscounts: false, accountsEnabled: true });
  const result = (id: string, t = k.M()) => t.get('/pos/accounts/requests/' + id);

  beforeAll(async () => {
    k = await tillKit('Veresiye kafe', ['FINANCE']);
    const { api } = k.kit;
    await api(k.A).put('/pos/ops/policy').send(policy(k.A.businessId)).expect(200);
    method = (await api(k.A).post('/pos/payment-methods').send({ businessId: k.A.businessId, kind: 'ACCOUNT', name: 'Cari' }).expect(201)).body.id;
    kebap = k.items.kebap;
  });
  afterAll(async () => k?.close());

  it('cari ekranının okuduğu yanıt tekrar kimliğini, oturumu ve açık kasayı bildirir', async () => {
    const id = await party();
    const flags = (drawerSessionId: string | null) => ({ acceptsRequestId: true, acceptsSessionId: true, drawerSessionId });
    expect((await k.M().get('/pos/accounts/' + id).expect(200)).body).toMatchObject(flags(null));
    const open = (await k.open(0)).id;
    expect((await k.M().get('/pos/accounts/' + id).expect(200)).body).toMatchObject(flags(open));
    expect((await k.M().get('/pos/accounts').expect(200)).body).toMatchObject(flags(open));
    await k.count(open, { endDay: false });
  });

  it('kasa açık değilken nakit reddedilir, öteki yöntemler eskisi gibi kimlikli ya da kimliksiz yazılır', async () => {
    const id = await party();
    const cash = pay();
    expect((await collect(id, cash).expect(409)).body).toMatchObject({ code: 'DRAWER_REQUIRED', reason: 'NOT_OPENED' });
    expect((await collect(id, { ...cash, sessionId: randomUUID() }).expect(409)).body).toMatchObject({ code: 'DRAWER_REQUIRED', reason: 'NOT_OPENED' });
    for (const m of ['CARD', 'EFT', 'PAID_TO_ACCOUNT', 'OTHER']) {
      const body = pay({ method: m });
      expect((await collect(id, body).expect(200)).body).not.toHaveProperty('duplicate');
      expect((await collect(id, { ...body, sessionId: null }).expect(200)).body.duplicate).toBe(true);
      const { clientRequestId: _, ...old } = body;
      expect(Object.keys((await collect(id, old).expect(200)).body).sort()).toEqual(['account', 'discount', 'entry', 'net']);
    }
    expect(await balance(id)).toBe(-100000 + 8 * 5000);
    // Ekranda açık görünen kasa kapanmışsa kart da sessizce sonraki kasaya kalmaz.
    const gone = await collect(id, pay({ method: 'CARD', sessionId: randomUUID() })).expect(409);
    expect(gone.body).toMatchObject({ code: CHANGED, message: 'Kasa bu arada kapandı. Bu tahsilat kaydedilmedi. Ekranı yenileyip yeniden girin.' });
    // Reddedilen istek kimliği tüketmez.
    const open = (await k.open(0)).id;
    expect((await collect(id, { ...cash, sessionId: open }).expect(200)).body.entry.id).toBe(cash.clientRequestId);
    expect((await k.count(open, { cash: 5000, reason: 'Kart kasa kapalıyken alındı', endDay: false })).system.cash).toBe(5000);
  });

  it('indirimli tahsilatın tekrarı ilk yanıtı alır; tahsilat ve indirim birer kez yazılır', async () => {
    const open = (await k.open(0)).id, id = await party();
    const body = pay({ amount: 100000, discount: 10000, note: ' Elden ', sessionId: open });
    const first = (await collect(id, body).expect(200)).body;
    expect(first).toMatchObject({ net: 90000, discount: 10000, account: { balance: 0 }, entry: { id: body.clientRequestId, amount: 90000, note: 'Elden' } });
    // Bağ kayıtta kimlikle durur; kasiyer ve panel yalnız ne olduğunu görür.
    const till = (await k.M().get('/pos/accounts/' + id).expect(200)).body.entries;
    const statement = (await k.kit.api(k.A).get(`/finance/parties/${id}/statement`).expect(200)).body.pos.rows;
    for (const rows of [till, statement]) {
      expect(rows.find((r: any) => r.kind === 'ADJUST').note).toBe('Tahsilat indirimi');
      expect(rows.find((r: any) => r.kind === 'COLLECTION').note).toBe('Elden');
    }
    const before = await everything();
    // Borç kapandığı için yeniden işlense "borcu aşamaz" reddi alırdı.
    expect((await collect(id, body).expect(200)).body).toEqual({ ...first, duplicate: true });
    expect((await collect(id, { ...body, note: 'Elden', clientRequestId: body.clientRequestId.toUpperCase() }).expect(200)).body).toEqual({ ...first, duplicate: true });
    expect(await everything()).toBe(before);
    expect((await entries(id)).map(r => [r.kind, r.amount, r.drawer_session_id])).toEqual([['CHARGE', -100000, null], ['COLLECTION', 90000, open], ['ADJUST', 10000, null]]);
    // Sonradan gelen hareket ilk kaydın yanıtını değiştirmez; cari özeti günceldir.
    await collect(id, pay({ amount: 700, method: 'EFT' })).expect(200);
    const again = (await collect(id, body).expect(200)).body;
    expect(again).toMatchObject({ entry: first.entry, net: 90000, discount: 10000, duplicate: true, account: { balance: 700 } });
    await k.count(open, { cash: 90000, endDay: false });
  });

  it('aynı anda gelen eş istekler tek tahsilat yazar', async () => {
    const open = (await k.open(0)).id, id = await party();
    const body = pay({ discount: 1000, sessionId: open });
    const all = await Promise.all([1, 2, 3, 4, 5].map(() => collect(id, body).expect(200)));
    expect(all.filter(r => r.body.duplicate)).toHaveLength(4);
    expect(await balance(id)).toBe(-95000);
    // Aynı kimlik iki caride yarışırsa yalnız biri yazar.
    const other = await party(), shared = pay({ amount: 300, sessionId: open });
    const race = await Promise.all([id, other, id, other].map(p => collect(p, shared)));
    expect(race.map(r => r.status).sort()).toEqual([200, 200, 409, 409]);
    expect(await query('SELECT id FROM pos_account_entries WHERE id=$1', [shared.clientRequestId])).toHaveLength(1);
    await k.count(open, { cash: 4300, endDay: false });
  });

  it('aynı kimlik başka içerikle ya da başka caride reddedilir; yanıt eski kaydı göstermez', async () => {
    const id = await party('Gizli Müşteri'), other = await party();
    const body = pay({ amount: 43210, discount: 210, method: 'EFT', note: 'Gizli not' });
    await collect(id, body).expect(200);
    const before = await everything();
    const reused = async (path: string, sent: object) => {
      const { body: answer } = await collect(path, sent).expect(409);
      expect(answer).toMatchObject(REUSED);
      for (const leak of ['Gizli', '43210', '43000', id]) expect(JSON.stringify(answer)).not.toContain(leak);
    };
    for (const extra of [{ amount: 43211 }, { discount: 0 }, { amount: 43000, discount: 0 }, { discount: 211 }, { method: 'CARD' }, { note: 'Başka' }, { note: undefined }]) await reused(id, { ...body, ...extra });
    await reused(other, body);
    const [charge] = await entries(id);
    await reused(id, { ...body, clientRequestId: charge.id });
    expect(await everything()).toBe(before);
    expect((await collect(id, { ...body, amount: 1, discount: 0 }).set('Accept-Language', 'en').expect(409)).body.message).toMatch(/^This request ID/);
    await collect(id, { ...body, clientRequestId: 'x' }).expect(400);
    await collect(id, { ...body, sessionId: 'x' }).expect(400);
  });

  it('kasa sayılıp yeniden açılınca geç gelen istek yeni kasaya yazılmaz, kaydedilmişse ilk kasada kalır', async () => {
    const id = await party(), old = (await k.open(0)).id;
    const kept = pay({ amount: 1100, sessionId: old }), late = pay({ amount: 2200, sessionId: old }), card = pay({ amount: 3300, method: 'CARD', sessionId: old });
    const first = (await collect(id, kept).expect(200)).body;
    await k.count(old, { cash: 1100, endDay: false });
    expect((await collect(id, card).expect(409)).body.code).toBe(CHANGED);
    expect((await collect(id, late).expect(409)).body.code).toBe('DRAWER_REQUIRED');
    const now = (await k.open(500)).id;
    const before = await everything();
    for (const body of [late, card]) {
      const { body: answer } = await collect(id, body).expect(409);
      expect(answer).toMatchObject({ code: CHANGED });
      expect(JSON.stringify(answer)).not.toContain(now);
    }
    // Oturum içerik sayılmaz: kaydedilmiş istek eski, yeni ve boş oturumla da ilk yanıtı alır.
    for (const sessionId of [old, now, undefined]) expect((await collect(id, { ...kept, sessionId }).expect(200)).body).toEqual({ ...first, duplicate: true });
    expect(await everything()).toBe(before);
    expect((await result(kept.clientRequestId).expect(200)).body).toMatchObject({ recorded: true, sessionId: old });
    // Kişi yeni kasa için onaylarsa aynı kimlik kullanılır.
    expect((await collect(id, { ...late, sessionId: now }).expect(200)).body).not.toHaveProperty('duplicate');
    expect((await k.count(now, { cash: 2700, endDay: false })).system.cash).toBe(2700);
    expect(await balance(id)).toBe(-100000 + 3300);
  });

  it('isteğin sonucu yalnız okunur; arşivlenen caride de tekrar ilk yanıtı alır', async () => {
    const id = await party(), body = pay({ amount: 900, discount: 100, method: 'EFT' });
    const before = await everything();
    expect((await result(body.clientRequestId).expect(200)).body).toEqual({ recorded: false });
    expect(await everything()).toBe(before);
    await collect(id, body).expect(200);
    const [charge] = await entries(id);
    const after = await everything();
    expect((await result(body.clientRequestId).expect(200)).body).toEqual({ recorded: true, kind: 'COLLECTION', partyId: id, amount: 900, discount: 100, net: 800,
      method: 'EFT', createdAt: expect.any(String), sessionId: null });
    expect((await result(charge.id).expect(200)).body).toEqual({ recorded: false });
    await result('x').expect(400);
    expect(await everything()).toBe(after);
    await query('UPDATE ledger_parties SET archived_at=now() WHERE id=$1', [id]);
    expect((await collect(id, body).expect(200)).body).toMatchObject({ duplicate: true, net: 800 });
    expect((await collect(id, { ...body, clientRequestId: randomUUID() }).expect(409)).body.code).toBe('ACCOUNT_ARCHIVED');
  });

  it('yetkisiz kişi, başka şube ve başka hesap kaydı öğrenemez ve kimliği kullanamaz', async () => {
    const { kit, A } = k;
    const id = await party(), body = pay({ amount: 321, method: 'EFT' });
    await collect(id, body).expect(200);
    const denied = [await collect(id, body, k.W()).expect(403), await collect(id, { ...body, clientRequestId: randomUUID() }, k.W()).expect(403)];
    expect(denied[0].body).toEqual(denied[1].body);
    const asked = [await result(body.clientRequestId, k.W()).expect(403), await result(randomUUID(), k.W()).expect(403)];
    expect(asked[0].body).toEqual(asked[1].body);
    const device = async (owner: typeof A, branchId: string, name: string) => {
      const boss = await kit.invite('Şube Müdürü', [{ branchId }], name, owner);
      await kit.api(owner, owner).put('/pos/staff/' + boss.membershipId + '/pin').send({ pin: '2648' }).expect(200);
      const { deviceToken } = await kit.pairedTerminal(owner, branchId, name);
      return kit.terminal(deviceToken, await kit.login(deviceToken, boss.membershipId, '2648'));
    };
    const branch = (await kit.api(A).post('/branches').send({ businessId: A.businessId, name: 'İkinci şube' }).expect(201)).body;
    const foreign = await signup(k.app, 'Başka hesap');
    await kit.api(foreign, foreign).put('/modules/POS').send({ enabled: true }).expect(200);
    await kit.api(foreign, foreign).put('/pos/ops/policy').send(policy(foreign.businessId)).expect(200);
    const second = await device(A, branch.id, 'İkinci'), stranger = await device(foreign, foreign.branchId, 'Yabancı');
    for (const t of [second, stranger]) expect((await result(body.clientRequestId, t).expect(200)).body).toEqual({ recorded: false });
    const before = await everything();
    expect((await collect(id, body, second).expect(409)).body).toMatchObject(REUSED);
    await collect(id, body, stranger).expect(404);
    const own = (await stranger.post('/pos/accounts').send({ name: 'Yabancı cari' }).expect(200)).body.id;
    expect((await collect(own, body, stranger).expect(409)).body).toMatchObject(REUSED);
    expect(await everything()).toBe(before);
  });

  it('kasa sayımı, cariye yazılan ödeme ve iadesiyle aynı anda çalışır; kilitlenmez, kuruş kaybolmaz', async () => {
    for (let round = 0; round < 3; round++) {
      const open = (await k.open(0)).id, id = await party(undefined, 0);
      await query('UPDATE ledger_parties SET allow_negative=true WHERE id=$1', [id]);
      const tickets: any[] = [];
      for (let i = 0; i < 6; i++) tickets.push(await k.ticketWith(k.M(), [[kebap, 1]]));
      const command = (t: any, body: object) => k.M().post(`/pos/tickets/${t.id}/commands`).send({ clientOpId: randomUUID(), version: t.version, ...body });
      const paid: any[] = [];
      for (const t of tickets.slice(0, 3)) paid.push((await command(t, { type: 'PAY', paymentMethodId: method, partyId: id }).expect(200)).body.ticket);
      const sent = Array.from({ length: 8 }, (_, i) => pay({ amount: 101 + i, method: i % 2 ? 'CASH' : 'CARD', sessionId: open }));
      const seen = (r: any) => ({ status: r.status, body: r.body });
      // Cariye yazılan ödeme ve iade tek sırayla, tahsilat ve sayımla aynı anda gelir.
      const tills = async () => {
        const done = [];
        for (let i = 0; i < 3; i++) {
          done.push(seen(await command(paid[i], { type: 'REFUND', reason: 'Ürün hatalı', restock: false })));
          done.push(seen(await command(tickets[3 + i], { type: 'PAY', paymentMethodId: method, partyId: id })));
        }
        return done;
      };
      const [counted, sales, ...answers] = await Promise.all([k.count(open, { cash: 0, reason: 'Yarış', endDay: false }), tills(), ...[...sent, ...sent].map(b => collect(id, b).then(seen))]);
      // 401: sayım cihazın girişini bitirdi. Kilitlenme 500 olurdu.
      for (const a of [...sales, ...answers]) expect([200, 401, 409].includes(a.status) ? null : a).toBeNull();
      for (const a of answers) if (a.status === 409) expect(['DRAWER_REQUIRED', CHANGED]).toContain(a.body.code);
      expect(sales.filter(a => a.status === 409)).toEqual([]);
      const rows = await entries(id);
      const got = rows.filter(r => r.kind === 'COLLECTION');
      expect(new Set(got.map(r => r.id)).size).toBe(got.length);
      for (const r of got) expect(r.drawer_session_id).toBe(open);
      expect(counted.system.cash).toBe(got.filter(r => r.method === 'CASH').reduce((n, r) => n + r.amount, 0));
      expect(answers.filter(a => a.status === 200 && !a.body.duplicate)).toHaveLength(got.length);
    }
  });
});

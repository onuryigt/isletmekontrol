import { randomUUID } from 'node:crypto';
import { signup, secretScan } from './helpers';
import { Pos5, pos5Setup } from './pos5-kit';

jest.setTimeout(120000);
type Device = ReturnType<Pos5['W']>;
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const REUSED = { code: 'REQUEST_ID_REUSED', message: 'Bu istek kimliği daha önce kullanılmış. Kasa hareketlerini kontrol edin; işlem yoksa yeniden girin.' };

/** Yanıtı kaybolan kasa hareketi ve gider aynı kimlikle yeniden gönderilir; para ikinci kez yazılmaz. */
describe('Kasa hareketi ve gider tekrarı', () => {
  let k: Pos5, url: string, sessionId: string, categoryId: string, otherCategory: string;
  let W: Device, M: Device;
  beforeAll(async () => {
    k = await pos5Setup('Tekrar kafe', ['FINANCE'], false);
    W = k.W(); M = k.M();
    const state = (await W.get('/pos/day-end').expect(200)).body;
    url = '/pos/drawers/' + state.id;
    sessionId = (await W.post(url + '/open').send({ opening: 100000 }).expect(200)).body.id;
    [categoryId, otherCategory] = (await W.get('/pos/day-end').expect(200)).body.categories.map((c: { id: string }) => c.id);
  });
  afterAll(async () => k?.close());

  const query = async (sql: string, values: unknown[] = [k.A.accountId]) => (await k.db.query(sql, values)).rows;
  const moves = () => query('SELECT * FROM pos_cash_movements WHERE account_id=$1 ORDER BY created_at, id');
  const expenses = () => query('SELECT * FROM expenses WHERE account_id=$1 ORDER BY created_at, id');
  const approvals = async () => (await query('SELECT id FROM pos_approvals WHERE account_id=$1')).length;
  const everything = async () => JSON.stringify([await moves(), await expenses(), await query('SELECT * FROM pos_drawer_sessions WHERE account_id=$1 ORDER BY opened_at'), await approvals()]);
  const inTill = async () => (await M.post(url + '/spot-counts').send({ clientRequestId: randomUUID(), sessionId, cash: 0 }).expect(200)).body.expected;
  const spend = (extra: object = {}) => ({ clientRequestId: randomUUID(), categoryId, description: 'Sarf', amount: 700, ...extra });
  const relogin = async () => {
    W = k.kit.terminal(k.deviceToken, await k.kit.login(k.deviceToken, k.cashier.membershipId, '1357'));
    M = k.kit.terminal(k.deviceToken, await k.kit.login(k.deviceToken, k.manager.membershipId, '8642'));
  };

  it('kasa durumu, isteklerin tekrar kimliği kabul ettiğini açık kasada da kapalı kasada da bildirir', async () => {
    expect((await W.get('/pos/day-end').expect(200)).body).toMatchObject({ session: { id: sessionId }, acceptsRequestId: true });
    const other = await pos5Setup('Kapalı kasa kafe', ['FINANCE'], false);
    try {
      expect((await other.W().get('/pos/day-end').expect(200)).body).toMatchObject({ session: null, acceptsRequestId: true });
    } finally { await other.close(); }
  });

  it.each([['IN', 4000], ['OUT', -2500], ['DROP', -1500]])('%s tekrarı tek hareket yazar, beklenen nakit bir kez değişir', async (kind, effect) => {
    const [cash, before] = [await inTill(), (await moves()).length];
    const body = { clientRequestId: randomUUID(), kind, amount: Math.abs(effect), reason: ' Bozuk para ' };
    expect((await W.post(url + '/movements').send(body).expect(200)).body).toEqual({ ok: true });
    expect((await W.post(url + '/movements').send(body).expect(200)).body).toEqual({ ok: true, duplicate: true });
    // Baştaki ve sondaki boşluk aynı içeriktir.
    await W.post(url + '/movements').send({ ...body, reason: 'Bozuk para' }).expect(200);
    const rows = await moves();
    expect(rows).toHaveLength(before + 1);
    expect(rows.filter(r => r.id === body.clientRequestId)).toMatchObject([{ kind, amount: Math.abs(effect), reason: 'Bozuk para', session_id: sessionId, actor: 'Ali Kasa' }]);
    expect(await inTill()).toBe(cash + effect);
  });

  it('aynı anda gelen eş istekler tek hareket ve tek gider yazar', async () => {
    const [cash, before, spent] = [await inTill(), (await moves()).length, (await expenses()).length];
    const out = { clientRequestId: randomUUID(), kind: 'OUT', amount: 100, reason: 'Yarış' };
    const all = await Promise.all([1, 2, 3, 4].map(() => W.post(url + '/movements').send(out).expect(200)));
    expect(all.filter(r => r.body.duplicate)).toHaveLength(3);
    const paid = spend();
    const both = await Promise.all([1, 2, 3, 4].map(() => W.post(url + '/expenses').send(paid).expect(200)));
    expect(new Set(both.map(r => r.body.id)).size).toBe(1);
    expect(both.filter(r => r.body.duplicate)).toHaveLength(3);
    expect(await moves()).toHaveLength(before + 2);
    expect(await expenses()).toHaveLength(spent + 1);
    expect(await inTill()).toBe(cash - 800);
  });

  it('gider tekrarı ilk giderin kimliğini verir, fiş fotoğrafı o kimlikle eklenir', async () => {
    const body = spend({ description: ' Süt ' });
    const first = (await W.post(url + '/expenses').send(body).expect(200)).body;
    expect(first).toEqual({ id: expect.any(String) });
    const again = (await W.post(url + '/expenses').send({ ...body, description: 'Süt', reason: 'yok sayılır' }).expect(200)).body;
    expect(again).toEqual({ id: first.id, duplicate: true });
    expect((await expenses()).filter(r => r.description === 'Süt')).toMatchObject([{ id: first.id, amount: 700, source: 'POS', drawer_session_id: sessionId }]);
    await W.post('/pos/drawer-expenses/' + again.id + '/photo').attach('file', PNG, 'fis.png').expect(201);
    expect(await query('SELECT id FROM finance_documents WHERE owner_id=$1', [first.id])).toHaveLength(1);
  });

  it('aynı kimlik başka içerik, başka tür ya da başka uçla reddedilir; yanıt eski kaydı göstermez', async () => {
    const move = { clientRequestId: randomUUID(), kind: 'OUT', amount: 321, reason: 'Gizli neden' };
    await W.post(url + '/movements').send(move).expect(200);
    const paid = spend({ description: 'Gizli gider' });
    const { id } = (await W.post(url + '/expenses').send(paid).expect(200)).body;
    const count = { clientRequestId: randomUUID(), sessionId, cash: 5 };
    await M.post(url + '/spot-counts').send(count).expect(200);
    const before = await everything();
    const reused = async (path: string, body: object) => {
      const { body: answer } = await W.post(url + path).send(body).expect(409);
      expect(answer).toMatchObject(REUSED);
      expect(JSON.stringify(answer)).not.toContain(id);
      for (const leak of ['Gizli', '321', '700']) expect(secretScan(answer)).not.toContain(leak);
    };
    for (const extra of [{ amount: 322 }, { reason: 'Başka' }, { kind: 'IN' }, { kind: 'DROP' }, { kind: 'HANDOVER', cashierId: k.manager.membershipId }])
      await reused('/movements', { ...move, ...extra });
    for (const extra of [{ amount: 701 }, { description: 'Başka' }, { categoryId: otherCategory }]) await reused('/expenses', { ...paid, ...extra });
    await reused('/movements', { ...move, clientRequestId: paid.clientRequestId });
    await reused('/expenses', { ...paid, clientRequestId: move.clientRequestId });
    await reused('/movements', { ...move, clientRequestId: count.clientRequestId });
    expect((await M.post(url + '/spot-counts').send({ ...count, clientRequestId: move.clientRequestId }).expect(409)).body).toMatchObject(REUSED);
    expect(await everything()).toBe(before);
    expect((await W.post(url + '/movements').set('Accept-Language', 'en').send({ ...move, amount: 1 }).expect(409)).body.message).toMatch(/^This request ID/);
  });

  it('isteğin sonucu yalnız okunur: yazılan görünür, ulaşmayan yazılmaz', async () => {
    const result = (id: string, t = W) => t.get('/pos/drawers/requests/' + id);
    const move = { clientRequestId: randomUUID(), kind: 'OUT', amount: 45, reason: 'Pul' };
    const paid = spend({ amount: 610 });
    const before = await everything();
    for (const b of [move, paid]) expect((await result(b.clientRequestId).expect(200)).body).toEqual({ recorded: false });
    expect(await everything()).toBe(before);
    // Sorgudan sonra aynı kimlikle gönderilen istek olağan biçimde bir kez yazılır.
    await W.post(url + '/movements').send(move).expect(200);
    await W.post(url + '/expenses').send(paid).expect(200);
    const after = await everything();
    expect((await result(move.clientRequestId).expect(200)).body).toEqual({ recorded: true, kind: 'OUT', amount: 45, createdAt: expect.any(String), sessionId });
    expect((await result(paid.clientRequestId, M).expect(200)).body).toMatchObject({ recorded: true, kind: 'EXPENSE', amount: 610, sessionId });
    expect(await everything()).toBe(after);
    await result('x').expect(400);
  });

  it('isteğin sonucunu ödeme yetkisi olmayan kişi ve başka işletme öğrenemez', async () => {
    const move = { clientRequestId: randomUUID(), kind: 'IN', amount: 12, reason: 'Gizli' };
    await W.post(url + '/movements').send(move).expect(200);
    const path = '/pos/drawers/requests/' + move.clientRequestId;
    const other = await pos5Setup('Meraklı kafe', ['FINANCE'], false);
    try { expect((await other.M().get(path).expect(200)).body).toEqual({ recorded: false }); } finally { await other.close(); }
    const { kit, A } = k;
    const person = await kit.invite('Personel', [{ branchId: A.branchId }], 'Ece Servis');
    await kit.api(A).put('/pos/staff/' + person.membershipId + '/pin').send({ pin: '2579' }).expect(200);
    const waiter = kit.terminal(k.deviceToken, await kit.login(k.deviceToken, person.membershipId, '2579'));
    expect((await waiter.get(path).expect(200)).body.recorded).toBe(true);
    await kit.api(A).put('/members/' + person.membershipId + '/permission-overrides/POS_TAKE_PAYMENT').send({ effect: 'REVOKE' }).expect(200);
    const answers = [(await waiter.get(path).expect(403)).body, (await waiter.get('/pos/drawers/requests/' + randomUUID()).expect(403)).body];
    expect(answers[0]).toEqual(answers[1]);
    await k.kit.api(k.A).get(path).expect(401);
  });

  it('reddedilen istek kimliği tüketmez', async () => {
    const body = { clientRequestId: randomUUID(), kind: 'OUT', amount: 50, reason: ' ' };
    await W.post(url + '/movements').send(body).expect(422);
    expect((await W.post(url + '/movements').send({ ...body, reason: 'Pul' }).expect(200)).body).toEqual({ ok: true });
    const paid = spend({ categoryId: randomUUID() });
    await W.post(url + '/expenses').send(paid).expect(404);
    expect((await W.post(url + '/expenses').send({ ...paid, categoryId }).expect(200)).body).toEqual({ id: expect.any(String) });
  });

  it('kimlik göndermeyen istek eskisi gibi çalışır, bozuk kimlik reddedilir', async () => {
    const before = (await moves()).length;
    const body = { kind: 'IN', amount: 10, reason: 'Eski ekran' };
    for (const _ of [1, 2]) expect((await W.post(url + '/movements').send(body).expect(200)).body).toEqual({ ok: true });
    const { clientRequestId: _, ...paid } = spend();
    const ids = [];
    for (const _ of [1, 2]) ids.push((await W.post(url + '/expenses').send(paid).expect(200)).body);
    expect(ids).toEqual([{ id: expect.any(String) }, { id: expect.any(String) }]);
    expect(ids[0].id).not.toBe(ids[1].id);
    expect(await moves()).toHaveLength(before + 4);
    await W.post(url + '/movements').send({ ...body, clientRequestId: 'x' }).expect(400);
    await W.post(url + '/expenses').send({ ...paid, clientRequestId: 'x' }).expect(400);
  });

  it('gider düzeltme ve silme tekrarı ikinci onay yazmaz, araya giren düzeltmeyi geri almaz', async () => {
    const paid = spend({ description: 'Ekmek' });
    const { id } = (await W.post(url + '/expenses').send(paid).expect(200)).body;
    const edit = { clientRequestId: randomUUID(), id, categoryId, description: 'Ekmek', amount: 900, reason: 'Yanlış tutar', ...k.approve() };
    const start = await approvals();
    expect((await W.post(url + '/expenses').send(edit).expect(200)).body).toEqual({ id });
    await M.post(url + '/expenses').send({ ...edit, clientRequestId: randomUUID(), amount: 950, approval: undefined }).expect(200);
    // Onay kodu bu arada değişse de kaydedilmiş işlemin tekrarı ilk yanıtı alır.
    expect((await W.post(url + '/expenses').send({ ...edit, ...k.approve('0000') }).expect(200)).body).toEqual({ id, duplicate: true });
    expect(await query('SELECT amount FROM expenses WHERE id=$1', [id])).toEqual([{ amount: 950 }]);
    expect(await approvals()).toBe(start + 2);
    expect((await W.post(url + '/expenses').send({ ...edit, amount: 901 }).expect(409)).body).toMatchObject(REUSED);

    const remove = { clientRequestId: randomUUID(), id, remove: true, reason: 'Mükerrer', ...k.approve() };
    const both = await Promise.all([1, 2].map(() => W.post(url + '/expenses').send(remove).expect(200)));
    expect(both.map(r => r.body.id)).toEqual([id, id]);
    // Silinmiş giderin ilk kaydı yinelenirse gider geri gelmez.
    const before = await everything();
    expect((await W.post(url + '/expenses').send(paid).expect(200)).body).toEqual({ id, duplicate: true });
    expect(await everything()).toBe(before);
    expect(await query('SELECT id FROM expenses WHERE id=$1 AND deleted_at IS NOT NULL', [id])).toHaveLength(1);
    expect(await approvals()).toBe(start + 3);
  });

  it('başka şube ve başka hesap aynı kimliği kullanamaz; iki şube yarışırsa yalnız biri yazar', async () => {
    const { kit, A } = k;
    const till = async (owner: Pos5['A'], branchId: string, name: string) => {
      const panel = kit.api(owner, owner);
      const boss = await kit.invite('Şube Müdürü', [{ branchId }], name, owner);
      await panel.put('/pos/staff/' + boss.membershipId + '/pin').send({ pin: '2648' }).expect(200);
      const { deviceToken } = await kit.pairedTerminal(owner, branchId, name);
      const t = kit.terminal(deviceToken, await kit.login(deviceToken, boss.membershipId, '2648'));
      const path = '/pos/drawers/' + (await t.get('/pos/day-end').expect(200)).body.id;
      await t.post(path + '/open').send({ opening: 0 }).expect(200);
      return { t, path };
    };
    const branch = (await kit.api(A).post('/branches').send({ businessId: A.businessId, name: 'İkinci şube' }).expect(201)).body;
    const foreign = await signup(k.app, 'Başka hesap');
    await kit.api(foreign, foreign).put('/modules/POS').send({ enabled: true }).expect(200);
    const others = [await till(A, branch.id, 'İkinci kasa'), await till(foreign, foreign.branchId, 'Yabancı kasa')];
    const move = { clientRequestId: randomUUID(), kind: 'IN', amount: 77, reason: 'Ortak' };
    await W.post(url + '/movements').send(move).expect(200);
    const all = () => query('SELECT id FROM pos_cash_movements', []);
    const before = (await all()).length;
    const answers = [];
    for (const { t, path } of others) {
      answers.push((await t.post(path + '/movements').send(move).expect(409)).body);
      const own = (await t.get('/pos/day-end').expect(200)).body.categories[0].id;
      const spent = (await query('SELECT id FROM expenses', [])).length;
      answers.push((await t.post(path + '/expenses').send(spend({ clientRequestId: move.clientRequestId, categoryId: own })).expect(409)).body);
      expect(await query('SELECT id FROM expenses', [])).toHaveLength(spent);
      const kept = { clientRequestId: randomUUID(), kind: 'IN', amount: 5, reason: 'Yarış' };
      const race = await Promise.all([W.post(url + '/movements').send(kept), t.post(path + '/movements').send(kept)]);
      expect(race.map(r => r.status).sort()).toEqual([200, 409]);
      expect(await query('SELECT id FROM pos_cash_movements WHERE id=$1', [kept.clientRequestId])).toHaveLength(1);
    }
    for (const a of answers) expect(a).toEqual({ ...a, ...REUSED });
    for (const a of answers) expect(Object.keys(a).sort()).toEqual(Object.keys(answers[0]).sort());
    expect(await all()).toHaveLength(before + 2);
  });

  it('açılışın geç gelen tekrarı sayılmış kasayı eski tutarla yeniden açmaz', async () => {
    const { kit } = k;
    const branch = (await kit.api(k.A).post('/branches').send({ businessId: k.A.businessId, name: 'Açılış şubesi' }).expect(201)).body;
    const boss = await kit.invite('Şube Müdürü', [{ branchId: branch.id }], 'Açan Müdür');
    await kit.api(k.A).put('/pos/staff/' + boss.membershipId + '/pin').send({ pin: '3579' }).expect(200);
    const { deviceToken } = await kit.pairedTerminal(k.A, branch.id, 'Açılış kasası');
    const login = async () => kit.terminal(deviceToken, await kit.login(deviceToken, boss.membershipId, '3579'));
    let t = await login();
    const path = '/pos/drawers/' + (await t.get('/pos/day-end').expect(200)).body.id;
    const sessions = () => query('SELECT id, opening, closed_at FROM pos_drawer_sessions WHERE branch_id=$1 ORDER BY opened_at', [branch.id]);
    const opening = { clientRequestId: randomUUID(), opening: 100000 };

    const both = await Promise.all([1, 2, 3].map(() => t.post(path + '/open').send(opening)));
    expect(both.map(r => r.status)).toEqual([200, 200, 200]);
    const first = both.find(r => !r.body.duplicate)!.body;
    expect(first).toMatchObject({ opening: 100000, closedAt: null });
    for (const r of both) expect(r.body.id).toBe(first.id);
    expect(await sessions()).toHaveLength(1);
    // Başka kimlik ya da kimliksiz istek eskisi gibi reddedilir; kimlik başka işte kullanılamaz.
    for (const body of [{ opening: 100000 }, { ...opening, clientRequestId: randomUUID() }]) expect((await t.post(path + '/open').send(body).expect(409)).body.code).toBe('ALREADY_OPEN');
    expect((await t.post(path + '/open').send({ ...opening, opening: 5 }).expect(409)).body).toMatchObject(REUSED);
    expect((await t.post(path + '/movements').send({ clientRequestId: opening.clientRequestId, kind: 'IN', amount: 100000, reason: 'x' }).expect(409)).body).toMatchObject(REUSED);

    await t.post('/pos/day-end').send({ sessionId: first.id, cash: 99000, banks: [], mobile: 0, carryOver: 0, reason: 'Eksik', endDay: false }).expect(200);
    t = await login();
    const again = (await t.post(path + '/open').send(opening).expect(200)).body;
    // Sayım ve fark, tekrarın yanıtına girmez.
    expect(again).toEqual({ id: first.id, drawerId: first.drawerId, businessDate: first.businessDate, opening: 100000, openedAt: first.openedAt, duplicate: true });
    expect(await sessions()).toMatchObject([{ id: first.id, closed_at: expect.any(Date) }]);
    // Yeni kimlikli açılış yeni kasadır.
    expect((await t.post(path + '/open').send({ opening: 0, clientRequestId: randomUUID() }).expect(200)).body.id).not.toBe(first.id);
  });

  it('devir tekrarı, kasayı bırakan kasiyere de ilk yanıtı verir', async () => {
    const to = (cashierId: string) => ({ clientRequestId: randomUUID(), kind: 'HANDOVER', cashierId, reason: 'Vardiya' });
    const give = to(k.manager.membershipId);
    expect((await W.post(url + '/movements').send(give).expect(200)).body).toEqual({ ok: true });
    expect((await W.post(url + '/movements').send(give).expect(200)).body).toEqual({ ok: true, duplicate: true });
    // Kasa geri devredildikten sonra gelen eski tekrar devri yeniden yapmaz.
    await M.post(url + '/movements').send(to(k.cashier.membershipId)).expect(200);
    await W.post(url + '/movements').send(give).expect(200);
    expect(await query('SELECT cashier FROM pos_drawer_sessions WHERE id=$1', [sessionId])).toEqual([{ cashier: 'Ali Kasa' }]);
  });

  it('personel değişse de, kasa ya da gün kapansa da tekrar ilk yanıtı alır ve hiçbir şey yazmaz', async () => {
    const { kit, A } = k;
    const move = { clientRequestId: randomUUID(), kind: 'OUT', amount: 60, reason: 'Kargo' };
    await W.post(url + '/movements').send(move).expect(200);
    const paid = spend({ description: 'Kargo' });
    const { id } = (await W.post(url + '/expenses').send(paid).expect(200)).body;
    const repeat = async (t: Device) => {
      const before = await everything();
      expect((await t.post(url + '/movements').send(move).expect(200)).body).toEqual({ ok: true, duplicate: true });
      expect((await t.post(url + '/expenses').send(paid).expect(200)).body).toEqual({ id, duplicate: true });
      expect(await everything()).toBe(before);
    };
    // Kasanın kasiyeri olmayan, ödeme alabilen başka personel.
    const can = await kit.invite('Personel', [{ branchId: A.branchId }], 'Can Yedek');
    await kit.api(A).put('/pos/staff/' + can.membershipId + '/pin').send({ pin: '2468' }).expect(200);
    const spare = kit.terminal(k.deviceToken, await kit.login(k.deviceToken, can.membershipId, '2468'));
    await repeat(spare);
    await spare.post(url + '/movements').send({ ...move, clientRequestId: randomUUID() }).expect(403);
    // Ödeme yetkisi alınan kişi yanıtı da, kimliğin kullanıldığını da öğrenemez.
    const override = '/members/' + can.membershipId + '/permission-overrides/POS_TAKE_PAYMENT';
    await kit.api(A).put(override).send({ effect: 'REVOKE' }).expect(200);
    for (const amount of [60, 61]) expect((await spare.post(url + '/movements').send({ ...move, amount }).expect(403)).body.code).not.toBe(REUSED.code);

    const close = async (session: string, extra: object) => {
      const count = { sessionId: session, cash: 0, banks: [], mobile: 0, carryOver: 0, reason: 'Sayım', ...extra };
      const result = (await M.post('/pos/day-end').send(count).expect(200)).body;
      await relogin();
      return result;
    };
    const { system } = await close(sessionId, { endDay: false });
    await repeat(W);
    // Yetkisiz kişi kapalı kasada da bilinen ve bilinmeyen kimlik için aynı yanıtı alır.
    const denied = kit.terminal(k.deviceToken, await kit.login(k.deviceToken, can.membershipId, '2468'));
    const [known, unknown] = [move.clientRequestId, randomUUID()].map(clientRequestId => denied.post(url + '/movements').send({ ...move, clientRequestId }));
    expect((await known).body).toEqual((await unknown).body);
    expect((await unknown).status).not.toBe(200);
    expect((await W.post(url + '/movements').send({ ...move, clientRequestId: randomUUID() }).expect(409)).body.code).toBe('DRAWER_REQUIRED');
    // Yeniden açılan kasaya eski hareket yazılmaz.
    const second = (await W.post(url + '/open').send({ opening: 0 }).expect(200)).body.id;
    await repeat(W);
    expect((await moves()).filter(r => r.session_id === second).map(r => r.kind)).toEqual(['OPEN']);
    await close(second, { endDay: true });
    await repeat(W);
    expect(await query('SELECT snapshot->\'system\' AS system FROM pos_drawer_sessions WHERE id=$1', [sessionId])).toEqual([{ system }]);
  });
});

import { randomUUID } from 'node:crypto';
import { Till, tillKit } from './pos-kasa-gun-kit';

jest.setTimeout(120000);
const CHANGED = { statusCode: 409, code: 'POS_DRAWER_SESSION_CHANGED', message: 'Kasa bu arada kapanıp yeniden açıldı. Bu işlem kaydedilmedi. Kasa ekranını yenileyip yeniden girin.' };

/** Eski ekrandan ya da geç gelen kasa işlemi, o anda açık olan başka kasaya yazılmaz. */
describe('Kasa işlemlerinde kasa oturumu', () => {
  let k: Till, url: string, old: string, now: string, categoryId: string;
  /** İlk kasada yazılmış ve sonradan tekrarı gelen istekler. */
  let kept: { move: any; paid: any; paidId: string; edit: any; remove: any; removedId: string };
  const post = (path: string, body: object, status = 200, t = k.M()) => t.post(url + path).send(body).expect(status).then((r: any) => r.body);
  const move = (extra: object = {}) => ({ clientRequestId: randomUUID(), kind: 'OUT', amount: 400, reason: 'Kargo', ...extra });
  const spend = (extra: object = {}) => ({ clientRequestId: randomUUID(), categoryId, description: 'Süt', amount: 300, ...extra });
  const everything = async () => JSON.stringify([
    await k.rows('SELECT * FROM pos_cash_movements WHERE branch_id=$1 ORDER BY created_at, id'), await k.rows('SELECT * FROM expenses WHERE branch_id=$1 ORDER BY created_at, id'),
    await k.rows('SELECT * FROM pos_drawer_sessions WHERE branch_id=$1 ORDER BY opened_at'), await k.rows('SELECT * FROM pos_approvals WHERE branch_id=$1 ORDER BY created_at, id')]);
  const unchanged = async (work: () => Promise<unknown>) => {
    const before = await everything();
    await work();
    expect(await everything()).toBe(before);
  };

  beforeAll(async () => {
    k = await tillKit('Oturum kafe', ['FINANCE']);
    url = '/pos/drawers/' + k.drawerId;
  });
  afterAll(async () => k?.close());

  it('ekran sunucunun kasa oturumunu kabul ettiğini açık ve kapalı kasada görür', async () => {
    for (const path of ['/pos/day-end', '/pos/drawers']) expect((await k.M().get(path).expect(200)).body).toMatchObject({ session: null, acceptsRequestId: true, acceptsSessionId: true });
    old = (await k.open(10000)).id;
    const s = await k.state();
    expect(s).toMatchObject({ session: { id: old }, acceptsRequestId: true, acceptsSessionId: true });
    categoryId = s.categories[0].id;
  });

  it('oturum açık kasanınkiyse bütün kasa işlemleri olağan yanıtı verir', async () => {
    const sessionId = old;
    for (const kind of ['IN', 'OUT', 'DROP']) expect(await post('/movements', move({ kind, sessionId }))).toEqual({ ok: true });
    expect(await post('/movements', move({ sessionId: old.toUpperCase() }))).toEqual({ ok: true });
    // İstek kimliği olmadan da denetlenir.
    expect(await post('/movements', { kind: 'IN', amount: 5, reason: 'Bozuk', sessionId })).toEqual({ ok: true });
    const paid = spend({ sessionId }), gone = spend({ sessionId, description: 'Buz' });
    const { id: paidId } = await post('/expenses', paid), { id: removedId } = await post('/expenses', gone);
    const edit = spend({ id: paidId, sessionId, amount: 350, reason: 'Yanlış', ...k.approve() });
    const remove = { clientRequestId: randomUUID(), id: removedId, sessionId, remove: true, reason: 'Mükerrer' };
    expect(await post('/movements', move({ kind: 'HANDOVER', cashierId: k.cashier.membershipId, sessionId }))).toEqual({ ok: true });
    expect(await post('/expenses', edit, 200, k.W())).toEqual({ id: paidId });
    expect(await post('/expenses', remove)).toEqual({ id: removedId });
    const sent = move({ sessionId, amount: 77 });
    await post('/movements', sent);
    kept = { move: sent, paid, paidId, edit, remove, removedId };
    await k.M().post(url + '/movements').send(move({ sessionId: 'x' })).expect(400);
    await k.M().post(url + '/expenses').send(spend({ sessionId: 'x' })).expect(400);
  });

  it('kasa kapalıysa hata eskisi gibi DRAWER_REQUIRED olur', async () => {
    await k.count(old, { reason: 'Sayım', endDay: false });
    await unchanged(async () => {
      expect((await post('/movements', move({ sessionId: old }), 409)).code).toBe('DRAWER_REQUIRED');
      expect((await post('/expenses', spend({ sessionId: old }), 409)).code).toBe('DRAWER_REQUIRED');
      expect((await post('/expenses', spend({ id: kept.paidId, reason: 'x', sessionId: old, ...k.approve() }), 409, k.W())).code).toBe('DRAWER_REQUIRED');
    });
  });

  it('kapanıp yeniden açılan kasaya eski oturumla hiçbir şey yazılmaz', async () => {
    now = (await k.open(0)).id;
    const sessionId = old;
    const editing = { id: kept.paidId, reason: 'Düzeltme', sessionId };
    await unchanged(async () => {
      for (const kind of ['IN', 'OUT', 'DROP']) expect(await post('/movements', move({ kind, sessionId }), 409)).toMatchObject(CHANGED);
      expect(await post('/movements', { kind: 'OUT', amount: 5, reason: 'Kimliksiz', sessionId }, 409)).toMatchObject(CHANGED);
      expect(await post('/movements', move({ kind: 'HANDOVER', cashierId: k.cashier.membershipId, sessionId }), 409)).toMatchObject(CHANGED);
      expect(await post('/expenses', spend({ sessionId }), 409)).toMatchObject(CHANGED);
      expect(await post('/expenses', spend(editing), 409)).toMatchObject(CHANGED);
      expect(await post('/expenses', { clientRequestId: randomUUID(), ...editing, remove: true }, 409)).toMatchObject(CHANGED);
      // Kasa artık başkasında olsa da "devralın" denmez: ekran eskidir.
      expect(await post('/movements', move({ sessionId }), 409, k.W())).toMatchObject(CHANGED);
      // Yanlış onay kodu denenmiş sayılmaz: `pos_approvals` içinde PIN_FAILED satırı oluşmaz.
      expect(await post('/expenses', spend({ ...editing, ...k.approve('0000') }), 409, k.W())).toMatchObject(CHANGED);
    });
    const answer = (await k.M().post(url + '/movements').set('Accept-Language', 'en').send(move({ sessionId })).expect(409)).body;
    expect(answer.message).toMatch(/^The till was closed and reopened/);
    expect(JSON.stringify(answer)).not.toContain(now);
  });

  it('kaydedilmiş isteğin tekrarı yeni kasada da ilk yanıtı alır', async () => {
    await unchanged(async () => {
      // Ekran yenilenip yeni oturumu gönderse ya da hiç göndermese de aynı istektir.
      for (const sessionId of [old, now, undefined]) {
        expect(await post('/movements', { ...kept.move, sessionId })).toEqual({ ok: true, duplicate: true });
        expect(await post('/expenses', { ...kept.paid, sessionId })).toEqual({ id: kept.paidId, duplicate: true });
        expect(await post('/expenses', { ...kept.edit, sessionId }, 200, k.W())).toEqual({ id: kept.paidId, duplicate: true });
        expect(await post('/expenses', { ...kept.remove, sessionId })).toEqual({ id: kept.removedId, duplicate: true });
      }
      expect((await post('/movements', { ...kept.move, amount: 78 }, 409)).code).toBe('REQUEST_ID_REUSED');
    });
  });

  it('isteğin sonucu kaydın hangi kasada olduğunu söyler', async () => {
    const result = async (id: string) => (await k.M().get('/pos/drawers/requests/' + id).expect(200)).body;
    expect(await result(kept.move.clientRequestId)).toEqual({ recorded: true, kind: 'OUT', amount: 77, createdAt: expect.any(String), sessionId: old });
    expect(await result(kept.edit.clientRequestId)).toMatchObject({ kind: 'EXPENSE_EDIT', sessionId: old });
    // Reddedilen istek kimliği tüketmez; yeni oturumla aynı kimlik yazılır.
    const late = move({ sessionId: old });
    await post('/movements', late, 409);
    expect(await result(late.clientRequestId)).toEqual({ recorded: false });
    expect(await post('/movements', { ...late, sessionId: now })).toEqual({ ok: true });
    expect(await result(late.clientRequestId)).toMatchObject({ recorded: true, sessionId: now });
    // Panelden yazılan uyuşmazlık kaydının kasası yoktur.
    const loose = randomUUID();
    await k.db.query(`INSERT INTO pos_cash_movements (id, account_id, branch_id, member_id, actor, kind) VALUES ($1,$2,$3,$4,'Panel','RESOLVE')`, [loose, k.A.accountId, k.A.branchId, k.manager.membershipId]);
    expect(await result(loose)).toMatchObject({ recorded: true, sessionId: null });
    // Aynı hesabın öteki şubesinin kaydı ve kasası görünmez.
    const branch = (await k.kit.api(k.A).post('/branches').send({ businessId: k.A.businessId, name: 'İkinci' }).expect(201)).body;
    const far = randomUUID();
    await k.db.query(`INSERT INTO pos_cash_movements (id, account_id, branch_id, member_id, actor, kind, session_id) VALUES ($1,$2,$3,$4,'Uzak','OUT',$5)`, [far, k.A.accountId, branch.id, k.manager.membershipId, now]);
    expect(await result(far)).toEqual({ recorded: false });
  });

  it('ödeme yetkisi olmayan kişi kasanın değiştiğini öğrenmez', async () => {
    const override = '/members/' + k.cashier.membershipId + '/permission-overrides/POS_TAKE_PAYMENT';
    await k.kit.api(k.A).put(override).send({ effect: 'REVOKE' }).expect(200);
    const answers = [];
    for (const sessionId of [old, now]) answers.push(await post('/movements', move({ sessionId }), 403, k.W()));
    expect(answers[0]).toEqual(answers[1]);
    const editing = spend({ id: kept.paidId, reason: 'x', ...k.approve() });
    expect(await post('/expenses', { ...editing, sessionId: old }, 403, k.W())).toEqual(await post('/expenses', { ...editing, sessionId: now }, 403, k.W()));
    await k.kit.api(k.A).delete(override).expect(r => { if (r.status >= 300) throw new Error(JSON.stringify(r.body)); });
  });

  it('kilit beklerken kasa değişirse işlem yeni kasaya yazılmaz', async () => {
    const fresh = randomUUID();
    const before = (await k.rows('SELECT id FROM pos_cash_movements WHERE branch_id=$1')).length;
    const spent = (await k.rows('SELECT id FROM expenses WHERE branch_id=$1')).length;
    await k.db.query('BEGIN');
    await k.db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', ['pos-kasa:' + k.A.branchId]);
    const waiting = [post('/movements', move({ sessionId: now }), 409), post('/expenses', spend({ sessionId: now }), 409)];
    try {
      for (let i = 0; i < 100; i++) {
        const [{ n }] = (await k.db.query(`SELECT count(*)::int AS n FROM pg_locks WHERE locktype='advisory' AND NOT granted AND database=(SELECT oid FROM pg_database WHERE datname=current_database())`)).rows;
        if (n >= 2) break;
        if (i === 99) throw new Error('İstekler kilitte beklemedi.');
        await new Promise(r => setTimeout(r, 50));
      }
      await k.db.query('UPDATE pos_drawer_sessions SET closed_at=now() WHERE id=$1', [now]);
      await k.db.query(`INSERT INTO pos_drawer_sessions SELECT (jsonb_populate_record(NULL::pos_drawer_sessions, to_jsonb(s) || jsonb_build_object('id', $2::text, 'closed_at', null))).* FROM pos_drawer_sessions s WHERE id=$1`, [now, fresh]);
    } catch (e) { await k.db.query('ROLLBACK'); throw e; }
    await k.db.query('COMMIT');
    for (const answer of await Promise.all(waiting)) expect(answer).toMatchObject(CHANGED);
    expect(await k.rows('SELECT id FROM pos_cash_movements WHERE branch_id=$1')).toHaveLength(before);
    expect(await k.rows('SELECT id FROM expenses WHERE branch_id=$1')).toHaveLength(spent);
    now = fresh;
  });

  it('oturum göndermeyen eski ekran bugünkü gibi açık kasaya yazar', async () => {
    const { clientRequestId: _, ...plain } = move();
    expect(await post('/movements', plain)).toEqual({ ok: true });
    const { id } = await post('/expenses', { categoryId, description: 'Eski ekran', amount: 10 });
    expect(await k.rows('SELECT drawer_session_id AS s FROM expenses WHERE branch_id=$1 AND id=$2', [id])).toEqual([{ s: now }]);
    expect((await post('/movements', { ...move(), sessionId: null }))).toEqual({ ok: true });
  });

  it('yalnız kasa sayımı da ödeme dökümünü tek adımlı gün sonuyla aynı biçimde verir', async () => {
    const t = await tillKit('Döküm kafe');
    try {
      const { id } = await t.open(0);
      await t.sell(t.items.cay);
      await t.sell(t.items.tatli, t.methods.card);
      const first = await t.count(id, { reason: 'Sayım', endDay: false });
      expect(first.paymentBreakdown).toEqual({ currency: 'TRY', rows: [
        { kind: 'CASH', name: 'Nakit', gross: 2000, refunded: 0 }, { kind: 'CARD', name: expect.any(String), gross: 10000, refunded: 0 }] });
      const [{ saved }] = await t.rows(`SELECT snapshot->'paymentBreakdown' AS saved FROM pos_drawer_sessions WHERE branch_id=$1 AND id=$2`, [id]);
      expect(first.paymentBreakdown).toEqual(saved);
      const last = (await t.open(0)).id;
      await t.sell(t.items.cay);
      const end = await t.count(last, { reason: 'Sayım' });
      expect(end.dayEnded).toBe(true);
      expect(Object.keys(end.paymentBreakdown)).toEqual(Object.keys(first.paymentBreakdown));
      expect(end.paymentBreakdown.rows[0]).toEqual({ kind: 'CASH', name: 'Nakit', gross: 4000, refunded: 0 });
    } finally { await t.close(); }
  });
});

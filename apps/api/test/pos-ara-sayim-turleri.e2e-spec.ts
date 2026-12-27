/**
 * Ara sayım bütün ödeme türlerinde ve ayrı yetkilinin onayı (docs/sozlesme/ara-sayim-turleri.md).
 * Yalnız nakit gönderen eski istek pos-ara-sayim.e2e-spec.ts içinde sınanır.
 */
import { randomUUID } from 'node:crypto';
import { signup } from './helpers';
import { Pos5, pos5Setup } from './pos5-kit';

jest.setTimeout(180000);

describe('Ödeme türü başına ara sayım', () => {
  let k: Pos5, url: string, sessionId: string;
  const spot = (extra: object = {}) => ({ clientRequestId: randomUUID(), sessionId, cash: 80_000, ...extra });
  const count = async (t: ReturnType<Pos5['W']>, extra: object = {}) => (await t.post(url + '/spot-counts').send(spot(extra)).expect(200)).body;
  const decide = (t: ReturnType<Pos5['W']>, id: string, body: object) => t.post(`/pos/drawers/spot-counts/${id}/decision`).send(body);
  const panel = (id: string, body: object, who: any = k.A, account = k.A) => k.kit.api(who, account).post(`/pos-admin/drawers/${k.A.branchId}/spot-counts/${id}/decision`).send(body);
  const state = async (t: ReturnType<Pos5['W']>) => (await t.get('/pos/day-end').expect(200)).body;
  const decisions = async () => (await k.db.query('SELECT * FROM pos_spot_count_decisions WHERE account_id = $1 ORDER BY created_at', [k.A.accountId])).rows;
  const saved = async (id: string) => (await k.db.query('SELECT detail FROM pos_cash_movements WHERE id = $1', [id])).rows[0].detail;

  beforeAll(async () => {
    k = await pos5Setup('Türlü sayım', ['FINANCE'], false);
    const { W, M, kit, items, methods } = k;
    url = '/pos/drawers/' + (await state(W())).id;
    sessionId = (await W().post(url + '/open').send({ opening: 50_000 }).expect(200)).body.id;
    const pay = async (item: string, paymentMethodId: string, extra: object = {}) =>
      (await kit.cmd(M(), await k.ticketWith(M(), [[item, 1]]), { type: 'PAY', paymentMethodId, ...extra })).ticket;
    // Nakit 300, kart 100 + 20 − 20 iade, yemek kartı 100, ödenmez 20.
    await pay(items.kebap, methods.cash.id);
    await pay(items.tatli, methods.card.id);
    await kit.cmd(M(), await pay(items.cay, methods.card.id), { type: 'REFUND', reason: 'Ürün hatalı' });
    await pay(items.tatli, methods.meal.id, { externalCardConfirmed: true, amount: 10_000 });
    await pay(items.cay, methods.unpaid.id, { reason: 'İşletme hesabı' });
  });
  afterAll(async () => k?.close());

  it('her tür için beklenen, sayılan ve fark saklanır; sayılmayan tür yetkiliye görünür', async () => {
    const seen = await state(k.M());
    expect(seen.spotCountKinds).toEqual(['CASH', 'CARD', 'MOBILE', 'MEAL_CARD']);
    const answer = await count(k.M(), { counts: [{ kind: 'CARD', amount: 9_000 }] });
    const counts = [
      { kind: 'CASH', expected: 80_000, counted: 80_000, diff: 0 },
      { kind: 'CARD', expected: 10_000, counted: 9_000, diff: -1_000 },
      { kind: 'MEAL_CARD', expected: 10_000, counted: null, diff: null },
    ];
    expect(answer).toMatchObject({ cash: 80_000, expected: 80_000, diff: 0, counts, totalDiff: -1_000 });
    expect(await saved(answer.id)).toMatchObject({ expected: 80_000, diff: 0, counts, totalDiff: -1_000 });
    const view = (await state(k.M())).spotCounts.find((c: { id: string }) => c.id === answer.id);
    expect(view).toMatchObject({ counts, totalDiff: -1_000 });
    expect(view).not.toHaveProperty('approval');
  });

  it('kör sayımda kasiyere beklenen, fark ve sayılmayan türün adı dönmez', async () => {
    const answer = await count(k.W(), { counts: [{ kind: 'MOBILE', amount: 0 }, { kind: 'CARD', amount: 1 }] });
    const counts = [{ kind: 'CASH', counted: 80_000 }, { kind: 'CARD', counted: 1 }, { kind: 'MOBILE', counted: 0 }];
    expect(answer).toEqual({ id: expect.any(String), createdAt: expect.any(String), cash: 80_000, recorded: true, counts });
    const mine = await state(k.W());
    expect(mine.spotCounts.find((c: { id: string }) => c.id === answer.id)).toEqual({ id: answer.id, actor: 'Ali Kasa', cash: 80_000, createdAt: answer.createdAt, counts });
    expect(JSON.stringify(mine.spotCounts)).not.toMatch(/MEAL_CARD|expected|diff/i);
    expect(mine.spotCountsToDecide).toEqual([]);
    expect((await saved(answer.id)).counts).toEqual(expect.arrayContaining([{ kind: 'MEAL_CARD', expected: 10_000, counted: null, diff: null }]));
  });

  it('çok büyük sayı, beklenen tutarı ele veren bir hataya dönüşmez', async () => {
    // Farkın sınırı aşılınca hata dönseydi, kasiyer hatanın başladığı tutarı arayıp beklenen toplamı bulurdu.
    for (const amount of [2_000_000_000, -2_000_000_000]) {
      const answer = await count(k.W(), { counts: [{ kind: 'CARD', amount }, { kind: 'MOBILE', amount }, { kind: 'MEAL_CARD', amount }] });
      expect(answer).toMatchObject({ recorded: true });
      expect((await saved(answer.id)).totalDiff).toBe(3 * amount - 20_000);
    }
    const seen = (await state(k.M())).spotCounts.at(-1);
    expect(seen.totalDiff).toBe(-6_000_020_000);
  });

  it('kasiyer başkasının saydığı türlerin tutarını görmez', async () => {
    const his = await count(k.M(), { counts: [{ kind: 'CARD', amount: 10_000 }, { kind: 'MEAL_CARD', amount: 9_999 }] });
    const row = (await state(k.W())).spotCounts.find((c: { id: string }) => c.id === his.id);
    expect(row).toEqual({ id: his.id, actor: 'Mine Müdür', cash: 80_000, createdAt: his.createdAt });
  });

  it('yalnız nakit gönderen istek eskisi gibi kaydolur, yanıtına yeni alan girmez', async () => {
    const answer = await count(k.M());
    expect(Object.keys(answer).sort()).toEqual(['cash', 'courierOutside', 'createdAt', 'diff', 'expected', 'id']);
    expect(await saved(answer.id)).not.toHaveProperty('counts');
  });

  it('geçersiz, sayılmayan ya da iki kez yazılan tür reddedilir; yinelenen istek ilk kaydı verir', async () => {
    const line = (kind: string, amount: unknown = 1) => ({ kind, amount });
    for (const counts of [[line('CASH')], [line('UNPAID')], [line('ACCOUNT')], [line('YOK')], [line('CARD'), line('CARD')], [line('CARD', 1.5)], [line('CARD', null)], 'CARD'])
      await k.W().post(url + '/spot-counts').send(spot({ counts })).expect(400);
    const body = spot({ counts: [line('CARD', 5)] });
    const first = (await k.W().post(url + '/spot-counts').send(body).expect(200)).body;
    expect((await k.W().post(url + '/spot-counts').send({ ...body, counts: [line('CARD', 9)] }).expect(200)).body).toEqual(first);
  });

  it('sayan kişi ve o andaki kasiyer onaylayamaz, ayrı yetkili onaylar; karar bir kez verilir', async () => {
    const mine = await count(k.M(), { counts: [{ kind: 'CARD', amount: 10_000 }] });
    const his = await count(k.W(), { counts: [{ kind: 'CARD', amount: 1 }] });
    const todo = (await state(k.M())).spotCountsToDecide;
    expect(todo).toContain(his.id);
    expect(todo).not.toContain(mine.id);
    expect((await decide(k.W(), mine.id, { decision: 'APPROVED' }).expect(403)).body.code).toBe('SPOT_COUNT_DECISION_NOT_ALLOWED');
    expect((await decide(k.M(), mine.id, { decision: 'APPROVED' }).expect(403)).body).toMatchObject({ code: 'SPOT_COUNT_SAME_PERSON' });
    expect((await decide(k.M(), his.id, { decision: 'REJECTED' }).expect(422)).body.code).toBe('REASON_REQUIRED');
    await decide(k.M(), his.id, { decision: 'BELKİ' }).expect(400);
    const other = 'permission-overrides/POS_APPROVE';
    await k.kit.api(k.A).put(`/members/${k.cashier.membershipId}/${other}`).send({ effect: 'GRANT', scope: 'BRANCH' }).expect(200);
    await k.kit.api(k.A).put(`/members/${k.cashier.membershipId}/permission-overrides/POS_REPORTS_VIEW`).send({ effect: 'GRANT', scope: 'BRANCH' }).expect(200);
    // Yetkisi artan kişinin başkasının belirlediği PIN'i silinir, kasadaki oturumu biter; yeni PIN'le girer.
    await k.W().get('/pos/day-end').expect(401);
    await k.kit.api(k.A).put(`/pos/staff/${k.cashier.membershipId}/pin`).send({ pin: '5829' }).expect(200);
    const session = await k.kit.login(k.deviceToken, k.cashier.membershipId, '5829');
    k.W = () => k.kit.terminal(k.deviceToken, session);
    // Kasanın kasiyeri, kendi kasasını başkası saymış olsa da onaylayamaz.
    expect((await decide(k.W(), mine.id, { decision: 'APPROVED' }).expect(403)).body.code).toBe('SPOT_COUNT_SAME_PERSON');
    await k.kit.api(k.A).delete(`/members/${k.cashier.membershipId}/${other}`).expect(200);
    await k.kit.api(k.A).delete(`/members/${k.cashier.membershipId}/permission-overrides/POS_REPORTS_VIEW`).expect(200);
    expect(await decisions()).toEqual([]);

    const body = { decision: 'REJECTED', note: ' Kart slibi 100 TL eksik ' };
    const both = await Promise.all([1, 2].map(() => decide(k.M(), his.id, body)));
    expect(both.map(r => r.status)).toEqual([200, 200]);
    expect(both.map(r => !!r.body.duplicate).sort()).toEqual([false, true]);
    expect(both[0].body).toMatchObject({ id: his.id, approval: { decision: 'REJECTED', byName: 'Mine Müdür', at: expect.any(String), note: 'Kart slibi 100 TL eksik' } });
    expect((await decide(k.M(), his.id, { decision: 'APPROVED' }).expect(409)).body).toMatchObject({ code: 'SPOT_COUNT_DECIDED', decision: 'REJECTED', byName: 'Mine Müdür' });
    expect(await decisions()).toMatchObject([{ count_id: his.id, decision: 'REJECTED', branch_id: k.A.branchId, by_member_id: k.manager.membershipId }]);
    expect((await state(k.M())).spotCountsToDecide).not.toContain(his.id);
    // Kasiyer kararı görür, tutar içerebilen notu görmez.
    const row = (await state(k.W())).spotCounts.find((c: { id: string }) => c.id === his.id);
    expect(row.approval).toEqual({ decision: 'REJECTED', byName: 'Mine Müdür', at: expect.any(String) });
  });

  it('panelden onaylanır; rapor yetkisi olmayan onaycı farkı görmeden karar veremez', async () => {
    const { kit, A, manager } = k;
    const his = await count(k.W());
    for (const key of ['POS_REPORTS_VIEW', 'POS_APPROVE']) {
      const path = `/members/${manager.membershipId}/permission-overrides/${key}`;
      await kit.api(A).put(path).send({ effect: 'REVOKE' }).expect(200);
      expect((await state(k.M())).spotCountsToDecide).toEqual([]);
      expect((await decide(k.M(), his.id, { decision: 'APPROVED' }).expect(403)).body.code).toBe('SPOT_COUNT_DECISION_NOT_ALLOWED');
      await panel(his.id, { decision: 'APPROVED' }, manager).expect(403);
      await kit.api(A).delete(path).expect(200);
    }
    const before = (await kit.api(A).get('/pos-admin/drawers/' + A.branchId).expect(200)).body;
    expect(before.spotCountsToDecide).toContain(his.id);
    expect((await panel(his.id, { decision: 'APPROVED' }).expect(200)).body).toMatchObject({ id: his.id, approval: { decision: 'APPROVED' } });
    const after = (await kit.api(A).get('/pos-admin/drawers/' + A.branchId).expect(200)).body;
    expect(after.spotCountsToDecide).not.toContain(his.id);
    const s = after.sessions.find((r: { id: string }) => r.id === sessionId);
    expect(s.spotCounts.find((c: { id: string }) => c.id === his.id).approval).toMatchObject({ decision: 'APPROVED' });
  });

  it('başka hesap ve öteki şube sayımı onaylayamaz, kararı okuyamaz', async () => {
    const { kit, A } = k;
    const his = await count(k.W());
    const rows = (await decisions()).length;
    const stranger = await signup(k.app, 'Başka türlü');
    await kit.api(stranger, stranger).put('/modules/POS').send({ enabled: true }).expect(200);
    await panel(his.id, { decision: 'APPROVED' }, stranger, stranger).expect(404);
    await kit.api(stranger, stranger).post(`/pos-admin/drawers/${stranger.branchId}/spot-counts/${his.id}/decision`).send({ decision: 'APPROVED' }).expect(404);
    const branch = (await kit.api(A).post('/branches').send({ businessId: A.businessId, name: 'İkinci şube' }).expect(201)).body;
    const boss = await kit.invite('Şube Müdürü', [{ branchId: branch.id }], 'Öteki Müdür');
    await kit.api(A).put('/pos/staff/' + boss.membershipId + '/pin').send({ pin: '2648' }).expect(200);
    const { deviceToken } = await kit.pairedTerminal(A, branch.id, 'İkinci kasa');
    const t = kit.terminal(deviceToken, await kit.login(deviceToken, boss.membershipId, '2648'));
    expect((await decide(t, his.id, { decision: 'APPROVED' }).expect(404)).body.code).toBe('SPOT_COUNT_NOT_FOUND');
    await panel(his.id, { decision: 'APPROVED' }, boss).expect(403);
    await kit.api(A).post(`/pos-admin/drawers/${branch.id}/spot-counts/${his.id}/decision`).send({ decision: 'APPROVED' }).expect(404);
    // Sayım olmayan hareket (kasa açılışı) onaylanamaz.
    const { id } = (await k.db.query(`SELECT id FROM pos_cash_movements WHERE session_id = $1 AND kind = 'OPEN'`, [sessionId])).rows[0];
    await panel(id, { decision: 'APPROVED' }).expect(404);
    expect(await decisions()).toHaveLength(rows);
    const { rows: rls } = await k.db.query(`SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE relname = 'pos_spot_count_decisions'`);
    expect(rls).toEqual([{ relrowsecurity: true, relforcerowsecurity: true }]);
  });

  it('sayım ve kararı gün sonunu değiştirmez; kapanan kasanın sayımı sonradan onaylanır', async () => {
    const last = await count(k.W(), { counts: [{ kind: 'CARD', amount: 0 }] });
    const done = (await k.W().post(url + '/close').send({ sessionId, cash: 80_000, banks: [{ name: 'Banka', amount: 10_000 }], mobile: 0, carryOver: 0 }).expect(200)).body;
    expect(done).toMatchObject({ totalDiff: 0, system: { cash: 80_000, card: 10_000 } });
    await panel(last.id, { decision: 'APPROVED', note: 'Slipler sonradan bulundu' }).expect(200);
  });
});

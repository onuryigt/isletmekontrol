import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { defaults } from '../src/pos/delivery/settings';
import { createTestApp, secretScan, signup, testEnv } from './helpers';
import { DeliveryKit, deliveryKit } from './pos-delivery-kit';
import { Pos5, pos5Setup } from './pos5-kit';

jest.setTimeout(120000);
// Rastgele kimlikler ('…-4000-92d7-…') aranan tutara benzeyebilir; tutar kimliklerin dışında aranır.
const withoutIds = (value: unknown) => JSON.stringify(value).replace(/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/gi, 'ID');

describe('Ara sayım', () => {
  let k: Pos5, url: string, sessionId: string = randomUUID();
  const spot = (extra: object) => ({ clientRequestId: randomUUID(), sessionId, ...extra });
  beforeAll(async () => { k = await pos5Setup('Ara sayım kafe', ['FINANCE'], false); });
  afterAll(async () => k?.close());
  const rows = async () => (await k.db.query(`SELECT * FROM pos_cash_movements WHERE branch_id = $1 AND kind = 'COUNT' ORDER BY created_at`, [k.A.branchId])).rows;

  it('kasa açılmadan sayım yapılmaz, bilinmeyen kasa bulunmaz', async () => {
    const { id } = (await k.W().get('/pos/day-end').expect(200)).body;
    url = '/pos/drawers/' + id;
    expect((await k.W().post(url + '/spot-counts').send(spot({ cash: 0 })).expect(409)).body).toMatchObject({ code: 'DRAWER_REQUIRED', message: 'Önce kasayı başlatın.' });
    await k.M().post('/pos/drawers/' + randomUUID() + '/spot-counts').send(spot({ cash: 0 })).expect(404);
  });

  it('kasiyerin yanıtında, kasa durumunda ve geçmişinde beklenen tutar ve fark yoktur', async () => {
    const { W, M, kit } = k;
    const opened = (await W().post(url + '/open').send({ opening: 50000 }).expect(200)).body;
    sessionId = opened.id;
    expect(opened).not.toHaveProperty('openWarnedAt');
    await kit.cmd(W(), await k.ticketWith(W(), [[k.items.kebap, 1]]), { type: 'PAY', paymentMethodId: k.methods.cash.id, tendered: 50000 });
    await kit.cmd(W(), await k.ticketWith(W(), [[k.items.cay, 1]]), { type: 'PAY', paymentMethodId: k.methods.card.id });
    await W().post(url + '/movements').send({ kind: 'OUT', amount: 1000, reason: 'Bozuk para' }).expect(200);

    // Beklenen: 500 açılış + 300 nakit satış − 10 çıkış = 790,00
    const denominations = [{ value: 20000, count: 3 }, { value: 10000, count: 1 }, { value: 5000, count: 1 }];
    const first = spot({ denominations, note: ' Öğlen sayımı ' });
    const answer = (await W().post(url + '/spot-counts').send(first).expect(200)).body;
    expect(answer).toEqual({ id: expect.any(String), createdAt: expect.any(String), cash: 75000, recorded: true });
    // Aynı istek ikinci kayıt açmaz, ilk kaydı döner.
    expect((await W().post(url + '/spot-counts').send({ ...first, denominations: undefined, cash: 1 }).expect(200)).body).toEqual(answer);
    expect(await rows()).toMatchObject([{ id: answer.id, amount: 75000, reason: 'Öğlen sayımı', session_id: sessionId, reference: first.clientRequestId,
      detail: { expected: 79000, diff: -4000, courierOutside: 0, denominations } }]);

    const mine = (await W().get('/pos/day-end').expect(200)).body;
    expect(mine.spotCounts).toEqual([{ id: answer.id, actor: 'Ali Kasa', cash: 75000, createdAt: answer.createdAt }]);
    expect(mine.timeline).toEqual([]);
    expect(mine.session).toMatchObject({ id: sessionId, overdue: false, openedMinutes: expect.any(Number) });
    expect(mine.session).not.toHaveProperty('openWarnedAt');
    expect(JSON.stringify(mine)).not.toMatch(/"(expected|diff|courierOutside|detail)"/);
    for (const leak of ['79000', '-4000']) expect(withoutIds(mine)).not.toContain(leak);

    // Rapor yetkisi olan kişi aynı sayımın farkını görür.
    const state = (await M().get('/pos/day-end').expect(200)).body;
    expect(state.spotCounts).toEqual([{ id: answer.id, actor: 'Ali Kasa', cash: 75000, createdAt: answer.createdAt, expected: 79000, diff: -4000 }]);
    const line = state.timeline.find((r: { kind: string }) => r.kind === 'COUNT');
    expect(line).toEqual({ id: answer.id, kind: 'COUNT', amount: 75000, actor: 'Ali Kasa', reason: 'Öğlen sayımı', createdAt: answer.createdAt, diff: -4000 });
    for (const r of state.timeline) expect(r).not.toHaveProperty('detail');
  });

  it('onay yetkisi olan kişi sayar ve farkı görür; kasiyer olmayan ve izni olmayan sayamaz', async () => {
    const { M, kit, A } = k;
    const saved = (await M().post(url + '/spot-counts').send(spot({ cash: 79500 })).expect(200)).body;
    expect(saved).toEqual({ id: expect.any(String), createdAt: expect.any(String), cash: 79500, expected: 79000, diff: 500, courierOutside: 0 });
    const other = await kit.invite('Personel', [{ branchId: A.branchId }], 'Can Yedek');
    await kit.api(A).put('/pos/staff/' + other.membershipId + '/pin').send({ pin: '2468' }).expect(200);
    const second = kit.terminal(k.deviceToken, await kit.login(k.deviceToken, other.membershipId, '2468'));
    expect((await second.post(url + '/spot-counts').send(spot({ cash: 1 })).expect(403)).body).toMatchObject({ code: 'SPOT_COUNT_NOT_ALLOWED', message: 'Ara sayımı kasiyer ya da onay yetkisi olan kişi yapabilir.' });
    // Başkasının istek kimliği de sayımı açığa çıkarmaz.
    const [, managers] = await rows();
    await second.post(url + '/spot-counts').send({ clientRequestId: managers.reference, sessionId, cash: 1 }).expect(403);

    // Rapor izni kaldırılan onaycı sayabilir ama farkı göremez.
    const override = '/members/' + k.manager.membershipId + '/permission-overrides/POS_REPORTS_VIEW';
    await kit.api(A).put(override).send({ effect: 'REVOKE' }).expect(200);
    const blind = (await M().post(url + '/spot-counts').send(spot({ cash: 79000 })).expect(200)).body;
    expect(blind).toEqual({ id: expect.any(String), createdAt: expect.any(String), cash: 79000, recorded: true });
    const hidden = (await M().get('/pos/day-end').expect(200)).body;
    expect(hidden.canApprove).toBe(true);
    expect(JSON.stringify(hidden.spotCounts)).not.toMatch(/expected|diff/);
    expect(hidden.timeline).toEqual([]);
    await kit.api(A).delete(override).expect(200);
  });

  it('sayabilecek kişi kasa durumunda belli olur; yetkisi alınan kasiyer sayamaz', async () => {
    const { W, M, kit, A } = k;
    const can = async (t: ReturnType<typeof W>) => (await t.get('/pos/day-end').expect(200)).body.canSpotCount;
    expect([await can(W()), await can(M())]).toEqual([true, true]);
    const override = '/members/' + k.cashier.membershipId + '/permission-overrides/POS_TAKE_PAYMENT';
    const reports = '/members/' + k.cashier.membershipId + '/permission-overrides/POS_REPORTS_VIEW';
    await kit.api(A).put(reports).send({ effect: 'GRANT', scope: 'BRANCH' }).expect(200);
    await kit.api(A).put(override).send({ effect: 'REVOKE' }).expect(200);
    expect(await can(W())).toBe(false);
    expect((await W().post(url + '/spot-counts').send(spot({ cash: 1 })).expect(403)).body.code).toBe('SPOT_COUNT_NOT_ALLOWED');
    await kit.api(A).delete(override).expect(200);
    await kit.api(A).delete(reports).expect(200);
    expect(await can(W())).toBe(true);
  });

  it('toplam ve küpür kuralları', async () => {
    const before = (await rows()).length;
    for (const body of [{}, { cash: 1, denominations: [] }, { denominations: [{ value: 30, count: 1 }] }, { cash: -1 }, { cash: 1, note: 'a'.repeat(301) }, { cash: 1, clientRequestId: 'x' }])
      await k.W().post(url + '/spot-counts').send({ ...spot({}), ...body }).expect(400);
    expect(await rows()).toHaveLength(before);
  });

  it('aynı anda gelen iki eş istek tek kayıt açar', async () => {
    const before = (await rows()).length;
    const body = spot({ cash: 79000 });
    const both = await Promise.all([1, 2].map(() => k.W().post(url + '/spot-counts').send(body).expect(200)));
    expect(both[0].body).toEqual(both[1].body);
    expect(await rows()).toHaveLength(before + 1);
  });

  it('başka hesabın cihazı ve paneli sayımı göremez', async () => {
    const { kit } = k;
    const other = await signup(k.app, 'Başka sayım');
    const panel = kit.api(other, other);
    await panel.put('/modules/POS').send({ enabled: true }).expect(200);
    const boss = await kit.invite('Şube Müdürü', [{ branchId: other.branchId }], 'Yetkili İki', other);
    await panel.put('/pos/staff/' + boss.membershipId + '/pin').send({ pin: '2648' }).expect(200);
    const { deviceToken } = await kit.pairedTerminal(other, other.branchId);
    const t = kit.terminal(deviceToken, await kit.login(deviceToken, boss.membershipId, '2648'));
    await t.post(url + '/spot-counts').send(spot({ cash: 1 })).expect(404);
    await panel.get('/pos-admin/drawers/' + k.A.branchId).expect(404);
  });

  it('aynı hesabın başka şubesindeki cihaz bu şubenin kasasını sayamaz; sayım denetim kaydına ve bildirime yazılmaz', async () => {
    const { kit, A, db } = k;
    const branch = (await kit.api(A).post('/branches').send({ businessId: A.businessId, name: 'İkinci şube' }).expect(201)).body;
    const { deviceToken } = await kit.pairedTerminal(A, branch.id, 'İkinci kasa');
    const boss = await kit.invite('Şube Müdürü', [{ branchId: branch.id }], 'Öteki Müdür');
    await kit.api(A).put('/pos/staff/' + boss.membershipId + '/pin').send({ pin: '2648' }).expect(200);
    const t = kit.terminal(deviceToken, await kit.login(deviceToken, boss.membershipId, '2648'));
    const [first] = await rows();
    // Bilinen bir istek kimliği de öteki şubenin kaydını döndürmez.
    await t.post(url + '/spot-counts').send({ clientRequestId: first.reference, sessionId, cash: 1 }).expect(404);
    expect((await t.get('/pos/day-end').expect(200)).body.spotCounts).toEqual([]);
    await kit.api(boss).get('/pos-admin/drawers/' + A.branchId).expect(403);
    for (const table of ['audit_logs', 'notifications', 'pos_print_jobs']) {
      const all = withoutIds((await db.query(`SELECT * FROM ${table} WHERE account_id = $1`, [A.accountId])).rows);
      for (const leak of ['79000', '-4000', 'courierOutside']) expect(all).not.toContain(leak);
    }
  });

  it('sayım gün sonuyla yarışırsa ya kapanıştan önce yazılır ya da kasa kapalı yanıtı alır', async () => {
    const { W, M } = k;
    const before = (await rows()).length;
    // Kapanış gerekçesiz farkla reddedilir; bekleyen sayım etkilenmez.
    const [refused, counted] = await Promise.all([
      W().post(url + '/close').send({ sessionId, cash: 1, banks: [], mobile: 0, carryOver: 0 }),
      M().post(url + '/spot-counts').send(spot({ cash: 79000 })),
    ]);
    expect(refused.status).toBe(422);
    expect(counted.body).toMatchObject({ expected: 79000, diff: 0 });
    expect(await rows()).toHaveLength(before + 1);
  });

  it('panelde sayımlar vardiyanın altında; gün sonu sayımdan etkilenmez', async () => {
    const { W, kit, A } = k;
    const all = await rows();
    const panel = (await kit.api(A).get('/pos-admin/drawers/' + A.branchId).expect(200)).body;
    const s = panel.sessions.find((r: { id: string }) => r.id === sessionId);
    expect(s).toMatchObject({ overdue: false });
    expect(s).not.toHaveProperty('openWarnedAt');
    expect(s.spotCounts).toHaveLength(all.length);
    expect(s.spotCounts[0]).toEqual({ id: all[0].id, actor: 'Ali Kasa', cash: 75000, createdAt: expect.any(String), expected: 79000, diff: -4000, note: 'Öğlen sayımı' });
    expect(panel.timeline.filter((r: { kind: string }) => r.kind === 'COUNT').map((r: { diff: number }) => r.diff)).toEqual(all.map(r => r.detail.diff));

    const [closing, ...late] = await Promise.all([
      W().post(url + '/close').send({ sessionId, cash: 79000, banks: [{ name: 'Banka', amount: 2000 }], mobile: 0, carryOver: 0 }),
      ...[1, 2, 3].map(() => k.M().post(url + '/spot-counts').send(spot({ cash: 79000 }))),
    ]);
    expect(closing.status).toBe(200);
    for (const r of late) {
      if (r.status === 200) expect(r.body).toMatchObject({ expected: 79000, diff: 0 });
      else expect(r.body.code).toBe('DRAWER_REQUIRED');
    }
    expect((await rows()).length).toBe(all.length + late.filter(r => r.status === 200).length);
    const done = closing.body;
    expect(done).toMatchObject({ totalDiff: 0, system: { cash: 79000, card: 2000 } });
    expect(JSON.stringify(done)).not.toContain('spotCounts');
    // Yanıtı alamayan cihazın yinelediği istek kasa kapandıktan sonra da ilk kaydı bulur.
    const again = kit.terminal(k.deviceToken, await kit.login(k.deviceToken, k.cashier.membershipId, '1357'));
    const replay = (await again.post(url + '/spot-counts').send({ clientRequestId: all[0].reference, sessionId, cash: 5 }).expect(200)).body;
    expect(replay).toMatchObject({ id: all[0].id, cash: 75000, recorded: true });
    expect((await again.post(url + '/spot-counts').send(spot({ cash: 5 })).expect(409)).body.code).toBe('DRAWER_REQUIRED');
  });
});

describe('Ara sayım sürerken kasa yeniden açılırsa', () => {
  let k: Pos5;
  beforeAll(async () => { k = await pos5Setup('Yeniden açılan kasa', ['FINANCE'], false); });
  afterAll(async () => k?.close());

  it('eski ekrandaki sayım aynı kasiyerin yeni oturumuna yazılmaz; önceden yazılan sayımın yanıtı değişmez', async () => {
    const { W, db } = k;
    const { id } = (await W().get('/pos/day-end').expect(200)).body;
    expect((await W().get('/pos/day-end').expect(200)).body.canSpotCount).toBe(false);
    const url = '/pos/drawers/' + id;
    const old = (await W().post(url + '/open').send({ opening: 10000 }).expect(200)).body;
    const sent = { clientRequestId: randomUUID(), sessionId: old.id, cash: 10000 };
    const answer = (await W().post(url + '/spot-counts').send(sent).expect(200)).body;
    // Dünkü oturum başka cihazdan kapatılmış, aynı kasiyer bugün yeniden açmış.
    await db.query(`UPDATE pos_drawer_sessions SET business_date = business_date - 1, closed_at = now() WHERE id = $1`, [old.id]);
    const fresh = (await W().post(url + '/open').send({ opening: 20000 }).expect(200)).body;
    expect(fresh.cashierId ?? old.cashierId).toBe(old.cashierId);
    const count = async () => Number((await db.query(`SELECT count(*) FROM pos_cash_movements WHERE session_id = $1 AND kind = 'COUNT'`, [fresh.id])).rows[0].count);

    const late = (await W().post(url + '/spot-counts').send({ ...sent, clientRequestId: randomUUID() }).expect(409)).body;
    expect(late).toMatchObject({ code: 'SPOT_COUNT_SESSION_CHANGED', message: 'Kasa bu arada kapanıp yeniden açıldı. Parayı yeniden sayın.' });
    expect(secretScan(late)).not.toMatch(/20000|expected|diff/);
    expect(await count()).toBe(0);
    await W().post(url + '/spot-counts').send({ clientRequestId: randomUUID(), cash: 10000 }).expect(400);
    // Yanıtı kaybolan istek aynı numarayla yinelenince ilk kaydı bulur, yeni oturuma yazmaz.
    expect((await W().post(url + '/spot-counts').send(sent).expect(200)).body).toEqual(answer);
    expect(await count()).toBe(0);
    await W().post(url + '/spot-counts').send({ clientRequestId: randomUUID(), sessionId: fresh.id, cash: 20000 }).expect(200);
    expect(await count()).toBe(1);
  });
});

describe('Ara sayım ve kurye nakdi', () => {
  let app: INestApplication, a: DeliveryKit, db: Client;
  beforeAll(async () => {
    app = await createTestApp(); a = await deliveryKit(app, 'Kuryeli sayım');
    db = new Client({ connectionString: testEnv().ownerUrl }); await db.connect();
  });
  afterAll(async () => { await db?.end(); await app?.close(); });

  it('vardiyası süren kuryenin nakdi beklenenden düşülür, vardiya bitince kasada aranır', async () => {
    const { membershipId } = a;
    const { id, session } = (await a.t.get('/pos/day-end').expect(200)).body;
    const count = async (cash: number) => (await a.t.post('/pos/drawers/' + id + '/spot-counts').send({ clientRequestId: randomUUID(), sessionId: session.id, cash }).expect(200)).body;
    await a.save('/settings', { ...defaults.branch, assign: true, couriers: [membershipId] });
    const shift = (await a.post('/shift/open', { membershipId })).body;
    const order = (await a.post('/orders', a.order({ ...await a.address(), orderType: 'DELIVERY' }))).body;
    await a.act(order.id, 'approve', { minutes: 15 });
    await a.act(order.id, 'prepared');
    await a.act(order.id, 'call', { shiftId: shift.id });
    await a.act(order.id, 'handover');
    expect(await count(0)).toMatchObject({ expected: 0, diff: 0, courierOutside: 0 });
    await a.act(order.id, 'deliver');
    expect(await count(0)).toMatchObject({ expected: 0, diff: 0, courierOutside: 10000 });
    await a.post('/shift/close', { membershipId });
    expect(await count(0)).toMatchObject({ expected: 10000, diff: -10000, courierOutside: 0 });
  });

  it('başka birimdeki satış ara sayımı durdurmaz; kasadaki para bugünkü kuralla sayılır', async () => {
    const { id, session } = (await a.t.get('/pos/day-end').expect(200)).body;
    await db.query(`UPDATE sales SET currency = 'EUR' WHERE branch_id = $1`, [a.branchId]);
    const { body } = await a.t.post('/pos/drawers/' + id + '/spot-counts').send({ clientRequestId: randomUUID(), sessionId: session.id, cash: 10000 }).expect(200);
    expect(body).toMatchObject({ expected: 10000, diff: 0 });
  });
});

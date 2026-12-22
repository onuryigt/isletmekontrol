import type { INestApplication } from '@nestjs/common';
import { TillWarningService } from '../src/pos/drawer/till-warning.service';
import { createTestApp, signup } from './helpers';
import { istDay, Pos5, pos5Setup } from './pos5-kit';

jest.setTimeout(120000);
const HOUR = 3600_000;

describe('Açık kalan kasa', () => {
  let k: Pos5, second: INestApplication, drawerId: string, sessionId: string;
  beforeAll(async () => { k = await pos5Setup('Unutkan kafe', [], false); second = await createTestApp();
    // Aynı veritabanındaki öteki testlerin açık kasaları sayıya karışmasın.
    await k.db.query(`UPDATE pos_drawer_sessions SET open_warned_at = now() WHERE account_id <> $1 AND closed_at IS NULL`, [k.A.accountId]);
  });
  afterAll(async () => { await second?.close(); await k?.close(); });
  const panel = () => k.kit.api(k.A);
  const card = async () => (await panel().get('/pos-admin/drawers').expect(200)).body[0];
  const attention = async () => (await panel().get('/overview/today').expect(200)).body.attention.items.find((i: { kind: string }) => i.kind === 'POS_TILL_OPEN');
  const notices = async () => (await k.db.query(`SELECT n.*, m.user_id FROM notifications n JOIN memberships m ON m.id = n.membership_id WHERE n.account_id = $1 AND n.kind = 'POS_TILL_OPEN'`, [k.A.accountId])).rows;
  const rules = (extra: object = {}) => panel().put('/pos-admin/drawers/' + k.A.branchId + '/rules').send({ noSaleLimit: 3, treatPoints: 5, deviation: 50, resetStock: false, ...extra });
  const warn = (app: INestApplication, now: Date) => app.get(TillWarningService).run(now);

  it('bugün açılan kasa uyarı vermez, durum alanları eklenir', async () => {
    const { W } = k;
    expect((await W().get('/pos/drawers/status').expect(200)).body).toEqual({ open: false, overdue: false });
    drawerId = (await W().get('/pos/day-end').expect(200)).body.id;
    expect((await card()).tills).toEqual([{ id: drawerId, name: 'Ana kasa', open: false, cashier: null, openedAt: null, businessDate: null, overdue: false }]);
    sessionId = (await W().post('/pos/drawers/' + drawerId + '/open').send({ opening: 0 }).expect(200)).body.id;
    expect((await W().get('/pos/drawers/status').expect(200)).body).toEqual({ open: true, overdue: false });
    const c = await card();
    expect(c).toMatchObject({ openTooLong: 0, drawer: { maxOpenHours: null }, tills: [{ open: true, cashier: 'Ali Kasa', overdue: false, businessDate: istDay() }] });
    expect(c.alerts).not.toContain('POS_TILL_OPEN');
    expect(await attention()).toBeUndefined();
  });

  it('en çok açık kalma süresi isteğe bağlıdır, eski panel çağrısı onu silmez', async () => {
    for (const maxOpenHours of [0, 49, 1.5]) await rules({ maxOpenHours }).expect(400);
    expect((await rules().expect(200)).body.maxOpenHours).toBeNull();
    expect((await rules({ maxOpenHours: 3 }).expect(200)).body.maxOpenHours).toBe(3);
    expect((await rules().expect(200)).body.maxOpenHours).toBe(3);
    await k.db.query(`UPDATE pos_drawer_sessions SET opened_at = opened_at - interval '200 minutes' WHERE id = $1`, [sessionId]);
    expect(await card()).toMatchObject({ openTooLong: 1, drawer: { maxOpenHours: 3 }, alerts: expect.arrayContaining(['POS_TILL_OPEN']), tills: [{ overdue: false }] });
    expect(await attention()).toMatchObject({ severity: 'warning', branchId: k.A.branchId, link: '/panel/satis-ekrani/kasa?sube=' + k.A.branchId, data: { count: 1, names: 'Ana kasa', hours: 3 } });
    expect((await rules({ maxOpenHours: null }).expect(200)).body.maxOpenHours).toBeNull();
    expect((await card()).alerts).not.toContain('POS_TILL_OPEN');
    expect(await notices()).toEqual([]);
  });

  it('dünden açık kasa her yerde hemen görünür, para kuralı değişmez', async () => {
    const { W, M, kit } = k;
    await k.db.query(`UPDATE pos_drawer_sessions SET business_date = $2::date, opened_at = now() - interval '26 hours' WHERE id = $1`, [sessionId, istDay(1)]);
    expect((await W().get('/pos/drawers/status').expect(200)).body).toEqual({ open: false, overdue: true });
    const state = (await W().get('/pos/day-end').expect(200)).body;
    expect(state).toMatchObject({ day: istDay(1), closed: false, session: { id: sessionId, overdue: true, openedMinutes: expect.any(Number) } });
    expect(state.session.openedMinutes).toBeGreaterThanOrEqual(26 * 60);
    expect(await card()).toMatchObject({ openTooLong: 1, alerts: expect.arrayContaining(['POS_TILL_OPEN']), tills: [{ overdue: true, businessDate: istDay(1) }] });
    expect(await attention()).toMatchObject({ data: { count: 1, names: 'Ana kasa', hours: 26 } });
    const t = await k.ticketWith(M(), [[k.items.cay, 1]]);
    expect((await kit.cmd(M(), t, { type: 'PAY', paymentMethodId: k.methods.cash.id }, 409)).code).toBe('DRAWER_REQUIRED');
    // Unutulan kasa kendi gününe sayılır.
    const { body } = await M().post('/pos/drawers/' + drawerId + '/spot-counts').send({ clientRequestId: sessionId, cash: 100 }).expect(200);
    expect(body).toMatchObject({ expected: 0, diff: 100 });
  });

  it('60 dakika dolmadan bildirim gitmez; iki sunucu birlikte çalışınca yalnız yöneticilere bir kez gider', async () => {
    const dayEnds = new Date(istDay() + 'T00:00:00+03:00');
    expect(await warn(k.app, new Date(+dayEnds + HOUR - 1000))).toBe(0);
    expect(await notices()).toEqual([]);
    const now = new Date(+dayEnds + HOUR);
    const sent = await Promise.all([warn(k.app, now), warn(second, now)]);
    expect(sent.sort()).toEqual([0, 1]);
    const rows = await notices();
    const members = (await k.db.query(`SELECT m.id FROM memberships m JOIN roles r ON r.id = m.role_id WHERE m.account_id = $1 AND (r.is_owner OR r.name = 'Şube Müdürü')`, [k.A.accountId])).rows;
    expect(rows.map(r => r.membership_id).sort()).toEqual(members.map(m => m.id).sort());
    expect(rows[0]).toMatchObject({ title: 'Kasa açık kaldı: ' + (await card()).name, entity_type: 'BRANCH', entity_id: k.A.branchId, link: '/panel/satis-ekrani/kasa?sube=' + k.A.branchId });
    expect(rows[0].body).toMatch(/^Ana kasa \d+ saattir açık\. Son kasiyer Ali Kasa\. Kasayı sayıp kapatın\.$/);
    expect(await warn(k.app, new Date(+now + 24 * HOUR))).toBe(0);
    expect(await notices()).toHaveLength(rows.length);
    // Bildirim gitti diye uyarı ekrandan kalkmaz.
    expect((await card()).alerts).toContain('POS_TILL_OPEN');
  });

  it('kapanan kasa uyarı ve bildirim üretmez', async () => {
    const { M } = k;
    // Bugün açılan adisyon dünün gün sonunu da bekletir (bugünkü kural).
    await k.db.query(`UPDATE pos_tickets SET status = 'CANCELLED', closed_at = now() WHERE branch_id = $1 AND status = 'OPEN'`, [k.A.branchId]);
    await k.db.query(`UPDATE pos_drawer_sessions SET open_warned_at = NULL WHERE id = $1`, [sessionId]);
    await M().post('/pos/day-end').send({ sessionId, cash: 0, banks: [], mobile: 0, carryOver: 0 }).expect(200);
    const before = (await notices()).length;
    expect(await warn(k.app, new Date(Date.now() + 48 * HOUR))).toBe(0);
    expect(await notices()).toHaveLength(before);
    expect(await card()).toMatchObject({ openTooLong: 0, tills: [{ open: false, overdue: false }] });
  });

  it('süre sınırı dolunca iş günü sürerken de bir kez bildirilir; satış ekranı kapalı şube bildirilmez', async () => {
    await rules({ maxOpenHours: 2 }).expect(200);
    const t = k.kit.terminal(k.deviceToken, await k.kit.login(k.deviceToken, k.manager.membershipId, '8642'));
    const { id } = (await t.post('/pos/drawers/' + drawerId + '/open').send({ opening: 0 }).expect(200)).body;
    const before = (await notices()).length;
    const opened = +(await k.db.query(`SELECT (extract(epoch FROM opened_at) * 1000)::float8 AS at FROM pos_drawer_sessions WHERE id = $1`, [id])).rows[0].at;
    expect(await warn(k.app, new Date(opened + 2 * HOUR - 60_000))).toBe(0);
    await k.db.query(`INSERT INTO branch_module_policies(account_id, branch_id, blocked, revision) VALUES ($1, $2, '{POS}', 1)`, [k.A.accountId, k.A.branchId]);
    expect(await warn(k.app, new Date(opened + 2 * HOUR))).toBe(0);
    await k.db.query(`DELETE FROM branch_module_policies WHERE branch_id = $1`, [k.A.branchId]);
    expect(await warn(k.app, new Date(opened + 2 * HOUR))).toBe(1);
    expect(await notices()).toHaveLength(before + 2);
  });

  it('uygulama rolü yalnız kendi hesabının kasasını okur; hesap işlevi yalnız kimlik döner', async () => {
    const other = await signup(k.app, 'Komşu kafe');
    const { PrismaService } = await import('../src/db/prisma.service');
    const db = k.app.get(PrismaService);
    const seen = await db.run({ accountId: other.accountId }, tx => tx.$queryRaw<unknown[]>`SELECT id, open_warned_at FROM pos_drawer_sessions`);
    expect(seen).toEqual([]);
    const changed = await db.run({ accountId: other.accountId }, tx => tx.$executeRaw`UPDATE pos_drawer_sessions SET open_warned_at = now()`);
    expect(changed).toBe(0);
    await k.db.query(`UPDATE pos_drawer_sessions SET open_warned_at = NULL WHERE branch_id = $1 AND closed_at IS NULL`, [k.A.branchId]);
    const ids = await db.run({}, tx => tx.$queryRaw<{ id: string }[]>`SELECT pos_open_till_account_ids AS id FROM pos_open_till_account_ids()`);
    expect(ids).toContainEqual({ id: k.A.accountId });
  });
});

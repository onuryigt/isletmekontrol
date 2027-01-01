/**
 * POS-4b: onay kuralının şube başına ayarı (şube kuralı işletme kuralını
 * ezer, işletme kuralına dönme, terminal paketi, `settings` olayı yalnız o
 * şubeye), onaycı tanımlı değilken kural kaydı (422 APPROVER_REQUIRED) ve
 * çalışma anında 403 POS_NO_APPROVER, "son 30 günde kaç işlem onaya
 * düşerdi" önizlemesi, onay geçmişi (süzgeçler, sayfalama, bağlam kartı,
 * medyan karar süresi) ve onay kaydının yeni alanlarının değiştirilemezliği.
 */
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';

import { PosEventsService } from '../src/pos/events.service';
import { createTestApp, signup, SignedUp, testEnv } from './helpers';
import { Person, posKit } from './pos-helpers';

jest.setTimeout(120_000);

describe('POS-4b onay kuralları ve onay geçmişi', () => {
  let app: INestApplication;
  let A: SignedUp;
  let db: Client;
  let senior: Person;
  let manager: Person;
  let lonely: Person;
  let branchB: string;
  let branchC: string;
  let devA: string;
  let devB: string;
  let devC: string;
  let sSa: string;
  let sSb: string;
  let sMa: string;
  let sLc: string;
  let cayId: string;
  let kebapId: string;
  const kit = posKit(() => app, () => A);
  const { api, invite, pairedTerminal, terminal, login, cmd } = kit;
  const SA = () => terminal(devA, sSa);
  const SB = () => terminal(devB, sSb);
  const MA = () => terminal(devA, sMa);
  const LC = () => terminal(devC, sLc);
  const putRules = (body: Record<string, unknown>, status = 200) => api(A).put('/pos/ops/rules').send({ businessId: A.businessId, ...body }).expect(status);

  async function ticketWith(t: ReturnType<typeof terminal>, items: [string, number][]) {
    let tk = (await t.post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    for (const [id, quantity] of items) tk = (await cmd(t, tk, { type: 'ADD_ITEM', menuItemId: id, quantity })).ticket;
    return (await t.post(`/pos/tickets/${tk.id}/unlock`).expect(200)).body.ticket;
  }

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Şubeli Lokanta');
    await api(A).put('/modules/POS').send({ enabled: true }).expect(200);
    branchB = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    branchC = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Moda' }).expect(201)).body.id;
    await api(A)
      .post('/roles')
      .send({ name: 'Kıdemli Garson', permissions: ['POS_SELL', 'POS_DISCOUNT', 'POS_TREAT', 'POS_VOID', 'POS_PRICE_OVERRIDE'].map((permission) => ({ permission, scope: 'BRANCH' })) })
      .expect(201);
    senior = await invite('Kıdemli Garson', [{ branchId: A.branchId }, { branchId: branchB }], 'Can Kıdemli');
    manager = await invite('Şube Müdürü', [{ branchId: A.branchId }, { branchId: branchB }], 'Mine Müdür');
    lonely = await invite('Kıdemli Garson', [{ branchId: branchC }], 'Ece Yalnız');
    for (const [p, pin] of [[senior, '2468'], [manager, '8642'], [lonely, '1357']] as const) await api(A).put(`/pos/staff/${p.membershipId}/pin`).send({ pin }).expect(200);
    cayId = (await api(A).post('/pos/menu/items').send({ businessId: A.businessId, name: 'Çay', price: 2_000, taxRateBp: 1000 }).expect(201)).body.id;
    kebapId = (await api(A).post('/pos/menu/items').send({ businessId: A.businessId, name: 'Kebap', price: 30_000, taxRateBp: 1000 }).expect(201)).body.id;
    devA = (await pairedTerminal(A, A.branchId, 'Kasa A')).deviceToken;
    devB = (await pairedTerminal(A, branchB, 'Kasa B')).deviceToken;
    devC = (await pairedTerminal(A, branchC, 'Kasa C')).deviceToken;
    sSa = await login(devA, senior.membershipId, '2468');
    sSb = await login(devB, senior.membershipId, '2468');
    sMa = await login(devA, manager.membershipId, '8642');
    sLc = await login(devC, lonely.membershipId, '1357');
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  it('şube kuralı: A\'da eşik 0, işletme geneli kapalı → A\'da onaya düşer, B\'de düşmez; terminal paketi ve panel iki düzeyi de gösterir', async () => {
    const events = app.get(PosEventsService);
    const spy = jest.spyOn(events, 'publish');
    await putRules({ rules: [{ action: 'TREAT', enabled: false, threshold: 0 }] });
    spy.mockClear();
    await putRules({ branchId: A.branchId, rules: [{ action: 'TREAT', enabled: true, threshold: 0 }] });
    // Şube kuralında `settings` olayı yalnız o şubeye.
    expect(spy).toHaveBeenCalledWith([A.branchId], { type: 'settings' });
    expect(spy.mock.calls.some(([ids]) => (Array.isArray(ids) ? ids : [ids]).includes(branchB))).toBe(false);
    spy.mockRestore();

    const ta = await ticketWith(SA(), [[cayId, 1]]);
    const need = await cmd(SA(), ta, { type: 'TREAT', lineId: ta.lines[0].id, reason: 'İşletme ikramı' }, 403);
    expect(need).toMatchObject({ code: 'POS_APPROVAL_REQUIRED', reasons: ['RULE'], approvers: [expect.objectContaining({ name: 'Mine Müdür' })] });
    expect(Math.abs(Date.parse(need.requestedAt) - Date.now())).toBeLessThan(60_000);
    const tb = await ticketWith(SB(), [[cayId, 1]]);
    expect((await cmd(SB(), tb, { type: 'TREAT', lineId: tb.lines[0].id, reason: 'İşletme ikramı' })).ticket.treatTotal).toBe(2_000);

    const opsA = (await SA().get('/pos/terminal/ops').expect(200)).body;
    expect(opsA.rules).toEqual([{ action: 'TREAT', threshold: 0, scope: 'BRANCH' }]);
    expect((await SB().get('/pos/terminal/ops').expect(200)).body.rules).toEqual([]);

    const cfg = (await api(A).get('/pos/ops').query({ businessId: A.businessId }).expect(200)).body;
    expect(cfg.rules.find((r: any) => r.action === 'TREAT')).toMatchObject({ enabled: false, threshold: 0 });
    expect(cfg.branchRules).toEqual([expect.objectContaining({ branchId: A.branchId, action: 'TREAT', enabled: true, threshold: 0, label: 'İkram' })]);
    expect(cfg.branches.map((b: any) => b.name).sort()).toEqual(['Kadıköy', 'Merkez', 'Moda']);
    expect(cfg.branches.find((b: any) => b.id === branchC).approverCount).toBe(0);
    expect(cfg.branches.find((b: any) => b.id === A.branchId).approverCount).toBe(1);
    // D·P2: rol limitleri aynı yanıtta.
    expect(cfg.limits.some((l: any) => l.roleName === 'Kıdemli Garson')).toBe(true);

    // Şubede kapalı kural işletmenin açık kuralını ezer.
    await putRules({ rules: [{ action: 'TREAT', enabled: true, threshold: 0 }] });
    await putRules({ branchId: branchB, rules: [{ action: 'TREAT', enabled: false, threshold: 0 }] });
    const tb2 = await ticketWith(SB(), [[cayId, 1]]);
    expect((await cmd(SB(), tb2, { type: 'TREAT', lineId: tb2.lines[0].id, reason: 'İşletme ikramı' })).ticket.treatTotal).toBe(2_000);
    // İşletme kuralına dönüş: B'nin şube kuralı silinir, işletme kuralı geçer.
    await putRules({ branchId: branchB, rules: [{ action: 'TREAT', inherit: true }] });
    const tb3 = await ticketWith(SB(), [[cayId, 1]]);
    expect((await cmd(SB(), tb3, { type: 'TREAT', lineId: tb3.lines[0].id, reason: 'İşletme ikramı' }, 403)).code).toBe('POS_APPROVAL_REQUIRED');
    expect((await SB().get('/pos/terminal/ops').expect(200)).body.rules).toEqual([{ action: 'TREAT', threshold: 0, scope: 'BUSINESS' }]);
    const cfg2 = (await api(A).get('/pos/ops').query({ businessId: A.businessId }).expect(200)).body;
    expect(cfg2.branchRules.map((r: any) => r.branchId)).toEqual([A.branchId]);
    // Başka işletmenin şubesi ya da bilinmeyen şube: 404.
    await putRules({ branchId: randomUUID(), rules: [{ action: 'TREAT', enabled: false, threshold: 0 }] }, 404);
    await putRules({ rules: [{ action: 'TREAT', enabled: false, threshold: 0 }] });
    await putRules({ branchId: A.branchId, rules: [{ action: 'TREAT', inherit: true }] });
  });

  it('onaycı yoksa kural kaydedilmez (422 APPROVER_REQUIRED); kapalı kural kaydedilir', async () => {
    const r = (await putRules({ branchId: branchC, rules: [{ action: 'TREAT', enabled: true, threshold: 0 }] }, 422)).body;
    expect(r).toMatchObject({ code: 'APPROVER_REQUIRED', actions: ['TREAT'] });
    await putRules({ branchId: branchC, rules: [{ action: 'TREAT', enabled: false, threshold: 0 }] });
    // İşletme geneli: hiç onaycısı olmayan hesap.
    const B = await signup(app, 'Onaycısız Kafe');
    await api(B, B).put('/modules/POS').send({ enabled: true }).expect(200);
    const e = (await api(B, B).put('/pos/ops/rules').send({ businessId: B.businessId, rules: [{ action: 'DISCOUNT', enabled: true, threshold: 10_000 }] }).expect(422)).body;
    expect(e.code).toBe('APPROVER_REQUIRED');
    await api(B, B).put('/pos/ops/rules').send({ businessId: B.businessId, rules: [{ action: 'DISCOUNT', enabled: false, threshold: 10_000 }] }).expect(200);
    await putRules({ branchId: branchC, rules: [{ action: 'TREAT', inherit: true }] });
  });

  it('çalışma anında onaylayabilecek kimse yoksa 403 POS_NO_APPROVER, boş onaycı listesi', async () => {
    // İşletme geneli kural A ve B'deki onaycıyla kaydedilir; C şubesinde onaycı yok.
    await putRules({ rules: [{ action: 'TREAT', enabled: true, threshold: 0 }] });
    const t = await ticketWith(LC(), [[cayId, 1]]);
    const r = await cmd(LC(), t, { type: 'TREAT', lineId: t.lines[0].id, reason: 'İşletme ikramı' }, 403);
    expect(r).toMatchObject({ code: 'POS_NO_APPROVER', approvalRequired: true, action: 'TREAT', reasons: ['RULE'], approvers: [] });
    expect(r.message).toContain('onay verebilecek kimse yok');
    await putRules({ rules: [{ action: 'TREAT', enabled: false, threshold: 0 }] });
  });

  it('önizleme: son 30 günde bu kurallarla kaç işlem onaya düşerdi; mevcutla karşılaştırma; yalnız kural', async () => {
    // A'da kıdemli garsonun ikramları: 2 çay (tek satır, 4.000) ve 1 kebap (30.000); onaycının ikramı sayılmaz.
    const t = await ticketWith(SA(), [[cayId, 2], [kebapId, 1]]);
    let cur = t;
    for (const l of t.lines) cur = (await cmd(SA(), cur, { type: 'TREAT', lineId: l.id, reason: 'İşletme ikramı' })).ticket;
    const own = await ticketWith(MA(), [[kebapId, 1]]);
    await cmd(MA(), own, { type: 'TREAT', lineId: own.lines[0].id, reason: 'İşletme ikramı' });
    // 31 gün önceki olay sayılmaz.
    const old = await ticketWith(SA(), [[cayId, 1]]);
    await cmd(SA(), old, { type: 'TREAT', lineId: old.lines[0].id, reason: 'İşletme ikramı' });
    await db.query(`ALTER TABLE pos_ticket_events DISABLE TRIGGER pos_ticket_events_immutable`);
    await db.query(`UPDATE pos_ticket_events SET created_at = (now() AT TIME ZONE 'UTC') - interval '31 days' WHERE ticket_id = $1`, [old.id]);
    await db.query(`ALTER TABLE pos_ticket_events ENABLE TRIGGER pos_ticket_events_immutable`);

    const res = (
      await api(A)
        .post('/pos/ops/rules/preview')
        .send({ businessId: A.businessId, branchId: A.branchId, rules: [{ action: 'TREAT', enabled: true, threshold: 10_000 }, { action: 'WASTE', enabled: true, threshold: 0 }] })
        .expect(200)
    ).body;
    expect(res).toMatchObject({ basis: 'RULE_ONLY', days: 30, branchId: A.branchId });
    const treat = res.actions.find((a: any) => a.action === 'TREAT');
    // A'da şu an kural yok (işletme geneli kapalı, şube kuralı yok).
    expect(treat.current).toMatchObject({ count: 0, amount: 0 });
    expect(treat.proposed).toMatchObject({ count: 1, amount: 30_000 });
    expect(treat.proposed.topStaff).toEqual([{ membershipId: senior.membershipId, name: 'Can Kıdemli', count: 1, amount: 30_000 }]);
    expect(treat.label).toBe('İkram');
    const zero = (await api(A).post('/pos/ops/rules/preview').send({ businessId: A.businessId, branchId: A.branchId, rules: [{ action: 'TREAT', enabled: true, threshold: 0 }] }).expect(200)).body;
    // Çay satırı (2 adet) tek ikram olayıdır: 4.000 + 30.000.
    expect(zero.actions[0].proposed).toMatchObject({ count: 2, amount: 34_000 });
    expect(zero.actions[0].proposed.perDay).toBe(0.1);
    // İşletme geneli: B'deki ikram da sayılır (B'de şube kuralı yok).
    const other = await ticketWith(SB(), [[cayId, 1]]);
    await cmd(SB(), other, { type: 'TREAT', lineId: other.lines[0].id, reason: 'İşletme ikramı' });
    const all = (await api(A).post('/pos/ops/rules/preview').send({ businessId: A.businessId, rules: [{ action: 'TREAT', enabled: true, threshold: 0 }] }).expect(200)).body;
    expect(all.actions[0].proposed.count).toBeGreaterThan(2);
    await api(senior).post('/pos/ops/rules/preview').send({ businessId: A.businessId, rules: [] }).expect(403);
  });

  it('onay geçmişi: üç onay + bir hatalı PIN → liste, süzgeçler, medyan karar süresi, bağlam kartı; yeni alanlar değiştirilemez', async () => {
    await putRules({ rules: [{ action: 'TREAT', enabled: true, threshold: 0 }, { action: 'LINE_VOID', enabled: true, threshold: 0 }] });
    const t = await ticketWith(SA(), [[cayId, 2], [kebapId, 1]]);
    const kebap = t.lines.find((l: any) => l.menuItemId === kebapId);
    const cay = t.lines.find((l: any) => l.menuItemId === cayId);
    const need = await cmd(SA(), t, { type: 'TREAT', lineId: kebap.id, reason: 'İşletme ikramı' }, 403);
    const asked = Date.parse(need.requestedAt);
    // Hatalı PIN.
    expect((await cmd(SA(), t, { type: 'TREAT', lineId: kebap.id, reason: 'İşletme ikramı', approval: { membershipId: manager.membershipId, pin: '0000', requestedAt: need.requestedAt } }, 403)).code).toBe('POS_APPROVER_PIN_INVALID');
    // 1. onay: 20 sn önce istenmiş gibi.
    const r1 = await cmd(SA(), t, { type: 'TREAT', lineId: kebap.id, reason: 'İşletme ikramı', approval: { membershipId: manager.membershipId, pin: '8642', requestedAt: new Date(asked - 20_000).toISOString() } });
    // 2. onay: 40 sn önce. 3. onay: 3 sa önce yollansa da 2 sa'e kırpılır.
    const r2 = await cmd(SA(), r1.ticket, { type: 'VOID_LINE', lineId: cay.id, quantity: 1, reason: 'Yanlış giriş', approval: { membershipId: manager.membershipId, pin: '8642', requestedAt: new Date(Date.now() - 40_000).toISOString() } });
    await cmd(SA(), r2.ticket, { type: 'VOID_LINE', lineId: cay.id, reason: 'Yanlış giriş', approval: { membershipId: manager.membershipId, pin: '8642', requestedAt: new Date(Date.now() - 3 * 3_600_000).toISOString() } });

    // Kuralın sonucu: soru sayısı, bekleme ve hep onaylanan küçük tutara eşik önerisi.
    const results = async (body: object = {}) => (await api(A).post('/pos/ops/rules/preview').send({ businessId: A.businessId, rules: [], ...body }).expect(200)).body.asked;
    expect((await results()).find((a: any) => a.action === 'LINE_VOID')).toMatchObject({ count: 2, approved: 2, refused: 0, unanswered: 0, suggest: null });
    await db.query(`INSERT INTO pos_approvals (id, account_id, business_id, branch_id, action, amount, reasons, status, requested_by_name, summary, requested_by_membership_id, method)
      SELECT gen_random_uuid(), account_id, business_id, branch_id, action, 4000, '{RULE}', status, requested_by_name, summary, CASE WHEN generate_series % 2 = 0 THEN requested_by_membership_id END, 'REMOTE' FROM pos_approvals, generate_series(1, 20) WHERE ticket_id = $1 AND action = 'LINE_VOID' AND status = 'APPROVED'`, [t.id]);
    const voids = (await results()).find((a: any) => a.action === 'LINE_VOID');
    expect(voids.count).toBe(42);
    expect(voids.suggest.threshold).toBe(5_000);
    // Değişmeyen kuralı yeniden kaydetmek birikimi silmez; eşik değişince eski istekler öneriye dayanak olmaz.
    await putRules({ rules: [{ action: 'LINE_VOID', enabled: true, threshold: 0 }] });
    expect((await results()).find((a: any) => a.action === 'LINE_VOID').suggest).not.toBeNull();
    await putRules({ rules: [{ action: 'LINE_VOID', enabled: true, threshold: 1_000 }] });
    expect((await results()).find((a: any) => a.action === 'LINE_VOID')).toMatchObject({ count: 42, suggest: null });
    await putRules({ rules: [{ action: 'LINE_VOID', enabled: true, threshold: 0 }] });
    expect((await results({ branchId: branchB })).find((a: any) => a.action === 'LINE_VOID')).toBeUndefined();
    await db.query(`DELETE FROM pos_approvals WHERE amount = 4000 AND ticket_id IS NULL AND account_id = $1`, [A.accountId]);

    const rows = (await db.query(`SELECT action, status, decided_via, apply_status, decision_ms, snapshot, requested_at FROM pos_approvals WHERE ticket_id = $1 ORDER BY created_at`, [t.id])).rows;
    expect(rows.map((r: any) => [r.action, r.status, r.decided_via, r.apply_status])).toEqual([
      ['TREAT', 'PIN_FAILED', 'POS_PIN', null],
      ['TREAT', 'APPROVED', 'POS_PIN', 'APPLIED'],
      ['LINE_VOID', 'APPROVED', 'POS_PIN', 'APPLIED'],
      ['LINE_VOID', 'APPROVED', 'POS_PIN', 'APPLIED'],
    ]);
    expect(rows[1].decision_ms).toBeGreaterThanOrEqual(20_000);
    expect(rows[1].decision_ms).toBeLessThan(80_000);
    expect(rows[3].decision_ms).toBeGreaterThanOrEqual(2 * 3_600_000 - 1_000);
    expect(rows[3].decision_ms).toBeLessThanOrEqual(2 * 3_600_000 + 60_000);
    expect(rows[1].snapshot).toMatchObject({ command: 'TREAT', version: expect.any(Number), ticketTotal: 34_000, lines: [expect.objectContaining({ lineId: kebap.id, name: 'Kebap', quantity: 1, unitPrice: 30_000 })] });
    await expect(db.query(`UPDATE pos_approvals SET snapshot = '{}'::jsonb, apply_status = 'FAILED' WHERE ticket_id = $1`, [t.id])).rejects.toThrow(/değiştirilemez/);

    const q = (query: Record<string, unknown>) => api(A).get('/pos/ops/approvals').query({ businessId: A.businessId, branchId: A.branchId, ...query }).expect(200);
    const list = (await q({})).body;
    const mine = list.items.filter((i: any) => i.ticket?.id === t.id);
    expect(mine.map((i: any) => [i.action, i.status])).toEqual([
      ['LINE_VOID', 'APPROVED'],
      ['LINE_VOID', 'APPROVED'],
      ['TREAT', 'APPROVED'],
      ['TREAT', 'PIN_FAILED'],
    ]);
    const card = mine[2];
    expect(card).toMatchObject({
      actionLabel: 'İkram',
      decidedVia: 'POS_PIN',
      applyStatus: 'APPLIED',
      requester: { membershipId: senior.membershipId, name: 'Can Kıdemli' },
      approver: { membershipId: manager.membershipId, name: 'Mine Müdür' },
      branchName: 'Merkez',
      terminalName: 'Kasa A',
      ticket: { id: t.id, number: t.number, tableName: null, lineCount: 1, total: 0, status: 'OPEN' },
    });
    expect(card.decisionSeconds).toBeGreaterThanOrEqual(20);
    // Test tek başına da, yerel gece yarısını aşsa da o karar gününün olaylarıyla karşılaştır.
    const daily = (await db.query(`
      SELECT count(*) FILTER (WHERE type = 'VOID_LINE')::int AS voids,
             coalesce(sum(amount) FILTER (WHERE type = 'VOID_LINE'), 0)::int AS amount,
             count(*) FILTER (WHERE type = 'TREAT')::int AS treats
      FROM pos_ticket_events
      WHERE membership_id = $1 AND amount > 0
        AND ((created_at AT TIME ZONE 'UTC') AT TIME ZONE 'Europe/Istanbul')::date = $2::date
    `, [senior.membershipId, card.requesterDay.date])).rows[0];
    expect(card.requesterDay.counts).toMatchObject({ VOID: daily.voids, TREAT: daily.treats });
    expect(card.requesterDay.amounts.VOID).toBe(daily.amount);
    expect(card.flags).toEqual([]);
    expect(mine[3].flags.map((f: any) => f.key)).toEqual(['PIN_FAILED']);
    expect(list.summary).toMatchObject({ pinFailed: expect.any(Number), approved: expect.any(Number) });
    expect(list.summary.total).toBe(list.summary.approved + list.summary.pinFailed);
    expect(list.summary.topApprovers[0]).toMatchObject({ membershipId: manager.membershipId, name: 'Mine Müdür' });
    expect(list.summary.byAction.find((a: any) => a.action === 'LINE_VOID').count).toBe(2);
    // Medyan yalnız karar süresi dolu kayıtlardan: 20+ sn, 40+ sn, 7200 sn → ortadaki.
    expect(list.summary.medianDecisionSeconds).toBeGreaterThanOrEqual(40);
    expect(list.summary.medianDecisionSeconds).toBeLessThan(200);
    expect(list.summary.decisionSamples).toBe(3);

    // Süzgeçler.
    expect((await q({ status: 'PIN_FAILED' })).body.items.every((i: any) => i.status === 'PIN_FAILED')).toBe(true);
    expect((await q({ action: 'TREAT' })).body.items.every((i: any) => i.action === 'TREAT')).toBe(true);
    expect((await q({ action: 'TREAT', status: 'PIN_FAILED' })).body.items.length).toBeGreaterThanOrEqual(1);
    expect((await q({ approver: manager.membershipId })).body.items.every((i: any) => i.approver?.membershipId === manager.membershipId)).toBe(true);
    expect((await q({ requester: manager.membershipId })).body.items).toEqual([]);
    expect((await q({ branchId: branchB })).body.items).toEqual([]);
    expect((await q({ from: new Date(Date.now() + 3_600_000).toISOString() })).body.summary.total).toBe(0);
    // Sayfalama: en yeni önce, imleçle devam.
    const p1 = (await q({ limit: 2 })).body;
    expect(p1.items).toHaveLength(2);
    expect(p1.nextCursor).toBeTruthy();
    const p2 = (await q({ limit: 2, cursor: p1.nextCursor })).body;
    expect(p2.items[0].id).not.toBe(p1.items[1].id);
    expect(Date.parse(p2.items[0].at)).toBeLessThanOrEqual(Date.parse(p1.items[1].at));
    expect(p2.summary.total).toBe(p1.summary.total);
    await api(senior).get('/pos/ops/approvals').query({ businessId: A.businessId }).expect(403);
    await putRules({ rules: [{ action: 'TREAT', enabled: false, threshold: 0 }, { action: 'LINE_VOID', enabled: false, threshold: 0 }] });
  });
});

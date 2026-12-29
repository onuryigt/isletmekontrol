/** Erken alınan gün sonunun aynı gün geri açılması (docs/pos-8.md "Günü yeniden açmak"). */
import { Client } from 'pg';
import { PosSyncService } from '../src/pos-hub/pos-sync.service';
import { testEnv } from './helpers';
import { Till, tillKit } from './pos-kasa-gun-kit';
import { setup } from './pos9-kit';

jest.setTimeout(180000);

const REASON = 'Erken kapatıldı, akşam servisi var';
const reopen = (k: Till, body: object = { reason: REASON }, who = k.M()) => who.post('/pos/day-end/reopen').send(body).then(r => ({ status: r.status, body: r.body }));
const closes = (k: Till) => k.rows('SELECT id, z_no, total, receipt_count, cash_total, card_total, fiscal_z FROM pos_day_closes WHERE branch_id = $1 ORDER BY created_at');
const closings = (k: Till) => k.rows('SELECT * FROM cash_closings WHERE branch_id = $1');
const parts = (k: Till) => k.rows('SELECT part, reopened_at, reopened_by, reopen_reason, day_close_id, cash_closing_id FROM pos_drawer_days WHERE branch_id = $1 ORDER BY part');

describe('Gün yeniden açılır', () => {
  let k: Till, first: any, second: any, z1: any, snapshot1: any;
  beforeAll(async () => { k = await tillKit('Yeniden açılan gün', ['FINANCE', 'POS_HUB']); });
  afterAll(async () => k?.close());

  it('gerekçesiz, kapanmamış ve yetkisiz istekte hiçbir şey değişmez', async () => {
    expect((await reopen(k)).body).toMatchObject({ code: 'DAY_NOT_CLOSED', message: 'Bu iş günü zaten açık.' });
    first = await k.open(1000);
    await k.sell(k.items.kebap);
    await k.panelPay(k.items.cay);
    expect(await k.count(first.id, { cash: 31000, carryOver: 1000, banks: [{ name: 'Garanti', amount: 2000 }] })).toMatchObject({ dayEnded: true, part: 1, z: { total: 32000 }, totalDiff: 0 });
    [z1] = await closes(k);
    snapshot1 = (await k.rows('SELECT snapshot FROM pos_drawer_sessions WHERE branch_id = $1'))[0].snapshot;
    expect(await k.state()).toMatchObject({ closed: true, part: 1, canReopenDay: true, reopened: [] });

    expect(await reopen(k, {})).toMatchObject({ status: 422, body: { code: 'REASON_REQUIRED' } });
    expect(await reopen(k, { reason: '   ' })).toMatchObject({ status: 422 });
    expect(await reopen(k, { reason: REASON }, k.W())).toMatchObject({ status: 403, body: { code: 'DAY_REOPEN_NOT_ALLOWED', message: 'Günü yalnız yönetici yeniden açabilir.' } });
    expect(await reopen(k, { reason: REASON, approval: { membershipId: k.k.manager.membershipId, pin: '9999' } }, k.W())).toMatchObject({ status: 403, body: { code: 'POS_APPROVER_PIN_INVALID' } });
    expect(await reopen(k, { reason: REASON, approval: { membershipId: k.k.cashier.membershipId, pin: '1357' } }, k.W())).toMatchObject({ status: 403, body: { code: 'POS_APPROVER_INVALID' } });
    expect((await parts(k))[0].reopened_at).toBeNull();
    expect((await closings(k))[0].status).toBe('SUBMITTED');
  });

  it('onaylanmış finans kapanışı günü kilitler', async () => {
    await k.db.query(`UPDATE cash_closings SET status = 'APPROVED' WHERE branch_id = $1`, [k.A.branchId]);
    expect((await k.state()).canReopenDay).toBe(false);
    expect((await reopen(k)).body).toMatchObject({ code: 'CLOSING_APPROVED' });
    await k.db.query(`UPDATE cash_closings SET status = 'SUBMITTED' WHERE branch_id = $1`, [k.A.branchId]);
    expect((await parts(k))[0].reopened_at).toBeNull();
  });

  it('eski ekrandan gelen istek başka bir gün sonunu açmaz; kapalı günün kimliği ve onaylayabilecekler ekrana gider', async () => {
    const state = await k.state();
    expect(state.dayReopen).toEqual({ day: state.day, part: 1, needsApproval: false, approvers: [] });
    const asCashier = (await k.W().get('/pos/day-end').expect(200)).body.dayReopen;
    expect(asCashier).toEqual({ day: state.day, part: 1, needsApproval: true, approvers: [{ membershipId: k.k.manager.membershipId, name: 'Mine Müdür' }] });
    const yesterday = new Date(Date.parse(state.day) - 86400_000).toISOString().slice(0, 10);
    for (const expected of [{ day: state.day, part: 2 }, { day: yesterday, part: 1 }])
      expect(await reopen(k, { reason: REASON, expected })).toMatchObject({ status: 409, body: { code: 'DAY_CHANGED' } });
    expect(await reopen(k, { reason: REASON, expected: { day: 'dün', part: 1 } })).toMatchObject({ status: 400 });
    expect((await parts(k))[0].reopened_at).toBeNull();
  });

  it('kasiyer yöneticinin PIN\'iyle açar; gerekçe, hareket ve işlem kaydı yazılır', async () => {
    const done = await reopen(k, { reason: ` ${REASON} `, approval: { membershipId: k.k.manager.membershipId, pin: '8642' }, expected: { day: (await k.state()).day, part: 1 } }, k.W());
    expect(done).toMatchObject({ status: 200, body: { part: 2, reopenedAt: expect.any(String) } });
    expect(await parts(k)).toEqual([expect.objectContaining({ part: 1, reopened_at: expect.any(Date), reopened_by: 'Mine Müdür', reopen_reason: REASON, day_close_id: z1.id })]);
    expect((await closings(k))[0]).toMatchObject({ status: 'REOPENED', reopen_reason: REASON });
    expect((await k.rows(`SELECT actor, reason, detail FROM pos_cash_movements WHERE branch_id = $1 AND kind = 'DAY_REOPEN'`))).toEqual([{ actor: 'Ali Kasa', reason: REASON, detail: expect.objectContaining({ part: 2, by: 'Mine Müdür' }) }]);
    const { rows: log } = await k.db.query(`SELECT meta FROM audit_logs WHERE action = 'pos.day_reopened' AND entity_id = $1`, [k.A.branchId]);
    expect(log).toEqual([{ meta: expect.objectContaining({ part: 1, reason: REASON, requestedBy: 'Ali Kasa', reopenedBy: 'Mine Müdür', closing: expect.objectContaining({ countedCash: 31000 }) }) }]);
    expect((await reopen(k)).body.code).toBe('DAY_NOT_CLOSED');
    expect(await k.state()).toMatchObject({ closed: false, session: null, part: 2, suggested: 1000, canReopenDay: false, reopened: [{ part: 1, by: 'Mine Müdür', reason: REASON }] });
    expect(await k.state()).not.toHaveProperty('dayReopen');
    // Gün açıkken panelden kapanış girilemez.
    await k.kit.api(k.A).put('/finance/closings').send({ branchId: k.A.branchId, businessDate: done.body.day, openingFloat: 0, countedCash: 0, carryOver: 0, lines: [], submit: true, acknowledgeWarnings: true }).expect(409)
      .expect(r => expect(r.body.message).toBe('Önce satış ekranında gün sonunu alın.'));
  });

  it('ikinci bölüm yalnız yeni satışı ve ilk Z\'ye girmemiş geç satışı taşır; ilk Z değişmez', async () => {
    second = await k.open(1000);
    expect(second.part).toBe(2);
    await k.sell(k.items.tatli);
    // Cihaz saati ilk gün sonundan önce: satış ilk bölümün aralığına düşer ama o Z'de yoktur.
    const late = await k.offlineSale(k.items.cay, 2000, new Date(Date.now() - 10 * 60_000));
    expect(late.results.map(r => r.status)).toEqual(['ok', 'ok', 'ok']);
    expect((await k.payment(late.id)).drawer_session_id).toBe(second.id);
    // İki gün sonu arasında satış Z'den fazladır; bu bir uyuşmazlık değildir.
    const sync = k.app.get(PosSyncService);
    const soon = new Date(Date.now() + 2 * 3600_000);
    expect((await sync.checkAccount(k.A.accountId, soon)).zMismatches).toBe(0);
    const today = (await k.state()).day;
    expect((await k.kit.api(k.A).get('/pos-hub/day-closes').query({ from: today, to: today }).expect(200)).body.groups).toEqual([expect.objectContaining({ reopened: true, status: 'OK' })]);
    const end = await k.count(second.id, { cash: 12900, carryOver: 500, reason: 'Eksik' });
    expect(end).toMatchObject({ dayEnded: true, part: 2, z: { total: 12000, receiptCount: 2, cashTotal: 12000, cardTotal: 0 }, diff: { cash: -100, card: 0, mobile: 0 }, dayDifference: 0,
      cash: 42900, card: 2000, tills: [{ sessionId: first.id, share: { total: 32000 } }, { sessionId: second.id, share: { total: 12000 } }] });

    const all = await closes(k);
    expect(all.map(z => z.total)).toEqual([32000, 12000]);
    expect({ ...all[0], fiscal_z: null }).toEqual({ ...z1, fiscal_z: null });
    const sessions = await k.rows('SELECT id, part, snapshot FROM pos_drawer_sessions WHERE branch_id = $1 ORDER BY opened_at');
    expect(sessions.map(s => [s.part, s.snapshot.dayCloseId])).toEqual([[1, z1.id], [2, all[1].id]]);
    expect({ ...sessions[0].snapshot, fiscalZ: null }).toEqual({ ...snapshot1, fiscalZ: null });
    // İlk bölümün alınamamış Z'si, sonradan istenirse ikinci bölümün fişlerini almaz.
    expect(sessions[0].snapshot.fiscalZ.to).toBe(all[1].fiscal_z.from);
    expect(all[1].fiscal_z).toMatchObject({ expected: 12000 });

    const list = await closings(k);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ status: 'SUBMITTED', opening_float: 1000, counted_cash: 42900, carry_over: 500, reopened_at: null, reopen_reason: null, system_snapshot: { total: 44000, dayCloseId: all[1].id } });
    expect((await parts(k)).map(p => [p.part, p.cash_closing_id, !!p.reopened_at])).toEqual([[1, list[0].id, true], [2, list[0].id, false]]);
    const form = (await k.kit.api(k.A).get('/finance/closings/form').query({ branchId: k.A.branchId, businessDate: (await k.state()).day }).expect(200)).body.closing;
    expect(form.totalDiff).toBe(-100);
    expect(form.lines.find((l: any) => l.kind === 'CARD')).toMatchObject({ declared: 2000, system: 2000, diff: 0 });
    // Z mutabakatı iki bölümü toplar.
    const day = (await k.state()).day;
    const { groups } = (await k.kit.api(k.A).get('/pos-hub/day-closes').query({ from: day, to: day }).expect(200)).body;
    expect(groups).toEqual([expect.objectContaining({ zTotal: 440, ourTotal: 440, zReceipts: 4, status: 'OK' })]);
  });

  it('panel her bölümü ayrı gösterir, gün yeniden kapalıdır', async () => {
    expect(await k.state()).toMatchObject({ closed: true, part: 2, canReopenDay: true });
    const panel = (await k.kit.api(k.A).get('/pos-admin/drawers/' + k.A.branchId).expect(200)).body;
    expect(panel.days).toEqual([expect.objectContaining({ part: 1, total: 32000, reopenedBy: 'Mine Müdür', reopenReason: REASON }), expect.objectContaining({ part: 2, total: 12000, reopenedAt: null })]);
    expect(panel.timeline.map((t: any) => t.kind)).toContain('DAY_REOPEN');
  });

  it('bölümlerin Z kaydı panelden ne değişir ne silinir', async () => {
    const before = await closes(k);
    const api = k.kit.api(k.A);
    const [{ source_id: sourceId }] = await k.rows('SELECT source_id FROM pos_day_closes WHERE branch_id = $1 AND id = $2', [before[0].id]);
    const input = { branchId: k.A.branchId, businessDate: (await k.state()).day, sourceId, total: 120 };
    expect((await api.post('/pos-hub/day-closes').send(input).expect(409)).body.code).toBe('DAY_CLOSE_PART');
    expect((await api.delete('/pos-hub/day-closes/' + before[1].id).expect(409)).body.code).toBe('DAY_CLOSE_PART');
    expect(await closes(k)).toEqual(before);
    // Başka cihazın Z numarasıyla girilen rapor ayrı kayıttır.
    const extra = (await api.post('/pos-hub/day-closes').send({ ...input, zNo: 'EK-1', total: 1 })).body;
    expect(await closes(k)).toHaveLength(3);
    await api.delete('/pos-hub/day-closes/' + extra.id).expect(200);
    expect(await closes(k)).toEqual(before);
  });

  it('kasa açılmadan üçüncü kez kapanan günde yeni bölüm sıfırdır', async () => {
    expect((await reopen(k)).body.part).toBe(3);
    expect(await k.finish()).toMatchObject({ part: 3, z: { total: 0, receiptCount: 0 }, cash: 42900 });
    expect((await closes(k)).map(z => z.total)).toEqual([32000, 12000, 0]);
    expect((await closings(k))[0]).toMatchObject({ status: 'SUBMITTED', counted_cash: 42900 });
  });

  it('dünün günü yeniden açılmaz', async () => {
    await k.dayBack();
    expect((await k.state()).canReopenDay).toBe(false);
    expect((await reopen(k)).body.code).toBe('DAY_NOT_CLOSED');
    expect((await parts(k)).at(-1)!.reopened_at).toBeNull();
  });
});

describe('Yazar kasalı şube', () => {
  let k: Till;
  beforeAll(async () => { k = await tillKit('Yeniden açılan ÖKC'); });
  afterAll(async () => k?.close());

  it('alınmış Z yeniden alınmaz, ikinci Z yalnız yeni fişleri bekler', async () => {
    const f = await setup(k.k);
    await f.cfg();
    const { cay } = k.items;
    const s = await k.open(0);
    await k.sell(cay); await k.sell(cay);
    await k.count(s.id, { cash: 4000 });
    const [z1] = await closes(k);
    expect(z1.fiscal_z).toMatchObject({ status: 'OK', expected: 4000, amount: 4000 });

    expect((await reopen(k)).status).toBe(200);
    const next = await k.open(0);
    await k.sell(cay);
    // İkinci gün sonunda cihaz meşgul: Z bekler.
    await f.set('BUSY');
    await k.count(next.id, { cash: 2000 });
    const [again, z2] = await closes(k);
    expect(again).toEqual(z1);
    expect(z2).toMatchObject({ total: 2000, z_no: null, fiscal_z: { status: 'PENDING', expected: 2000, devices: [{ expected: 2000 }] } });
    await f.set('OK');

    // Gün bir kez daha açılır ve satış yapılır; bekleyen ikinci Z yalnız kendi fişini alır.
    expect((await reopen(k)).body.part).toBe(3);
    const last = await k.open(0);
    await k.sell(cay); await k.sell(cay); await k.sell(cay);
    const retried = (await k.kit.api(k.A).post(`/pos-admin/drawers/${k.A.branchId}/sessions/${next.id}/z`).expect(200)).body;
    expect(retried).toMatchObject({ status: 'OK', expected: 2000, amount: 2000, difference: 0 });
    await k.count(last.id, { cash: 6000 });
    const all = await closes(k);
    expect(all.map(z => [z.total, z.fiscal_z.status, z.fiscal_z.amount, z.fiscal_z.difference])).toEqual([[4000, 'OK', 4000, 0], [2000, 'OK', 2000, 0], [6000, 'OK', 6000, 0]]);
    expect(new Set(all.map(z => z.z_no)).size).toBe(3);
    expect(all[0]).toEqual(z1);
    expect((await k.state()).fiscalZ).toMatchObject({ expected: 6000 });
  });
});

describe('Kasa dışı iade', () => {
  let k: Till;
  beforeAll(async () => { k = await tillKit('Kasa dışı iadeli gün', ['FINANCE']); });
  afterAll(async () => k?.close());

  it('ilk sayımda düşülen kasa dışı iade ikinci gün sonunda bir kez daha düşülmez', async () => {
    const s = await k.open(0);
    const paid = await k.panelPay(k.items.tatli);
    await k.sell(k.items.cay, k.methods.card);
    const t = (await k.M().get('/pos/tickets/' + paid.id).expect(200)).body;
    await k.kit.cmd(k.M(), t.ticket ?? t, { type: 'REFUND', reason: 'Ürün hatalı' });
    const one = await k.count(s.id, { cash: 0, banks: [{ name: 'Garanti', amount: 2000 }] });
    expect(one).toMatchObject({ card: 2000, totalDiff: 0, dayDifference: 0, system: { card: 2000, refund: 10000 }, z: { total: 2000 } });
    expect((await reopen(k)).status).toBe(200);
    const next = await k.open(0);
    await k.sell(k.items.cay);
    const two = await k.count(next.id, { cash: 2000 });
    expect(two).toMatchObject({ part: 2, cash: 2000, card: 2000, totalDiff: 0, dayDifference: 0, system: { card: 2000, refund: 10000 }, z: { total: 2000 }, noTill: null });
    const form = (await k.kit.api(k.A).get('/finance/closings/form').query({ branchId: k.A.branchId, businessDate: (await k.state()).day }).expect(200)).body.closing;
    expect(form.totalDiff).toBe(0);
  });
});

describe('Yarış', () => {
  let k: Till, gate: Client;
  beforeAll(async () => {
    k = await tillKit('Yarışan yeniden açma');
    gate = new Client({ connectionString: testEnv().ownerUrl });
    await gate.connect();
  });
  afterAll(async () => { await gate?.end(); await k?.close(); });

  it('aynı anda gelen iki istekten yalnız biri açar', async () => {
    const s = await k.open(0);
    await k.sell(k.items.cay);
    await k.count(s.id, { cash: 2000 });
    await gate.query('BEGIN');
    await gate.query(`SELECT pg_advisory_xact_lock(hashtextextended('pos-kasa:' || $1, 0))`, [k.A.branchId]);
    const both = Promise.all([reopen(k), reopen(k)]);
    const until = Date.now() + 3000;
    while (Date.now() < until) {
      const { rows } = await gate.query(`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`);
      if (rows[0].n >= 2) break;
      await new Promise(r => setTimeout(r, 15));
    }
    await gate.query('COMMIT');
    expect((await both).map(r => r.body.code ?? r.status).sort()).toEqual([200, 'DAY_NOT_CLOSED']);
    expect(await k.rows(`SELECT count(*)::int AS n FROM pos_cash_movements WHERE branch_id = $1 AND kind = 'DAY_REOPEN'`)).toEqual([{ n: 1 }]);
    expect(await parts(k)).toHaveLength(1);
  });
});

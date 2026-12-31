/** Kapanan kasanın farkı: parçalar, yanlış tür, farka eş çıkış, sonradan yazılan gider (docs/sozlesme/kasa-farki-nedeni.md). */
import { randomUUID } from 'node:crypto';

import { signup } from './helpers';
import { Pos5, pos5Setup } from './pos5-kit';

jest.setTimeout(120_000);

describe('kasa farkının nedeni', () => {
  let k: Pos5, url: string, panel: string, first: string, second: string, session: string;
  const W = () => k.kit.terminal(k.deviceToken, session);
  const owner = () => k.kit.api(k.A);
  const start = async (opening: number) => {
    // Kapanış cihazdaki personel girişini bitirir.
    session = await k.kit.login(k.deviceToken, k.cashier.membershipId, '1357');
    return (await W().post(url + '/open').send({ opening }).expect(200)).body.id as string;
  };
  const pay = async (item: string, method: string, extra: object = {}) => k.kit.cmd(W(), await k.ticketWith(W(), [[item, 1]]), { type: 'PAY', paymentMethodId: method, ...extra });
  const spot = (sessionId: string, cash: number) => W().post(url + '/spot-counts').send({ clientRequestId: randomUUID(), sessionId, cash }).expect(200);
  const close = (sessionId: string, cash: number, card: number, carryOver: number, reason?: string) =>
    W().post(url + '/close').send({ sessionId, cash, banks: card ? [{ name: 'Banka', amount: card }] : [], mobile: 0, carryOver, endDay: false, ...(reason ? { reason } : {}) }).expect(200);
  const why = async (id: string) => (await owner().get(`${panel}/sessions/${id}/why`).expect(200)).body;
  const sum = (w: { parts: { amount: number }[] }) => w.parts.reduce((s, p) => s + p.amount, 0);

  beforeAll(async () => {
    k = await pos5Setup('Fark kafe', ['FINANCE'], false);
    url = '/pos/drawers/' + (await k.W().get('/pos/day-end').expect(200)).body.id;
    panel = '/pos-admin/drawers/' + k.A.branchId;
  });
  afterAll(async () => k?.close());

  it('nakit eksiği kart fazlasına eşitse yanlış türle yazılmış ödemeyi ve farkın çıktığı aralığı gösterir', async () => {
    first = await start(50_000);
    await pay(k.items.kebap, k.methods.cash.id, { tendered: 50_000 });
    await pay(k.items.tatli, k.methods.cash.id);
    await pay(k.items.kebap, k.methods.card.id);
    await W().post(url + '/movements').send({ kind: 'OUT', amount: 1_000, reason: 'Bozuk para' }).expect(200);
    await owner().get(`${panel}/sessions/${first}/why`).expect(404); // açık kasanın sayımı yoktur
    await spot(first, 89_000);
    await pay(k.items.tatli, k.methods.cash.id);
    // Beklenen nakit 990, kart 300; son 100 lira gerçekte kartla ödenmiş.
    await close(first, 89_000, 40_000, 40_000, 'Fark var');
    const w = await why(first);
    expect(w).toMatchObject({ expected: 99_000, counted: 89_000, diff: { cash: -10_000, card: 10_000, mobile: 0 }, unexplained: -10_000, note: 'Fark var', late: { amount: 0, items: [] }, history: [] });
    expect(w.parts.map((p: { key: string; amount: number }) => [p.key, p.amount])).toEqual([['OPENING', 50_000], ['SALES', 50_000], ['OUT', -1_000]]);
    expect(sum(w)).toBe(w.expected);
    expect(w.hints.swap).toEqual({ recorded: 'CASH', actual: 'CARD', amount: 10_000 });
    // Aynı tutarda iki nakit ödeme var; ilki farksız ara sayımdan önce olduğu için aranmaz.
    expect(w.hints.payments).toHaveLength(1);
    expect(w.hints.payments[0]).toMatchObject({ kind: 'CASH', amount: 10_000, ticketNumber: expect.any(Number), takenByName: 'Ali Kasa' });
    expect(w.hints.window).toMatchObject({ from: expect.any(String), to: w.closedAt, diff: -10_000 });
  });

  it('fazla nakde eş çıkışı, farklı açılışı ve önceki kapanışı gösterir', async () => {
    second = await start(35_000);
    await W().post(url + '/movements').send({ kind: 'OUT', amount: 2_500, reason: 'Manav' }).expect(200);
    await close(second, 35_000, 0, 35_000, 'Manav ödenmedi');
    const w = await why(second);
    expect(w).toMatchObject({ expected: 32_500, diff: { cash: 2_500 }, history: [{ sessionId: first, diff: -10_000 }] });
    expect(w.hints).toMatchObject({ swap: null, payments: [], window: null, opening: { left: 40_000, opening: 35_000, diff: -5_000, explains: 2_500 }, kept: { amount: 0 } });
    expect(w.hints.moves).toEqual([expect.objectContaining({ kind: 'OUT', amount: 2_500, reason: 'Manav' })]);
  });

  it('açılışın yönü farkı açıklamıyorsa açılış neden diye gösterilmez', async () => {
    const id = await start(30_000); // 350 bırakılmıştı, 300 yazıldı: ancak fazla çıkarırdı
    await close(id, 29_000, 0, 35_000 - 6_000, 'Eksik');
    expect(await why(id)).toMatchObject({ diff: { cash: -1_000 }, hints: { opening: null } });
    await k.db.query('UPDATE pos_drawer_sessions SET carry_over = 35000 WHERE id = $1', [id]);
  });

  it('kasası yazılmamış gider yalnız günün tek kasasında farkı kapatır, başka kasa varsa ayrı gösterilir', async () => {
    const id = await start(35_000);
    await close(id, 30_000, 0, 30_000, 'Eksik');
    expect(await why(id)).toMatchObject({ diff: { cash: -5_000 }, unexplained: -5_000 });
    const categoryId = (await owner().get('/finance/categories').query({ businessId: k.A.businessId }).expect(200)).body.items[0].id;
    const businessDate = (await k.db.query('SELECT business_date::text d FROM pos_drawer_sessions WHERE id = $1', [id])).rows[0].d;
    await owner().post('/finance/expenses').send({ branchId: k.A.branchId, categoryId, businessDate, amount: 5_000, paymentMethod: 'CASH_REGISTER', description: 'Su' }).expect(201);
    // O gün başka kasalar da kapandı: gider hiçbirinin farkından düşülmez.
    const su = { amount: 5_000, items: [{ amount: 5_000, description: 'Su' }] };
    for (const [s, cash] of [[id, -5_000], [first, -10_000]] as const)
      expect(await why(s)).toMatchObject({ diff: { cash }, unexplained: cash, late: { amount: 0, items: [] }, unassigned: su });
    // Günün tek kasasında başka ihtimal yoktur.
    const kaydir = (n: number) => k.db.query(`UPDATE pos_drawer_sessions SET business_date = business_date + (${n}) WHERE branch_id = $1 AND id <> $2`, [k.A.branchId, id]);
    await kaydir(-1);
    const w = await why(id);
    expect(w).toMatchObject({ expected: 35_000, diff: { cash: -5_000 }, unexplained: 0, late: su, unassigned: { amount: 0, items: [] } });
    expect(sum(w)).toBe(w.expected);
    await kaydir(1);
    // Kasası yazılınca yalnız o kasadan düşer.
    await k.db.query("UPDATE expenses SET drawer_session_id = $1 WHERE description = 'Su'", [id]);
    expect(await why(id)).toMatchObject({ unexplained: 0, late: su, unassigned: { amount: 0, items: [] } });
    expect(await why(first)).toMatchObject({ unexplained: -10_000, late: { amount: 0 }, unassigned: { amount: 0 } });
  });

  it('ana sayfa en büyük farkı kasiyeriyle yazar; önceki iş gününün farkı durur, daha eskisi düşer', async () => {
    const row = async () => (await owner().get('/overview/today').expect(200)).body.attention.items.find((i: { kind: string }) => i.kind === 'POS_CASH_DIFF');
    const sessions = (await k.db.query(`SELECT id, cashier, (snapshot->'diff'->>'cash')::int cash FROM pos_drawer_sessions WHERE branch_id = $1`, [k.A.branchId])).rows as { id: string; cashier: string; cash: number }[];
    const top = sessions.reduce((a, b) => (Math.abs(b.cash) > Math.abs(a.cash) ? b : a));
    const expected = { severity: 'critical', link: `/panel/satis-ekrani/kasa?sube=${k.A.branchId}&fark=${top.id}`, data: { count: 4, cashier: top.cashier, cash: top.cash } };
    expect(await row()).toMatchObject(expected);
    const shift = (n: number) => k.db.query('UPDATE pos_drawer_sessions SET business_date = business_date - $2::int WHERE branch_id = $1', [k.A.branchId, n]);
    await shift(1);
    expect(await row()).toMatchObject(expected);
    await shift(1);
    expect(await row()).toBeUndefined();
    await shift(-2);
  });

  it('rapor yetkisi olmayan ve başka hesap göremez', async () => {
    await k.kit.api(k.cashier as never, k.A).get(`${panel}/sessions/${first}/why`).expect(403);
    const B = await signup(k.app, 'Yabancı');
    await k.kit.api(B, B).put('/modules/POS').send({ enabled: true }).expect(200);
    await k.kit.api(B, B).get(`${panel}/sessions/${first}/why`).expect(404);
    await owner().get(`${panel}/sessions/${randomUUID()}/why`).expect(404);
  });
});

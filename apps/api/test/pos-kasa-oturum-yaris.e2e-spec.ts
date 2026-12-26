import { randomUUID } from 'node:crypto';
import { signup } from './helpers';
import { Till, tillKit } from './pos-kasa-gun-kit';
import { istDay } from './pos5-kit';

jest.setTimeout(240000);
const CHANGED = 'POS_DRAWER_SESSION_CHANGED';

/** İkinci cihazdan gelen kasa işlemleri kasa sayımı, yeniden açılış ve süre dolmasıyla yarışır; tutarlar ham satırdan toplanır. */
describe('Kasa oturumu: yarış, geç istek ve başka işletme', () => {
  let k: Till, url: string, categoryId: string, spare: any;
  const move = (extra: object = {}) => ({ clientRequestId: randomUUID(), kind: 'OUT', amount: 401, reason: 'Kargo', ...extra });
  const spend = (extra: object = {}) => ({ clientRequestId: randomUUID(), categoryId, description: 'Süt', amount: 307, ...extra });
  const send = (path: string, body: object, t = spare) => t.post(url + path).send(body).then((r: any) => ({ status: r.status, body: r.body }));
  const moves = (id: string) => k.rows('SELECT id, kind, amount, detail FROM pos_cash_movements WHERE branch_id=$1 AND session_id=$2', [id]);
  const costs = async (id: string) => (await k.rows('SELECT coalesce(sum(amount),0)::int AS n FROM expenses WHERE branch_id=$1 AND drawer_session_id=$2 AND deleted_at IS NULL', [id]))[0].n;
  /** Kasanın ham satırlarından nakit akışı. */
  const flow = async (id: string) => (await moves(id)).reduce((n: number, m: any) => n + (m.kind === 'IN' ? m.amount : ['OUT', 'DROP'].includes(m.kind) ? -m.amount : 0), 0);
  const total = async () => (await k.rows('SELECT (SELECT count(*) FROM pos_cash_movements WHERE branch_id=$1)::int AS m, (SELECT count(*) FROM expenses WHERE branch_id=$1)::int AS e'))[0];

  beforeAll(async () => {
    // Aynı kilitte dokuz istek bekletilir; bir şube bağlantıların en çok üçte birini tutar.
    k = await tillKit('Yarış kafe', ['FINANCE'], 30);
    url = '/pos/drawers/' + k.drawerId;
    const { deviceToken } = await k.kit.pairedTerminal(k.A, k.A.branchId, 'İkinci cihaz');
    spare = k.kit.terminal(deviceToken, await k.kit.login(deviceToken, k.manager.membershipId, '8642'));
    categoryId = (await k.state()).categories[0]?.id;
  });
  afterAll(async () => k?.close());

  it('sayım ve yeniden açılışla yarışan işlemler yalnız kendi kasasına girer; sayım ham satırlarla kuruşu kuruşuna tutar', async () => {
    for (let round = 0; round < 2; round++) {
      const old = (await k.open(10003)).id;
      categoryId ??= (await k.state()).categories[0].id;
      const sent: { path: string; body: any }[] = [];
      for (let i = 0; i < 6; i++) {
        sent.push({ path: '/movements', body: move({ sessionId: old, kind: i % 2 ? 'IN' : 'OUT', amount: 101 + i }) });
        sent.push({ path: '/expenses', body: spend({ sessionId: old, amount: 11 + i }) });
      }
      const half = sent.slice(0, 6).map(s => send(s.path, s.body));
      const closing = k.count(old, { reason: 'Sayım', endDay: false });
      const rest = sent.slice(6).map(s => send(s.path, s.body));
      const counted = await closing;
      const now = (await k.open(500)).id;
      const answers = await Promise.all([...half, ...rest]);
      // Yanıtı kaybolmuş gibi hepsi üç kez daha, aynı anda gelir.
      const again = await Promise.all(sent.flatMap(s => [0, 1, 2].map(() => send(s.path, s.body))));
      sent.forEach((s, i) => {
        const first = answers[i];
        expect([200, 409]).toContain(first.status);
        if (first.status === 409) expect(['DRAWER_REQUIRED', CHANGED]).toContain(first.body.code);
        for (const r of again.slice(i * 3, i * 3 + 3)) {
          if (first.status === 200) expect(r).toEqual({ status: 200, body: { ...first.body, duplicate: true } });
          else expect(r).toMatchObject({ status: 409, body: { code: CHANGED } });
        }
      });
      const written = sent.filter((_, i) => answers[i].status === 200).map(s => s.body.clientRequestId);
      const rows = await moves(old);
      expect(rows.map((r: any) => r.id).filter((id: string) => sent.some(s => s.body.clientRequestId === id)).sort()).toEqual(written.sort());
      expect(counted.system).toMatchObject({ flow: await flow(old), expenses: await costs(old), cash: 10003 + await flow(old) - await costs(old) });
      expect((await moves(now)).map((r: any) => r.kind)).toEqual(['OPEN']);
      expect(await costs(now)).toBe(0);
      const last = await k.count(now, { cash: 500, endDay: false });
      expect(last).toMatchObject({ system: { cash: 500, flow: 0, expenses: 0 }, totalDiff: 0, paymentBreakdown: { currency: 'TRY', rows: [] } });
    }
  });

  it('kilit sırasında sayım ve açılış araya girince her istek kendi sırasındaki kasayı görür', async () => {
    const old = (await k.open(0)).id;
    const waiting = async () => (await k.db.query(`SELECT count(*)::int AS n FROM pg_locks WHERE locktype='advisory' AND NOT granted AND database=(SELECT oid FROM pg_database WHERE datname=current_database())`)).rows[0].n;
    const queue: Promise<any>[] = [];
    /** İstekler kasa kilidinde tam bu sırayla bekler. */
    const next = async (work: () => Promise<any>) => {
      queue.push(work());
      for (let i = 0; await waiting() < queue.length; i++) {
        if (i === 100) throw new Error('İstek kilitte beklemedi.');
        await new Promise(r => setTimeout(r, 30));
      }
    };
    const inOld = move({ sessionId: old }), cost = spend({ sessionId: old }), between = move({ sessionId: old }), late = move({ sessionId: old });
    await k.db.query('BEGIN');
    try {
      await k.db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', ['pos-kasa:' + k.A.branchId]);
      await next(() => send('/movements', inOld));
      await next(() => send('/expenses', cost));
      await next(() => send('/close', { sessionId: old, cash: 0, banks: [], mobile: 0, carryOver: 0, reason: 'Sayım', endDay: false }, k.M()));
      await next(() => send('/movements', between));
      await next(() => send('/open', { opening: 700 }));
      await next(() => send('/movements', late));
      await next(() => send('/movements', inOld));
      await next(() => send('/movements', { ...move(), sessionId: undefined }));
      // Onay kodu, kasa değişimi görülmeden denenmez.
      await next(() => send('/expenses', { ...spend(), id: randomUUID(), sessionId: old, reason: 'x', ...k.approve('0000') }, k.W()));
    } finally { await k.db.query('COMMIT'); }
    const [a, b, closed, c, opened, d, f, g, h] = await Promise.all(queue);
    await k.login();
    expect([a, b, closed, c, opened, d, f, g, h].map(r => r.body.code ?? r.status)).toEqual([200, 200, 200, 'DRAWER_REQUIRED', 200, CHANGED, 200, 200, CHANGED]);
    expect(await k.rows(`SELECT 1 FROM pos_approvals WHERE branch_id=$1 AND status='PIN_FAILED'`)).toEqual([]);
    expect(f.body).toEqual({ ok: true, duplicate: true });
    expect(closed.body.system).toMatchObject({ cash: -708, flow: -401, expenses: 307 });
    const now = opened.body.id;
    expect([await flow(old), await costs(old), await flow(now), await costs(now)]).toEqual([-401, 307, -401, 0]);
    expect((await k.count(now, { cash: 299, endDay: false })).totalDiff).toBe(0);
  });

  it('aynı istek eski, yeni ve boş oturumla aynı anda gelse de yeni kasaya bir kez yazılır', async () => {
    const old = (await k.open(0)).id;
    await k.count(old, { endDay: false });
    const now = (await k.open(0)).id;
    for (const [path, body] of [['/movements', move()], ['/expenses', spend()]] as const) {
      const answers = await Promise.all([old, now, undefined, old, now].map(sessionId => send(path, { ...body, sessionId })));
      expect(answers.filter(a => a.status === 200 && !a.body.duplicate)).toHaveLength(1);
      for (const a of answers) if (a.status !== 200) expect(a).toMatchObject({ status: 409, body: { code: CHANGED } });
      expect(await k.rows('SELECT session_id AS s FROM pos_cash_movements WHERE branch_id=$1 AND id=$2', [body.clientRequestId])).toEqual([{ s: now }]);
    }
    expect([await flow(now), await costs(now), await flow(old), await costs(old)]).toEqual([-401, 307, 0, 0]);
    const x = await k.count(now, { cash: 0, reason: 'Eksik', endDay: false });
    expect(x).toMatchObject({ system: { cash: -708, flow: -401, expenses: 307 }, diff: { cash: 708 } });
  });

  it('yalnız oturum gönderen ekranın her isteği ayrı kayıttır; kapanan kasanın gideri yeni oturumla da değişmez', async () => {
    const old = (await k.open(0)).id;
    const { clientRequestId: _a, ...plain } = move({ sessionId: old }), { clientRequestId: _b, ...cost } = spend({ sessionId: old });
    for (let i = 0; i < 2; i++) expect(await send('/movements', plain)).toEqual({ status: 200, body: { ok: true } });
    const { id } = (await send('/expenses', cost)).body;
    await k.count(old, { reason: 'Sayım', endDay: false });
    const now = (await k.open(0)).id;
    const before = await total();
    for (const extra of [{}, k.approve()]) for (const [sessionId, code] of [[old, CHANGED], [now, 'TILL_CLOSED'], [undefined, 'TILL_CLOSED']]) {
      expect((await send('/expenses', { ...cost, id, sessionId, reason: 'x', ...extra })).body.code).toBe(code);
      expect((await send('/expenses', { id, sessionId, remove: true, reason: 'x', ...extra })).body.code).toBe(code);
    }
    expect((await send('/movements', plain)).body.code).toBe(CHANGED);
    expect(await total()).toEqual(before);
    await k.count(now, { endDay: false });
  });

  it('devirde oturum aynıdır; eski kasiyere eski yanıt döner, eski ekranın deviri yeni kasayı devretmez', async () => {
    const old = (await k.open(0)).id;
    const to = (cashierId: string, sessionId: string) => move({ kind: 'HANDOVER', cashierId, sessionId, amount: undefined });
    const first = to(k.cashier.membershipId, old);
    expect((await send('/movements', first, k.M())).status).toBe(200);
    expect(await send('/movements', move({ sessionId: old }), k.W())).toEqual({ status: 200, body: { ok: true } });
    expect(await send('/movements', first, k.M())).toEqual({ status: 200, body: { ok: true, duplicate: true } });
    expect((await send('/movements', to(k.manager.membershipId, old), k.M())).status).toBe(200);
    expect((await send('/movements', move({ sessionId: old }), k.W())).status).toBe(403);
    await k.count(old, { reason: 'Sayım', endDay: false });
    const now = (await k.open(0)).id;
    expect((await send('/movements', to(k.cashier.membershipId, old), k.M())).body.code).toBe(CHANGED);
    expect(await k.rows('SELECT cashier_id AS c FROM pos_drawer_sessions WHERE branch_id=$1 AND id=$2', [now])).toEqual([{ c: k.manager.membershipId }]);
    await k.count(now, { endDay: false });
  });

  it('başka şubenin, başka hesabın ve olmayan oturumun yanıtı aynıdır; bozuk değer 400 alır', async () => {
    const { kit, A } = k;
    const other = async (owner: any, branchId: string, name: string) => {
      const boss = await kit.invite('Şube Müdürü', [{ branchId }], name, owner);
      await kit.api(owner, owner).put('/pos/staff/' + boss.membershipId + '/pin').send({ pin: '2648' }).expect(200);
      const { deviceToken } = await kit.pairedTerminal(owner, branchId, name);
      const t = kit.terminal(deviceToken, await kit.login(deviceToken, boss.membershipId, '2648'));
      const drawer = (await t.get('/pos/day-end').expect(200)).body.id;
      const { id } = (await t.post(`/pos/drawers/${drawer}/open`).send({ opening: 0 }).expect(200)).body;
      return { drawer, id };
    };
    const branch = (await kit.api(A).post('/branches').send({ businessId: A.businessId, name: 'İkinci şube' }).expect(201)).body;
    const foreign = await signup(k.app, 'Yabancı hesap');
    await kit.api(foreign, foreign).put('/modules/POS').send({ enabled: true }).expect(200);
    const others = [await other(A, branch.id, 'Şube iki'), await other(foreign, foreign.branchId, 'Yabancı')];
    const ids = [...others.map(o => o.id), randomUUID()];
    const all = async () => JSON.stringify((await k.db.query('SELECT (SELECT count(*) FROM pos_cash_movements) AS m, (SELECT count(*) FROM expenses) AS e, (SELECT count(*) FROM pos_approvals) AS a')).rows);
    for (const code of ['DRAWER_REQUIRED', CHANGED]) {
      if (code === CHANGED) await k.open(0);
      const before = await all();
      for (const [path, body] of [['/movements', move()], ['/expenses', spend()], ['/expenses', { id: randomUUID(), remove: true, reason: 'x' }]] as const) {
        const answers = [];
        for (const sessionId of ids) answers.push(await send(path, { ...body, sessionId }));
        expect(answers[0]).toMatchObject({ status: 409, body: { code } });
        for (const a of answers) expect(a).toEqual(answers[0]);
      }
      expect(await all()).toBe(before);
    }
    const now = (await k.state()).session.id;
    const before = await all();
    for (const o of others) expect((await spare.post(`/pos/drawers/${o.drawer}/movements`).send(move({ sessionId: o.id }))).status).toBe(404);
    for (const sessionId of ['', ' ', 'x', 0, false, 5, {}, [], [now], now + ' ', `{${now}}`, now + '\u0000', now.replace(/-/g, ''), 'a'.repeat(5000)])
      for (const [path, body] of [['/movements', move()], ['/expenses', spend()]] as const) expect([sessionId, (await send(path, { ...body, sessionId })).status]).toEqual([sessionId, 400]);
    // Oturum almayan uçlar bilmedikleri alanı reddeder.
    expect((await send('/open', { opening: 0, sessionId: now })).status).toBe(400);
    // Cari tahsilat oturumu alır (pos-cari-tahsilat-tekrar); bozuk değeri reddeder.
    expect((await spare.post(`/pos/accounts/${randomUUID()}/collect`).send({ amount: 5, method: 'CASH', sessionId: 'x' })).status).toBe(400);
    expect(await all()).toBe(before);
    await k.count(now, { endDay: false });
  });

  it('eski ekranın yanlış kodu yöneticiyi kilitlemez; açık kasanın yanlış kodu sayılır', async () => {
    const old = (await k.open(0)).id;
    const { id } = (await send('/expenses', spend({ sessionId: old }))).body;
    const wrong = { id, reason: 'x', ...k.approve('0000') };
    const { clientRequestId: _, ...plain } = spend(wrong);
    // Kasa yöneticideyken, sayılmışken ya da değişmişken kod hiç denenmez.
    expect((await send('/expenses', { ...plain, sessionId: old }, k.W())).body.message).toBe('Önce kasayı devralın.');
    await k.count(old, { reason: 'Sayım', endDay: false });
    expect((await send('/expenses', { ...plain, sessionId: old }, k.W())).body.code).toBe('DRAWER_REQUIRED');
    const now = (await k.open(0)).id;
    await send('/movements', move({ kind: 'HANDOVER', cashierId: k.cashier.membershipId, sessionId: now }));
    for (let i = 0; i < 8; i++) expect((await send('/expenses', { ...plain, sessionId: old }, k.W())).body.code).toBe(CHANGED);
    expect(await k.rows(`SELECT 1 FROM pos_approvals WHERE branch_id=$1 AND status='PIN_FAILED'`)).toEqual([]);
    expect((await send('/expenses', { ...plain, sessionId: now }, k.W())).status).not.toBe(200);
    expect(await k.rows(`SELECT 1 FROM pos_approvals WHERE branch_id=$1 AND status='PIN_FAILED'`)).toHaveLength(1);
    await send('/movements', move({ kind: 'HANDOVER', cashierId: k.manager.membershipId, sessionId: now }));
    await k.count(now, { endDay: false });
  });

  it('önceki sürümün yazdığı istek içeriği aynıdır, oturumla gelen tekrarı ilk yanıtı alır', async () => {
    const now = (await k.open(0)).id;
    const sent = move({ sessionId: now, reason: ' Kargo ' }), paid = spend({ sessionId: now });
    await send('/movements', sent);
    await send('/expenses', paid);
    const saved = async (id: string) => (await moves(now)).find((m: any) => m.id === id).detail.request;
    expect(await saved(sent.clientRequestId)).toEqual(['OUT', k.drawerId, 401, 'Kargo']);
    expect(await saved(paid.clientRequestId)).toEqual(['EXPENSE', k.drawerId, null, 307, 'Süt', categoryId, null]);
    // Önceki sürümün satırı: içerikte oturum yoktur.
    const old = randomUUID();
    await k.db.query(`INSERT INTO pos_cash_movements (id, account_id, branch_id, member_id, actor, kind, amount, reason, session_id, detail) VALUES ($1,$2,$3,$4,'Mine','OUT',900,'Eski',$5,$6)`,
      [old, k.A.accountId, k.A.branchId, k.manager.membershipId, now, JSON.stringify({ request: ['OUT', k.drawerId, 900, 'Eski'] })]);
    await k.count(now, { reason: 'Sayım', endDay: false });
    const next = (await k.open(0)).id;
    for (const sessionId of [now, next, randomUUID(), null])
      expect(await send('/movements', { clientRequestId: old, kind: 'OUT', amount: 900, reason: 'Eski', sessionId })).toEqual({ status: 200, body: { ok: true, duplicate: true } });
    expect(await flow(next)).toBe(0);
    await k.count(next, { endDay: false });
  });

  it('süresi dolan kasada önce oturum bakılır: eski ekran yenileme uyarısı, doğru ekran süre uyarısı alır', async () => {
    const old = (await k.open(0)).id;
    await k.count(old, { endDay: false });
    const now = (await k.open(0)).id;
    await k.db.query(`UPDATE pos_drawer_sessions SET business_date = $2::date, opened_at = opened_at - interval '50 hours' WHERE id=$1`, [now, istDay(2)]);
    const before = await total();
    for (const [path, body] of [['/movements', move()], ['/expenses', spend()]] as const) {
      expect((await send(path, { ...body, sessionId: now })).body).toMatchObject({ code: 'DRAWER_REQUIRED', reason: 'EXPIRED' });
      expect((await send(path, { ...body, sessionId: old })).body.code).toBe(CHANGED);
    }
    expect(await total()).toEqual(before);
    // Devir süre dolunca da açıktır, ama yalnız ekranda görünen kasa için.
    const to = { kind: 'HANDOVER', cashierId: k.cashier.membershipId, amount: undefined };
    expect((await send('/movements', move({ ...to, sessionId: old }))).body.code).toBe(CHANGED);
    expect((await send('/movements', move({ ...to, sessionId: now }))).status).toBe(200);
  });

  it('yalnız kasa sayımının dökümü iadeyle birlikte ham satırları ve günün toplamını tutar', async () => {
    const t = await tillKit('İade döküm kafe', ['FINANCE']);
    try {
      const sold = async (method: { id: string }) => t.sell(t.items.cay, method);
      const refund = async (ticket: any) => (await t.kit.cmd(t.M(), ticket, { type: 'REFUND', reason: 'Ürün hatalı', lines: [{ lineId: ticket.lines[0].id, quantity: 1 }] })).ticket;
      const raw = async (id: string) => t.rows(`SELECT kind, sum(gross)::int AS gross, sum(refunded)::int AS refunded FROM (
          SELECT p.kind::text AS kind, p.amount AS gross, 0 AS refunded FROM pos_ticket_payments p JOIN pos_tickets k ON k.id = p.ticket_id WHERE k.branch_id = $1 AND p.drawer_session_id = $2 AND p.status = 'SUCCESS'
          UNION ALL SELECT x->>'kind', 0, (x->>'amount')::int FROM pos_refunds f, jsonb_array_elements(f.payments) x WHERE f.branch_id = $1 AND f.drawer_session_id = $2 AND x->>'status' = 'SUCCESS') y GROUP BY kind ORDER BY kind`, [id]);
      const shown = (b: any) => b.rows.map(({ kind, gross, refunded }: any) => ({ kind, gross, refunded })).sort((a: any, b: any) => a.kind.localeCompare(b.kind));
      const first = (await t.open(0)).id;
      await sold(t.methods.card);
      const cash = await sold(t.methods.cash);
      await refund(await sold(t.methods.cash));
      const one = await t.count(first, { reason: 'Sayım', endDay: false });
      expect(shown(one.paymentBreakdown)).toEqual([{ kind: 'CARD', gross: 2000, refunded: 0 }, { kind: 'CASH', gross: 4000, refunded: 2000 }]);
      expect(shown(one.paymentBreakdown)).toEqual(await raw(first));
      const second = (await t.open(0)).id;
      await refund((await t.M().get('/pos/tickets/' + cash.id).expect(200)).body);
      await sold(t.methods.card);
      const two = (await t.M().post('/pos/day-end').send({ sessionId: second, cash: 0, banks: [], mobile: 0, carryOver: 0, reason: 'Sayım', endDay: false }).expect(200)).body;
      await t.login();
      expect(shown(two.paymentBreakdown)).toEqual(await raw(second));
      for (const c of [one, two]) expect(c.paymentBreakdown.rows.reduce((n: number, r: any) => n + r.gross - r.refunded, 0)).toBe(c.share.total);
      const day = await t.finish();
      const sums = (rows: any[]) => rows.reduce((m, r) => ({ ...m, [r.kind]: [(m[r.kind]?.[0] ?? 0) + r.gross, (m[r.kind]?.[1] ?? 0) + r.refunded] }), {} as Record<string, number[]>);
      expect(sums(day.paymentBreakdown.rows)).toEqual(sums([...one.paymentBreakdown.rows, ...two.paymentBreakdown.rows]));
    } finally { await t.close(); }
  });
});

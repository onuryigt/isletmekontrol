/**
 * Yanıtı kaybolan ödemenin "alınmadı" diye kapatılması (docs/sozlesme/uygulanan-islemler.md):
 * ödeme durumları, kasa farkı önceliği, onay kaydı, başlatan kişi, geç gelen ödemenin izi,
 * terminal rolü, onaylayan listesi ve adisyonun tek andan okunması.
 */
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';

import { testEnv } from './helpers';
import { Pos5, pos5Setup } from './pos5-kit';

jest.setTimeout(180_000);

describe('Yanıtı kaybolan ödemeyi kapatma', () => {
  let k: Pos5;
  type T = { id: string; version: number };
  const ticket = () => k.ticketWith(k.W(), [[k.items.cay, 1]]);
  const abandon = (t: { id: string }, op: string, more = {}, c = k.W()) => c.post(`/pos/ops/${op}/abandon`).send({ ticketId: t.id, startedByMembershipId: k.cashier.membershipId, amount: 2_000, ...more });
  const body = (t: T, op: string, more = {}) => ({ clientOpId: op, version: t.version, type: 'PAY', paymentMethodId: k.methods.cash.id, mode: 'AMOUNT', amount: 2_000, expectedRemaining: 2_000, ...more });
  const pay = (t: T, op: string, more = {}, c = k.W()) => c.post(`/pos/tickets/${t.id}/commands`).send(body(t, op, more));
  const diff = (t: { id: string }, op: string, amount: number, more = {}) => k.W().post('/pos/offline/cash-diffs').send({ clientOpId: op, ticketId: t.id, paymentMethodId: k.methods.cash.id, amount, resolution: 'KEPT', reason: 'TICKET_CLOSED', ...more });
  const rows = async (sql: string, ...args: unknown[]) => (await k.db.query(sql, args)).rows;
  const event = async (op: string) => (await rows('SELECT payload, approval_id FROM pos_ticket_events WHERE client_op_id = $1', op))[0];
  const late = (op: string) => rows(`SELECT meta FROM audit_logs WHERE action = 'pos.payment_abandoned_late' AND meta->>'clientOpId' = $1 ORDER BY created_at`, op);

  beforeAll(async () => { k = await pos5Setup('Kapatma Lokantası'); });
  afterAll(async () => { await k?.close(); });

  it('kapatma, işlenmiş ödemenin durumunu söyler: reddedilen kart ve silinmiş ödeme alınmamıştır, bekleyen kart kapatılmaz', async () => {
    const pending = await ticket();
    const p = randomUUID();
    k.fake.queue('TIMEOUT');
    await pay(pending, p, { paymentMethodId: k.methods.card.id, mode: undefined, amount: undefined });
    expect((await abandon(pending, p).expect(200)).body).toMatchObject({ applied: true, payment: { kind: 'CARD', status: 'PENDING' }, ticket: { remaining: 0 } });

    const declined = await ticket();
    const d = randomUUID();
    k.fake.queue('DECLINED');
    await pay(declined, d, { paymentMethodId: k.methods.card.id, mode: undefined, amount: undefined });
    const failed = (await abandon(declined, d).expect(200)).body;
    expect(failed).toMatchObject({ applied: true, payment: { status: 'FAILED' }, ticket: { remaining: 2_000 } });
    expect(failed.abandoned).toBeUndefined();
    // Yeni kimlikle yeniden alınır.
    await pay(failed.ticket, randomUUID()).expect(200);

    const voided = await ticket();
    const v = randomUUID();
    let t = (await pay(voided, v).expect(200)).body.ticket;
    t = (await k.kit.cmd(k.M(), t, { type: 'REOPEN', reason: 'Yanlış kapatıldı' })).ticket;
    t = (await k.kit.cmd(k.M(), t, { type: 'PAYMENT_VOID', paymentId: t.payments[0].id, reason: 'Yanlış tutar' })).ticket;
    expect((await abandon(voided, v).expect(200)).body).toMatchObject({ applied: true, payment: { status: 'VOIDED' }, ticket: { remaining: 2_000 } });
    await k.M().post(`/pos/tickets/${t.id}/unlock`).expect(200);
    await pay(t, randomUUID()).expect(200);

    // Ödeme olmayan işlem: payment boş.
    const add = randomUUID();
    const open = await ticket();
    await k.W().post(`/pos/tickets/${open.id}/commands`).send({ clientOpId: add, version: open.version, type: 'ADD_ITEM', menuItemId: k.items.cay }).expect(200);
    expect((await abandon(open, add).expect(200)).body).toMatchObject({ applied: true, type: 'ADD_ITEM', payment: null });
  });

  it('ödemesi olmayan kimlik kasa farkı kısmi de tam da olsa kapatılır: sonradan doğrudan gelen ödeme işlenmez', async () => {
    const t = await ticket();
    const op = randomUUID();
    await diff(t, op, 500, { reason: 'OVERPAID', resolution: 'REFUNDED' }).expect(201);
    expect((await abandon(t, op).expect(200)).body).toMatchObject({ applied: false, abandoned: { byName: 'Ali Kasa' }, cashDiff: { amount: 500 } });
    expect((await pay(t, op).expect(409)).body.code).toBe('POS_PAYMENT_ABANDONED');

    const full = randomUUID();
    await diff(t, full, 2_000).expect(201);
    const r = (await abandon(t, full).expect(200)).body;
    expect(r).toMatchObject({ applied: false, abandoned: { byName: 'Ali Kasa' }, cashDiff: { amount: 2_000 } });
    expect((await pay(t, full).expect(409)).body.code).toBe('POS_PAYMENT_ABANDONED');
    expect(await rows('SELECT 1 FROM pos_ticket_payments WHERE client_op_id = $1', full)).toEqual([]);
    expect(await late(full)).toHaveLength(1);
    // Kuyruktan gelen kopya eskisi gibi çözülmüş sayılır: ikinci fark ve ödeme yok.
    const queued = (await k.W().post('/pos/replay').send({ ops: [{ kind: 'COMMAND', ticketId: t.id, body: { ...body(t, full), offline: true, clientAt: new Date().toISOString() } }] }).expect(200)).body.results[0];
    expect(queued).toMatchObject({ status: 'ok', held: { applied: 0, amount: 2_000, reason: 'TICKET_CLOSED' } });
    expect((await rows('SELECT 1 FROM pos_cash_diffs WHERE ticket_id = $1', t.id)).length).toBe(2);
    // Tekrarı aynı sonucu verir.
    expect((await abandon(t, full).expect(200)).body).toMatchObject({ abandoned: r.abandoned, cashDiff: { amount: 2_000 } });
  });

  it('kasa farkı adisyon kilidini bekler: kapatmayla aynı anda gelirse sonuç yanıtta görünenle aynıdır', async () => {
    const t = await ticket();
    const op = randomUUID();
    const lock = new Client({ connectionString: testEnv().ownerUrl });
    await lock.connect();
    try {
      await lock.query('BEGIN');
      await lock.query('SELECT id FROM pos_tickets WHERE id = $1 FOR UPDATE', [t.id]);
      let done = false;
      const saved = diff(t, op, 2_000).then((r) => { done = true; return r; });
      await new Promise((r) => setTimeout(r, 700));
      expect(done).toBe(false);
      await lock.query('COMMIT');
      expect((await saved).status).toBe(201);
    } finally {
      await lock.end();
    }
    for (let i = 0; i < 6; i++) {
      const u = await ticket();
      const key = randomUUID();
      const [d, a] = await Promise.all([diff(u, key, 2_000), abandon(u, key)]);
      expect([d.status, a.status]).toEqual([201, 200]);
      // Hangisi önce gelirse gelsin kimlik kapanır ve fark durur.
      const last = (await k.W().get(`/pos/ops/${key}`).expect(200)).body;
      expect(last.cashDiff).toMatchObject({ amount: 2_000 });
      expect(last.abandoned).toEqual(a.body.abandoned);
      expect(last.abandoned).toBeTruthy();
    }
  });

  it('PIN onayı onay kaydı açar ve olaya bağlanır; başlatanın adı ve onaylayan panel ve kasa geçmişinde görünür', async () => {
    const t = await ticket();
    const op = randomUUID();
    await abandon(t, op, { startedByMembershipId: k.manager.membershipId.toUpperCase(), ...k.approve() }).expect(200);
    await abandon(t, op, { startedByMembershipId: k.manager.membershipId, ...k.approve() }).expect(200);
    const e = await event(op);
    expect(e.payload).toMatchObject({ amount: 2_000, startedBy: k.manager.membershipId, startedByName: 'Mine Müdür', approvedBy: 'Mine Müdür', declared: ['startedBy', 'amount'] });
    const approvals = await rows('SELECT * FROM pos_approvals WHERE ticket_id = $1', t.id);
    expect(approvals).toEqual([expect.objectContaining({ id: e.approval_id, action: 'PAYMENT_ABANDONED', status: 'APPROVED', method: 'PIN', decided_via: 'POS_PIN', apply_status: 'APPLIED', amount: 2_000, approver_name: 'Mine Müdür', approver_membership_id: k.manager.membershipId, requested_by_name: 'Ali Kasa', requested_by_membership_id: k.cashier.membershipId })]);
    const history = (await k.kit.api(k.A).get('/pos/ops/approvals').query({ businessId: k.A.businessId, action: 'PAYMENT_ABANDONED' }).expect(200)).body;
    expect(history.items).toEqual([expect.objectContaining({ action: 'PAYMENT_ABANDONED', actionLabel: 'Ödemeyi "alınmadı" diye kapatma', approver: { membershipId: k.manager.membershipId, name: 'Mine Müdür' } })]);

    await pay(t, randomUUID()).expect(200);
    const seen = expect.objectContaining({ type: 'PAYMENT_ABANDONED', actorName: 'Ali Kasa', startedByName: 'Mine Müdür', approverName: 'Mine Müdür' });
    expect((await k.kit.api(k.A).get(`/pos-admin/tickets/${t.id}`).expect(200)).body.events).toContainEqual(seen);
    expect((await k.M().get(`/pos/receipts/${t.id}`).expect(200)).body.events).toContainEqual(seen);
  });

  it('cihazdan iade beyanı her zaman yetkili PIN ister, düz kapatmadan ayrılır ve sonradan eklenebilir', async () => {
    const t = await ticket();
    const op = randomUUID(), returned = { returnedOnDevice: true };
    const status = async (id: string) => (await k.W().get(`/pos/ops/${id}`).expect(200)).body;
    expect(await status(op)).toMatchObject({ applied: false, acceptsDeviceReturn: true });
    // Başlatan kendisi ya da oturumdaki yetkili olsa da PIN gerekir; gönderilen PIN hep sınanır.
    expect((await abandon(t, op, returned).expect(403)).body.code).toBe('POS_ABANDON_APPROVAL_REQUIRED');
    expect((await abandon(t, op, returned, k.M()).expect(403)).body.code).toBe('POS_ABANDON_APPROVAL_REQUIRED');
    const wrong = { approval: { membershipId: k.manager.membershipId, pin: '0000' } };
    expect((await abandon(t, op, wrong).expect(403)).body.code).toBe('POS_APPROVER_PIN_INVALID');
    expect((await abandon(t, op, { ...returned, ...wrong }, k.M()).expect(403)).body.code).toBe('POS_APPROVER_PIN_INVALID');
    expect(await event(op)).toBeUndefined();

    const declared = { at: expect.any(String), byName: 'Ali Kasa', approvedBy: 'Mine Müdür' };
    const r = (await abandon(t, op, { ...returned, ...k.approve() }).expect(200)).body;
    expect(r).toMatchObject({ applied: false, acceptsDeviceReturn: true, abandoned: { byName: 'Ali Kasa', returnedOnDevice: declared } });
    // Yineleme ve sonradan gelen düz kapatma bir şey değiştirmez.
    await Promise.all([1, 2].map(() => abandon(t, op, { ...returned, ...k.approve() }).expect(200)));
    await abandon(t, op).expect(200);
    expect((await status(op.toUpperCase())).abandoned).toEqual(r.abandoned);
    expect((await pay(t, op).expect(409)).body).toMatchObject({ code: 'POS_PAYMENT_ABANDONED', returnedOnDevice: declared });

    // Aynı kimlik başka adisyona gelse de kasiyer kartı yeniden çekmeye ya da iade etmeye çağrılmaz.
    const other = (await pay(await ticket(), op).expect(409)).body;
    expect(other).toMatchObject({ code: 'POS_PAYMENT_ABANDONED', returnedOnDevice: declared, message: expect.stringContaining('ödeme cihazından iade edilmiş') });

    // Önce düz kapatılmış kimlik: ilk kapatan kalır, beyan eklenir.
    const plain = randomUUID();
    expect((await abandon(t, plain).expect(200)).body.abandoned.returnedOnDevice).toBeNull();
    const later = (await abandon(t, plain, { ...returned, ...k.approve() }, k.M()).expect(200)).body;
    expect(later.abandoned).toMatchObject({ byName: 'Ali Kasa', returnedOnDevice: { byName: 'Mine Müdür', approvedBy: 'Mine Müdür' } });

    const events = await rows('SELECT type, amount FROM pos_ticket_events WHERE ticket_id = $1 AND type LIKE $2 ORDER BY created_at, type', t.id, 'PAYMENT_%');
    expect(events.map((e) => e.type)).toEqual(['PAYMENT_ABANDONED', 'PAYMENT_DEVICE_RETURNED', 'PAYMENT_ABANDONED', 'PAYMENT_DEVICE_RETURNED']);
    const approvals = await rows("SELECT summary FROM pos_approvals WHERE ticket_id = $1 AND status = 'APPROVED'", t.id);
    expect(approvals.map((a) => a.summary)).toEqual([1, 2].map(() => expect.stringContaining('ödeme cihazından iade edildi')));
    expect(await rows("SELECT 1 FROM audit_logs WHERE action = 'pos.payment_device_returned' AND entity_id = $1", t.id)).toHaveLength(2);
    // Adisyon yeni kimlikle ödenir; geçmişte ayrı satırdır. İşlenmiş ödemeye beyan yazılmaz.
    const paid = randomUUID();
    await pay(t, paid).expect(200);
    const applied = (await abandon(t, paid, { ...returned, ...k.approve() }).expect(200)).body;
    expect(applied).toMatchObject({ applied: true, payment: { status: 'SUCCESS' } });
    expect(applied.abandoned).toBeUndefined();
    expect((await k.kit.api(k.A).get(`/pos-admin/tickets/${t.id}`).expect(200)).body.events).toContainEqual(expect.objectContaining({ type: 'PAYMENT_DEVICE_RETURNED', approverName: 'Mine Müdür' }));
  });

  it('başlatan bu hesapta üye değilse kapatılmaz', async () => {
    const t = await ticket();
    const op = randomUUID();
    const r = await abandon(t, op, { startedByMembershipId: randomUUID(), ...k.approve() }).expect(400);
    expect(r.body.code).toBe('POS_ABANDON_STARTER_INVALID');
    expect(await event(op)).toBeUndefined();
  });

  it('başlatan hesaptan çıkarılmışsa hesaptaki izi yeter: adı son işleminden alınır', async () => {
    const gone = await k.kit.invite('Personel', [{ branchId: k.A.branchId }], 'Giden Garson');
    await k.kit.api(k.A).put(`/pos/staff/${gone.membershipId}/pin`).send({ pin: '4826' }).expect(200);
    const t = await k.ticketWith(k.kit.terminal(k.deviceToken, await k.kit.login(k.deviceToken, gone.membershipId, '4826')), [[k.items.cay, 1]]);
    // Hiç işlem yapmadan çıkarılan kişi: yalnız işlem kaydında izi var.
    const quiet = await k.kit.invite('Personel', [{ branchId: k.A.branchId }], 'Sessiz Giden');
    for (const x of [gone, quiet]) await k.kit.api(k.A).delete(`/members/${x.membershipId}`).expect(200);
    const op = randomUUID();
    // Başkasının ödemesi: onay yine gerekir.
    expect((await abandon(t, op, { startedByMembershipId: gone.membershipId }).expect(403)).body.code).toBe('POS_ABANDON_APPROVAL_REQUIRED');
    expect((await abandon(t, op, { startedByMembershipId: gone.membershipId, ...k.approve() }).expect(200)).body).toMatchObject({ applied: false, abandoned: { byName: 'Ali Kasa' } });
    expect((await event(op)).payload).toMatchObject({ startedBy: gone.membershipId, startedByName: 'Giden Garson' });
    const other = randomUUID();
    await abandon(t, other, { startedByMembershipId: quiet.membershipId, ...k.approve() }).expect(200);
    expect((await event(other)).payload).toMatchObject({ startedByName: 'Silinmiş kişi' });
    // Kişi olmayan bir kaydın kimliği (adisyon) iz sayılmaz.
    expect((await abandon(t, randomUUID(), { startedByMembershipId: t.id, ...k.approve() }).expect(400)).body.code).toBe('POS_ABANDON_STARTER_INVALID');
  });

  it('kapatılmış kimlikle gelen ödemenin gerçek göndereni ve tutarı bir kez kayda geçer', async () => {
    const t = await ticket();
    const op = randomUUID();
    // Kasiyer müdürün ödemesini "ben başlattım, 1 kuruş" diye kapatır.
    await abandon(t, op, { amount: 1 }).expect(200);
    for (let i = 0; i < 3; i++) await pay(t, op, { tendered: 5_000 }, k.M()).expect(409);
    await Promise.all([1, 2].map(() => pay(t, op, { tendered: 5_000 }, k.M()).expect(409)));
    await k.M().post('/pos/replay').send({ ops: [{ kind: 'COMMAND', ticketId: t.id, body: { ...body(t, op, { tendered: 5_000 }), offline: true, clientAt: new Date().toISOString() } }] }).expect(200);
    const first = await late(op);
    expect(first).toEqual([{ meta: expect.objectContaining({ staff: 'Mine Müdür', membershipId: k.manager.membershipId, amount: 2_000, tendered: 5_000, abandonedBy: 'Ali Kasa', declaredAmount: 1, declaredStartedBy: 'Ali Kasa', ticketNumber: expect.any(Number) }) }]);
    // Farklı gönderen ayrı satırdır; toplamı sınırlıdır.
    for (let i = 0; i < 8; i++) await pay(t, op, { amount: 100 + i }).expect(409);
    expect((await late(op)).length).toBe(5);
    // Kalanın tamamı istenmişse tutar adisyonun kalanıdır.
    const u = await ticket();
    const all = randomUUID();
    await abandon(u, all).expect(200);
    await pay(u, all, { mode: undefined, amount: undefined, expectedRemaining: undefined }).expect(409);
    expect(await late(all)).toEqual([{ meta: expect.objectContaining({ amount: 2_000, mode: 'FULL', staff: 'Ali Kasa' }) }]);
  });

  it('ödeme alamayan terminal ödemeyi kapatamaz', async () => {
    const profile = (await k.kit.api(k.A).post('/pos/terminal-profiles').send({ businessId: k.A.businessId, name: 'Sipariş', role: 'ORDER' }).expect(201)).body.id;
    const term = await k.kit.pairedTerminal(k.A, k.A.branchId, 'Sipariş');
    await k.kit.api(k.A).patch(`/pos/terminals/${term.id}`).send({ profileId: profile }).expect(200);
    const c = k.kit.terminal(term.deviceToken, await k.kit.login(term.deviceToken, k.cashier.membershipId, '1357'));
    const t = await ticket();
    const op = randomUUID();
    expect((await abandon(t, op, {}, c).expect(403)).body.code).toBe('TERMINAL_ROLE');
    expect(await event(op)).toBeUndefined();
  });

  it('onaylayan listesi PIN denetiminin kabul ettiği kişilerdir', async () => {
    const { api, invite } = k.kit;
    const other = await invite('Şube Müdürü', [{ branchId: k.A.branchId }], 'Deniz Müdür');
    await api(k.A).put(`/pos/staff/${other.membershipId}/pin`).send({ pin: '7531' }).expect(200);
    await invite('Şube Müdürü', [{ branchId: k.A.branchId }], 'Pinsiz Müdür');
    // Onay yetkisi var, ödeme alma yetkisi yok: PIN denetimi kabul eder, liste de içerir.
    await rows(`INSERT INTO member_permission_overrides (id, account_id, membership_id, permission, effect, updated_at) VALUES (gen_random_uuid(), $1, $2, 'POS_TAKE_PAYMENT', 'REVOKE', now())`, k.A.accountId, other.membershipId);
    const list = async (c = k.W()) => (await c.get('/pos/terminal/approvers').query({ action: 'PAYMENT_ABANDONED' }).expect(200)).body as { membershipId: string; name: string }[];
    const named = await list();
    expect(named.map((x) => x.name)).toEqual(['Deniz Müdür', 'Mine Müdür']);
    expect(await list(k.M())).toEqual(named);
    const pins: [string, string][] = [[k.cashier.membershipId, '1357'], [k.manager.membershipId, '8642'], [other.membershipId, '7531']];
    const t = await ticket();
    for (const [membershipId, pin] of pins) {
      const r = await abandon(t, randomUUID(), { startedByMembershipId: k.manager.membershipId, approval: { membershipId, pin } });
      expect(r.status).toBe(named.some((x) => x.membershipId === membershipId) ? 200 : 403);
    }
    // Kural ekranı bu işlemi listelemez.
    const rules = (await api(k.A).get('/pos/ops').query({ businessId: k.A.businessId })).body;
    expect(JSON.stringify(rules)).not.toContain('PAYMENT_ABANDONED');
  });

  it('adisyon okunurken araya giren işlem görünümü bölmez: kalemler, sürüm ve appliedOps aynı andandır', async () => {
    const opened = await ticket();
    const op = opened.appliedOps[1];
    const reads: [string, (b: any) => any][] = [
      [`/pos/tickets/${opened.id}`, (b) => b],
      ['/pos/tickets?view=OPEN', (b) => b.find((x: any) => x.id === opened.id)],
      [`/pos/ops/${op}`, (b) => b.ticket],
      [`/pos-admin/tickets/${opened.id}`, (b) => b.ticket],
    ];
    const other = new Client({ connectionString: testEnv().ownerUrl });
    await other.connect();
    try {
      for (const [url, pick] of reads) {
        const added = randomUUID();
        await other.query('BEGIN');
        await other.query('LOCK TABLE pos_ticket_lines IN ACCESS EXCLUSIVE MODE');
        const answer = (url.startsWith('/pos-admin') ? k.kit.api(k.A) : k.M()).get(url).then((r) => r);
        // Okuma adisyon satırını almış, kalemleri bekliyor.
        for (let i = 0; ; i++) {
          if ((await k.db.query(`SELECT count(*)::int n FROM pg_locks WHERE NOT granted AND relation = 'pos_ticket_lines'::regclass`)).rows[0].n) break;
          if (i > 100) throw new Error('Okuma kaleme ulaşmadı: ' + url);
          await new Promise((r) => setTimeout(r, 30));
        }
        await other.query('UPDATE pos_ticket_lines SET quantity = quantity + 1 WHERE ticket_id = $1', [opened.id]);
        const v = (await other.query('UPDATE pos_tickets SET version = version + 1 WHERE id = $1 RETURNING version', [opened.id])).rows[0].version;
        await other.query(`INSERT INTO pos_ticket_events (id, account_id, ticket_id, client_op_id, type, payload, version_after, actor_name) VALUES (gen_random_uuid(), $1, $2, $3, 'ADD_ITEM', '{}', $4, 'Ali Kasa')`, [k.A.accountId, opened.id, added, v]);
        await other.query('COMMIT');
        const r = await answer;
        expect([url, r.status]).toEqual([url, 200]);
        const t = pick(r.body);
        // Açılış + her adet için bir işlem.
        expect([url, t.lines[0].quantity]).toEqual([url, t.appliedOps.length - 1]);
      }
    } finally {
      await other.end();
    }
  });
});

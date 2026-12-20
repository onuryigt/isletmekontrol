/**
 * Yerel merkez, bulut tarafı (docs/pos-cevrimdisi.md §23.9): ana kasa seçimi
 * ve yetki; şube sırrının ve cihaz anahtarlarının dağıtımında sızıntı
 * olmaması; ana kasa adresinin (rendezvous) yalnız şubeye görünmesi; aktarım
 * ucu: mutlu yol (mutfak fişi kasada basıldı işaretiyle), sahte imza, başka
 * şube/hesap cihazı, aynı işlemin iki yoldan gelmesi, ana kasa olmayan
 * terminal, yetkisi alınmış personel, kaldırılmış terminal, sır yenilemesi.
 *
 * (`pos-hub.e2e-spec.ts` adı kasa bağlantı merkezinin testine ait.)
 */
import { randomUUID } from 'node:crypto';

import { deviceKey, signOp } from '../src/pos/hub.sign';
import { signup, SignedUp } from './helpers';
import { kitchenApp, kitchenSetup, printJobs } from './pos6-kit';

jest.setTimeout(180_000);

type Body = Record<string, unknown> & { clientOpId: string };

describe('Yerel merkez: bulut tarafı', () => {
  let k: Awaited<ReturnType<typeof kitchenApp>>;
  let s: Awaited<ReturnType<typeof kitchenSetup>>;
  let B: SignedUp;
  let kasa2: { id: string; deviceToken: string };
  let foreign: { id: string; deviceToken: string };
  let otherBranchTill: { id: string; deviceToken: string } | null = null;
  let pide: string;
  let ovenPrinter: string;
  let hubSecret: Buffer;

  const hubT = () => s.kit.terminal(s.till.deviceToken);
  const k2 = () => s.kit.terminal(kasa2.deviceToken);
  const hello = (token: string, capabilities: Record<string, unknown>, platform = 'windows kasa') =>
    s.kit.terminal(token).post('/pos/bridge/hello').send({ version: '1.0.0', platform, capabilities }).expect(200);
  const panel = () => s.admin().get(`/pos/branches/${s.A.branchId}/hub`);
  const setHub = (body: Record<string, unknown>) => s.admin().put(`/pos/branches/${s.A.branchId}/hub`).send(body);
  const now = () => new Date().toISOString();

  /** Cihazın imzaladığı aktarım işlemi. `sent` verilirse ana kasa gövdeyi değiştirmiş gibi gönderilir. */
  function op(key: Buffer, originId: string, membershipId: string, kind: 'OPEN' | 'COMMAND', ticketId: string, body: Body, extra: { sent?: Body; lines?: { tmp: string; id: string }[] } = {}) {
    const sig = signOp(key, { opId: body.clientOpId, ticketId, kind, membershipId, body });
    return {
      kind,
      ...(kind === 'COMMAND' ? { ticketId } : {}),
      body: extra.sent ?? body,
      origin: { terminalId: originId, membershipId, staffName: 'Ali Garson', deviceTime: now(), sig, ...(extra.lines ? { lines: extra.lines } : {}) },
    };
  }
  const relay = (ops: unknown[], token = s.till.deviceToken) => s.kit.terminal(token).post('/pos/hub/replay').send({ ops });
  const keyOf = (terminalId: string, secret = hubSecret) => deviceKey(secret, terminalId);
  const events = async (clientOpId: string) =>
    (await k.db.query(
      `SELECT e.terminal_id, e.membership_id, r.relay_terminal_id, e.offline FROM pos_ticket_events e
       LEFT JOIN pos_relayed_ops r ON r.account_id = e.account_id AND r.client_op_id = e.client_op_id WHERE e.client_op_id = $1`,
      [clientOpId],
    )).rows;

  /** Bir cihazdan (varsayılan kasa2 ve garson) açılıp ana kasa üzerinden aktarılmış adisyon; masa yoksa paket. */
  async function relayedTicket(table: string | null, origin: { id: string; key?: Buffer; membershipId?: string } = { id: '' }) {
    const originId = origin.id || kasa2.id;
    const id = randomUUID();
    const open = { clientOpId: randomUUID(), id, ...(table ? { tableId: s.tables[table], guestCount: 2 } : {}), offline: true, clientAt: now() };
    const r = await relay([op(origin.key ?? keyOf(originId), originId, origin.membershipId ?? s.waiter.membershipId, 'OPEN', id, open)]).expect(200);
    if (r.body.results[0].status !== 'ok') throw new Error('Adisyon açılamadı: ' + JSON.stringify(r.body.results[0]));
    return r.body.results[0].ticket as { id: string; version: number };
  }
  const addItem = (t: { id: string; version: number }, extra: Record<string, unknown> = {}): Body => ({ clientOpId: randomUUID(), version: t.version, type: 'ADD_ITEM', menuItemId: pide, offline: true, clientAt: now(), ...extra });

  beforeAll(async () => {
    k = await kitchenApp();
    s = await kitchenSetup(k.app, 'Merkezli Lokanta');
    pide = await s.item({ name: 'Pide', price: 12000 });
    const oven = await s.station('Fırın');
    ovenPrinter = await s.printer('Fırın yazıcısı', { connection: 'NETWORK', host: '10.0.0.9', stationId: oven });
    await s.admin().put('/pos/routes').send({ businessId: s.A.businessId, items: [{ menuItemId: pide, stationIds: [oven] }] }).expect(200);
    kasa2 = await s.kit.pairedTerminal(s.A, s.A.branchId, 'Kasa 2');
    // Ana kasa adayı: kasa uygulaması `hub` yeteneğini bildirir. Kasa 2 eski sürüm (yetenek yok).
    await hello(s.till.deviceToken, { hub: { addresses: ['192.168.1.20', '8.8.8.8'], port: 47820 } });
    await hello(kasa2.deviceToken, {});
    await hello(s.kdsT.deviceToken, { hub: { addresses: ['192.168.1.30'] } }, 'android');

    B = await signup(k.app, 'Başka Lokanta');
    await s.kit.api(B, B).put('/modules/POS').send({ enabled: true }).expect(200);
    foreign = await s.kit.pairedTerminal(B, B.branchId, 'Yabancı kasa');

    const branch = await s.admin().post('/branches').send({ businessId: s.A.businessId, name: 'Bornova' });
    if (branch.status === 201) {
      const paired = await s.admin().post('/pos/terminals').send({ branchId: branch.body.id, name: 'Bornova kasa' });
      if (paired.status === 201) otherBranchTill = await (async () => {
        const res = await s.kit.terminal('x').post('/pos/terminal/pair').send({ code: paired.body.pairingCode });
        return res.status === 200 ? { id: paired.body.terminal.id as string, deviceToken: res.body.deviceToken as string } : null;
      })();
    }
  });
  afterAll(async () => {
    await k?.db.end();
    await k?.app.close();
  });

  it('ana kasayı yalnız yetkili seçer; yalnız hub bildiren Windows kasa seçilebilir', async () => {
    const before = (await panel().expect(200)).body;
    expect(before.hub).toBeNull();
    const eligible = Object.fromEntries(before.candidates.map((c: any) => [c.name, c.eligible]));
    expect(eligible).toEqual({ Kasa: true, 'Kasa 2': false, 'Mutfak ekranı': false });

    await s.kit.api(s.waiter).put(`/pos/branches/${s.A.branchId}/hub`).send({ terminalId: s.till.id }).expect(403);
    await s.kit.api(B, B).put(`/pos/branches/${s.A.branchId}/hub`).send({ terminalId: s.till.id }).expect((r) => expect([403, 404]).toContain(r.status));
    expect((await setHub({ terminalId: kasa2.id }).expect(409)).body.code).toBe('POS_HUB_NOT_ELIGIBLE');
    expect((await setHub({ terminalId: s.kdsT.id }).expect(409)).body.code).toBe('POS_HUB_NOT_ELIGIBLE');
    expect((await setHub({ terminalId: foreign.id }).expect(404)).body.code).toBe('POS_HUB_TERMINAL_NOT_FOUND');
    await setHub({ terminalId: 'yok' }).expect(400);

    const set = (await setHub({ terminalId: s.till.id }).expect(200)).body;
    expect(set.hub).toMatchObject({ terminalId: s.till.id, name: 'Kasa', epoch: 1, port: 47820 });
    expect(Object.keys(set.hub).sort()).toEqual(['addresses', 'epoch', 'name', 'port', 'reportedAt', 'rotatedAt', 'terminalId']);
    const row = (await k.db.query(`SELECT secret, epoch FROM pos_branch_hubs WHERE branch_id = $1`, [s.A.branchId])).rows[0];
    expect(row.epoch).toBe(1);
    expect(row.secret).toMatch(/^p1\./);
    const audits = (await k.db.query(`SELECT meta FROM audit_logs WHERE account_id = $1 AND action = 'pos.hub_set'`, [s.A.accountId])).rows;
    expect(audits.map((a) => a.meta.terminalId)).toContain(s.till.id);
  });

  it('şube sırrı yalnız ana kasaya gider; öteki cihazlar yalnız kendi anahtarını alır', async () => {
    const mine = (await hubT().get('/pos/hub').expect(200)).body.hub;
    expect(mine).toMatchObject({ role: 'hub', terminalId: s.till.id, epoch: 1, port: 47820 });
    expect(mine.secret).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(mine.deviceKey).toBeUndefined();
    hubSecret = Buffer.from(mine.secret, 'base64url');
    const sealed = (await k.db.query(`SELECT secret FROM pos_branch_hubs WHERE branch_id = $1`, [s.A.branchId])).rows[0].secret;
    expect(sealed).not.toContain(mine.secret);

    for (const [t, id] of [[k2(), kasa2.id], [s.K(), s.kdsT.id]] as const) {
      const res = await t.get('/pos/hub').expect(200);
      expect(res.body.hub).toMatchObject({ role: 'client', terminalId: s.till.id, name: 'Kasa', epoch: 1 });
      expect(res.body.hub.secret).toBeUndefined();
      expect(res.body.hub.deviceKey).toBe(keyOf(id).toString('base64url'));
      expect(JSON.stringify(res.body)).not.toContain(mine.secret);
    }
    // Cihaz anahtarından sır ya da başka cihazın anahtarı çıkmaz: iki anahtar farklı.
    expect(keyOf(kasa2.id).equals(keyOf(s.kdsT.id))).toBe(false);

    const hellos = [await hello(kasa2.deviceToken, {}), await hello(s.till.deviceToken, { hub: { addresses: ['192.168.1.20'], port: 47820 } })];
    const panelBody = (await panel().expect(200)).body;
    for (const r of [...hellos.map((h) => h.body), panelBody]) {
      const text = JSON.stringify(r);
      expect(text).not.toContain(mine.secret);
      expect(text).not.toMatch(/"(secret|prevSecret|deviceKey)"/);
    }
    expect(hellos[1].body.hub).toEqual({ isHub: true, epoch: 1 });
    expect(hellos[0].body.hub).toEqual({ isHub: false, epoch: null });
    await s.kit.terminal('ipt_sahte').get('/pos/hub').expect(401);
  });

  it('ana kasanın yerel adresi şubenin cihazlarına dağıtılır; başka şube ve hesap göremez', async () => {
    await hello(s.till.deviceToken, { hub: { addresses: ['192.168.1.20', '8.8.8.8', '10.0.0.4'], port: 47821, epoch: 1 } });
    // Ana kasa olmayan cihaz adres bildiremez.
    await hello(s.kdsT.deviceToken, { hub: { addresses: ['192.168.1.99'], port: 50000 } }, 'android');
    const seen = (await k2().get('/pos/hub').expect(200)).body.hub;
    expect(seen.addresses).toEqual(['192.168.1.20', '10.0.0.4']);
    expect(seen.port).toBe(47821);
    expect((await panel().expect(200)).body.hub.addresses).toEqual(['192.168.1.20', '10.0.0.4']);

    expect((await s.kit.terminal(foreign.deviceToken).get('/pos/hub').expect(200)).body).toEqual({ hub: null });
    if (otherBranchTill) expect((await s.kit.terminal(otherBranchTill.deviceToken).get('/pos/hub').expect(200)).body).toEqual({ hub: null });
  });

  it('aktarım: işlem asıl cihaz ve personel adına kaydedilir, mutfak fişi kasada basıldı olarak yazılır', async () => {
    let t = await relayedTicket('M1');
    const add = addItem(t);
    let r = await relay([op(keyOf(kasa2.id), kasa2.id, s.waiter.membershipId, 'COMMAND', t.id, add)]).expect(200);
    expect(r.body.results[0]).toMatchObject({ status: 'ok' });
    t = r.body.results[0].ticket;
    const lineId = r.body.results[0].addedLineIds[0] as string;

    // Cihaz kalemi tmp-… kimliğiyle imzaladı; ana kasa sunucunun verdiği kimlikle gönderir.
    const tmp = `tmp-${add.clientOpId}`;
    const noteSigned: Body = { clientOpId: randomUUID(), version: t.version, type: 'SET_NOTE', lineId: tmp, note: 'Acısız', offline: true, clientAt: now() };
    r = await relay([op(keyOf(kasa2.id), kasa2.id, s.waiter.membershipId, 'COMMAND', t.id, noteSigned, { sent: { ...noteSigned, lineId }, lines: [{ tmp, id: lineId }] })]).expect(200);
    expect(r.body.results[0]).toMatchObject({ status: 'ok' });
    t = r.body.results[0].ticket;

    const send: Body = { clientOpId: randomUUID(), version: t.version, type: 'SEND', offline: true, clientAt: now() };
    // `localPrinted` ana kasanın bastığı fiştir; cihazın imzasına girmez.
    r = await relay([op(keyOf(kasa2.id), kasa2.id, s.waiter.membershipId, 'COMMAND', t.id, send, { sent: { ...send, localPrinted: [`${ovenPrinter}:KITCHEN:1000`] } })]).expect(200);
    expect(r.body.results[0]).toMatchObject({ status: 'ok' });

    for (const id of [add.clientOpId, noteSigned.clientOpId, send.clientOpId]) {
      expect(await events(id)).toEqual([{ terminal_id: kasa2.id, membership_id: s.waiter.membershipId, relay_terminal_id: s.till.id, offline: true }]);
    }
    expect((await printJobs(k.db, t.id)).map((j) => [j.kind, j.printer, j.status])).toEqual([['KITCHEN', 'Fırın yazıcısı', 'PRINTED']]);
    const head = (await k.db.query(`SELECT terminal_id FROM pos_tickets WHERE id = $1`, [t.id])).rows[0];
    expect(head.terminal_id).toBe(kasa2.id);
  });

  it('sahte imza: ana kasa başka cihaz adına işlem uyduramaz, değiştirilmiş gövde reddedilir', async () => {
    const t = await relayedTicket('M2');
    const forged = addItem(t);
    const asHub = op(keyOf(s.till.id), kasa2.id, s.waiter.membershipId, 'COMMAND', t.id, forged);
    const random = op(Buffer.alloc(32, 9), kasa2.id, s.waiter.membershipId, 'COMMAND', t.id, addItem(t));
    const changed = addItem(t, { quantity: 1 });
    const tampered = op(keyOf(kasa2.id), kasa2.id, s.waiter.membershipId, 'COMMAND', t.id, changed, { sent: { ...changed, quantity: 5 } });
    const otherStaff = addItem(t);
    const swapped = op(keyOf(kasa2.id), kasa2.id, s.waiter.membershipId, 'COMMAND', t.id, otherStaff);
    swapped.origin.membershipId = s.manager.membershipId;
    for (const bad of [asHub, random, tampered, swapped]) {
      const r = await relay([bad]).expect(200);
      expect(r.body.results[0]).toMatchObject({ status: 'error', error: { status: 403, code: 'HUB_SIG_INVALID' } });
      expect(await events((bad.body as Body).clientOpId)).toEqual([]);
    }
    // Geçici kalem başka adisyonun eklemesine bağlanamaz.
    const other = await relayedTicket('M3');
    const add = addItem(other);
    const added = (await relay([op(keyOf(kasa2.id), kasa2.id, s.waiter.membershipId, 'COMMAND', other.id, add)]).expect(200)).body.results[0];
    const tmp = `tmp-${randomUUID()}`;
    const note: Body = { clientOpId: randomUUID(), version: added.ticket.version, type: 'SET_NOTE', lineId: tmp, note: 'x', offline: true };
    const r = await relay([op(keyOf(kasa2.id), kasa2.id, s.waiter.membershipId, 'COMMAND', other.id, note, { sent: { ...note, lineId: added.addedLineIds[0] }, lines: [{ tmp, id: added.addedLineIds[0] }] })]).expect(200);
    expect(r.body.results[0].error.code).toBe('HUB_SIG_INVALID');
    // Kökensiz işlem ve yalnız çevrimiçi komut aktarılmaz.
    const bare = await relay([{ kind: 'COMMAND', ticketId: t.id, body: addItem(t) }]).expect(200);
    expect(bare.body.results[0].error.code).toBe('HUB_ORIGIN_REQUIRED');
    const pay: Body = { clientOpId: randomUUID(), version: t.version, type: 'PAY', amount: 100, offline: true };
    const paid = await relay([op(keyOf(kasa2.id), kasa2.id, s.waiter.membershipId, 'COMMAND', t.id, pay)]).expect(200);
    expect(paid.body.results[0].error).toMatchObject({ status: 422, code: 'HUB_ONLINE_ONLY' });
  });

  it('başka şubenin ya da hesabın cihazı adına işlem kabul edilmez', async () => {
    const t = await relayedTicket('M4');
    const origins = [foreign.id, ...(otherBranchTill ? [otherBranchTill.id] : [])];
    for (const id of origins) {
      const body = addItem(t);
      const r = await relay([op(keyOf(id), id, s.waiter.membershipId, 'COMMAND', t.id, body)]).expect(200);
      expect(r.body.results[0].error).toMatchObject({ status: 403, code: 'HUB_ORIGIN_FOREIGN' });
      expect(await events(body.clientOpId)).toEqual([]);
    }
    // Başka hesabın terminali aktarım ucunu çağıramaz.
    expect((await relay([op(keyOf(kasa2.id), kasa2.id, s.waiter.membershipId, 'COMMAND', t.id, addItem(t))], foreign.deviceToken).expect(403)).body.code).toBe('HUB_NOT_HUB');
  });

  it('aynı işlem iki yoldan gelirse tek kayıt olur, ikincisi ilk sonucu alır', async () => {
    const sW2 = await s.kit.login(kasa2.deviceToken, s.waiter.membershipId, '1357');
    const direct = s.kit.terminal(kasa2.deviceToken, sW2);
    const t = await relayedTicket('M5');

    // Önce doğrudan, sonra ana kasa üzerinden.
    const a = addItem(t);
    const first = await direct.post('/pos/replay').send({ ops: [{ kind: 'COMMAND', ticketId: t.id, body: a }] }).expect(200);
    expect(first.body.results[0].status).toBe('ok');
    const second = await relay([op(keyOf(kasa2.id), kasa2.id, s.waiter.membershipId, 'COMMAND', t.id, a)]).expect(200);
    expect(second.body.results[0]).toMatchObject({ status: 'duplicate', ticket: { id: t.id, version: first.body.results[0].ticket.version } });
    expect(await events(a.clientOpId)).toEqual([{ terminal_id: kasa2.id, membership_id: s.waiter.membershipId, relay_terminal_id: null, offline: true }]);

    // Önce ana kasa üzerinden, sonra doğrudan.
    const b = addItem(first.body.results[0].ticket);
    const viaHub = await relay([op(keyOf(kasa2.id), kasa2.id, s.waiter.membershipId, 'COMMAND', t.id, b)]).expect(200);
    expect(viaHub.body.results[0].status).toBe('ok');
    const again = await direct.post('/pos/replay').send({ ops: [{ kind: 'COMMAND', ticketId: t.id, body: b }] }).expect(200);
    expect(again.body.results[0]).toMatchObject({ status: 'duplicate', ticket: { id: t.id, version: viaHub.body.results[0].ticket.version } });
    expect(await events(b.clientOpId)).toEqual([{ terminal_id: kasa2.id, membership_id: s.waiter.membershipId, relay_terminal_id: s.till.id, offline: true }]);
    // İki ekleme, iki adet (aynı ürün tek kalemde birleşir); hiçbiri iki kez uygulanmadı.
    const qty = (await k.db.query(`SELECT coalesce(sum(quantity), 0)::float AS n FROM pos_ticket_lines WHERE ticket_id = $1 AND parent_line_id IS NULL`, [t.id])).rows[0].n;
    expect(qty).toBe(2);

    // Doğrudan uç kökenli işlemi kabul etmez.
    const c = addItem(again.body.results[0].ticket);
    const withOrigin = await direct.post('/pos/replay').send({ ops: [op(keyOf(kasa2.id), kasa2.id, s.waiter.membershipId, 'COMMAND', t.id, c)] }).expect(200);
    expect(withOrigin.body.results[0].error).toMatchObject({ status: 400, code: 'HUB_ORIGIN_NOT_ALLOWED' });
    expect(await events(c.clientOpId)).toEqual([]);
  });

  it('ana kasa olmayan terminal aktarım ucunu çağıramaz', async () => {
    const t = await relayedTicket('M6');
    const body = addItem(t);
    const signed = op(keyOf(kasa2.id), kasa2.id, s.waiter.membershipId, 'COMMAND', t.id, body);
    expect((await relay([signed], kasa2.deviceToken).expect(403)).body.code).toBe('HUB_NOT_HUB');
    expect((await relay([signed], s.kdsT.deviceToken).expect(403)).body.code).toBe('HUB_NOT_HUB');
    await s.kit.terminal('ipt_sahte').post('/pos/hub/replay').send({ ops: [signed] }).expect(401);
    expect(await events(body.clientOpId)).toEqual([]);
  });

  it('yetkisi alınmış personelin işlemi reddedilir; kaldırılmış terminalin işlemi alınır ve işaretlenir', async () => {
    const veli = await s.kit.invite('Personel', [{ branchId: s.A.branchId }], 'Veli Garson');
    await s.admin().put(`/pos/staff/${veli.membershipId}/pin`).send({ pin: '2468' }).expect(200);
    const t = await relayedTicket('M7', { id: kasa2.id, membershipId: veli.membershipId });
    const ok = addItem(t);
    expect((await relay([op(keyOf(kasa2.id), kasa2.id, veli.membershipId, 'COMMAND', t.id, ok)]).expect(200)).body.results[0].status).toBe('ok');
    await s.admin().delete(`/pos/staff/${veli.membershipId}/pin`).expect(200);
    const late = addItem(t);
    const r = await relay([op(keyOf(kasa2.id), kasa2.id, veli.membershipId, 'COMMAND', t.id, late)]).expect(200);
    expect(r.body.results[0].error).toMatchObject({ status: 403, code: 'HUB_STAFF_NOT_ALLOWED' });
    expect(await events(late.clientOpId)).toEqual([]);

    // Kesikte satış yapmış, sonra panelden kaldırılmış kasa: işlem kaybolmaz, denetim kaydında işaretlenir.
    const kasa3 = await s.kit.pairedTerminal(s.A, s.A.branchId, 'Kasa 3');
    const before = (await hubT().get('/pos/hub').expect(200)).body.hub.epoch as number;
    const k3 = keyOf(kasa3.id, Buffer.from((await hubT().get('/pos/hub').expect(200)).body.hub.secret, 'base64url'));
    await s.admin().delete(`/pos/terminals/${kasa3.id}`).expect(200);
    const fresh = await relayedTicket('M8', { id: kasa3.id, key: k3 });
    const sold = addItem(fresh);
    const res = await relay([op(k3, kasa3.id, s.waiter.membershipId, 'COMMAND', fresh.id, sold)]).expect(200);
    expect(res.body.results[0].status).toBe('ok');
    expect(await events(sold.clientOpId)).toEqual([{ terminal_id: kasa3.id, membership_id: s.waiter.membershipId, relay_terminal_id: s.till.id, offline: true }]);
    const flagged = (await k.db.query(`SELECT meta FROM audit_logs WHERE account_id = $1 AND action = 'pos.hub_relay_flagged'`, [s.A.accountId])).rows.map((x) => x.meta);
    expect(flagged).toContainEqual(expect.objectContaining({ clientOpId: sold.clientOpId, revokedTerminal: true, previousEpoch: true }));
    // Terminal kaldırılınca sır kendiliğinden yenilendi.
    const after = (await hubT().get('/pos/hub').expect(200)).body.hub;
    expect(after.epoch).toBe(before + 1);
    hubSecret = Buffer.from(after.secret, 'base64url');
  });

  it('sır yenilenince önceki dönemin anahtarı bir dönem daha geçerli, daha eskisi reddedilir', async () => {
    const t = await relayedTicket(null);
    const keyE0 = keyOf(kasa2.id);
    const epoch0 = (await hubT().get('/pos/hub').expect(200)).body.hub.epoch as number;
    expect((await setHub({ terminalId: s.till.id }).expect(200)).body.hub.epoch).toBe(epoch0 + 1);
    const fresh = (await k2().get('/pos/hub').expect(200)).body.hub;
    expect(fresh.deviceKey).not.toBe(keyE0.toString('base64url'));
    const rotated = (await k.db.query(`SELECT count(*)::int AS n FROM audit_logs WHERE account_id = $1 AND action = 'pos.hub_rotated'`, [s.A.accountId])).rows[0].n;
    expect(rotated).toBeGreaterThan(0);

    const prev = addItem(t);
    const r1 = await relay([op(keyE0, kasa2.id, s.waiter.membershipId, 'COMMAND', t.id, prev)]).expect(200);
    expect(r1.body.results[0].status).toBe('ok');

    await setHub({ terminalId: s.till.id }).expect(200);
    const stale = addItem(r1.body.results[0].ticket);
    const r2 = await relay([op(keyE0, kasa2.id, s.waiter.membershipId, 'COMMAND', t.id, stale)]).expect(200);
    expect(r2.body.results[0].error).toMatchObject({ status: 403, code: 'HUB_SIG_INVALID' });
    expect(await events(stale.clientOpId)).toEqual([]);
    const current = Buffer.from((await k2().get('/pos/hub').expect(200)).body.hub.deviceKey, 'base64url');
    const r3 = await relay([op(current, kasa2.id, s.waiter.membershipId, 'COMMAND', t.id, stale)]).expect(200);
    expect(r3.body.results[0].status).toBe('ok');
  });

  it('ana kasa değişirken eski ana kasanın kuyruğu boş olmalı; kapatılınca kimse sır almaz', async () => {
    await s.M().post('/pos/terminal/queue-status').send({ pending: 3, payments: 0, paymentTotal: 0, oldestAt: now() }).expect(200);
    await hello(kasa2.deviceToken, { hub: { addresses: ['192.168.1.21'] } });
    expect((await setHub({ terminalId: kasa2.id }).expect(409)).body).toMatchObject({ code: 'POS_HUB_QUEUE_NOT_EMPTY', pending: 3 });
    const moved = (await setHub({ terminalId: kasa2.id, force: true }).expect(200)).body.hub;
    expect(moved).toMatchObject({ terminalId: kasa2.id, addresses: [] });
    expect((await hubT().get('/pos/hub').expect(200)).body.hub).toMatchObject({ role: 'client', terminalId: kasa2.id });
    const t = await (async () => {
      const id = randomUUID();
      const open = { clientOpId: randomUUID(), id, offline: true };
      return relay([op(keyOf(s.till.id), s.till.id, s.waiter.membershipId, 'OPEN', id, open)]).expect(403);
    })();
    expect(t.body.code).toBe('HUB_NOT_HUB');

    expect((await setHub({ terminalId: null }).expect(200)).body.hub).toBeNull();
    for (const term of [hubT(), k2(), s.K()]) expect((await term.get('/pos/hub').expect(200)).body).toEqual({ hub: null });
    const row = (await k.db.query(`SELECT hub_terminal_id, secret, prev_secret FROM pos_branch_hubs WHERE branch_id = $1`, [s.A.branchId])).rows[0];
    expect(row).toEqual({ hub_terminal_id: null, secret: null, prev_secret: null });
  });
});

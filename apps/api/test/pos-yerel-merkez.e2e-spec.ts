/**
 * Yerel merkez, bulut tarafı (docs/pos-cevrimdisi.md §23.6, §23.9): ana kasa
 * seçimi ve yetki; taşıma sırrı, cihaz anahtarı ve işlem anahtarının (`opKey`)
 * dağıtımı, işlem sırrının (`opSecret`) hiçbir yanıtta ve kayıtta görünmemesi;
 * ana kasa adresinin (rendezvous) yalnız şubeye görünmesi; aktarım ucu: mutlu
 * yol (mutfak fişi kasada basıldı işaretiyle), ana kasanın başka cihaz adına
 * imza uyduramaması, kalemin başka eklemeye yönlendirilememesi, başka
 * şube/hesap cihazı, aynı işlemin iki yoldan gelmesi, ana kasa olmayan
 * terminal, personel kanıtı (cihazda PIN girişi), yetkisi alınmış personel,
 * kaldırılmış terminal, 5 dönem penceresi, ana kasa değişince eskisinin
 * aktarımı; köprü tanışması yerel merkez notu hata verse de çalışır.
 *
 * (`pos-hub.e2e-spec.ts` adı kasa bağlantı merkezinin testine ait.)
 */
import { Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import request from 'supertest';

import { openConnectionSecret } from '../src/pos-hub/secret';
import { PosHubService } from '../src/pos/hub.service';
import { deviceKey, opKey, signOp } from '../src/pos/hub.sign';
import { signup, SignedUp } from './helpers';
import { kitchenApp, kitchenSetup, printJobs } from './pos6-kit';

jest.setTimeout(180_000);

type Body = Record<string, unknown> & { clientOpId: string };
type Tkt = { id: string; version: number };

describe('Yerel merkez: bulut tarafı', () => {
  let k: Awaited<ReturnType<typeof kitchenApp>>;
  let s: Awaited<ReturnType<typeof kitchenSetup>>;
  let B: SignedUp;
  let kasa2: { id: string; deviceToken: string };
  let foreign: { id: string; deviceToken: string };
  let otherBranchTill: { id: string; deviceToken: string } | null = null;
  let pide: string;
  let ayran: string;
  let ovenPrinter: string;
  /** Ana kasanın bildiği taşıma sırrı. */
  let hubSecret: Buffer;
  /** Kasa 2'nin kendi işlem anahtarı (yalnız Kasa 2'ye verilir). */
  let k2Key: Buffer;

  const hubT = () => s.kit.terminal(s.till.deviceToken);
  const k2 = () => s.kit.terminal(kasa2.deviceToken);
  const hello = (token: string, capabilities: Record<string, unknown>, platform = 'windows kasa') =>
    s.kit.terminal(token).post('/pos/bridge/hello').send({ version: '1.0.0', platform, capabilities }).expect(200);
  const panel = () => s.admin().get(`/pos/branches/${s.A.branchId}/hub`);
  const setHub = (body: Record<string, unknown>) => s.admin().put(`/pos/branches/${s.A.branchId}/hub`).send(body);
  const now = () => new Date().toISOString();
  const b64 = (x: string) => Buffer.from(x, 'base64url');

  /** Terminalin `GET /pos/hub` ile aldığı kendi işlem anahtarı ve dönem. */
  async function myOpKey(token: string) {
    const hub = (await s.kit.terminal(token).get('/pos/hub').expect(200)).body.hub;
    return { key: b64(hub.opKey), epoch: hub.epoch as number };
  }

  /** Cihazın imzaladığı aktarım işlemi. `sent` verilirse ana kasa gövdeyi değiştirmiş gibi gönderilir. */
  function op(key: Buffer, originId: string, membershipId: string, kind: 'OPEN' | 'COMMAND', ticketId: string, body: Body, extra: { sent?: Body; lines?: { tmp: string; id: string }[]; epoch?: number; hubAt?: number; hubEpoch?: number } = {}) {
    const sig = signOp(key, { opId: body.clientOpId, ticketId, kind, membershipId, body });
    return {
      kind,
      ...(kind === 'COMMAND' ? { ticketId } : {}),
      body: extra.sent ?? body,
      origin: {
        terminalId: originId, membershipId, staffName: 'Ali Garson', deviceTime: now(), sig,
        ...(extra.lines ? { lines: extra.lines } : {}),
        ...(extra.epoch !== undefined ? { epoch: extra.epoch } : {}),
        ...(extra.hubAt !== undefined ? { hubAt: extra.hubAt } : {}),
        ...(extra.hubEpoch !== undefined ? { hubEpoch: extra.hubEpoch } : {}),
      },
    };
  }
  const relay = (ops: unknown[], token = s.till.deviceToken) => s.kit.terminal(token).post('/pos/hub/replay').send({ ops });
  const events = async (clientOpId: string) =>
    (await k.db.query(
      `SELECT e.terminal_id, e.membership_id, r.relay_terminal_id, e.offline FROM pos_ticket_events e
       LEFT JOIN pos_relayed_ops r ON r.account_id = e.account_id AND r.client_op_id = e.client_op_id WHERE e.client_op_id = $1`,
      [clientOpId],
    )).rows;
  const viaHub = (originId = kasa2.id, membershipId = s.waiter.membershipId, relayId = s.till.id) => [{ terminal_id: originId, membership_id: membershipId, relay_terminal_id: relayId, offline: true }];

  /** Bir cihazdan (varsayılan Kasa 2 ve garson) açılıp ana kasa üzerinden aktarılmış adisyon; masa yoksa paket. */
  async function relayedTicket(table: string | null, origin: { id?: string; key?: Buffer; membershipId?: string; clientAt?: string } = {}): Promise<Tkt> {
    const originId = origin.id ?? kasa2.id;
    const id = randomUUID();
    const open = { clientOpId: randomUUID(), id, ...(table ? { tableId: s.tables[table], guestCount: 2 } : {}), offline: true, clientAt: origin.clientAt ?? now() };
    const r = await relay([op(origin.key ?? k2Key, originId, origin.membershipId ?? s.waiter.membershipId, 'OPEN', id, open)]).expect(200);
    if (r.body.results[0].status !== 'ok') throw new Error('Adisyon açılamadı: ' + JSON.stringify(r.body.results[0]));
    return r.body.results[0].ticket as Tkt;
  }
  const addItem = (t: Tkt, extra: Record<string, unknown> = {}): Body => ({ clientOpId: randomUUID(), version: t.version, type: 'ADD_ITEM', menuItemId: pide, offline: true, clientAt: now(), ...extra });
  /** Kasa 2 ve garson adına imzalı tek komut. */
  const cmd = (t: Tkt, body: Body, extra: Parameters<typeof op>[6] = {}, key = k2Key) => op(key, kasa2.id, s.waiter.membershipId, 'COMMAND', t.id, body, extra);

  beforeAll(async () => {
    k = await kitchenApp();
    s = await kitchenSetup(k.app, 'Merkezli Lokanta');
    pide = await s.item({ name: 'Pide', price: 12000 });
    ayran = await s.item({ name: 'Ayran', price: 3000 });
    const oven = await s.station('Fırın');
    ovenPrinter = await s.printer('Fırın yazıcısı', { connection: 'NETWORK', host: '10.0.0.9', stationId: oven });
    await s.admin().put('/pos/routes').send({ businessId: s.A.businessId, items: [{ menuItemId: pide, stationIds: [oven] }] }).expect(200);
    kasa2 = await s.kit.pairedTerminal(s.A, s.A.branchId, 'Kasa 2');
    // Personel kanıtı: garson Kasa 2'de internet varken PIN ile girmiş.
    await s.kit.login(kasa2.deviceToken, s.waiter.membershipId, '1357');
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
    const row = (await k.db.query(`SELECT keys, epoch FROM pos_branch_hubs WHERE branch_id = $1`, [s.A.branchId])).rows[0];
    expect(row.epoch).toBe(1);
    expect(row.keys).toHaveLength(1);
    expect(row.keys[0]).toMatchObject({ e: 1, s: expect.stringMatching(/^p1\./), o: expect.stringMatching(/^p1\./) });
    const audits = (await k.db.query(`SELECT meta FROM audit_logs WHERE account_id = $1 AND action = 'pos.hub_set'`, [s.A.accountId])).rows;
    expect(audits.map((a) => a.meta.terminalId)).toContain(s.till.id);
  });

  it('taşıma sırrı yalnız ana kasaya gider; her cihaz yalnız kendi taşıma ve işlem anahtarını alır', async () => {
    const mine = (await hubT().get('/pos/hub').expect(200)).body.hub;
    expect(mine).toMatchObject({ role: 'hub', terminalId: s.till.id, epoch: 1, port: 47820, prev: null });
    expect(Object.keys(mine).sort()).toEqual(['addresses', 'epoch', 'name', 'opKey', 'port', 'prev', 'role', 'secret', 'terminalId', 'terminals']);
    // Ana kasa yerel ağda yalnız şubenin eşli, kaldırılmamış terminallerini kabul eder; başka şubeninki yok.
    expect(mine.terminals).toEqual(expect.arrayContaining([s.till.id, kasa2.id, s.kdsT.id].map((x) => x.toLowerCase())));
    expect(mine.terminals).not.toContain(foreign.id.toLowerCase());
    expect(mine.secret).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(mine.opKey).toMatch(/^[A-Za-z0-9_-]{43}$/);
    hubSecret = b64(mine.secret);

    for (const [t, id] of [[k2(), kasa2.id], [s.K(), s.kdsT.id]] as const) {
      const res = await t.get('/pos/hub').expect(200);
      const hub = res.body.hub;
      expect(hub).toMatchObject({ role: 'client', terminalId: s.till.id, name: 'Kasa', epoch: 1, prev: null });
      expect(Object.keys(hub).sort()).toEqual(['addresses', 'deviceKey', 'epoch', 'name', 'opKey', 'port', 'prev', 'role', 'terminalId']);
      expect(hub.deviceKey).toBe(deviceKey(hubSecret, id).toString('base64url'));
      // İşlem anahtarı taşıma sırrından türetilemez.
      expect(hub.opKey).not.toBe(hub.deviceKey);
      expect(hub.opKey).not.toBe(opKey(hubSecret, id).toString('base64url'));
      expect(hub.opKey).not.toBe(mine.opKey);
      expect(JSON.stringify(res.body)).not.toContain(mine.secret);
    }
    k2Key = (await myOpKey(kasa2.deviceToken)).key;

    const hellos = [await hello(kasa2.deviceToken, {}), await hello(s.till.deviceToken, { hub: { addresses: ['192.168.1.20'], port: 47820 } })];
    const panelBody = (await panel().expect(200)).body;
    for (const r of [...hellos.map((h) => h.body), panelBody]) {
      const text = JSON.stringify(r);
      expect(text).not.toContain(mine.secret);
      expect(text).not.toContain(mine.opKey);
      expect(text).not.toMatch(/"(secret|prevSecret|deviceKey|opKey|opSecret|keys)"/);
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
    let r = await relay([cmd(t, add)]).expect(200);
    expect(r.body.results[0]).toMatchObject({ status: 'ok' });
    t = r.body.results[0].ticket;
    const lineId = r.body.results[0].addedLineIds[0] as string;

    // Cihaz kalemi tmp-… kimliğiyle imzaladı; ana kasa sunucunun verdiği kimlikle gönderir.
    const tmp = `tmp-${add.clientOpId}`;
    const noteSigned: Body = { clientOpId: randomUUID(), version: t.version, type: 'SET_NOTE', lineId: tmp, note: 'Acısız', offline: true, clientAt: now() };
    r = await relay([cmd(t, noteSigned, { sent: { ...noteSigned, lineId }, lines: [{ tmp, id: lineId }], epoch: 1 })]).expect(200);
    expect(r.body.results[0]).toMatchObject({ status: 'ok' });
    t = r.body.results[0].ticket;

    const send: Body = { clientOpId: randomUUID(), version: t.version, type: 'SEND', offline: true, clientAt: now() };
    // `localPrinted` ana kasanın bastığı fiştir; cihazın imzasına girmez.
    r = await relay([cmd(t, send, { sent: { ...send, localPrinted: [`${ovenPrinter}:KITCHEN:1000`] } })]).expect(200);
    expect(r.body.results[0]).toMatchObject({ status: 'ok' });

    for (const id of [add.clientOpId, noteSigned.clientOpId, send.clientOpId]) expect(await events(id)).toEqual(viaHub());
    expect((await printJobs(k.db, t.id)).map((j) => [j.kind, j.printer, j.status])).toEqual([['KITCHEN', 'Fırın yazıcısı', 'PRINTED']]);
    const head = (await k.db.query(`SELECT terminal_id FROM pos_tickets WHERE id = $1`, [t.id])).rows[0];
    expect(head.terminal_id).toBe(kasa2.id);
  });

  it('ana kasa kendi bildiği sırla başka cihaz adına işlem uyduramaz; değiştirilmiş gövde reddedilir', async () => {
    const t = await relayedTicket('M2');
    const hubOwn = (await myOpKey(s.till.deviceToken)).key;
    // Ana kasanın elindeki her şey: taşıma sırrı, ondan türettiği cihaz anahtarı, kendi işlem anahtarı.
    const forgedKeys = [deviceKey(hubSecret, kasa2.id), opKey(hubSecret, kasa2.id), hubOwn, hubSecret];
    const forged = forgedKeys.map((key) => cmd(t, addItem(t), {}, key));
    const random = cmd(t, addItem(t), {}, Buffer.alloc(32, 9));
    const changed = addItem(t, { quantity: 1 });
    const tampered = cmd(t, changed, { sent: { ...changed, quantity: 5 } });
    const swapped = cmd(t, addItem(t));
    swapped.origin.membershipId = s.manager.membershipId;
    for (const bad of [...forged, random, tampered, swapped]) {
      const r = await relay([bad]).expect(200);
      expect(r.body.results[0]).toMatchObject({ status: 'error', error: { status: 403, code: 'HUB_SIG_INVALID' } });
      expect(await events((bad.body as Body).clientOpId)).toEqual([]);
    }
    // Geçici kalem başka adisyonun eklemesine bağlanamaz.
    const other = await relayedTicket('M3');
    const add = addItem(other);
    const added = (await relay([cmd(other, add)]).expect(200)).body.results[0];
    const tmp = `tmp-${randomUUID()}`;
    const note: Body = { clientOpId: randomUUID(), version: added.ticket.version, type: 'SET_NOTE', lineId: tmp, note: 'x', offline: true };
    const r = await relay([cmd(other, note, { sent: { ...note, lineId: added.addedLineIds[0] }, lines: [{ tmp, id: added.addedLineIds[0] }] })]).expect(200);
    expect(r.body.results[0].error.code).toBe('HUB_SIG_INVALID');
    // Kökensiz işlem ve yalnız çevrimiçi komut ("sonra eşle" kart ödemesi; nakit §24'te geçer) aktarılmaz.
    const bare = await relay([{ kind: 'COMMAND', ticketId: t.id, body: addItem(t) }]).expect(200);
    expect(bare.body.results[0].error.code).toBe('HUB_ORIGIN_REQUIRED');
    const pay: Body = { clientOpId: randomUUID(), version: t.version, type: 'PAY', amount: 100, offline: true, matchLater: true };
    const paid = await relay([cmd(t, pay)]).expect(200);
    expect(paid.body.results[0].error).toMatchObject({ status: 422, code: 'HUB_ONLINE_ONLY' });
  });

  it('kalem, aynı adisyondaki başka bir eklemenin kalemine yönlendirilemez', async () => {
    let t = await relayedTicket('M9');
    const a = addItem(t);
    let r = (await relay([cmd(t, a)]).expect(200)).body.results[0];
    const lineA = r.addedLineIds[0] as string;
    const b = addItem(r.ticket, { menuItemId: ayran });
    r = (await relay([cmd(r.ticket, b)]).expect(200)).body.results[0];
    const lineB = r.addedLineIds[0] as string;
    expect(lineB).not.toBe(lineA);
    t = r.ticket;

    // Cihaz A eklemesinin kalemine not yazdı; ana kasa bunu B'nin kalemine yönlendirir.
    const tmpA = `tmp-${a.clientOpId}`;
    const note: Body = { clientOpId: randomUUID(), version: t.version, type: 'SET_NOTE', lineId: tmpA, note: 'Az pişmiş', offline: true };
    const moved = await relay([cmd(t, note, { sent: { ...note, lineId: lineB }, lines: [{ tmp: tmpA, id: lineB }] })]).expect(200);
    expect(moved.body.results[0].error).toMatchObject({ status: 403, code: 'HUB_SIG_INVALID' });
    expect(await events(note.clientOpId)).toEqual([]);
    // Eklemenin k'ıncı kalemi de denetlenir: B eklemesinin tek kalemi var, k = 0.
    const tmpB1 = `tmp-${b.clientOpId}-0`;
    const note2: Body = { clientOpId: randomUUID(), version: t.version, type: 'SET_NOTE', lineId: tmpB1, note: 'Soğuk', offline: true };
    const wrongK = await relay([cmd(t, note2, { sent: { ...note2, lineId: lineA }, lines: [{ tmp: tmpB1, id: lineA }] })]).expect(200);
    expect(wrongK.body.results[0].error.code).toBe('HUB_SIG_INVALID');
    // Doğru eşleme geçer.
    const ok = await relay([cmd(t, note, { sent: { ...note, lineId: lineA }, lines: [{ tmp: tmpA, id: lineA }] })]).expect(200);
    expect(ok.body.results[0].status).toBe('ok');
  });

  it('başka şubenin ya da hesabın cihazı adına işlem kabul edilmez', async () => {
    const t = await relayedTicket('M4');
    const origins = [foreign.id, ...(otherBranchTill ? [otherBranchTill.id] : [])];
    for (const id of origins) {
      const body = addItem(t);
      const r = await relay([op(k2Key, id, s.waiter.membershipId, 'COMMAND', t.id, body)]).expect(200);
      expect(r.body.results[0].error).toMatchObject({ status: 403, code: 'HUB_ORIGIN_FOREIGN' });
      expect(await events(body.clientOpId)).toEqual([]);
    }
    // Başka hesabın terminali aktarım ucunu çağıramaz.
    expect((await relay([cmd(t, addItem(t))], foreign.deviceToken).expect(403)).body.code).toBe('HUB_NOT_HUB');
  });

  it('aynı işlem iki yoldan gelirse tek kayıt olur, ikincisi ilk sonucu alır', async () => {
    const sW2 = await s.kit.login(kasa2.deviceToken, s.waiter.membershipId, '1357');
    const direct = s.kit.terminal(kasa2.deviceToken, sW2);
    const t = await relayedTicket('M5');

    // Önce doğrudan, sonra ana kasa üzerinden: taşıyan ana kasa yazılmaz.
    const a = addItem(t);
    const first = await direct.post('/pos/replay').send({ ops: [{ kind: 'COMMAND', ticketId: t.id, body: a }] }).expect(200);
    expect(first.body.results[0].status).toBe('ok');
    const second = await relay([cmd(t, a)]).expect(200);
    expect(second.body.results[0]).toMatchObject({ status: 'duplicate', ticket: { id: t.id, version: first.body.results[0].ticket.version } });
    expect(await events(a.clientOpId)).toEqual([{ terminal_id: kasa2.id, membership_id: s.waiter.membershipId, relay_terminal_id: null, offline: true }]);

    // Önce ana kasa üzerinden, sonra doğrudan: taşıyan ana kasa olayla aynı işlemde yazıldı.
    const b = addItem(first.body.results[0].ticket);
    const hubFirst = await relay([cmd(t, b)]).expect(200);
    expect(hubFirst.body.results[0].status).toBe('ok');
    const again = await direct.post('/pos/replay').send({ ops: [{ kind: 'COMMAND', ticketId: t.id, body: b }] }).expect(200);
    expect(again.body.results[0]).toMatchObject({ status: 'duplicate', ticket: { id: t.id, version: hubFirst.body.results[0].ticket.version } });
    expect(await events(b.clientOpId)).toEqual(viaHub());
    // Hangi yoldan gelirse gelsin kimlikler adisyonda, birer kez.
    expect(again.body.results[0].ticket.appliedOps.filter((op: string) => op === a.clientOpId || op === b.clientOpId)).toEqual([a.clientOpId, b.clientOpId]);
    // İki ekleme, iki adet (aynı ürün tek kalemde birleşir); hiçbiri iki kez uygulanmadı.
    const qty = (await k.db.query(`SELECT coalesce(sum(quantity), 0)::float AS n FROM pos_ticket_lines WHERE ticket_id = $1 AND parent_line_id IS NULL`, [t.id])).rows[0].n;
    expect(qty).toBe(2);

    // Doğrudan uç kökenli işlemi kabul etmez.
    const c = addItem(again.body.results[0].ticket);
    const withOrigin = await direct.post('/pos/replay').send({ ops: [cmd(t, c)] }).expect(200);
    expect(withOrigin.body.results[0].error).toMatchObject({ status: 400, code: 'HUB_ORIGIN_NOT_ALLOWED' });
    expect(await events(c.clientOpId)).toEqual([]);
  });

  it('mutfağa gönderim iki yoldan gelirse tek mutfak işi; ana kasanın yazdığı işaret (imzasız zarf) kabul edilir', async () => {
    const sW2 = await s.kit.login(kasa2.deviceToken, s.waiter.membershipId, '1357');
    const direct = s.kit.terminal(kasa2.deviceToken, sW2);
    for (const hubFirst of [true, false]) {
      let t = await relayedTicket(null);
      t = (await relay([cmd(t, addItem(t))]).expect(200)).body.results[0].ticket;
      // Cihaz işareti olmadan imzaladı; ana kasa fişi basıp işareti zarfa yazdı.
      const send: Body = { clientOpId: randomUUID(), version: t.version, type: 'SEND', offline: true, clientAt: now() };
      const marked: Body = { ...send, localPrinted: [`${ovenPrinter}:KITCHEN:1000`] };
      const viaHubPath = () => relay([cmd(t, send, { sent: marked })]).expect(200);
      const viaOwnQueue = (body: Body) => direct.post('/pos/replay').send({ ops: [{ kind: 'COMMAND', ticketId: t.id, body }] }).expect(200);
      if (hubFirst) {
        expect((await viaHubPath()).body.results[0].status).toBe('ok');
        // Asıl cihaz yanıtı almadan kendi kuyruğundan da gönderir (işaretsiz): yeniden uygulanmaz.
        expect((await viaOwnQueue(send)).body.results[0].status).toBe('duplicate');
        expect(await events(send.clientOpId)).toEqual(viaHub());
      } else {
        // Asıl cihaz ana kasanın yanıtındaki işareti kendi kaydına yazmış, önce o gönderdi.
        expect((await viaOwnQueue(marked)).body.results[0].status).toBe('ok');
        expect((await viaHubPath()).body.results[0].status).toBe('duplicate');
      }
      expect((await printJobs(k.db, t.id)).map((j) => [j.kind, j.printer, j.status])).toEqual([['KITCHEN', 'Fırın yazıcısı', 'PRINTED']]);
    }
  });

  it('kilit ekranı: ana kasa adisyonun yalnız kimliğini, sürümünü ve durumunu personelsiz okur; yalnız kendi şubesininkini', async () => {
    const heads = (ids: unknown, token = s.till.deviceToken) => s.kit.terminal(token).post('/pos/hub/tickets').send({ ids });
    let t = await relayedTicket(null);
    t = (await relay([cmd(t, addItem(t, { note: 'gizli not' }))]).expect(200)).body.results[0].ticket;
    const moved = await relayedTicket(null);
    const missing = randomUUID();

    // Personel oturumu yok: yalnız terminal anahtarı.
    const r = await heads([t.id, missing, t.id]).expect(200);
    expect(r.body).toEqual({ tickets: [{ id: t.id, version: t.version, status: 'OPEN' }] });
    expect(JSON.stringify(r.body)).not.toMatch(/gizli|Pide|total|lines|customer/);

    // Başka şubenin adisyonu yanıtta yok.
    const other = (await k.db.query(`SELECT id FROM branches WHERE account_id = $1 AND id <> $2 LIMIT 1`, [s.A.accountId, s.A.branchId])).rows[0]?.id;
    if (other) {
      await k.db.query(`UPDATE pos_tickets SET branch_id = $1 WHERE id = $2`, [other, moved.id]);
      expect((await heads([moved.id]).expect(200)).body).toEqual({ tickets: [] });
    }

    // Ana kasa olmayan terminal, başka hesap ve başka şube çağıramaz; sahte anahtar 401.
    for (const token of [kasa2.deviceToken, s.kdsT.deviceToken, foreign.deviceToken, ...(otherBranchTill ? [otherBranchTill.deviceToken] : [])]) {
      expect((await heads([t.id], token).expect(403)).body.code).toBe('HUB_NOT_HUB');
    }
    await s.kit.terminal('ipt_sahte').post('/pos/hub/tickets').send({ ids: [t.id] }).expect(401);

    // Biçim ve üst sınır.
    await heads([]).expect(400);
    await heads(['x']).expect(400);
    await heads(Array.from({ length: 101 }, () => randomUUID())).expect(400);
    expect((await heads(Array.from({ length: 100 }, () => randomUUID())).expect(200)).body).toEqual({ tickets: [] });
  });

  it('ana kasa olmayan terminal aktarım ucunu çağıramaz', async () => {
    const t = await relayedTicket('M6');
    const body = addItem(t);
    const signed = cmd(t, body);
    expect((await relay([signed], kasa2.deviceToken).expect(403)).body.code).toBe('HUB_NOT_HUB');
    expect((await relay([signed], s.kdsT.deviceToken).expect(403)).body.code).toBe('HUB_NOT_HUB');
    await s.kit.terminal('ipt_sahte').post('/pos/hub/replay').send({ ops: [signed] }).expect(401);
    expect(await events(body.clientOpId)).toEqual([]);
  });

  it('personel kanıtı: köken cihazda oturum eşiğinden sonra PIN girişi yoksa işlem reddedilir', async () => {
    const ayse = await s.kit.invite('Personel', [{ branchId: s.A.branchId }], 'Ayşe Garson');
    await s.admin().put(`/pos/staff/${ayse.membershipId}/pin`).send({ pin: '9753' }).expect(200);
    const t = await relayedTicket('M10');
    // Ayşe etkin ve satış yetkili ama Kasa 2'de hiç PIN ile girmedi: cihaz imzası tek başına yetmez.
    const first = addItem(t);
    const none = await relay([op(k2Key, kasa2.id, ayse.membershipId, 'COMMAND', t.id, first)]).expect(200);
    expect(none.body.results[0].error).toMatchObject({ status: 403, code: 'HUB_STAFF_NOT_ALLOWED' });
    expect(await events(first.clientOpId)).toEqual([]);
    // Başka cihazda girmiş olması da yetmez.
    await s.kit.login(s.till.deviceToken, ayse.membershipId, '9753');
    expect((await relay([op(k2Key, kasa2.id, ayse.membershipId, 'COMMAND', t.id, first)]).expect(200)).body.results[0].error.code).toBe('HUB_STAFF_NOT_ALLOWED');

    await s.kit.login(kasa2.deviceToken, ayse.membershipId, '9753');
    const mine = await relayedTicket(null, { membershipId: ayse.membershipId });
    const ok = await relay([op(k2Key, kasa2.id, ayse.membershipId, 'COMMAND', mine.id, addItem(mine))]).expect(200);
    expect(ok.body.results[0].error).toBeUndefined();
    expect(await events(ok.body.results[0].opId as string)).toEqual(viaHub(kasa2.id, ayse.membershipId));

    // Cihazda oturumlar kapatıldı (D1-13 eşiği): Ayşe'nin girişi eşikten önce kaldı, garsonunki eşikte.
    const sW = await s.kit.login(kasa2.deviceToken, s.waiter.membershipId, '1357');
    await request(k.app.getHttpServer()).delete('/pos/session').set('Authorization', `Bearer ${kasa2.deviceToken}`).set('X-Pos-Session', sW).expect(200);
    const late = addItem(ok.body.results[0].ticket);
    const after = await relay([op(k2Key, kasa2.id, ayse.membershipId, 'COMMAND', mine.id, late)]).expect(200);
    expect(after.body.results[0].error).toMatchObject({ status: 403, code: 'HUB_STAFF_NOT_ALLOWED' });
    expect(await events(late.clientOpId)).toEqual([]);
    expect((await relay([cmd(t, addItem(t))]).expect(200)).body.results[0].status).toBe('ok');
    // Yeniden giriş kanıtı tazeler.
    await s.kit.login(kasa2.deviceToken, ayse.membershipId, '9753');
    expect((await relay([op(k2Key, kasa2.id, ayse.membershipId, 'COMMAND', mine.id, late)]).expect(200)).body.results[0].status).toBe('ok');
  });

  it('yetkisi alınmış personelin işlemi reddedilir; kaldırılmış terminalin iptalden önceki işlemi alınır ve işaretlenir, sonrakiler reddedilir', async () => {
    const veli = await s.kit.invite('Personel', [{ branchId: s.A.branchId }], 'Veli Garson');
    await s.admin().put(`/pos/staff/${veli.membershipId}/pin`).send({ pin: '2468' }).expect(200);
    await s.kit.login(kasa2.deviceToken, veli.membershipId, '2468');
    const t = await relayedTicket('M7', { membershipId: veli.membershipId });
    const ok = addItem(t);
    expect((await relay([op(k2Key, kasa2.id, veli.membershipId, 'COMMAND', t.id, ok)]).expect(200)).body.results[0].status).toBe('ok');
    await s.admin().delete(`/pos/staff/${veli.membershipId}/pin`).expect(200);
    const late = addItem(t);
    const r = await relay([op(k2Key, kasa2.id, veli.membershipId, 'COMMAND', t.id, late)]).expect(200);
    expect(r.body.results[0].error).toMatchObject({ status: 403, code: 'HUB_STAFF_NOT_ALLOWED' });
    expect(await events(late.clientOpId)).toEqual([]);

    // Kesikte satış yapmış, sonra panelden kaldırılmış kasa: işlem kaybolmaz, denetim kaydında işaretlenir.
    const kasa3 = await s.kit.pairedTerminal(s.A, s.A.branchId, 'Kasa 3');
    await s.kit.login(kasa3.deviceToken, s.waiter.membershipId, '1357');
    const beforeHub = (await hubT().get('/pos/hub').expect(200)).body.hub;
    const before = beforeHub.epoch as number;
    expect(beforeHub.terminals).toEqual(expect.arrayContaining([kasa3.id.toLowerCase(), kasa2.id.toLowerCase(), s.till.id.toLowerCase()]));
    const k3 = (await myOpKey(kasa3.deviceToken)).key;
    const soldAt = new Date(Date.now() - 60_000);
    await s.admin().delete(`/pos/terminals/${kasa3.id}`).expect(200);
    // Kesik sırasında (iptalden önce) açılıp satılmış: ana kasa işlemi iptalden önce almış.
    const fresh = await relayedTicket('M8', { id: kasa3.id, key: k3, clientAt: soldAt.toISOString() });
    const sold = addItem(fresh, { clientAt: soldAt.toISOString() });
    const res = await relay([op(k3, kasa3.id, s.waiter.membershipId, 'COMMAND', fresh.id, sold, { hubAt: soldAt.getTime(), hubEpoch: before })]).expect(200);
    expect(res.body.results[0].status).toBe('ok');
    expect(await events(sold.clientOpId)).toEqual(viaHub(kasa3.id));
    const flagged = (await k.db.query(`SELECT meta FROM audit_logs WHERE account_id = $1 AND action = 'pos.hub_relay_flagged'`, [s.A.accountId])).rows.map((x) => x.meta);
    expect(flagged).toContainEqual(expect.objectContaining({ clientOpId: sold.clientOpId, revokedTerminal: true, previousEpoch: true }));
    // İptalden sonra yapılmış işlem reddedilir: ana kasanın alış anı, yeni dönem ya da (ana kasa
    // alanı yoksa) cihaz saati iptalden sonra.
    const after = (await hubT().get('/pos/hub').expect(200)).body.hub;
    const rejected: string[] = [];
    // (İptal anından sonraki 1 dakikalık pay içindekiler kabul edilir; burada 2 dakika sonrası.)
    const later = Date.now() + 120_000;
    for (const extra of [{ hubAt: later, hubEpoch: before }, { hubAt: soldAt.getTime(), hubEpoch: after.epoch as number }, {}]) {
      const late = addItem(fresh, { clientAt: new Date(later).toISOString() });
      const no = await relay([op(k3, kasa3.id, s.waiter.membershipId, 'COMMAND', fresh.id, late, extra)]).expect(200);
      expect(no.body.results[0].error).toMatchObject({ status: 403, code: 'HUB_TERMINAL_REVOKED' });
      expect(await events(late.clientOpId)).toEqual([]);
      rejected.push(late.clientOpId as string);
    }
    const audits = (await k.db.query(`SELECT meta FROM audit_logs WHERE account_id = $1 AND action = 'pos.hub_relay_rejected'`, [s.A.accountId])).rows.map((x) => x.meta);
    expect(audits.map((m) => [m.clientOpId, m.signal])).toEqual(expect.arrayContaining([[rejected[0], 'hub_time'], [rejected[1], 'hub_epoch'], [rejected[2], 'client_time']]));
    // Terminal kaldırılınca sırlar hemen (kaldırma işleminde) yenilendi; ana kasanın listesinde artık yok.
    expect(after.terminals).not.toContain(kasa3.id.toLowerCase());
    expect(after.epoch).toBe(before + 1);
    expect(after.prev).toEqual({ epoch: before, secret: hubSecret.toString('base64url') });
    hubSecret = b64(after.secret);
  });

  it('son 5 dönem kabul edilir, daha eskisi reddedilir; yanıtta bir önceki dönem de verilir', async () => {
    let t = await relayedTicket(null);
    const start = await myOpKey(kasa2.deviceToken);
    const e0 = start.epoch;
    const dev0 = (await k2().get('/pos/hub').expect(200)).body.hub.deviceKey as string;
    const sec0 = (await hubT().get('/pos/hub').expect(200)).body.hub.secret as string;

    expect((await setHub({ terminalId: s.till.id }).expect(200)).body.hub.epoch).toBe(e0 + 1);
    const c1 = (await k2().get('/pos/hub').expect(200)).body.hub;
    expect(c1.deviceKey).not.toBe(dev0);
    expect(c1.opKey).not.toBe(start.key.toString('base64url'));
    expect(c1.prev).toEqual({ epoch: e0, deviceKey: dev0 });
    expect((await hubT().get('/pos/hub').expect(200)).body.hub.prev).toEqual({ epoch: e0, secret: sec0 });
    const rotated = (await k.db.query(`SELECT count(*)::int AS n FROM audit_logs WHERE account_id = $1 AND action = 'pos.hub_rotated'`, [s.A.accountId])).rows[0].n;
    expect(rotated).toBeGreaterThan(0);

    // Üç yenileme daha: e0 hâlâ son 5 dönemde.
    for (let i = 0; i < 3; i++) await setHub({ terminalId: s.till.id }).expect(200);
    expect((await myOpKey(kasa2.deviceToken)).epoch).toBe(e0 + 4);
    for (const epoch of [e0, undefined]) {
      const body = addItem(t);
      const r = await relay([cmd(t, body, { epoch }, start.key)]).expect(200);
      expect(r.body.results[0].status).toBe('ok');
      t = r.body.results[0].ticket;
    }
    // Yanlış dönem beyanı tutmaz.
    const claimed = addItem(t);
    expect((await relay([cmd(t, claimed, { epoch: e0 + 1 }, start.key)]).expect(200)).body.results[0].error.code).toBe('HUB_SIG_INVALID');

    // Beşinci yenileme: e0 pencereden çıktı.
    await setHub({ terminalId: s.till.id }).expect(200);
    const row = (await k.db.query(`SELECT keys, epoch FROM pos_branch_hubs WHERE branch_id = $1`, [s.A.branchId])).rows[0];
    expect(row.epoch).toBe(e0 + 5);
    expect(row.keys.map((x: { e: number }) => x.e)).toEqual([e0 + 5, e0 + 4, e0 + 3, e0 + 2, e0 + 1]);
    for (const epoch of [e0, undefined]) {
      const stale = addItem(t);
      const r = await relay([cmd(t, stale, { epoch }, start.key)]).expect(200);
      expect(r.body.results[0].error).toMatchObject({ status: 403, code: 'HUB_SIG_INVALID' });
      expect(await events(stale.clientOpId)).toEqual([]);
    }
    k2Key = (await myOpKey(kasa2.deviceToken)).key;
    hubSecret = b64((await hubT().get('/pos/hub').expect(200)).body.hub.secret);
    const cur = addItem(t);
    expect((await relay([cmd(t, cur)]).expect(200)).body.results[0].status).toBe('ok');
  });

  it('işlem sırrı hiçbir yanıtta, denetim kaydında ya da hata iletisinde görünmez', async () => {
    const row = (await k.db.query(`SELECT keys FROM pos_branch_hubs WHERE branch_id = $1`, [s.A.branchId])).rows[0];
    const opSecrets = (row.keys as { e: number; o: string }[]).map((x) => openConnectionSecret<string>(`pos-branch-hub-op:${s.A.branchId}:${x.e}`, x.o));
    expect(opSecrets).toHaveLength(5);
    // Dağıtılan anahtar sözleşmedeki formülle bu sırdan türer.
    const cur = (await myOpKey(kasa2.deviceToken)).key;
    expect(opKey(b64(opSecrets[0]), kasa2.id).equals(cur)).toBe(true);

    const t = await relayedTicket(null);
    const texts: string[] = [];
    const keep = (x: { body: unknown; text?: string }) => texts.push(JSON.stringify(x.body) + (x.text ?? ''));
    for (const token of [s.till.deviceToken, kasa2.deviceToken, s.kdsT.deviceToken]) keep(await s.kit.terminal(token).get('/pos/hub').expect(200));
    keep(await panel().expect(200));
    keep(await hello(s.till.deviceToken, { hub: { addresses: ['192.168.1.20'], port: 47820 } }));
    keep(await relay([cmd(t, addItem(t))]).expect(200));
    keep(await relay([cmd(t, addItem(t), {}, b64(opSecrets[0]))]).expect(200));
    keep(await relay([{ kind: 'COMMAND', ticketId: t.id, body: addItem(t), origin: { terminalId: kasa2.id, membershipId: s.waiter.membershipId, sig: 'x' } }]).expect(400));
    keep(await relay([cmd(t, addItem(t))], kasa2.deviceToken).expect(403));
    keep(await setHub({ terminalId: s.till.id }).expect(200));
    const audits = (await k.db.query(`SELECT action, meta::text AS meta FROM audit_logs WHERE account_id = $1`, [s.A.accountId])).rows;
    texts.push(...audits.map((a) => a.action + a.meta));
    for (const secret of opSecrets) {
      const forms = [secret, b64(secret).toString('hex'), b64(secret).toString('base64')];
      for (const text of texts) for (const f of forms) expect(text).not.toContain(f);
    }
    for (const text of texts) expect(text).not.toMatch(/opSecret/);
    k2Key = (await myOpKey(kasa2.deviceToken)).key;
    hubSecret = b64((await hubT().get('/pos/hub').expect(200)).body.hub.secret);
  });

  it('köprü tanışması yerel merkez notu hata verse de çalışır; günlüğe hata ayrıntısı yazılmaz', async () => {
    const svc = k.app.get(PosHubService);
    const spy = jest.spyOn(svc, 'noteHello').mockRejectedValueOnce(Object.assign(new Error('gizli-deger-ICEiIyQl'), { code: 'P2028' }));
    const logged = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    try {
      const r = await hello(s.till.deviceToken, { hub: { addresses: ['192.168.1.20'], port: 47820 } });
      expect(r.body.hub).toBeNull();
      expect(Object.keys(r.body).length).toBeGreaterThan(1);
      const lines = logged.mock.calls.map((c) => c.map(String).join(' ')).filter((l) => l.includes('Yerel merkez'));
      expect(lines).toHaveLength(1);
      expect(lines[0]).toContain('P2028');
      expect(lines[0]).not.toContain('gizli-deger');
    } finally {
      spy.mockRestore();
      logged.mockRestore();
    }
    // Sonraki tanışma yine notu yazar.
    expect((await hello(s.till.deviceToken, { hub: { addresses: ['192.168.1.20'], port: 47820 } })).body.hub).toMatchObject({ isHub: true });
  });

  it('yalnız QR ile girişe alınan kişinin önceki PIN girişine dayanan satışı kaybolmaz', async () => {
    const p = await s.kit.invite('Personel', [{ branchId: s.A.branchId }], 'Kerem Garson');
    await s.admin().put(`/pos/staff/${p.membershipId}/pin`).send({ pin: '7391' }).expect(200);
    await s.kit.login(kasa2.deviceToken, p.membershipId, '7391');
    const t = await relayedTicket(null, { membershipId: p.membershipId });
    await s.admin().put(`/pos/staff/${p.membershipId}/qr-only`).send({ enabled: true }).expect(200);
    const sold = addItem(t);
    expect((await relay([op(k2Key, kasa2.id, p.membershipId, 'COMMAND', t.id, sold)]).expect(200)).body.results[0].status).toBe('ok');
    expect(await events(sold.clientOpId)).toEqual(viaHub(kasa2.id, p.membershipId));
  });

  it('ana kasa değişince eskisi 7 gün aktarım yapabilir; süre dolunca ya da kapatılınca kimse sır almaz', async () => {
    const t = await relayedTicket(null);
    await s.M().post('/pos/terminal/queue-status').send({ pending: 3, payments: 0, paymentTotal: 0, oldestAt: now() }).expect(200);
    await hello(kasa2.deviceToken, { hub: { addresses: ['192.168.1.21'] } });
    expect((await setHub({ terminalId: kasa2.id }).expect(409)).body).toMatchObject({ code: 'POS_HUB_QUEUE_NOT_EMPTY', pending: 3 });
    const moved = (await setHub({ terminalId: kasa2.id, force: true }).expect(200)).body.hub;
    expect(moved).toMatchObject({ terminalId: kasa2.id, addresses: [] });
    expect((await hubT().get('/pos/hub').expect(200)).body.hub).toMatchObject({ role: 'client', terminalId: kasa2.id });
    const grace = (await k.db.query(`SELECT handovers FROM pos_branch_hubs WHERE branch_id = $1`, [s.A.branchId])).rows[0].handovers;
    expect(grace).toHaveLength(1);
    expect(grace[0].terminalId).toBe(s.till.id);
    const days = (new Date(grace[0].until).getTime() - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(6.9);
    expect(days).toBeLessThanOrEqual(7);

    // Eski ana kasanın elindeki aktarılmış işlem (Kasa 2'nin eski dönem anahtarıyla) kaybolmaz.
    const carried = addItem(t);
    const r = await relay([cmd(t, carried)]).expect(200);
    expect(r.body.results[0].status).toBe('ok');
    expect(await events(carried.clientOpId)).toEqual(viaHub());
    const flagged = (await k.db.query(`SELECT meta FROM audit_logs WHERE account_id = $1 AND action = 'pos.hub_relay_flagged'`, [s.A.accountId])).rows.map((x) => x.meta);
    expect(flagged).toContainEqual(expect.objectContaining({ clientOpId: carried.clientOpId, previousHub: true }));
    // Ne eski ne yeni ana kasa olan cihaz aktaramaz.
    expect((await relay([cmd(t, addItem(r.body.results[0].ticket))], s.kdsT.deviceToken).expect(403)).body.code).toBe('HUB_NOT_HUB');

    // Hızlı değişim (Kasa 1 → Kasa 2 → Kasa 4 → Kasa 2): Kasa 1'in hakkı ezilmez, her birinin kendi süresi.
    const kasa4 = await s.kit.pairedTerminal(s.A, s.A.branchId, 'Kasa 4');
    await hello(kasa4.deviceToken, { hub: { addresses: ['192.168.1.24'] } });
    await setHub({ terminalId: kasa4.id, force: true }).expect(200);
    await setHub({ terminalId: kasa2.id, force: true }).expect(200);
    const chain = (await k.db.query(`SELECT handovers FROM pos_branch_hubs WHERE branch_id = $1`, [s.A.branchId])).rows[0].handovers as { terminalId: string }[];
    // Yeniden ana kasa olan Kasa 2 listede değil.
    expect(chain.map((h) => h.terminalId)).toEqual([kasa4.id, s.till.id]);
    const again = addItem(r.body.results[0].ticket);
    const r2 = await relay([cmd(t, again, {}, (await myOpKey(kasa2.deviceToken)).key)]).expect(200);
    expect(r2.body.results[0].status).toBe('ok');

    // Süre dolunca eski ana kasa reddedilir.
    await k.db.query(`UPDATE pos_branch_hubs SET handovers = jsonb_build_array(jsonb_build_object('terminalId', $2::text, 'until', to_char(now() - interval '1 minute', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))) WHERE branch_id = $1`, [s.A.branchId, s.till.id]);
    const expired = addItem(r2.body.results[0].ticket);
    expect((await relay([cmd(t, expired, {}, (await myOpKey(kasa2.deviceToken)).key)]).expect(403)).body.code).toBe('HUB_NOT_HUB');
    expect(await events(expired.clientOpId)).toEqual([]);

    expect((await setHub({ terminalId: null }).expect(200)).body.hub).toBeNull();
    for (const term of [hubT(), k2(), s.K()]) expect((await term.get('/pos/hub').expect(200)).body).toEqual({ hub: null });
    const row = (await k.db.query(`SELECT hub_terminal_id, handovers, epoch, keys FROM pos_branch_hubs WHERE branch_id = $1`, [s.A.branchId])).rows[0];
    expect(row.hub_terminal_id).toBeNull();
    expect(row.handovers[0].terminalId).toBe(kasa2.id);
    // Kapatılan dönemin sırrı yoktur; eski dönemler pencere dolana kadar (eski ana kasanın aktarımı için) kalır.
    expect(row.keys.map((x: { e: number }) => x.e)).not.toContain(row.epoch);
    expect(row.keys.length).toBeLessThanOrEqual(4);
  });
});

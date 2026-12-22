/**
 * "Yalnız kendi adisyonları": POS_TICKETS_ALL yetkisi olmayan garson başkasının
 * adisyonunu hiçbir uçtan göremez, değiştiremez; masa planı dolu masayı yine gösterir.
 * Adisyon kimliği alan uçlar tek dizide: yeni uç eklenince buraya bir satır eklenir.
 */
import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Client } from 'pg';

import { signup, SignedUp } from './helpers';
import { posKit, type Person } from './pos-helpers';
import { kitchenApp, kitchenSetup, openSse, sleep, until, type SseStream } from './pos6-kit';

jest.setTimeout(180_000);

const SELL = ['POS_SELL', 'POS_TAKE_PAYMENT', 'POS_ASSIGN_WAITER', 'POS_MOVE_TABLE', 'POS_MERGE_TABLE', 'POS_MOVE_LINES', 'POS_TABLE_TAKEOVER', 'POS_REPRINT', 'POS_VOID', 'POS_TICKET_CANCEL', 'POS_CASH_DRAWER'];

describe('Yalnız kendi adisyonları', () => {
  let app: INestApplication, port: number, db: Client;
  let s: Awaited<ReturnType<typeof kitchenSetup>>;
  let a: Person, b: Person, sA: string, sB: string, tillB: { id: string; deviceToken: string };
  let pide: string, cash: { id: string };
  const streams: SseStream[] = [];
  const A = () => s.kit.terminal(s.till.deviceToken, sA);
  const B = () => s.kit.terminal(tillB.deviceToken, sB);
  const M = () => s.M();
  const role = async (name: string, permissions: string[], extra: object = { ownTickets: true }) =>
    (await s.admin().post('/roles').send({ name, permissions: permissions.map((permission) => ({ permission, scope: 'BRANCH' })), ...extra }).expect(201)).body;
  const person = async (roleName: string, name: string, pin: string) => {
    const p = await s.kit.invite(roleName, [{ branchId: s.A.branchId }], name);
    await s.admin().put(`/pos/staff/${p.membershipId}/pin`).send({ pin }).expect(200);
    return p;
  };
  const get = async (t: ReturnType<typeof A>, id: string) => (await t.get('/pos/tickets/' + id).expect(200)).body;
  const cmd = (t: ReturnType<typeof A>, tk: { id: string; version: number }, body: Record<string, unknown>, status = 200) => s.cmd(t, tk, body, status);
  const refused = (r: { status: number; body: any; text: string }, ticketId: string) => {
    if (r.status !== 403 || r.body.code !== 'POS_TICKET_NOT_YOURS') throw new Error(`403 POS_TICKET_NOT_YOURS beklenirken ${r.status}: ${r.text.slice(0, 300)}`);
    expect(r.body.ticket).toBeUndefined();
    expect(r.text).not.toContain(ticketId);
  };

  beforeAll(async () => {
    ({ app, port, db } = await kitchenApp());
    s = await kitchenSetup(app, 'Kendi Masası Lokantası');
    await role('Sınırlı garson', SELL);
    a = await person('Sınırlı garson', 'Aylin Garson', '2468');
    b = await person('Sınırlı garson', 'Barış Garson', '3579');
    tillB = await s.kit.pairedTerminal(s.A, s.A.branchId, 'Kasa 2');
    sA = await s.kit.login(s.till.deviceToken, a.membershipId, '2468');
    sB = await s.kit.login(tillB.deviceToken, b.membershipId, '3579');
    pide = await s.item({ name: 'Pide', price: 12_345 });
    const st = await s.station('Ocak', { isDefault: true });
    await s.kds('Ocak ekranı', st);
    cash = (await s.admin().get('/pos/payment-methods').query({ businessId: s.A.businessId }).expect(200)).body.methods.find((m: any) => m.kind === 'CASH');
  });
  afterEach(() => { for (const x of streams.splice(0)) x.close(); });
  afterAll(async () => { await db?.end(); await app?.close(); });

  it('ayar bilgisi: sınırlı kişi, müdür ve hazır roldeki personel', async () => {
    const can = async (t: ReturnType<typeof A>) => (await t.get('/pos/terminal/settings').expect(200)).body.can;
    expect(await can(A())).toMatchObject({ allTickets: false, totals: false });
    expect(await can(M())).toMatchObject({ allTickets: true, totals: true });
    expect(await can(s.W())).toMatchObject({ allTickets: true });
  });

  it('masa planı dolu masayı adıyla gösterir; numara, müşteri ve tutar yanıtta yok', async () => {
    const mine = await s.ticket(A(), [pide], { table: 'M1' });
    let foreign = await s.ticket(B(), [[pide, 3]], { table: 'M2' });
    foreign = (await cmd(B(), foreign, { type: 'SET_INFO', customerName: 'Gizli Müşteri' })).ticket;
    const quick = await s.ticket(B(), [[pide, 2]]);
    const r = await A().get('/pos/floor').expect(200);
    expect(r.body.scope).toBe('OWN');
    const table = (name: string) => r.body.areas.flatMap((x: any) => x.tables).find((t: any) => t.name === name);
    expect(table('M1')).toMatchObject({ tickets: [expect.objectContaining({ id: mine.id })], others: { count: 0, waiterNames: [] } });
    expect(table('M2')).toMatchObject({ tickets: [], others: { count: 1, waiterNames: ['Barış Garson'] } });
    expect(table('M2').state).toBe(table('M1').state);
    for (const x of [foreign.id, quick.id, 'Gizli Müşteri', String(foreign.total), String(quick.total)]) expect(r.text).not.toContain(x);
    const all = await M().get('/pos/floor').expect(200);
    expect(all.body.scope).toBe('ALL');
    expect(all.text).toContain(foreign.id);
    for (const view of ['OPEN', 'RECENT']) {
      const list = await A().get('/pos/tickets?view=' + view).expect(200);
      if (view === 'OPEN') expect(list.text).toContain(mine.id);
      expect(list.text).not.toContain(foreign.id);
    }
  });

  it('adisyon kimliği alan her uç başkasının adisyonunda 403 verir, gövdede adisyon yok', async () => {
    const tk = await s.ticket(B(), [[pide, 2]], { table: 'M3' });
    const own = await s.ticket(A(), [pide], { table: 'M4' });
    const line = tk.lines[0].id;
    const c = (body: object) => ({ clientOpId: randomUUID(), version: tk.version, ...body });
    const ends: [string, () => Promise<any>][] = [
      ['adisyon', () => A().get(`/pos/tickets/${tk.id}`)],
      ['ürün', () => A().post(`/pos/tickets/${tk.id}/commands`).send(c({ type: 'ADD_ITEM', menuItemId: pide }))],
      ['eski sürüm', () => A().post(`/pos/tickets/${tk.id}/commands`).send({ ...c({ type: 'ADD_ITEM', menuItemId: pide }), version: 1 })],
      ['ödeme', () => A().post(`/pos/tickets/${tk.id}/commands`).send(c({ type: 'PAY', paymentMethodId: cash.id, amount: tk.total }))],
      ['garson', () => A().post(`/pos/tickets/${tk.id}/commands`).send(c({ type: 'SET_WAITER', membershipId: a.membershipId }))],
      ['yardımcı', () => A().post(`/pos/tickets/${tk.id}/commands`).send(c({ type: 'SET_HELPERS', helperIds: [a.membershipId] }))],
      ['hesap', () => A().post(`/pos/tickets/${tk.id}/commands`).send(c({ type: 'PRINT_BILL' }))],
      ['kendiyle birleştir', () => A().post(`/pos/tickets/${own.id}/commands`).send({ clientOpId: randomUUID(), version: own.version, type: 'MERGE', targetTicketId: tk.id })],
      ['kalem taşı', () => A().post(`/pos/tickets/${own.id}/commands`).send({ clientOpId: randomUUID(), version: own.version, type: 'MOVE_LINES', targetTicketId: tk.id, lines: [{ lineId: own.lines[0].id }] })],
      ['kilit', () => A().post(`/pos/tickets/${tk.id}/lock`).send({})],
      ['devralma', () => A().post(`/pos/tickets/${tk.id}/lock`).send({ takeover: true })],
      ['mutfak özeti', () => A().get(`/pos/kitchen/tickets/${tk.id}`)],
      ['baskı', () => A().post('/pos/print/requests').send({ clientRequestId: randomUUID(), kind: 'REPRINT_BILL', ticketId: tk.id })],
      ['müşteri ekranı', () => A().post('/pos/customer-display/push').send({ mode: 'CART', ticketId: tk.id })],
      ['yazar kasa', () => A().get(`/pos/terminal/fiscal/${tk.id}`)],
      ['yazar kasa işlemi', () => A().post(`/pos/terminal/fiscal/action/${tk.id}`).send({ action: 'SEND' })],
      ['kampanya', () => A().get('/pos/terminal/promotions').query({ ticketId: tk.id })],
      ['sadakat', () => A().get(`/pos/tickets/${tk.id}/loyalty`)],
      ['personel puanı', () => A().get('/pos/staff-points/eligible').query({ ticketId: tk.id })],
      ['personel alımı', () => A().post(`/pos/tickets/${tk.id}/staff-purchase`).send({ lines: [{ lineId: line, quantity: 1 }] })],
      ['uygulama hediyesi', () => A().post(`/pos/tickets/${tk.id}/mobile-gift`).send({ code: '123456' })],
      ['uzaktan onay', () => A().post(`/pos/terminal/approvals/ticket/${tk.id}`).send(c({ type: 'CANCEL_TICKET', reason: 'Diğer', reasonNote: 'x' }))],
      ['ödeme sorgusu', () => A().post(`/pos/tickets/${tk.id}/payments/${randomUUID()}/check`).send({})],
    ];
    const failed: string[] = [];
    for (const [name, call] of ends) {
      try { refused(await call(), tk.id); } catch (e) { failed.push(name + ': ' + (e as Error).message.slice(0, 400)); }
    }
    expect(failed).toEqual([]);
    // Kilit bırakma yanıtı ne olursa olsun başkasının adisyonunu taşımaz.
    expect((await A().post(`/pos/tickets/${tk.id}/unlock`)).text).not.toContain('"lines"');
    const after = await get(M(), tk.id);
    expect(after).toMatchObject({ version: tk.version, total: tk.total, waiterMembershipId: b.membershipId });
    expect((await get(A(), own.id)).total).toBe(own.total);
    // Müdür ve hazır roldeki personel bugünkü gibi çalışır.
    await cmd(M(), after, { type: 'ADD_ITEM', menuItemId: pide });
    await s.W().get('/pos/tickets/' + tk.id).expect(200);
  });

  it('hata sırası: kapalı ve kilitli adisyonda da yalnız 403; bilinmeyen ve başka hesabın adisyonu 404', async () => {
    const tk = await s.ticket(B(), [pide]);
    await B().post(`/pos/tickets/${tk.id}/lock`).send({}).expect(200);
    refused(await A().post(`/pos/tickets/${tk.id}/commands`).send({ clientOpId: randomUUID(), version: tk.version, type: 'ADD_ITEM', menuItemId: pide }), tk.id);
    const paid = (await cmd(B(), await get(B(), tk.id), { type: 'PAY', paymentMethodId: cash.id, amount: tk.total })).ticket;
    expect(paid.status).toBe('PAID');
    refused(await A().post(`/pos/tickets/${tk.id}/commands`).send({ clientOpId: randomUUID(), version: 1, type: 'ADD_ITEM', menuItemId: pide }), tk.id);
    await A().get('/pos/tickets/' + randomUUID()).expect(404);
    const other: SignedUp = await signup(app, 'Yabancı');
    const kit = posKit(() => app, () => other);
    await kit.api(other).put('/modules/POS').send({ enabled: true }).expect(200);
    const x = await kit.invite('Personel', [{ branchId: other.branchId }], 'Yabancı Kişi');
    await kit.api(other).put(`/pos/staff/${x.membershipId}/pin`).send({ pin: '1122' }).expect(200);
    const t = await kit.pairedTerminal(other, other.branchId);
    const X = kit.terminal(t.deviceToken, await kit.login(t.deviceToken, x.membershipId, '1122'));
    await X.get('/pos/tickets/' + tk.id).expect(404);
    await cmd(B(), await s.ticket(B(), [pide]), { type: 'SET_HELPERS', helperIds: [x.membershipId] }, 400);
  });

  it('devir: yanıt LOST der, sonra 403; aynı işlem anahtarı adisyonsuz tekrar döner; yeni garson görür', async () => {
    const tk = await s.ticket(A(), [pide], { table: 'M5' });
    const op = { clientOpId: randomUUID(), version: tk.version, type: 'SET_WAITER', membershipId: b.membershipId };
    const done = (await A().post(`/pos/tickets/${tk.id}/commands`).send(op).expect(200)).body;
    expect(done).toMatchObject({ access: 'LOST', ticket: { id: tk.id } });
    expect(done).not.toHaveProperty('audience');
    refused(await A().get('/pos/tickets/' + tk.id), tk.id);
    // Eski garson kilidini bırakabilir; yeni garson kira süresini beklemez.
    const free = await A().post(`/pos/tickets/${tk.id}/unlock`).expect(200);
    expect(free.text).not.toContain('"lines"');
    expect((await get(B(), tk.id)).lock).toBeNull();
    expect((await get(B(), tk.id)).waiterName).toBe('Barış Garson');
    const again = (await A().post(`/pos/tickets/${tk.id}/commands`).send(op).expect(200)).body;
    expect(again).toMatchObject({ access: 'LOST', duplicate: true, ticket: null });
    expect((await db.query(`SELECT count(*)::int n FROM pos_ticket_events WHERE ticket_id=$1 AND type='SET_WAITER'`, [tk.id])).rows[0].n).toBe(1);
    // İşi biten arkadaşın masasını müdür başkasına verir; servis sürer.
    const back = (await cmd(M(), await get(M(), tk.id), { type: 'SET_WAITER', membershipId: a.membershipId })).ticket;
    expect((await get(A(), back.id)).total).toBe(tk.total);
  });

  it('sahipsiz açık adisyonu herkes görür; iki garson aynı anda alırsa yalnız biri alır', async () => {
    const tk = await s.ticket(M(), [pide]);
    await db.query('UPDATE pos_tickets SET waiter_membership_id = NULL, waiter_name = NULL WHERE id = $1', [tk.id]);
    const cur = await get(A(), tk.id);
    const claim = (t: ReturnType<typeof A>, p: Person) => t.post(`/pos/tickets/${tk.id}/commands`).send({ clientOpId: randomUUID(), version: cur.version, type: 'SET_WAITER', membershipId: p.membershipId });
    const [x, y] = await Promise.all([claim(A(), a), claim(B(), b)]);
    const [ok, no] = x.status === 200 ? [x, y] : [y, x];
    expect(ok.status).toBe(200);
    expect(no.status).toBeGreaterThanOrEqual(400);
    if (no.body.code !== 'TICKET_VERSION') refused(no, tk.id);
    expect(no.body.ticket).toBeUndefined();
  });

  it('dolu masa hatası yalnız garsonun adını söyler', async () => {
    const foreign = await s.ticket(B(), [[pide, 4]], { table: 'M6' });
    const mine = await s.ticket(A(), [pide], { table: 'M7' });
    const r = await A().post(`/pos/tickets/${mine.id}/commands`).send({ clientOpId: randomUUID(), version: mine.version, type: 'MOVE_TABLE', tableId: s.tables.M6 });
    expect(r.status).toBe(409);
    expect(r.body).toMatchObject({ code: 'TABLE_OCCUPIED', message: 'M6 masası dolu (Barış Garson).', tickets: [], others: { count: 1, waiterNames: ['Barış Garson'] } });
    for (const x of [foreign.id, String(foreign.total)]) expect(r.text).not.toContain(x);
    const lines = await A().post(`/pos/tickets/${mine.id}/commands`).send({ clientOpId: randomUUID(), version: mine.version, type: 'MOVE_LINES', tableId: s.tables.M6, lines: [{ lineId: mine.lines[0].id }] });
    expect(lines.status).toBe(409);
    expect(lines.text).not.toContain(foreign.id);
    expect((await get(B(), foreign.id)).total).toBe(foreign.total);
  });

  it('ortak masa: yardımcı görür ve ekler, listeyi değiştiremez; çıkarılınca görmez', async () => {
    let tk = await s.ticket(A(), [pide], { table: 'M8' });
    tk = (await cmd(A(), tk, { type: 'SET_HELPERS', helperIds: [b.membershipId] })).ticket;
    expect(tk.helpers).toEqual([{ membershipId: b.membershipId, name: 'Barış Garson' }]);
    await A().post(`/pos/tickets/${tk.id}/unlock`).expect(200);
    expect((await B().get('/pos/floor').expect(200)).text).toContain(tk.id);
    let shared = (await cmd(B(), await get(B(), tk.id), { type: 'ADD_ITEM', menuItemId: pide })).ticket;
    await B().post(`/pos/tickets/${tk.id}/unlock`).expect(200);
    await cmd(A(), await get(A(), tk.id), { type: 'SET_HELPERS', helperIds: [a.membershipId] }, 400);
    await cmd(A(), await get(A(), tk.id), { type: 'SET_HELPERS', helperIds: Array.from({ length: 6 }, () => randomUUID()) }, 400);
    shared = (await cmd(A(), await get(A(), tk.id), { type: 'SET_HELPERS', helperIds: [] })).ticket;
    expect(shared.helpers).toEqual([]);
    refused(await B().get('/pos/tickets/' + tk.id), tk.id);
    // Yeni garson yardımcı listesinde kalmaz.
    tk = (await cmd(A(), shared, { type: 'SET_HELPERS', helperIds: [b.membershipId] })).ticket;
    tk = (await cmd(A(), tk, { type: 'SET_WAITER', membershipId: b.membershipId })).ticket;
    expect(tk).toMatchObject({ waiterMembershipId: b.membershipId, helpers: [] });
  });

  it('geçmiş: başkasının fişi ne numarayla ne kişiyle bulunur; toplam yalnız rapor yetkisinde', async () => {
    const sell = async (t: ReturnType<typeof A>, n: number) => { const k = await s.ticket(t, [[pide, n]]); return (await cmd(t, k, { type: 'PAY', paymentMethodId: cash.id, amount: k.total })).ticket; };
    const mine = await sell(A(), 1), foreign = await sell(B(), 5);
    const list = await A().get('/pos/receipts').expect(200);
    expect(list.text).toContain(mine.id);
    expect(list.text).not.toContain(foreign.id);
    expect(list.body.summary).toMatchObject({ total: null, paidTotal: null, refundedTotal: null, netTotal: null, hidden: true });
    for (const q of [{ q: String(foreign.number) }, { staff: b.membershipId }]) expect((await A().get('/pos/receipts').query(q)).text).not.toContain(foreign.id);
    const all = (await M().get('/pos/receipts').expect(200)).body;
    expect(all.summary.total).toBeGreaterThanOrEqual(mine.total + foreign.total);
    refused(await A().get('/pos/receipts/' + foreign.id), foreign.id);
    await A().get('/pos/receipts/' + mine.id).expect(200);
    await role('Raporlu garson', [...SELL, 'POS_REPORTS_VIEW']);
    const r = await person('Raporlu garson', 'Rana Garson', '4680');
    const R = s.kit.terminal(s.till.deviceToken, await s.kit.login(s.till.deviceToken, r.membershipId, '4680'));
    const seen = await R.get('/pos/receipts').expect(200);
    expect(seen.body.summary).toMatchObject({ scope: 'BRANCH', total: all.summary.total });
    expect(seen.text).not.toContain(foreign.id);
    // Kasa raporu: toplam aynı, tek tek ödeme satırı yalnız kendisinin.
    const x = (await R.get('/pos/reports/x').query({ scope: 'branch' }).expect(200)).body;
    expect(x.payments).toEqual([]);
    expect(x.open).toEqual([]);
    expect(x.revenue).toBeGreaterThanOrEqual(mine.total + foreign.total);
  });

  it('çevrimdışı kuyruk: devirden önce çalışılan masanın nakdi işlenir, hiç çalışılmayan adisyon reddedilir', async () => {
    const id = randomUUID(), clientAt = new Date(Date.now() - 600_000).toISOString(), off = { offline: true, clientAt };
    const open = { kind: 'OPEN', body: { clientOpId: randomUUID(), id, ...off } };
    const add = { kind: 'COMMAND', ticketId: id, body: { clientOpId: randomUUID(), version: 1, type: 'ADD_ITEM', menuItemId: pide, ...off } };
    const push = async (ops: object[]) => (await A().post('/pos/replay').send({ ops }).expect(200)).body.results as any[];
    const first = await push([open, add]);
    expect(first.map((r) => r.status)).toEqual(['ok', 'ok']);
    const freed = (await A().post(`/pos/tickets/${id}/unlock`).expect(200)).body.ticket;
    const given = (await cmd(M(), freed, { type: 'SET_WAITER', membershipId: b.membershipId })).ticket;
    await M().post(`/pos/tickets/${id}/unlock`).expect(200);
    const pay = { kind: 'COMMAND', ticketId: id, body: { clientOpId: randomUUID(), version: given.version, type: 'PAY', paymentMethodId: cash.id, mode: 'AMOUNT', amount: 5_000, tendered: 5_000, expectedRemaining: 12_345, ...off } };
    refused(await A().post(`/pos/tickets/${id}/commands`).send({ ...pay.body, offline: undefined, clientAt: undefined, clientOpId: randomUUID() }), id);
    expect((await push([pay]))[0]).toMatchObject({ status: 'ok', access: 'LOST', ticket: { id, paidTotal: 5_000 } });
    expect((await push([pay]))[0]).toMatchObject({ status: 'duplicate' });
    expect((await get(B(), id)).payments).toHaveLength(1);
    // Kendi işleminin sonucu sorulabilir, adisyon dönmez.
    const op = (await A().get('/pos/ops/' + pay.body.clientOpId).expect(200)).body;
    expect(op).toMatchObject({ applied: true, ticket: null, payment: { amount: 5_000 } });
    const strange = await s.ticket(B(), [pide]);
    const bad = await push([{ kind: 'COMMAND', ticketId: strange.id, body: { clientOpId: randomUUID(), version: strange.version, type: 'ADD_ITEM', menuItemId: pide, ...off } }]);
    expect(bad[0]).toMatchObject({ status: 'error', error: { status: 403, code: 'POS_TICKET_NOT_YOURS' } });
    expect(JSON.stringify(bad)).not.toContain('"lines"');
    // Başkasının işlemi: yalnız uygulandığı bilgisi.
    const bOp = randomUUID();
    await B().post(`/pos/tickets/${strange.id}/commands`).send({ clientOpId: bOp, version: strange.version, type: 'ADD_ITEM', menuItemId: pide }).expect(200);
    const seen = await A().get('/pos/ops/' + bOp).expect(200);
    expect(seen.body).toMatchObject({ applied: true, ticket: null, payment: null, ticketId: null });
    expect(seen.text).not.toContain(strange.id);
  });

  it('canlı akış: başkasının adisyonu kimliksiz "masa planı değişti" olur; kendi ve elinden çıkan adisyon gelir', async () => {
    const head = { Authorization: `Bearer ${s.till.deviceToken}`, 'X-Pos-Session': sA };
    const main = await openSse(port, '/pos/stream', head), kitchen = await openSse(port, '/pos/terminal-events/stream', head);
    streams.push(main, kitchen);
    await sleep(150);
    const foreign = await s.ticket(B(), [pide]);
    const mine = await s.ticket(A(), [pide]);
    await main.waitFor((e) => e.data?.ticketId === mine.id);
    await kitchen.waitFor((e) => e.data?.ticketId === mine.id);
    await main.waitFor((e) => e.event === 'floor');
    await cmd(A(), await get(A(), mine.id), { type: 'SET_WAITER', membershipId: b.membershipId });
    await until(async () => main.events.filter((e) => e.data?.ticketId === mine.id).length, (n) => n > 1);
    const seen = JSON.stringify([...main.events, ...kitchen.events]);
    expect(seen).not.toContain(foreign.id);
    expect(seen).not.toContain('audience');
  });

  it('kasa ekranı: tutarlar gizli, gün sonu yetki ister ve hiçbir şeyi değiştirmez', async () => {
    const foreign = await s.ticket(B(), [[pide, 7]]);
    const mine = await s.ticket(A(), [pide]);
    const r = await A().get('/pos/drawers').expect(200);
    expect(r.body).toMatchObject({ limited: true, suggested: null, expenses: [], timeline: [], session: { opening: null } });
    expect(r.body.control.open.map((t: any) => t.id)).toContain(mine.id);
    expect(r.text).not.toContain(foreign.id);
    const day = { sessionId: r.body.session.id, cash: 0, banks: [], mobile: 0, carryOver: 0, print: false };
    const before = (await db.query('SELECT count(*)::int n FROM pos_drawer_sessions WHERE closed_at IS NULL')).rows[0].n;
    for (const url of ['/pos/day-end', `/pos/drawers/${r.body.id}/close`]) {
      const x = await A().post(url).send(day);
      expect({ status: x.status, code: x.body.code }).toEqual({ status: 403, code: 'POS_TOTALS_NOT_ALLOWED' });
    }
    expect((await db.query('SELECT count(*)::int n FROM pos_drawer_sessions WHERE closed_at IS NULL')).rows[0].n).toBe(before);
    expect((await M().get('/pos/drawers').expect(200)).body).not.toHaveProperty('limited');
  });

  it('panel: sınırlı kişi başkasının adisyonuna yazamaz, satışları gören yazar', async () => {
    const tk = await s.ticket(B(), [pide]);
    const body = { paymentMethodId: cash.id, amount: tk.total };
    refused(await s.kit.api(a).post(`/pos-admin/tickets/${tk.id}/payments`).send(body), tk.id);
    const ok = await s.kit.api(s.manager).post(`/pos-admin/tickets/${tk.id}/payments`).send(body);
    expect([200, 201]).toContain(ok.status);
  });

  it('rol: alanı bilmeyen ekranın açtığı satış rolü bütün adisyonları görür; bilerek seçilen sınır korunur', async () => {
    const keys = (r: any) => r.permissions.map((p: any) => p.permission);
    const old = await role('Eski ekran rolü', ['POS_SELL'], {});
    expect(keys(old)).toContain('POS_TICKETS_ALL');
    const own = await role('Yeni sınırlı rol', ['POS_SELL']);
    expect(keys(own)).not.toContain('POS_TICKETS_ALL');
    const patch = async (id: string, permissions: string[], extra: object = {}) => keys((await s.admin().patch('/roles/' + id).send({ permissions: permissions.map((permission) => ({ permission, scope: 'BRANCH' })), ...extra }).expect(200)).body);
    // Sınırlı rolü alanı bilmeyen ekran kaydedince sınır kalkmaz; bütün adisyonları gören rolden izin kaldırılabilir.
    expect(await patch(own.id, ['POS_SELL', 'POS_TREAT'])).not.toContain('POS_TICKETS_ALL');
    expect(await patch(old.id, ['POS_SELL'])).not.toContain('POS_TICKETS_ALL');
    const none = await role('Satışsız rol', ['STOCK_VIEW'], {});
    expect(keys(none)).not.toContain('POS_TICKETS_ALL');
    expect(await patch(none.id, ['STOCK_VIEW', 'POS_SELL'])).toContain('POS_TICKETS_ALL');
  });

  it('paket: sınırlı kişi kendi açtığı paketi görür, başkasınınkini ne tahtada ne kimlikle görür', async () => {
    const order = async (t: ReturnType<typeof A>) => (await t.post('/pos/terminal/delivery/orders').send({ clientOpId: randomUUID(), items: [{ menuItemId: pide, quantity: 1 }], orderType: 'TAKEAWAY', paymentChannel: 'CASH' }).expect(201)).body.id as string;
    const mine = await order(A()), foreign = await order(B());
    const board = await A().get('/pos/terminal/delivery').expect(200);
    expect(board.text).toContain(mine);
    expect(board.text).not.toContain(foreign);
    const tk = (await db.query('SELECT ticket_id FROM pos_deliveries WHERE id = $1', [foreign])).rows[0].ticket_id;
    refused(await A().post('/pos/terminal/delivery/orders/' + foreign).send({ action: 'accept' }), tk);
    expect((await M().get('/pos/terminal/delivery').expect(200)).text).toContain(foreign);
  });

  it('atama yetkisi olmayan yardımcı masayı garsonundan üstüne alamaz; sahipsiz adisyonu alır, kendi masasını devredemez', async () => {
    await role('Atamasız garson', SELL.filter((x) => x !== 'POS_ASSIGN_WAITER'));
    const c = await person('Atamasız garson', 'Cem Garson', '5791');
    const C = s.kit.terminal(tillB.deviceToken, await s.kit.login(tillB.deviceToken, c.membershipId, '5791'));
    let tk = await s.ticket(A(), [pide]);
    tk = (await cmd(A(), tk, { type: 'SET_HELPERS', helperIds: [c.membershipId] })).ticket;
    await A().post(`/pos/tickets/${tk.id}/unlock`).expect(200);
    const take = (t: { id: string; version: number }) => C.post(`/pos/tickets/${t.id}/commands`).send({ clientOpId: randomUUID(), version: t.version, type: 'SET_WAITER', membershipId: c.membershipId });
    const no = await take(await get(C, tk.id));
    expect(no.status).toBe(403);
    expect(no.body.code).toBe('POS_ASSIGN_NOT_ALLOWED');
    expect(await get(A(), tk.id)).toMatchObject({ waiterMembershipId: a.membershipId, helpers: [{ membershipId: c.membershipId, name: 'Cem Garson' }] });
    const free = await s.ticket(M(), [pide]);
    await db.query('UPDATE pos_tickets SET waiter_membership_id = NULL, waiter_name = NULL WHERE id = $1', [free.id]);
    await M().post(`/pos/tickets/${free.id}/unlock`).expect(200);
    expect((await take(await get(C, free.id)).expect(200)).body.ticket.waiterMembershipId).toBe(c.membershipId);
    await cmd(C, await get(C, free.id), { type: 'SET_WAITER', membershipId: a.membershipId }, 403);
  });

  it('çevrimdışı kuyruk: elinden çıkan masayı kişi eski işlemiyle geri alamaz', async () => {
    const tk = await s.ticket(A(), [pide]);
    const given = (await cmd(A(), tk, { type: 'SET_WAITER', membershipId: b.membershipId })).ticket;
    await A().post(`/pos/tickets/${tk.id}/unlock`).expect(200);
    const off = { offline: true, clientAt: new Date(Date.now() - 60_000).toISOString() };
    for (const extra of [{ type: 'SET_WAITER', membershipId: a.membershipId }, { type: 'SET_HELPERS', helperIds: [a.membershipId] }]) {
      const r = (await A().post('/pos/replay').send({ ops: [{ kind: 'COMMAND', ticketId: tk.id, body: { clientOpId: randomUUID(), version: given.version, ...extra, ...off } }] }).expect(200)).body.results[0];
      expect(r).toMatchObject({ status: 'error', error: { status: 403 } });
    }
    expect(await get(B(), tk.id)).toMatchObject({ waiterMembershipId: b.membershipId, helpers: [] });
  });

  it('telefon siparişi: müşterinin başkasındaki son siparişi tutarsız gelir, yinelenebilir; kendi siparişi tutarlı', async () => {
    const root = '/pos/terminal/delivery';
    await M().post(root + '/customer').send({ name: 'Telefon Müşterisi', kind: 'Bireysel', phone: '05000000017', address: 'Örnek adres' }).expect(201);
    const find = async (t: ReturnType<typeof A>) => (await t.post(root + '/customers').send({ query: '05000000017' }).expect(201)).body[0];
    const cust = await find(M());
    const order = (t: ReturnType<typeof A>, quantity: number) => t.post(root + '/orders').send({ clientOpId: randomUUID(), customerId: cust.id, addressId: cust.addresses[0].id, items: [{ menuItemId: pide, quantity }], orderType: 'TAKEAWAY', paymentChannel: 'CASH' }).expect(201);
    await order(B(), 3);
    const seen = (await find(A())).last;
    expect(seen).toMatchObject({ ticket: { orderType: 'TAKEAWAY', total: null }, items: [expect.objectContaining({ menuItemId: pide, quantity: 3 })] });
    expect(seen).not.toHaveProperty('ticketId');
    for (const t of [B(), M()]) expect((await find(t)).last.ticket.total).toBe(37_035);
    await order(A(), 2);
    expect((await find(A())).last.ticket.total).toBe(24_690);
  });

  it('paket panosu: sınırlı kişi başka kuryenin topladığı nakdi görmez, kendininkini görür', async () => {
    const add = async (p: Person, cashNow: number) => db.query(
      `INSERT INTO pos_courier_shifts (id, account_id, branch_id, membership_id, name, cash) SELECT gen_random_uuid(), account_id, id, $2, 'Kurye', $3 FROM branches WHERE id = $1`, [s.A.branchId, p.membershipId, cashNow]);
    await add(a, 1_111); await add(b, 22_222);
    const cashOf = async (t: ReturnType<typeof A>) => Object.fromEntries((await t.get('/pos/terminal/delivery').expect(200)).body.couriers.map((x: any) => [x.membershipId, x.cash]));
    expect(await cashOf(A())).toEqual({ [a.membershipId]: 1_111, [b.membershipId]: null });
    expect(await cashOf(M())).toEqual({ [a.membershipId]: 1_111, [b.membershipId]: 22_222 });
  });

  it('geçiş: yalnız iade yapan rol ve kişiye özel yetki de bugünkü görüşünü korur', async () => {
    const sql = readFileSync(join(__dirname, '../prisma/migrations/20270301191510_pos_kendi_adisyonu/migration.sql'), 'utf8');
    const iade = await role('Geçiş öncesi iade', ['STOCK_VIEW']);
    await db.query('BEGIN');
    try {
      await db.query(`UPDATE role_permissions SET permission = 'POS_REFUND' WHERE role_id = $1`, [iade.id]);
      await db.query(`INSERT INTO member_permission_overrides (id, account_id, membership_id, permission, effect, scope, expires_at, created_at, updated_at)
        SELECT gen_random_uuid(), account_id, id, 'POS_SELL', 'GRANT', 'BRANCH', '2099-05-06T00:00:00Z', now(), now() FROM memberships WHERE id = $1`, [a.membershipId]);
      await db.query(sql);
      expect((await db.query(`SELECT scope FROM role_permissions WHERE permission = 'POS_TICKETS_ALL' AND role_id = $1`, [iade.id])).rows).toEqual([{ scope: 'BRANCH' }]);
      const o = (await db.query(`SELECT effect, scope, expires_at FROM member_permission_overrides WHERE membership_id = $1 AND permission = 'POS_TICKETS_ALL'`, [a.membershipId])).rows;
      expect(o).toEqual([{ effect: 'GRANT', scope: 'BRANCH', expires_at: new Date('2099-05-06T00:00:00Z') }]);
    } finally { await db.query('ROLLBACK'); }
  });

  it('geçiş: satış yapan her rol en geniş kapsamıyla yeni izni alır; ikinci çalıştırma bir şeyi değiştirmez', async () => {
    const sql = readFileSync(join(__dirname, '../prisma/migrations/20270301191510_pos_kendi_adisyonu/migration.sql'), 'utf8');
    const eski = await role('Geçiş öncesi satış', ['POS_SELL', 'STOCK_VIEW']);
    const depo = await role('Geçiş öncesi depo', ['STOCK_VIEW']);
    await db.query('BEGIN');
    try {
      await db.query(`UPDATE role_permissions SET scope = 'BUSINESS' WHERE role_id = $1 AND permission = 'POS_SELL'`, [eski.id]);
      const read = async () => (await db.query(`SELECT role_id, scope FROM role_permissions WHERE permission = 'POS_TICKETS_ALL' AND role_id = ANY($1::uuid[])`, [[eski.id, depo.id]])).rows;
      expect(await read()).toEqual([]);
      await db.query(sql);
      expect(await read()).toEqual([{ role_id: eski.id, scope: 'BUSINESS' }]);
      await db.query(sql);
      expect(await read()).toHaveLength(1);
      expect((await db.query(`SELECT relforcerowsecurity f FROM pg_class WHERE relname IN ('role_permissions','member_permission_overrides')`)).rows).toEqual([{ f: true }, { f: true }]);
    } finally { await db.query('ROLLBACK'); }
  });
});

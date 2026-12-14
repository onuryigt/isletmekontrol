/**
 * POS-6 garson çağrısı ve terminal olay akışı uçtan uca: çağrı yalnız
 * "garson çağrısı alır" ayarı açık terminale gider; aynı masada açık çağrı
 * yinelenmez; yanıt süresi ve rapor; masadaki zil (`pressButton`); "marş
 * hazır" yalnız garson terminallerine (KDS'e değil).
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';

import { pressButton } from '../src/pos/kitchen/waiter-calls.service';
import { kitchenApp, kitchenItems, kitchenSetup, openSse, sleep, SseStream } from './pos6-kit';

jest.setTimeout(120_000);

describe('POS-6 garson çağrısı', () => {
  let app: INestApplication;
  let port: number;
  let db: Client;
  let S: Awaited<ReturnType<typeof kitchenSetup>>;
  let salon: { id: string; deviceToken: string };
  let sSalon: string;
  let sKds: string;
  const streams: SseStream[] = [];
  const open = async (deviceToken: string, session: string) => {
    const s = await openSse(port, '/pos/terminal-events/stream', { Authorization: `Bearer ${deviceToken}`, 'X-Pos-Session': session });
    streams.push(s);
    expect(s.status).toBe(200);
    return s;
  };

  beforeAll(async () => {
    const k = await kitchenApp();
    app = k.app;
    port = k.port;
    db = k.db;
    S = await kitchenSetup(app, 'Zilli Lokanta');
    salon = await S.kit.pairedTerminal(S.A, S.A.branchId, 'Salon tableti');
    await S.admin().patch(`/pos/terminals/${salon.id}`).send({ settings: { waiterCalls: true, waiterCallBell: true } }).expect(200);
    sSalon = await S.kit.login(salon.deviceToken, S.waiter.membershipId, '1357');
    sKds = await S.kit.login(S.kdsT.deviceToken, S.waiter.membershipId, '1357');
  });
  afterAll(async () => {
    streams.forEach((s) => s.close());
    await db?.end();
    await app?.close();
  });

  it('çağrı yalnız garson çağrısı alan terminale gider; yinelenmez; yanıt süresi kaydedilir', async () => {
    const kasa = await open(S.till.deviceToken, (await S.kit.login(S.till.deviceToken, S.waiter.membershipId, '1357')) as string);
    const tablet = await open(salon.deviceToken, sSalon);
    expect((await kasa.waitFor((e) => e.event === 'hello')).data).toMatchObject({ role: 'CASHIER', waiterCalls: false });
    expect((await tablet.waitFor((e) => e.event === 'hello')).data).toMatchObject({ waiterCalls: true, waiterCallBell: true });
    const created = (await S.W().post('/pos/waiter-calls').send({ tableId: S.tables.M1, kind: 'BILL' }).expect(200)).body;
    expect(created).toMatchObject({ duplicate: false, call: { tableName: 'M1', kind: 'BILL', kindLabel: 'Hesap', source: 'TERMINAL', status: 'OPEN' } });
    const ev = await tablet.waitFor((e) => e.event === 'waiter_call');
    expect(ev.data.data).toMatchObject({ action: 'CREATED', call: { id: created.call.id } });
    await sleep(300);
    expect(kasa.events.some((e) => e.event === 'waiter_call')).toBe(false);
    // Aynı masada açık çağrı: yenisi açılmaz.
    expect((await S.W().post('/pos/waiter-calls').send({ tableId: S.tables.M1, kind: 'BILL' }).expect(200)).body).toMatchObject({ duplicate: true, call: { id: created.call.id } });
    await sleep(50);
    const ack = (await S.kit.terminal(salon.deviceToken, sSalon).post(`/pos/waiter-calls/${created.call.id}/ack`).expect(200)).body;
    expect(ack.call).toMatchObject({ status: 'ACK', ackByName: 'Ali Garson' });
    expect(ack.call.responseMs).toBeGreaterThan(0);
    await tablet.waitFor((e) => e.event === 'waiter_call' && e.data.data.action === 'ACK');
    const done = (await S.W().post(`/pos/waiter-calls/${created.call.id}/done`).expect(200)).body;
    expect(done.call).toMatchObject({ status: 'DONE', responseMs: ack.call.responseMs });
    expect((await S.W().get('/pos/waiter-calls').expect(200)).body.calls).toEqual([]);
    expect((await S.W().post(`/pos/waiter-calls/${created.call.id}/ack`).expect(409)).body.code).toBe('POS_CALL_CLOSED');
    const report = (await S.admin().get('/pos/waiter-calls/report').query({ branchId: S.A.branchId }).expect(200)).body;
    expect(report.total).toMatchObject({ count: 1, answered: 1, avgResponseMs: ack.call.responseMs });
  });

  it('masadaki zil: düğme kodu → masa → çağrı (kaynak BELL); tanımsız düğme null', async () => {
    const tablet = streams[1];
    const btn = (await S.admin().post('/pos/call-buttons').send({ branchId: S.A.branchId, code: 'ZIL-2', tableId: S.tables.M2, kind: 'WAITER' }).expect(201)).body;
    expect((await S.admin().post('/pos/call-buttons').send({ branchId: S.A.branchId, code: 'ZIL-2' }).expect(409)).body.code).toBe('POS_BUTTON_CODE_TAKEN');
    const r = await pressButton(S.A.accountId, S.A.branchId, 'ZIL-2');
    expect(r).toMatchObject({ duplicate: false, call: { tableName: 'M2', source: 'BELL', buttonCode: 'ZIL-2', kind: 'WAITER' } });
    await tablet.waitFor((e) => e.event === 'waiter_call' && e.data.data.call.source === 'BELL');
    expect(await pressButton(S.A.accountId, S.A.branchId, 'YOK')).toBeNull();
    const list = (await S.admin().get('/pos/call-buttons').query({ branchId: S.A.branchId }).expect(200)).body.buttons;
    expect(list).toEqual([expect.objectContaining({ id: btn.id, tableName: 'M2', lastPressedAt: expect.any(String) })]);
  });

  it('"marş hazır" garson terminaline gider, KDS terminaline gitmez', async () => {
    const tablet = streams[1];
    const kdsStream = await open(S.kdsT.deviceToken, sKds);
    await kdsStream.waitFor((e) => e.event === 'hello');
    await S.station('Sıcak', { isDefault: true });
    await S.printSettings({ coursesEnabled: true });
    const corba = await S.item({ name: 'Çorba', price: 8_000 });
    let t = await S.ticket(S.W(), [corba], { table: 'M3', save: false });
    t = (await S.cmd(S.W(), t, { type: 'ASSIGN_COURSE', lineIds: [t.lines[0].id], course: 1 })).ticket;
    await S.W().post(`/pos/tickets/${t.id}/unlock`).expect(200);
    const [item] = await kitchenItems(db, t.id);
    await S.K().post(`/pos/kds/items/${item.id}/status`).send({ status: 'READY', version: item.version }).expect(200);
    const ev = await tablet.waitFor((e) => e.event === 'course_ready');
    expect(ev.data.data).toMatchObject({ ticketId: t.id, tableName: 'M3', course: 1, courseName: 'Başlangıç' });
    await sleep(300);
    expect(kdsStream.events.some((e) => e.event === 'course_ready')).toBe(false);
  });
});

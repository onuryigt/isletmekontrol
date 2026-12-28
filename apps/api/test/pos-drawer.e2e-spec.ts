/**
 * POS-6 para çekmecesi: elle (satışsız) açma POS_CASH_DRAWER ister ve her
 * açılış kayıtlıdır; clientRequestId ile idempotent; köprü yoksa NO_BRIDGE
 * olarak kaydedilir; ödeme yönteminin `openDrawer` bayrağıyla açma (SALE);
 * terminalin kendi köprüsü tercih edilir; panelde kayıt ve satışsız sayısı.
 */
import { randomUUID } from 'node:crypto';

import { PrismaService } from '../src/db/prisma.service';
import { drawerSummary, openDrawerForPayment } from '../src/pos/printing/drawer.service';
import { until } from './pos6-kit';
import { BridgeStream, openBridgeStream, printApp, printSetup, sleep } from './pos6-print-kit';

jest.setTimeout(120_000);

describe('POS-6 para çekmecesi', () => {
  let env: Awaited<ReturnType<typeof printApp>>;
  let S: Awaited<ReturnType<typeof printSetup>>;
  let s: BridgeStream;
  let answered = 0;

  /** Sahte köprü: gelen her DRAWER_OPEN komutuna "açıldı" der. */
  function autoAnswer(stream: BridgeStream, bridgeToken: string) {
    const kit = S.kit;
    const seen = new Set<string>();
    const timer = setInterval(() => {
      for (const e of stream.events) {
        if (e.event !== 'command' || seen.has(e.data.id)) continue;
        seen.add(e.data.id);
        answered += 1;
        void kit
          .terminal(bridgeToken)
          .post(`/pos/bridge/commands/${e.data.id}/result`)
          .send({ ok: true })
          .then((r) => r);
      }
    }, 20);
    return () => clearInterval(timer);
  }

  beforeAll(async () => {
    env = await printApp();
    S = await printSetup(env.app, 'Çekmece Kafe');
    await S.B()
      .post('/pos/bridge/hello')
      .send({ capabilities: { print: [], drawer: true } })
      .expect(200);
    s = await openBridgeStream(env.port, S.bridgeT.deviceToken);
    await s.waitFor((e) => e.event === 'hello');
  });
  afterAll(async () => {
    s?.close();
    await env.app?.close();
  });

  it('elle açma yetki ister; yetkili açar, kayıtlı; aynı istek iki kez açmaz', async () => {
    const stop = autoAnswer(s, S.bridgeT.deviceToken);
    try {
      const denied = await S.T().post('/pos/drawer/open').send({ reason: 'NO_SALE', clientRequestId: randomUUID() }).expect(403);
      expect(denied.body.code).toBe('POS_DRAWER_NOT_ALLOWED');
      expect(s.events.filter((e) => e.event === 'command')).toHaveLength(0);
      await S.L().post('/pos/drawer/open').send({ reason: 'SALE', clientRequestId: randomUUID() }).expect(400);

      const clientRequestId = randomUUID();
      const r = (await S.L().post('/pos/drawer/open').send({ reason: 'NO_SALE', note: 'bozuk para', clientRequestId }).expect(200)).body;
      expect(r).toMatchObject({
        type: 'DRAWER_OPEN',
        status: 'OK',
        ok: true,
        reason: 'NO_SALE',
        bridgeTerminalId: S.bridgeT.id,
      });
      const cmd = s.events.find((e) => e.event === 'command' && e.data.id === r.id)!;
      expect(cmd.data).toMatchObject({
        type: 'DRAWER_OPEN',
        payload: { reason: 'NO_SALE' },
      });
      const again = (await S.L().post('/pos/drawer/open').send({ reason: 'NO_SALE', clientRequestId }).expect(200)).body;
      expect(again).toMatchObject({ id: r.id, duplicate: true, status: 'OK' });
      await sleep(100);
      expect(s.events.filter((e) => e.event === 'command')).toHaveLength(1);
    } finally {
      stop();
    }
  });

  it('ödeme yöntemi bayrağıyla açma (SALE, yetki istemez); bayrak kapalıysa 400', async () => {
    const stop = autoAnswer(s, S.bridgeT.deviceToken);
    try {
      const cash = (
        await S.admin()
          .post('/pos/payment-methods')
          .send({
            businessId: S.A.businessId,
            kind: 'CASH',
            name: 'Nakit Çekmece',
            openDrawer: true,
          })
          .expect(201)
      ).body;
      const card = (
        await S.admin()
          .post('/pos/payment-methods')
          .send({
            businessId: S.A.businessId,
            kind: 'CARD',
            name: 'Kart Çekmecesiz',
          })
          .expect(201)
      ).body;
      const ticket = (await S.T().post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
      const request = () => S.T().post('/pos/drawer/payment').send({ ticketId: ticket.id, paymentMethodId: cash.id, clientRequestId: randomUUID() });
      expect((await request().expect(400)).body.code).toBe('POS_DRAWER_PAYMENT_REQUIRED');
      const item = (await S.admin().post('/pos/menu/items').send({ businessId: S.A.businessId, name: 'Deneme ürünü', price: 1000, taxRateBp: 1000 }).expect(201)).body;
      const added = (await S.kit.cmd(S.T(), ticket, { type: 'ADD_ITEM', menuItemId: item.id })).ticket;
      await S.kit.cmd(S.T(), added, { type: 'PAY', paymentMethodId: cash.id });
      await until(async () => (await S.admin().get('/pos/drawer/log?branchId=' + S.A.branchId).expect(200)).body.items,
        rows => rows.some((r: { ticketId: string; status: string }) => r.ticketId === ticket.id && r.status === 'OK'));
      const r = (await request().expect(200)).body;
      expect(r).toMatchObject({ status: 'OK', reason: 'SALE', duplicate: true });
      expect((await S.T().post('/pos/drawer/payment').send({ ticketId: ticket.id, paymentMethodId: card.id }).expect(400)).body.code).toBe('POS_DRAWER_NOT_FLAGGED');
      expect((await S.T().post('/pos/drawer/payment').send({ ticketId: randomUUID(), paymentMethodId: cash.id }).expect(404)).body.code).toBe('POS_TICKET_NOT_FOUND');
      // Sunucu tarafı işlev (POS-5 ödeme akışı için).
      const term = await env.app.get(PrismaService).run({ accountId: S.A.accountId }, (tx) => tx.posTerminal.findUniqueOrThrow({ where: { id: S.till.id } }));
      const fn = await openDrawerForPayment(
        {
          accountId: S.A.accountId,
          businessId: S.A.businessId,
          branchId: S.A.branchId,
          terminalId: term.id,
          terminalName: term.name,
          branchName: 'Merkez',
          businessName: 'Çekmece Kafe',
          timezone: 'Europe/Istanbul',
          currency: 'TRY',
        },
        ticket.id,
        cash.id,
      );
      expect(fn).toMatchObject({ id: r.id, status: 'OK', reason: 'SALE', duplicate: true });
    } finally {
      stop();
    }
  });

  it('köprü yoksa açılış NO_BRIDGE olarak kaydedilir; terminalin kendi köprüsü tercih edilir', async () => {
    s.close();
    await sleep(200);
    const r = (await S.L().post('/pos/drawer/open').send({ reason: 'NO_SALE', clientRequestId: randomUUID() }).expect(200)).body;
    expect(r).toMatchObject({
      status: 'NO_BRIDGE',
      errorCode: 'NO_BRIDGE',
      ok: false,
    });
    s = await openBridgeStream(env.port, S.bridgeT.deviceToken);
    await s.waitFor((e) => e.event === 'hello');
    // Kasa terminalinin köprüsü başka (bağlı olmayan) bir terminal: o köprü yoksa şubedeki köprüye düşülmez.
    const other = await S.kit.pairedTerminal(S.A, S.A.branchId, 'Kasa 2 köprüsü');
    await S.admin().patch(`/pos/terminals/${S.till.id}`).send({ bridgeTerminalId: other.id }).expect(200);
    const r2 = (await S.L().post('/pos/drawer/open').send({ reason: 'CASH_OUT', clientRequestId: randomUUID() }).expect(200)).body;
    expect(r2).toMatchObject({
      status: 'NO_BRIDGE',
      error: 'Bu terminalin köprüsü bağlı değil.',
    });
    await S.admin().patch(`/pos/terminals/${S.till.id}`).send({ bridgeTerminalId: S.bridgeT.id }).expect(200);
    const stop = autoAnswer(s, S.bridgeT.deviceToken);
    try {
      const r3 = (await S.L().post('/pos/drawer/open').send({ reason: 'NO_SALE', clientRequestId: randomUUID() }).expect(200)).body;
      expect(r3).toMatchObject({
        status: 'OK',
        bridgeTerminalId: S.bridgeT.id,
      });
    } finally {
      stop();
    }
  });

  it('panelde çekmece kaydı ve satışsız açılış sayısı (X/Z için); yetkisiz 403', async () => {
    const log = (await S.admin().get(`/pos/drawer/log?branchId=${S.A.branchId}`).expect(200)).body;
    expect(log.summary).toMatchObject({
      noSale: 3,
      noSaleOpened: 2,
      sale: 1,
      cashOut: 1,
      failed: 2,
    });
    expect(log.items[0]).toMatchObject({
      reason: 'NO_SALE',
      status: 'OK',
      staffName: 'Selin Sorumlu',
      terminalName: 'Kasa 1',
    });
    expect(log.items.find((i: any) => i.note === 'bozuk para')).toBeTruthy();
    await S.kit.api(S.cashier).get(`/pos/drawer/log?branchId=${S.A.branchId}`).expect(403);
    const sum = await env.app.get(PrismaService).run({ accountId: S.A.accountId }, (tx) => drawerSummary(tx, S.A.branchId, new Date(Date.now() - 3_600_000), new Date(Date.now() + 60_000)));
    expect(sum.noSale).toBe(3);
    expect(answered).toBeGreaterThanOrEqual(3);
  });

  it('sebep, kişi, tarih ve şubeye göre süzer; adisyon numarası ve ödeme yöntemi adı gelir', async () => {
    const log = async (q: object) => (await S.admin().get('/pos/drawer/log').query(q).expect(200)).body;
    const branchId = S.A.branchId;
    const all = await log({ branchId });
    expect(all.total).toBe(all.items.length);
    const noSale = await log({ branchId, reason: 'NO_SALE' });
    expect(noSale.items.map((i: any) => i.reason)).toEqual(['NO_SALE', 'NO_SALE', 'NO_SALE']);
    expect(noSale).toMatchObject({ total: 3, summary: all.summary });
    const sale = (await log({ branchId, reason: 'SALE' })).items[0];
    expect(sale).toMatchObject({ ticketNumber: expect.any(Number), paymentMethodName: 'Nakit Çekmece', branchId, branchName: expect.any(String) });

    const person = all.staff.find((p: any) => p.name === 'Selin Sorumlu');
    const hers = await log({ branchId, staffId: person.id });
    expect(hers.items.every((i: any) => i.staffId === person.id)).toBe(true);
    expect(hers).toMatchObject({ total: person.count, summary: { total: person.count } });

    // Şube verilmeyince yetkili olunan bütün şubeler; eski kayıt yalnız aralığı seçilince gelir.
    expect((await log({ businessId: S.A.businessId })).total).toBe(all.total);
    await env.app.get(PrismaService).run({ accountId: S.A.accountId }, (tx) => tx.posDeviceCommand.update({ where: { id: sale.id }, data: { createdAt: new Date('2026-03-05T10:00:00Z') } }));
    expect((await log({ branchId, reason: 'SALE' })).total).toBe(0);
    const march = await log({ from: '2026-03-01', to: '2026-04-01' });
    expect(march).toMatchObject({ total: 1, summary: { total: 1, sale: 1 } });
    expect((await log({ from: '2026-03-01', to: '2026-04-01', skip: 1 })).items).toEqual([]);
    await S.admin().get('/pos/drawer/log').query({ branchId, from: '2024-01-01', to: '2026-01-01' }).expect(400);
    await S.admin().get('/pos/drawer/log').query({ branchId, reason: 'BOZUK' }).expect(400);
    await S.kit.api(S.cashier).get('/pos/drawer/log').expect(403);
  });

  it('ödeme kimliği verilirse son ödemeye değil o ödemeye bakar', async () => {
    const cash = (await S.admin().post('/pos/payment-methods').send({ businessId: S.A.businessId, kind: 'CASH', name: 'Nakit İki Ödeme', openDrawer: true }).expect(201)).body;
    const item = (await S.admin().post('/pos/menu/items').send({ businessId: S.A.businessId, name: 'İki ödemeli ürün', price: 1000, taxRateBp: 1000 }).expect(201)).body;
    let ticket = (await S.T().post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    ticket = (await S.kit.cmd(S.T(), ticket, { type: 'ADD_ITEM', menuItemId: item.id })).ticket;
    ticket = (await S.kit.cmd(S.T(), ticket, { type: 'PAY', paymentMethodId: cash.id, mode: 'AMOUNT', amount: 400 })).ticket;
    ticket = (await S.kit.cmd(S.T(), ticket, { type: 'PAY', paymentMethodId: cash.id })).ticket;
    const [one, two] = ticket.payments;
    const open = (paymentId: string) => S.T().post('/pos/drawer/payment').send({ ticketId: ticket.id, paymentMethodId: cash.id, paymentId });
    const first = (await open(one.id).expect(200)).body;
    const second = (await open(two.id).expect(200)).body;
    expect(first.id).not.toBe(second.id);
    expect((await open(one.id).expect(200)).body).toMatchObject({ id: first.id, duplicate: true });
    expect((await open(randomUUID()).expect(400)).body.code).toBe('POS_DRAWER_PAYMENT_REQUIRED');
  });
});

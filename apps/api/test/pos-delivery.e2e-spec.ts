import type { INestApplication } from '@nestjs/common';
import { addDays, localClock, zonedInstant } from '../src/common/clock';
import { readZip } from '../src/pos-hub/zip';
import { PrismaService } from '../src/db/prisma.service';
import { DeliveryClock } from '../src/pos/delivery/dispatch';
import { defaults } from '../src/pos/delivery/settings';
import { PosEventsService, type PosEvent } from '../src/pos/events.service';
import { createTestApp } from './helpers';
import { DeliveryKit, deliveryKit } from './pos-delivery-kit';

jest.setTimeout(120000);
describe('POS-7 · telefon, paket, kurye hesabı ve şube sınırı', () => {
  let app: INestApplication, a: DeliveryKit, b: DeliveryKit;
  beforeAll(async () => {
    app = await createTestApp(); a = await deliveryKit(app); b = await deliveryKit(app, 'İkinci deneme şubesi');
  });
  afterAll(async () => app?.close());
  it('çoklu adres, XLSX dışa aktarma, telefonla bulma ve silme', async () => {
    await a.save('/import', { rows: [a.customer, { ...a.customer, address: 'İkinci adres' }] });
    const r = await a.post('/customers', { query: 'Bireysel' });
    expect(r.body).toHaveLength(1);
    expect(r.body[0].addresses).toHaveLength(2);
    const id = r.body[0].addresses[0].id;
    await a.post('/customer', { ...a.customer, addressId: id, address: 'Güncel adres' });
    const x = await a.api.get(a.panel + '/export').expect(200);
    expect(x.headers['content-type']).toContain('spreadsheetml');
    await a.post('/address/' + id + '/remove', {});
    expect((await a.post('/customers', { query: '905000000000' })).body[0].addresses).toHaveLength(1);
  });
  it('inen XLSX her adresi kendi satırında taşır ve başka şubeye yüklenince aynı müşteriler oluşur', async () => {
    const cells = (xml: string) => [...xml.matchAll(/<row [^>]*>(.*?)<\/row>/gs)].map(([, row]) => [...row.matchAll(/<c r="([A-Z]+)\d+"[^>]*?(?:\/>|>(.*?)<\/c>)/gs)]
      .reduce<string[]>((out, [, col, body]) => { out[col.charCodeAt(0) - 65] = (body ?? '').replace(/<[^>]+>/g, ''); return out; }, []));
    const sheet = async (k: DeliveryKit) => {
      const x = await k.api.get(k.panel + '/export').buffer(true).parse((r, cb) => { const parts: Buffer[] = []; r.on('data', (c: Buffer) => parts.push(c)); r.on('end', () => cb(null, Buffer.concat(parts))); }).expect(200);
      return cells(readZip(x.body as Buffer).find((e) => e.name === 'xl/worksheets/sheet1.xml')!.data.toString('utf8')).map((row) => Array.from({ length: 8 }, (_, i) => row[i] ?? ''));
    };
    const c = await deliveryKit(app, 'Dosya şubesi'), d = await deliveryKit(app, 'Dosya alan şube');
    const ece = { name: 'Ece Örnek', kind: 'Kurumsal', phone: '0533 000 00 11' };
    await c.save('/import', { rows: [
      { ...ece, address: 'Birinci Sk. 1', note: 'Kat 2', location: 'Moda', label: 'Ev', contact: '0533 000 00 12' },
      { ...ece, address: 'İkinci Cd. 5', label: 'İş' }, { name: 'Gel Al', kind: 'Bireysel', phone: '0533 000 00 13' },
    ] });
    const [head, ...rows] = await sheet(c);
    expect(head).toEqual(['Ad', 'Tip', 'Telefon', 'Adres', 'Not', 'Konum', 'Adres adı', 'İrtibat telefonu']);
    expect(rows.sort((x, y) => x[3].localeCompare(y[3], 'tr'))).toEqual([
      ['Gel Al', 'Bireysel', '905330000013', '', '', '', '', ''],
      ['Ece Örnek', 'Kurumsal', '905330000011', 'Birinci Sk. 1', 'Kat 2', 'Moda', 'Ev', '905330000012'],
      ['Ece Örnek', 'Kurumsal', '905330000011', 'İkinci Cd. 5', '', '', 'İş', ''],
    ]);
    // Panelin yükleme sırasında gönderdiği biçim: boş adres hiç gönderilmez.
    await d.save('/import', { rows: rows.map(([name, kind, phone, address, note, location, label, contact]) => ({ name, kind, phone, address: address || undefined, note, location, label, contact })) });
    expect((await sheet(d)).slice(1).sort((x, y) => x[3].localeCompare(y[3], 'tr'))).toEqual(rows);
  });
  it('yarıda kalan adres dosyası baştan yüklenince ikinci müşteri ya da adres açılmaz', async () => {
    const k = await deliveryKit(app, 'Yarım dosya şubesi');
    const rows = [
      { name: 'Ece Örnek', kind: 'Kurumsal', phone: '905330000021', address: 'Birinci Sk. 1', note: '', location: '', label: 'Ev', contact: '' },
      { name: 'Ece Örnek', kind: 'Kurumsal', phone: '905330000021', address: 'İkinci Cd. 5', note: '', location: '', label: 'İş', contact: '' },
      { name: 'Gel Al', kind: 'Bireysel', phone: '905330000022', note: '', location: '', label: '', contact: '' },
      { name: 'Can Örnek', kind: 'Bireysel', phone: '905330000023', address: 'Üçüncü Sk. 7', note: '', location: '', label: '', contact: '' },
    ];
    const list = async () => (await k.post('/customers', { query: '' })).body.map((c: { id: string; name: string; addresses: { id: string }[] }) => [c.id, c.name, c.addresses.map((x) => x.id).sort()]);
    await k.save('/import', { rows: rows.slice(0, 3) });
    const partial = await list();
    // Düşen parçadan hiçbir satır kalmaz: son satır geçersizken geçerli satır da yazılmaz.
    await k.save('/import', { rows: [rows[3], { ...rows[3], phone: '0212 000 00 00' }] }, 400);
    expect(await list()).toEqual(partial);
    await k.save('/import', { rows: rows.slice(0, 3) });
    await k.save('/import', { rows: rows.slice(3) });
    const full = await list();
    expect(full).toEqual(expect.arrayContaining(partial));
    expect(full.map(([, name, addresses]: [string, string, string[]]) => [name, addresses.length]).sort()).toEqual([['Can Örnek', 1], ['Ece Örnek', 2], ['Gel Al', 0]]);
  });
  it('gelen çağrı ve kapalı cihaz bildirimi bir kez, jeton hatası üç kez', async () => {
    const bad = await a.post('/push', { token: 'fake-error' });
    expect(bad.body).toEqual({ registered: false, attempts: 3 });
    await a.post('/push', { token: 'deneme-jetonu' });
    const { id } = (await a.post('/incoming', { phone: a.customer.phone })).body;
    expect((await a.get('/inbox')).body.calls).toContainEqual(expect.objectContaining({ id, phone: '905000000000' }));
    await a.post('/answer/' + id, {});
    const dto = a.order();
    const created = await a.post('/orders', dto);
    expect((await a.post('/orders', dto)).body.duplicate).toBe(true);
    const sent = [...a.drivers.push.sent.values()].filter(r => r.terminalId === a.terminal.id);
    expect(sent.map(s => s.id)).toEqual([id, created.body.id]);
  });
  it('sade pakette süre ve vardiya gerekmez, kapalı planlama uygulanır', async () => {
    expect((await a.get()).body.branch).toMatchObject({ assign: false, requireMinutes: false, scheduledOrders: false });
    await a.post('/orders', a.order({ promisedLocal: '2099-01-01T19:30' }), 403);
    const { id } = (await a.post('/orders', a.order({ ...await a.address(), orderType: 'DELIVERY' }))).body;
    await a.act(id, 'approve');
    await a.act(id, 'prepared');
    await a.act(id, 'call', {}, 409);
    await a.act(id, 'handover');
    await a.act(id, 'deliver');
  });
  it('dış kurye kendi bağlantısıyla, personel vardiyası olmadan çalışır', async () => {
    const dto = a.order({ ...await a.address(), orderType: 'DELIVERY', courier: 'MAXIJETT' });
    await a.post('/orders', dto, 409);
    await a.platform({ platform: 'MAXIJETT' });
    const { id } = (await a.post('/orders', dto)).body;
    await a.act(id, 'approve');
    await a.act(id, 'prepared');
    await a.act(id, 'call');
    await a.act(id, 'handover');
    await a.act(id, 'deliver');
  });
  it('nakit teslimatın zaman çizelgesi ve kapanışı, tahsilat bir kez', async () => {
    const membershipId = a.membershipId;
    await a.save('/settings', { ...defaults.branch, assign: true, couriers: [membershipId] });
    const shift = (await a.post('/shift/open', { membershipId })).body;
    await a.save('/settings', defaults.branch, 409);
    const { id } = (await a.post('/orders', a.order({ ...await a.address(), orderType: 'DELIVERY' }))).body;
    const spy = jest.spyOn(a.drivers.payment, 'collect');
    await a.act(id, 'deliver', {}, 409);
    await a.act(id, 'approve', { minutes: 15 });
    await a.act(id, 'prepared');
    await a.act(id, 'call', { shiftId: shift.id });
    await a.post('/shift/close', { membershipId }, 409);
    await a.act(id, 'handover'); await a.act(id, 'arrive'); await a.act(id, 'deliver');
    await a.act(id, 'deliver', {}, 409);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0][1]).toMatchObject({ paymentChannel: 'CASH', amount: 10000, alreadyPaid: false });
    spy.mockRestore();
    expect((await a.post('/shift/close', { membershipId })).body.cash).toBe(10000);
    const r = (await a.api.get(a.panel + '/orders').expect(200)).body;
    expect(r.closing.cashFromCouriers).toBe(10000);
    expect(r.closing.payments).toHaveLength(3);
    expect(r.orders.find((o: { id: string }) => o.id === id).timeline.map((t: { action: string }) => t.action)).toEqual(['create', 'approve', 'prepared', 'call', 'handover', 'arrive', 'deliver']);
  });
  it('pano adisyonun gerçek durumunu paketin adımından ayrı yazar: yeni ve onaylı paket açık, teslim edilen ödenmiş, reddedilen iptal', async () => {
    const k = await deliveryKit(app, 'Adisyon durumu şubesi');
    const create = async () => (await k.post('/orders', k.order())).body.id as string;
    const row = async (id: string) => (await k.get()).body.orders.find((o: { id: string }) => o.id === id) as { status: string; ticketStatus: string; nextActions: string[] };
    const paid = await create(), rejected = await create();
    expect(await row(paid)).toMatchObject({ status: 'PENDING', ticketStatus: 'OPEN' });
    await k.act(paid, 'approve');
    expect((await row(paid)).ticketStatus).toBe('OPEN');
    await k.act(paid, 'prepared');
    await k.act(paid, 'deliver');
    expect(await row(paid)).toMatchObject({ status: 'DELIVERED', ticketStatus: 'PAID', nextActions: [] });
    await k.act(rejected, 'reject', { reason: 'Ürün tükendi' });
    expect(await row(rejected)).toMatchObject({ ticketStatus: 'CANCELLED', nextActions: [] });
    expect((await k.api.get(`${k.panel}/history/${paid}`).expect(200)).body.ticketStatus).toBe('PAID');
  });

  it('hesabı kasada kapanmış pakette tahsilat ve fiş hiç başlamaz', async () => {
    const k = await deliveryKit(app, 'Kapanmış hesap şubesi');
    const prisma = app.get(PrismaService);
    for (const status of ['PAID', 'CANCELLED', 'MERGED'] as const) {
      const id = (await k.post('/orders', k.order())).body.id as string;
      await k.act(id, 'approve'); await k.act(id, 'prepared');
      const { ticketId } = (await k.get()).body.orders.find((o: { id: string }) => o.id === id);
      await prisma.run({ accountId: k.accountId }, (tx) => tx.posTicket.update({ where: { id: ticketId }, data: { status, closedAt: new Date() } }));
      const collect = jest.spyOn(k.drivers.payment, 'collect'), issue = jest.spyOn(k.drivers.fiscal, 'issue');
      expect((await k.act(id, 'deliver', {}, 409)).body.code).toBe('TICKET_CLOSED');
      // Sayı karşılaştırılır: çağrı kaydı veritabanı bağlantısını taşır, yazdırılamaz.
      expect([collect.mock.calls.length, issue.mock.calls.length]).toEqual([0, 0]);
      collect.mockRestore(); issue.mockRestore();
    }
    // Bir kısmı kasada ödenmiş açık hesapta da kapıda tam tutar çekilmez.
    const id = (await k.post('/orders', k.order())).body.id as string;
    await k.act(id, 'approve'); await k.act(id, 'prepared');
    const { ticketId } = (await k.get()).body.orders.find((o: { id: string }) => o.id === id);
    await prisma.run({ accountId: k.accountId }, (tx) => tx.posTicketPayment.create({ data: { accountId: k.accountId, ticketId, kind: 'CASH', name: 'Nakit', amount: 4000, status: 'SUCCESS', tendered: 4000, takenByMembershipId: k.membershipId, takenByName: 'Deneme Müdürü', settledAt: new Date() } }));
    const collect = jest.spyOn(k.drivers.payment, 'collect');
    expect((await k.act(id, 'deliver', {}, 409)).body.code).toBe('TICKET_UNBALANCED');
    expect(collect.mock.calls.length).toBe(0);
    collect.mockRestore();
  });

  it('kapıda kart doğrulanmazsa teslim açık kalır ve yeniden denenebilir', async () => {
    const { id } = (await a.post('/orders', a.order({ paymentChannel: 'CARD' }))).body;
    await a.act(id, 'approve', { minutes: 10 });
    await a.act(id, 'prepared');
    const spy = jest.spyOn(a.drivers.payment, 'collect').mockResolvedValueOnce(false);
    try {
      await a.act(id, 'deliver', {}, 409);
      const row = (await a.get()).body.orders.find((o: { id: string }) => o.id === id);
      expect(row).toMatchObject({ status: 'READY', collected: false });
      expect((await a.t.get('/pos/tickets/' + spy.mock.calls[0][1].ticketId).expect(200)).body.payments).toEqual([]);
      await a.act(id, 'deliver');
      const report = (await a.api.get(a.panel + '/orders').expect(200)).body;
      expect(report.closing.payments).toContainEqual({ paymentChannel: 'CARD', total: 10000 });
    } finally { spy.mockRestore(); }
  });
  it('telefonla alınan siparişe önceki veya farklı tutardaki çevrimiçi ödeme taşınamaz', async () => {
    const input = a.order({ paymentChannel: 'ONLINE' });
    for (const confirmedOnlineKurus of [undefined, 9999, 10001]) {
      const result = await a.post('/orders', { ...input, confirmedOnlineKurus }, 409);
      expect(result.body.code).toBe('DELIVERY_ONLINE_CONFIRMATION');
    }
    const confirmed = { ...input, confirmedOnlineKurus: 10000 };
    const results = await Promise.all([
      a.post('/orders', confirmed),
      a.post('/orders', { ...confirmed, items: [{ quantity: 1, menuItemId: a.line.menuItemId }] }),
    ]);
    expect(results.map(r => r.body.duplicate).sort()).toEqual([false, true]);
    const created = results.find(r => !r.body.duplicate)!.body;
    expect(results.every(r => r.body.id === created.id)).toBe(true);
    for (const changes of [
      { paymentChannel: 'CASH', confirmedOnlineKurus: undefined }, { confirmedOnlineKurus: 9999 },
      { note: 'Yeni not' }, { items: [{ ...a.line, quantity: 2 }] }, { customerId: a.line.menuItemId },
    ]) {
      const conflict = await a.post('/orders', { ...confirmed, ...changes }, 409);
      expect(conflict.body).toMatchObject({ code: 'DELIVERY_ORDER_CONFLICT', deliveryId: created.id });
    }
    expect(created).toMatchObject({ duplicate: false, total: 10000 });
    expect((await a.post('/orders', confirmed)).body).toMatchObject({ duplicate: true, id: created.id });
    await a.act(created.id, 'reject', { reason: 'Müşteri vazgeçti' });
  });
  it.each(['CASH', 'CARD', 'ONLINE'])('%s tesliminde POS ödemesi tekildir ve diğer hesaba görünmez', async paymentChannel => {
    const { id, ticketId } = (await a.post('/orders', a.order({ paymentChannel, confirmedOnlineKurus: paymentChannel === 'ONLINE' ? 10000 : undefined }))).body;
    await a.act(id, 'approve', { minutes: 10 });
    await a.act(id, 'prepared');
    await b.act(id, 'deliver', {}, 404);
    await a.act(id, 'deliver');
    await a.act(id, 'deliver', {}, 409);
    await b.t.get('/pos/tickets/' + ticketId).expect(404);
    const ticket = (await a.t.get('/pos/tickets/' + ticketId).expect(200)).body;
    expect(ticket).toMatchObject({ status: 'PAID', paidTotal: 10000, pendingTotal: 0, remaining: 0 });
    expect(ticket.payments).toEqual([expect.objectContaining({ kind: paymentChannel, source: 'DELIVERY', status: 'SUCCESS', amount: 10000 })]);
  });

  it('19.30 teslim 19.00 öncesi mutfağa düşmez, iki taramada tek çıktı', async () => {
    await a.save('/settings', { ...defaults.branch, scheduledOrders: true, requireMinutes: true });
    const zone = (await a.get()).body.timezone;
    const day = addDays(localClock(new Date(), zone).day, 1);
    const due = zonedInstant(day, 19 * 60, zone);
    const { id } = (await a.post('/orders', a.order({ promisedLocal: day + 'T19:30' }))).body;
    await a.act(id, 'approve', { minutes: 30 });
    const clock = app.get(DeliveryClock);
    await clock.run(a.accountId, new Date(+due - 1));
    expect(a.drivers.kitchenJobs.has(id)).toBe(false);
    await a.act(id, 'prepared', {}, 409);
    const send = jest.spyOn(a.drivers.kitchen, 'send');
    await clock.run(a.accountId, due); await clock.run(a.accountId, due);
    expect(send).toHaveBeenCalledTimes(1);
    expect(a.drivers.kitchenJobs.get(id)?.print).toBe(true);
    send.mockRestore();
  });
  it('fiyat enjeksiyonu ve en az sepet ihlali kayda girmez', async () => {
    await a.post('/orders', a.order({ items: [{ ...a.line, unitPrice: 1 }] }), 400);
    await a.save('/settings', { ...defaults.branch, minimum: 10001 });
    await a.post('/orders', a.order(), 400);
    await a.save('/settings', defaults.branch);
  });
  it('otomatik servis paket türü seçiliyken paket siparişe eklenir, gel-ala eklenmez; seçili değilken pakete de eklenmez', async () => {
    const auto = (serviceChargeAuto: boolean, types: string[]) => a.api.put('/pos/ops/policy').send({ businessId: a.businessId, serviceChargeType: serviceChargeAuto ? 'PERCENT' : 'NONE', serviceChargeValue: serviceChargeAuto ? 1000 : 0, serviceChargeAuto, serviceChargeOrderTypes: types, allowedDiscountRates: [], onlyDefinedDiscounts: false }).expect(200);
    // Ayrı müşteri: ortak müşterinin adres sınırı öteki testlere kalır.
    await a.post('/customer', { ...a.customer, phone: '05000000077' });
    const [c] = (await a.post('/customers', { query: '05000000077' })).body;
    const address = { customerId: c.id, addressId: c.addresses[0].id };
    const service = async (orderType: string) => {
      const { ticketId } = (await a.post('/orders', a.order({ ...(orderType === 'DELIVERY' ? address : {}), orderType }))).body;
      const t = (await a.t.get('/pos/tickets/' + ticketId).expect(200)).body;
      return [t.orderType, t.serviceChargeTotal, t.total];
    };
    await auto(true, ['DELIVERY']);
    expect(await service('DELIVERY')).toEqual(['DELIVERY', 1000, 11000]);
    expect(await service('TAKEAWAY')).toEqual(['TAKEAWAY', 0, 10000]);
    await auto(true, ['DINE_IN', 'TAKEAWAY']);
    expect(await service('DELIVERY')).toEqual(['DELIVERY', 0, 10000]);
    await auto(false, ['DINE_IN']);
  });
  it('başka hesap adresi, siparişi, fiyatı, paneli ve çağrısı okunamaz veya değiştirilemez', async () => {
    const address = await a.address();
    const { id } = (await a.post('/orders', a.order(address))).body;
    await b.api.get(a.panel).expect(404);
    expect((await b.post('/customers', { query: a.customer.phone })).body).toEqual([]);
    await b.post('/orders', b.order(address), 404);
    await b.post('/orders', b.order({ items: [a.line] }), 400);
    await b.post('/address/' + address.addressId + '/remove', {}, 404);
    await b.save('/prices', { channel: 'GETIR', target: 'item:' + a.item, price: 12 }, 404);
    await b.act(id, 'approve', { minutes: 15 }, 404);
    const call = await a.post('/incoming', { phone: a.customer.phone });
    await b.post('/answer/' + call.body.id, {}, 404);
    expect((await b.get()).body.counts.ALL).toBe(0);
    await a.kit.terminal(a.terminal.deviceToken).get(a.root).expect(401);
  });
  it('paket açılış ve ret olayları adisyon sürümünü yalnız kendi şubesine bildirir', async () => {
    const events = app.get(PosEventsService);
    const own: PosEvent[] = [], other: PosEvent[] = [];
    const stopA = events.subscribe(a.branchId, e => own.push(e));
    const stopB = events.subscribe(b.branchId, e => other.push(e));
    try {
      const { id, ticketId } = (await a.post('/orders', a.order())).body;
      const version = async () => (await a.t.get('/pos/tickets/' + ticketId).expect(200)).body.version;
      const opened = await version();
      await a.act(id, 'reject', { reason: 'Ürün tükendi' });
      const closed = await version();
      expect(closed).toBe(opened + 1);
      expect(own.filter(e => e.type === 'ticket' && e.ticketId === ticketId).map(e => e.version)).toEqual([opened, closed]);
      expect(other.some(e => e.ticketId === ticketId)).toBe(false);
      await b.t.get('/pos/tickets/' + ticketId).expect(404);
    } finally {
      stopA();
      stopB();
    }
  });
});

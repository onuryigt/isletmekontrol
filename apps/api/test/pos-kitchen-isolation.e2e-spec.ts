import { randomUUID } from 'node:crypto';
import { kitchenApp, kitchenItems, kitchenSetup, printJobs, until } from './pos6-kit';

jest.setTimeout(120_000);

describe('POS-6 hesap sınırı ve deneme çıktıları', () => {
  let env: Awaited<ReturnType<typeof kitchenApp>>;
  let first: Awaited<ReturnType<typeof kitchenSetup>>;
  let other: typeof first;
  let printerId: string, labelId: string, menuItemId: string, stationId: string;

  beforeAll(async () => {
    env = await kitchenApp();
    first = await kitchenSetup(env.app, 'Birinci deneme işletmesi');
    other = await kitchenSetup(env.app, 'İkinci deneme işletmesi');
    stationId = await first.station('Sıcak', { isDefault: true });
    printerId = await first.printer('Hazırlık', { stationId, columns: 42 });
    labelId = await first.printer('Etiket', { deviceType: 'LABEL' });
    menuItemId = await first.item({ name: 'Örnek ürün', price: 2500 });
  });
  afterAll(async () => {
    await env.db.end();
    await env.app.close();
  });

  it('başka hesap mutfak kalemini, işi, çekmeceyi ve garson çağrısını okuyamaz veya değiştiremez', async () => {
    const t = await first.ticket(first.W(), [menuItemId], { table: 'M1' });
    const [item] = await kitchenItems(env.db, t.id);
    const [job] = await printJobs(env.db, t.id);
    await other.W().get('/pos/kitchen/tickets/' + t.id).expect(404);
    await other.K().post('/pos/kds/items/' + item.id + '/status').send({ status: 'READY', version: item.version }).expect(404);
    expect((await other.K().get('/pos/kds/state').expect(200)).body.orders).toEqual([]);
    await other.admin().get('/pos/print-jobs/' + job.id).expect(404);
    await other.admin().post('/pos/print-jobs/' + job.id + '/retry').expect(404);
    await other.admin().get('/pos/drawer/log?branchId=' + first.A.branchId).expect(404);
    const { call } = (await first.W().post('/pos/waiter-calls').send({ kind: 'WATER', tableId: first.tables.M1 }).expect(200)).body;
    await other.W().post('/pos/waiter-calls/' + call.id + '/ack').expect(404);
    expect((await kitchenItems(env.db, t.id))[0].status).toBe('SENT');
  });

  it('ikinci pencere şubeyi oturumdan alır, yabancı şubenin ağ ve slayt bilgilerini yüklemez', async () => {
    const branchId = first.A.branchId;
    await first.admin().put('/pos/branch-info/' + branchId).send({ wifi: [{ ssid: 'Deneme ağı', password: 'deneme-123' }] }).expect(200);
    expect((await first.W().get('/pos/customer-display/local').expect(200)).body.wifi).toHaveLength(1);
    expect((await other.W().get('/pos/customer-display/local').query({ branchId }).expect(200)).body.wifi).toEqual([]);
  });

  it('yabancı yazıcıyı taşıyamaz, yönlendiremez ve denemede kullanamaz', async () => {
    const { businessId, branchId } = other.A;
    const local = await other.item({ name: 'İkinci ürün', price: 1200 });
    await other.admin().patch('/pos/printers/' + printerId).send({ branchId }).expect(404);
    await other.admin().put('/pos/routes').send({ businessId, items: [{ menuItemId: local, printerIds: [printerId] }] }).expect(400);
    await other.admin().post('/pos/receipt-templates/test').send({
      businessId, branchId, printerId, clientRequestId: randomUUID(), kind: 'BILL', columns: 42,
    }).expect(400);
    await other.admin().post('/pos/labels/print').send({
      branchId, printerId: labelId, clientRequestId: randomUUID(), items: [{ menuItemId: local }],
    }).expect(400);
    await first.admin().post('/pos/labels/print').send({
      branchId: first.A.branchId, printerId: labelId, clientRequestId: randomUUID(), items: [{ menuItemId: local }],
    }).expect(400);
  });

  it('düzenlenen blokların ön izlemesi sahte sürücünün çıktısıyla aynıdır, deneme bir kez basılır', async () => {
    const { businessId, branchId } = first.A;
    const template = { businessId, branchId, kind: 'KITCHEN', columns: 42, blocks: [{ type: 'ITEMS', size: 20, bold: true }] };
    const preview = (await first.admin().post('/pos/receipt-templates/preview').send(template).expect(200)).body;
    const body = { ...template, printerId, clientRequestId: randomUUID() };
    const print = () => first.admin().post('/pos/receipt-templates/test').send(body).expect(200);
    const { id } = (await print()).body;
    expect((await print()).body).toMatchObject({ id, duplicate: true });
    const job = await until(async () => (await first.admin().get('/pos/print-jobs/' + id).expect(200)).body, row => row.status === 'PRINTED');
    expect(job.content).toBe(preview.text);
    expect(job.attempts).toBe(1);
  });

  it('ödeme öncesi tutulmuş marş açıkça sonuçlandırılmalı, başarısız ödemede kayıt geri alınır', async () => {
    await first.printSettings({ coursesEnabled: true });
    const cash = (await first.admin().post('/pos/payment-methods').send({ businessId: first.A.businessId, kind: 'CASH', name: 'Deneme nakit' }).expect(201)).body;
    const second = await first.item({ name: 'Son ürün', price: 4000 });
    let ticket = await first.ticket(first.M(), [menuItemId, second], { table: 'M5', save: false });
    for (const [index, line] of ticket.lines.entries()) {
      ticket = (await first.cmd(first.M(), ticket, { type: 'ASSIGN_COURSE', lineIds: [line.id], course: index + 1 })).ticket;
    }
    ticket = (await first.cmd(first.M(), ticket, { type: 'SEND', holdCourses: true })).ticket;
    const held = (await kitchenItems(env.db, ticket.id)).find(i => i.status === 'HELD')!;
    await other.cmd(other.M(), ticket, { type: 'ASSIGN_COURSE', lineIds: [held.line_id], course: 3 }, 404);
    expect((await kitchenItems(env.db, ticket.id)).find(i => i.id === held.id)).toEqual(held);
    const pay = { type: 'PAY', paymentMethodId: cash.id };
    expect((await first.cmd(first.M(), ticket, pay, 409)).code).toBe('POS_PENDING_COURSES');
    ticket = (await first.cmd(first.M(), ticket, { type: 'SKIP_COURSE', course: 2 })).ticket;
    expect((await first.cmd(first.M(), ticket, pay)).ticket).toMatchObject({ status: 'PAID', total: 6500 });
    const state = (await first.K().get('/pos/kds/state').expect(200)).body;
    expect(state.heldCourses.some((c: {ticketId: string}) => c.ticketId === ticket.id)).toBe(false);
  });

  it('etiket kopyalarını böler ve aynı isteğin her bölümünü tek kez işler', async () => {
    const body = { branchId: first.A.branchId, printerId: labelId, clientRequestId: randomUUID(), items: [{ menuItemId, copies: 10 }] };
    const print = () => first.admin().post('/pos/labels/print').send(body).expect(200);
    const { jobs } = (await print()).body;
    expect(jobs).toHaveLength(2);
    expect((await print()).body.jobs).toEqual(jobs.map((j: { id: string }) => expect.objectContaining({ id: j.id, duplicate: true })));
  });
});

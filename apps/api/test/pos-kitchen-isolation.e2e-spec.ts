import { randomUUID } from 'node:crypto';
import { CARD_TERMINAL } from '../src/pos/card-terminal';
import { FakeCardTerminal } from '../src/pos/card-terminal-drivers';
import { PosPrintQueueService } from '../src/pos/printing/print-queue.service';
import { PosDrawerService } from '../src/pos/printing/drawer.service';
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
    await other.cmd(other.M(), ticket, pay, 404);
    expect((await first.cmd(first.M(), ticket, { ...pay, mode: 'AMOUNT', amount: 1200 }, 409)).code).toBe('POS_PENDING_COURSES');
    expect((await first.cmd(first.M(), ticket, pay, 409)).code).toBe('POS_PENDING_COURSES');
    expect((await first.M().get('/pos/tickets/' + ticket.id).expect(200)).body.payments).toEqual([]);
    await other.M().post('/pos/customer-display/push').send({ mode: 'PAYING', ticketId: ticket.id }).expect(404);
    ticket = (await first.cmd(first.M(), ticket, { type: 'SKIP_COURSE', course: 2 })).ticket;
    expect((await first.cmd(first.M(), ticket, pay)).ticket).toMatchObject({ status: 'PAID', total: 6500 });
    const state = (await first.K().get('/pos/kds/state').expect(200)).body;
    expect(state.heldCourses.some((c: {ticketId: string}) => c.ticketId === ticket.id)).toBe(false);
  });

  it('kısmi ödeme ve kart reddi kapanış fişi üretmez, çekmece yalnız onaydan sonra bir kez açılır', async () => {
    await first.printer('Hesap yazıcısı', { isDefault: true });
    await first.printSettings({ printOnCloseQuick: true });
    const businessId = first.A.businessId;
    const method = async (kind: string, openDrawer: boolean) => (await first.admin().post('/pos/payment-methods').send({
      businessId, kind, name: 'Deneme ' + kind, openDrawer, ...(kind === 'CARD' ? { terminalType: 'CARD' } : {}),
    }).expect(201)).body.id;
    const cash = await method('CASH', false);
    const card = await method('CARD', true);
    const fake = env.app.get<FakeCardTerminal>(CARD_TERMINAL, { strict: false });
    let t = await first.ticket(first.M(), [menuItemId], { save: false });
    const receipts = async () => (await printJobs(env.db, t.id)).filter(j => j.kind === 'RECEIPT');
    const drawer = () => first.M().post('/pos/drawer/payment').send({ ticketId: t.id, paymentMethodId: card });
    t = (await first.cmd(first.M(), t, { type: 'PAY', mode: 'AMOUNT', amount: 500, paymentMethodId: cash })).ticket;
    expect(await receipts()).toHaveLength(0);
    fake.queue('DECLINED');
    t = (await first.cmd(first.M(), t, { type: 'PAY', paymentMethodId: card })).ticket;
    expect(t).toMatchObject({ status: 'OPEN', remaining: 2000 });
    expect(await receipts()).toHaveLength(0);
    expect((await drawer().expect(400)).body.code).toBe('POS_DRAWER_PAYMENT_REQUIRED');
    t = (await first.cmd(first.M(), t, { type: 'PAY', paymentMethodId: card })).ticket;
    expect(t.status).toBe('PAID');
    expect(await receipts()).toHaveLength(1);
    expect(await kitchenItems(env.db, t.id)).toHaveLength(1);
    await until(async () => (await first.admin().get('/pos/drawer/log?branchId=' + first.A.branchId).expect(200)).body.items,
      rows => rows.some((row: { ticketId: string }) => row.ticketId === t.id));
    expect((await drawer().expect(200)).body).toMatchObject({ duplicate: true, reason: 'SALE' });
    const next = await first.ticket(first.M(), [menuItemId], { save: false });
    fake.queue('TIMEOUT');
    const pending = (await first.cmd(first.M(), next, { type: 'PAY', paymentMethodId: card })).ticket;
    expect(pending.pendingTotal).toBe(next.total);
    const opened = jest.spyOn(env.app.get(PosDrawerService), 'openForPayment');
    try {
      const checked = await first.W().post(`/pos/tickets/${next.id}/payments/${pending.payments[0].id}/check`).expect(200);
      expect(checked.body.ticket.status).toBe('PAID');
      expect(opened).not.toHaveBeenCalled();
    } finally {
      opened.mockRestore();
    }
  });

  it('kapanış fişinde genel kural, eski yöntem, yöntem seçimi ve karma tahsilat', async () => {
    const businessId = first.A.businessId;
    await first.printer('Otomatik kapanış', { isDefault: true });
    await first.printSettings({ printOnCloseQuick: true });
    const create = async (name: string, printReceipt?: boolean) =>
      (await first.admin().post('/pos/payment-methods').send({ businessId, kind: 'CASH', name, printReceipt, openDrawer: false }).expect(201)).body.id;
    const legacy = await create('Genel kural');
    const silent = await create('Fişsiz', false);
    const enabled = await create('Fişli', true);
    const jobs = async (method: string, partial?: string) => {
      let t = await first.ticket(first.M(), [menuItemId], { save: false });
      if (partial) t = (await first.cmd(first.M(), t, { type: 'PAY', mode: 'AMOUNT', amount: 500, paymentMethodId: partial })).ticket;
      await first.cmd(first.M(), t, { type: 'PAY', paymentMethodId: method });
      return (await printJobs(env.db, t.id)).filter(j => j.kind === 'RECEIPT');
    };
    expect(await jobs(legacy)).toHaveLength(1);
    expect(await jobs(silent)).toHaveLength(0);
    expect(await jobs(silent, enabled)).toHaveLength(1);
    expect(await jobs(silent, silent)).toHaveLength(0);
    await first.admin().patch('/pos/payment-methods/' + silent).send({ printReceipt: true }).expect(200);
    expect(await jobs(silent)).toHaveLength(1);
    await first.printSettings({ printOnCloseQuick: false });
    expect(await jobs(enabled)).toHaveLength(0);
  });

  it('ödeme fişi: otomatik fiş varsa ikinciyi eklemez, yoksa aynı ödeme için bir kez ekler', async () => {
    const businessId = first.A.businessId;
    await first.printer('Ödeme fişi', { isDefault: true });
    const cash = (await first.admin().post('/pos/payment-methods').send({ businessId, kind: 'CASH', name: 'Düğme nakit' }).expect(201)).body.id;
    const receipts = async (id: string) => (await printJobs(env.db, id)).filter(j => j.kind === 'RECEIPT');
    const pay = async (over = {}) => {
      const t = await first.ticket(first.M(), [menuItemId], { save: false });
      return (await first.cmd(first.M(), t, { type: 'PAY', paymentMethodId: cash, ...over })).ticket;
    };
    const ask = (t: { id: string }, paymentId: string, status = 200, who = first.M()) => who.post('/pos/print/requests')
      .send({ kind: 'PAYMENT_RECEIPT', ticketId: t.id, paymentId, clientRequestId: randomUUID() }).expect(status);

    await first.printSettings({ printOnCloseQuick: true });
    const auto = await pay();
    const [job] = await receipts(auto.id);
    const seen = (await ask(auto, auto.payments[0].id)).body;
    expect(seen).toMatchObject({ duplicate: true, jobs: [{ id: job.id }] });
    expect(await receipts(auto.id)).toHaveLength(1);

    await first.printSettings({ printOnCloseQuick: false });
    const manual = await pay();
    const paymentId = manual.payments[0].id;
    expect(await receipts(manual.id)).toHaveLength(0);
    // Yanıtı kopan düğme her denemede yeni istek kimliği verse de fiş tek kalır.
    const answers = (await Promise.all([1, 2, 3].map(() => ask(manual, paymentId)))).map(r => r.body);
    expect(new Set(answers.map(a => a.jobs[0].id)).size).toBe(1);
    expect(answers.filter(a => !a.duplicate)).toHaveLength(1);
    expect(await receipts(manual.id)).toHaveLength(1);

    // Kısmi tahsilatın fişi, sonraki kapanışın fişinin yerine geçmez.
    await first.printSettings({ printOnCloseQuick: true });
    let split = await pay({ mode: 'AMOUNT', amount: 500 });
    expect((await ask(split, split.payments[0].id)).body.duplicate).toBe(false);
    split = (await first.cmd(first.M(), split, { type: 'PAY', paymentMethodId: cash })).ticket;
    expect(await receipts(split.id)).toHaveLength(2);
    expect((await ask(split, split.payments[1].id)).body.duplicate).toBe(true);
    expect((await ask(split, split.payments[0].id)).body.duplicate).toBe(true);
    expect(await receipts(split.id)).toHaveLength(2);

    expect((await ask(manual, auto.payments[0].id, 400)).body.code).toBe('POS_RECEIPT_PAYMENT_REQUIRED');
    expect((await ask(manual, randomUUID(), 400)).body.code).toBe('POS_RECEIPT_PAYMENT_REQUIRED');
    expect((await ask(manual, paymentId, 404, other.M())).body.code).toBe('POS_TICKET_NOT_FOUND');
    await first.printSettings({ printOnCloseQuick: false });
  });

  it('etiket fiyat geçmişi kuyruğa değil tüm baskı onaylarına bağlıdır', async () => {
    const id = await first.item({ name: 'Baskı onayı', price: 5300 });
    const printerId = await first.printer('Çevrimdışı etiket', { deviceType: 'LABEL', connection: 'NETWORK', host: '192.0.2.7' });
    const { jobs } = (await first.admin().post('/pos/labels/print').send({
      branchId: first.A.branchId, printerId, clientRequestId: randomUUID(), items: [{ menuItemId: id, copies: 10 }],
    }).expect(200)).body;
    const history = async () => (await env.db.query('SELECT price FROM pos_label_prints WHERE menu_item_id = $1', [id])).rows;
    expect(await history()).toEqual([]);
    const queue = env.app.get(PosPrintQueueService);
    const confirm = (index: number) => queue.ack(first.A.accountId, jobs[index].id, { status: 'PRINTED', attempt: 1 });
    await env.db.query("UPDATE pos_print_jobs SET attempts = 1, status = 'DISPATCHED' WHERE id = ANY($1::uuid[])", [jobs.map((j: { id: string }) => j.id)]);
    await confirm(1);
    expect(await history()).toEqual([]);
    await confirm(0);
    await confirm(0);
    expect(await history()).toEqual([{ price: 5300 }]);
  });

  it('etiket kopyalarını böler ve aynı isteğin her bölümünü tek kez işler', async () => {
    const body = { branchId: first.A.branchId, printerId: labelId, clientRequestId: randomUUID(), items: [{ menuItemId, copies: 10 }] };
    const print = () => first.admin().post('/pos/labels/print').send(body).expect(200);
    const { jobs } = (await print()).body;
    expect(jobs).toHaveLength(2);
    expect((await print()).body.jobs).toEqual(jobs.map((j: { id: string }) => expect.objectContaining({ id: j.id, duplicate: true })));
  });

  it('E07 yazıcı, köprü, terminal ve liste hesap sınırını aşamaz', async () => {
    const { branchId } = other.A;
    const path = '/pos/printer-terminals';
    const pref = { branchId, billPrinterId: null, printBridgeId: null, paymentDrawerEnabled: true };
    await other.admin().get(path).query({ branchId: first.A.branchId }).expect(404);
    const visible = (await other.admin().get(path).query({ branchId }).expect(200)).body;
    expect(visible.map((t: { id: string }) => t.id)).not.toContain(first.till.id);
    await other.admin().put(path + '/' + first.till.id).send(pref).expect(404);
    for (const refs of [{ billPrinterId: printerId }, { printBridgeId: first.till.id }]) {
      await other.admin().put(path + '/' + other.till.id).send({ ...pref, ...refs }).expect(400);
    }
    for (const id of [labelId, await first.kds('E07 Ekran', stationId)]) {
      await first.admin().put(path + '/' + first.till.id).send({ ...pref, branchId: first.A.branchId, billPrinterId: id }).expect(400);
    }
  });

  it('E07 terminalin ön hesabı ve tekrar baskısı aynı yazıcıya kural × cihaz kadar gider, ödeme çekmecesi kapatılabilir', async () => {
    const { branchId, businessId } = first.A;
    const id = await first.printer('Yan kasa', { copies: 2 });
    await first.printSettings({ billCopies: 3, printOnCloseQuick: true });
    const path = '/pos/printer-terminals/' + first.till.id;
    const pref = { branchId, billPrinterId: id, printBridgeId: null, paymentDrawerEnabled: false };
    await first.admin().put(path).send(pref).expect(200);
    const terminal = first.M();
    expect((await terminal.get('/pos/print/status').expect(200)).body).toMatchObject({ billPrinterId: id, paymentDrawerEnabled: false });
    let t = await first.ticket(first.M(), [menuItemId], { save: false });
    t = (await first.cmd(first.M(), t, { type: 'PRINT_BILL' })).ticket;
    const req = { kind: 'REPRINT_BILL', ticketId: t.id, clientRequestId: randomUUID() };
    for (let n = 0; n < 2; n++) await first.M().post('/pos/print/requests').send(req).expect(200);
    const method = (await first.admin().post('/pos/payment-methods').send({ businessId, kind: 'CASH', name: 'E07 nakit', openDrawer: true }).expect(201)).body;
    await first.cmd(first.M(), t, { type: 'PAY', paymentMethodId: method.id });
    const rows = await env.db.query("SELECT printer_id, copies FROM pos_print_jobs WHERE ticket_id = $1 AND kind IN ('BILL', 'RECEIPT')", [t.id]);
    expect(rows.rows).toEqual(Array(3).fill({ printer_id: id, copies: 6 }));
    const drawer = await first.M().post('/pos/drawer/payment').send({ ticketId: t.id, paymentMethodId: method.id }).expect(400);
    expect(drawer.body.code).toBe('POS_DRAWER_DISABLED');
    const log = (await first.admin().get('/pos/drawer/log').query({ branchId }).expect(200)).body;
    expect(log.items.some((entry: { ticketId: string }) => entry.ticketId === t.id)).toBe(false);
    await first.admin().post('/pos/printers/' + id + '/archive').expect(200);
    expect((await first.M().get('/pos/print/status').expect(200)).body.billPrinterId).not.toBe(id);
  });

  describe('cihazın etiket yazıcısı ve mutfak ekranı', () => {
    const path = '/pos/printer-terminals/';
    const pref = () => ({ branchId: first.A.branchId, billPrinterId: null, printBridgeId: null, paymentDrawerEnabled: true });
    const save = (id: string, extra: Record<string, unknown>, status = 200) => first.admin().put(path + id).send({ ...pref(), ...extra }).expect(status);
    const row = async (id: string) => (await first.admin().get('/pos/printer-terminals').query({ branchId: first.A.branchId }).expect(200)).body.find((t: { id: string }) => t.id === id);

    it('mutfak cihazı seçilen ekranla açılır; ekran kaldırılınca bütün siparişlere döner', async () => {
      const home = async () => (await first.K().get('/pos/kds/state').expect(200)).body.homeScreen;
      expect(await home()).toBeNull();
      const screen = await first.kds('Sıcak ekranı', stationId);
      await save(first.kdsT.id, { kitchenScreenId: screen });
      expect(await home()).toEqual({ id: screen, stationId });
      expect(await row(first.kdsT.id)).toMatchObject({ kitchenScreenId: screen, kitchen: true });
      expect(await row(first.till.id)).toMatchObject({ kitchenScreenId: null, kitchen: false });
      // Alanı bilmeyen eski panel kaydedince seçim silinmez.
      await save(first.kdsT.id, {});
      expect(await home()).toEqual({ id: screen, stationId });
      await first.admin().post('/pos/printers/' + screen + '/archive').expect(200);
      expect(await home()).toBeNull();
      await save(first.kdsT.id, { kitchenScreenId: null });
    });

    it('ekran yerine yazıcı, etiket yazıcısı yerine fiş yazıcısı ve başka şubenin cihazı seçilemez', async () => {
      const foreign = await other.printer('Yabancı etiket', { deviceType: 'LABEL' });
      for (const extra of [{ kitchenScreenId: printerId }, { labelPrinterId: printerId }, { labelPrinterId: foreign }]) await save(first.till.id, extra, 400);
      expect(await row(first.till.id)).toMatchObject({ labelPrinterId: null, kitchenScreenId: null });
    });

    it('kasadan basılan etiket cihazın yazıcısından bir kez çıkar', async () => {
      const own = await first.printer('Reyon etiketi', { deviceType: 'LABEL' });
      await save(first.till.id, { labelPrinterId: own });
      expect((await first.W().get('/pos/print/status').expect(200)).body.labelPrinterId).toBe(own);
      const body = { clientRequestId: randomUUID(), menuItemId, copies: 2 };
      const print = (b: Record<string, unknown> = body, status = 200) => first.W().post('/pos/print/labels').send(b).expect(status);
      const { jobs } = (await print()).body;
      expect(jobs).toHaveLength(1);
      expect((await print()).body.jobs[0]).toMatchObject({ id: jobs[0].id, duplicate: true });
      const rows = (await env.db.query('SELECT printer_id, kind, copies, created_by_name, created_terminal_id FROM pos_print_jobs WHERE id = $1', [jobs[0].id])).rows;
      expect(rows).toEqual([{ printer_id: own, kind: 'LABEL', copies: 2, created_by_name: 'Ali Garson', created_terminal_id: first.till.id }]);
      await print({ ...body, clientRequestId: randomUUID(), copies: 101 }, 400);
      const foreign = await other.item({ name: 'Yabancı ürün', price: 100 });
      await print({ ...body, clientRequestId: randomUUID(), menuItemId: foreign }, 400);
    });

    it('cihazda seçim yoksa şubenin tek etiket yazıcısı kullanılır; birden çoksa ya da hiç yoksa basılmaz', async () => {
      const status = async () => (await other.W().get('/pos/print/status').expect(200)).body.labelPrinterId;
      const { rows } = await env.db.query("SELECT id FROM pos_printers WHERE branch_id = $1 AND device_type = 'LABEL' AND archived_at IS NULL", [other.A.branchId]);
      for (const p of rows) await other.admin().post('/pos/printers/' + p.id + '/archive').expect(200);
      expect(await status()).toBeNull();
      const item = await other.item({ name: 'Etiketsiz', price: 100 });
      const ask = () => other.W().post('/pos/print/labels').send({ clientRequestId: randomUUID(), menuItemId: item });
      expect((await ask().expect(400)).body.code).toBe('POS_LABEL_PRINTER_REQUIRED');
      const one = await other.printer('Tek etiket', { deviceType: 'LABEL' });
      expect(await status()).toBe(one);
      await ask().expect(200);
      await other.printer('İkinci etiket', { deviceType: 'LABEL' });
      expect(await status()).toBeNull();
    });
  });
});

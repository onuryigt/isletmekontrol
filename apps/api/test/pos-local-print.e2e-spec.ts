import { randomUUID } from 'node:crypto';

import { kitchenApp, kitchenSetup, printJobs } from './pos6-kit';

jest.setTimeout(120_000);

// Bağlantı yokken kasa fişi kendisi basar; kuyruktaki işlem bunu bildirir ve sunucu aynı fişi yeniden bastırmaz.
describe('Kasanın bağlantı yokken bastığı fişler', () => {
  let k: Awaited<ReturnType<typeof kitchenApp>>;
  let s: Awaited<ReturnType<typeof kitchenSetup>>;
  let pide: string;
  let oven: string;
  let ovenPrinter: string;
  let billPrinter: string;
  let cash: { id: string };

  beforeAll(async () => {
    k = await kitchenApp();
    s = await kitchenSetup(k.app, 'Kesintide Basan Lokanta');
    pide = await s.item({ name: 'Pide', price: 12000 });
    oven = await s.station('Fırın');
    ovenPrinter = await s.printer('Fırın yazıcısı', { connection: 'NETWORK', host: '10.0.0.9', stationId: oven });
    billPrinter = await s.printer('Kasa yazıcısı', { connection: 'USB', usbName: 'POS-80' });
    await s.admin().put('/pos/routes').send({ businessId: s.A.businessId, items: [{ menuItemId: pide, stationIds: [oven] }] }).expect(200);
    await s.admin().put('/pos/printer-terminals/' + s.till.id).send({ branchId: s.A.branchId, billPrinterId: billPrinter, printBridgeId: null, paymentDrawerEnabled: true }).expect(200);
    await s.printSettings({ printOnCloseQuick: true, quickSaleKitchen: true });
    cash = (await s.admin().get('/pos/payment-methods').query({ businessId: s.A.businessId }).expect(200)).body.methods.find((m: any) => m.kind === 'CASH');
  });
  afterAll(async () => {
    await k?.db.end();
    await k?.app.close();
  });

  const replay = (t: { id: string; version: number }, command: Record<string, unknown>) =>
    s.M().post('/pos/replay').send({ ops: [{ kind: 'COMMAND', ticketId: t.id, body: { clientOpId: randomUUID(), version: t.version, offline: true, clientAt: new Date().toISOString(), ...command } }] }).expect(200);
  /** Sunucunun çekmece isteği yazdırma işi değil cihaz komutudur; ödeme kaydedildikten SONRA yazılır. */
  const drawers = async (bekle = 1500) => {
    await new Promise((r) => setTimeout(r, bekle));
    return (await k.db.query(`SELECT count(*)::int AS n FROM pos_device_commands WHERE branch_id = $1 AND type = 'DRAWER_OPEN'`, [s.A.branchId])).rows[0].n as number;
  };
  const jobsOf = async (id: string) => (await printJobs(k.db, id)).map((j) => [j.kind, j.printer, j.status]);

  it('yazdırma paketi kasanın basabileceği yazıcıları, yönlendirmeyi ve şablonları verir', async () => {
    const kit = (await s.M().get('/pos/print/kit').expect(200)).body;
    expect(kit.version).toBe(1);
    expect(kit.printers.map((p: any) => [p.name, p.connection, p.host ?? p.usbName]).sort()).toEqual([['Fırın yazıcısı', 'NETWORK', '10.0.0.9'], ['Kasa yazıcısı', 'USB', 'POS-80']]);
    expect(kit.billPrinterId).toBe(billPrinter);
    expect(kit.paymentDrawer).toBe(true);
    const route = kit.destinations[pide] ?? kit.fallback;
    expect(route).toEqual([expect.objectContaining({ stationId: oven, printerIds: [ovenPrinter] })]);
    expect(kit.blocks.kitchen.length).toBeGreaterThan(0);
    expect(kit.blocks.bill.length).toBeGreaterThan(0);
    expect(kit.methods).toContainEqual(expect.objectContaining({ id: cash.id }));
    await s.K().get('/pos/print/kit').expect((r) => expect(r.status).toBeGreaterThanOrEqual(400));
  });

  it('kasada basılan mutfak fişi basıldı olarak kaydedilir, yeniden basılmaz', async () => {
    const t = await s.ticket(s.M(), [pide], { table: 'M1', save: false });
    const r = await replay(t, { type: 'SEND', localPrinted: [`${ovenPrinter}:KITCHEN:1000`] });
    expect(r.body.results[0]).toMatchObject({ status: 'ok' });
    expect(await jobsOf(t.id)).toEqual([['KITCHEN', 'Fırın yazıcısı', 'PRINTED']]);
    const waiting = (await k.db.query(`SELECT count(*)::int AS n FROM pos_print_jobs WHERE ticket_id = $1 AND status <> 'PRINTED'`, [t.id])).rows[0].n;
    expect(waiting).toBe(0);
  });

  it('adet tutmuyorsa ya da işaret yoksa fiş sunucudan basılır (eksik fiş çıkmaz)', async () => {
    const a = await s.ticket(s.M(), [[pide, 2]], { table: 'M2', save: false });
    await replay(a, { type: 'SEND', localPrinted: [`${ovenPrinter}:KITCHEN:1000`] });
    expect((await jobsOf(a.id)).map((j) => j[2])).not.toContain('PRINTED');
    const b = await s.ticket(s.M(), [pide], { table: 'M3', save: false });
    await replay(b, { type: 'SEND' });
    expect((await jobsOf(b.id)).map((j) => j[2])).not.toContain('PRINTED');
  });

  it('işaret yalnız kuyruktan gelen işlemde geçerlidir; geçersiz işaret reddedilir', async () => {
    const t = await s.ticket(s.M(), [pide], { table: 'M4', save: false });
    await s.M().post('/pos/tickets/' + t.id + '/commands').send({ clientOpId: randomUUID(), version: t.version, type: 'SEND', localPrinted: ['hepsi'] }).expect(400);
    await s.M().post('/pos/tickets/' + t.id + '/commands').send({ clientOpId: randomUUID(), version: t.version, type: 'SEND', localPrinted: [`${ovenPrinter}:KITCHEN:1000`] }).expect(200);
    expect((await jobsOf(t.id)).map((j) => j[2])).not.toContain('PRINTED');
  });

  it('kesikte alınan nakit ödemede kasada basılan fiş ve mutfak fişi yeniden basılmaz, çekmece yeniden açılmaz', async () => {
    const t = await s.ticket(s.M(), [pide], { save: false });
    const before = await drawers(0);
    const r = await replay(t, { type: 'PAY', paymentMethodId: cash.id, amount: 12000, expectedRemaining: 12000, localPrinted: [`${ovenPrinter}:KITCHEN:1000`, `${billPrinter}:RECEIPT`, 'DRAWER'] });
    expect(r.body.results[0]).toMatchObject({ status: 'ok' });
    expect((await jobsOf(t.id)).sort()).toEqual([['KITCHEN', 'Fırın yazıcısı', 'PRINTED'], ['RECEIPT', 'Kasa yazıcısı', 'PRINTED']]);
    const after = await drawers();
    expect(after).toBe(before);
  });

  it('çekmece işareti yoksa sunucu çekmeceyi ister', async () => {
    const t = await s.ticket(s.M(), [pide], { save: false });
    const before = await drawers(0);
    const r = await replay(t, { type: 'PAY', paymentMethodId: cash.id, amount: 12000, expectedRemaining: 12000, localPrinted: [`${ovenPrinter}:KITCHEN:1000`, `${billPrinter}:RECEIPT`] });
    expect(r.body.results[0]).toMatchObject({ status: 'ok' });
    expect(await drawers()).toBe(before + 1);
  });
});

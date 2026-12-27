import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';

import { uploadRoot } from '../src/workforce/task-photo-storage';
import { kitchenApp, kitchenSetup, printJobs, slipWords } from './pos6-kit';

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
    const before = (await k.db.query(`SELECT count(*)::int AS n FROM pos_print_jobs WHERE kind = 'DRAWER' OR dedupe_key LIKE '%DRAWER%'`)).rows[0].n;
    const r = await replay(t, { type: 'PAY', paymentMethodId: cash.id, amount: 12000, expectedRemaining: 12000, localPrinted: [`${ovenPrinter}:KITCHEN:1000`, `${billPrinter}:RECEIPT`, 'DRAWER'] });
    expect(r.body.results[0]).toMatchObject({ status: 'ok' });
    expect((await jobsOf(t.id)).sort()).toEqual([['KITCHEN', 'Fırın yazıcısı', 'PRINTED'], ['RECEIPT', 'Kasa yazıcısı', 'PRINTED']]);
    const after = (await k.db.query(`SELECT count(*)::int AS n FROM pos_print_jobs WHERE kind = 'DRAWER' OR dedupe_key LIKE '%DRAWER%'`)).rows[0].n;
    expect(after).toBe(before);
  });

  it('ürün başına fişte yalnız kasada basılamayan parça yeniden basılır; ayırt edilemeyen parçalar birlikte basılır', async () => {
    const lahmacun = await s.item({ name: 'Lahmacun', price: 9000 });
    await s.admin().put('/pos/routes').send({ businessId: s.A.businessId, items: [pide, lahmacun].map((menuItemId) => ({ menuItemId, stationIds: [oven] })) }).expect(200);
    await s.printSettings({ singleTicket: false });
    expect((await s.M().get('/pos/print/kit').expect(200)).body.acceptsPrintedParts).toBe(true);
    const states = async (id: string) => (await printJobs(k.db, id)).map((j) => j.status).sort();
    const part = (item: string, count: number) => `${ovenPrinter}:KITCHEN_PART:${item}:1000:${count}`;

    const one = await s.ticket(s.M(), [pide, lahmacun], { save: false });
    await replay(one, { type: 'SEND', localPrinted: [part(pide, 1)] });
    const jobs = await printJobs(k.db, one.id);
    expect(jobs).toHaveLength(2);
    expect(jobs.map((j) => [slipWords(j.content).includes('PİDE'), j.status === 'PRINTED']).sort()).toEqual([[false, false], [true, true]]);

    const twins = await s.ticket(s.M(), [pide, { menuItemId: pide, note: 'acılı' }, lahmacun], { save: false });
    await replay(twins, { type: 'SEND', localPrinted: [part(pide, 1), part(lahmacun, 1)] });
    const after = await printJobs(k.db, twins.id);
    expect(after).toHaveLength(3);
    expect(after.filter((j) => j.status === 'PRINTED').map((j) => slipWords(j.content).includes('LAHMACUN'))).toEqual([true]);

    const both = await s.ticket(s.M(), [pide, { menuItemId: pide, note: 'acılı' }, lahmacun], { save: false });
    await replay(both, { type: 'SEND', localPrinted: [part(pide, 2)] });
    expect((await printJobs(k.db, both.id)).filter((j) => j.status === 'PRINTED').map((j) => slipWords(j.content).includes('PİDE'))).toEqual([true, true]);

    const wrong = await s.ticket(s.M(), [pide, lahmacun], { save: false });
    await replay(wrong, { type: 'SEND', localPrinted: [`${ovenPrinter}:KITCHEN_PART:${pide}:3000:1`] });
    expect(await states(wrong.id)).not.toContain('PRINTED');
    await s.printSettings({ singleTicket: true });
  });

  it('hesap fişinin logosu kasanın yazıcı genişlikleri için pakete girer; bozuk ya da kapalı logo paketi engellemez', async () => {
    const businessId = s.A.businessId;
    const kit = async () => (await s.M().get('/pos/print/kit').expect(200)).body;
    const png = await sharp({ create: { width: 600, height: 300, channels: 3, background: 'black' } }).png().toBuffer();
    await s.printer('Dar yazıcı', { connection: 'NETWORK', host: '10.0.0.10', columns: 32 });
    await s.admin().post(`/businesses/${businessId}/logo`).attach('file', png, 'mark.png').expect(200);
    await s.printSettings({ logoOnReceipt: false });
    expect(await kit()).not.toHaveProperty('billLogoByColumns');

    await s.printSettings({ logoOnReceipt: true });
    const body = await kit();
    expect(Object.keys(body.billLogoByColumns).sort()).toEqual([...new Set(body.printers.map((p: any) => String(p.columns)))].sort());
    for (const [columns, logo] of Object.entries<any>(body.billLogoByColumns)) {
      expect(logo).toEqual({ stride: columns === '32' ? 30 : 40, height: columns === '32' ? 120 : 160, bits: expect.any(String) });
      expect(Buffer.from(logo.bits, 'base64')).toHaveLength(logo.stride * logo.height);
    }

    const key = (await k.db.query('SELECT logo_key FROM businesses WHERE id = $1', [businessId])).rows[0].logo_key;
    await writeFile(join(uploadRoot(), key), 'görsel değil');
    const broken = await kit();
    expect(broken).not.toHaveProperty('billLogoByColumns');
    expect(broken.printers).toHaveLength(body.printers.length);

    await s.admin().delete(`/businesses/${businessId}/logo`).expect(200);
    expect(await kit()).not.toHaveProperty('billLogoByColumns');
  });

  // İkinci kasada eklenen ürünü ana kasa kısmi ödemede basar; ürünü ekleyen ile parayı alan ayrı kişidir.
  const baskasininUrunu = async (adet = 1) => {
    const t = await s.ticket(s.W(), [[pide, adet]], { save: false });
    await k.db.query(`UPDATE pos_tickets SET lock_membership_id = NULL, lock_name = NULL, lock_terminal_id = NULL, lock_terminal_name = NULL, lock_since = NULL, lock_expires_at = NULL WHERE id = $1`, [t.id]);
    return t;
  };

  it('başkasının eklediği ürün kısmi ödemede kasada basıldıysa kapanışta yeniden basılmaz', async () => {
    const t = await baskasininUrunu();
    const ilk = await replay(t, { type: 'PAY', mode: 'AMOUNT', paymentMethodId: cash.id, amount: 5000, expectedRemaining: 12000, localPrinted: [`${ovenPrinter}:KITCHEN:1000`, 'DRAWER'] });
    expect(ilk.body.results[0]).toMatchObject({ status: 'ok' });
    const son = await replay(ilk.body.results[0].ticket, { type: 'PAY', mode: 'AMOUNT', paymentMethodId: cash.id, amount: 7000, expectedRemaining: 7000, localPrinted: [`${billPrinter}:RECEIPT`, 'DRAWER'] });
    expect(son.body.results[0]).toMatchObject({ status: 'ok' });
    expect((await jobsOf(t.id)).filter((j) => j[0] === 'KITCHEN')).toEqual([['KITCHEN', 'Fırın yazıcısı', 'PRINTED']]);
  });

  it('kasa daha az basmışsa eksik ürün mutfağa yine ulaşır', async () => {
    const t = await baskasininUrunu(2);
    const r = await replay(t, { type: 'PAY', mode: 'AMOUNT', paymentMethodId: cash.id, amount: 5000, expectedRemaining: 24000, localPrinted: [`${ovenPrinter}:KITCHEN:1000`, 'DRAWER'] });
    expect(r.body.results[0]).toMatchObject({ status: 'ok' });
    const isler = (await jobsOf(t.id)).filter((j) => j[0] === 'KITCHEN');
    expect(isler).toHaveLength(1);
    expect(isler[0][2]).not.toBe('PRINTED');
  });

  it('kasada mutfak fişi basılmadan alınan kısmi ödeme başkasının taslağını mutfağa göndermez', async () => {
    const t = await baskasininUrunu();
    const r = await replay(t, { type: 'PAY', mode: 'AMOUNT', paymentMethodId: cash.id, amount: 5000, expectedRemaining: 12000, localPrinted: ['DRAWER'] });
    expect(r.body.results[0]).toMatchObject({ status: 'ok' });
    expect((await jobsOf(t.id)).filter((j) => j[0] === 'KITCHEN')).toEqual([]);
  });
});

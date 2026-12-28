/** X raporunun salon süzgeci, seçilen yazıcı ve hazır açılış tutarları (docs/sozlesme/x-raporu-suzgec.md, hazir-acilis.md). */
import { randomUUID } from 'node:crypto';
import { signup } from './helpers';
import { Pos5, pos5Setup } from './pos5-kit';

jest.setTimeout(180000);
const X = '/pos/reports/x';
const text = (job: { document: { lines: { text?: string }[] } }) => job.document.lines.map(l => l.text ?? '').join('\n');

describe('X raporunda salon ve yazıcı', () => {
  let k: Pos5, garden: string, hall: string, kitchen: string, main: string;
  const api = () => k.kit.api(k.A);
  const read = async (query: object) => (await k.M().get(X).query({ scope: 'branch', ...query }).expect(200)).body;
  const print = (extra: object, status = 200) => k.M().post(X + '/print').send({ clientRequestId: randomUUID(), sections: ['SUMMARY', 'PRODUCTS'], scope: 'branch', ...extra }).expect(status);
  const job = async (id: string) => (await k.db.query('SELECT printer_id, document FROM pos_print_jobs WHERE id = $1', [id])).rows[0];
  const card = (stats: any, label: string) => stats.cards.find((c: any) => c.label === label).value;

  beforeAll(async () => {
    k = await pos5Setup('Salonlu rapor');
    const area = async (name: string) => {
      const row = (await api().post('/pos/areas').send({ branchId: k.A.branchId, name }).expect(201)).body;
      const { tables } = (await api().put(`/pos/areas/${row.id}/layout`).send({ layoutVersion: 1, fixtures: [],
        tables: [0, 1].map(x => ({ name: `${name} ${x + 1}`, shape: 'RECT', x, y: 0, w: 1, h: 1, rotation: 0, seats: 4 })) }).expect(200)).body;
      return { id: row.id as string, tables: tables.map((t: { id: string }) => t.id) as string[] };
    };
    const [a, b] = [await area('Bahçe'), await area('Teras')];
    [garden, hall] = [a.id, b.id];
    const printer = async (name: string, extra: object = {}) => (await api().post('/pos/printers').send({ branchId: k.A.branchId, name, connection: 'CLOUD', ...extra }).expect(201)).body.id;
    main = await printer('Kasa', { isDefault: true });
    kitchen = await printer('Arka ofis');
    const sell = async (tableId: string | undefined, item: string, method?: string, refund = false) => {
      const t = k.M();
      let tk = (await t.post('/pos/tickets').send({ clientOpId: randomUUID(), ...(tableId ? { tableId, guestCount: 2 } : {}) }).expect(200)).body.ticket;
      tk = (await k.kit.cmd(t, tk, { type: 'ADD_ITEM', menuItemId: item, quantity: 1 })).ticket;
      if (method) tk = (await k.kit.cmd(t, tk, { type: 'PAY', paymentMethodId: method })).ticket;
      if (refund) await k.kit.cmd(t, tk, { type: 'REFUND', reason: 'Ürün hatalı' });
      else if (!method) await t.post(`/pos/tickets/${tk.id}/unlock`).expect(200);
    };
    const { cash, card: cc } = k.methods;
    await sell(a.tables[0], k.items.kebap, cash.id);
    await sell(a.tables[0], k.items.cay, cc.id, true);
    await sell(a.tables[1], k.items.tatli);
    await sell(b.tables[0], k.items.buyuk, cc.id);
    await sell(undefined, k.items.tatli, cash.id);
  });
  afterAll(async () => k?.close());

  it('tutarlar, ödemeler, iadeler, ürünler ve açık masalar seçilen salonla sınırlıdır', async () => {
    const all = await read({}), a = await read({ areaId: garden }), b = await read({ areaId: hall });
    expect(all.applied).toEqual({ scope: 'branch', memberName: null, terminalName: null });
    expect(all.revenue).toBe(140_000);
    expect(a.applied).toEqual({ scope: 'branch', memberName: null, terminalName: null, areaName: 'Bahçe' });
    expect([a.revenue, a.receiptTotal, b.revenue]).toEqual([30_000, 30_000, 100_000]);
    expect(a.paymentBreakdown.rows).toEqual([{ kind: 'CASH', name: 'Nakit', gross: 30_000, refunded: 0 }, { kind: 'CARD', name: 'Kredi kartı', gross: 2_000, refunded: 2_000 }]);
    expect(b.paymentBreakdown.rows).toEqual([{ kind: 'CARD', name: 'Kredi kartı', gross: 100_000, refunded: 0 }]);
    expect([card(a, 'Açık masa tutarı'), card(b, 'Açık masa tutarı')]).toEqual([10_000, 0]);
    expect(a.tables.map((r: any) => r.name)).toEqual(['Bahçe 1']);
    expect(a.products.reconcile).toMatchObject({ revenue: 30_000, difference: 0 });
    expect(b.products.categories.flatMap((c: any) => c.products.map((p: any) => p.name))).toEqual(['Büyük masa']);
    const panel = (await api().get('/pos-admin/drawers/' + k.A.branchId).query({ areaId: garden }).expect(200)).body;
    expect(panel.stats.revenue).toBe(30_000);
  });

  it('süzgeçli fişte salonun adı yazar, tutar o salonundur ve seçilen yazıcıdan çıkar', async () => {
    const done = (await print({ areaId: garden, printerId: kitchen })).body;
    expect(done.printerName).toBe('Arka ofis');
    const sent = await job(done.jobId);
    expect(sent.printer_id).toBe(kitchen);
    expect(text(sent)).toContain('Salon: Bahçe');
    expect(text(sent)).toMatch(/300,00/);
    expect(text(sent)).not.toMatch(/1\.000,00|1\.400,00/);
    // Yazıcı seçilmezse ve süzgeç yoksa bugünkü fiş ve yazıcı.
    const plain = await job((await print({})).body.jobId);
    expect(plain.printer_id).toBe(main);
    expect(text(plain)).not.toContain('Salon:');
    expect(text(await job((await print({ areaId: garden, language: 'en' })).body.jobId))).toContain('Area: Bahçe');
    // Eski yazdırma yolunda da süzgeç adı ve yazıcı seçimi geçer.
    const old = await job((await read({ areaId: garden, printerId: kitchen, print: 'yes' })).job.id);
    expect(old.printer_id).toBe(kitchen);
    expect(text(old)).toMatch(/Salon.*Bahçe/);
  });

  it('adisyon durumu: açık adisyonların ürünleri ve ön ödemesi, kapanmışların cirosu ayrı okunur', async () => {
    const t = k.M();
    let tk = (await t.post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    tk = (await k.kit.cmd(t, tk, { type: 'ADD_ITEM', menuItemId: k.items.kebap, quantity: 2 })).ticket;
    tk = (await k.kit.cmd(t, tk, { type: 'PAY', paymentMethodId: k.methods.cash.id, mode: 'AMOUNT', amount: 5_000 })).ticket;
    const names = (r: any) => r.products.categories.flatMap((c: any) => c.products.map((p: any) => [p.name, p.quantity])).sort();
    const all = await read({}), open = await read({ ticketState: 'OPEN' }), closed = await read({ ticketState: 'CLOSED' });
    expect(all.applied).not.toHaveProperty('ticketState');
    expect(open.applied.ticketState).toBe('OPEN');
    expect([all.revenue, open.revenue, closed.revenue]).toEqual([140_000, 0, 140_000]);
    expect([card(all, 'Açık masa tutarı'), card(open, 'Açık masa tutarı'), card(closed, 'Açık masa tutarı')]).toEqual([70_000, 70_000, 0]);
    expect(names(open)).toEqual([['Kebap', 2], ['Tatlı', 1]]);
    expect(open.products.reconcile).toMatchObject({ items: 70_000, difference: 0 });
    expect(names(closed)).toEqual(names(all));
    const paid = (r: any) => r.payments.reduce((n: number, p: any) => n + p.amount, 0);
    expect(paid(open)).toBe(5_000);
    expect(paid(closed)).toBe(paid(all) - 5_000);
    // Salonla birlikte: masasız açık adisyon düşer.
    expect(names(await read({ ticketState: 'OPEN', areaId: garden }))).toEqual([['Tatlı', 1]]);
    const slip = text(await job((await print({ ticketState: 'OPEN', sections: ['PRODUCTS'] })).body.jobId));
    expect(slip).toContain('Adisyonlar: Açık');
    expect(slip).toContain('Kebap');
    // Açık adisyon satış değildir: fiş bu tutara "Ciro" demez.
    expect(slip).toContain('Açık adisyon tutarı');
    expect(slip).not.toMatch(/^\s*Ciro {2,}/m);
    expect(text(await job((await print({ ticketState: 'CLOSED', language: 'en' })).body.jobId))).toContain('Checks: Closed');
    const panel = (await api().get('/pos-admin/drawers/' + k.A.branchId).query({ ticketState: 'OPEN' }).expect(200)).body;
    expect([panel.stats.revenue, names(panel.stats)]).toEqual([0, names(open)]);
    await k.M().get(X).query({ ticketState: 'x' }).expect(400);
    expect((await k.M().get('/pos/day-end').expect(200)).body.reportTicketStates).toEqual(['OPEN', 'CLOSED']);
    await k.kit.cmd(t, tk, { type: 'PAY', paymentMethodId: k.methods.cash.id });
    await k.db.query(`UPDATE pos_tickets SET closed_at = closed_at - interval '3 days' WHERE id = $1`, [tk.id]);
    await k.db.query(`UPDATE sales SET sold_at = sold_at - interval '3 days' WHERE account_id = $1 AND external_id = $2`, [k.A.accountId, tk.id]);
  });

  it('önceki gün kapanan fişin bugünkü iadesi de kendi salonunda düşer', async () => {
    const { rows } = await k.db.query(`UPDATE pos_tickets SET closed_at = closed_at - interval '1 day' WHERE id IN (SELECT ticket_id FROM pos_refunds WHERE branch_id = $1) RETURNING sale_id`, [k.A.branchId]);
    expect(rows).toHaveLength(1);
    await k.db.query(`UPDATE sales SET sold_at = sold_at - interval '1 day' WHERE id = $1`, [rows[0].sale_id]);
    expect([(await read({ areaId: garden })).revenue, (await read({ areaId: hall })).revenue]).toEqual([28_000, 100_000]);
  });

  it('kasa durumu yetkiliye yazıcıları ve salonları verir; kasiyer rapor alamaz', async () => {
    const seen = (await k.M().get('/pos/day-end').expect(200)).body;
    expect(seen.reportPrinters).toEqual([{ id: main, name: 'Kasa', isDefault: true }, { id: kitchen, name: 'Arka ofis', isDefault: false }]);
    expect(seen.reportAreas).toEqual([{ id: hall, name: 'Teras' }, { id: garden, name: 'Bahçe' }]);
    const mine = (await k.W().get('/pos/day-end').expect(200)).body;
    expect(mine).not.toHaveProperty('reportPrinters');
    expect(mine).not.toHaveProperty('reportAreas');
    await k.W().get(X).query({ areaId: garden }).expect(403);
  });

  it('başka şubenin ve hesabın salonu ile yazıcısı bulunmaz, hiçbir iş açılmaz', async () => {
    const other = (await api().post('/branches').send({ businessId: k.A.businessId, name: 'Sahil' }).expect(201)).body.id;
    const stranger = await signup(k.app, 'Yabancı salon');
    await k.kit.api(stranger, stranger).put('/modules/POS').send({ enabled: true }).expect(200);
    const jobs = async () => (await k.db.query('SELECT count(*)::int AS n FROM pos_print_jobs WHERE account_id = $1', [k.A.accountId])).rows[0].n;
    const before = await jobs();
    for (const [who, branchId] of [[k.A, other], [stranger, stranger.branchId]] as const) {
      const areaId = (await k.kit.api(who, who).post('/pos/areas').send({ branchId, name: 'Gizli' }).expect(201)).body.id;
      const printerId = (await k.kit.api(who, who).post('/pos/printers').send({ branchId, name: 'Gizli', connection: 'CLOUD' }).expect(201)).body.id;
      const missing = (await k.M().get(X).query({ areaId }).expect(404)).body;
      expect(missing.code).toBe('POS_AREA_NOT_FOUND');
      expect(JSON.stringify(missing)).not.toContain('Gizli');
      expect((await print({ areaId }, 404)).body.code).toBe('POS_AREA_NOT_FOUND');
      expect((await print({ printerId }, 400)).body.code).toBe('POS_PRINTER_INVALID');
      await api().get('/pos-admin/drawers/' + k.A.branchId).query({ areaId }).expect(404);
    }
    await k.M().get(X).query({ areaId: 'x' }).expect(400);
    expect(await jobs()).toBe(before);
  });

  it('panelde girilen hazır açılış tutarları terminal ayarında döner', async () => {
    const boot = async () => (await k.M().get('/pos/terminal/settings').expect(200)).body;
    expect((await boot()).settings.openingPresets).toEqual([]);
    await k.putSettings({ openingPresets: [100_000, 50_000, 0] });
    expect((await boot()).settings.openingPresets).toEqual([0, 50_000, 100_000]);
    const bad = await api().put('/pos/settings').send({ businessId: k.A.businessId, settings: { openingPresets: [1, 2, 3, 4, 5, 6, 7] } });
    expect(bad.status).toBe(400);
    expect((await boot()).settings.openingPresets).toEqual([0, 50_000, 100_000]);
  });
});

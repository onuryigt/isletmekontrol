/** Gelir merkezine özel hazırlık yeri (docs/sozlesme/gelir-merkezi.md): sipariş, mutfak ekranı, fiş ve kesinti paketi. */
import { randomUUID } from 'node:crypto';

import { kitchenApp, kitchenItems, kitchenSetup, printJobs } from './pos6-kit';

jest.setTimeout(180_000);

const URL = '/pos-admin/revenue-centers';

describe('Gelir merkezinin hazırlık yeri', () => {
  let env: Awaited<ReturnType<typeof kitchenApp>>;
  let s: Awaited<ReturnType<typeof kitchenSetup>>;
  let bar: string, kitchen: string, gardenBar: string, tea: string, kebab: string, garden: string, gardenTable: string;
  let barPrinter: string, gardenPrinter: string, kitchenPrinter: string;
  const swap = (stationSwaps: unknown[], status = 200) => s.admin().patch(`${URL}/${garden}`).send({ stationSwaps }).expect(status);
  const list = async () => (await s.admin().get(URL).query({ branchId: s.A.branchId }).expect(200)).body;
  const pack = async () => (await s.M().get('/pos/print/kit').expect(200)).body;
  const order = async (table: string | undefined, items: string[]) => {
    const t = await s.ticket(s.W(), items, { table });
    return { t, stations: Object.fromEntries((await kitchenItems(env.db, t.id)).map((i) => [i.name, i.station])), printers: (await printJobs(env.db, t.id)).map((j) => j.printer).sort() };
  };

  beforeAll(async () => {
    env = await kitchenApp();
    s = await kitchenSetup(env.app, 'Bahçeli Lokanta');
    kitchen = await s.station('Mutfak', { isDefault: true });
    bar = await s.station('Bar');
    gardenBar = await s.station('Bahçe barı', { branchId: s.A.branchId });
    kitchenPrinter = await s.printer('Mutfak yazıcısı', { stationId: kitchen });
    barPrinter = await s.printer('Bar yazıcısı', { stationId: bar });
    gardenPrinter = await s.printer('Bahçe yazıcısı', { stationId: gardenBar });
    const drinks = await s.category('İçecekler');
    tea = await s.item({ name: 'Çay', price: 2_000, menuCategoryId: drinks });
    kebab = await s.item({ name: 'Kebap', price: 30_000 });
    await s.admin().put('/pos/routes').send({ businessId: s.A.businessId, categories: [{ menuCategoryId: drinks, stationIds: [bar] }] }).expect(200);
    const area = (await s.admin().post('/pos/areas').send({ branchId: s.A.branchId, name: 'Bahçe' }).expect(201)).body;
    const saved = (await s.admin().put(`/pos/areas/${area.id}/layout`).send({ layoutVersion: 1, tables: Array.from({ length: 4 }, (_, i) => ({ name: `B${i + 1}`, shape: 'RECT', x: i, y: 0, w: 1, h: 1, rotation: 0, seats: 4 })), fixtures: [] }).expect(200)).body;
    gardenTable = saved.tables[0].id;
    for (const x of saved.tables) s.tables[x.name] = x.id;
    garden = (await s.admin().post(URL).send({ branchId: s.A.branchId, name: 'Bahçe' }).expect(201)).body.id;
    await s.admin().patch(`/pos/areas/${area.id}`).send({ revenueCenterId: garden }).expect(200);
  });
  afterAll(async () => {
    await env.db.end();
    await env.app.close();
  });

  it('seçilmedikçe her şey eskisi gibi gider, kesinti paketi değişmez', async () => {
    expect((await list()).stations).toEqual([{ id: kitchen, name: 'Mutfak' }, { id: bar, name: 'Bar' }, { id: gardenBar, name: 'Bahçe barı' }]);
    expect(await order('B1', [tea, kebab])).toMatchObject({ stations: { Çay: 'Bar', Kebap: 'Mutfak' }, printers: ['Bar yazıcısı', 'Mutfak yazıcısı'] });
    expect((await pack()).centerRoutes).toBeUndefined();
  });

  it('merkezin masasında içecek bahçe barında hazırlanır ve orada basılır; salon aynı kalır', async () => {
    expect((await swap([{ from: bar, to: gardenBar }])).body.stationSwaps).toEqual([{ from: bar, to: gardenBar }]);
    const g = await order('B2', [tea, kebab]);
    expect(g).toMatchObject({ stations: { Çay: 'Bahçe barı', Kebap: 'Mutfak' }, printers: ['Bahçe yazıcısı', 'Mutfak yazıcısı'] });
    expect(await order('M1', [tea])).toMatchObject({ stations: { Çay: 'Bar' }, printers: ['Bar yazıcısı'] });

    // İptal fişi, ürünün hazırlandığı yere gider.
    const t = await s.relock(s.M(), g.t.id);
    const line = t.lines.find((l: { menuItemId: string }) => l.menuItemId === tea);
    await s.cmd(s.M(), t, { type: 'VOID_LINE', lineId: line.id, reason: 'Yanlış giriş' });
    await s.M().post(`/pos/tickets/${t.id}/unlock`).expect(200);
    const jobs = await printJobs(env.db, g.t.id);
    expect(jobs.slice(2).map((j) => j.printer)).toEqual(['Bahçe yazıcısı']);
  });

  it('kesinti paketi masaya göre yeri bilir; cihazın merkezi masasız satışta geçer', async () => {
    const before = await pack();
    expect(before.centerRoutes).toMatchObject({ terminal: null, tables: { [gardenTable]: garden } });
    expect(before.centerRoutes.routes[garden].destinations[tea]).toEqual([{ stationId: gardenBar, printerIds: [gardenPrinter] }]);
    expect(before.centerRoutes.routes[garden].fallback).toEqual([{ stationId: kitchen, printerIds: [kitchenPrinter] }]);
    expect(before.destinations[tea]).toEqual([{ stationId: bar, printerIds: [barPrinter] }]);
    await s.admin().patch(`/pos/terminals/${s.till.id}`).send({ revenueCenterId: garden }).expect(200);
    expect((await pack()).centerRoutes.terminal).toBe(garden);
    expect(await order(undefined, [tea])).toMatchObject({ stations: { Çay: 'Bahçe barı' } });
    await s.admin().patch(`/pos/terminals/${s.till.id}`).send({ revenueCenterId: null }).expect(200);
  });

  it('geçersiz seçim yazılmaz; arşivlenen yer siparişi düşürmez', async () => {
    const code = async (rows: unknown[]) => (await swap(rows, 400)).body.code;
    expect(await code([{ from: bar, to: randomUUID() }])).toBe('POS_REVENUE_CENTER_STATION_INVALID');
    expect(await code([{ from: bar, to: bar }])).toBe('POS_REVENUE_CENTER_STATION_INVALID');
    expect(await code([{ from: bar, to: gardenBar }, { from: bar, to: kitchen }])).toBe('POS_REVENUE_CENTER_STATION_INVALID');
    await s.admin().patch(`/pos/printers/${gardenPrinter}`).send({ stationId: null }).expect(200);
    await s.admin().post(`/pos/stations/${gardenBar}/archive`).send({}).expect((r) => expect(r.status).toBeLessThan(300));
    expect(await order('B3', [tea])).toMatchObject({ stations: { Çay: 'Bar' }, printers: ['Bar yazıcısı'] });
    // Arşivlenmiş kayıtlı yer listeyi kilitlemez.
    expect((await swap([{ from: bar, to: gardenBar }, { from: kitchen, to: bar }])).body.stationSwaps).toHaveLength(2);
    expect(await order('B4', [kebab])).toMatchObject({ stations: { Kebap: 'Bar' } });
    const logs = (await env.db.query("SELECT meta FROM audit_logs WHERE action = 'pos.revenue_center_stations_updated' ORDER BY created_at")).rows.map((r) => r.meta);
    expect(logs[0]).toMatchObject({ name: 'Bahçe', after: ['Bar → Bahçe barı'] });
  });

  it('şube kopyalanınca yeni şubenin kendi yerine çevrilir, taşınmayan yer düşer', async () => {
    const own = await s.station('Teras barı', { branchId: s.A.branchId });
    await swap([{ from: bar, to: own }, { from: kitchen, to: bar }]);
    const copy = async (name: string, parts: string[]) => {
      const res = await s.admin().post(`/branches/${s.A.branchId}/copy`).send({ name, parts });
      if (res.status !== 201) throw new Error(JSON.stringify(res.body));
      const branchId = res.body.branch.id;
      return (await s.admin().get(URL).query({ branchId }).expect(200)).body;
    };
    const full = await copy('İkinci', ['FLOOR', 'STATIONS']);
    const mine = full.stations.find((x: { id: string; name: string }) => ![kitchen, bar].includes(x.id));
    expect(full.centers[0].stationSwaps).toEqual([{ from: bar, to: mine.id }, { from: kitchen, to: bar }].sort((a, b) => a.from.localeCompare(b.from)));
    expect((await copy('Üçüncü', ['FLOOR'])).centers[0].stationSwaps).toEqual([{ from: kitchen, to: bar }]);
  });
});

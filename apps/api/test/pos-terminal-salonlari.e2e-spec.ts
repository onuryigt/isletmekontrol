/** Terminalde görünen bölümler, açılış bölümü ve adisyon numarasının başlangıcı. */
import { randomUUID } from 'node:crypto';

import { pos5Setup, Pos5 } from './pos5-kit';

jest.setTimeout(180_000);

describe('terminal salonları ve adisyon numarası', () => {
  let k: Pos5;
  let terminalId: string;
  const area: Record<string, { id: string; table: string }> = {};
  const open = (body: object, status = 200) => k.M().post('/pos/tickets').send({ clientOpId: randomUUID(), ...body }).expect(status);
  const floor = async () => (await k.M().get('/pos/floor').expect(200)).body;
  const terminal = async (settings: object, status = 200) => k.kit.api(k.A).patch(`/pos/terminals/${terminalId}`).send({ settings }).expect(status);

  beforeAll(async () => {
    k = await pos5Setup('Salon Kafe');
    await k.putSettings({ tableSales: true });
    terminalId = (await k.db.query('SELECT id FROM pos_terminals WHERE branch_id = $1', [k.A.branchId])).rows[0].id;
    for (const name of ['Salon', 'Bahçe']) {
      const a = (await k.kit.api(k.A).post('/pos/areas').send({ branchId: k.A.branchId, name }).expect(201)).body;
      const t = (await k.kit.api(k.A).post(`/pos/areas/${a.id}/tables`).send({ count: 1 }).expect(201)).body.tables[0];
      area[name] = { id: a.id, table: t.id };
    }
  });
  afterAll(async () => k?.close());

  it('seçilmeyen bölüm listede yoktur, masası açılmaz ve adisyonu masasızlara karışmaz', async () => {
    const all = await floor();
    expect(all.areas).toHaveLength(2);
    expect(all.startAreaId).toBeNull();
    const garden = (await open({ tableId: area['Bahçe'].table })).body.ticket;
    await terminal({ areaIds: [area['Salon'].id], startAreaId: area['Salon'].id });
    const f = await floor();
    expect(f.areas.map((a: any) => a.name)).toEqual(['Salon']);
    expect(f.startAreaId).toBe(area['Salon'].id);
    expect(f.quickTickets.map((t: any) => t.id)).not.toContain(garden.id);
    expect((await open({ tableId: area['Bahçe'].table }, 403)).body.code).toBe('POS_AREA_HIDDEN');
    await k.kit.api(k.A).put('/pos/settings').send({ businessId: k.A.businessId, offline: { enabled: false } }).expect(200);
    // Çevrimdışı satış kapalıyken istemcinin kesinti beyanı kuralı aşmaz.
    expect((await open({ tableId: area['Bahçe'].table, offline: true, id: randomUUID() }, 403)).body.code).toBe('POS_AREA_HIDDEN');
    const own = (await open({ tableId: area['Salon'].table })).body.ticket;
    // Gizli bölümün açık adisyonu hedef olamaz: ne birleştirilir ne üzerine ürün taşınır.
    const mixed = (await k.kit.cmd(k.M(), own, { type: 'ADD_ITEM', menuItemId: k.items.cay } as any)).ticket;
    expect((await k.kit.cmd(k.M(), mixed, { type: 'MERGE', targetTicketId: garden.id } as any, 403)).code).toBe('POS_AREA_HIDDEN');
    expect((await k.kit.cmd(k.M(), mixed, { type: 'MOVE_LINES', targetTicketId: garden.id, lines: [{ lineId: mixed.lines[0].id, quantity: 1 }] } as any, 403)).code).toBe('POS_AREA_HIDDEN');
    // Taşıyarak da açılmaz: ne masa ne kalem gizli bölüme geçer.
    await k.kit.cmd(k.M(), garden, { type: 'CANCEL_TICKET' } as any);
    const filled = (await k.kit.cmd(k.M(), mixed, { type: 'ADD_ITEM', menuItemId: k.items.cay } as any)).ticket;
    expect((await k.kit.cmd(k.M(), filled, { type: 'MOVE_TABLE', tableId: area['Bahçe'].table } as any, 403)).code).toBe('POS_AREA_HIDDEN');
    expect((await k.kit.cmd(k.M(), filled, { type: 'MOVE_LINES', tableId: area['Bahçe'].table, lines: [{ lineId: filled.lines[0].id, quantity: 1 }] } as any, 403)).code).toBe('POS_AREA_HIDDEN');
    await terminal({ areaIds: ['bahce'] }, 400);
    // Seçilen bölüm kaldırılmışsa salon boş kalmaz.
    await terminal({ areaIds: [randomUUID()], startAreaId: area['Salon'].id });
    expect((await floor()).areas).toHaveLength(2);
    await terminal({ areaIds: [] });
  });

  it('gelir merkezine bağlı kişi yalnız o merkezin bölümlerinde çalışır; bağsız kişi ve bölümsüz merkez kısıtlanmaz', async () => {
    const api = () => k.kit.api(k.A);
    const url = '/pos-admin/revenue-centers';
    const list = async () => (await api().get(url).query({ branchId: k.A.branchId }).expect(200)).body;
    const names = (f: any) => f.areas.map((a: any) => a.name).sort().reverse();
    const waiterFloor = async () => (await k.W().get('/pos/floor').expect(200)).body;
    const garden = (await api().post(url).send({ branchId: k.A.branchId, name: 'Bahçe barı' }).expect(201)).body;
    const membership = async (who: () => any) => {
      const id = (await who().post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket.id;
      return (await k.db.query('SELECT opened_by_membership_id AS id FROM pos_tickets WHERE id = $1', [id])).rows[0].id as string;
    };
    const waiter = await membership(k.W);
    expect(garden.members).toEqual([]);
    expect((await list()).people.map((p: any) => p.id)).toContain(waiter);

    const link = (memberIds: string[], status = 200) => api().patch(`${url}/${garden.id}`).send({ memberIds }).expect(status);
    expect((await link([randomUUID()], 400)).body.code).toBe('POS_REVENUE_CENTER_MEMBER_INVALID');
    expect((await link([waiter])).body.members).toMatchObject([{ id: waiter }]);
    // Merkezin bölümü yokken kişi salonsuz kalmaz.
    expect(names(await waiterFloor())).toEqual(['Salon', 'Bahçe']);
    await api().patch(`/pos/areas/${area['Bahçe'].id}`).send({ revenueCenterId: garden.id }).expect(200);
    expect(names(await waiterFloor())).toEqual(['Bahçe']);
    expect(names(await floor())).toEqual(['Salon', 'Bahçe']);

    const openAs = (table: string, status = 200) => k.W().post('/pos/tickets').send({ clientOpId: randomUUID(), tableId: table }).expect(status);
    const shut = (await openAs(area['Salon'].table, 403)).body;
    expect(shut).toMatchObject({ code: 'POS_AREA_HIDDEN', message: 'Bu bölüm size açık değil.' });
    const mine = (await openAs(area['Bahçe'].table)).body.ticket;
    const filled = (await k.kit.cmd(k.W(), mine, { type: 'ADD_ITEM', menuItemId: k.items.cay } as any)).ticket;
    expect((await k.kit.cmd(k.W(), filled, { type: 'MOVE_TABLE', tableId: area['Salon'].table, ...k.approve() } as any, 403)).code).toBe('POS_AREA_HIDDEN');

    // Cihaz başka bölüme ayrılmışsa ikisinin ortağı; ortak yoksa kişinin kendi bölümleri.
    await terminal({ areaIds: [area['Salon'].id] });
    expect(names(await waiterFloor())).toEqual(['Bahçe']);
    expect(names(await floor())).toEqual(['Salon']);
    await terminal({ areaIds: [] });

    // Bağ kalkınca ya da merkez kaldırılınca kısıt da kalkar.
    expect((await link([])).body.members).toEqual([]);
    expect(names(await waiterFloor())).toEqual(['Salon', 'Bahçe']);
    await link([waiter]);
    await api().delete(`${url}/${garden.id}`).expect(200);
    expect(names(await waiterFloor())).toEqual(['Salon', 'Bahçe']);
  });

  it('numara başlangıçtan sürer, geri gitmez ve yalnız işletme genelinde ayarlanır', async () => {
    await terminal({ ticketNumberStart: 50 }, 400);
    await k.kit.api(k.A).put('/pos/settings').send({ businessId: k.A.businessId, settings: { ticketNumberStart: 0 } }).expect(400);
    await k.putSettings({ tableSales: true, ticketNumberStart: 5000 });
    expect((await open({})).body.ticket.number).toBe(5000);
    expect((await open({})).body.ticket.number).toBe(5001);
    await k.putSettings({ tableSales: true, ticketNumberStart: 10 });
    expect((await open({})).body.ticket.number).toBe(5002);
  });
});

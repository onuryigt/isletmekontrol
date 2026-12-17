import { randomUUID } from 'node:crypto';

import { KitchenEvent, PosKitchenEventsService } from '../src/pos/kitchen/kitchen-events.service';
import { kitchenApp, kitchenItems, kitchenSetup } from './pos6-kit';

jest.setTimeout(120_000);

describe('Mutfakta aynı siparişin tekrarı ve iptali', () => {
  let k: Awaited<ReturnType<typeof kitchenApp>>;
  let s: Awaited<ReturnType<typeof kitchenSetup>>;
  let pide: string;
  let ayran: string;
  let stop: () => void;
  const events: KitchenEvent[] = [];
  const reasons = (id: string) => events.filter(e => e.ticketId === id && e.type === 'kitchen').map(e => e.reason);
  beforeAll(async () => {
    k = await kitchenApp();
    s = await kitchenSetup(k.app, 'Tek Sefer Pide');
    pide = await s.item({ name: 'Pide', price: 12000 });
    ayran = await s.item({ name: 'Ayran', price: 3000 });
    const oven = await s.station('Fırın');
    const pass = await s.station('Servis');
    await s.admin().put('/pos/routes').send({ businessId: s.A.businessId, items: [
      { menuItemId: pide, stationIds: [oven, pass] }, { menuItemId: ayran, stationIds: [pass] },
    ] }).expect(200);
    stop = k.app.get(PosKitchenEventsService).subscribe(s.A.branchId, event => events.push(event));
  });
  afterAll(async () => {
    stop?.();
    await k?.db.end();
    await k?.app.close();
  });

  // Aynı komut eşzamanlı üç HTTP isteğinde ve sonra çevrimdışı kuyrukta.
  async function repeat(t: { id: string; version: number }, command: Record<string, unknown>) {
    const body = { clientOpId: randomUUID(), version: t.version, ...command };
    const results = await Promise.all(Array.from({ length: 3 }, () =>
      s.M().post('/pos/tickets/' + t.id + '/commands').send(body).expect(200)));
    expect(results.map(r => r.body.duplicate).sort()).toEqual([false, true, true]);
    const replay = await s.M().post('/pos/replay').send({ ops: [{ kind: 'COMMAND', ticketId: t.id, body }] }).expect(200);
    expect(replay.body.results[0]).toMatchObject({ status: 'duplicate' });
    return results.find(r => !r.body.duplicate)!.body;
  }

  it('ADD taslak kalır, seçili SEND istasyon başına tek kart açar, çıkış yalnız kalanı gönderir', async () => {
    let t = await s.ticket(s.M(), [], { table: 'M1', save: false });
    t = (await repeat(t, { type: 'ADD_ITEM', menuItemId: pide })).ticket;
    const id = t.lines[0].id;
    t = (await repeat(t, { type: 'ADD_ITEM', menuItemId: ayran })).ticket;
    expect(await kitchenItems(k.db, t.id)).toHaveLength(0);
    expect(reasons(t.id)).toEqual([]);
    t = (await repeat(t, { type: 'SEND', lineIds: [id, id] })).ticket;
    expect((await kitchenItems(k.db, t.id)).map(i => [i.name, i.station, i.quantity]).sort()).toEqual([
      ['Pide', 'Fırın', 1], ['Pide', 'Servis', 1],
    ]);
    await Promise.all([1, 2].map(() => s.M().post('/pos/tickets/' + t.id + '/unlock').expect(200)));
    expect((await kitchenItems(k.db, t.id)).map(i => i.name).sort()).toEqual(['Ayran', 'Pide', 'Pide']);
    expect(reasons(t.id)).toEqual(['SEND', 'SEND']);
  });

  it('adisyon iptalinde gönderilenler bir kez iptal edilir, taslak mutfağa hiç gitmez', async () => {
    let t = await s.ticket(s.M(), [pide, ayran], { table: 'M2', save: false });
    t = (await repeat(t, { type: 'SEND', lineIds: [t.lines.find((l: any) => l.menuItemId === pide).id] })).ticket;
    t = (await repeat(t, { type: 'CANCEL_TICKET', reason: 'Müşteri ayrıldı' })).ticket;
    expect(t.status).toBe('CANCELLED');
    expect((await kitchenItems(k.db, t.id)).map(i => [i.name, i.status])).toEqual([['Pide', 'VOIDED'], ['Pide', 'VOIDED']]);
    expect(reasons(t.id)).toEqual(['SEND', 'VOID']);
  });

  it('iptali geri almak aynı kartları kendi hazırlık durumuna döndürür, tekrar yeni sipariş açmaz', async () => {
    const t = await s.ticket(s.M(), [pide, ayran], { table: 'M3' });
    const before = (await kitchenItems(k.db, t.id)).filter(i => i.name === 'Pide');
    const oven = before.find(i => i.station === 'Fırın')!;
    await s.K().post('/pos/kds/items/' + oven.id + '/status').send({ version: oven.version, status: 'PREPARING' }).expect(200);
    const cancelled = await repeat(t, { type: 'VOID_LINE', lineId: oven.line_id, reason: 'Yanlış giriş' });
    const rows = () => kitchenItems(k.db, t.id).then(items => items.filter(i => i.name === 'Pide'));
    expect((await rows()).map(i => i.status)).toEqual(['VOIDED', 'VOIDED']);
    await repeat(cancelled.ticket, { type: 'UNDO_REMOVE', eventId: cancelled.eventId });
    const restored = await rows();
    expect(restored.map(i => i.id).sort()).toEqual(before.map(i => i.id).sort());
    expect(restored.map(i => [i.station, i.status]).sort()).toEqual([['Fırın', 'PREPARING'], ['Servis', 'SENT']]);
    expect(restored.every(i => i.change_note === 'İptal geri alındı')).toBe(true);
    expect(reasons(t.id).slice(-2)).toEqual(['VOID', 'CHANGE']);
  });

  it('kısmi iptali geri almak etkin kartın miktarını düzeltir, ayrılan parçayı ayrıca canlandırmaz', async () => {
    const t = await s.ticket(s.M(), [[pide, 3]], { table: 'M4' });
    const part = await repeat(t, { type: 'VOID_LINE', lineId: t.lines[0].id, quantity: 1, reason: 'Yanlış giriş' });
    await repeat(part.ticket, { type: 'UNDO_REMOVE', eventId: part.eventId });
    const rows = await kitchenItems(k.db, t.id);
    expect(rows.filter(i => i.status === 'SENT').map(i => i.quantity)).toEqual([3, 3]);
    expect(rows.filter(i => i.status === 'VOIDED').map(i => i.quantity)).toEqual([1, 1]);
    expect(reasons(t.id)).toEqual(['SEND', 'VOID', 'CHANGE']);
  });
});

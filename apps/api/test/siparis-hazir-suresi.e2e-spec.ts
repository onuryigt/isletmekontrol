/** Misafirin sipariş takibinde hazır olmaya kalan süre (docs/sozlesme/siparis-hazir-suresi.md). */
import { randomUUID } from 'node:crypto';
import { defaults } from '../src/pos/delivery/settings';
import { receiptTrackingUrl } from '../src/pos/qr/receipt-tracking';
import { mobileKit, type MobileKit } from './mobil-tekrar-kit';

jest.setTimeout(180_000);
describe('sipariş takibinde hazır olma süresi', () => {
  let k: MobileKit;
  const prep = (minutes: number | null) => k.a.api.patch('/pos/menu/items/' + k.a.item).send({ prepMinutes: minutes }).expect(200);
  beforeAll(async () => {
    k = await mobileKit();
    const stationId = (await k.a.api.post('/pos/stations').send({ businessId: k.a.businessId, name: 'Mutfak', isDefault: true }).expect(201)).body.id;
    await k.a.api.post('/pos/printers').send({ branchId: k.a.branchId, name: 'Mutfak', kind: 'KDS', connection: 'NONE', stationId }).expect(201);
  });
  afterAll(async () => { await k?.db.end(); await k?.app.close(); });

  it('masada ürünün hazırlama süresini söyler; süre yoksa ve ürün hazırsa söylemez, fişin karekodu da aynısını yazar', async () => {
    await prep(12);
    await k.a.save('/menu', { ...defaults.qr, published: true, orders: true });
    const tableId = await k.a.table();
    const token = (await k.a.api.get(k.a.panel).expect(200)).body.links.find((l: { id: string }) => l.id === tableId).url.split('#')[1];
    await k.a.t.post('/pos/tickets').send({ tableId, clientOpId: randomUUID() }).expect(200);
    const guest = (path: string, body: object) => k.http().post('/pos/qr/' + path).set('x-menu-token', token).send(body);
    const { ticketToken } = (await k.http().get('/pos/qr').set('x-menu-token', token).expect(200)).body;
    const session = randomUUID();
    const { id } = (await guest('order', { session, ticketToken, requestId: randomUUID(), lines: [k.a.line] }).expect(201)).body;
    const track = async () => (await guest('track', { session, id }).expect(201)).body;
    expect(await track()).not.toHaveProperty('readyIn');
    await k.a.post('/qr/' + id, { approve: true });
    expect(await track()).toMatchObject({ status: 'QUEUED', readyIn: 12 });

    const [{ ticket_id: ticketId }] = await k.rows('SELECT ticket_id FROM pos_qr_requests WHERE id = $1', id);
    const receipt = receiptTrackingUrl({ accountId: k.a.accountId, branchId: k.a.branchId, ticketId }).split('#')[1];
    const slip = async () => (await k.http().post('/pos/qr/receipt-status').send({ token: receipt }).expect(200)).body;
    expect(await slip()).toEqual({ status: 'PREPARING', readyIn: 12 });

    await k.rows(`UPDATE pos_kitchen_items SET sent_at = sent_at - interval '5 minutes' WHERE ticket_id = $1`, ticketId);
    expect((await track()).readyIn).toBe(7);
    // Sipariş verildikten sonra başlayan yoğunluk verilmiş süreyi değiştirmez.
    await k.a.post('/busy', { minutes: 30, extra: 20 }, 200);
    expect((await track()).readyIn).toBe(7);
    // Yoğunken verilen siparişin süresi, yoğunluk bitince düşmez.
    await k.rows(`UPDATE pos_kitchen_items SET sent_at = now() WHERE ticket_id = $1`, ticketId);
    expect((await track()).readyIn).toBe(32);
    await k.a.post('/busy', { minutes: 0 }, 200);
    expect((await track()).readyIn).toBe(32);
    expect((await slip()).readyIn).toBe(32);
    await prep(null);
    expect(await track()).not.toHaveProperty('readyIn');
    expect(await slip()).toEqual({ status: 'PREPARING' });
    await prep(12);
    await k.rows(`UPDATE pos_kitchen_items SET status = 'READY' WHERE ticket_id = $1`, ticketId);
    expect(await track()).toEqual({ status: 'READY', number: expect.any(String) });
  });

  it('gel-al: şubenin onayda verdiği süre; onaydan önce ve hazırken yoktur', async () => {
    const m = await k.member('Bekleyen Üye');
    const p = await k.pickup(m);
    const { id } = (await p.send().expect(201)).body;
    const track = async () => (await m.post('/pickup/track', { session: randomUUID(), id }).expect(200)).body;
    expect(await track()).not.toHaveProperty('readyIn');
    const [{ delivery_id: delivery }] = await k.rows('SELECT delivery_id FROM mobile_orders WHERE id = $1', id);
    await k.a.act(delivery, 'approve', { minutes: 20 });
    expect(await track()).toMatchObject({ status: 'PREPARING', readyIn: 20 });
    await k.a.act(delivery, 'prepared');
    expect(await track()).not.toHaveProperty('readyIn');
    await k.a.act(delivery, 'deliver');
  });
});

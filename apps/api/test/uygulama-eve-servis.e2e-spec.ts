/** Üye uygulamasından eve servis: adres, bölge ücreti, en az tutar ve ödeme var olan paket kurallarıyla. */
import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { MobileClock } from '../src/mobile-app/mobile-clock';
import { MobilePosService } from '../src/mobile-app/mobile-pos.service';
import { phoneRefHash } from '../src/sales/customer-ref';
import { ContentKit, contentKit } from './qr-icerik-kit';
import { kitchenApp } from './pos6-kit';

jest.setTimeout(240_000);

describe('Üye uygulaması eve servis', () => {
  let app: INestApplication, db: Client, k: ContentKit, other: string;
  const near = { address: 'Moda Cad. No 5 D 3', neighborhood: 'Caferağa', phone: '05321112233', note: 'Zil bozuk' };
  const root = () => `/mobile-app/pickup/${k.branchId}`;
  const as = (session: string) => ({
    get: (path: string, status = 200) => k.http().get(root() + path).set('x-member-session', session).expect(status).then((r) => r.body),
    post: (path: string, body: object, status: number) => k.http().post(root() + path).set('x-member-session', session).send(body).expect(status).then((r) => r.body),
  });
  const me = () => as(k.memberSession);
  const body = async (delivery: object, extra: object = {}) => ({ session: randomUUID(), requestId: randomUUID(), ticketToken: (await me().get('?delivery=1')).ticketToken, lines: [k.line], delivery, ...extra });
  const put = (settings: object) => k.api.put(k.panel + '/app').send(settings).expect(200);
  const written = async (id: string) => (await db.query(`SELECT t.total, t.order_type, t.channel, t.customer_ref, d.id AS delivery, d.courier, d.delivery_fee, d.payment_channel, d.note, c.name, a.address, a.neighborhood, a.note AS address_note
    FROM mobile_orders o JOIN pos_tickets t ON t.id=o.ticket_id JOIN pos_deliveries d ON d.id=o.delivery_id LEFT JOIN pos_customers c ON c.id=d.customer_id LEFT JOIN pos_addresses a ON a.id=d.address_id WHERE o.id=$1`, [id])).rows[0];
  const branch = async () => (await k.http().get('/mobile-app/branches').set('x-app-token', k.appToken).expect(200)).body.items.find((x: { id: string }) => x.id === k.branchId);

  beforeAll(async () => {
    ({ app, db } = await kitchenApp());
    k = await contentKit(app, db, 'Eve servis');
    other = (await k.http().post('/mobile-app/join').set('x-app-token', k.appToken).send({ name: 'Öteki Üye', consent: true }).expect(201)).body.session;
  });
  afterAll(async () => { await db?.end(); await app?.close(); });

  it('ayar kapalı gelir: şube listesinde görünmez, uçlar reddeder, gel-al etkilenmez', async () => {
    expect((await k.api.get(k.panel + '/app').expect(200)).body).toMatchObject({ pickup: true, delivery: false });
    expect(await branch()).toMatchObject({ pickup: true, delivery: false });
    expect((await me().get('/delivery', 403)).code).toBe('APP_DELIVERY_OFF');
    expect((await me().get('?delivery=1', 403)).code).toBe('APP_DELIVERY_OFF');
    const { ticketToken } = await me().get('');
    const dto = { session: randomUUID(), requestId: randomUUID(), ticketToken, lines: [k.line], delivery: near };
    expect((await me().post('/quote', dto, 403)).code).toBe('APP_DELIVERY_OFF');
    expect((await me().post('/order', dto, 403)).code).toBe('APP_DELIVERY_OFF');
    await put({ delivery: true });
    expect(await branch()).toMatchObject({ pickup: true, delivery: true });
  });

  it('bölge yokken adres yeter; sipariş paket panosuna üyenin kartı, adresi ve kendi kuryeyle düşer', async () => {
    expect(await me().get('/delivery')).toMatchObject({ phone: null, addresses: [], neighborhoods: [], zonesActive: false });
    expect((await me().post('/quote', await body({ ...near, phone: undefined }), 400)).message).toMatch(/telefon/i);
    await me().post('/quote', await body({ phone: near.phone }), 400);
    expect(await me().post('/quote', await body(near), 200)).toMatchObject({ total: 10000, deliveryFee: 0 });
    expect((await db.query('SELECT count(*)::int AS n FROM pos_customers WHERE account_id=$1', [k.accountId])).rows[0].n).toBe(0);
    const placed = await me().post('/order', await body(near), 201);
    const row = await written(placed.id);
    expect(row).toMatchObject({ total: 10000, order_type: 'DELIVERY', channel: 'DELIVERY', courier: 'OWN', delivery_fee: 0, payment_channel: 'CASH', name: 'Menü Üyesi', address: near.address, neighborhood: near.neighborhood, address_note: '' });
    // Kurye notu siparişindir; karta yazılmaz.
    expect(row.note).toContain(near.note);
    expect(row.customer_ref).toMatch(/^c:/);
    // Aynı istek ikinci sipariş açmaz.
    const again = await body(near);
    const first = await me().post('/order', again, 201);
    expect((await me().post('/order', again, 201)).id).toBe(first.id);
  });

  it('bölge ücreti ve en az tutar ödemeden önce görünür, adisyon ve uygulama ödemesi aynı tutardır', async () => {
    await k.save('/zones', { name: 'Yakın', neighborhoods: ['Caferağa'], minimum: 15000, fee: 2500, taxRateBp: 2000 });
    expect(await me().get('/delivery')).toMatchObject({ zonesActive: true, everywhere: false, neighborhoods: ['Caferağa'] });
    expect(await me().post('/delivery', { delivery: near }, 200)).toEqual({ fee: 2500, minimum: 15000 });
    const far = { ...near, neighborhood: 'Uzak' };
    expect((await me().post('/delivery', { delivery: far }, 400)).code).toBe('DELIVERY_OUT_OF_ZONE');
    expect((await me().post('/order', await body(far), 400)).code).toBe('DELIVERY_OUT_OF_ZONE');
    expect(await me().post('/quote', await body(near), 200)).toMatchObject({ total: 12500, deliveryFee: 2500, minimum: 15000, missing: 5000 });
    expect((await me().post('/order', await body(near), 400)).code).toBe('QR_MINIMUM');
    const lines = [{ ...k.line, quantity: 2 }];
    expect(await me().post('/quote', await body(near, { lines }), 200)).toMatchObject({ total: 22500, deliveryFee: 2500 });
    const placed = await me().post('/order', await body(near, { lines, payMode: 'APP' }), 201);
    expect(await written(placed.id)).toMatchObject({ total: 22500, delivery_fee: 2500, payment_channel: 'ONLINE' });
    // Kurye teslim edince ödenmiş hesap kendiliğinden kapanır; kapıda ikinci kez para istenmez.
    const { delivery } = await written(placed.id);
    await k.act(delivery, 'approve', { minutes: 15 });
    await db.query("UPDATE pos_deliveries SET status='READY' WHERE id=$1", [delivery]);
    for (const step of ['handover', 'deliver']) await k.act(delivery, step);
    expect((await db.query('SELECT status, paid_total FROM pos_tickets WHERE id=(SELECT ticket_id FROM mobile_orders WHERE id=$1)', [placed.id])).rows[0]).toEqual({ status: 'PAID', paid_total: 22500 });
    expect((await db.query('SELECT p.amount FROM mobile_orders o JOIN mobile_payments p ON p.id=o.payment_id WHERE o.id=$1', [placed.id])).rows[0].amount).toBe(22500);
  });

  it('kayıtlı adres yalnız o üyenin kendi siparişinden gelir; başkasının adresi görünmez ve kullanılamaz', async () => {
    const form = await me().get('/delivery');
    expect(form.addresses).toEqual([{ id: expect.any(String), address: near.address, neighborhood: near.neighborhood, note: near.note, phone: '05321112233' }]);
    const lines = [{ ...k.line, quantity: 2 }];
    const placed = await me().post('/order', await body({ addressId: form.addresses[0].id, note: 'Kapıya bırakın' }, { lines }), 201);
    const row = await written(placed.id);
    expect(row).toMatchObject({ address: near.address, address_note: '' });
    expect(row.note).not.toContain(near.note);
    expect(row.note).toContain('Kapıya bırakın');
    // Öteki üye aynı telefonu yazsa da kayıtlı adresleri göremez.
    const ticketToken = (await as(other).get('?delivery=1')).ticketToken;
    const dto = (delivery: object) => ({ session: randomUUID(), requestId: randomUUID(), ticketToken, lines, delivery });
    await as(other).post('/order', dto({ ...near, address: 'Başka sokak 1' }), 201);
    expect((await as(other).get('/delivery')).addresses.map((x: { address: string }) => x.address)).toEqual(['Başka sokak 1']);
    await as(other).post('/quote', dto({ addressId: form.addresses[0].id }), 404);
    await as(other).post('/order', dto({ addressId: form.addresses[0].id }), 404);
  });

  it('kasada düzeltilen adres ve notu üyeye görünmez; uygulama siparişi karttaki adresi değiştirmez', async () => {
    const lines = [{ ...k.line, quantity: 2 }];
    // Üye başkasının numarasını yazdı; kasiyer kartı gerçek sahibinin adresiyle düzeltti.
    const theirs = { address: 'Yanlış sokak 1', neighborhood: 'Caferağa', phone: '05339998877', note: 'Not' };
    const placed = await me().post('/order', await body(theirs, { lines }), 201);
    const card = (await db.query("SELECT d.address_id FROM mobile_orders o JOIN pos_deliveries d ON d.id=o.delivery_id WHERE o.id=$1", [placed.id])).rows[0].address_id;
    await db.query("UPDATE pos_addresses SET address='Gerçek ev 9', note='Kapı kodu 9' WHERE id=$1", [card]);
    const mine = (await me().get('/delivery')).addresses;
    expect(JSON.stringify(mine)).not.toMatch(/Gerçek ev|Kapı kodu/);
    expect(mine[0]).toMatchObject({ address: theirs.address, note: 'Not', phone: '05339998877' });
    // Kartta mahallesi boş, notlu ve konumlu aynı adres: olduğu gibi kalır, sipariş kendi satırını açar.
    await db.query("UPDATE pos_addresses SET address=$2, neighborhood='', location='41,29' WHERE id=$1", [card, theirs.address]);
    const next = await me().post('/order', await body(theirs, { lines }), 201);
    expect((await db.query('SELECT address, neighborhood, note, location FROM pos_addresses WHERE id=$1', [card])).rows[0]).toEqual({ address: theirs.address, neighborhood: '', note: 'Kapı kodu 9', location: '41,29' });
    expect(await written(next.id)).toMatchObject({ address: theirs.address, neighborhood: 'Caferağa', address_note: '' });
    // Seçilen kayıtlı adreste not silinirse kuryeye eski not gitmez; telefon değiştirilebilir.
    const cleared = await me().post('/order', await body({ addressId: mine[0].id, note: '', phone: near.phone }, { lines }), 201);
    const row = await written(cleared.id);
    expect(row).toMatchObject({ address: theirs.address, address_note: '' });
    expect(row.note).not.toMatch(/ · Not/);
    expect((await me().get('/delivery')).addresses[0]).toMatchObject({ note: '', phone: '05321112233' });
  });

  it('üyenin gördüğü tutar değiştiyse sipariş açılmaz, para alınmaz', async () => {
    const lines = [{ ...k.line, quantity: 2 }];
    expect(await me().post('/quote', await body(near, { lines }), 200)).toMatchObject({ acceptsSeenTotal: true });
    const count = async () => (await db.query('SELECT (SELECT count(*) FROM mobile_orders)::int AS orders, (SELECT count(*) FROM mobile_payments)::int AS payments')).rows[0];
    const before = await count();
    for (const payMode of ['CASHIER', 'APP']) {
      expect(await me().post('/order', await body(near, { lines, payMode, seenTotal: 20000 }), 409)).toMatchObject({ code: 'APP_TOTAL_CHANGED', total: 22500 });
    }
    expect(await count()).toEqual(before);
    const paid = await body(near, { lines, payMode: 'APP', seenTotal: 22500 });
    const first = await me().post('/order', paid, 201);
    expect((await me().post('/order', paid, 201)).id).toBe(first.id);
  });

  it('müşteri türüne özel kampanya uygulamanın açtığı karta gelmez: hesap ile adisyon ilk siparişte de aynıdır', async () => {
    await db.query("UPDATE loyalty_members SET phone='905301234567', phone_hash=$2 WHERE account_id=$1 AND name='Öteki Üye'", [k.accountId, phoneRefHash('905301234567')]);
    const business = (await db.query('SELECT business_id FROM branches WHERE id=$1', [k.branchId])).rows[0].business_id;
    const type = randomUUID();
    await db.query("INSERT INTO pos_customer_types(id,account_id,business_id,name,name_key,updated_at) VALUES ($1,$2,$3,'Bireysel','bireysel',now())", [type, k.accountId, business]);
    await k.api.post('/pos/ops/promotions').send({ businessId: business, name: 'Bireysel indirimi', effectType: 'PERCENT', effectValue: 1000, scope: 'TICKET', customerTypeIds: [type] }).expect(201);
    const ticketToken = (await as(other).get('?delivery=1')).ticketToken;
    const dto = { session: randomUUID(), requestId: randomUUID(), ticketToken, lines: [{ ...k.line, quantity: 2 }], delivery: { ...near, phone: '05301234567' } };
    const { total } = await as(other).post('/quote', dto, 200);
    const placed = await as(other).post('/order', { ...dto, payMode: 'APP', seenTotal: total }, 201);
    expect((await written(placed.id)).total).toBe(total);
    await db.query('UPDATE pos_promotions SET active=false WHERE business_id=$1', [business]);
  });

  it('süresi dolan adres silinir; silinen üyenin adresi, notu ve yalnız onun için açılmış kart kalmaz', async () => {
    const member = (await db.query("SELECT id FROM loyalty_members WHERE account_id=$1 AND name='Öteki Üye'", [k.accountId])).rows[0].id;
    const homes = async () => (await db.query('SELECT count(*)::int AS n FROM mobile_orders WHERE member_id=$1 AND home_cipher IS NOT NULL', [member])).rows[0].n;
    const cards = async (phone: string) => (await db.query('SELECT count(*)::int AS n FROM pos_customers WHERE branch_id=$1 AND phone_hash=$2', [k.branchId, phoneRefHash(phone)])).rows[0].n;
    expect(await homes()).toBe(2);
    expect(await cards('905301234567')).toBe(1);
    await db.query("UPDATE mobile_orders SET home_until=now()-interval '1 day' WHERE id=(SELECT id FROM mobile_orders WHERE member_id=$1 ORDER BY created_at DESC LIMIT 1)", [member]);
    await db.query("UPDATE pos_addresses SET expires_at=now()-interval '1 day' WHERE customer_id=(SELECT id FROM pos_customers WHERE branch_id=$1 AND phone_hash=$2)", [k.branchId, phoneRefHash('905301234567')]);
    expect((await as(other).get('/delivery')).addresses).toHaveLength(1);
    await app.get(MobileClock).tick();
    expect(await homes()).toBe(1);
    await db.query("UPDATE pos_deliveries SET completed_at=now(), status='DELIVERED' WHERE id IN (SELECT delivery_id FROM mobile_orders WHERE member_id=$1)", [member]);
    await k.api.delete('/loyalty/members/' + member).expect(200);
    expect(await homes()).toBe(0);
    expect(await cards('905301234567')).toBe(0);
    // Başka üyenin de kullandığı kart kalır, adresi gider.
    expect(await cards('905321112233')).toBe(1);
    expect((await db.query("SELECT count(*)::int AS n FROM pos_addresses WHERE branch_id=$1 AND address='Başka sokak 1'", [k.branchId])).rows[0].n).toBe(0);
    expect((await db.query('SELECT DISTINCT d.note FROM mobile_orders o JOIN pos_deliveries d ON d.id=o.delivery_id WHERE o.member_id=$1', [member])).rows).toEqual([{ note: 'Uygulama' }]);
  });

  it('gel-al indirimi eve serviste geçmez; menü, hesap ve adisyon aynı fiyattır', async () => {
    await put({ discount: { target: 'item:' + k.item, percentBp: 1000 } });
    const price = (m: { items: { id: string; price: number }[] }) => m.items.find((i) => i.id === k.item)!.price;
    expect(price(await me().get(''))).toBe(9000);
    expect(price(await me().get('?delivery=1'))).toBe(10000);
    const lines = [{ ...k.line, quantity: 2 }];
    expect((await me().post('/quote', await body(near, { lines }), 200)).total).toBe(22500);
    expect((await written((await me().post('/order', await body(near, { lines }), 201)).id)).total).toBe(22500);
    await put({ discount: { target: 'item:' + k.item, percentBp: null } });
  });

  it('yola çıkınca üyeye bir kez bildirilir; hazırken "şubeden alın" denmez', async () => {
    const placed = await me().post('/order', await body(near, { lines: [{ ...k.line, quantity: 2 }] }), 201);
    const { delivery } = await written(placed.id);
    const pos = app.get(MobilePosService);
    const mine = async () => (await db.query("SELECT ready_notified_at FROM mobile_orders WHERE id=$1", [placed.id])).rows[0].ready_notified_at;
    const track = async () => (await k.http().post('/mobile-app/pickup/track').set('x-member-session', k.memberSession).send({ session: randomUUID(), id: placed.id }).expect(200)).body.status;
    expect(await track()).toBe('PENDING');
    await k.act(delivery, 'approve', { minutes: 15 });
    await db.query("UPDATE pos_deliveries SET status='READY' WHERE id=$1", [delivery]);
    await pos.notifyReady(k.accountId);
    expect(await mine()).toBeNull();
    expect(await track()).toBe('PREPARING');
    await db.query("UPDATE pos_deliveries SET status='HANDOVER' WHERE id=$1", [delivery]);
    const sent: string[] = [];
    const spy = jest.spyOn((pos as unknown as { app: { notifyMembers(...a: unknown[]): Promise<unknown> } }).app, 'notifyMembers').mockImplementation(async (...a) => { sent.push((a[3] as { title: string }).title); return { deliveryIds: new Map() }; });
    await pos.notifyReady(k.accountId);
    await pos.notifyReady(k.accountId);
    spy.mockRestore();
    expect(sent).toEqual(['Siparişin yola çıktı']);
    expect(await track()).toBe('ON_WAY');
    const listed = (await k.http().get('/mobile-app/extras').set('x-member-session', k.memberSession).expect(200)).body.orders.find((o: { id: string }) => o.id === placed.id);
    expect(listed).toMatchObject({ delivery: true, pickupStage: 'ON_WAY' });
  });
});

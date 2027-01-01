/**
 * P14: haritasız teslimat bölgesi, bölge ücreti, kurye paket sınırı ve kurye teslimat raporu
 * (docs/sozlesme/teslimat-bolgesi.md). Tutarlar gerçek akışla oluşur; ücret ve KDV'si fişte,
 * gün sonunda ve kanal raporlarında aynı olmalıdır.
 */
import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { PrismaService } from '../src/db/prisma.service';
import { defaults } from '../src/pos/delivery/settings';
import { PosReceiptsService } from '../src/pos/printing/receipts.service';
import { as, createTestApp, testEnv } from './helpers';
import { DeliveryKit, deliveryKit } from './pos-delivery-kit';

jest.setTimeout(240_000);

const near = { name: 'Yakın', neighborhoods: ['Caferağa', 'Osmanağa'], minimum: 5_000, fee: 2_990, taxRateBp: 2000 };
const far = { name: 'Uzak', neighborhoods: ['Göztepe'], minimum: 25_000, fee: 6_000, taxRateBp: 1000 };

describe('P14 · teslimat bölgesi ve kurye sınırı', () => {
  let app: INestApplication, db: Client;
  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
  });
  afterAll(async () => { await db?.end(); await app?.close(); });

  const own = (k: DeliveryKit, where: object, extra: object = {}) => k.order({ ...where, orderType: 'DELIVERY', ...extra });
  let phone = 5_300_000_000;
  /** Yeni müşteri ve adres; `neighborhood` verilmezse eski ekranın gönderdiği gibi yalnız açık adres. */
  const home = async (k: DeliveryKit, address: string, neighborhood?: string) => {
    const number = '0' + ++phone;
    await k.post('/customer', { name: 'Müşteri', kind: 'Bireysel', phone: number, address, ...(neighborhood === undefined ? {} : { neighborhood }) });
    const [row] = (await k.post('/customers', { query: number })).body;
    return { customerId: row.id as string, addressId: row.addresses[0].id as string, phone: number };
  };
  const at = ({ customerId, addressId }: { customerId: string; addressId: string }) => ({ customerId, addressId });
  /** Tam iade fişi. Kasadan paket iadesi kapalıdır; satış kaydı iade yolunun yazdığı biçimde eklenir. */
  const giveBack = async (ticketId: string) => {
    const id = randomUUID();
    await db.query(`INSERT INTO sales SELECT (jsonb_populate_record(s, jsonb_build_object('id',$2::text,'type','RETURN','external_id',s.external_id||':iade'))).*
      FROM sales s JOIN pos_tickets t ON t.sale_id=s.id WHERE t.id=$1`, [ticketId, id]);
    await db.query(`INSERT INTO sale_items SELECT (jsonb_populate_record(i, jsonb_build_object('id',gen_random_uuid(),'sale_id',$2::text))).*
      FROM sale_items i JOIN pos_tickets t ON t.sale_id=i.sale_id WHERE t.id=$1`, [ticketId, id]);
  };
  const orderOf = async (k: DeliveryKit, id: string) => (await k.get()).body.orders.find((o: any) => o.id === id);
  const deliver = async (k: DeliveryKit, id: string, call?: object) => {
    for (const step of ['approve', 'prepared']) await k.act(id, step, step === 'approve' ? { minutes: 15 } : {});
    if (call) await k.act(id, 'call', call);
    for (const step of ['handover', 'deliver']) await k.act(id, step);
  };

  describe('bölge', () => {
    let a: DeliveryKit, b: DeliveryKit, zone: any;
    beforeAll(async () => { a = await deliveryKit(app, 'Bölge şubesi'); b = await deliveryKit(app, 'Komşu işletme'); });

    it('bölgesi olmayan şubede sipariş, yanıt ve adisyon eskisi gibidir', async () => {
      const where = await a.address();
      const { body } = await a.post('/orders', own(a, where));
      expect(body).toEqual({ id: expect.any(String), ticketId: expect.any(String), total: 10_000, duplicate: false });
      const row = await orderOf(a, body.id);
      expect(row).toMatchObject({ total: 10_000, deliveryFee: 0, zoneName: null });
      expect(row.lines).toHaveLength(1);
      expect((await a.get()).body).toMatchObject({ acceptsZones: true, zonesActive: false });
      expect((await a.t.post(a.root + '/quote').send({ addressId: where.addressId }).expect(200)).body).toMatchObject({ zonesActive: false, zone: null, fee: 0 });
    });

    it('tanımlama: ad ve mahalle tekrarı reddedilir, ücretin KDV\'si zorunludur, düzenleme denetime yazılır', async () => {
      zone = (await a.save('/zones', near)).body;
      expect(zone).toMatchObject({ ...near, active: true });
      await a.save('/zones', far);
      expect((await a.save('/zones', { ...far, name: 'yakin' }, 409)).body.code).toBe('DELIVERY_ZONE_NAME');
      const overlap = (await a.save('/zones', { name: 'Üçüncü', neighborhoods: ['CAFERAĞA MAH.'] }, 409)).body;
      expect(overlap).toMatchObject({ code: 'DELIVERY_ZONE_OVERLAP', zoneName: 'Yakın', neighborhood: 'Caferağa' });
      // Kapalı bölge aynı mahalleyi taşıyabilir, açılınca denetlenir.
      const off = (await a.save('/zones', { name: 'Üçüncü', neighborhoods: ['Caferağa'], active: false })).body;
      await a.api.put(`${a.panel}/zones/${off.id}`).send({ name: 'Üçüncü', neighborhoods: ['Caferağa'], active: true }).expect(409);
      await a.api.delete(`${a.panel}/zones/${off.id}`).expect(200);
      await a.save('/zones', { name: 'Eksik', neighborhoods: ['Moda'], fee: 100 }, 400);
      await a.save('/zones', { name: 'Eksik', neighborhoods: [' . '] }, 400);
      await a.save('/zones', { name: 'Eksik', neighborhoods: ['Moda'], fee: -1, taxRateBp: 0 }, 400);
      const list = (await a.api.get(a.panel + '/zones').expect(200)).body;
      expect(list.zones.map((z: any) => z.name)).toEqual(['Yakın', 'Uzak']);
      const logs = await db.query(`SELECT action FROM audit_logs WHERE account_id=$1 AND action LIKE 'pos.delivery_zone%' ORDER BY action`, [a.accountId]);
      expect(logs.rows.map(r => r.action)).toEqual(['pos.delivery_zone_created', 'pos.delivery_zone_created', 'pos.delivery_zone_created', 'pos.delivery_zone_removed']);
    });

    it('bölge dışı ve mahallesi okunamayan adres reddedilir, hiçbir kayıt kalmaz', async () => {
      const count = async () => (await db.query(`SELECT (SELECT count(*) FROM pos_deliveries WHERE branch_id=$1)::int + (SELECT count(*) FROM pos_tickets WHERE branch_id=$1)::int AS n`, [a.branchId])).rows[0].n;
      const before = await count();
      const out = await home(a, 'Fikirtepe Mah. 3. Sokak No 5'), vague = await home(a, 'Bağdat Caddesi No 5'), named = await home(a, 'No 5', 'Moda');
      expect((await a.post('/orders', own(a, at(out)), 400)).body.code).toBe('DELIVERY_OUT_OF_ZONE');
      expect((await a.post('/orders', own(a, at(named)), 400)).body.code).toBe('DELIVERY_OUT_OF_ZONE');
      expect((await a.post('/orders', own(a, at(vague)), 400)).body.code).toBe('DELIVERY_ZONE_UNKNOWN');
      expect((await a.t.post(a.root + '/quote').send({ addressId: out.addressId }).expect(400)).body.code).toBe('DELIVERY_OUT_OF_ZONE');
      const german = await a.t.post(a.root + '/orders').set('Accept-Language', 'de').send(own(a, at(out))).expect(400);
      expect(german.body.message).toBe('Die Adresse liegt außerhalb des Liefergebiets.');
      expect(await count()).toBe(before);
      // Gel-al ve platform siparişinde bölge aranmaz.
      await a.post('/orders', a.order(at(out)));
      await a.platform();
      const pulled = (await a.post('/pull', a.order({ platform: 'GETIR', externalId: 'bolge-1', courier: 'PLATFORM', orderType: 'DELIVERY', paymentChannel: 'ONLINE' }))).body;
      expect(pulled.total).toBe(10_000);
    });

    it('en az tutar ücretsiz sepete bakar; bölgenin sınırı şubeninkinin yerine geçer', async () => {
      await a.save('/settings', { ...defaults.branch, minimum: 20_000 });
      const [close, away] = [await home(a, 'Caferağa Mah. No 5'), await home(a, 'No 5', 'göztepe mahallesi')];
      const low = (await a.post('/orders', own(a, at(away), { items: [{ ...a.line, quantity: 2 }] }), 400)).body;
      expect(low).toMatchObject({ code: 'DELIVERY_ZONE_MINIMUM', minimum: 25_000, cartTotal: 20_000, zoneName: 'Uzak' });
      expect((await a.post('/orders', own(a, at(close)))).body).toMatchObject({ total: 12_990, deliveryFee: 2_990, zoneName: 'Yakın' });
      // Bölgenin sınırı boşsa şubenin sınırı ücret düşülerek uygulanır.
      await a.api.put(`${a.panel}/zones/${zone.id}`).send({ ...near, minimum: null }).expect(200);
      await a.save('/settings', { ...defaults.branch, minimum: 10_001 });
      await a.post('/orders', own(a, at(close)), 400);
      await a.save('/settings', { ...defaults.branch, minimum: 10_000 });
      await a.post('/orders', own(a, at(close)));
      await a.api.put(`${a.panel}/zones/${zone.id}`).send(near).expect(200);
      await a.save('/settings', defaults.branch);
    });

    it('ücreti sunucu koyar: teklif siparişle aynıdır, istekteki tutar kabul edilmez, çevrimiçi onay ücretli toplamı ister', async () => {
      const where = at(await home(a, 'Osmanağa Mah. No 9'));
      expect((await a.t.post(a.root + '/quote').send({ addressId: where.addressId }).expect(200)).body)
        .toEqual({ zonesActive: true, zone: { id: zone.id, name: 'Yakın' }, neighborhood: 'Osmanağa', minimum: 5_000, fee: 2_990, feeTax: 498, taxRateBp: 2000 });
      await a.post('/orders', own(a, where, { deliveryFee: 0 }), 400);
      const online = own(a, where, { paymentChannel: 'ONLINE', confirmedOnlineKurus: 10_000 });
      expect((await a.post('/orders', online, 409)).body).toMatchObject({ code: 'DELIVERY_ONLINE_CONFIRMATION', total: 12_990, deliveryFee: 2_990 });
      const ok = own(a, where, { paymentChannel: 'ONLINE', confirmedOnlineKurus: 12_990 });
      const first = (await a.post('/orders', ok)).body;
      expect((await a.post('/orders', ok)).body).toMatchObject({ id: first.id, duplicate: true });
      const row = await orderOf(a, first.id);
      expect(row.lines.map((l: any) => [l.name, l.kind, l.total])).toEqual([['Örnek ürün', 'ITEM', 10_000], ['Teslimat ücreti', 'FEE', 2_990]]);
    });

    it('bölge sonradan değişse de siparişin ücreti değişmez; silinen bölgenin adı siparişte kalır', async () => {
      const temp = (await a.save('/zones', { name: 'Geçici', neighborhoods: ['Moda'], fee: 1_000, taxRateBp: 1000 })).body;
      const where = at(await home(a, 'Moda Mah. No 1'));
      const { id } = (await a.post('/orders', own(a, where))).body;
      await a.api.put(`${a.panel}/zones/${temp.id}`).send({ name: 'Geçici', neighborhoods: ['Moda'], fee: 9_000, taxRateBp: 1000 }).expect(200);
      await a.api.delete(`${a.panel}/zones/${temp.id}`).expect(200);
      expect(await orderOf(a, id)).toMatchObject({ total: 11_000, zoneName: 'Geçici', deliveryFee: 1_000 });
      expect((await a.api.get(`${a.panel}/history/${id}`).expect(200)).body).toMatchObject({ zoneName: 'Geçici', deliveryFee: 1_000, deliveryFeeTax: 91 });
    });

    it('mahalle yazmadan bütün adreslere tek ücret: şubede bir tanedir, mahallesi yazılı bölge önce gelir', async () => {
      const k = await deliveryKit(app, 'Tek ücretli şube');
      const flat = { name: 'Bütün adresler', everywhere: true, fee: 4_000, taxRateBp: 2000 };
      const rest = (await k.save('/zones', flat)).body;
      expect(rest).toMatchObject({ everywhere: true, neighborhoods: [], fee: 4_000, active: true });
      expect((await k.save('/zones', { ...flat, name: 'İkinci' }, 409)).body).toMatchObject({ code: 'DELIVERY_ZONE_EVERYWHERE', zoneName: 'Bütün adresler' });
      await k.save('/zones', { ...flat, name: 'Kapalı yedek', active: false });
      const vague = at(await home(k, 'Bağdat Caddesi No 5'));
      expect((await k.t.post(k.root + '/quote').send({ addressId: vague.addressId }).expect(200)).body)
        .toMatchObject({ zonesActive: true, zone: { id: rest.id, name: 'Bütün adresler' }, neighborhood: null, fee: 4_000 });
      expect((await k.post('/orders', own(k, vague))).body).toMatchObject({ total: 14_000, deliveryFee: 4_000, zoneName: 'Bütün adresler' });
      await k.save('/zones', near);
      expect((await k.post('/orders', own(k, at(await home(k, 'Caferağa Mah. No 5'))))).body).toMatchObject({ zoneName: 'Yakın', deliveryFee: 2_990 });
      expect((await k.post('/orders', own(k, at(await home(k, 'Caferağa, Moda Cad. 5'))), 400)).body.code).toBe('DELIVERY_ZONE_UNKNOWN');
      expect((await k.api.get(k.panel + '/zones').expect(200)).body.zones.map((z: any) => z.everywhere)).toEqual([true, true, false]);
      // Eski ekran mahallesiz kaydı yanlışlıkla her yere açmaz.
      await k.save('/zones', { name: 'Boş', neighborhoods: [] }, 400);
      await k.save('/zones', { name: 'Boş' }, 400);
    });

    it('Almanya işletmesinde ücretin KDV oranları ve kasanın satış paketi ülkeninkini taşır; Türkiye paketinde alan yoktur', async () => {
      const k = await deliveryKit(app, 'Berlin şubesi');
      const pkg = async () => (await k.t.get('/pos/menu/terminal').expect(200)).body;
      expect(await pkg()).not.toHaveProperty('taxRates');
      expect((await k.api.get(k.panel + '/zones').expect(200)).body.taxRates).toEqual([0, 100, 1000, 2000]);
      await k.api.patch(`/businesses/${k.businessId}`).send({ country: 'DE' }).expect(200);
      expect((await pkg()).taxRates).toEqual([0, 700, 1900]);
      expect((await k.api.get(k.panel + '/zones').expect(200)).body.taxRates).toEqual([0, 700, 1900]);
      expect((await k.save('/zones', { ...near, taxRateBp: 1900 })).body).toMatchObject({ taxRateBp: 1900 });
    });

    it('eski ekran adresi değiştirince önceki mahalle kalmaz, değiştirmeyince kalır', async () => {
      const saved = await home(a, 'No 7', 'Caferağa');
      const edit = async (address: string) => {
        await a.post('/customer', { name: 'Müşteri', kind: 'Bireysel', phone: saved.phone, addressId: saved.addressId, address, note: 'x' });
        return (await a.post('/customers', { query: saved.phone })).body[0].addresses[0].neighborhood;
      };
      expect(await edit('No 7')).toBe('Caferağa');
      expect(await edit('Göztepe Mah. No 8')).toBe('');
    });

    it('ücret mutfağa ve stoğa gitmez, kampanya indirimine girmez', async () => {
      const promo = (await a.api.post('/pos/ops/promotions').send({ businessId: a.businessId, name: 'Yüzde on', scope: 'TICKET', effectType: 'PERCENT', effectValue: 1000, applyMode: 'AUTO' }).expect(201)).body;
      const { id, ticketId, total } = (await a.post('/orders', own(a, at(await home(a, 'Caferağa Mah. No 11'))))).body;
      expect(total).toBe(9_000 + 2_990);
      await a.act(id, 'approve', { minutes: 15 });
      const kitchen = await db.query(`SELECT name FROM pos_kitchen_items WHERE ticket_id=$1`, [ticketId]);
      expect(kitchen.rows.map(r => r.name)).toEqual(['Örnek ürün']);
      await db.query(`UPDATE pos_promotions SET active=false WHERE id=$1`, [promo.id]);
    });

    it('başka işletme ve yetkisiz personel bölgeyi göremez, değiştiremez', async () => {
      await b.api.get(a.panel + '/zones').expect(404);
      await b.api.post(a.panel + '/zones').send(near).expect(404);
      await b.api.put(`${a.panel}/zones/${zone.id}`).send(near).expect(404);
      // Kendi şubesinin yolundan başka işletmenin bölgesi.
      await b.api.put(`${b.panel}/zones/${zone.id}`).send(near).expect(404);
      await b.api.delete(`${b.panel}/zones/${zone.id}`).expect(404);
      expect((await b.t.get(b.root + '/zones').expect(200)).body).toMatchObject({ zonesActive: false, zones: [] });
      const theirs = await home(a, 'Caferağa Mah. No 5');
      await b.t.post(b.root + '/quote').send({ addressId: theirs.addressId }).expect(404);
      await a.t.get(a.root + '/zones').expect(200);
      await a.kit.terminal(a.terminal.deviceToken).get(a.root + '/zones').expect(401);
      // Aynı hesabın öteki şubesini yöneten kişi bu şubenin bölgesine ve kurye raporuna erişemez.
      const other = (await a.api.post('/branches').send({ businessId: a.businessId, name: 'Öteki şube' }).expect(201)).body.id;
      const manager = a.kit.api(await a.kit.invite('Şube Müdürü', [{ branchId: other }], 'Öteki müdür'));
      await manager.get(`/pos/delivery/${other}/zones`).expect(200);
      await manager.get(a.panel + '/zones').expect(r => expect([403, 404]).toContain(r.status));
      await manager.delete(`/pos/delivery/${other}/zones/${zone.id}`).expect(404);
      await manager.get(a.panel + '/courier-deliveries').expect(r => expect([403, 404]).toContain(r.status));
      expect((await a.api.get(a.panel + '/zones').expect(200)).body.zones.some((z: any) => z.id === zone.id)).toBe(true);
    });
  });

  it('ücret ve KDV\'si fişte, satışta, gün sonunda ve kanal raporlarında aynıdır; iade fişi kanal raporundan düşer', async () => {
    const a = await deliveryKit(app, 'Ücret raporu');
    for (const m of ['FINANCE', 'SALES']) await a.api.put('/modules/' + m).send({ enabled: true }).expect(200);
    // 29,90 TL %20 ve 60,00 TL %10: KDV satır satır yuvarlanır (4,98 + 4,98 + 5,45).
    for (const z of [near, { ...far, minimum: 0 }]) await a.save('/zones', z);
    const ids: { id: string; ticketId: string }[] = [];
    for (const address of ['Caferağa Mah. 1', 'Osmanağa Mah. 2', 'Göztepe Mah. 3']) {
      const { id, ticketId } = (await a.post('/orders', own(a, at(await home(a, address))))).body;
      await deliver(a, id);
      ids.push({ id, ticketId });
    }
    const [fee, tax] = [2_990 * 2 + 6_000, 498 * 2 + 545];
    const receipts = app.get(PosReceiptsService);
    const printed = await app.get(PrismaService).run({ accountId: a.accountId }, async tx =>
      Promise.all(ids.map(i => receipts.billData(tx, { accountId: a.accountId, businessId: a.businessId, branchId: a.branchId } as never, i.ticketId, 'RECEIPT'))));
    expect(printed.map(r => (r.lines as any[]).map(l => l.name))).toEqual(ids.map(() => ['Örnek ürün', 'Teslimat ücreti']));
    // Birinci fişte ücretin oranı yalnız ücrete ait: KDV tablosunun %20 satırı odur.
    expect(printed[0].taxes).toEqual([{ rateBp: 1000, base: 9_091, tax: 909 }, { rateBp: 2000, base: 2_492, tax: 498 }]);
    expect(printed[2].taxes).toEqual([{ rateBp: 1000, base: 9_091 + 5_455, tax: 909 + 545 }]);

    const day = (await db.query(`SELECT DISTINCT business_date::text AS d FROM sales WHERE branch_id=$1`, [a.branchId])).rows[0].d;
    const sold = await db.query(`SELECT COALESCE(SUM(i.total),0)::int AS total FROM sale_items i JOIN sales s ON s.id=i.sale_id WHERE s.branch_id=$1 AND i.name='Teslimat ücreti'`, [a.branchId]);
    expect(sold.rows[0].total).toBe(fee);
    const form = (await a.api.get('/finance/closings/form').query({ branchId: a.branchId, businessDate: day }).expect(200)).body;
    expect(form.deliveries).toEqual([expect.objectContaining({ channel: 'DELIVERY', total: 30_000 + fee, deliveryFee: fee, deliveryFeeTax: tax })]);
    const channels = async () => (await a.api.get('/sales-reports/channels').query({ from: day, to: day }).expect(200)).body.sections.find((s: any) => s.title === 'Teslimat ücreti');
    expect((await channels()).rows).toEqual([{ label: 'DELIVERY', receipts: 3, fee, vat: tax }]);
    const board = (await a.api.get(a.panel + '/orders').query({ from: day, to: day }).expect(200)).body;
    expect(board.channels.find((c: any) => c.channel === 'DELIVERY')).toMatchObject({ gross: 30_000 + fee, deliveryFee: fee, deliveryFeeTax: tax });
    const csv = await a.api.get(a.panel + '/orders/export').query({ from: day, to: day }).expect(200);
    expect(Buffer.isBuffer(csv.body) ? csv.body.toString('utf8') : csv.text).toContain('Teslimat ücreti KDV (kuruş)');
    // Kasa raporunda ayrı satır; ürün adedine girmez, tutarı girer.
    const list = (await a.api.get('/pos-admin/drawers/' + a.branchId).expect(200)).body.stats.products;
    expect(list.pieces).toBe(3);
    expect(list.categories.find((c: any) => c.name === 'Teslimat ücreti')).toMatchObject({ pieces: 0, total: fee });

    // İade fişi ücret satırını da taşır; kanal raporu onu düşer.
    await giveBack(ids[0].ticketId);
    expect((await channels()).rows.reduce((n: number, r: any) => n + r.fee, 0)).toBe(fee - 2_990);
  });

  describe('kurye', () => {
    let a: DeliveryKit, other: any, first: string, second: string, till: DeliveryKit['t'], where: { customerId: string; addressId: string };
    const limit = (courierLimit?: number) => a.save('/settings', { ...defaults.branch, assign: true, couriers: [a.membershipId, other.membershipId], ...(courierLimit === undefined ? {} : { courierLimit }) });
    const ready = async (extra: object = {}) => {
      const { id } = (await a.post('/orders', own(a, where, extra))).body;
      await a.act(id, 'approve', { minutes: 15 }); await a.act(id, 'prepared');
      return id as string;
    };
    const call = (t: DeliveryKit['t'], id: string, extra: object) => t.post(`${a.root}/orders/${id}`).send({ action: 'call', ...extra });
    beforeEach(async () => {
      a = await deliveryKit(app, 'Kurye sınırı');
      other = await a.kit.invite('Şube Müdürü', [{ branchId: a.branchId }], 'İkinci Kurye');
      await a.api.put('/pos/staff/' + other.membershipId + '/pin').send({ pin: '7531' }).expect(200);
      const second_ = await a.kit.pairedTerminal(a.owner, a.branchId, 'Kasa 2');
      till = a.kit.terminal(second_.deviceToken, await a.kit.login(second_.deviceToken, other.membershipId, '7531'));
      where = await a.address();
      await limit();
      first = (await a.post('/shift/open', { membershipId: a.membershipId })).body.id;
      second = (await a.post('/shift/open', { membershipId: other.membershipId })).body.id;
    });

    it('sınır yoksa eskisi gibi; sınıra ulaşan kuryeye atanamaz, teslim yer açar, ayar eski ekranla silinmez', async () => {
      const jobs = [await ready(), await ready(), await ready()];
      await a.act(jobs[0], 'call', { shiftId: first });
      await a.act(jobs[1], 'call', { shiftId: first });
      await limit(2);
      const full = (await a.act(jobs[2], 'call', { shiftId: first }, 409)).body;
      expect(full).toMatchObject({ code: 'DELIVERY_COURIER_FULL', limit: 2, active: 2 });
      expect((await a.get()).body.couriers.find((c: any) => c.id === first)).toMatchObject({ active: 2, full: true });
      // Eski ekran alanı göndermez: sınır kalır.
      await limit();
      expect((await a.api.get(a.panel).expect(200)).body.branch.courierLimit).toBe(2);
      await a.act(jobs[2], 'call', { shiftId: first }, 409);
      await a.act(jobs[0], 'handover'); await a.act(jobs[0], 'deliver');
      await a.act(jobs[2], 'call', { shiftId: first });
      await limit(0);
      await a.act(await ready(), 'call', { shiftId: first });
    });

    it('otomatik atama en az paketi olanı seçer, dolu kuryeyi atlar, hepsi doluysa açıkça durur', async () => {
      await limit(2);
      const shiftOf = async (id: string) => (await db.query(`SELECT shift_id FROM pos_deliveries WHERE id=$1`, [id])).rows[0].shift_id;
      const jobs = [];
      for (let i = 0; i < 5; i++) jobs.push(await ready());
      await a.act(jobs[0], 'call', { shiftId: second });
      await a.act(jobs[1], 'call', { auto: true });
      expect(await shiftOf(jobs[1])).toBe(first);
      await a.act(jobs[2], 'call', { shiftId: second });
      await a.act(jobs[3], 'call', { auto: true });
      expect(await shiftOf(jobs[3])).toBe(first);
      expect((await a.act(jobs[4], 'call', { auto: true }, 409)).body.code).toBe('DELIVERY_COURIER_NONE_FREE');
      expect(await shiftOf(jobs[4])).toBeNull();
      // Ne vardiya ne `auto`: eski yanıt.
      await a.act(jobs[4], 'call', {}, 400);
    });

    it('hazır paket kurye beklerken belirlenen dakikada uyarır; kurye atanınca uyarı kalkar, ayar eski ekranda silinmez', async () => {
      const save = (courierMinutes?: number, status?: number) => a.save('/settings', { ...defaults.branch, assign: true, couriers: [a.membershipId, other.membershipId], ...(courierMinutes === undefined ? {} : { courierMinutes }) }, status);
      const board = async () => (await a.get()).body;
      // Hiç ayarlanmamış şubede ekran, alanı 0 görerek bu sunucunun ayarı tanıdığını anlar.
      expect((await a.api.get(a.panel).expect(200)).body.branch.courierMinutes).toBe(0);
      await save(5);
      const id = await ready();
      const seen = async () => (await board()).orders.find((o: any) => o.id === id);
      expect(await seen()).toMatchObject({ courierWait: 0, courierLate: false });
      await db.query(`UPDATE pos_deliveries SET timeline = (SELECT jsonb_agg(CASE WHEN x->>'action' = 'prepared' THEN jsonb_set(x, '{at}', to_jsonb((now() - interval '6 minutes')::timestamptz)) ELSE x END ORDER BY n) FROM jsonb_array_elements(timeline::jsonb) WITH ORDINALITY AS t(x, n)) WHERE id = $1`, [id]);
      expect(await seen()).toMatchObject({ courierWait: 6, courierLate: true });
      expect((await board()).courierLate).toEqual([id]);
      await save();
      expect((await board()).branch.courierMinutes).toBe(5);
      await save(0);
      expect(await seen()).toMatchObject({ courierWait: 6, courierLate: false });
      await save(5);
      // Platformun iptal ettiği hazır paket yola çıkmayacak: süre de uyarı da yok.
      const external = randomUUID();
      await db.query(`INSERT INTO pos_external_orders (id, account_id, branch_id, delivery_id, platform, external_id, raw) SELECT $2::uuid, account_id, branch_id, id, 'GETIR', ($2::uuid)::text, '{"source":"bridge-v1","remoteCancelled":true}' FROM pos_deliveries WHERE id = $1`, [id, external]);
      expect(await seen()).toMatchObject({ remoteCancelled: true, courierWait: null, courierLate: false });
      expect((await board()).courierLate).toEqual([]);
      await db.query('DELETE FROM pos_external_orders WHERE id = $1', [external]);
      expect(await seen()).toMatchObject({ courierLate: true });
      await a.act(id, 'call', { shiftId: first });
      expect(await seen()).toMatchObject({ courierWait: null, courierLate: false });
      expect((await board()).courierLate).toEqual([]);
      await save(181, 400);
    });

    it('iki kasa aynı anda atasa da sınır aşılmaz', async () => {
      await limit(2);
      const jobs = [];
      for (let i = 0; i < 6; i++) jobs.push(await ready());
      const answers = await Promise.all(jobs.map((id, i) => call(i % 2 ? till : a.t, id, { shiftId: first })));
      expect(answers.map(r => r.status).sort()).toEqual([201, 201, 409, 409, 409, 409]);
      const rest = jobs.filter((_, i) => answers[i].status === 409);
      const auto = await Promise.all(rest.map((id, i) => call(i % 2 ? till : a.t, id, { auto: true })));
      expect(auto.map(r => r.status).sort()).toEqual([201, 201, 409, 409]);
      const counts = await db.query(`SELECT shift_id, count(*)::int AS n FROM pos_deliveries WHERE branch_id=$1 AND shift_id IS NOT NULL GROUP BY 1`, [a.branchId]);
      expect(counts.rows.map(r => r.n)).toEqual([2, 2]);
    });

    it('kurye raporu: seçilen kurye ve günün teslimatları; toplam kasa raporundaki kurye satırıyla aynı', async () => {
      await a.save('/zones', { name: 'Tek', neighborhoods: ['Caferağa'], fee: 1_500, taxRateBp: 2000 });
      const place = at(await home(a, 'Caferağa Mah. 1'));
      const run = async (shiftId: string, paymentChannel: string, quantity: number) => {
        const o = (await a.post('/orders', own(a, place, { paymentChannel, items: [{ ...a.line, quantity }] }))).body;
        for (const [step, extra] of [['approve', { minutes: 15 }], ['prepared', {}], ['call', { shiftId }], ['handover', {}]] as const) await a.act(o.id, step, extra);
        await a.act(o.id, 'deliver');
        return o;
      };
      const cash = await run(first, 'CASH', 1);
      await run(first, 'CARD', 2);
      await run(second, 'CASH', 3);
      await giveBack(cash.ticketId);

      const report = async (q: object = {}, k = a) => (await k.api.get(a.panel + '/courier-deliveries').query(q)).body;
      const all = await report();
      const drawer = (await a.api.get('/pos-admin/drawers/' + a.branchId).expect(200)).body.stats.couriers.rows;
      for (const c of all.couriers) {
        const row = drawer.find((r: any) => r.name === c.name);
        for (const key of ['delivered', 'total', 'cash', 'card', 'online', 'returnedTotal', 'averageMinutes']) expect([key, c[key]]).toEqual([key, row[key]]);
      }
      const mine = await report({ courier: a.membershipId, from: all.from, to: all.to });
      expect(mine.totals).toMatchObject({ delivered: 2, total: 33_000, cash: 11_500, card: 21_500, returnedTotal: 11_500, deliveryFee: 3_000 });
      expect(mine.rows.map((r: any) => [r.total, r.paymentChannel, r.zoneName, r.deliveryFee, r.courierKey])).toEqual([[21_500, 'CARD', 'Tek', 1_500, a.membershipId], [11_500, 'CASH', 'Tek', 1_500, a.membershipId]]);
      expect(mine.rows.reduce((n: number, r: any) => n + r.total, 0)).toBe(mine.totals.total);
      expect(await report({ courier: randomUUID() })).toMatchObject({ rows: [], count: 0, totals: { total: 0 } });
      const old = await report({ from: '2024-01-01', to: '2024-01-02' });
      expect(old).toMatchObject({ rows: [], couriers: [], from: '2024-01-01', to: '2024-01-02' });
      for (const q of [{ from: '2024-02-30' }, { from: '2024-03-02', to: '2024-03-01' }, { from: '2024-01-01', to: '2024-12-01' }]) await a.api.get(a.panel + '/courier-deliveries').query(q).expect(400);
      const b = await deliveryKit(app, 'Başka işletme');
      await b.api.get(a.panel + '/courier-deliveries').expect(404);
      await as(app, 'x').get(a.panel + '/courier-deliveries').expect(401);
    });
  });
});

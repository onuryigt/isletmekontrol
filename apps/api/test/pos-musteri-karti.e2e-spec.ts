/**
 * Müşteri kartı: ad araması yalnız eşleşen kayıtları açar, aynı telefona yeni ad
 * yazılınca kayıtlı ad sessizce değişmez, vergi bilgisi ve cari/üye bağı yeni
 * siparişe gelir, geçmişte iptal sayılmaz ve iade düşülür, tür indirimi yalnız o türde.
 */
import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { type DeliveryKit, deliveryKit } from './pos-delivery-kit';
import { kitchenApp } from './pos6-kit';

jest.setTimeout(180_000);
const TAX = '1234567000';

describe('Müşteri kartı', () => {
  let app: INestApplication, db: Client, a: DeliveryKit, b: DeliveryKit;
  const find = async (k: DeliveryKit, query: string) => (await k.post('/customers', { query })).body;

  beforeAll(async () => {
    ({ app, db } = await kitchenApp());
    a = await deliveryKit(app, 'Kart işletmesi');
    b = await deliveryKit(app, 'Kart rakibi');
    for (const k of [a, b]) for (const m of ['FINANCE', 'LOYALTY']) await k.api.put('/modules/' + m).send({ enabled: true }).expect(200);
  });
  afterAll(async () => { await db?.end(); await app?.close(); });

  it('ad ve tip araması bütün müşterilerin telefonunu açmaz', async () => {
    await a.save('/import', { rows: [
      { name: 'Işıl Örnek', kind: 'Bireysel', phone: '05310000001', address: 'Birinci sokak' },
      { name: 'Bozuk Kayıt', kind: 'Eski', phone: '05310000002' },
    ] });
    // Açılamayan tek kayıt, ilgisiz bir ad aramasını düşürmemeli: satır okunmuyorsa açılmıyordur.
    await db.query("UPDATE pos_customers SET phone_cipher='p1.x.y.z' WHERE branch_id=$1 AND name='Bozuk Kayıt'", [a.branchId]);
    expect(await find(a, 'ISIL')).toMatchObject([{ name: 'Işıl Örnek', phone: '905310000001', addresses: [{ address: 'Birinci sokak' }] }]);
    expect((await find(a, 'bireysel')).map((c: { name: string }) => c.name)).toEqual(['Işıl Örnek']);
    expect((await find(a, '0000001')).map((c: { name: string }) => c.name)).toEqual(['Işıl Örnek']);
    await db.query("DELETE FROM pos_customers WHERE branch_id=$1 AND name='Bozuk Kayıt'", [a.branchId]);
    expect(await find(b, 'ısıl')).toEqual([]);
  });

  it('kayıtlı telefona başka ad: eski ad sessizce değişmez', async () => {
    const row = { name: 'Ayşe Kayıtlı', kind: 'Bireysel', phone: '05310000003', address: 'İkinci sokak' };
    await a.post('/customer', row);
    const res = await a.post('/customer', { ...row, name: 'Başka Kişi', address: 'Üçüncü sokak' }, 409);
    expect(res.body).toMatchObject({ code: 'CUSTOMER_NAME_DIFFERENT', conflicts: [{ row: 1, name: 'Ayşe Kayıtlı' }] });
    let [c] = await find(a, row.phone);
    expect(c).toMatchObject({ name: 'Ayşe Kayıtlı', addresses: [{ address: 'İkinci sokak' }] });
    // Adresi o karttan seçen eski ekran bilerek düzeltiyordur.
    await a.post('/customer', { ...row, name: 'Ayşe Düzeltilmiş', addressId: c.addresses[0].id });
    [c] = await find(a, row.phone);
    expect(c.name).toBe('Ayşe Düzeltilmiş');
    // Yazılış farkı ayrı kişi sayılmaz.
    await a.post('/customer', { ...row, name: 'AYŞE  düzeltilmiş' });
  });

  const id = async (k: DeliveryKit, phone: string) => (await find(k, phone))[0].id as string;
  const cardUrl = (k: DeliveryKit, customerId: string) => `${k.root}/customers/${customerId}`;
  const card = async (k: DeliveryKit, customerId: string, q = '') => (await k.t.get(cardUrl(k, customerId) + q).expect(200)).body;
  const party = async (k: DeliveryKit, name: string, extra: object = {}) =>
    (await k.api.post('/finance/parties').send({ businessId: k.businessId, name, isCustomer: true, posAccount: true, ...extra }).expect(201)).body.id as string;
  const member = async (k: DeliveryKit, name: string, phone?: string) =>
    (await k.api.post('/loyalty/members').send({ businessId: k.businessId, name, consent: true, ...(phone ? { phone } : {}) }).expect(201)).body.id as string;
  const approve = async (k: DeliveryKit, deliveryId: string) => {
    for (const step of ['approve', 'prepared', 'deliver']) await k.act(deliveryId, step, step === 'approve' ? { minutes: 15 } : {});
  };

  it('karttaki vergi bilgisi, cari ve üye yeni siparişe kendiliğinden gelir', async () => {
    const phone = '05310000010';
    await a.post('/customer', { name: 'Fatma Fatura', kind: 'Kurumsal', phone });
    const c = await id(a, phone);
    const cari = await party(a, 'Fatura Cari');
    const uye = await member(a, 'Fatma Üye', '05310000011');
    const tax = { taxId: TAX, title: 'Örnek Gıda Ltd.', taxOffice: 'Kadıköy', city: 'İstanbul' };
    await a.t.put(cardUrl(a, c)).send({ tax: { ...tax, taxId: '1111111111' } }).expect(400);
    await a.t.put(cardUrl(a, c)).send({ tax: { taxId: TAX } }).expect(400);
    const saved = (await a.t.put(cardUrl(a, c)).send({ tax, partyId: cari, memberId: uye }).expect(200)).body;
    expect(saved.customer).toMatchObject({ name: 'Fatma Fatura', tax, billing: { source: 'CUSTOMER', ...tax }, party: { id: cari, name: 'Fatura Cari' }, member: { id: uye }, memberLinked: true });
    // Eski ekranın kaydı kartı boşaltmaz.
    await a.post('/customer', { name: 'Fatma Fatura', kind: 'Kurumsal', phone, address: 'Fatura sokağı' });
    const order = (await a.post('/orders', a.order({ customerId: c }))).body;
    expect(order.customer).toMatchObject({ id: c, hasTax: true, party: { id: cari }, member: { id: uye } });
    const ticket = (await a.t.get('/pos/tickets/' + order.ticketId).expect(200)).body;
    expect(ticket).toMatchObject({ partyId: cari, partyName: 'Fatura Cari' });
    expect((await a.t.get('/pos/terminal/fiscal/' + order.ticketId).expect(200)).body.buyer).toMatchObject({ source: 'CUSTOMER', ...tax });
    const row = (await db.query('SELECT customer_ref FROM pos_tickets WHERE id=$1', [order.ticketId])).rows[0];
    const m = (await db.query('SELECT phone_hash FROM loyalty_members WHERE id=$1', [uye])).rows[0];
    expect(row.customer_ref).toBe('p:' + m.phone_hash);
    // Şifreli durur; denetim izinde yalnız alan adları vardır.
    const raw = (await db.query('SELECT tax_cipher FROM pos_customers WHERE id=$1', [c])).rows[0].tax_cipher;
    expect(raw).toMatch(/^p1\./);
    const log = JSON.stringify((await db.query('SELECT * FROM audit_logs WHERE account_id=$1 AND entity_id=$2', [a.accountId, c])).rows);
    expect(log).toContain('partyId');
    for (const secret of [TAX, 'Örnek Gıda', 'Fatma', '5310000010']) expect(log).not.toContain(secret);
    // Bağ kalkarsa carinin vergi bilgisi de gelmez; kendi bilgisi yoksa carininki gelir.
    const vergili = await party(a, 'Vergili Cari', { taxId: TAX, taxOffice: 'Üsküdar' });
    expect((await a.t.put(cardUrl(a, c)).send({ tax: null, partyId: vergili }).expect(200)).body.customer).toMatchObject({ tax: null, billing: { source: 'PARTY', taxId: TAX, title: 'Vergili Cari', taxOffice: 'Üsküdar' } });
    await db.query('UPDATE ledger_parties SET archived_at=now() WHERE id=$1', [vergili]);
    expect((await card(a, c)).customer).toMatchObject({ billing: null, party: null });
    const next = (await a.post('/orders', a.order({ customerId: c }))).body;
    expect((await a.t.get('/pos/tickets/' + next.ticketId).expect(200)).body.partyId).toBeNull();
  });

  it('aynı telefonlu üye kendiliğinden bulunur; telefonsuz üye bağlanmaz', async () => {
    const phone = '05310000012';
    await a.post('/customer', { name: 'Kendi Üyesi', kind: 'Bireysel', phone });
    const c = await id(a, phone);
    expect((await card(a, c)).customer.member).toBeNull();
    const uye = await member(a, 'Kendi Üyesi', phone);
    expect((await card(a, c)).customer).toMatchObject({ member: { id: uye }, memberLinked: false });
    const res = await a.t.put(cardUrl(a, c)).send({ memberId: await member(a, 'Telefonsuz') }).expect(409);
    expect(res.body.code).toBe('CUSTOMER_MEMBER_NO_PHONE');
  });

  it('geçmiş sayfalıdır; iptal sayılmaz, iade düşülür, kasadaki adisyon da görünür', async () => {
    const phone = '05310000020';
    await a.post('/customer', { name: 'Gamze Geçmiş', kind: 'Bireysel', phone });
    const c = await id(a, phone);
    const made: { id: string; ticketId: string }[] = [];
    for (let i = 0; i < 4; i++) made.push((await a.post('/orders', a.order({ customerId: c, items: [{ ...a.line, quantity: i + 1 }] }))).body);
    // 100, 200, 300 ₺ teslim; 400 ₺ iptal.
    for (const o of made.slice(0, 3)) await approve(a, o.id);
    await a.act(made[3].id, 'reject', { reason: 'Kapalı' });
    // 200 ₺'lik siparişin yarısı, 300 ₺'lik siparişin tamamı iade edildi.
    await db.query('UPDATE pos_tickets SET refunded_total=10000 WHERE id=$1', [made[1].ticketId]);
    await db.query('UPDATE pos_tickets SET refunded_total=total WHERE id=$1', [made[2].ticketId]);
    // Masadaki adisyon telefonundan bulunur.
    const open = (await a.t.post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    await a.kit.cmd(a.t, open, { type: 'SET_CUSTOMER', customer: phone });
    // Başka müşterinin siparişi karışmaz.
    await a.post('/customer', { name: 'Başka Müşteri', kind: 'Bireysel', phone: '05310000021' });
    await a.post('/orders', a.order({ customerId: await id(a, '05310000021') }));
    const all = await card(a, c);
    expect(all.stats).toMatchObject({ orders: 2, total: 20000, refunded: 40000, average: 10000, cancelled: 1, open: 1, refundedOrders: 1 });
    expect(all.history.count).toBe(5);
    expect(all.history.orders.find((o: { ticketId: string }) => o.ticketId === made[1].ticketId)).toMatchObject({ total: 20000, refunded: 10000, net: 10000, deliveryId: made[1].id, items: [{ name: 'Örnek ürün', quantity: 2 }] });
    expect(all.history.orders.find((o: { ticketId: string }) => o.ticketId === made[3].ticketId)).toMatchObject({ status: 'CANCELLED', net: 0 });
    const pages = [0, 1, 2, 3].map(p => card(a, c, `?page=${p}&pageSize=2`));
    const seen = (await Promise.all(pages)).map(p => p.history.orders.map((o: { ticketId: string }) => o.ticketId));
    expect(seen.map(p => p.length)).toEqual([2, 2, 1, 0]);
    expect(new Set(seen.flat())).toEqual(new Set([...made.map(o => o.ticketId), open.id]));
    expect((await a.api.get(`${a.panel}/customers/${c}`).expect(200)).body.stats).toEqual(all.stats);
  });

  it('telefon yalnız boşsa değişir; geçmiş paket siparişleri kartta kalır', async () => {
    await a.save('/import', { rows: [{ name: 'Numara Bir', kind: 'Bireysel', phone: '05310000030' }, { name: 'Numara İki', kind: 'Bireysel', phone: '05310000031' }] });
    const c = await id(a, '05310000030');
    await a.post('/orders', a.order({ customerId: c }));
    const taken = await a.t.put(cardUrl(a, c)).send({ phone: '05310000031' }).expect(409);
    expect(taken.body.code).toBe('CUSTOMER_PHONE_IN_USE');
    await a.t.put(cardUrl(a, c)).send({ phone: '05310000032', name: 'Yeni Ad' }).expect(200);
    expect(await find(a, '05310000030')).toEqual([]);
    expect((await find(a, '05310000032'))[0]).toMatchObject({ id: c, name: 'Yeni Ad' });
    expect((await card(a, c)).history.count).toBe(1);
  });

  it('kiracı, şube ve yetki sınırı', async () => {
    const phone = '05310000040';
    await a.post('/customer', { name: 'Sınır Müşterisi', kind: 'Bireysel', phone });
    const c = await id(a, phone);
    const tax = { taxId: TAX, title: 'Sınır Ltd.' };
    await a.t.put(cardUrl(a, c)).send({ tax }).expect(200);
    await b.t.get(cardUrl(b, c)).expect(404);
    await b.t.put(cardUrl(b, c)).send({ name: 'Ele geçirildi' }).expect(404);
    await b.api.get(`${b.panel}/customers/${c}`).expect(404);
    await b.api.get(`${a.panel}/customers/${c}`).expect(404);
    await a.t.put(cardUrl(a, c)).send({ partyId: await party(b, 'Rakip Cari') }).expect(400);
    await a.t.put(cardUrl(a, c)).send({ memberId: await member(b, 'Rakip Üye', '05310000041') }).expect(400);
    // Aynı hesabın başka şubesi.
    const other = (await a.api.post('/branches').send({ businessId: a.businessId, name: 'İkinci şube' })).body.id;
    await a.api.get(`/pos/delivery/${other}/customers/${c}`).expect(404);
    // Yönetici olmayan satıcı kartı görür ve düzeltir; cari bağını kuramaz.
    await a.api.post('/roles').send({ name: 'Yalnız satış', permissions: [{ permission: 'POS_SELL', scope: 'BRANCH' }] }).expect(201);
    const cashier = await a.kit.invite('Yalnız satış', [{ branchId: a.branchId }], 'Kasiyer Kişi');
    await a.api.put(`/pos/staff/${cashier.membershipId}/pin`).send({ pin: '2580' }).expect(200);
    const till = a.kit.terminal(a.terminal.deviceToken, await a.kit.login(a.terminal.deviceToken, cashier.membershipId, '2580'));
    const seen = (await till.get(cardUrl(a, c)).expect(200)).body.customer;
    expect(seen).toMatchObject({ name: 'Sınır Müşterisi', tax: null, billing: null, hasTax: true });
    expect((await till.put(cardUrl(a, c)).send({ partyId: await party(a, 'Yetkili Cari') }).expect(403)).body.code).toBe('CUSTOMER_LINK_NOT_ALLOWED');
    await till.post(a.root + '/customer').send({ name: 'Sınır Müşterisi', kind: 'Bireysel', phone, memberId: null }).expect(403);
  });
});

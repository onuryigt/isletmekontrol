/**
 * Müşteri kartının ek bilgileri: müşteri kodu şubede tekildir ve aranır; e-posta,
 * cinsiyet ve ek alanlar yalnız şifreli durur, denetim izine değeri yazılmaz.
 */
import type { INestApplication } from '@nestjs/common';
import type { Client } from 'pg';
import { type DeliveryKit, deliveryKit } from './pos-delivery-kit';
import { kitchenApp } from './pos6-kit';

jest.setTimeout(180_000);

describe('Müşteri kartının ek bilgileri', () => {
  let app: INestApplication, db: Client, a: DeliveryKit, b: DeliveryKit;
  const base = (k: DeliveryKit) => `/pos/delivery/${k.branchId}`;
  const put = (k: DeliveryKit, id: string, body: object) => k.api.put(`${base(k)}/customers/${id}`).send(body);
  const read = async (k: DeliveryKit, id: string) => (await k.api.get(`${base(k)}/customers/${id}`).expect(200)).body.customer;
  const find = async (k: DeliveryKit, query: string): Promise<{ name: string; code: string | null }[]> => (await k.post('/customers', { query })).body;
  const add = async (k: DeliveryKit, row: object): Promise<string> => (await k.save('/import', { rows: [{ kind: 'Bireysel', ...row }] })).body.ids[0];

  beforeAll(async () => {
    ({ app, db } = await kitchenApp());
    a = await deliveryKit(app, 'Ek bilgi işletmesi');
    b = await deliveryKit(app, 'Ek bilgi rakibi');
  });
  afterAll(async () => { await db?.end(); await app?.close(); });

  it('bilgiler kaydedilir, okunur, tek tek değişir ve boşaltılır; açık metin durmaz', async () => {
    const id = await add(a, { name: 'Derya Örnek', phone: '05320000001' });
    expect(await read(a, id)).toMatchObject({ code: null, email: null, gender: null, extra: [] });
    const saved = await put(a, id, { code: ' vip-12 ', email: ' Derya@Ornek.com ', gender: 'FEMALE', extra: [{ label: ' Araç  plakası ', value: '34 ABC 01' }, { label: 'Doğum yeri', value: 'İzmir' }] }).expect(200);
    const full = { code: 'VIP-12', email: 'derya@ornek.com', gender: 'FEMALE', extra: [{ label: 'Araç plakası', value: '34 ABC 01' }, { label: 'Doğum yeri', value: 'İzmir' }] };
    expect(saved.body.customer).toMatchObject(full);
    await put(a, id, { gender: null }).expect(200);
    expect(await read(a, id)).toMatchObject({ ...full, gender: null });

    const row = JSON.stringify((await db.query('SELECT * FROM pos_customers WHERE id=$1', [id])).rows);
    const log = (await db.query('SELECT * FROM audit_logs WHERE account_id=$1 AND entity_id=$2 ORDER BY created_at', [a.accountId, id])).rows;
    for (const secret of ['ornek.com', '34 ABC', 'plakası', 'FEMALE']) {
      expect(row).not.toContain(secret);
      expect(JSON.stringify(log)).not.toContain(secret);
    }
    expect(log.map(l => l.meta.fields)).toEqual([['code', 'email', 'extra', 'gender'], ['gender']]);
    // Aynı değer yeniden gönderilince iz düşmez.
    await put(a, id, { code: 'VIP-12', email: 'derya@ornek.com' }).expect(200);
    expect((await db.query('SELECT id FROM audit_logs WHERE account_id=$1 AND entity_id=$2', [a.accountId, id])).rowCount).toBe(2);

    await put(a, id, { code: null, email: null, extra: [] }).expect(200);
    expect(await read(a, id)).toMatchObject({ code: null, email: null, gender: null, extra: [] });
    expect((await db.query('SELECT details_cipher FROM pos_customers WHERE id=$1', [id])).rows).toEqual([{ details_cipher: null }]);
  });

  it('kod aranır; şubede tekildir, başka işletmede yeniden kullanılır', async () => {
    const one = await add(a, { name: 'Kodlu Bir', phone: '05320000002', code: 'K-900' });
    const two = await add(a, { name: 'Kodlu İki', phone: '05320000003' });
    expect(await find(a, 'k-900')).toMatchObject([{ name: 'Kodlu Bir', code: 'K-900' }]);
    expect((await find(a, '900')).map(c => c.name)).toContain('Kodlu Bir');
    expect((await put(a, two, { code: 'k-900' }).expect(409)).body.code).toBe('CUSTOMER_CODE_IN_USE');
    const row = { name: 'Kodlu Üç', kind: 'Bireysel', phone: '05320000004', code: 'K-900' };
    expect((await a.save('/import', { rows: [row] }, 409)).body.code).toBe('CUSTOMER_CODE_IN_USE');
    expect(await find(a, 'Kodlu Üç')).toEqual([]);
    await put(a, one, { code: 'K-900', name: 'Kodlu Birinci' }).expect(200);
    await add(b, { name: 'Rakip', phone: '05320000002', code: 'K-900' });
    expect((await find(b, 'K-900')).map(c => c.name)).toEqual(['Rakip']);
  });

  it('eski ekranın kaydı ve kayıtlı adı koruma ek bilgileri silmez', async () => {
    const id = await add(a, { name: 'Eski Ekran', phone: '05320000005', code: 'E1', email: 'eski@ornek.com' });
    await add(a, { name: 'Eski Ekran', phone: '05320000005', address: 'Yeni sokak' });
    expect(await read(a, id)).toMatchObject({ code: 'E1', email: 'eski@ornek.com' });
    await add(a, { name: 'Başka Ad', phone: '05320000005', onNameConflict: 'KEEP', gender: 'MALE' });
    expect(await read(a, id)).toMatchObject({ name: 'Eski Ekran', code: 'E1', email: 'eski@ornek.com', gender: 'MALE' });
  });

  it('ek fatura kayıtları şifreli durur, ana kayıttan ayrı değişir ve faturada seçenek olarak gelir', async () => {
    const id = await add(a, { name: 'Çok Faturalı', phone: '05320000006', tax: { taxId: '1234567890', title: 'Ana Gıda' } });
    expect(await read(a, id)).toMatchObject({ taxes: [], tax: { title: 'Ana Gıda' } });
    const taxes = [{ label: ' Yazlık  şube ', taxId: '1234567890', title: 'Yazlık Gıda', city: 'İzmir' }, { label: 'Şahsım', taxId: '10000000146', firstName: 'Derya', lastName: 'Örnek' }];
    await put(a, id, { taxes }).expect(200);
    const kept = [{ label: 'Yazlık şube', taxId: '1234567890', kind: 'VKN', title: 'Yazlık Gıda', city: 'İzmir' }, { label: 'Şahsım', taxId: '10000000146', kind: 'TCKN', firstName: 'Derya', lastName: 'Örnek' }];
    // Öteki ek bilgiler değişince fatura kayıtları kalır.
    await put(a, id, { email: 'cok@ornek.com' }).expect(200);
    const card = await read(a, id);
    expect(card).toMatchObject({ email: 'cok@ornek.com', tax: { title: 'Ana Gıda' }, billing: { title: 'Ana Gıda' }, taxCount: 2 });
    expect(card.taxes).toEqual(kept);
    const row = JSON.stringify((await db.query('SELECT * FROM pos_customers WHERE id=$1', [id])).rows);
    const log = JSON.stringify((await db.query('SELECT * FROM audit_logs WHERE account_id=$1 AND entity_id=$2', [a.accountId, id])).rows);
    for (const secret of ['Yazlık', '10000000146']) { expect(row).not.toContain(secret); expect(log).not.toContain(secret); }
    expect(log).toContain('"taxes"');
    // Kasada yalnız kaydın olduğu görünür arama listesinde numara çıkmaz.
    expect(JSON.stringify(await find(a, 'Çok Faturalı'))).not.toContain('10000000146');

    const order = (await a.post('/orders', a.order({ customerId: id }))).body;
    const bill = async () => (await a.t.get('/pos/terminal/fiscal/' + order.ticketId).expect(200)).body;
    expect((await bill()).buyer).toMatchObject({ source: 'CUSTOMER', title: 'Ana Gıda' });
    expect((await bill()).buyers.map((x: any) => [x.label, x.title ?? x.lastName])).toEqual([[null, 'Ana Gıda'], ['Yazlık şube', 'Yazlık Gıda'], ['Şahsım', 'Örnek']]);
    await put(a, id, { taxes: null }).expect(200);
    expect(await read(a, id)).toMatchObject({ taxes: [], taxCount: 0, email: 'cok@ornek.com' });
    expect((await bill()).buyers).toHaveLength(1);
    await put(a, id, { tax: null }).expect(200);
    expect((await bill()).buyers).toEqual([]);
  });

  it('karta bağlı indirimler: müşterinin türüne ve üyesine tanımlanmış açık kampanyalar', async () => {
    const type = (await a.api.post('/pos/customer-types').send({ businessId: a.businessId, name: 'Site' }).expect(201)).body.id;
    const id = await add(a, { name: 'İndirimli', phone: '05320000007', typeId: type });
    expect((await read(a, id)).promotions).toEqual([]);
    const promo = (name: string, extra: object) => a.api.post('/pos/ops/promotions').send({ businessId: a.businessId, name, effectType: 'PERCENT', effectValue: 1000, scope: 'TICKET', ...extra });
    const mine = (await promo('Siteye özel', { customerTypeIds: [type] }).expect(201)).body.id;
    await promo('Herkese', {}).expect(201);
    expect((await read(a, id)).promotions).toEqual([{ id: mine, name: 'Siteye özel' }]);
    expect((await read(a, await add(a, { name: 'İndirimsiz', phone: '05320000008' }))).promotions).toEqual([]);
  });

  it.each([
    ['fatura kaydının adı yok', { taxes: [{ label: ' ', taxId: '1234567890', title: 'X' }] }], ['fatura kaydında geçersiz numara', { taxes: [{ label: 'A', taxId: '1111111111', title: 'X' }] }],
    ['fatura kaydında unvan yok', { taxes: [{ label: 'A', taxId: '1234567890' }] }], ['aynı adlı iki fatura kaydı', { taxes: [{ label: 'Işık', taxId: '1234567890', title: 'X' }, { label: 'ışık', taxId: '1234567890', title: 'Y' }] }],
    ['çok fatura kaydı', { taxes: Array.from({ length: 10 }, (_, i) => ({ label: 'f' + i, taxId: '1234567890', title: 'X' })) }],
    ['kodda boşluk', { code: 'A B' }], ['boş kod', { code: ' ' }], ['e-posta', { email: 'x@' }], ['cinsiyet', { gender: 'X' }],
    ['ad yok', { extra: [{ label: ' ', value: 'x' }] }], ['değer yok', { extra: [{ label: 'x', value: '' }] }],
    ['aynı ad', { extra: [{ label: 'Işık', value: '1' }, { label: 'ışık ', value: '2' }] }],
    ['çok alan', { extra: Array.from({ length: 11 }, (_, i) => ({ label: 'a' + i, value: '1' })) }],
  ])('geçersiz bilgi kaydedilmez: %s', async (_ad, body) => {
    const id = await add(b, { name: 'Sınır', phone: '05320000009' });
    await put(b, id, body).expect(400);
    expect(await read(b, id)).toMatchObject({ code: null, email: null, gender: null, extra: [], taxes: [] });
  });
});

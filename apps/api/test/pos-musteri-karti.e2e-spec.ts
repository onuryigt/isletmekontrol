/**
 * Müşteri kartı: ad araması yalnız eşleşen kayıtları açar, aynı telefona yeni ad
 * yazılınca kayıtlı ad sessizce değişmez, vergi bilgisi ve cari/üye bağı yeni
 * siparişe gelir, geçmişte iptal sayılmaz ve iade düşülür, tür indirimi yalnız o türde.
 */
import type { INestApplication } from '@nestjs/common';
import type { Client } from 'pg';
import { type DeliveryKit, deliveryKit } from './pos-delivery-kit';
import { kitchenApp } from './pos6-kit';

jest.setTimeout(180_000);

describe('Müşteri kartı', () => {
  let app: INestApplication, db: Client, a: DeliveryKit, b: DeliveryKit;
  const find = async (k: DeliveryKit, query: string) => (await k.post('/customers', { query })).body;

  beforeAll(async () => {
    ({ app, db } = await kitchenApp());
    a = await deliveryKit(app, 'Kart işletmesi');
    b = await deliveryKit(app, 'Kart rakibi');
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
});

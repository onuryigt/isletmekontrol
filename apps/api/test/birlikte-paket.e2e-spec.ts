/** Aynı mahalleye giden paketler önerilir, tek adımda aynı kuryeye verilir ve birlikte yola çıkar. */
import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { createTestApp } from './helpers';
import { DeliveryKit, deliveryKit } from './pos-delivery-kit';

jest.setTimeout(240_000);

describe('birlikte gidecek paketler', () => {
  let app: INestApplication, a: DeliveryKit;
  beforeAll(async () => { app = await createTestApp(); a = await deliveryKit(app, 'Birlikte'); });
  afterAll(async () => { await app?.close(); });

  const orders = async () => (await a.get()).body.orders as { id: string; number: number; status: string; shiftId: string | null; together: unknown }[];
  const of = async (id: string) => (await orders()).find(o => o.id === id)!;

  it('öneri, sınır, eski liste ve birlikte çıkış', async () => {
    const settings = (await a.api.get(a.panel).expect(200)).body.branch;
    const save = (extra: object) => a.save('/settings', { ...settings, assign: true, couriers: [a.membershipId], ...extra });
    await save({ courierLimit: 3 });
    const shift = (await a.post('/shift/open', { membershipId: a.membershipId })).body.id as string;

    let phone = 5310000000;
    async function parcel(address: string, extra: object = {}, ready = true) {
      const no = '0' + phone++;
      await a.post('/customer', { name: 'Müşteri', kind: 'Bireysel', phone: no, address, ...extra });
      const [row] = (await a.post('/customers', { query: no })).body;
      const { id } = (await a.post('/orders', a.order({ orderType: 'DELIVERY', customerId: row.id, addressId: row.addresses[0].id }))).body;
      await a.act(id, 'approve', { minutes: 10 });
      if (ready) await a.act(id, 'prepared');
      return id as string;
    }
    const one = await parcel('Caferağa Mah. Moda Cad. 1'), two = await parcel('Sakız Sok. 5', { neighborhood: 'CAFERAĞA MAHALLESİ' });
    const cooking = await parcel('Caferağa Mah. 9', {}, false), far = await parcel('Fenerbahçe Mah. 3');
    const list = await orders();
    const ref = (id: string) => ({ id, number: list.find(o => o.id === id)!.number });
    expect((await of(one)).together).toEqual({ by: 'PLACE', name: 'Caferağa', orders: [{ ...ref(two), address: 'Sakız Sok. 5' }], soon: [{ number: ref(cooking).number, minutes: expect.any(Number) }], couriers: [] });
    expect((await of(far)).together).toBeNull();
    expect((await of(cooking)).together).toBeNull();

    // Hazır olmayan paket seçilirse hiçbiri atanmaz.
    expect((await a.act(one, 'call', { shiftId: shift, together: [two, cooking] }, 409)).body).toMatchObject({ code: 'DELIVERY_TOGETHER_CHANGED', numbers: [ref(cooking).number] });
    expect(await of(one)).toMatchObject({ status: 'READY', shiftId: null });
    await a.act(one, 'cancel', { reason: 'Vazgeçti', together: [two] }, 400);

    await save({ courierLimit: 1 });
    for (const pick of [{ shiftId: shift }, { auto: true }]) {
      expect((await a.act(one, 'call', { ...pick, together: [two] }, 409)).body).toMatchObject({ code: 'DELIVERY_TOGETHER_LIMIT', limit: 1 });
    }
    expect(await of(two)).toMatchObject({ status: 'READY', shiftId: null });

    await save({ courierLimit: 3 });
    expect((await a.act(one, 'call', { auto: true, together: [two, two, one] })).body).toMatchObject({ id: one, status: 'CALLED', together: [two] });
    expect(await of(two)).toMatchObject({ status: 'CALLED', shiftId: shift });

    // Sonradan hazır olana, o mahalleye çıkacak kurye önerilir.
    await a.act(cooking, 'prepared');
    expect((await of(cooking)).together).toMatchObject({ by: 'PLACE', orders: [], couriers: [{ shiftId: shift, numbers: [ref(one).number, ref(two).number] }] });

    expect((await of(one)).together).toMatchObject({ by: 'COURIER', orders: [{ ...ref(two), address: 'Sakız Sok. 5' }] });
    await a.act(one, 'handover', { together: [far] }, 409);
    await a.act(one, 'handover', { together: [two] });
    expect([(await of(one)).status, (await of(two)).status]).toEqual(['HANDOVER', 'HANDOVER']);
    expect((await of(cooking)).together).toBeNull();
    await a.act(one, 'handover', { together: ['yok'] }, 400);

    // İki kasa aynı anda aynı paketi başka paketlerle alırsa biri bütünüyle geri çevrilir.
    await save({ courierLimit: 0 });
    const x = await parcel('Moda Mah. 1'), y = await parcel('Moda Mah. 2'), z = await parcel('Moda Mah. 3');
    const call = (id: string, other: string) => a.t.post(a.root + '/orders/' + id).send({ action: 'call', shiftId: shift, together: [other] });
    const both = await Promise.all([call(x, y), call(z, y)]);
    expect(both.map(r => r.status).sort()).toEqual([201, 409]);
    const lost = both[0].status === 409 ? x : z;
    expect(await of(lost)).toMatchObject({ status: 'READY', shiftId: null });
    expect(await of(y)).toMatchObject({ status: 'CALLED', shiftId: shift });

    // On bir paket sınırın içinde, otuz bir dışında.
    const ids = (n: number) => Array.from({ length: n }, () => randomUUID());
    await a.act(lost, 'call', { shiftId: shift, together: ids(11) }, 404);
    await a.act(lost, 'call', { shiftId: shift, together: ids(31) }, 400);

    // İşletmenin mahalle listesindeki ad, farklı yazılmış iki adresi buluşturur; ilçesi başka olan ayrıdır.
    await a.save('/zones', { name: 'Yakın', neighborhoods: ['Cumhuriyet (Şişli)', 'Cumhuriyet (Kartal)'], minimum: 0, fee: 0, taxRateBp: 1000 });
    await a.save('/zones', { name: 'Öteki', everywhere: true, minimum: 0, fee: 0, taxRateBp: 1000 });
    const s1 = await parcel('Halaskargazi Cad. Cumhuriyet Mah. 5 Şişli'), s2 = await parcel('Abide Sok. 1', { neighborhood: 'Cumhuriyet Mah. (Şişli)' }), kartal = await parcel('Cumhuriyet Mah. 7 Kartal');
    expect((await of(s1)).together).toMatchObject({ by: 'PLACE', name: 'Cumhuriyet (Şişli)', orders: [{ id: s2 }] });
    expect((await of(kartal)).together).toBeNull();
  });
});

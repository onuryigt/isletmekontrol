/** Rezervasyon defteri: kayıt, çakışma, bekleme, oturtma, gelmeyen, kara liste ve hesap ayrımı. */
import { randomUUID } from 'node:crypto';

import { signup } from './helpers';
import { istDay, pos5Setup, Pos5 } from './pos5-kit';

jest.setTimeout(180_000);

describe('rezervasyon', () => {
  let k: Pos5;
  let tables: string[];
  const PHONE = '0532 111 22 33';
  const at = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString();
  const add = async (body: object, status = 201) => (await k.W().post('/pos/reservations').send({ guestName: 'Ayşe Y.', partySize: 4, startsAt: at(60), ...body }).expect(status)).body;
  const setStatus = async (r: any, status: string, code = 200, extra: object = {}) => (await k.W().post(`/pos/reservations/${r.id}/status`).send({ version: r.version, status, ...extra }).expect(code)).body;
  const seat = async (r: any, body: object = {}, status = 200) => (await k.W().post(`/pos/reservations/${r.id}/seat`).send({ version: r.version, ...body }).expect(status)).body;
  const list = async () => (await k.W().get('/pos/reservations').query({ from: istDay(1), to: istDay(-1) }).expect(200)).body;
  const table = async (id: string) => (await k.M().get('/pos/floor').expect(200)).body.areas[0].tables.find((t: any) => t.id === id);

  beforeAll(async () => {
    k = await pos5Setup('Rezervasyon Kafe');
    await k.putSettings({ tableSales: true });
    const area = (await k.kit.api(k.A).post('/pos/areas').send({ branchId: k.A.branchId, name: 'Salon' }).expect(201)).body;
    tables = (await k.kit.api(k.A).post(`/pos/areas/${area.id}/tables`).send({ count: 5, seats: 4 }).expect(201)).body.tables.map((t: any) => t.id);
  });
  afterAll(async () => k?.close());

  it('masa çakışmasını söyler, istenirse kaydeder; masada yaklaşan rezervasyon görünür', async () => {
    const a = await add({ tableIds: [tables[0]], phone: PHONE, note: 'Pencere kenarı' });
    expect(a).toMatchObject({ status: 'BOOKED', durationMin: 120, phone: '905321112233', shortOfSeats: false, tables: [{ id: tables[0] }], createdByName: 'Ali Kasa' });
    expect((await table(tables[0])).reservation).toMatchObject({ id: a.id, guestName: 'Ayşe Y.', partySize: 4 });
    expect(await table(tables[1])).not.toHaveProperty('reservation');
    expect((await add({ guestName: 'Can', tableIds: [tables[0]], startsAt: at(150) }, 409)).code).toBe('POS_RESERVATION_OVERLAP');
    // Biten rezervasyonun ardından aynı masa alınır.
    await add({ guestName: 'Can', tableIds: [tables[0]], startsAt: at(181) });
    expect((await add({ guestName: 'Ece', partySize: 9, tableIds: [tables[0]], allowOverlap: true })).shortOfSeats).toBe(true);
    await add({ tableIds: [randomUUID()] }, 400);
    await add({ startsAt: undefined }, 400);
    await add({ phone: '123' }, 400);
    // Şifreli durur.
    expect(JSON.stringify((await k.db.query('SELECT * FROM pos_reservations WHERE id = $1', [a.id])).rows[0])).not.toContain('5321112233');
  });

  it('düzenleme sürüm ister; gönderilmeyen telefon kalır, boş gönderilen silinir', async () => {
    const r = await add({ guestName: 'Deniz', phone: PHONE });
    const edit = async (body: object, status = 200) => (await k.W().put(`/pos/reservations/${r.id}`).send({ version: r.version, guestName: 'Deniz', partySize: 6, startsAt: r.startsAt, ...body }).expect(status)).body;
    const next = await edit({});
    expect(next).toMatchObject({ partySize: 6, phone: '905321112233', version: 2 });
    expect((await edit({}, 409)).code).toBe('POS_RESERVATION_CHANGED');
    expect((await edit({ version: 2, phone: '' })).phone).toBeNull();
  });

  it('oturtma adisyonu ad ve kişi sayısıyla açar; aynı anda iki kez ve tekrar denenince tek adisyon olur', async () => {
    const r = await add({ guestName: 'Mert', partySize: 3, tableIds: [tables[1]] });
    const [x, y] = await Promise.all([seat(r), seat(r)]);
    expect(x.ticketId).toBe(y.ticketId);
    expect((await seat(r)).ticketId).toBe(x.ticketId);
    const t = (await k.M().get(`/pos/tickets/${x.ticketId}`).expect(200)).body;
    expect(t).toMatchObject({ guestCount: 3, customerName: 'Mert', tableId: tables[1] });
    const seated = (await list()).reservations.find((i: any) => i.id === r.id);
    expect(seated).toMatchObject({ status: 'SEATED', ticket: { id: x.ticketId, status: 'OPEN' } });
    expect((await setStatus(seated, 'BOOKED', 409)).code).toBe('POS_RESERVATION_TICKET');
    // Dolu masaya oturtulmaz; rezervasyon yerinde kalır.
    const other = await add({ guestName: 'Nil', tableIds: [tables[1]], allowOverlap: true });
    expect((await seat(other, {}, 409)).code).toBe('TABLE_OCCUPIED');
    expect((await seat(other, { tableId: tables[2] })).reservation.tables.map((i: any) => i.id)).toEqual([tables[2]]);
    // Yanlış oturtma: boş adisyon kapanınca geri alınır ve yeniden oturtulur.
    await k.kit.cmd(k.W(), t, { type: 'DISCARD' } as any);
    const back = await setStatus(seated, 'BOOKED');
    expect(back).toMatchObject({ status: 'BOOKED', ticket: null });
    expect((await seat(back)).ticketId).not.toBe(x.ticketId);
  });

  it('bekleme listesi, gelmeyen misafir ve geçmişi', async () => {
    const w = await add({ guestName: 'Kapıda', status: 'WAITING', startsAt: undefined, quotedMinutes: 20 });
    expect(w).toMatchObject({ status: 'WAITING', quotedMinutes: 20 });
    expect((await seat(w, {}, 400)).message).toContain('masa');
    expect((await seat(w, { tableId: tables[3] })).reservation.status).toBe('SEATED');
    const early = await add({ guestName: 'Geç', phone: '+49 151 23456789' });
    expect((await setStatus(early, 'NO_SHOW', 409)).code).toBe('POS_RESERVATION_EARLY');
    const late = await add({ guestName: 'Geç', phone: '+49 151 23456789', startsAt: at(-90) });
    expect((await setStatus(late, 'NO_SHOW')).guest).toMatchObject({ noShows: 1, visits: 0, blocked: null });
    expect((await add({ guestName: 'Geç', phone: '004915123456789' })).guest.noShows).toBe(1);
    const { summary } = await list();
    expect(summary).toMatchObject({ noShow: 1, waiting: 0 });
    expect(summary.expectedGuests).toBeGreaterThan(0);
  });

  it('kara listedeki misafirde uyarır; yalnız yönetici yönetir, başka hesap göremez', async () => {
    const api = k.kit.api(k.A);
    const blocked = (await api.post('/pos-admin/blocked-guests').send({ businessId: k.A.businessId, name: 'Sorunlu', phone: '0555 000 11 22', reason: 'Üç kez gelmedi' }).expect(201)).body.guests;
    expect(blocked).toEqual([expect.objectContaining({ name: 'Sorunlu', phone: '905550001122', reason: 'Üç kez gelmedi' })]);
    expect(await add({ phone: '05550001122' }, 409)).toMatchObject({ code: 'POS_GUEST_BLOCKED', reason: 'Üç kez gelmedi' });
    const r = await add({ phone: '05550001122', allowBlocked: true });
    expect(r.guest.blocked).toEqual({ reason: 'Üç kez gelmedi' });
    // Panelden aynı defter.
    const panel = (await api.get('/pos-admin/reservations').query({ branchId: k.A.branchId, from: istDay(0), to: istDay(-1) }).expect(200)).body;
    expect(panel.reservations.map((i: any) => i.id)).toContain(r.id);
    await api.post(`/pos-admin/reservations/${r.id}/status`).send({ version: r.version, status: 'CANCELLED', reason: 'Vazgeçti' }).expect(200);
    await api.get('/pos-admin/reservations').query({ branchId: k.A.branchId, from: '2026-13-45' }).expect(400);
    const other = await signup(k.app, 'Öteki Kafe');
    await k.kit.api(other, other).put('/modules/POS').send({ enabled: true }).expect(200);
    await k.kit.api(other, other).get('/pos-admin/reservations').query({ branchId: k.A.branchId }).expect(404);
    await k.kit.api(other, other).post(`/pos-admin/reservations/${r.id}/status`).send({ version: 2, status: 'BOOKED' }).expect(404);
    await k.kit.api(other, other).delete(`/pos-admin/blocked-guests/${blocked[0].id}`).expect(404);
    expect((await api.delete(`/pos-admin/blocked-guests/${blocked[0].id}`).expect(200)).body.guests).toEqual([]);
  });
});

import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import type { Client } from 'pg';
import request from 'supertest';

import { localClock, addDays } from '../src/common/clock';
import { defaults } from '../src/pos/delivery/settings';
import { DeliveryKit, deliveryKit } from './pos-delivery-kit';
import { kitchenApp } from './pos6-kit';

jest.setTimeout(180_000);

/** u-merkez F4: resmi tatilin şube saatine kendiliğinden uygulanması, "bu tatilde açığız" istisnası, QR menü ve uygulamadaki "şu an açık". */
describe('resmi tatil ve şube çalışma saati', () => {
  let app: INestApplication, db: Client, a: DeliveryKit, b: DeliveryKit;
  const http = () => request(app.getHttpServer());
  const today = () => localClock(new Date(), 'Europe/Istanbul').day;
  const hours = (k: DeliveryKit) => `/branches/${k.branchId}/working-hours`;
  const allWeek = Array.from({ length: 7 }, (_, weekday) => ({ weekday, closed: false, openMinute: 0, closeMinute: 1439 }));

  beforeAll(async () => {
    ({ app, db } = await kitchenApp());
    a = await deliveryKit(app, 'Tatil A');
    b = await deliveryKit(app, 'Tatil B');
    await a.api.put(hours(a)).send({ days: allWeek }).expect(200);
    // Bugün işletmenin tatil listesinde (puantajla ortak liste).
    await db.query(
      `INSERT INTO business_holidays (id, account_id, business_id, date, name) VALUES (gen_random_uuid(), $1, $2, $3, 'Deneme Bayramı')`,
      [a.accountId, a.businessId, today()],
    );
  });
  afterAll(async () => { await db?.end(); await app?.close(); });

  it('tatil kuralı kapalıyken haftalık saat geçerli; açılınca bugün kendiliğinden kapalı', async () => {
    const before = (await a.api.get(hours(a)).expect(200)).body;
    expect(before.closedOnHolidays).toBe(false);
    expect(before.today).toMatchObject({ date: today(), closed: false, source: 'WEEK', holidayName: 'Deneme Bayramı' });
    expect(before.specialDays.map((d: { date: string }) => d.date)).toContain(today());

    const after = (await a.api.put(`${hours(a)}/holiday-policy`).send({ closedOnHolidays: true }).expect(200)).body;
    expect(after.today).toMatchObject({ closed: true, source: 'HOLIDAY_CLOSED' });
  });

  it('QR menü tatilde kapalı görünür; "bu tatilde açığız" istisnasıyla açılır', async () => {
    const table = await a.table();
    await a.save('/menu', { ...defaults.qr, published: true, orders: true });
    const token = (await a.api.get(a.panel).expect(200)).body.links.find((l: { id: string }) => l.id === table).url.split('#')[1] as string;
    expect((await http().get('/pos/qr').set('x-menu-token', token).expect(200)).body.open).toBe(false);

    const opened = (await a.api.put(`${hours(a)}/special-days/${today()}`).send({ open: true, note: 'Bayramda açığız' }).expect(200)).body;
    expect(opened.today).toMatchObject({ closed: false, source: 'SPECIAL_OPEN', note: 'Bayramda açığız' });
    expect((await http().get('/pos/qr').set('x-menu-token', token).expect(200)).body.open).toBe(true);

    await a.api.delete(`${hours(a)}/special-days/${today()}`).expect(200);
    expect((await http().get('/pos/qr').set('x-menu-token', token).expect(200)).body.open).toBe(false);
    await a.api.delete(`${hours(a)}/special-days/${today()}`).expect(404);
  });

  it('istisna doğrulamaları ve hesap ayrımı', async () => {
    const url = (d: string) => `${hours(a)}/special-days/${d}`;
    await a.api.put(url(addDays(today(), -1))).send({ open: false }).expect(400);
    await a.api.put(url(addDays(today(), 400))).send({ open: false }).expect(400);
    await a.api.put(url('2027-13-01')).send({ open: false }).expect(400);
    await a.api.put(url(addDays(today(), 3))).send({ open: false, openMinute: 600, closeMinute: 900 }).expect(400);
    await a.api.put(url(addDays(today(), 3))).send({ open: true, openMinute: 600 }).expect(400);
    const set = (await a.api.put(url(addDays(today(), 3))).send({ open: true, openMinute: 600, closeMinute: 900 }).expect(200)).body;
    expect(set.specialDays.find((d: { date: string }) => d.date === addDays(today(), 3))).toMatchObject({ source: 'SPECIAL_OPEN', openMinute: 600, closeMinute: 900 });
    // Başka hesap bu şubeyi göremez, yazamaz.
    await b.api.get(hours(a)).expect(404);
    await b.api.put(`${hours(a)}/holiday-policy`).send({ closedOnHolidays: false }).expect(404);
    await b.api.put(url(addDays(today(), 4))).send({ open: false }).expect(404);
    // B'nin tatil kuralı yok; A'nın tatili B'yi etkilemez.
    // B'nin özel günü yok; listede yalnız sabit tarihli resmi tatiller (kendiliğinden) görünür.
    const bView = (await b.api.get(hours(b)).expect(200)).body;
    expect(bView.closedOnHolidays).toBe(false);
    expect(bView.specialDays.every((d: { source: string }) => d.source === 'WEEK' || d.source === 'ALWAYS' || d.source === 'HOLIDAY_CLOSED')).toBe(true);
    expect(bView.specialDays.map((d: { holidayName: string }) => d.holidayName)).toEqual(expect.arrayContaining(['Yılbaşı', 'Cumhuriyet Bayramı']));
    // İşlem kaydı.
    const audit = await db.query(`SELECT action FROM audit_logs WHERE account_id = $1 AND action LIKE 'branch.%' ORDER BY created_at`, [a.accountId]);
    expect(audit.rows.map((r) => r.action)).toEqual(expect.arrayContaining(['branch.holiday_policy_updated', 'branch.special_day_set', 'branch.special_day_removed']));
  });

  it('müşteri uygulamasındaki şube listesi tatilde "kapalı" ve tatil adını gösterir', async () => {
    await a.api.put('/modules/LOYALTY').send({ enabled: true }).expect(200);
    await a.api.put('/loyalty/program').send({ businessId: a.businessId, type: 'POINTS', active: true, name: 'Puan', earnRateBp: 500, expiryDays: 90 }).expect(200);
    const appToken = (await a.api.get('/mobile-admin').query({ businessId: a.businessId }).expect(200)).body.appToken;
    const list = (await http().get('/mobile-app/branches').set('x-app-token', appToken).expect(200)).body.items;
    const mine = list.find((x: { id: string }) => x.id === a.branchId);
    expect(mine.state).toMatchObject({ known: true, open: false, holiday: 'Deneme Bayramı', special: 'HOLIDAY_CLOSED' });
  });
});

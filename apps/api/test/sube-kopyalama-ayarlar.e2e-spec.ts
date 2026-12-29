/** Şube kopyalama: çalışma saatleri, şubeye özel fiş tasarımları ve paket servis ayarları. */
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import request from 'supertest';

import { FakePaymentProvider } from '../src/billing/payment-provider';
import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';

const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

describe('Şube ayarlarını kopyalama', () => {
  let app: INestApplication, db: Client, A: SignedUp, bar: string, kitchen: string;
  const api = (p: { token: string } = A) => as(app, p.token, A.accountId);
  const rows = async (sql: string, ...values: unknown[]) => (await db.query(sql, values)).rows;
  const copy = async (body: object, status = 201) => (await api().post(`/branches/${A.branchId}/copy`).send(body).expect(status)).body;
  const template = (body: object) => api().post('/pos/receipt-templates').send({ businessId: A.businessId, ...body }).expect(201).then((r) => r.body);
  const templates = (branchId: string) => rows('SELECT id, name, kind, blocks, station_ids, is_active, version FROM pos_receipt_templates WHERE branch_id = $1 AND archived_at IS NULL ORDER BY name', branchId);

  beforeAll(async () => {
    app = await createTestApp({ payments: new FakePaymentProvider('succeed', 'test-bildirim-sirri') });
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Ayar Kafe');
    await api().put('/modules/POS').send({ enabled: true }).expect(200);
    const days = [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, closed: weekday === 1, openMinute: 600, closeMinute: 120 }));
    await api().put(`/branches/${A.branchId}/working-hours`).send({ days }).expect(200);
    await api().put(`/branches/${A.branchId}/working-hours/holiday-policy`).send({ closedOnHolidays: true }).expect(200);
    await api().put(`/branches/${A.branchId}/working-hours/special-days/${day(20)}`).send({ open: true, openMinute: 720, closeMinute: 900, note: 'Tadilat' }).expect(200);
    await db.query('INSERT INTO branch_special_days (id, account_id, branch_id, date, open, updated_at) VALUES ($1, $2, $3, $4, false, now())', [randomUUID(), A.accountId, A.branchId, day(-20)]);

    kitchen = (await api().post('/pos/stations').send({ businessId: A.businessId, name: 'Mutfak' }).expect(201)).body.id;
    bar = (await api().post('/pos/stations').send({ businessId: A.businessId, branchId: A.branchId, name: 'Bar', kind: 'BAR' }).expect(201)).body.id;
    await template({ kind: 'BILL', name: 'Ortak fiş' });
    const own = await template({ kind: 'BILL', name: 'Bahçe fişi', branchId: A.branchId });
    await api().put(`/pos/receipt-templates/${own.id}`).send({ version: 1, name: 'Bahçe fişi iki' }).expect(200);
    await template({ kind: 'KITCHEN', name: 'Bar fişi', branchId: A.branchId, stationIds: [bar] });
    await template({ kind: 'KITCHEN', name: 'Mutfak fişi', branchId: A.branchId, stationIds: [kitchen] });

    const settings = {
      branch: { phone: false, assign: true, printOnAccept: false, requireMinutes: true, scheduledOrders: true, alertMinutes: 25, minimum: 15_000, retention: 90, courierLimit: 3, couriers: [randomUUID()] },
      platforms: { GETIR: { enabled: true, secret: 'gizli-anahtar', remoteBranch: '42', mappings: [], minutes: 30, commissionBp: 0 } },
      qr: { published: true, wifi: 'kaynak-wifi', products: [] },
    };
    await db.query('INSERT INTO pos_delivery_settings (id, account_id, branch_id, settings) VALUES ($1, $2, $3, $4)', [randomUUID(), A.accountId, A.branchId, settings]);
    for (const z of [{ name: 'Yakın', neighborhoods: ['Moda', 'Caferağa'], fee: 2_000, taxRateBp: 1_000, minimum: 10_000 }, { name: 'Uzak', everywhere: true, neighborhoods: [], fee: 5_000, taxRateBp: 1_000, active: false }])
      await api().post(`/pos/delivery/${A.branchId}/zones`).send(z).expect(201);
  });
  afterEach(() => db.query('UPDATE branches SET archived_at = now() WHERE account_id = $1 AND id <> $2 AND archived_at IS NULL', [A.accountId, A.branchId]));
  afterAll(async () => { await db?.end(); await app?.close(); });

  it('form neyin taşınacağını sayar; bölüm istenmezse bu ayarlar taşınmaz', async () => {
    const form = (await api().get(`/branches/${A.branchId}/copy`).expect(200)).body;
    expect(form.canCopy).toEqual({ FLOOR: true, STATIONS: true, PRICES: true, HOURS: true, RECEIPTS: true, DELIVERY: true });
    expect(form.copies).toMatchObject({ workingDays: 7, specialDays: 1, receipts: 3, deliveryZones: 2, deliverySettings: 1 });
    const made = await copy({ name: 'Eski istek' });
    expect(made.copied).not.toHaveProperty('workingDays');
    expect(await rows('SELECT 1 FROM branch_working_hours WHERE branch_id = $1', made.branch.id)).toEqual([]);
    expect(await templates(made.branch.id)).toEqual([]);
  });

  it('çalışma saatleri, tatil kuralı ve gelecek özel günler geçer', async () => {
    const made = await copy({ name: 'Saatli', parts: ['HOURS'] });
    expect(made.copied).toMatchObject({ workingDays: 7, specialDays: 1 });
    const read = async (id: string) => (await api().get(`/branches/${id}/working-hours`).expect(200)).body;
    const [from, to] = [await read(A.branchId), await read(made.branch.id)];
    expect(to).toMatchObject({ configured: true, closedOnHolidays: true });
    expect(to.days).toEqual(from.days);
    expect(to.specialDays).toEqual(from.specialDays);
    expect((await rows('SELECT date FROM branch_special_days WHERE branch_id = $1', made.branch.id)).length).toBe(1);
  });

  it('fiş tasarımı içeriği ve etkinliğiyle geçer; istasyonu taşınmayan mutfak fişi bütün istasyonlara yayılmaz, atlanır', async () => {
    const source = await templates(A.branchId);
    const alone = await copy({ name: 'Fişli', parts: ['RECEIPTS'] });
    expect(alone.copied).toMatchObject({ receipts: 2, receiptsSkipped: 1 });
    const got = await templates(alone.branch.id);
    expect(got.map((t) => [t.name, t.station_ids, t.is_active, t.version])).toEqual([['Bahçe fişi iki', [], true, 1], ['Mutfak fişi', [kitchen], true, 1]]);
    expect(got[0].blocks).toEqual(source.find((t) => t.name === 'Bahçe fişi iki')!.blocks);
    expect((await rows('SELECT version FROM pos_receipt_template_versions WHERE template_id = $1', got[0].id))).toEqual([{ version: 1 }]);

    const both = await copy({ name: 'Fişli ve barlı', parts: ['STATIONS', 'RECEIPTS'] });
    expect(both.copied).toMatchObject({ receipts: 3 });
    expect(both.copied).not.toHaveProperty('receiptsSkipped');
    expect((await templates(both.branch.id)).find((t) => t.name === 'Bar fişi')!.station_ids).toEqual([both.stations[0].id]);
    expect(await templates(A.branchId)).toEqual(source);
  });

  it('paket servis ayarı ve bölgeleri geçer; platform anahtarı, QR menü ve kuryeler geçmez', async () => {
    const made = await copy({ name: 'Paketçi', parts: ['DELIVERY'] });
    expect(made.copied).toMatchObject({ deliveryZones: 2, deliverySettings: 1 });
    const [{ settings }] = await rows('SELECT settings FROM pos_delivery_settings WHERE branch_id = $1', made.branch.id);
    expect(settings.branch).toEqual({ phone: false, assign: false, printOnAccept: false, requireMinutes: true, scheduledOrders: true, alertMinutes: 25, minimum: 15_000, retention: 90, courierLimit: 3, couriers: [] });
    expect(settings.platforms).toEqual({});
    expect(settings.qr).toMatchObject({ published: false, wifi: '' });
    expect(JSON.stringify(settings)).not.toContain('gizli-anahtar');
    const zones = (await api().get(`/pos/delivery/${made.branch.id}/zones`).expect(200)).body.zones;
    expect(zones.map(({ id: _, ...z }: any) => z)).toEqual([
      expect.objectContaining({ name: 'Yakın', neighborhoods: ['Moda', 'Caferağa'], fee: 2_000, taxRateBp: 1_000, minimum: 10_000, active: true }),
      expect.objectContaining({ name: 'Uzak', everywhere: true, fee: 5_000, active: false }),
    ]);
  });

  it('şubeyi düzenleme ve satış yönetme yetkisi olmayan bu bölümleri taşıyamaz', async () => {
    const roleId = (await api().post('/roles').send({ name: 'Açan', permissions: ['BRANCH_VIEW', 'BRANCH_CREATE'].map((permission) => ({ permission, scope: 'ACCOUNT' })) }).expect(201)).body.id;
    const inv = await api().post('/invitations').send({ email: uniqueEmail('ayar'), roleId, units: [] }).expect(201);
    const token = (await request(app.getHttpServer()).post('/invitations/accept').send({ token: inv.body.token, fullName: 'Kişi', password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true }).expect(200)).body.accessToken;
    expect((await api({ token }).get(`/branches/${A.branchId}/copy`).expect(200)).body.canCopy).toMatchObject({ HOURS: false, RECEIPTS: false, DELIVERY: false });
    for (const part of ['HOURS', 'RECEIPTS', 'DELIVERY'])
      expect((await api({ token }).post(`/branches/${A.branchId}/copy`).send({ name: 'Yetkisiz', parts: [part] }).expect(403)).body.code).toBe('BRANCH_COPY_FORBIDDEN');
  });
});

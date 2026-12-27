/**
 * Şube kopyalama: masa planı, istasyon, şube fiyatı ve seçilen ekip tek
 * işlemde taşınır. Şube kartı: şehir, ilçe, son satış, sonraki ödeme.
 */
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import request from 'supertest';

import { FakePaymentProvider } from '../src/billing/payment-provider';
import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';

type Who = { token: string; membershipId: string };
const table = (name: string, x: number, extra: object = {}) => ({ name, shape: 'RECT', x, y: 0, w: 1, h: 1, rotation: 0, seats: 4, ...extra });

describe('Şube kopyalama', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let B: SignedUp;
  let teaId: string;
  let barId: string;

  const api = (p: { token: string } = A, account = A) => as(app, p.token, account.accountId);
  const role = async (name: string, permissions: [string, string][]) =>
    (await api().post('/roles').send({ name, permissions: permissions.map(([permission, scope]) => ({ permission, scope })) }).expect(201)).body.id as string;
  const join = async (roleId: string, units: object[], fullName: string): Promise<Who> => {
    const inv = await api().post('/invitations').send({ email: uniqueEmail('kopya'), roleId, units }).expect(201);
    const acc = await request(app.getHttpServer()).post('/invitations/accept')
      .send({ token: inv.body.token, fullName, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true }).expect(200);
    return { token: acc.body.accessToken, membershipId: acc.body.membershipId };
  };
  const branch = async (name: string, account = A) => (await api(account, account).post('/branches').send({ businessId: account.businessId, name }).expect(201)).body.id as string;
  const rows = async (sql: string, ...values: unknown[]) => (await db.query(sql, values)).rows;
  const units = async (membershipId: string) => (await rows('SELECT branch_id FROM membership_units WHERE membership_id = $1', membershipId)).map((r) => r.branch_id);
  /** Bir şubenin kopyalamayla ilgili her satırı. */
  const snapshot = async (branchId: string) => JSON.stringify(await Promise.all([
    rows('SELECT * FROM branches WHERE id = $1', branchId),
    ...['pos_areas', 'pos_tables', 'pos_stations', 'pos_menu_item_prices', 'pos_channel_prices', 'membership_units'].map((t) => rows(`SELECT * FROM ${t} WHERE branch_id = $1 ORDER BY id`, branchId)),
    rows('SELECT r.* FROM pos_station_routes r JOIN pos_stations s ON s.id = r.station_id WHERE s.branch_id = $1 ORDER BY r.id', branchId),
  ]));

  beforeAll(async () => {
    app = await createTestApp({ payments: new FakePaymentProvider('succeed', 'test-bildirim-sirri') });
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Kopya Kafe');
    B = await signup(app, 'Öteki Kafe');
    for (const x of [A, B]) await api(x, x).put('/modules/POS').send({ enabled: true }).expect(200);

    const area = (await api().post('/pos/areas').send({ branchId: A.branchId, name: 'Bahçe', gridCols: 12, gridRows: 6 }).expect(201)).body;
    await api().patch(`/pos/areas/${area.id}`).send({ showPlan: false, colorBase: 'LAST_ORDER' }).expect(200);
    await api().put(`/pos/areas/${area.id}/layout`).send({
      layoutVersion: 1, tables: [table('Masa 1', 0, { seats: 6 }), table('Masa 2', 1, { shape: 'ROUND' }), table('Eski masa', 2)],
      fixtures: [{ id: 'kasa', kind: 'CASHIER', x: 5, y: 5, w: 1, h: 1, rotation: 0 }],
    }).expect(200);
    await db.query("UPDATE pos_tables SET archived_at = now() WHERE branch_id = $1 AND name = 'Eski masa'", [A.branchId]);
    await db.query("UPDATE pos_tables SET dirty_at = now() WHERE branch_id = $1 AND name = 'Masa 2'", [A.branchId]);
    const old = (await api().post('/pos/areas').send({ branchId: A.branchId, name: 'Eski bölüm' }).expect(201)).body;
    await api().patch(`/pos/areas/${old.id}`).send({ archived: true }).expect(200);

    await api().post('/pos/stations').send({ businessId: A.businessId, name: 'Mutfak' }).expect(201);
    barId = (await api().post('/pos/stations').send({ businessId: A.businessId, branchId: A.branchId, name: 'Bar', kind: 'BAR', targetMinutes: 7, warnMinutes: 3, isDefault: true }).expect(201)).body.id;
    const item = async (name: string) => {
      const id = randomUUID();
      await db.query('INSERT INTO pos_menu_items (id, account_id, business_id, name, product_key, price, tax_rate_bp, updated_at) VALUES ($1, $2, $3, $4, lower($4), 5000, 1000, now())', [id, A.accountId, A.businessId, name]);
      return id;
    };
    teaId = await item('Çay');
    const soupId = await item('Çorba');
    await api().put('/pos/routes').send({ businessId: A.businessId, items: [{ menuItemId: teaId, stationIds: [barId] }] }).expect(200);
    await db.query('INSERT INTO pos_menu_item_prices (id, account_id, item_id, branch_id, price, available, staff_points, updated_at) VALUES ($1, $2, $3, $4, 6500, true, 3, now()), ($5, $2, $6, $4, NULL, false, NULL, now())',
      [randomUUID(), A.accountId, teaId, A.branchId, randomUUID(), soupId]);
    await db.query("INSERT INTO pos_channel_prices (id, account_id, branch_id, channel, target, price) VALUES ($1, $2, $3, 'DELIVERY', $4, 7000)", [randomUUID(), A.accountId, A.branchId, `item:${teaId}`]);
    await db.query("UPDATE branches SET timezone = 'Europe/Berlin', day_cutoff_hour = 4 WHERE id = $1", [A.branchId]);
    await api().post('/pos/terminal-profiles').send({ businessId: A.businessId, name: 'Garson tableti', role: 'ORDER', settings: {} }).expect(201);
  });

  // Deneme hesabı beş şube açabilir; bir testin şubeleri ötekinin sınırını doldurmasın.
  afterEach(() => db.query('UPDATE branches SET archived_at = now() WHERE account_id = $1 AND id <> $2 AND archived_at IS NULL', [A.accountId, A.branchId]));

  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  it('masa planı, istasyon ve fiyatlar yeni şubeye geçer; kaynak şube değişmez', async () => {
    const before = await snapshot(A.branchId);
    const res = await api().post(`/branches/${A.branchId}/copy`).send({ name: 'Moda', city: ' İstanbul ', district: 'Kadıköy' }).expect(201);
    const id = res.body.branch.id;
    expect(res.body.branch).toMatchObject({ name: 'Moda', businessId: A.businessId, city: 'İstanbul', district: 'Kadıköy', timezone: 'Europe/Berlin', dayCutoffHour: 4, address: null });
    expect(res.body.copied).toEqual({ areas: 1, tables: 2, stations: 1, routes: 1, prices: 2, channelPrices: 1 });
    expect(res.body.shared).toEqual({ stations: 1, profiles: 1 });
    expect(res.body.members).toEqual({ added: [], skipped: [] });
    expect(res.body.stations).toEqual([{ from: 'Bar', id: expect.any(String), name: 'Bar (Moda)' }]);

    const plan = (await api().get(`/pos/floor-plan?branchId=${id}`).expect(200)).body;
    expect(plan.areas).toHaveLength(1);
    expect(plan.areas[0]).toMatchObject({ name: 'Bahçe', gridCols: 12, gridRows: 6, showPlan: false, colorBase: 'LAST_ORDER', layoutVersion: 1, fixtures: [expect.objectContaining({ id: 'kasa', kind: 'CASHIER' })] });
    expect(plan.areas[0].tables).toEqual([
      expect.objectContaining({ name: 'Masa 1', seats: 6, x: 0, dirty: false }),
      expect.objectContaining({ name: 'Masa 2', shape: 'ROUND', x: 1, dirty: false }),
    ]);
    const [station] = await rows('SELECT * FROM pos_stations WHERE branch_id = $1', id);
    expect(station).toMatchObject({ name: 'Bar (Moda)', kind: 'BAR', target_minutes: 7, warn_minutes: 3, is_default: true });
    expect(await rows('SELECT menu_item_id, printer_id FROM pos_station_routes WHERE station_id = $1', station.id)).toEqual([{ menu_item_id: teaId, printer_id: null }]);
    expect(await rows('SELECT price, available, staff_points FROM pos_menu_item_prices WHERE branch_id = $1 ORDER BY price NULLS LAST', id))
      .toEqual([{ price: 6500, available: true, staff_points: 3 }, { price: null, available: false, staff_points: null }]);
    expect(await rows('SELECT channel, target, price FROM pos_channel_prices WHERE branch_id = $1', id)).toEqual([{ channel: 'DELIVERY', target: `item:${teaId}`, price: 7000 }]);
    expect(await snapshot(A.branchId)).toBe(before);

    // İşlem kaydı ve çift dokunuş.
    expect((await rows("SELECT meta FROM audit_logs WHERE account_id = $1 AND action = 'branch.copied' AND entity_id = $2", A.accountId, id))[0].meta).toMatchObject({ sourceId: A.branchId, name: 'Moda', tables: 2 });
    const again = await api().post(`/branches/${A.branchId}/copy`).send({ name: ' MODA ' }).expect(409);
    expect(again.body.code).toBe('BRANCH_NAME_TAKEN');
    // Kopyanın kopyası: istasyon adı üst üste eklenmez, aynı ad oluşmaz.
    const third = (await api().post(`/branches/${id}/copy`).send({ name: 'Bostancı', parts: ['STATIONS'] }).expect(201)).body;
    expect(third.copied).toEqual({ areas: 0, tables: 0, stations: 1, routes: 1, prices: 0, channelPrices: 0 });
    expect(third.stations[0].name).toBe('Bar (Bostancı)');
  });

  it('aynı anda gelen iki istek tek şube açar', async () => {
    const send = () => api().post(`/branches/${A.branchId}/copy`).send({ name: 'Çift' });
    const res = await Promise.all([send(), send()]);
    expect(res.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await rows("SELECT id FROM branches WHERE account_id = $1 AND name = 'Çift'", A.accountId)).toHaveLength(1);
  });

  it('ortada hata olursa hiçbir satır kalmaz', async () => {
    const waiter = await join(await role('Garson K', [['POS_SELL', 'BRANCH']]), [{ branchId: A.branchId }], 'Hata Garson');
    const count = async () => (await rows(`SELECT (SELECT count(*) FROM branches WHERE account_id = $1) b, (SELECT count(*) FROM pos_areas WHERE account_id = $1) a,
      (SELECT count(*) FROM pos_tables WHERE account_id = $1) t, (SELECT count(*) FROM pos_stations WHERE account_id = $1) s, (SELECT count(*) FROM pos_station_routes WHERE account_id = $1) r,
      (SELECT count(*) FROM pos_menu_item_prices WHERE account_id = $1) p, (SELECT count(*) FROM pos_channel_prices WHERE account_id = $1) c,
      (SELECT count(*) FROM membership_units WHERE account_id = $1) u, (SELECT count(*) FROM audit_logs WHERE account_id = $1) l`, A.accountId))[0];
    const [before, source] = [await count(), await snapshot(A.branchId)];
    // En son yazılan satır (ekip) patlasın: ondan önce yazılan her şey geri alınmalı.
    await db.query(`CREATE FUNCTION kopya_patlat() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.membership_id = '${waiter.membershipId}' THEN RAISE EXCEPTION 'deneme'; END IF; RETURN NEW; END $$`);
    await db.query('CREATE TRIGGER kopya_patlat BEFORE INSERT ON membership_units FOR EACH ROW EXECUTE FUNCTION kopya_patlat()');
    try {
      await api().post(`/branches/${A.branchId}/copy`).send({ name: 'Yarım', memberIds: [waiter.membershipId] }).expect(500);
    } finally {
      await db.query('DROP FUNCTION kopya_patlat() CASCADE');
    }
    expect(await count()).toEqual(before);
    expect(await snapshot(A.branchId)).toBe(source);
  });

  it('seçilen kişiler aynı rolle bağlanır; yetkiyi aşan atlanır ve nedeni döner', async () => {
    const other = await branch('Diğer');
    const opener = await role('Şube açan', [['BRANCH_VIEW', 'BUSINESS'], ['BRANCH_CREATE', 'BUSINESS'], ['MEMBER_VIEW', 'BUSINESS'], ['MEMBER_MANAGE', 'BUSINESS'], ['POS_MANAGE', 'BUSINESS'], ['POS_SELL', 'BUSINESS']]);
    const waiter = await role('Garson', [['POS_SELL', 'BRANCH']]);
    const boss = await role('Rapor gören', [['POS_SELL', 'BRANCH'], ['SALES_VIEW', 'BRANCH']]);
    const here = [{ branchId: A.branchId }];
    const M = await join(opener, [{ businessId: A.businessId }], 'Açan Müdür');
    const ayse = await join(waiter, here, 'Ayşe');
    const wide = await join(boss, here, 'Geniş Rol');
    const extra = await join(waiter, here, 'İstisnalı');
    await api().put(`/members/${extra.membershipId}/permission-overrides/SALES_VIEW`).send({ effect: 'GRANT', scope: 'BRANCH', note: 'Deneme' }).expect(200);
    const gone = await join(waiter, here, 'Pasif');
    await api().patch(`/members/${gone.membershipId}`).send({ status: 'DISABLED' }).expect(200);
    const elsewhere = await join(waiter, [{ branchId: other }], 'Başka Şube');
    const whole = await join(waiter, [{ businessId: A.businessId }], 'Bütün İşletme');
    const [ownerRow] = await rows('SELECT id FROM memberships WHERE account_id = $1 AND user_id = $2', A.accountId, A.userId);
    const [foreign] = await rows('SELECT id FROM memberships WHERE account_id = $1', B.accountId);

    const preview = (await api(M).get(`/branches/${A.branchId}/copy`).expect(200)).body;
    const reasonOf = (id: string) => preview.members.find((m: any) => m.membershipId === id)?.reason;
    expect(preview.copies).toMatchObject({ areas: 1, tables: 2, stations: 1, prices: 2, channelPrices: 1 });
    expect(preview.members.find((m: any) => m.membershipId === ayse.membershipId)).toEqual({ membershipId: ayse.membershipId, name: 'Ayşe', roleName: 'Garson', canCopy: true, reason: null, message: null });
    expect([wide, extra, gone, whole].map((w) => reasonOf(w.membershipId))).toEqual(['ROLE_EXCEEDS', 'ROLE_EXCEEDS', 'INACTIVE', 'ALREADY_COVERED']);
    expect(preview.members.some((m: any) => [elsewhere.membershipId, ownerRow.id, foreign.id].includes(m.membershipId))).toBe(false);

    const memberIds = [ayse, wide, extra, gone, elsewhere, whole, M].map((w) => w.membershipId).concat(ownerRow.id, foreign.id, ayse.membershipId.toUpperCase());
    const res = (await api(M).post(`/branches/${A.branchId}/copy`).send({ name: 'Ekipli', parts: [], memberIds }).expect(201)).body;
    expect(res.members.added).toEqual([{ membershipId: ayse.membershipId, name: 'Ayşe', roleName: 'Garson' }]);
    expect(Object.fromEntries(res.members.skipped.map((s: any) => [s.membershipId, s.reason]))).toEqual({
      [wide.membershipId]: 'ROLE_EXCEEDS', [extra.membershipId]: 'ROLE_EXCEEDS', [gone.membershipId]: 'INACTIVE', [elsewhere.membershipId]: 'NOT_IN_SOURCE',
      [whole.membershipId]: 'ALREADY_COVERED', [M.membershipId]: 'SELF', [ownerRow.id]: 'NOT_FOUND', [foreign.id]: 'NOT_FOUND',
    });
    // Görülemeyen kişinin adı da dönmez.
    expect(res.members.skipped.find((s: any) => s.membershipId === foreign.id)).toEqual({ membershipId: foreign.id, name: null, reason: 'NOT_FOUND', message: expect.any(String) });
    expect((await units(ayse.membershipId)).sort()).toEqual([A.branchId, res.branch.id].sort());
    for (const w of [wide, extra, gone]) expect(await units(w.membershipId)).toEqual([A.branchId]);
    expect((await rows('SELECT r.name FROM memberships m JOIN roles r ON r.id = m.role_id WHERE m.id = $1', ayse.membershipId))[0].name).toBe('Garson');
    expect(res.copied).toEqual({ areas: 0, tables: 0, stations: 0, routes: 0, prices: 0, channelPrices: 0 });

    // Aynı kişiyi hesap sahibi seçerse geniş rol de taşınır; ileti istek dilinde gelir.
    const byOwner = (await api().post(`/branches/${A.branchId}/copy`).set('Accept-Language', 'en').send({ name: 'Sahipli', parts: [], memberIds: [wide.membershipId, ownerRow.id] }).expect(201)).body;
    expect(byOwner.members.added.map((m: any) => m.membershipId)).toEqual([wide.membershipId]);
    expect(byOwner.members.skipped).toEqual([expect.objectContaining({ reason: 'OWNER', message: 'The account owner already sees every branch.' })]);
  });

  it('rolü o anda yükselen kişi eski yetkisiyle taşınmaz', async () => {
    const waiter = await role('Garson Y', [['POS_SELL', 'BRANCH']]);
    const boss = await role('Raporcu Y', [['POS_SELL', 'BRANCH'], ['SALES_VIEW', 'BRANCH']]);
    const M = await join(await role('Açan Y', [['BRANCH_VIEW', 'BUSINESS'], ['BRANCH_CREATE', 'BUSINESS'], ['MEMBER_VIEW', 'BUSINESS'], ['MEMBER_MANAGE', 'BUSINESS'], ['POS_SELL', 'BUSINESS']]), [{ businessId: A.businessId }], 'Açan Y');
    const ali = await join(waiter, [{ branchId: A.branchId }], 'Ali');
    const other = new Client({ connectionString: testEnv().ownerUrl });
    await other.connect();
    try {
      await other.query('BEGIN');
      await other.query('UPDATE memberships SET role_id = $2 WHERE id = $1', [ali.membershipId, boss]);
      const sent = api(M).post(`/branches/${A.branchId}/copy`).send({ name: 'Yarış', parts: [], memberIds: [ali.membershipId] }).then((r) => r);
      // Kopyalama kişinin kilidinde beklemeye başlasın.
      const pid = (await other.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
      const until = Date.now() + 4000;
      while (!(await rows('SELECT 1 FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))', pid)).length) {
        if (Date.now() > until) throw new Error('Kopyalama kişi kilidini beklemedi.');
        await new Promise((r) => setTimeout(r, 25));
      }
      await other.query('COMMIT');
      const res = await sent;
      expect(res.status).toBe(201);
      expect(res.body.members).toMatchObject({ added: [], skipped: [{ membershipId: ali.membershipId, reason: 'ROLE_EXCEEDS' }] });
    } finally {
      await other.end();
    }
  });

  it('yeni şubede onay yetkisi kazananın başkasının verdiği PIN’i kalkar; kasiyerin, kendi seçenin ve atlanan kişinin durur', async () => {
    const approver = await role('PIN Onaycısı', [['POS_SELL', 'BRANCH'], ['POS_APPROVE', 'BRANCH']]);
    const waiter = await role('PIN Kasiyeri', [['POS_SELL', 'BRANCH']]);
    const here = [{ branchId: A.branchId }];
    const given = await join(approver, here, 'Verilen');
    const own = await join(approver, here, 'Seçen');
    const cashier = await join(waiter, here, 'Kasiyer');
    const whole = await join(approver, [{ businessId: A.businessId }], 'Zaten Bağlı');
    for (const p of [given, cashier, whole]) await api().put(`/pos/staff/${p.membershipId}/pin`).send({ generate: true }).expect(200);
    await api(own).put('/pos/me/pin').send({ pin: '482917' }).expect(200);
    const memberIds = [given, own, cashier, whole].map((p) => p.membershipId);
    const hasPin = async () => (await rows('SELECT membership_id FROM pos_staff_pins WHERE membership_id = ANY($1)', memberIds)).map((r) => r.membership_id).sort();

    const body = (await api().post(`/branches/${A.branchId}/copy`).send({ name: 'PIN Şubesi', parts: [], memberIds }).expect(201)).body;
    expect(await hasPin()).toEqual([own, cashier, whole].map((p) => p.membershipId).sort());
    expect(Object.fromEntries(body.members.added.map((m: any) => [m.membershipId, m.pinRemoved]))).toEqual({ [given.membershipId]: true, [own.membershipId]: undefined, [cashier.membershipId]: undefined });
    expect(body.members.skipped).toEqual([expect.objectContaining({ membershipId: whole.membershipId, reason: 'ALREADY_COVERED' })]);
    const logged = await rows("SELECT entity_id, meta->'pinRemoved' AS removed FROM audit_logs WHERE action = 'member.updated' AND meta->>'branch' = 'PIN Şubesi'");
    expect(Object.fromEntries(logged.map((r) => [r.entity_id, r.removed]))).toEqual({ [given.membershipId]: true, [own.membershipId]: null, [cashier.membershipId]: null });
  });

  it('kişi taşıyan kopyalama hesabın PIN sırasını kişiyi kilitlemeden bekler; kişisiz kopyalama beklemez', async () => {
    const ali = await join(await role('Garson S', [['POS_SELL', 'BRANCH']]), [{ branchId: A.branchId }], 'Sıra');
    const other = new Client({ connectionString: testEnv().ownerUrl });
    await other.connect();
    try {
      await other.query('BEGIN');
      await other.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', ['pos-pin:' + A.accountId]);
      const sent = api().post(`/branches/${A.branchId}/copy`).send({ name: 'Sıralı', memberIds: [ali.membershipId] }).then((r) => r);
      const pid = (await other.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
      const until = Date.now() + 4000;
      while (!(await rows('SELECT 1 FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))', pid)).length) {
        if (Date.now() > until) throw new Error('Kopyalama PIN kilidini beklemedi.');
        await new Promise((r) => setTimeout(r, 25));
      }
      await rows('SELECT 1 FROM memberships WHERE id = $1 FOR UPDATE NOWAIT', ali.membershipId);
      await api().post(`/branches/${A.branchId}/copy`).send({ name: 'Kişisiz' }).expect(201);
      const busy = await sent;
      expect([busy.status, busy.body.code]).toEqual([409, 'POS_PIN_BUSY']);
      await other.query('ROLLBACK');
      await api().post(`/branches/${A.branchId}/copy`).send({ name: 'Sıralı', memberIds: [ali.membershipId] }).expect(201);
    } finally {
      await other.end();
    }
  });

  it('yetki: kaynak şube, yeni şube ve bölüm yetkisi ayrı aranır; reddedilen istek iz bırakmaz', async () => {
    const n = async () => (await rows('SELECT count(*)::int n FROM branches WHERE account_id IN ($1, $2)', A.accountId, B.accountId))[0].n;
    const before = await n();
    const copy = `/branches/${A.branchId}/copy`;
    // Başka hesabın şubesi.
    await api(B, B).post(copy).send({ name: 'Sızma' }).expect(404);
    await api(B, B).get(copy).expect(404);
    // Yeni şube açma yetkisi yalnız başka işletmede.
    const second = (await api().post('/businesses').send({ name: 'İkinci işletme' }).expect(201)).body.id;
    const local = await join(await role('Şubeci', [['BRANCH_VIEW', 'ACCOUNT'], ['BRANCH_CREATE', 'BUSINESS'], ['POS_MANAGE', 'ACCOUNT']]), [{ businessId: second }], 'Şubeci');
    await api(local).post(copy).send({ name: 'Yetkisiz' }).expect(403);
    await api(local).get(copy).expect(403);
    // Kasa yönetimi olmayan kişi kasa bölümlerini taşıyamaz ama boş şube ve ekip açabilir.
    const noPos = await join(await role('Kasasız', [['BRANCH_VIEW', 'BUSINESS'], ['BRANCH_CREATE', 'BUSINESS']]), [{ businessId: A.businessId }], 'Kasasız');
    const denied = await api(noPos).post(copy).send({ name: 'Kasasız', parts: ['PRICES'] }).expect(403);
    expect(denied.body.code).toBe('BRANCH_COPY_FORBIDDEN');
    await api(noPos).post(copy).send({ name: 'Kasasız' }).expect(403);
    expect((await api(noPos).get(copy).expect(200)).body).toMatchObject({ canCopy: { FLOOR: false, STATIONS: false, PRICES: false }, members: [] });
    // Bozuk istekler.
    for (const bad of [{}, { name: 'X' }, { name: 'Olmaz', parts: ['MENU'] }, { name: 'Olmaz', memberIds: ['x'] }]) await api().post(copy).send(bad).expect(400);
    expect(await n()).toBe(before);
    const made = (await api(noPos).post(copy).send({ name: 'Boş', parts: [], memberIds: [local.membershipId] }).expect(201)).body;
    expect(made.members).toMatchObject({ added: [], skipped: [{ reason: 'NOT_FOUND' }] });
    await api().post(`/branches/${made.branch.id}/archive`).expect(200);
    // Arşivli şube kopyalanmaz.
    await api().post(`/branches/${made.branch.id}/copy`).send({ name: 'Arşivden' }).expect(409);
  });

  it('kopyalama sürerken yerleşim kaydı ve satış yazılır; hiçbiri ötekini kilitlemez', async () => {
    const other = new Client({ connectionString: testEnv().ownerUrl });
    await other.connect();
    try {
      // Yerleşim kaydı: önce bölümü kilitler, sonra hesaba bağlı satır yazar (yabancı anahtar hesap satırını paylaşır).
      await other.query('BEGIN');
      await other.query('SELECT id FROM pos_areas WHERE branch_id = $1 FOR UPDATE', [A.branchId]);
      const sent = api().post(`/branches/${A.branchId}/copy`).send({ name: 'Yerleşimli' }).then((r) => r);
      const pid = (await other.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
      const until = Date.now() + 4000;
      while (!(await rows('SELECT 1 FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))', pid)).length) {
        if (Date.now() > until) throw new Error('Kopyalama bölüm kilidini beklemedi.');
        await new Promise((r) => setTimeout(r, 25));
      }
      await other.query("SET LOCAL lock_timeout = '300ms'");
      await other.query('SELECT 1 FROM accounts WHERE id = $1 FOR KEY SHARE', [A.accountId]);
      await other.query('COMMIT');
      expect((await sent).status).toBe(201);

      // Süren satış hesap ve kişi satırlarını paylaşır; tek şubeli hesabın ikinci şubesi de beklemeden açılır.
      const C = await signup(app, 'Tek Şube');
      const [owner] = await rows('SELECT id FROM memberships WHERE account_id = $1', C.accountId);
      await other.query('BEGIN');
      await other.query('SELECT 1 FROM accounts WHERE id = $1 FOR KEY SHARE', [C.accountId]);
      await other.query('SELECT 1 FROM memberships WHERE id = $1 FOR KEY SHARE', [owner.id]);
      const made = await api(C, C).post(`/branches/${C.branchId}/copy`).send({ name: 'İkinci', parts: [], memberIds: [owner.id] });
      await other.query('COMMIT');
      expect(made.status).toBe(201);
      expect((await rows('SELECT business_model FROM accounts WHERE id = $1', C.accountId))[0].business_model).toBe('MULTI_BRANCH');
    } finally {
      await other.query('ROLLBACK');
      await other.end();
    }
  });

  it('zamanı gelmiş ama henüz uygulanmamış fiyat yeni şubeye de geçer; ileri tarihli olan sayılır', async () => {
    const D = await signup(app, 'Fiyatlı Kafe');
    await api(D, D).put('/modules/POS').send({ enabled: true }).expect(200);
    const item = randomUUID();
    await db.query("INSERT INTO pos_menu_items (id, account_id, business_id, name, product_key, price, tax_rate_bp, updated_at) VALUES ($1, $2, $3, 'Kahve', 'kahve', 5000, 1000, now())", [item, D.accountId, D.businessId]);
    const plan = (price: number, at: string) => db.query(`INSERT INTO pos_menu_price_schedules (id, account_id, business_id, item_id, branch_id, price, effective_from)
      VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, now() AT TIME ZONE 'UTC' + $6::interval)`, [D.accountId, D.businessId, item, D.branchId, price, at]);
    await plan(8000, '-1 hour');
    await plan(9000, '1 day');
    expect((await api(D, D).get(`/branches/${D.branchId}/copy`).expect(200)).body.scheduledPrices).toBe(1);
    const res = (await api(D, D).post(`/branches/${D.branchId}/copy`).send({ name: 'Fiyatlı 2' }).expect(201)).body;
    expect(res).toMatchObject({ copied: { prices: 1 }, scheduledPrices: 1 });
    expect(await rows('SELECT price FROM pos_menu_item_prices WHERE branch_id = $1', res.branch.id)).toEqual([{ price: 8000 }]);
  });

  it('sıra numarası aynı olan bölüm ve istasyonlar yeni şubede de aynı sırada görünür', async () => {
    const D = await signup(app, 'Sıralı Kafe');
    await api(D, D).put('/modules/POS').send({ enabled: true }).expect(200);
    for (const [i, name] of ['Birinci', 'İkinci', 'Üçüncü'].entries()) {
      const at = `now() - interval '${10 - i} minutes'`;
      await db.query(`INSERT INTO pos_areas (id, account_id, branch_id, name, created_at, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, ${at}, now())`, [D.accountId, D.branchId, name]);
      await db.query(`INSERT INTO pos_stations (id, account_id, business_id, branch_id, name, created_at, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, $4, ${at}, now())`, [D.accountId, D.businessId, D.branchId, name]);
    }
    // Güncellenen satır tabloda sona taşınır; sıra tablodaki yere bağlı kalmamalı.
    for (const t of ['pos_areas', 'pos_stations']) await db.query(`UPDATE ${t} SET updated_at = now() WHERE branch_id = $1 AND name = 'Birinci'`, [D.branchId]);
    const id = (await api(D, D).post(`/branches/${D.branchId}/copy`).send({ name: 'Kopya' }).expect(201)).body.branch.id;
    expect((await api(D, D).get(`/pos/floor-plan?branchId=${id}`).expect(200)).body.areas.map((a: any) => a.name)).toEqual(['Birinci', 'İkinci', 'Üçüncü']);
    for (const t of ['pos_areas', 'pos_stations']) expect((await rows(`SELECT count(DISTINCT created_at)::int AS n FROM ${t} WHERE branch_id = $1`, id))[0].n).toBe(3);
  });

  it('şube sınırı dolunca hiçbir şey açılmaz', async () => {
    for (let i = 2; i <= 5; i++) await branch('Sınır ' + i);
    const res = await api().post(`/branches/${A.branchId}/copy`).send({ name: 'Altıncı' }).expect(402);
    expect(res.body.code).toBe('BRANCH_LIMIT');
    expect((await api().get(`/branches/${A.branchId}/copy`).expect(200)).body.capacity).toEqual({ active: 5, limit: 5, full: true });
  });

  describe('şube kartı', () => {
    it('şehir ve ilçe yazılır, temizlenir; göndermeyen eski ekran değeri silmez', async () => {
      const made = (await api(B, B).post('/branches').send({ businessId: B.businessId, name: 'Şehirli', city: ' İzmir ', district: 'Konak' }).expect(201)).body;
      expect(made).toMatchObject({ city: 'İzmir', district: 'Konak' });
      expect((await api(B, B).patch(`/branches/${made.id}`).send({ name: 'Şehirli 2' }).expect(200)).body).toMatchObject({ city: 'İzmir', district: 'Konak' });
      expect((await api(B, B).patch(`/branches/${made.id}`).send({ district: '' }).expect(200)).body).toMatchObject({ city: 'İzmir', district: null });
      await api(B, B).patch(`/branches/${made.id}`).send({ city: 'x'.repeat(61) }).expect(400);
      expect((await api(B, B).get('/branches').expect(200)).body.find((b: any) => b.id === made.id)).toMatchObject({ city: 'İzmir', district: null });
    });

    it('son satış yalnız görebilene, sonraki ödeme yalnız hesap sahibine gelir', async () => {
      const source = (await api(B, B).post('/sales-sources').send({ businessId: B.businessId, name: 'Kaynak', kind: 'API' }).expect(201)).body.id;
      const key = (await api(B, B).post(`/sales-sources/${source}/keys`).send({ branchId: B.branchId, name: 'Kasa' }).expect(201)).body.key;
      const at = (min: number) => new Date(Math.floor(Date.now() / 1000) * 1000 - min * 60_000).toISOString();
      const sale = (externalId: string, soldAt: string, extra: object = {}) => ({ externalId, soldAt, total: 10, ...extra });
      const last = at(30);
      await request(app.getHttpServer()).post('/integrations/sales').set('Authorization', `Bearer ${key}`)
        .send({ sales: [sale('k1', at(90)), sale('k2', last), sale('k3', at(5), { status: 'CANCELLED' })] }).expect(200);

      const list = async (p: { token: string } = B, q = '?summary=true') => (await api(p, B).get('/branches' + q).expect(200)).body as any[];
      const card = (body: any[]) => body.find((b) => b.id === B.branchId);
      // Eski çağrının yanıtı aynı kalır.
      expect(card(await list(B, ''))).not.toHaveProperty('lastSaleAt');
      expect(card(await list())).toMatchObject({ lastSaleAt: last, nextPaymentAt: null });
      expect((await list()).find((b) => b.name === 'Şehirli 2')).toMatchObject({ lastSaleAt: null });
      expect((await api(B, B).get(`/branches/${B.branchId}`).expect(200)).body).toMatchObject({ lastSaleAt: last, nextPaymentAt: null });

      await db.query(`INSERT INTO subscriptions (id, account_id, status, period, branch_limit, modules, current_period_start, current_period_end, provider, updated_at)
        VALUES ($1, $2, 'ACTIVE', 'MONTHLY', 9, '{SALES}', now(), '2099-02-01T00:00:00Z', 'fake', now())`, [randomUUID(), B.accountId]);
      expect(card(await list()).nextPaymentAt).toBe('2099-02-01T00:00:00.000Z');

      const roleId = async (name: string, permissions: string[]) => (await api(B, B).post('/roles').send({ name, permissions: permissions.map((permission) => ({ permission, scope: 'BRANCH' })) }).expect(201)).body.id;
      const enter = async (rid: string) => {
        const inv = await api(B, B).post('/invitations').send({ email: uniqueEmail('kart'), roleId: rid, units: [{ branchId: B.branchId }] }).expect(201);
        return { token: (await request(app.getHttpServer()).post('/invitations/accept').send({ token: inv.body.token, fullName: 'Kişi', password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true }).expect(200)).body.accessToken as string };
      };
      const seller = card(await list(await enter(await roleId('Satış gören', ['BRANCH_VIEW', 'SALES_VIEW']))));
      expect(seller.lastSaleAt).toBe(last);
      expect(seller).not.toHaveProperty('nextPaymentAt');
      const plain = await enter(await roleId('Yalnız şube', ['BRANCH_VIEW']));
      expect(card(await list(plain))).not.toHaveProperty('lastSaleAt');
      expect((await api(plain, B).get(`/branches/${B.branchId}`).expect(200)).body).not.toHaveProperty('lastSaleAt');

      await db.query('UPDATE subscriptions SET cancel_at_period_end = true WHERE account_id = $1', [B.accountId]);
      expect(card(await list()).nextPaymentAt).toBeNull();
    });
  });
});

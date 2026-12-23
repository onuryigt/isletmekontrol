/**
 * Kasa personelinin güvenlik kuralları, yarışların içinde. Yarışlar şansa
 * bırakılmaz: ikinci bir bağlantı kilidi tutar, istek o kilidi beklerken veri
 * değişir, kilit bırakılınca isteğin yeni durumu gördüğü denenir. Tek kilit
 * ya da kilitten sonraki tek okuma kaldırılsa bu testler düşer.
 */
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import type { Response, Test } from 'supertest';

import type { Access } from '../src/access/access';
import { AccessService } from '../src/access/access.service';
import { verifyPassword } from '../src/auth/password';
import { MemoryRateLimiter } from '../src/common/rate-limit';
import { PrismaService } from '../src/db/prisma.service';
import { memberAccesses } from '../src/notifications/recipients';
import { as, createTestApp, signup, SignedUp, testEnv } from './helpers';
import { Person, posKit } from './pos-helpers';

jest.setTimeout(180_000);

describe('kasa personeli: yarışlar ve sınırlar', () => {
  let app: INestApplication;
  let db: Client;
  let holder: Client;
  let A: SignedUp;
  let B: SignedUp;
  let device: string;
  let staffRole: string;
  let kadikoy: string;
  let full: string;
  const kit = posKit(() => app, () => A);
  const { api, invite, pairedTerminal, terminal, login } = kit;

  type Body = Record<string, unknown>;
  const today = () => new Date().toISOString().slice(0, 10);
  const form = (over: Body = {}) => ({ id: randomUUID(), fullName: 'Ali Demir', roleId: staffRole, branchIds: [A.branchId], ...over });
  const post = (body: Body) => api(A).post('/members/till').send(body);
  const add = async (over: Body = {}) => {
    const { body } = await post(form(over)).expect(201);
    return { id: body.member.id as string, userId: body.member.user.id as string, pin: body.pin as string };
  };
  const patch = (id: string, body: Body, by: { token: string } = A) => api(by).patch(`/members/${id}`).send(body);
  const setPin = (id: string, body: Body) => api(A).put(`/pos/staff/${id}/pin`).send(body);
  const depart = (id: string) => api(A).post(`/personnel/people/${id}/departure`).send({ leftOn: today(), reason: 'RESIGNED' });
  const session = (token: string) => terminal(device, token).get('/pos/session');
  const count = async (table: string, where: string, ...args: unknown[]) => (await db.query(`SELECT count(*)::int AS n FROM ${table} WHERE ${where}`, args)).rows[0].n as number;
  const grants = (id: string) => count('pos_access_grants', 'membership_id = $1', id);
  const newBranch = async (name: string) => (await api(A).post('/branches').send({ businessId: A.businessId, name }).expect(201)).body.id as string;
  /** Şubeye kasa personeli ekler (yalnız sayılmaları için, PIN'siz). */
  const fill = (client: Client, branchId: string, n: number) =>
    client.query(
      `WITH u AS (INSERT INTO users (id, full_name, password_hash, till_account_id, updated_at)
                  SELECT gen_random_uuid(), 'Dolu ' || i, '!', $1, now() FROM generate_series(1, $4::int) i RETURNING id),
            m AS (INSERT INTO memberships (id, account_id, user_id, role_id, updated_at) SELECT gen_random_uuid(), $1, id, $2, now() FROM u RETURNING id)
       INSERT INTO membership_units (id, account_id, membership_id, branch_id) SELECT gen_random_uuid(), $1, id, $3 FROM m`,
      [A.accountId, staffRole, branchId, n],
    );
  /** Kilit bekleyen veritabanı bağlantıları. */
  const waiting = async () => (await db.query("SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'")).rows[0].n as number;
  const until = async (check: () => Promise<boolean> | boolean) => {
    for (let i = 0; i < 400; i += 1) {
      if (await check()) return;
      await new Promise((r) => setTimeout(r, 25));
    }
    throw new Error('Beklenen durum oluşmadı.');
  };
  /** `hold` kilidi alır, istekler gönderilir ve biri kilitte bekleyince `meanwhile` çalışır; kilit bırakılınca yanıtlar döner. */
  async function during(hold: () => Promise<unknown>, requests: () => Test[], meanwhile: () => Promise<unknown> = async () => undefined): Promise<Response[]> {
    await holder.query('BEGIN');
    let sent: Promise<Response[]>;
    try {
      await hold();
      let done = 0;
      const started = requests().map((r) => r.then((res) => { done += 1; return res; }));
      sent = Promise.all(started);
      // Kilit istemeyen (hatalı) kod beklemeden biter: test o zaman sonuçta düşer.
      await until(async () => done === started.length || (await waiting()) > 0);
      await meanwhile();
      await holder.query('COMMIT');
    } catch (e) {
      await holder.query('ROLLBACK');
      throw e;
    }
    return sent;
  }
  const accountLock = (accountId = A.accountId) => () => holder.query("SELECT pg_advisory_xact_lock(hashtextextended('pos-pin:' || $1::text, 0))", [accountId]);
  const rowLock = (table: string, column: string, id: string) => () => holder.query(`SELECT 1 FROM ${table} WHERE ${column} = $1 FOR UPDATE`, [id]);

  const columns = new Map<string, { name: string; type: string; udt: string }[]>();
  /** Tabloya, zorunlu alanları en sade değerlerle doldurulmuş tek satır yazar ve siler (yabancı anahtar aranmaz). */
  async function seedRow(table: string, values: Body): Promise<() => Promise<unknown>> {
    if (!columns.has(table)) {
      const { rows } = await db.query(
        `SELECT column_name AS name, data_type AS type, udt_name AS udt FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = $1 AND is_nullable = 'NO' AND column_default IS NULL AND is_generated = 'NEVER' AND is_identity = 'NO'`,
        [table],
      );
      columns.set(table, rows);
    }
    const row: Body = {};
    for (const c of columns.get(table)!) {
      if (c.name === 'account_id') row[c.name] = A.accountId;
      else if (c.name === 'business_id') row[c.name] = A.businessId;
      else if (c.name === 'branch_id') row[c.name] = kadikoy;
      else if (c.name === 'number') row[c.name] = 900_001;
      else if (c.type === 'uuid') row[c.name] = randomUUID();
      else if (c.type === 'boolean') row[c.name] = false;
      else if (c.type === 'ARRAY') row[c.name] = [];
      else if (c.type.startsWith('json')) row[c.name] = '{}';
      else if (c.type === 'date' || c.type.startsWith('timestamp')) row[c.name] = '2026-01-05';
      else if (c.type === 'USER-DEFINED') row[c.name] = (await db.query(`SELECT enumlabel FROM pg_enum WHERE enumtypid = $1::regtype ORDER BY enumsortorder LIMIT 1`, [`"${c.udt}"`])).rows[0].enumlabel;
      else row[c.name] = '1';
    }
    Object.assign(row, values);
    const names = Object.keys(row);
    const raw = async (sql: string, args: unknown[]) => {
      await db.query('BEGIN');
      try {
        await db.query('SET LOCAL session_replication_role = replica');
        await db.query(sql, args);
        await db.query('COMMIT');
      } catch (e) {
        await db.query('ROLLBACK');
        throw new Error(`${table}: ${(e as Error).message}`);
      }
    };
    await raw(`INSERT INTO ${table} (${names.map((n) => `"${n}"`).join(', ')}) VALUES (${names.map((_, i) => `$${i + 1}`).join(', ')})`, Object.values(row));
    const [key] = Object.keys(values);
    return () => raw(`DELETE FROM ${table} WHERE ${key} = $1`, [values[key]]);
  }

  beforeAll(async () => {
    app = await createTestApp();
    [db, holder] = [new Client({ connectionString: testEnv().ownerUrl }), new Client({ connectionString: testEnv().ownerUrl })];
    await Promise.all([db.connect(), holder.connect()]);
    A = await signup(app, 'Yarış Kafe');
    B = await signup(app, 'Komşu Kafe');
    await api(A).put('/modules/POS').send({ enabled: true }).expect(200);
    staffRole = (await api(A).get('/roles').expect(200)).body.find((r: { name: string }) => r.name === 'Personel').id;
    kadikoy = await newBranch('Kadıköy');
    full = await newBranch('Dolu Şube');
    await fill(db, full, 99);
    device = (await pairedTerminal(A, A.branchId)).deviceToken;
  });
  afterAll(async () => {
    await Promise.all([db?.end(), holder?.end()]);
    await app?.close();
  });

  describe('bir hesabın yoğunluğu', () => {
    it('sıradaki PIN istekleri bağlantı tutmaz: komşu hesap yanıt almayı sürdürür, istekler sonra tamamlanır', async () => {
      const p = await add({ fullName: 'Yoğun Kişi' });
      let blocked = 0;
      const res = await during(accountLock(), () => Array.from({ length: 15 }, () => setPin(p.id, { generate: true })), async () => {
        for (let i = 0; i < 5; i += 1) await as(app, B.token, B.accountId).get('/members').expect(200);
        blocked = await waiting();
      });
      expect(blocked).toBe(1);
      expect(res.map((r) => r.status)).toEqual(Array(15).fill(200));
      // İstekler sırayla işlendi: geçerli olan, yanıtlardaki PIN'lerden yalnız biridir.
      const { pin_hash: hash } = (await db.query('SELECT pin_hash FROM pos_staff_pins WHERE membership_id = $1', [p.id])).rows[0];
      const valid = await Promise.all(res.map((r) => verifyPassword(r.body.pin, hash)));
      expect(valid.filter(Boolean)).toHaveLength(1);
    });

    it('kilit başka sunucuda uzun sürerse 500 değil POS_PIN_BUSY döner, hiçbir şey yazılmaz', async () => {
      const id = randomUUID();
      await holder.query('BEGIN');
      try {
        await accountLock()();
        const res = await post(form({ id })).set('Accept-Language', 'en').expect(409);
        expect(res.body).toEqual({ statusCode: 409, code: 'POS_PIN_BUSY', message: 'Other staff and PIN changes are in progress. Try again shortly.' });
      } finally {
        await holder.query('ROLLBACK');
      }
      expect(await count('memberships', 'id = $1', id)).toBe(0);
      // Aynı form, aynı kimlikle yeniden gönderilebilir.
      expect((await post(form({ id })).expect(201)).body.replayed).toBe(false);
    });

    it('PIN verme kişi başına saatte 120 istekle sınırlıdır', async () => {
      const limited = await createTestApp({ rateLimiter: new MemoryRateLimiter() });
      try {
        const own = as(limited, A.token, A.accountId);
        for (let i = 0; i < 60; i += 1) {
          await own.put(`/pos/staff/${randomUUID()}/pin`).send({}).expect(400);
          await own.put('/pos/me/pin').send({}).expect(400);
        }
        await own.put(`/pos/staff/${randomUUID()}/pin`).send({}).expect(429);
        await own.put('/pos/me/pin').send({}).expect(429);
      } finally {
        await limited.close();
      }
    });
  });

  describe('kilitten sonra okunan durum', () => {
    it('şubedeki son yer kilit beklenirken dolarsa ekleme, taşıma, etkinleştirme ve yeniden işe alma 409 alır', async () => {
      const moving = await add({ fullName: 'Taşınan' });
      const passive = await add({ fullName: 'Pasif Dolu', branchIds: [full] });
      await patch(passive.id, { status: 'DISABLED' }).expect(200);
      const departed = await add({ fullName: 'Ayrılan Dolu', branchIds: [full] });
      await depart(departed.id).expect(200);
      const cases: [string, () => Test][] = [
        ['ekleme', () => post(form({ branchIds: [full] }))],
        ['taşıma', () => patch(moving.id, { units: [{ branchId: full }] })],
        ['etkinleştirme', () => patch(passive.id, { status: 'ACTIVE' })],
        ['yeniden işe alma', () => api(A).post(`/personnel/people/${departed.id}/rehire`).send({})],
      ];
      for (const [name, request] of cases) {
        const [res] = await during(accountLock(), () => [request()], () => fill(holder, full, 1));
        expect({ name, status: res.status, code: res.body.code }).toEqual({ name, status: 409, code: 'TILL_STAFF_LIMIT' });
        await db.query('DELETE FROM users WHERE id = (SELECT m.user_id FROM memberships m JOIN membership_units u ON u.membership_id = m.id WHERE u.branch_id = $1 AND m.status = $2 LIMIT 1)', [full, 'ACTIVE']);
      }
      expect(await count('membership_units u JOIN memberships m ON m.id = u.membership_id', "u.branch_id = $1 AND m.status = 'ACTIVE'", full)).toBe(99);
    });

    it('pasif kişi bu sırada etkinleşirse dolu şubeye taşınamaz', async () => {
      const p = await add({ fullName: 'Pasif Taşınan' });
      await patch(p.id, { status: 'DISABLED' }).expect(200);
      await fill(db, full, 1);
      const [res] = await during(accountLock(), () => [patch(p.id, { units: [{ branchId: full }] })], () => holder.query("UPDATE memberships SET status = 'ACTIVE' WHERE id = $1", [p.id]));
      expect(res.body.code).toBe('TILL_STAFF_LIMIT');
    });

    it('PIN bu sırada başkasına verildiyse ekleme ve PIN verme çakışmayı görür', async () => {
      const first = await add({ fullName: 'Önce Alan', pin: '5829' });
      const other = await add({ fullName: 'Aynı Anda' });
      const late = await add({ fullName: 'Sonra İsteyen' });
      const { pin_hash: hash } = (await db.query('SELECT pin_hash FROM pos_staff_pins WHERE membership_id = $1', [first.id])).rows[0];
      await setPin(first.id, { generate: true }).expect(200);
      const give = () => holder.query('UPDATE pos_staff_pins SET pin_hash = $2, pin_length = 4 WHERE membership_id = $1', [other.id, hash]);
      for (const request of [() => setPin(late.id, { pin: '5829' }), () => post(form({ pin: '5829' }))]) {
        await setPin(other.id, { generate: true }).expect(200);
        const [res] = await during(accountLock(), () => [request()], give);
        expect(res.body.code).toBe('POS_PIN_TAKEN');
      }
    });

    it.each(['kasa', 'panel'])('%s: etkinleştirme isteği bu sırada kaydedilen ayrılışı geri almaz ve 500 vermez', async (kind) => {
      const id = kind === 'kasa' ? (await add({ fullName: 'Ayrılan' })).id : (await invite('Personel', [{ branchId: A.branchId }], 'Panel Ayrılan')).membershipId;
      const [res] = await during(rowLock('memberships', 'id', id), () => [patch(id, { status: 'ACTIVE' })], () =>
        holder.query("UPDATE memberships SET status = 'DISABLED', left_on = '2026-01-05', leave_reason = 'RESIGNED', departed_at = now() WHERE id = $1", [id]),
      );
      expect(res.status).toBe(409);
      expect(res.body).toEqual({ statusCode: 409, code: 'MEMBER_CHANGED', message: 'Kişinin işten ayrılışı az önce kaydedildi. Sayfayı yenileyip yeniden deneyin.' });
      expect(await count('memberships', "id = $1 AND status = 'DISABLED' AND left_on IS NOT NULL", id)).toBe(1);
      // Ayrılış kayıtlıyken sürümsüz etkinleştirme de geçmez; yeniden işe alma kendi ucundan yapılır.
      expect((await patch(id, { status: 'ACTIVE' }).expect(409)).body.code).toBe('MEMBER_DEPARTED');
      await api(A).post(`/personnel/people/${id}/rehire`).send({}).expect(200);
    });

    it('iki ayrılış aynı anda gelirse ikincisi kayıtlı ayrılışı görür', async () => {
      const p = await add({ fullName: 'Çift Ayrılış' });
      const [res] = await during(accountLock(), () => [depart(p.id)], () =>
        holder.query("UPDATE memberships SET status = 'DISABLED', left_on = '2026-01-05', leave_reason = 'RETIRED', departed_at = now() WHERE id = $1", [p.id]),
      );
      expect(res.status).toBe(409);
      expect(await count('memberships', "id = $1 AND leave_reason = 'RETIRED'", p.id)).toBe(1);
    });

    it('silme, bu sırada yazılan mesaiyi görür ve kişiyi silmez', async () => {
      const p = await add({ fullName: 'Silinirken Çalışan' });
      const [res] = await during(
        () => holder.query("INSERT INTO attendance_records (id, account_id, branch_id, membership_id, clock_in_at, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, now() AT TIME ZONE 'UTC', now())", [A.accountId, A.branchId, p.id]),
        () => [api(A).delete(`/members/${p.id}`)],
      );
      expect(res.body.code).toBe('TILL_STAFF_HAS_HISTORY');
      expect(await count('attendance_records', 'membership_id = $1', p.id)).toBe(1);
    });
  });

  describe('girişle aynı anda pasif yapılan kişi', () => {
    const disable = (id: string) => () => holder.query("UPDATE memberships SET status = 'DISABLED' WHERE id = $1", [id]);

    it('yalnız PIN’le giriş oturum vermez', async () => {
      const p = await add({ fullName: 'Giren Kişi' });
      const [res] = await during(rowLock('pos_staff_pins', 'membership_id', p.id), () => [terminal(device).post('/pos/session/pin').send({ pin: p.pin })], disable(p.id));
      expect(res.body.code).toBe('POS_PIN_INVALID');
      expect(await grants(p.id)).toBe(0);
      await patch(p.id, { status: 'ACTIVE' }).expect(200);
      await terminal(device).post('/pos/session/pin').send({ pin: p.pin }).expect(200);
    });

    it('telefondan QR: ne onay ne oturum verilir', async () => {
      const seller = await invite('Personel', [{ branchId: A.branchId }], 'QR Kişi');
      const { pin } = (await setPin(seller.membershipId, { generate: true }).expect(200)).body;
      const lock = rowLock('pos_staff_pins', 'membership_id', seller.membershipId);
      const token = (await terminal(device).post('/pos/terminal/qr').expect(201)).body.token;
      const confirm = () => api(seller).post('/pos/terminal/qr/confirm').send({ token });
      const consume = () => terminal(device).post('/pos/terminal/qr/session').send({ token });
      expect((await during(lock, () => [confirm()], disable(seller.membershipId)))[0].status).toBe(403);
      expect(await grants(seller.membershipId)).toBe(0);
      await patch(seller.membershipId, { status: 'ACTIVE' }).expect(200);
      await confirm().expect(200);
      expect((await during(lock, () => [consume()], disable(seller.membershipId)))[0].body.code).toBe('POS_QR_EXPIRED');
      expect(await count('pos_access_grants', "membership_id = $1 AND kind = 'SESSION'", seller.membershipId)).toBe(0);
      expect(pin).toMatch(/^\d{6}$/);
    });

    it('pasif yapma, süren girişin açtığı oturumu da siler', async () => {
      const p = await add({ fullName: 'Süren Giriş' });
      const [res] = await during(
        async () => {
          await rowLock('pos_staff_pins', 'membership_id', p.id)();
          await holder.query(
            `INSERT INTO pos_access_grants (account_id, terminal_id, membership_id, kind, digest, expires_at)
             SELECT account_id, id, $2, 'SESSION', $3, now() + interval '1 hour' FROM pos_terminals WHERE account_id = $1 LIMIT 1`,
            [A.accountId, p.id, randomUUID()],
          );
        },
        () => [patch(p.id, { status: 'DISABLED' })],
      );
      expect(res.status).toBe(200);
      expect(await grants(p.id)).toBe(0);
    });
  });

  describe('yetki tavanı gerçek yükleyicilerde', () => {
    it('genişletilen rol, veritabanındaki istisna ve bölge sorumluluğu kasa personeline güç vermez', async () => {
      const roles = async (name: string) =>
        (await api(A).post('/roles').send({ name, permissions: [{ permission: 'POS_SELL', scope: 'BRANCH' }] }).expect(201)).body.id as string;
      const roleId = await roles('Garson');
      const p = await add({ fullName: 'Tavan Kişi', roleId });
      const panel = await invite('Garson', [{ branchId: A.branchId }], 'Panel Garson');
      const wide = ['POS_SELL', 'POS_APPROVE', 'POS_MANAGE', 'MEMBER_MANAGE'];
      await api(A).patch(`/roles/${roleId}`).send({ permissions: wide.map((permission) => ({ permission, scope: 'BRANCH' })) }).expect(200);
      const regionId = randomUUID();
      await db.query("INSERT INTO network_regions (id, account_id, name, updated_at) VALUES ($1, $2, 'Bölge', now())", [regionId, A.accountId]);
      await db.query(
        `INSERT INTO branch_profiles (id, account_id, branch_id, region_id, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, now())
         ON CONFLICT (branch_id) DO UPDATE SET region_id = $3`,
        [A.accountId, kadikoy, regionId],
      );
      const users = new Map<string, string>([[p.id, p.userId]]);
      users.set(panel.membershipId, (await db.query('SELECT user_id FROM memberships WHERE id = $1', [panel.membershipId])).rows[0].user_id);
      const merkez = { id: A.branchId, businessId: A.businessId };
      const region = { id: kadikoy, businessId: A.businessId };
      const load = async (id: string) => {
        await db.query('UPDATE network_regions SET manager_membership_id = $2 WHERE id = $1', [regionId, id]);
        await db.query(
          `INSERT INTO member_permission_overrides (id, account_id, membership_id, permission, effect, scope, updated_at) VALUES (gen_random_uuid(), $1, $2, 'POS_ACCOUNT_MANAGE', 'GRANT', 'ACCOUNT', now())`,
          [A.accountId, id],
        );
        const one = await app.get(AccessService, { strict: false }).load(users.get(id)!, A.accountId);
        if (!one.ok) throw new Error('Üyelik yüklenmedi.');
        const listed = (await app.get(PrismaService, { strict: false }).run({ accountId: A.accountId }, (tx) => memberAccesses(tx, A.accountId, true))).find((a) => a.membershipId === id)!;
        return { request: one.access, recipient: listed };
      };
      const rights = (a: Access) => ({
        manage: a.has('POS_MANAGE') || a.has('MEMBER_MANAGE') || a.coversBranch('POS_APPROVE', merkez),
        override: a.has('POS_ACCOUNT_MANAGE'),
        sells: a.coversBranch('POS_SELL', merkez),
        region: a.coversBranch('POS_SELL', region),
      });
      const till = await load(p.id);
      expect(rights(till.request)).toEqual({ manage: false, override: false, sells: true, region: false });
      expect(rights(till.recipient)).toEqual({ manage: false, override: false, sells: true, region: false });
      // Aynı veriler panel üyesinde etkilidir: deneme gerçekten güç dağıtıyor.
      const member = await load(panel.membershipId);
      expect(rights(member.request)).toEqual({ manage: true, override: true, sells: true, region: true });
      expect(rights(member.recipient)).toMatchObject({ manage: true, override: true });
    });

    it('kişiyi gören ama yönetemeyen ayrılış denetimini açamaz', async () => {
      await api(A).post('/roles').send({ name: 'Hepsini görür', permissions: [{ permission: 'MEMBER_VIEW', scope: 'ACCOUNT' }, { permission: 'MEMBER_MANAGE', scope: 'BRANCH' }] }).expect(201);
      const viewer = await invite('Hepsini görür', [{ branchId: kadikoy }], 'Kadıköy Yöneten');
      const p = await add({ fullName: 'Görülen' });
      await api(viewer).get(`/personnel/people/${p.id}`).expect(200);
      expect((await api(viewer).get(`/personnel/people/${p.id}/departure-check`).expect(403)).body.message).toBe('Bu kişiyi yönetme yetkiniz yok.');
      const mine = await add({ fullName: 'Kadıköylü', branchIds: [kadikoy] });
      await api(viewer).get(`/personnel/people/${mine.id}/departure-check`).expect(200);
    });

    it('şube bırakmak da PIN yönetme yetkisi ister', async () => {
      await api(A).post('/roles').send({ name: 'Kişi yönetir', permissions: ['MEMBER_MANAGE', 'MEMBER_VIEW'].map((permission) => ({ permission, scope: 'BRANCH' })) }).expect(201);
      const hr = await invite('Kişi yönetir', [{ branchId: A.branchId }, { branchId: kadikoy }], 'Kişi Yöneten');
      const p = await add({ fullName: 'İki Şubeli', branchIds: [A.branchId, kadikoy] });
      expect((await patch(p.id, { units: [{ branchId: A.branchId }] }, hr).expect(403)).body.code).toBe('TILL_BRANCH_FORBIDDEN');
      await patch(p.id, { units: [{ branchId: A.branchId }] }).expect(200);
    });
  });

  it('kapatılmış şubeye taşınamaz; önceden bağlı olduğu şube sonradan kapandıysa düzenleme engellenmez', async () => {
    const closing = await newBranch('Kapanacak');
    const inside = await add({ fullName: 'İçeride Kalan', branchIds: [closing] });
    const outside = await add({ fullName: 'Taşınamayan' });
    await db.query('UPDATE branches SET archived_at = now() WHERE id = $1', [closing]);
    expect((await patch(outside.id, { units: [{ branchId: A.branchId }, { branchId: closing }] }).expect(400)).body).toEqual({ statusCode: 400, code: 'TILL_BRANCH_INVALID', message: 'Şube bulunamadı ya da kapatılmış.' });
    await patch(outside.id, { status: 'DISABLED' }).expect(200);
    await patch(outside.id, { units: [{ branchId: closing }] }).expect(400);
    await patch(inside.id, { units: [{ branchId: closing }, { branchId: A.branchId }] }).expect(200);
  });

  it('adda denetim karakteri 400 döner', async () => {
    const p = await add();
    for (const fullName of ['Ali\u0000Demir', 'Ali\nDemir', 'Ali\u007fDemir']) {
      expect((await post(form({ fullName })).expect(400)).body.message).toEqual(['Ad geçersiz karakter içeriyor.']);
      await patch(p.id, { fullName }).expect(400);
    }
    await patch(p.id, { fullName: 'Ayşe Gül Öztürk-Şahin' }).expect(200);
  });

  describe('silme', () => {
    it('silinen kişinin kimliği yeniden kullanılamaz: eski adisyon yeni kişinin görünmez', async () => {
      const seller = await invite('Personel', [{ branchId: A.branchId }], 'Silinen Satıcı');
      const { pin } = (await setPin(seller.membershipId, { generate: true }).expect(200)).body;
      await terminal(device, await login(device, seller.membershipId, pin)).post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200);
      await api(A).delete(`/members/${seller.membershipId}`).expect(200);
      const till = await add({ fullName: 'Silinen Kasa' });
      await api(A).delete(`/members/${till.id}`).expect(200);
      for (const id of [seller.membershipId, till.id]) {
        expect((await post(form({ id, fullName: 'Yeni Kişi' })).expect(409)).body.code).toBe('TILL_STAFF_ID_USED');
      }
      expect(await count('users', "till_account_id = $1 AND full_name = 'Yeni Kişi'", A.accountId)).toBe(0);
    });

    it.each([
      ['audit_logs', 'entity_id', { action: 'member.removed' }],
      ['pos_ticket_events', 'membership_id', {}],
      ['pos_staff_logins', 'membership_id', {}],
      ['pos_tickets', 'opened_by_membership_id', {}],
      ['pos_tickets', 'waiter_membership_id', {}],
      ['pos_tickets', 'lock_membership_id', {}],
    ])('kimliğin tek izi %s.%s ise de reddedilir', async (table, column, extra) => {
      const id = randomUUID();
      const undo = await seedRow(table, { [column]: id, ...extra });
      expect((await post(form({ id }))).body.code).toBe('TILL_STAFF_ID_USED');
      await undo();
      await post(form({ id })).expect(201);
    });

    it('kişiyle birlikte giriş kaydı ve kişiye özel izinleri de silinir', async () => {
      const p = await add({ fullName: 'Yanlış Eklenen' });
      await session(await login(device, p.id, p.pin)).expect(200);
      await api(A).put(`/members/${p.id}/permission-overrides/POS_DISCOUNT`).send({ effect: 'GRANT', scope: 'BRANCH' }).expect(200);
      const left = async () => (await count('pos_staff_logins', 'membership_id = $1', p.id)) + (await count('member_permission_overrides', 'membership_id = $1', p.id));
      expect(await left()).toBe(2);
      await api(A).delete(`/members/${p.id}`).expect(200);
      expect(await left()).toBe(0);
    });

    const WORK = 'Bu kişinin satış, mesai ya da ödeme kaydı var. Silmek yerine işten ayrılışını kaydedin.';
    const PERSONNEL = 'Bu kişinin izin, ücret, belge ya da görev kaydı var. Silmek yerine işten ayrılışını kaydedin.';
    it('her kayıt türü tek başına silmeyi engeller; ileri tarihli vardiya planı engellemez', async () => {
      const p = await add({ fullName: 'Kaydı Olan' });
      const work: [string, string, Body?][] = [
        ['attendance_records', 'membership_id'], ['overtime_records', 'membership_id'], ['staff_ledger_entries', 'membership_id'],
        ['bonus_payouts', 'membership_id'], ['bonus_share_lines', 'membership_id'], ['sales', 'staff_membership_id'],
        ['sale_items', 'staff_membership_id'], ['count_sessions', 'counted_by_id'], ['pos_ticket_events', 'membership_id'],
        ['pos_drawer_sessions', 'cashier_id'], ['pos_cash_movements', 'member_id'], ['pos_cash_diffs', 'membership_id'],
        ['pos_tickets', 'opened_by_membership_id'], ['pos_tickets', 'waiter_membership_id'], ['pos_ticket_payments', 'taken_by_membership_id'],
        ['pos_ticket_payments', 'staff_membership_id'], ['pos_staff_purchases', 'membership_id'], ['pos_staff_point_txs', 'membership_id'],
        ['pos_approvals', 'requested_by_membership_id'], ['pos_approvals', 'approver_membership_id'], ['pos_courier_shifts', 'membership_id'],
        ['shifts', 'membership_id', { starts_at: '2026-01-05 09:00', ends_at: '2026-01-05 17:00' }],
      ];
      const personnel: [string, string, Body?][] = [
        ['leave_requests', 'membership_id'], ['leave_balance_adjustments', 'membership_id'], ['member_pay_rates', 'membership_id'],
        ['member_documents', 'membership_id'], ['member_records', 'membership_id'], ['bonus_point_adjustments', 'membership_id'],
        ['fixed_asset_assignments', 'membership_id'], ['training_session_attendees', 'membership_id'], ['tasks', 'assignee_id'],
      ];
      for (const [list, message] of [[work, WORK], [personnel, PERSONNEL]] as const) {
        for (const [table, column, extra] of list) {
          const undo = await seedRow(table, { [column]: p.id, ...extra });
          const { status, body } = await api(A).delete(`/members/${p.id}`);
          expect({ table, column, status, body }).toEqual({ table, column, status: 409, body: { statusCode: 409, code: 'TILL_STAFF_HAS_HISTORY', message } });
          await undo();
        }
      }
      await seedRow('shifts', { membership_id: p.id, starts_at: '2099-01-05 09:00', ends_at: '2099-01-05 17:00' });
      await api(A).delete(`/members/${p.id}`).expect(200);
    });
  });
});

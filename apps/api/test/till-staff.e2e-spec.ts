/**
 * E-postasız kasa personeli. Hazırlık: veritabanı denetimleri, panel
 * girişinin ve parola sıfırlamanın bu kişiye ulaşamaması, davet bağının
 * kuralları. Ana iş: ekleme, satış, yetki tavanı, düzenleme, silme ve
 * ayrılış denetimi. Kişiyi okuyan ekranlar kendi test dosyalarında denenir.
 */
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import request from 'supertest';

import { hashPassword } from '../src/auth/password';
import { MemoryRateLimiter } from '../src/common/rate-limit';
import { MemoryMailSender } from '../src/mail/mail';
import { addTillPerson, as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';
import { Person, posKit } from './pos-helpers';

jest.setTimeout(180_000);

describe('e-postasız kasa personeli: hazırlık', () => {
  const mail = new MemoryMailSender();
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let B: SignedUp;
  let till: { membershipId: string; userId: string };

  beforeAll(async () => {
    app = await createTestApp({ mail });
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Kasa Kafe');
    B = await signup(app, 'Başka Kafe');
    till = await addTillPerson(A, 'Kasım Kasa');
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  it('veritabanı e-postasız panel kişisini ve e-postalı kasa personelini kabul etmez', async () => {
    const set = (sql: string, id: string, ...rest: unknown[]) => db.query(`UPDATE users SET ${sql} WHERE id = $1`, [id, ...rest]);
    await expect(set('email = NULL', A.userId)).rejects.toThrow(/users_till_email_check/);
    await expect(set('email = $2', till.userId, uniqueEmail())).rejects.toThrow(/users_till_email_check/);
    await expect(set('till_account_id = $2', A.userId, A.accountId)).rejects.toThrow(/users_till_(email|no_login)_check/);
  });

  it('veritabanı kasa personeline parola, telefon ya da doğrulanmış e-posta yazdırmaz', async () => {
    const hash = await hashPassword('parola-12345');
    await expect(db.query('UPDATE users SET password_hash = $2 WHERE id = $1', [till.userId, hash])).rejects.toThrow(/users_till_no_login_check/);
    await expect(db.query("UPDATE users SET phone = '05321112233' WHERE id = $1", [till.userId])).rejects.toThrow(/users_till_no_login_check/);
    await expect(db.query('UPDATE users SET email_verified_at = now() WHERE id = $1', [till.userId])).rejects.toThrow(/users_till_no_login_check/);
  });

  it('birden çok kasa personeli e-postasız durabilir', async () => {
    await addTillPerson(A, 'İkinci Kasa');
    await addTillPerson(B, 'Üçüncü Kasa');
    const { rows } = await db.query('SELECT count(*)::int AS n FROM users WHERE till_account_id = ANY($1::uuid[])', [[A.accountId, B.accountId]]);
    expect(rows[0].n).toBe(3);
  });

  it('panel girişi ve parola sıfırlama bu kişiye ulaşamaz', async () => {
    const http = request(app.getHttpServer());
    const before = mail.sent.length;
    for (const email of ['', null, `${till.userId}@ornek.test`]) {
      for (const password of ['!', 'parola-12345']) {
        const res = await http.post('/auth/login').send({ email, password });
        expect([400, 401]).toContain(res.status);
      }
      expect([200, 400]).toContain((await http.post('/auth/password/forgot').send({ email })).status);
    }
    expect(mail.sent).toHaveLength(before);
    const count = async (table: string) => (await db.query(`SELECT count(*)::int AS n FROM ${table} WHERE user_id = $1`, [till.userId])).rows[0].n;
    expect(await count('user_sessions')).toBe(0);
    expect(await count('password_reset_tokens')).toBe(0);
  });

  it('kişi başına tek bekleyen davet olur; davet başka hesabın üyeliğine bağlanamaz', async () => {
    const roleId = async (accountId: string) => (await db.query("SELECT id FROM roles WHERE account_id = $1 AND name = 'Personel'", [accountId])).rows[0].id;
    const add = async (account: SignedUp) =>
      db.query(
        `INSERT INTO invitations (id, account_id, email, role_id, secret_hash, invited_by_id, expires_at, membership_id)
         VALUES (gen_random_uuid(), $1, $2, $3, 'x', $4, now() + interval '7 days', $5) RETURNING id`,
        [account.accountId, uniqueEmail('cevir'), await roleId(account.accountId), account.userId, till.membershipId],
      );
    const first = (await add(A)).rows[0].id;
    await expect(add(A)).rejects.toThrow(/invitations_membership_waiting_key/);
    await db.query('UPDATE invitations SET revoked_at = now() WHERE id = $1', [first]);
    const second = (await add(A)).rows[0].id;
    await db.query('UPDATE invitations SET revoked_at = now() WHERE id = $1', [second]);
    await expect(add(B)).rejects.toThrow(/invitations_account_id_membership_id_fkey/);
    // Bağlantısı olmayan eski tür davetler sınırsız kalır.
    const api = as(app, A.token, A.accountId);
    for (let i = 0; i < 2; i += 1) {
      await api.post('/invitations').send({ email: uniqueEmail('ekip'), roleId: await roleId(A.accountId), units: [{ branchId: A.branchId }] }).expect(201);
    }
    expect((await api.get('/invitations').expect(200)).body).toHaveLength(2);
  });

  it('başka hesap bu hesabın kasa personelini göremez', async () => {
    const list = (await as(app, B.token, B.accountId).get('/members').expect(200)).body as { id: string }[];
    expect(list.map((m) => m.id)).not.toContain(till.membershipId);
    await as(app, B.token, B.accountId).get(`/personnel/people/${till.membershipId}`).expect(404);
  });
});

describe('kasa personeli ekleme ve yönetme', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let B: SignedUp;
  let kadikoy: string;
  let manager: Person;
  let device: string;
  let staffRole: string;
  let itemId: string;
  let cashId: string;
  const kit = posKit(() => app, () => A);
  const { api, invite, pairedTerminal, terminal, login, cmd } = kit;

  type Body = Record<string, unknown>;
  const form = (over: Body = {}) => ({ id: randomUUID(), fullName: 'Ali Demir', roleId: staffRole, branchIds: [A.branchId], ...over });
  const post = (body: Body, by: { token: string } = A) => api(by).post('/members/till').send(body);
  /** Kişi ekler; yanıttaki kişi ve PIN. */
  const add = async (over: Body = {}) => {
    const { body } = await post(form(over)).expect(201);
    return { id: body.member.id as string, userId: body.member.user.id as string, pin: body.pin as string };
  };
  const patch = (id: string, body: Body, by: { token: string } = A) => api(by).patch(`/members/${id}`).send(body);
  const one = async (sql: string, ...args: unknown[]) => (await db.query(sql, args)).rows[0];
  const count = async (table: string, where: string, ...args: unknown[]) => (await one(`SELECT count(*)::int AS n FROM ${table} WHERE ${where}`, ...args)).n as number;
  const audits = async (action: string, entityId: string) =>
    (await db.query('SELECT actor_user_id, meta FROM audit_logs WHERE account_id = $1 AND action = $2 AND entity_id = $3 ORDER BY created_at', [A.accountId, action, entityId])).rows;
  const signIn = (id: string, pin: string, on = device) => terminal(on).post('/pos/session').send({ membershipId: id, pin });
  const terminalNames = async (on = device) => (await terminal(on).get('/pos/terminal').expect(200)).body.staff.map((s: { name: string }) => s.name) as string[];
  const newRole = async (name: string, permissions: [string, string][]) =>
    (await api(A).post('/roles').send({ name, permissions: permissions.map(([permission, scope]) => ({ permission, scope })) }).expect(201)).body.id as string;
  const newBranch = async (name: string) => (await api(A).post('/branches').send({ businessId: A.businessId, name }).expect(201)).body.id as string;
  /** Şubeyi istenen sayıda etkin kasa personeliyle doldurur. */
  const fill = (branchId: string, n: number) =>
    db.query(
      `WITH u AS (INSERT INTO users (id, full_name, password_hash, till_account_id, updated_at)
                  SELECT gen_random_uuid(), 'Dolu ' || i, '!', $1, now() FROM generate_series(1, $4::int) i RETURNING id),
            m AS (INSERT INTO memberships (id, account_id, user_id, role_id, updated_at) SELECT gen_random_uuid(), $1, id, $2, now() FROM u RETURNING id)
       INSERT INTO membership_units (id, account_id, membership_id, branch_id) SELECT gen_random_uuid(), $1, id, $3 FROM m`,
      [A.accountId, staffRole, branchId, n],
    );

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Kasa Ekibi');
    B = await signup(app, 'Başka Ekip');
    staffRole = (await api(A).get('/roles').expect(200)).body.find((r: { name: string }) => r.name === 'Personel').id;
  });
  afterEach(() => db.query("UPDATE audit_logs SET created_at = created_at - interval '25 hours' WHERE account_id = $1 AND action = 'pos.pin_taken'", [A.accountId]));
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  it('satış ekranı modülü kapalıyken seçenek ve ekleme 403 MODULE_DISABLED döner', async () => {
    for (const account of [A, B]) await api(account, account).put('/modules/POS').send({ enabled: false }).expect(200);
    for (const res of [await api(A).get('/members/till/options'), await post(form())]) {
      expect(res.status).toBe(403);
      expect(res.body).toMatchObject({ code: 'MODULE_DISABLED', module: 'POS' });
    }
    expect(await count('users', 'till_account_id = $1', A.accountId)).toBe(0);
    for (const account of [A, B]) await api(account, account).put('/modules/POS').send({ enabled: true }).expect(200);
    kadikoy = await newBranch('Kadıköy');
    manager = await invite('Şube Müdürü', [{ branchId: A.branchId }], 'Mine Müdür');
    device = (await pairedTerminal(A, A.branchId)).deviceToken;
    itemId = (await api(A).post('/pos/menu/items').send({ businessId: A.businessId, name: 'Çay', price: 2_000, taxRateBp: 1000 }).expect(201)).body.id;
    cashId = (await api(A).get('/pos/payment-methods').query({ businessId: A.businessId }).expect(200)).body.methods.find((m: { kind: string }) => m.kind === 'CASH').id;
  });

  it('eklenen kişi kasada görünür, PIN’le girer, satış yapıp nakit alır; kayıtlarda kendi adı vardır', async () => {
    const id = randomUUID();
    const res = await post(form({ id, fullName: '  Ali Demir ', hiredOn: '2026-01-05' })).expect(201);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body).toEqual({
      member: {
        id,
        version: expect.stringMatching(/^[\w-]{43}$/),
        status: 'ACTIVE',
        loginType: 'TILL',
        user: { id: expect.any(String), fullName: 'Ali Demir', email: '', phone: null },
        role: { id: staffRole, name: 'Personel', isOwner: false },
        units: [{ businessId: null, branchId: A.branchId, archived: false, locked: false }],
        hiredOn: '2026-01-05',
        shiftEnabled: true,
        leftOn: null,
        leaveReason: null,
        manageable: true,
      },
      pin: expect.stringMatching(/^\d{6}$/),
      replayed: false,
    });
    const { pin, member } = res.body;
    // Listedeki satır ekleme yanıtıyla aynıdır.
    expect((await api(A).get('/members').expect(200)).body.find((m: { id: string }) => m.id === id)).toEqual(member);
    expect(await one('SELECT email, password_hash, phone, till_account_id FROM users WHERE id = $1', member.user.id)).toEqual({ email: null, password_hash: '!', phone: null, till_account_id: A.accountId });
    expect(await one('SELECT temporary, pin_length, set_by_name FROM pos_staff_pins WHERE membership_id = $1', id)).toEqual({ temporary: true, pin_length: 6, set_by_name: 'Hesap Sahibi' });

    expect(await terminalNames()).toContain('Ali Demir');
    const t = terminal(device, await login(device, id, pin));
    let ticket = (await t.post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    ticket = (await cmd(t, ticket, { type: 'ADD_ITEM', menuItemId: itemId, quantity: 2 })).ticket;
    ticket = (await cmd(t, ticket, { type: 'PAY', paymentMethodId: cashId, mode: 'FULL', tendered: 5_000 })).ticket;
    expect(ticket).toMatchObject({ status: 'PAID', total: 4_000, waiterMembershipId: id, waiterName: 'Ali Demir' });
    expect(await one('SELECT opened_by_membership_id, opened_by_name, closed_by_name FROM pos_tickets WHERE id = $1', ticket.id)).toEqual({ opened_by_membership_id: id, opened_by_name: 'Ali Demir', closed_by_name: 'Ali Demir' });
    expect(await one('SELECT total, status, staff_membership_id, staff_name FROM sales WHERE external_id = $1', ticket.id)).toEqual({ total: 4_000, status: 'COMPLETED', staff_membership_id: id, staff_name: 'Ali Demir' });
    expect(await one('SELECT amount, taken_by_membership_id FROM pos_ticket_payments WHERE ticket_id = $1', ticket.id)).toEqual({ amount: 4_000, taken_by_membership_id: id });
    expect(await count('pos_ticket_events', 'ticket_id = $1 AND membership_id IS DISTINCT FROM $2', ticket.id, id)).toBe(0);

    const logs = await audits('member.till_created', id);
    expect(logs).toEqual([{ actor_user_id: A.userId, meta: { role: 'Personel', branchIds: [A.branchId], pinGenerated: true } }]);
    // PIN hiçbir kayda yazılmaz.
    expect(await count('audit_logs', 'account_id = $1 AND meta::text LIKE $2', A.accountId, `%"${pin}"%`)).toBe(0);
  });

  it('telefon özlük dosyasına, kurye seçilen şubelerin kurye listesine yazılır; öteki paket ayarları değişmez', async () => {
    expect((await api(A).get('/members/till/options').expect(200)).body.accepts).toEqual(['phone', 'courier']);
    await post(form({ phone: 'telefon' })).expect(400);
    const branch = async () => (await db.query(`SELECT settings->'branch' AS b FROM pos_delivery_settings WHERE branch_id = $1`, [A.branchId])).rows[0]?.b;
    const before = await branch();
    const id = randomUUID();
    await post(form({ id, phone: '0532 111 22 33', courier: true })).expect(201);
    expect((await db.query('SELECT mobile_phone FROM member_profiles WHERE membership_id = $1', [id])).rows).toEqual([{ mobile_phone: '0532 111 22 33' }]);
    expect((await api(A).get(`/personnel/people/${id}/profile`).expect(200)).body).toMatchObject({ mobilePhone: '0532 111 22 33' });
    const after = await branch();
    expect(after.couriers).toContain(id);
    expect({ ...after, couriers: [] }).toEqual({ ...(before ?? after), couriers: [] });
    expect((await db.query('SELECT phone FROM users u JOIN memberships m ON m.user_id = u.id WHERE m.id = $1', [id])).rows).toEqual([{ phone: null }]);
  });

  it('elle yazılan PIN yanıtta dönmez; zayıf ve kullanılan PIN’de kişi eklenmez', async () => {
    const before = await count('users', 'till_account_id = $1', A.accountId);
    expect((await post(form({ pin: '1234' })).expect(400)).body.code).toBe('POS_PIN_WEAK');
    await post(form({ pin: '58a9' })).expect(400);
    const okId = randomUUID();
    expect((await post(form({ id: okId, fullName: 'Can Elle', pin: '5829', shiftEnabled: false })).expect(201)).body).toMatchObject({ pin: null, replayed: false, member: { shiftEnabled: false, hiredOn: null } });
    await signIn(okId, '5829').expect(200);
    const id = randomUUID();
    const taken = await post(form({ id, pin: '5829' })).expect(409);
    expect(taken.body).toEqual({ statusCode: 409, code: 'POS_PIN_TAKEN', message: 'Bu PIN kullanılamıyor. Başka bir PIN yazın ya da sistem üretsin.' });
    expect(await audits('pos.pin_taken', id)).toEqual([{ actor_user_id: A.userId, meta: {} }]);
    expect(await count('users', 'till_account_id = $1', A.accountId)).toBe(before + 1);
    // Form aynı kimlikle, başka PIN’le yeniden gönderilir.
    await post(form({ id, pin: '7402' })).expect(201);
    // Üçüncü çakışmadan sonra elle PIN kapanır, sistem üretebilir.
    for (let i = 0; i < 2; i += 1) await post(form({ pin: '5829' })).expect(409);
    expect((await post(form({ pin: '9517' })).expect(429)).body).toMatchObject({ code: 'POS_PIN_TRY_LIMIT', message: "Bugün elle PIN belirleyemezsiniz. PIN'i sistem üretsin." });
    expect((await post(form()).expect(201)).body.pin).toMatch(/^\d{6}$/);
    // Ortak satıcısı olmayan şubede aynı PIN olur.
    await db.query("UPDATE audit_logs SET created_at = created_at - interval '25 hours' WHERE account_id = $1 AND action = 'pos.pin_taken'", [A.accountId]);
    await post(form({ branchIds: [kadikoy], pin: '5829' })).expect(201);
  });

  it('aynı kimlik ardışık ve paralel gelirse tek kişi ve tek PIN olur', async () => {
    const body = form({ fullName: 'Tek Kişi' });
    const all = await Promise.all([1, 2, 3, 4].map(() => post(body)));
    expect(all.map((r) => r.status)).toEqual([201, 201, 201, 201]);
    const fresh = all.filter((r) => !r.body.replayed);
    expect(fresh).toHaveLength(1);
    expect(all.filter((r) => r.body.pin !== null)).toEqual(fresh);
    const again = await post({ ...body, id: body.id.toUpperCase(), pin: '6173' }).expect(201);
    expect(again.body).toEqual({ member: fresh[0].body.member, pin: null, replayed: true });
    expect(await count('users', "till_account_id = $1 AND full_name = 'Tek Kişi'", A.accountId)).toBe(1);
    expect(await count('pos_staff_pins', 'membership_id = $1', body.id)).toBe(1);
    expect(await audits('member.till_created', body.id)).toHaveLength(1);
    await signIn(body.id, fresh[0].body.pin).expect(200);
    // Başka bilgiyle gelen aynı kimlik.
    for (const other of [{ fullName: 'Başka Ad' }, { branchIds: [kadikoy] }, { branchIds: [A.branchId, kadikoy] }]) {
      const res = await post({ ...body, ...other }).expect(409);
      expect(res.body).toEqual({ statusCode: 409, code: 'TILL_STAFF_ID_USED', message: 'Bu kayıt daha önce başka bilgilerle gönderilmiş. Formu yeniden açın.' });
    }
    await post({ ...body, id: manager.membershipId }).expect(409);
  });

  it('başka hesabın üyelik kimliği 409 döner, hiçbir bilgi vermez ve iz bırakmaz', async () => {
    const foreign = await one('SELECT id FROM memberships WHERE account_id = $1 LIMIT 1', B.accountId);
    const before = await count('users', 'till_account_id = $1', A.accountId);
    const res = await post(form({ id: foreign.id })).expect(409);
    expect(res.body).toEqual({ statusCode: 409, code: 'TILL_STAFF_ID_USED', message: 'Bu kayıt daha önce başka bilgilerle gönderilmiş. Formu yeniden açın.' });
    expect(await count('users', 'till_account_id = $1', A.accountId)).toBe(before);
    const mine = await add();
    const other = as(app, B.token, B.accountId);
    await other.patch(`/members/${mine.id}`).send({ fullName: 'Ele Geçti' }).expect(404);
    await other.delete(`/members/${mine.id}`).expect(404);
    await other.get(`/personnel/people/${mine.id}/departure-check`).expect(404);
    expect((await other.post('/members/till').send(form()).expect(400)).body.code).toBe('TILL_BRANCH_INVALID');
  });

  it('alan denetimi', async () => {
    const bad: Body[] = [
      { id: 'x' }, { fullName: ' A ' }, { fullName: 'a'.repeat(121) }, { branchIds: [] }, { branchIds: [A.branchId, A.branchId.toUpperCase()] },
      { branchIds: Array.from({ length: 21 }, () => randomUUID()) }, { hiredOn: '2026-02-30' }, { hiredOn: '2099-01-01' }, { hiredOn: '5 Ocak' },
      { email: 'ali@ornek.test' }, { roleId: randomUUID() },
    ];
    for (const over of bad) expect({ over, status: (await post(form(over))).status }).toEqual({ over, status: 400 });
    const closed = await newBranch('Kapanan');
    await db.query('UPDATE branches SET archived_at = now() WHERE id = $1', [closed]);
    for (const branchId of [closed, randomUUID()]) {
      expect((await post(form({ branchIds: [A.branchId, branchId] })).expect(400)).body).toMatchObject({ code: 'TILL_BRANCH_INVALID', message: 'Şube bulunamadı ya da kapatılmış.' });
    }
  });

  it('seçenekler: roller neden verilemediğiyle, şubeler yalnız yetkilinin kapsadıklarıyla gelir', async () => {
    const mine = (await api(manager).get('/members/till/options').expect(200)).body;
    const role = (name: string) => mine.roles.find((r: { name: string }) => r.name === name);
    expect(mine.roles.map((r: { name: string }) => r.name)).not.toContain('Hesap Sahibi');
    expect(role('Personel')).toEqual({ id: staffRole, name: 'Personel', description: expect.any(String), allowed: true, blockedReason: null, blockedPermissions: [] });
    expect(role('Denetçi')).toMatchObject({ allowed: false, blockedReason: 'NO_SELL', blockedPermissions: [] });
    expect(role('Vardiya Sorumlusu')).toMatchObject({ allowed: false, blockedReason: 'NOT_TILL_PERMISSION' });
    expect(role('Vardiya Sorumlusu').blockedPermissions).toContainEqual({ permission: 'TASK_MANAGE', scope: 'BRANCH', label: 'Görev ve kontrol listesi yönet' });
    const active = await count('memberships', "status = 'ACTIVE' AND user_id IN (SELECT id FROM users WHERE till_account_id = $1) AND id IN (SELECT membership_id FROM membership_units WHERE branch_id = $2)", A.accountId, A.branchId);
    expect(mine.branches).toEqual([{ id: A.branchId, name: 'Merkez', businessId: A.businessId, businessName: 'Kasa Ekibi', activeTillStaff: active, limit: 100 }]);
    const owner = (await api(A).get('/members/till/options').expect(200)).body;
    expect(owner.branches.map((b: { name: string }) => b.name)).toEqual(['Merkez', 'Kadıköy']);
  });

  it('yetki: iki izin birden gerekir, kapsam dışındaki şubeye ve kendinden geniş rolle eklenemez', async () => {
    // Şube müdürü kendi şubesine ekler (rol görme izni gerekmez), başka şubeye ekleyemez.
    await post(form({ fullName: 'Müdürün Kişisi' }), manager).expect(201);
    for (const branchIds of [[kadikoy], [A.branchId, kadikoy]]) {
      expect((await post(form({ branchIds }), manager).expect(403)).body).toMatchObject({ code: 'TILL_BRANCH_FORBIDDEN', message: 'Bu şubede kasa personeli ekleme yetkiniz yok.' });
    }
    await newRole('Yalnız PIN', [['POS_MANAGE', 'BRANCH'], ['POS_SELL', 'BRANCH'], ['MEMBER_VIEW', 'BRANCH']]);
    await newRole('Yalnız kişi', [['MEMBER_MANAGE', 'BRANCH'], ['MEMBER_VIEW', 'BRANCH'], ['POS_SELL', 'BRANCH']]);
    await newRole('Dar müdür', [['MEMBER_MANAGE', 'BRANCH'], ['MEMBER_VIEW', 'BRANCH'], ['POS_MANAGE', 'BRANCH'], ['POS_SELL', 'BRANCH']]);
    for (const name of ['Yalnız PIN', 'Yalnız kişi', 'Personel']) {
      const p = await invite(name, [{ branchId: A.branchId }], name);
      for (const res of [await post(form(), p), await api(p).get('/members/till/options')]) {
        expect(res.status).toBe(403);
        expect(res.body.code).toBeUndefined();
      }
    }
    const narrow = await invite('Dar müdür', [{ branchId: A.branchId }], 'Dar Müdür');
    expect((await post(form(), narrow).expect(400)).body).toMatchObject({ code: 'TILL_ROLE_NOT_ALLOWED', blockedReason: 'ABOVE_YOUR_RIGHTS', blockedPermissions: [] });
    const options = (await api(narrow).get('/members/till/options').expect(200)).body;
    expect(options.roles.find((r: { name: string }) => r.name === 'Personel')).toMatchObject({ allowed: false, blockedReason: 'ABOVE_YOUR_RIGHTS' });

    const roles = (await api(A).get('/roles').expect(200)).body as { id: string; name: string }[];
    for (const name of ['Hesap Sahibi', 'Şube Müdürü', 'Vardiya Sorumlusu']) {
      const res = await post(form({ roleId: roles.find((r) => r.name === name)!.id })).expect(400);
      expect(res.body).toMatchObject({ code: 'TILL_ROLE_NOT_ALLOWED', blockedReason: 'NOT_TILL_PERMISSION', message: 'Bu rol kasa personeline verilemez. Yalnız kasada kullanılan izinleri olan bir rol seçin.' });
      expect(res.body.blockedPermissions.length).toBeGreaterThan(0);
    }
  });

  it('tavan: genişletilen rol ve veritabanındaki istisna kişiye yönetici gücü vermez', async () => {
    const roleId = await newRole('Garson', [['POS_SELL', 'BRANCH'], ['POS_TAKE_PAYMENT', 'BRANCH']]);
    const p = await add({ fullName: 'Tavan Kişi', roleId });
    const seller = await add({ fullName: 'İkram İsteyen' });
    const wide = ['POS_SELL', 'POS_TAKE_PAYMENT', 'POS_TREAT', 'POS_APPROVE', 'POS_MANAGE', 'MEMBER_MANAGE'];
    await api(A).patch(`/roles/${roleId}`).send({ permissions: wide.map((permission) => ({ permission, scope: 'BUSINESS' })) }).expect(200);
    await db.query(
      `INSERT INTO member_permission_overrides (id, account_id, membership_id, permission, effect, scope, updated_at) VALUES (gen_random_uuid(), $1, $2, 'POS_ACCOUNT_MANAGE', 'GRANT', 'ACCOUNT', now())`,
      [A.accountId, p.id],
    );
    // Kişi kasada çalışmayı sürdürür; yalnız kendi şubesinde.
    await signIn(p.id, p.pin).expect(200);
    const far = (await pairedTerminal(A, kadikoy, 'Kadıköy kasa')).deviceToken;
    expect(await terminalNames(far)).not.toContain('Tavan Kişi');
    await signIn(p.id, p.pin, far).expect(401);

    const t = terminal(device, await login(device, seller.id, seller.pin));
    let ticket = (await t.post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    ticket = (await cmd(t, ticket, { type: 'ADD_ITEM', menuItemId: itemId, quantity: 1 })).ticket;
    const treat = { type: 'TREAT', lineId: ticket.lines[0].id, reason: 'İşletme ikramı' };
    // Şubede başka onaycı yok: kasa personeli onaycı sayılmaz.
    expect((await cmd(t, ticket, treat, 403)).code).toBe('POS_NO_APPROVER');
    // Aynı rolle panel üyesi onaylayabilir: sınır rolde değil kişidedir.
    const panel = await invite('Garson', [{ branchId: A.branchId }], 'Panel Garson');
    await api(A).put(`/pos/staff/${panel.membershipId}/pin`).send({ pin: '8642' }).expect(200);
    const need = await cmd(t, ticket, treat, 403);
    expect(need.code).toBe('POS_APPROVAL_REQUIRED');
    expect(need.approvers.map((a: { name: string }) => a.name)).toEqual(['Panel Garson']);
    expect((await cmd(t, ticket, { ...treat, approval: { membershipId: p.id, pin: p.pin } }, 403)).code).toBe('POS_APPROVER_INVALID');
    await cmd(t, ticket, { ...treat, approval: { membershipId: panel.membershipId, pin: '8642' } });

    const effective = (await api(A).get(`/members/${p.id}/permission-overrides`).expect(200)).body.effectivePermissions;
    expect(effective).toEqual({ POS_SELL: 'BRANCH', POS_TAKE_PAYMENT: 'BRANCH', POS_TREAT: 'BRANCH' });
  });

  it('kişiye özel izin: kasa dışındaki izin ve geniş kapsam reddedilir, kasa izni verilir', async () => {
    const p = await add({ fullName: 'İstisna Kişi' });
    const put = (permission: string, body: Body) => api(A).put(`/members/${p.id}/permission-overrides/${permission}`).send(body);
    for (const [permission, scope] of [['POS_APPROVE', 'BRANCH'], ['MEMBER_VIEW', 'BRANCH'], ['POS_DISCOUNT', 'BUSINESS']]) {
      expect((await put(permission, { effect: 'GRANT', scope }).expect(400)).body.code).toBe('TILL_PERMISSION_NOT_ALLOWED');
    }
    await put('POS_DISCOUNT', { effect: 'GRANT', scope: 'BRANCH' }).expect(200);
    await put('LOYALTY_OPERATE', { effect: 'REVOKE' }).expect(200);
    const effective = (await api(A).get(`/members/${p.id}/permission-overrides`).expect(200)).body.effectivePermissions;
    expect(effective.POS_DISCOUNT).toBe('BRANCH');
    expect(effective.LOYALTY_OPERATE).toBeUndefined();
  });

  it('düzenleme: ad, rol ve şube kuralları; panel üyesinin adı değişmez', async () => {
    const p = await add({ fullName: 'Eski Ad' });
    const res = await patch(p.id, { fullName: ' Yeni Ad ' }).expect(200);
    expect(res.body).toMatchObject({ id: p.id, role: { id: staffRole } });
    expect(await terminalNames()).toEqual(expect.arrayContaining(['Yeni Ad']));
    expect((await audits('member.updated', p.id))[0].meta).toEqual({ email: null, nameChanged: true });
    await patch(p.id, { fullName: 'A' }).expect(400);
    expect((await patch(manager.membershipId, { fullName: 'Başka Müdür' }).expect(400)).body).toMatchObject({ code: 'MEMBER_NAME_LOCKED', message: 'Panel üyesi adını kendi hesabından değiştirir.' });

    for (const units of [[], [{ businessId: A.businessId }], [{ branchId: A.branchId }, { businessId: A.businessId }], Array.from({ length: 21 }, () => ({ branchId: randomUUID() }))]) {
      expect((await patch(p.id, { units }).expect(400)).body.code).toBe('TILL_UNITS_BRANCH_ONLY');
    }
    const roles = (await api(A).get('/roles').expect(200)).body as { id: string; name: string }[];
    for (const name of ['Hesap Sahibi', 'Vardiya Sorumlusu', 'Denetçi']) {
      expect((await patch(p.id, { roleId: roles.find((r) => r.name === name)!.id }).expect(400)).body.code).toBe('TILL_ROLE_NOT_ALLOWED');
    }
    // Tekrarlanan şube bir kez yazılır; eski şubenin kasasından düşer.
    const moved = await patch(p.id, { units: [{ branchId: kadikoy }, { branchId: kadikoy }] }).expect(200);
    expect(moved.body.units).toEqual([{ businessId: null, branchId: kadikoy, archived: false, locked: false }]);
    await signIn(p.id, p.pin).expect(401);
    expect(await terminalNames()).not.toContain('Yeni Ad');
  });

  it('şube değiştirmek ve etkinleştirmek PIN yönetme yetkisi de ister; ad ve pasif yapma istemez', async () => {
    await newRole('Kişi yöneticisi', [['MEMBER_MANAGE', 'BRANCH'], ['MEMBER_VIEW', 'BRANCH']]);
    const hr = await invite('Kişi yöneticisi', [{ branchId: A.branchId }, { branchId: kadikoy }], 'Kişi Yöneticisi');
    const p = await add({ fullName: 'Taşınan' });
    await patch(p.id, { fullName: 'Taşınan Kişi', units: [{ branchId: A.branchId }] }, hr).expect(200);
    expect((await patch(p.id, { units: [{ branchId: kadikoy }] }, hr).expect(403)).body.code).toBe('TILL_BRANCH_FORBIDDEN');
    await patch(p.id, { status: 'DISABLED' }, hr).expect(200);
    await signIn(p.id, p.pin).expect(401);
    expect((await patch(p.id, { status: 'ACTIVE' }, hr).expect(403)).body.code).toBe('TILL_BRANCH_FORBIDDEN');
    await patch(p.id, { status: 'ACTIVE' }, manager).expect(200);
    await signIn(p.id, p.pin).expect(200);
    // Bir şubeyi bırakmak da değişikliktir; panel üyesinde ek yetki aranmaz.
    const panel = await invite('Personel', [{ branchId: A.branchId }], 'Panel Kişi');
    await patch(panel.membershipId, { units: [{ branchId: kadikoy }] }, hr).expect(200);
  });

  it('şubede en çok 100 etkin kasa personeli olur: ekleme, taşıma, etkinleştirme ve yeniden işe alma', async () => {
    const full = await newBranch('Dolu Şube');
    const inside = await add({ fullName: 'İçerideki', branchIds: [full] });
    const outside = await add({ fullName: 'Dışarıdaki' });
    await fill(full, 98);
    const limit = (res: { body: unknown }) =>
      expect(res.body).toEqual({ statusCode: 409, code: 'TILL_STAFF_LIMIT', branchId: full, branchName: 'Dolu Şube', limit: 100, message: 'Bu şubede en çok 100 etkin kasa personeli olabilir.' });
    // Son yer için iki istek yarışır: biri girer.
    const race = await Promise.all(['Yarış Bir', 'Yarış İki'].map((fullName) => post(form({ fullName, branchIds: [full] }))));
    expect(race.map((r) => r.status).sort()).toEqual([201, 409]);
    limit(race.find((r) => r.status === 409)!);
    limit(await patch(outside.id, { units: [{ branchId: A.branchId }, { branchId: full }] }).expect(409));
    // İçerideki kişi düzenlenebilir; çıkınca yeri açılır.
    await patch(inside.id, { fullName: 'İçerideki Kişi', units: [{ branchId: full }, { branchId: A.branchId }] }).expect(200);
    await patch(inside.id, { status: 'DISABLED' }).expect(200);
    await patch(outside.id, { units: [{ branchId: full }] }).expect(200);
    limit(await patch(inside.id, { status: 'ACTIVE' }).expect(409));
    await api(A).post(`/personnel/people/${inside.id}/departure`).send({ leftOn: new Date().toISOString().slice(0, 10), reason: 'RESIGNED' }).expect(200);
    limit(await api(A).post(`/personnel/people/${inside.id}/rehire`).send({}).expect(409));
    // Panel üyesi bu sınıra girmez.
    await invite('Personel', [{ branchId: full }], 'Panelden Giren');
  });

  it('silme: kaydı olmayan kişi kullanıcı satırıyla silinir, kaydı olan silinmez', async () => {
    const wrong = await add({ fullName: 'Yanlış Eklenen' });
    const session = (await signIn(wrong.id, wrong.pin).expect(200)).body.sessionToken;
    expect((await api(A).delete(`/members/${wrong.id}`).expect(200)).body).toEqual({ deleted: true });
    expect(await count('users', 'id = $1', wrong.userId)).toBe(0);
    expect(await count('memberships', 'id = $1', wrong.id)).toBe(0);
    expect(await count('pos_staff_pins', 'membership_id = $1', wrong.id)).toBe(0);
    await terminal(device, session).get('/pos/session').expect(401);
    expect((await audits('member.removed', wrong.id))[0].meta).toEqual({ name: 'Yanlış Eklenen', role: 'Personel' });

    const worked = await add({ fullName: 'Mesaisi Olan' });
    await db.query("INSERT INTO attendance_records (id, account_id, branch_id, membership_id, clock_in_at, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, now() AT TIME ZONE 'UTC', now())", [A.accountId, A.branchId, worked.id]);
    const sold = await add({ fullName: 'Satışı Olan' });
    const t = terminal(device, await login(device, sold.id, sold.pin));
    const ticket = (await t.post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    await cmd(t, ticket, { type: 'ADD_ITEM', menuItemId: itemId, quantity: 1 });
    for (const p of [worked, sold]) {
      expect((await api(A).delete(`/members/${p.id}`).expect(409)).body).toEqual({
        statusCode: 409,
        code: 'TILL_STAFF_HAS_HISTORY',
        message: 'Bu kişinin satış, mesai ya da ödeme kaydı var. Silmek yerine işten ayrılışını kaydedin.',
      });
      expect(await count('pos_staff_pins', 'membership_id = $1', p.id)).toBe(1);
      await signIn(p.id, p.pin).expect(200);
    }
    // Panel üyesi önceki gibi: üyelik silinir, kullanıcısı kalır.
    const panel = await invite('Personel', [{ branchId: A.branchId }], 'Panel Çıkan');
    const { user_id: userId } = await one('SELECT user_id FROM memberships WHERE id = $1', panel.membershipId);
    await api(A).delete(`/members/${panel.membershipId}`).expect(200);
    expect(await count('users', 'id = $1', userId)).toBe(1);
  });

  it('ayrılış denetimi açık mesaiyi, kasayı ve adisyonları gösterir; ayrılışı engellemez', async () => {
    const levent = await newBranch('Levent');
    const p = await add({ fullName: 'Ayrılan Kişi', branchIds: [levent] });
    const url = `/personnel/people/${p.id}/departure-check`;
    expect((await api(A).get(url).expect(200)).body).toEqual({ openAttendance: null, openDrawers: [], openTickets: 0, openTicketsElsewhere: false, openCourierShifts: [], hasPin: true });
    const till = (await pairedTerminal(A, levent, 'Levent kasa')).deviceToken;
    // Oturumu açar ve kasayı sıfır açılışla kendi adına açar.
    const session = await login(till, p.id, p.pin);
    const t = terminal(till, session);
    for (let i = 0; i < 2; i += 1) {
      const ticket = (await t.post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
      await cmd(t, ticket, { type: 'ADD_ITEM', menuItemId: itemId, quantity: 1 });
      // Garsonu olmayan adisyon açan kişinindir.
      if (i) await db.query('UPDATE pos_tickets SET waiter_membership_id = NULL WHERE id = $1', [ticket.id]);
    }
    await db.query("INSERT INTO attendance_records (id, account_id, branch_id, membership_id, clock_in_at, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, '2026-12-21 07:58:00', now())", [A.accountId, levent, p.id]);
    const { body } = await api(A).get(url).expect(200);
    expect(body).toEqual({
      openAttendance: { branchName: 'Levent', clockInAt: '2026-12-21T07:58:00.000Z' },
      openDrawers: [{ terminalName: 'Levent kasa', branchName: 'Levent', openedAt: expect.stringMatching(/^\d{4}-.*Z$/) }],
      openTickets: 2,
      openTicketsElsewhere: false,
      openCourierShifts: [],
      hasPin: true,
    });
    // Kapsamı olmayan müdür kişiyi görmez; görüp yönetemeyen ve kendisi 403 alır.
    await api(manager).get(url).expect(404);
    await api(manager).get(`/personnel/people/${manager.membershipId}/departure-check`).expect(403);

    await api(A).post(`/personnel/people/${p.id}/departure`).send({ leftOn: new Date().toISOString().slice(0, 10), reason: 'RESIGNED' }).expect(200);
    expect((await t.get('/pos/session').expect(401)).body.code).toBe('POS_SESSION_REQUIRED');
    expect((await api(A).get(url).expect(200)).body).toMatchObject({ openTickets: 2, hasPin: false });
    await api(A).post(`/personnel/people/${p.id}/rehire`).send({}).expect(200);
    await signIn(p.id, p.pin, till).expect(401);
  });

  it('hesap sahipliği kasa personeline devredilemez', async () => {
    const p = await add({ fullName: 'Sahip Olamaz' });
    const res = await api(A).post('/account/ownership-transfer').send({ membershipId: p.id, newRoleId: staffRole, password: 'parola-12345' }).expect(400);
    expect(res.body.code).toBe('TILL_CANNOT_OWN');
  });

  it('ekleme kişi başına saatte 60 istekle sınırlıdır; ileti istek diline çevrilir', async () => {
    const limited = await createTestApp({ rateLimiter: new MemoryRateLimiter() });
    try {
      const send = () => as(limited, A.token, A.accountId).post('/members/till').set('Accept-Language', 'en').send(form({ branchIds: [randomUUID()] }));
      for (let i = 0; i < 60; i += 1) expect((await send().expect(400)).body.message).toBe('Branch not found or closed.');
      await send().expect(429);
    } finally {
      await limited.close();
    }
  });
});

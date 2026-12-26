/**
 * PIN verme kuralları: aynı şubede satış yapabilen iki etkin kişi aynı PIN'i
 * alamaz (paralel isteklerde de), sistem PIN üretip bir kez gösterir, elle
 * deneme günde 3 çakışmayla sınırlıdır; işten ayrılanın PIN'i ve kasa
 * oturumları silinir, pasif kişinin PIN'i durur.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { addTillPerson, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';
import { Person, posKit } from './pos-helpers';

/** Sıradaki 6 haneli çekilişler; boşsa gerçek rastgele sayı. */
const sixDigits: number[] = [];
jest.mock('node:crypto', () => {
  const real = jest.requireActual('node:crypto');
  return { ...real, randomInt: (...args: number[]) => (args.length === 1 && args[0] === 1_000_000 && sixDigits.length ? sixDigits.shift() : real.randomInt(...args)) };
});

jest.setTimeout(180_000);

describe('PIN verme ve kaldırma', () => {
  let app: INestApplication;
  let A: SignedUp;
  let B: SignedUp;
  let db: Client;
  let kadikoy: string;
  let ali: Person;
  let can: Person;
  let mine: Person;
  let kemal: Person;
  let device: string;
  const kit = posKit(() => app, () => A);
  const { api, invite, pairedTerminal, terminal, login } = kit;

  const put = (id: string, body: object, by: { token: string } = A) => api(by).put(`/pos/staff/${id}/pin`).send(body);
  const signIn = (id: string, pin: string) => terminal(device).post('/pos/session').send({ membershipId: id, pin });
  const session = (token: string) => terminal(device, token).get('/pos/session');
  const row = async (id: string) => (await db.query('SELECT * FROM pos_staff_pins WHERE membership_id = $1', [id])).rows[0];
  const grants = async (id: string) => (await db.query('SELECT count(*)::int AS n FROM pos_access_grants WHERE membership_id = $1', [id])).rows[0].n;
  const audits = async (action: string, entityId?: string) =>
    (await db.query('SELECT actor_user_id, entity_type, entity_id, meta FROM audit_logs WHERE account_id = $1 AND action = $2 AND ($3::text IS NULL OR entity_id = $3) ORDER BY created_at', [A.accountId, action, entityId ?? null])).rows;
  const roleId = async (name: string) => (await api(A).get('/roles').expect(200)).body.find((r: any) => r.name === name).id as string;
  /** Deneme sınırı sonraki testi etkilemesin: kayıtlar bir gün önceye alınır. */
  const yesterday = () => db.query("UPDATE audit_logs SET created_at = created_at - interval '25 hours' WHERE account_id = $1 AND action = 'pos.pin_taken'", [A.accountId]);
  const depart = (id: string) => api(A).post(`/personnel/people/${id}/departure`).send({ leftOn: new Date().toISOString().slice(0, 10), reason: 'RESIGNED' });

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Tek Pin Kafe');
    B = await signup(app, 'Komşu Kafe');
    for (const account of [A, B]) await api(account, account).put('/modules/POS').send({ enabled: true }).expect(200);
    kadikoy = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    ali = await invite('Personel', [{ branchId: A.branchId }], 'Ali Kasa');
    can = await invite('Personel', [{ branchId: A.branchId }], 'Can Garson');
    mine = await invite('Şube Müdürü', [{ branchId: A.branchId }], 'Mine Müdür');
    kemal = await invite('Personel', [{ branchId: kadikoy }], 'Kemal Kadıköy');
    device = (await pairedTerminal(A, A.branchId)).deviceToken;
    await put(ali.membershipId, { pin: '5829' }).expect(200);
    await put(can.membershipId, { pin: '7402' }).expect(200);
  });
  afterEach(async () => {
    jest.restoreAllMocks();
    await yesterday();
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  it('kullanılan PIN 409 döner, kimde olduğunu söylemez; eski PIN geçerli kalır, denemenin kaydında PIN yoktur', async () => {
    const res = await put(can.membershipId, { pin: '5829' }).expect(409);
    expect(res.body).toEqual({ statusCode: 409, code: 'POS_PIN_TAKEN', message: 'Bu PIN kullanılamıyor. Başka bir PIN yazın ya da sistem üretsin.' });
    await signIn(can.membershipId, '7402').expect(200);
    const logs = await audits('pos.pin_taken', can.membershipId);
    expect(logs).toEqual([{ actor_user_id: A.userId, entity_type: 'Membership', entity_id: can.membershipId, meta: {} }]);
  });

  it('kişi kendi PIN’ini yeniden yazabilir; bu, kilidi açar', async () => {
    await db.query("UPDATE pos_staff_pins SET failed_attempts = 3, locked_until = now() + interval '10 minutes' WHERE membership_id = $1", [can.membershipId]);
    await put(can.membershipId, { pin: '7402' }).expect(200);
    expect(await row(can.membershipId)).toMatchObject({ failed_attempts: 0, locked_until: null });
    await signIn(can.membershipId, '7402').expect(200);
  });

  it('ortak satış şubesi olmayan kişi ve başka hesap aynı PIN’i alabilir; bütün şubelerde satan kişi alamaz', async () => {
    await put(kemal.membershipId, { pin: '5829' }).expect(200);
    const other = await invite('Personel', [{ branchId: B.branchId }], 'Bora Başka', B);
    await api(B, B).put(`/pos/staff/${other.membershipId}/pin`).send({ pin: '5829' }).expect(200);
    // Hesap sahibi Kadıköy’de de satar: yalnız orada kullanılan PIN de ona verilmez.
    await put(kemal.membershipId, { pin: '3916' }).expect(200);
    expect((await api(A).put('/pos/me/pin').send({ pin: '3916' }).expect(409)).body.code).toBe('POS_PIN_TAKEN');
  });

  it('pasif kişinin PIN’i başkasına verilebilir; önceden aynı olan PIN’ler bozulmaz', async () => {
    const eski = await invite('Personel', [{ branchId: A.branchId }], 'Eski Kişi');
    await put(eski.membershipId, { pin: '6173' }).expect(200);
    await api(A).patch(`/members/${eski.membershipId}`).send({ status: 'DISABLED' }).expect(200);
    const yeni = await invite('Personel', [{ branchId: A.branchId }], 'Yeni Kişi');
    await put(yeni.membershipId, { pin: '6173' }).expect(200);
    await api(A).patch(`/members/${eski.membershipId}`).send({ status: 'ACTIVE' }).expect(200);
    for (const p of [eski, yeni]) await signIn(p.membershipId, '6173').expect(200);
    expect((await terminal(device).post('/pos/session/pin').send({ pin: '6173' }).expect(409)).body.code).toBe('POS_PIN_AMBIGUOUS');
  });

  it('aynı PIN aynı anda birkaç kişiye verilirse yalnız biri alır', async () => {
    const people = [];
    for (let i = 0; i < 4; i += 1) people.push(await addTillPerson(A, `Paralel ${i}`, { branchId: A.branchId }));
    const pair = await Promise.all(people.slice(0, 2).map((p) => put(p.membershipId, { pin: '8405' })));
    expect(pair.map((r) => r.status).sort()).toEqual([200, 409]);
    await yesterday();
    const all = await Promise.all(people.map((p) => put(p.membershipId, { pin: '9517' })));
    expect(all.map((r) => r.status).sort()).toEqual([200, 409, 409, 409]);
    const { rows } = await db.query('SELECT count(*)::int AS n FROM pos_staff_pins WHERE membership_id = ANY($1::uuid[])', [people.map((p) => p.membershipId)]);
    expect(rows[0].n).toBeLessThanOrEqual(2);
  });

  it('PIN’i sistem üretir: 6 hane, tek yanıtta döner, önbelleğe yazılmaz, hiçbir kayıtta yoktur', async () => {
    const res = await put(can.membershipId, { generate: true }).expect(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body).toEqual({ ok: true, pin: expect.stringMatching(/^\d{6}$/) });
    const { pin } = res.body;
    await signIn(can.membershipId, pin).expect(200);
    await signIn(can.membershipId, '7402').expect(401);
    expect(await row(can.membershipId)).toMatchObject({ temporary: true, pin_length: 6 });
    const logs = await audits('pos.pin_set', can.membershipId);
    expect(logs[logs.length - 1].meta).toEqual({ generated: true });
    expect(JSON.stringify(logs)).not.toContain(pin);
    for (const url of [`/pos/staff/${can.membershipId}/pin-status`, `/pos/staff?branchId=${A.branchId}`]) {
      expect(JSON.stringify((await api(A).get(url).expect(200)).body)).not.toContain(pin);
    }
  });

  it('üretilen PIN kolay tahmin edilen ya da şubede kullanılan PIN olamaz', async () => {
    await put(ali.membershipId, { pin: '482913' }).expect(200);
    sixDigits.push(123456, 482913, 38517);
    expect((await put(can.membershipId, { generate: true }).expect(200)).body.pin).toBe('038517');
    expect(sixDigits).toEqual([]);
    await put(ali.membershipId, { pin: '5829' }).expect(200);
  });

  it('PIN ve üretme birlikte ya da ikisi de boş gelirse 400 POS_PIN_INPUT', async () => {
    for (const body of [{}, { pin: '7402', generate: true }, { generate: false }, { pin: null }]) {
      const res = await put(can.membershipId, body).expect(400);
      expect(res.body).toMatchObject({ code: 'POS_PIN_INPUT', message: 'PIN yazın ya da sistemin üretmesini seçin.' });
    }
    expect((await put(can.membershipId, { pin: '7402', generate: false }).expect(200)).body).toEqual({ ok: true, pin: null });
    expect((await put(can.membershipId, { pin: '1234' }).expect(400)).body.code).toBe('POS_PIN_WEAK');
  });

  it('üçüncü çakışmadan sonra elle PIN kapanır, üretme sürer; sınır kişiye özeldir ve bir gün sonra kalkar', async () => {
    for (let i = 0; i < 3; i += 1) expect((await put(can.membershipId, { pin: '5829' })).body.code).toBe('POS_PIN_TAKEN');
    const limited = await put(can.membershipId, { pin: '6284' }).expect(429);
    expect(limited.body).toEqual({ statusCode: 429, code: 'POS_PIN_TRY_LIMIT', message: "Bugün elle PIN belirleyemezsiniz. PIN'i sistem üretsin." });
    const en = await put(can.membershipId, { pin: '6284' }).set('Accept-Language', 'en').expect(429);
    expect(en.body.message).toBe('You cannot set a PIN by hand today. Let the system generate it.');
    // Sınıra takılan istek yeni çakışma kaydı yazmaz; şubede kullanılan PIN sınırdan sonra ayırt edilemez.
    expect((await put(can.membershipId, { pin: '5829' })).body.code).toBe('POS_PIN_TRY_LIMIT');
    expect(await audits('pos.pin_taken', can.membershipId).then((r) => r.length)).toBe(4);
    await put(can.membershipId, { generate: true }).expect(200);
    await put(can.membershipId, { pin: '7402' }, mine).expect(200);
    await yesterday();
    await put(can.membershipId, { pin: '7402' }).expect(200);
  });

  it('paralel denemeler günlük sınırı aşamaz', async () => {
    const res = await Promise.all(Array.from({ length: 8 }, () => put(can.membershipId, { pin: '5829' })));
    expect(res.filter((r) => r.status === 409)).toHaveLength(3);
    expect(res.filter((r) => r.status === 429 && r.body.code === 'POS_PIN_TRY_LIMIT')).toHaveLength(5);
  });

  it('kendi PIN’i: aynı kurallar, üretme önermeyen iletiler; PIN artık geçici sayılmaz', async () => {
    const mineApi = (pin: string) => api(can).put('/pos/me/pin').send({ pin });
    expect(await row(can.membershipId)).toMatchObject({ temporary: true });
    for (let i = 0; i < 3; i += 1) {
      expect((await mineApi('5829').expect(409)).body).toMatchObject({ code: 'POS_PIN_TAKEN', message: 'Bu PIN kullanılamıyor. Başka bir PIN yazın.' });
    }
    expect((await mineApi('6284').expect(429)).body).toMatchObject({ code: 'POS_PIN_TRY_LIMIT', message: 'Bugün yeni PIN belirleyemezsiniz. Yöneticinizden PIN isteyin.' });
    await yesterday();
    expect((await mineApi('6284').expect(200)).body).toEqual({ ok: true });
    expect(await row(can.membershipId)).toMatchObject({ temporary: false });
    // Yönetici yeniden verince geçici olur; kendi PIN'ini aynı uçtan yazan yöneticininki olmaz.
    await put(can.membershipId, { pin: '7402' }).expect(200);
    expect(await row(can.membershipId)).toMatchObject({ temporary: true });
    await put(mine.membershipId, { pin: '8642' }, mine).expect(200);
    expect(await row(mine.membershipId)).toMatchObject({ temporary: false });
  });

  it('davetteki PIN: şubede kullanılıyorsa davet açılmaz; başka şubede açılır ve kabul edenin PIN’i geçicidir', async () => {
    const role = await roleId('Personel');
    const send = (posPin: string, branchId: string) => api(A).post('/invitations').send({ email: uniqueEmail('pin'), roleId: role, units: [{ branchId }], posPin });
    const waiting = async () => (await api(A).get('/invitations').expect(200)).body.length;
    const before = await waiting();
    expect((await send('5829', A.branchId).expect(409)).body.code).toBe('POS_PIN_TAKEN');
    expect(await waiting()).toBe(before);
    const logs = await audits('pos.pin_taken');
    expect(logs[logs.length - 1]).toMatchObject({ actor_user_id: A.userId, entity_type: 'Invitation', entity_id: null, meta: {} });
    // İşletmeye bağlı davet şubelerini de kapsar.
    const wide = await api(A).post('/invitations').send({ email: uniqueEmail('pin'), roleId: role, units: [{ businessId: A.businessId }], posPin: '5829' });
    expect(wide.body.code).toBe('POS_PIN_TAKEN');
    const inv = (await send('5829', kadikoy).expect(201)).body;
    const accepted = await request(app.getHttpServer()).post('/invitations/accept').send({ token: inv.token, fullName: 'Davetli Kasa', password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true });
    expect(accepted.status).toBe(200);
    expect(await row(accepted.body.membershipId)).toMatchObject({ temporary: true, set_by_name: 'Davette belirlendi' });
  });

  it.each(['panel', 'kasa'])('işten ayrılan %s personeli kasadan hemen düşer, PIN’i silinir; yeniden işe alınınca eski PIN çalışmaz', async (kind) => {
    const p = kind === 'panel' ? await invite('Personel', [{ branchId: A.branchId }], 'Ayrılan Panel') : await addTillPerson(A, 'Ayrılan Kasa', { branchId: A.branchId });
    await put(p.membershipId, { pin: '6058' }).expect(200);
    const token = await login(device, p.membershipId, '6058');
    await session(token).expect(200);
    const invitation = (await db.query(
      `INSERT INTO invitations (id, account_id, email, role_id, secret_hash, invited_by_id, expires_at, membership_id)
       VALUES (gen_random_uuid(), $1, $2, $3, 'x', $4, now() + interval '7 days', $5) RETURNING id`,
      [A.accountId, uniqueEmail('cevir'), await roleId('Personel'), A.userId, p.membershipId],
    )).rows[0].id;
    expect((await depart(p.membershipId).expect(200)).body.pinRemoved).toBe(true);
    expect((await session(token).expect(401)).body.code).toBe('POS_SESSION_REQUIRED');
    expect(await row(p.membershipId)).toBeUndefined();
    expect(await grants(p.membershipId)).toBe(0);
    expect((await db.query('SELECT revoked_at FROM invitations WHERE id = $1', [invitation])).rows[0].revoked_at).toBeTruthy();
    expect((await db.query('SELECT count(*)::int AS n FROM pos_staff_logins WHERE membership_id = $1', [p.membershipId])).rows[0].n).toBe(1);
    expect((await put(p.membershipId, { generate: true })).status).toBe(404);
    await api(A).post(`/personnel/people/${p.membershipId}/rehire`).send({}).expect(200);
    await signIn(p.membershipId, '6058').expect(401);
    await session(token).expect(401);
    const { pin } = (await put(p.membershipId, { generate: true }).expect(200)).body;
    await signIn(p.membershipId, pin).expect(200);
    expect((await depart(p.membershipId).expect(200)).body.pinRemoved).toBe(true);
  });

  it('PIN’i olmayanın ayrılışında pinRemoved false; PIN’i kalmış eski ayrılan yeniden işe alınınca PIN silinir', async () => {
    const p = await addTillPerson(A, 'Pinsiz Kişi', { branchId: A.branchId });
    expect((await depart(p.membershipId).expect(200)).body.pinRemoved).toBe(false);
    const stale = () => db.query("INSERT INTO pos_staff_pins (id, account_id, membership_id, pin_hash, updated_at) SELECT gen_random_uuid(), account_id, $1, pin_hash, now() FROM pos_staff_pins WHERE membership_id = $2", [p.membershipId, ali.membershipId]);
    await stale();
    await api(A).post(`/personnel/people/${p.membershipId}/rehire`).send({}).expect(200);
    expect(await row(p.membershipId)).toBeUndefined();
    await depart(p.membershipId).expect(200);
    await stale();
    const { version } = (await api(A).get(`/personnel/people/${p.membershipId}`).expect(200)).body.person;
    await api(A).patch(`/members/${p.membershipId}`).send({ status: 'ACTIVE', expectedVersion: version }).expect(200);
    expect(await row(p.membershipId)).toBeUndefined();
  });

  it('ayrılış ve PIN verme aynı anda gelirse ayrılanda PIN ya da oturum kalmaz', async () => {
    for (let i = 0; i < 4; i += 1) {
      const p = await addTillPerson(A, `Yarış ${i}`, { branchId: A.branchId });
      const { pin } = (await put(p.membershipId, { generate: true }).expect(200)).body;
      const res = await Promise.all([put(p.membershipId, { generate: true }), depart(p.membershipId), signIn(p.membershipId, pin), put(p.membershipId, { generate: true })]);
      expect(res[1].status).toBe(200);
      expect(res.every((r) => r.status < 500)).toBe(true);
      expect(await row(p.membershipId)).toBeUndefined();
      expect(await grants(p.membershipId)).toBe(0);
    }
  });

  it('pasif yapılan kişinin oturumu biter, PIN’i durur; yeniden etkin olunca eski oturum açılmaz, PIN çalışır', async () => {
    const p = await addTillPerson(A, 'Pasif Kişi', { branchId: A.branchId });
    await put(p.membershipId, { pin: '6058' }).expect(200);
    const token = await login(device, p.membershipId, '6058');
    await api(A).patch(`/members/${p.membershipId}`).send({ status: 'DISABLED' }).expect(200);
    expect(await grants(p.membershipId)).toBe(0);
    expect(await row(p.membershipId)).toBeTruthy();
    await signIn(p.membershipId, '6058').expect(401);
    await api(A).patch(`/members/${p.membershipId}`).send({ status: 'ACTIVE' }).expect(200);
    await session(token).expect(401);
    await signIn(p.membershipId, '6058').expect(200);
  });
});

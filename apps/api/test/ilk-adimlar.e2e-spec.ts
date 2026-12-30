/**
 * İlk adımlar ve kayıt: ilk satış gerçek kayıttan bulunur (deneme satışı sayılmaz) ve bir kez
 * kutlanır; çalışan yalnız "kurulum sürüyor" bilgisini alır; otomatik kayıt reddedilir;
 * bağlantı form açılmadan denetlenir.
 */
import { createHash, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { newFormToken } from '../src/auth/form-guard';
import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail, uniquePhone } from './helpers';

describe('ilk adımlar ve kayıt', () => {
  let app: INestApplication;
  let db: Client;
  const api = (p: { token: string; accountId: string }) => as(app, p.token, p.accountId);
  const http = () => request(app.getHttpServer());
  const insert = async (table: string, cols: Record<string, unknown>) => {
    const all = { id: randomUUID() as unknown, ...cols };
    await db.query(`INSERT INTO ${table} (${Object.keys(all).join(', ')}) VALUES (${Object.keys(all).map((_, i) => `$${i + 1}`).join(', ')})`, Object.values(all));
    return all.id as string;
  };
  async function invite(p: SignedUp): Promise<{ token: string }> {
    const roleId = (await db.query("SELECT id FROM roles WHERE account_id = $1 AND name = 'Personel'", [p.accountId])).rows[0].id;
    const inv = (await api(p).post('/invitations').send({ email: uniqueEmail('calisan'), roleId, units: [{ branchId: p.branchId }] }).expect(201)).body;
    const preview = (await http().post('/invitations/preview').send({ token: inv.token }).expect(200)).body;
    expect(preview.accountName).toBe('Süren Kafe');
    const done = await http().post('/invitations/accept').send({ token: inv.token, fullName: 'Can Er', password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true }).expect(200);
    return { token: done.body.accessToken };
  }
  let number = 0;
  const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString().replace('Z', '');
  const ticket = (p: SignedUp, closedAt: string, extra: object = {}) =>
    insert('pos_tickets', { account_id: p.accountId, business_id: p.businessId, branch_id: p.branchId, number: ++number, status: 'PAID', opened_by_name: 'Ece', closed_at: closedAt, total: 5_000, paid_total: 5_000, updated_at: new Date(), ...extra });
  const activation = async (p: SignedUp) => (await api(p).get('/onboarding').expect(200)).body.activation;

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  it('ilk satış iptal, iade ve deneme satışını saymaz; kutlama hesapta bir kez çıkar', async () => {
    const p = await signup(app, 'İlk Satış Kafe');
    expect(await activation(p)).toEqual({ printers: { total: 0, untested: 0 }, tables: { needed: true, total: 0 }, firstSale: null });
    const setup = await insert('pos_setups', { account_id: p.accountId, branch_id: p.branchId, created_at: ago(20), updated_at: ago(10) });
    await ticket(p, ago(12));
    await ticket(p, ago(9), { status: 'CANCELLED' });
    // Sihirbaz sürüyor: son kurulum işleminden sonraki bir gün içindeki satış da denemedir.
    expect((await activation(p)).firstSale).toBeNull();
    await db.query('UPDATE pos_setups SET steps = $2 WHERE id = $1', [setup, JSON.stringify({ TRIAL: { status: 'DONE', answer: {}, at: ago(8) + 'Z', by: null } })]);
    await ticket(p, ago(7), { refunded_total: 5_000 });
    expect((await activation(p)).firstSale).toBeNull();
    const first = ago(6);
    await ticket(p, ago(5));
    await ticket(p, first);
    const both = await Promise.all([activation(p), activation(p)]);
    for (const a of both) expect(a.firstSale).toEqual({ at: first + 'Z', isNew: true });
    // Süresi biten hesapta da pencere kapanabilir.
    await db.query("UPDATE accounts SET status = 'READ_ONLY' WHERE id = $1", [p.accountId]);
    expect((await api(p).post('/onboarding/first-sale/seen').expect(200)).body.activation.firstSale).toEqual({ at: first + 'Z', isNew: false });
    expect((await activation(p)).firstSale.isNew).toBe(false);
  });

  it('yarım kalan sihirbaz ilk satışı sonsuza kadar gizlemez; eski satış kutlanmaz', async () => {
    const [half, old] = [await signup(app, 'Yarım Kafe'), await signup(app, 'Eski Kafe')];
    await insert('pos_setups', { account_id: half.accountId, branch_id: half.branchId, created_at: ago(60), updated_at: ago(50) });
    await ticket(half, ago(40));
    await ticket(half, ago(20));
    expect((await activation(half)).firstSale.at.slice(0, 13)).toBe(ago(20).slice(0, 13));
    await ticket(old, ago(24 * 8));
    expect((await activation(old)).firstSale.isNew).toBe(false);
  });

  it('hiç çıktı vermemiş yazıcı denenmedi görünür', async () => {
    const p = await signup(app, 'Yazıcı Kafe');
    await api(p).put('/modules/POS').send({ enabled: true }).expect(200);
    const id = (await api(p).post('/pos/printers').send({ branchId: p.branchId, name: 'Fiş', connection: 'NETWORK', host: '192.168.1.50' }).expect(201)).body.id;
    const check = async () => (await api(p).get(`/pos/onboarding/${p.branchId}/readiness`).expect(200)).body.checks.find((c: { key: string }) => c.key === 'printers');
    expect(await check()).toMatchObject({ status: 'missing', detail: '1 yazıcı denenmedi. Deneme fişi yazdırın.' });
    expect((await activation(p)).printers).toEqual({ total: 1, untested: 1 });
    await db.query('UPDATE pos_printers SET last_printed_at = now() WHERE id = $1', [id]);
    expect(await check()).toMatchObject({ status: 'configured' });
    expect((await activation(p)).printers).toEqual({ total: 1, untested: 0 });
  });

  it('masalı satış kapalıysa masa istenmez; masa varsa rehberi de kalır', async () => {
    const p = await signup(app, 'Paketçi');
    await api(p).put('/modules/POS').send({ enabled: true }).expect(200);
    const read = async () => ({ tables: (await activation(p)).tables, tableSales: (await api(p).get('/me/access').expect(200)).body.tableSales });
    expect(await read()).toEqual({ tables: { needed: true, total: 0 }, tableSales: true });
    await insert('pos_settings', { account_id: p.accountId, business_id: p.businessId, settings: JSON.stringify({ tableSales: false }), updated_at: new Date() });
    expect(await read()).toEqual({ tables: { needed: false, total: 0 }, tableSales: false });
    const area = (await api(p).post('/pos/areas').send({ branchId: p.branchId, name: 'Salon' }).expect(201)).body;
    await insert('pos_tables', { account_id: p.accountId, branch_id: p.branchId, area_id: area.id, name: 'Masa 1', updated_at: new Date() });
    expect(await read()).toEqual({ tables: { needed: false, total: 1 }, tableSales: true });
    // İkinci işletme masalı çalışıyorsa hesapta masa rehberi yine gerekir.
    await db.query('DELETE FROM pos_tables WHERE account_id = $1', [p.accountId]);
    expect((await read()).tableSales).toBe(false);
    await insert('businesses', { account_id: p.accountId, name: 'Salonlu', updated_at: new Date() });
    expect((await read()).tableSales).toBe(true);
  });

  it('kurulum sürerken çalışan yalnız bu bilgiyi alır; bitince ya da satış başlayınca kalkar', async () => {
    const p = await signup(app, 'Süren Kafe');
    const worker = await invite(p);
    const flag = async (who: { token: string }) => (await api({ token: who.token, accountId: p.accountId }).get('/me/access').expect(200)).body.setupInProgress;
    expect([await flag(p), await flag(worker)]).toEqual([false, true]);
    await api({ token: worker.token, accountId: p.accountId }).get('/onboarding').expect(403);
    // Sihirbaz sürerken yapılan deneme satışı kurulumu bitmiş saymaz.
    const setup = await insert('pos_setups', { account_id: p.accountId, branch_id: p.branchId, created_at: ago(3), updated_at: ago(2) });
    await ticket(p, ago(1));
    expect(await flag(worker)).toBe(true);
    await db.query('DELETE FROM pos_setups WHERE id = $1', [setup]);
    expect(await flag(worker)).toBe(false);
    await db.query('DELETE FROM pos_tickets WHERE account_id = $1', [p.accountId]);
    expect(await flag(worker)).toBe(true);
    await api(p).post('/onboarding/dismiss').expect(200);
    expect(await flag(worker)).toBe(false);
  });

  it('otomatik doldurulan kayıt reddedilir ve iz bırakmaz; şehir ve ilçe işletmeye yazılır', async () => {
    const form = (extra: object) => ({ fullName: 'Yeni Sahip', email: uniqueEmail('yeni'), phone: uniquePhone(), password: 'parola-12345', businessName: 'Yeni Kafe', acceptTerms: true, acceptPrivacyNotice: true, ...extra });
    const { formToken } = (await http().get('/auth/signup/form').expect(200)).body;
    for (const bad of [form({ formToken }), form({ referralNote: 'http://ornek.test' }), form({ formToken: 'uydurma.imza' }), form({ referralNote: 'x'.repeat(5_000) }), form({ formToken: 5 })]) {
      const res = await http().post('/auth/signup').send(bad).expect(400);
      expect(res.body.message).toBe('Kayıt tamamlanamadı. Birkaç saniye bekleyip yeniden deneyin.');
      expect((await db.query('SELECT 1 FROM users WHERE email = $1', [(bad as { email?: string }).email])).rows).toEqual([]);
    }
    const ok = (await http().post('/auth/signup').send(form({ formToken: newFormToken(Date.now() - 5_000), city: ' Manisa ', district: 'Yunusemre' })).expect(201)).body;
    const row = async (id: string) => (await db.query('SELECT city, district FROM businesses WHERE id = $1', [id])).rows[0];
    expect(await row(ok.business.id)).toEqual({ city: 'Manisa', district: 'Yunusemre' });
    const old = (await http().post('/auth/signup').send(form({ city: '', formToken: null })).expect(201)).body;
    expect(await row(old.business.id)).toEqual({ city: null, district: null });
  });

  it('sıfırlama ve davet bağlantısı form açılmadan denetlenir; geçersizlerin yanıtı aynıdır', async () => {
    const p = await signup(app, 'Bağlantı Kafe');
    const secret = 'a'.repeat(43);
    const { user } = (await api(p).get('/me').expect(200)).body as { user?: { id: string } };
    const userId = user?.id ?? (await db.query("SELECT user_id FROM memberships WHERE account_id = $1", [p.accountId])).rows[0].user_id;
    const token = async (expires: string, used: string | null = null) =>
      (await insert('password_reset_tokens', { user_id: userId, secret_hash: createHash('sha256').update(secret).digest('hex'), expires_at: expires, used_at: used })) + '.' + secret;
    const check = async (t: string) => (await http().post('/auth/password/reset/check').send({ token: t }).expect(200)).body;
    const live = await token(ago(-1));
    expect(await check(live)).toEqual({ valid: true });
    for (const bad of [await token(ago(1)), await token(ago(-1), ago(1)), live.slice(0, -1) + 'b', randomUUID() + '.' + secret, 'bozuk']) expect(await check(bad)).toEqual({ valid: false });
    // Denetlemek bağlantıyı tüketmez.
    await http().post('/auth/password/reset').send({ token: live, password: 'yeni-parola-1' }).expect(200);
    expect(await check(live)).toEqual({ valid: false });
    await http().post('/invitations/preview').send({ token: 'bozuk' }).expect(404);
  });
});

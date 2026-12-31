/**
 * Kardo üstünlük turu (ai): müşterinin kendi yapay zekâ anahtarı.
 * Modül ve yetki kapısı; anahtar mühürlü saklanır ve geri dönmez (yalnız son
 * 4 karakter); ücretsiz sınama; yalnız sınanmış anahtar etkinleşir; etkin
 * anahtarla serbest soru kredi düşmeden sağlayıcıya gider, kullanım sayılır;
 * reddedilen anahtar sessizce platforma düşmez; kaldırma; hesaplar arası ayrım.
 * Gerçek sağlayıcıya gidilmez: taşıyıcı sahtedir.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import type { HttpRequest, HttpResponse } from '../src/ai/own-key/providers';
import { OwnKeysService } from '../src/ai/own-key/own-keys.service';
import { withChoice } from './asistan-secim-kit';
import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';

const KEY = 'sk-ant-api03-GIZLIANAHTARGIZLIANAHTAR9Z8Y';
const OPENAI_KEY = 'sk-proj-BASKAANAHTARBASKAANAHTAR1234';

describe('kendi yapay zekâ anahtarı', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let B: SignedUp;
  let staffToken: string;
  let keys: OwnKeysService;
  const calls: HttpRequest[] = [];
  let reply: (r: HttpRequest) => HttpResponse = () => ({ status: 200, json: {} });

  const api = (who: { token: string; accountId: string }) => as(app, who.token, who.accountId);

  beforeAll(async () => {
    delete process.env.AI_DRIVER;
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Anahtar Kafe');
    B = await signup(app, 'Başka Kafe');
    keys = app.get(OwnKeysService);
    keys.transport = withChoice(async (r) => {
      calls.push(r);
      return reply(r);
    });
    const roles = await api(A).get('/roles').expect(200);
    const role = roles.body.find((r: any) => r.name === 'Personel');
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('anahtar'), roleId: role.id, units: [{ branchId: A.branchId }] }).expect(201);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: 'Kasa Çalışanı', password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    staffToken = acc.body.accessToken;
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  it('modül kapalıyken uçlar kapalı; açılınca dört sağlayıcı yapılandırılmamış görünür', async () => {
    const off = await api(A).get('/ai/own-keys');
    expect(off.status).toBe(403);
    expect(off.body.code).toBe('MODULE_DISABLED');
    await api(A).put('/modules/AI').send({ enabled: true }).expect(200);
    await api(B).put('/modules/AI').send({ enabled: true }).expect(200);
    const list = await api(A).get('/ai/own-keys').expect(200);
    expect(list.body.providers.map((p: any) => p.provider)).toEqual(['claude', 'openai', 'xai', 'gemini']);
    expect(list.body.providers.every((p: any) => p.configured === false && p.statusLabel === 'Yapılandırılmadı')).toBe(true);
    expect(list.body.providers[0].defaultModel).toBe('claude-opus-5-6');
    expect(list.body.active).toBeNull();
  });

  it('yönetici olmayan anahtar uçlarına erişemez', async () => {
    const res = await as(app, staffToken, A.accountId).get('/ai/own-keys');
    expect(res.status).toBe(403);
  });

  it('biçimi yanlış anahtar ve model adı reddedilir', async () => {
    const wrong = await api(A).put('/ai/own-keys/claude').send({ apiKey: OPENAI_KEY, model: 'claude-opus-5-5' }).expect(400);
    expect(wrong.body.message).toContain('sk-ant-');
    await api(A).put('/ai/own-keys/claude').send({ apiKey: KEY, model: 'https://kotu.example/x' }).expect(400);
    await api(A).put('/ai/own-keys/claude').send({ model: 'claude-opus-5-5' }).expect(400);
    await api(A).put('/ai/own-keys/bilinmeyen').send({ apiKey: KEY, model: 'm' }).expect(404);
    expect(calls).toHaveLength(0);
  });

  it('kaydedilen anahtar mühürlenir, hemen sınanır, yalnız son 4 karakteri görünür', async () => {
    reply = (r) => ({ status: r.url.endsWith('/v1/models/claude-opus-5-5') ? 200 : 404, json: { id: 'claude-opus-5-5' } });
    const res = await api(A).put('/ai/own-keys/claude').send({ apiKey: KEY, model: 'claude-opus-5-5' }).expect(200);
    const claude = res.body.providers.find((p: any) => p.provider === 'claude');
    expect(claude).toMatchObject({ configured: true, hint: `••••${KEY.slice(-4)}`, model: 'claude-opus-5-5', status: 'OK', statusLabel: 'Çalışıyor', active: false });
    expect(JSON.stringify(res.body)).not.toContain(KEY);
    // Sınama ücretsiz model bilgisi isteğidir; anahtar adreste değil başlıktadır.
    expect(calls.at(-1)).toMatchObject({ method: 'GET', url: 'https://api.anthropic.com/v1/models/claude-opus-5-5' });
    expect(calls.at(-1)!.headers['x-api-key']).toBe(KEY);
    const rows = await db.query('SELECT sealed, hint FROM ai_own_keys WHERE account_id = $1', [A.accountId]);
    expect(rows.rows).toHaveLength(1);
    expect(rows.rows[0].sealed).toMatch(/^p1\./);
    expect(rows.rows[0].sealed).not.toContain(KEY);
    const logs = await db.query("SELECT meta::text AS meta FROM audit_logs WHERE account_id = $1 AND action LIKE 'ai.own_key%'", [A.accountId]);
    expect(logs.rows.length).toBeGreaterThanOrEqual(1);
    expect(logs.rows.map((r) => r.meta).join(' ')).not.toContain(KEY);
  });

  it('başka hesap bu anahtarı göremez (RLS)', async () => {
    const other = await api(B).get('/ai/own-keys').expect(200);
    expect(other.body.providers.every((p: any) => !p.configured)).toBe(true);
    await api(B).post('/ai/own-keys/claude/activate').expect(404);
  });

  it('sınanmamış ya da geçersiz anahtar etkinleşemez', async () => {
    reply = () => ({ status: 401, json: null });
    const saved = await api(A).put('/ai/own-keys/openai').send({ apiKey: OPENAI_KEY, model: 'gpt-5' }).expect(200);
    expect(saved.body.providers.find((p: any) => p.provider === 'openai')).toMatchObject({ status: 'INVALID_KEY', statusLabel: 'Anahtar reddedildi' });
    const bad = await api(A).post('/ai/own-keys/openai/activate').expect(409);
    expect(bad.body.message).toContain('Sına');
    const t = await api(A).post('/ai/own-keys/openai/test').expect(200);
    expect(t.body).toMatchObject({ ok: false, status: 'INVALID_KEY' });
    await api(A).delete('/ai/own-keys/openai').expect(200);
  });

  it('etkin anahtarla serbest soru sağlayıcıya gider, kredi düşmez, kullanım sayılır', async () => {
    const before = (await api(A).get('/ai').expect(200)).body;
    expect(before.ownKey).toBeNull();
    const act = await api(A).post('/ai/own-keys/claude/activate').expect(200);
    expect(act.body.active).toMatchObject({ provider: 'claude', model: 'claude-opus-5-5' });
    const ov = (await api(A).get('/ai').expect(200)).body;
    expect(ov.providerAvailable).toBe(true);
    expect(ov.features.freeText).toBe(true);
    expect(ov.ownKey).toMatchObject({ provider: 'claude', model: 'claude-opus-5-5', status: 'OK' });
    expect(ov.models).toHaveLength(1);
    expect(ov.models[0]).toMatchObject({ key: 'claude-opus-5-5', creditMultiplier: 0 });

    reply = () => ({ status: 200, json: { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Kendi anahtarınızla yanıt.' }], usage: { input_tokens: 120, output_tokens: 8 } } });
    const ask = await api(A).post('/ai/ask').send({ text: 'Bana iki dizelik kısa bir şiir yaz' }).expect(200);
    expect(ask.body.credits).toBe(0);
    expect(ask.body.balance.balance).toBe(before.balance.balance);
    const answer = ask.body.messages.find((m: any) => m.role === 'ASSISTANT');
    expect(answer).toMatchObject({ content: 'Kendi anahtarınızla yanıt.', model: 'claude-opus-5-5', credits: 0 });
    const post = calls.at(-1)!;
    expect(post).toMatchObject({ method: 'POST', url: 'https://api.anthropic.com/v1/messages' });
    expect((post.body as any).model).toBe('claude-opus-5-5');

    const list = (await api(A).get('/ai/own-keys').expect(200)).body;
    // Serbest soru iki istektir: rapor seçimi ve yanıt.
    expect(list.providers[0]).toMatchObject({ requestCount: 2, inputUnits: 120, outputUnits: 8, errorCount: 0 });
    expect(list.providers[0].lastUsedAt).toBeTruthy();
  });

  it('sağlayıcı anahtarı reddederse istek açık hatayla durur, platforma düşmez, durum işaretlenir', async () => {
    reply = () => ({ status: 401, json: null });
    const res = await api(A).post('/ai/ask').send({ text: 'Kapı tabelası için bir slogan öner' }).expect(502);
    expect(res.body.code).toBe('AI_OWN_KEY_INVALID_KEY');
    expect(res.body.message).toContain('Claude (Anthropic)');
    const list = (await api(A).get('/ai/own-keys').expect(200)).body;
    expect(list.providers[0]).toMatchObject({ status: 'INVALID_KEY', errorCount: 1, active: true });
    expect(list.providers[0].lastError).toMatchObject({ code: 'INVALID_KEY' });
    // Hazır sorular sağlayıcı istemez: çalışmayı sürdürür.
    const overview = (await api(A).get('/ai').expect(200)).body;
    const preset = overview.presets[0];
    await api(A).post('/ai/ask').send({ text: preset.question, tool: preset.key }).expect(200);
  });

  it('kayıtlı anahtar yenisiyle değiştirilir: eskisi kalmaz, istek yeni anahtarla gider', async () => {
    const NEW_KEY = 'sk-ant-api03-YENIANAHTARYENIANAHTARYENI4K7M';
    reply = () => ({ status: 200, json: { id: 'claude-opus-5-5' } });
    const sealed = async () => (await db.query('SELECT sealed FROM ai_own_keys WHERE account_id = $1', [A.accountId])).rows.map((r) => r.sealed);
    const [old] = await sealed();
    const saved = await api(A).put('/ai/own-keys/claude').send({ apiKey: NEW_KEY, model: 'claude-opus-5-5' }).expect(200);
    expect(saved.body.providers[0]).toMatchObject({ hint: `••••${NEW_KEY.slice(-4)}`, status: 'OK', active: true });
    const now = await sealed();
    expect(now).toHaveLength(1);
    expect(now[0]).not.toBe(old);
    reply = () => ({ status: 200, json: { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Yeni anahtarla yanıt.' }], usage: { input_tokens: 10, output_tokens: 2 } } });
    await api(A).post('/ai/ask').send({ text: 'Menü için kısa bir başlık öner' }).expect(200);
    expect(calls.at(-1)!.headers['x-api-key']).toBe(NEW_KEY);
  });

  it('model listesi sağlayıcıdan gelir; bırakma ve kaldırma', async () => {
    reply = () => ({ status: 200, json: { data: [{ id: 'claude-sonnet-5-5' }, { id: 'claude-opus-5-5' }] } });
    const models = await api(A).get('/ai/own-keys/claude/models').expect(200);
    expect(models.body.models).toEqual(['claude-opus-5-5', 'claude-sonnet-5-5']);

    const off = await api(A).post('/ai/own-keys/deactivate').expect(200);
    expect(off.body.active).toBeNull();
    expect((await api(A).get('/ai').expect(200)).body.ownKey).toBeNull();

    await api(A).delete('/ai/own-keys/claude').expect(200);
    const rows = await db.query('SELECT count(*)::int AS n FROM ai_own_keys WHERE account_id = $1', [A.accountId]);
    expect(rows.rows[0].n).toBe(0);
    await api(A).delete('/ai/own-keys/claude').expect(404);
  });
});

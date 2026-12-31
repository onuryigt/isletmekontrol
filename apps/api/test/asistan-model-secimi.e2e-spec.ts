/**
 * Kendi anahtarda sohbet modelleri ve model karşılaştırması. Gerçek istemci
 * sahte taşıyıcıyla çalışır; sağlayıcıya gidilmez.
 */
import type { INestApplication } from '@nestjs/common';
import { Client } from 'pg';

import { OwnKeysService } from '../src/ai/own-key/own-keys.service';
import { modelClosing, modelPrice } from '../src/ai/own-key/model-facts';
import { OWN_KEY_PROVIDERS, PROVIDER_INFO, type HttpRequest } from '../src/ai/own-key/providers';
import { AccessService } from '../src/access/access.service';
import { AiInvoiceReader } from '../src/finance/e-belge/ai-invoice-reader';
import { AiService } from '../src/ai/ai.service';
import { AI_PROVIDER } from '../src/ai/provider';
import { as, createTestApp, signup, type SignedUp, testEnv } from './helpers';

const KEY = 'sk-ant-api03-SOHBETMODELLERIDENEME1234';
const OPUS = 'claude-opus-5-6', HAIKU = 'claude-haiku-5-5', SONNET = 'claude-sonnet-5-6', FABLE = 'claude-fable-5-2';

describe('kendi anahtarda model seçimi', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let B: SignedUp;
  let calls: HttpRequest[] = [];
  /** Bu modele giden istek bu durumla döner. */
  let fail: Record<string, number> = {};
  const api = (who = A) => as(app, who.token, who.accountId);
  const put = (add: unknown, remove?: unknown) => api().put('/ai/own-keys/claude/chat-models').send({ add, remove });
  const claude = (body: any) => body.providers.find((p: any) => p.provider === 'claude');
  const ask = async (body: object) => (await api().post('/ai/ask').send({ text: 'Havalar nasıl olacak?', ...body })).body.messages.find((m: any) => m.role === 'ASSISTANT');
  const asked = () => calls.filter((c) => c.method === 'POST').map((c) => (c.body as any).model);

  beforeAll(async () => {
    delete process.env.AI_DRIVER;
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    app.get(OwnKeysService).transport = async (r) => {
      calls.push(r);
      const model = r.method === 'GET' ? r.url.split('/').at(-1)! : (r.body as any).model;
      if (fail[model]) return { status: fail[model]!, json: null };
      if (r.url.includes('openai.com') && r.method === 'POST') return { status: 200, json: { status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: 'Merhaba' }] }], usage: { input_tokens: 10, output_tokens: 5 } } };
      return { status: 200, json: r.method === 'GET' ? { id: model } : { stop_reason: 'end_turn', content: [{ type: 'text', text: '{"documentNo":"A1","lines":[{"productName":"Un","quantity":1,"unitPrice":100,"vatRate":1}]}' }], usage: { input_tokens: 100, output_tokens: 50 } } };
    };
    A = await signup(app, 'Model Kafe');
    B = await signup(app, 'Öteki Kafe');
    for (const who of [A, B]) await api(who).put('/modules/AI').send({ enabled: true }).expect(200);
  });
  beforeEach(() => { calls = []; fail = {}; });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  it('yönetici sohbete model ekler: yalnız anahtarın açtığı model girer, kişi seçtiğiyle yanıt alır', async () => {
    await put([HAIKU]).expect(404);
    await api().put('/ai/own-keys/claude').send({ apiKey: KEY, model: OPUS, activate: true }).expect(200);
    expect((await api().get('/ai').expect(200)).body.models.map((m: any) => m.key)).toEqual([OPUS]);

    fail = { 'claude-yok': 404 };
    expect((await put([HAIKU, 'claude-yok']).expect(400)).body.message).toContain('claude-yok');
    // Eklenemeyen model çalışan anahtarı bozmaz, listeye de girmez.
    expect(claude((await api().get('/ai/own-keys')).body)).toMatchObject({ status: 'OK', active: true, chatModels: [] });
    await put(['https://kotu.example/x']).expect(400);
    await put(Array.from({ length: 9 }, (_, i) => `claude-${i}`)).expect(400);
    await put('claude').expect(400);

    calls = [];
    expect(claude((await put([HAIKU, HAIKU, SONNET]).expect(200)).body).chatModels).toEqual([HAIKU, SONNET]);
    expect(calls.map((c) => c.method)).toEqual(['GET', 'GET']);
    calls = [];
    await put([HAIKU], [SONNET]).expect(200);
    expect(calls).toHaveLength(0);

    const o = (await api().get('/ai').expect(200)).body;
    expect(o.autoModel).toBe(OPUS);
    expect(o.models.map((m: any) => [m.key, m.label, m.recommended])).toEqual([[OPUS, 'Claude Opus 5.6', true], [HAIKU, 'Claude Haiku 5.5', false]]);
    expect(o.models[1].efforts).toContain('off');

    expect((await ask({ model: HAIKU })).model).toBe(HAIKU);
    expect((await ask({})).model).toBe(OPUS);
    // Listede olmayan model sayılmaz: asistanın modeli yanıtlar.
    expect((await ask({ model: SONNET })).model).toBe(OPUS);
    // Serbest soru iki istektir: önce okunacak rapor seçilir, sonra yanıt yazılır; ikisi de aynı modele gider.
    expect(asked()).toEqual([HAIKU, HAIKU, OPUS, OPUS, OPUS, OPUS]);
  });

  it('seçilen model o an yanıt vermezse asistanın modeli yanıtlar', async () => {
    fail = { [HAIKU]: 500 };
    expect((await ask({ model: HAIKU })).model).toBe(OPUS);
    expect(asked().at(0)).toBe(HAIKU);
  });

  it('asistana ayrı model seçiliyse sohbette ilk sıradadır ve "Otomatik" onu kullanır', async () => {
    await api().put('/ai/own-keys/claude').send({ model: OPUS, taskModels: { ASSISTANT: SONNET } }).expect(200);
    const o = (await api().get('/ai').expect(200)).body;
    expect(o.autoModel).toBe(SONNET);
    expect(o.models.map((m: any) => m.key)).toEqual([SONNET, HAIKU]);
    calls = [];
    expect((await ask({})).model).toBe(SONNET);
    await api().put('/ai/own-keys/claude').send({ model: OPUS, taskModels: {} }).expect(200);
  });

  it('eski sayfası açık ikinci yönetici birincinin seçimini geri almaz', async () => {
    const both = await Promise.all([put([SONNET]), put([FABLE])]);
    expect(both.map((r) => r.status)).toEqual([200, 200]);
    expect(claude((await api().get('/ai/own-keys')).body).chatModels.sort()).toEqual([FABLE, HAIKU, SONNET].sort());
    expect(claude((await put(undefined, [SONNET, FABLE]).expect(200)).body).chatModels).toEqual([HAIKU]);
  });

  it('iki sağlayıcının modeli birlikte seçilir; istek ve kullanım kendi anahtarına yazılır', async () => {
    const GPT = PROVIDER_INFO.openai.suggestions[0]!.id;
    const chat = (add?: string[], remove?: string[]) => api().put('/ai/own-keys/openai/chat-models').send({ add, remove });
    const openai = async () => (await api().get('/ai/own-keys').expect(200)).body.providers.find((p: any) => p.provider === 'openai');
    const claudeOnly = (await api().get('/ai').expect(200)).body.models.map((m: any) => m.key);
    await api().put('/ai/own-keys/openai').send({ apiKey: 'sk-proj-IKINCISAGLAYICIDENEME1234', model: GPT }).expect(200);
    // Kaydetmek yetmez: yönetici sohbete eklemeden model görünmez ve istenirse ana model yanıtlar.
    expect((await api().get('/ai').expect(200)).body.models.map((m: any) => m.key)).toEqual(claudeOnly);
    expect((await ask({ model: GPT })).model).toBe(OPUS);

    await chat([GPT]).expect(200);
    const o = (await api().get('/ai').expect(200)).body;
    expect(o.models.map((m: any) => m.key)).toEqual([...claudeOnly, GPT]);
    expect(o.models.at(-1)).toMatchObject({ provider: 'openai', recommended: false });
    expect(o.models.at(-1).providerLabel).toContain(PROVIDER_INFO.openai.label);
    expect(o.autoModel).toBe(OPUS);

    calls = [];
    const [c0, o0] = [claude((await api().get('/ai/own-keys')).body).requestCount, (await openai()).requestCount];
    const reply = await ask({ model: GPT });
    expect(reply.model).toBe(GPT);
    expect(new URL(calls.find((c) => c.method === 'POST')!.url).host).toBe('api.openai.com');
    expect((await openai()).requestCount).toBe(o0 + 2);
    expect(claude((await api().get('/ai/own-keys')).body).requestCount).toBe(c0);
    expect((await db.query(`SELECT provider FROM ai_messages WHERE account_id = $1 AND model = $2`, [A.accountId, GPT])).rows).toEqual([{ provider: 'openai' }]);

    // PDF okumayan sağlayıcı seçiliyse PDF'li soruyu ana anahtarın modeli, fotoğraflıyı seçilen model yanıtlar.
    const GROK = PROVIDER_INFO.xai.suggestions[0]!.id;
    await api().put('/ai/own-keys/xai').send({ apiKey: 'xai-UCUNCUSAGLAYICIDENEME12345', model: GROK }).expect(200);
    await api().put('/ai/own-keys/xai/chat-models').send({ add: [GROK] }).expect(200);
    const file = async (mimeType: string) => (await api().post('/ai/runs/file/quote').send({ text: 'Toplam ne?', model: GROK, mimeType, size: 1000 }).expect(200)).body;
    expect(await file('application/pdf')).toMatchObject({ ownKey: true, maxCredits: 0, model: { key: OPUS } });
    expect(await file('image/jpeg')).toMatchObject({ ownKey: true, model: { key: GROK } });
    // Ana anahtar PDF okumuyorsa dosya yalnız okuyan model seçiliyken eklenir.
    await api().post('/ai/own-keys/xai/activate').send({}).expect(200);
    const mixed = (await api().get('/ai').expect(200)).body;
    expect(mixed.fileQuestions.types).toContain('application/pdf');
    expect(Object.fromEntries(mixed.models.map((m: any) => [m.provider, m.readsPdf]))).toEqual({ xai: false, claude: true, openai: true });
    const reader = mixed.models.find((m: any) => m.provider === 'claude').key;
    expect((await api().post('/ai/runs/file/quote').send({ text: 'Toplam ne?', model: reader, mimeType: 'application/pdf', size: 1000 }).expect(200)).body.model.key).toBe(reader);
    await api().post('/ai/own-keys/claude/activate').send({}).expect(200);
    await api().delete('/ai/own-keys/xai').expect(200);

    // Öteki sağlayıcının tavanı dolunca yalnız onun modelleri durur; bildirim de bunu yazar.
    await api().put('/ai/own-keys/openai/cap').send({ monthlyCapUsd: 0.01, inputPricePerMillionUsd: 4, outputPricePerMillionUsd: 20 }).expect(200);
    await ask({ model: GPT });
    await db.query(`UPDATE ai_own_keys SET spend_micros = 9999 WHERE account_id = $1 AND provider = 'openai'`, [A.accountId]);
    await ask({ model: GPT });
    const [note] = (await db.query(`SELECT body FROM notifications WHERE account_id = $1 AND kind = 'AI_OWN_KEY_CAP_REACHED'`, [A.accountId])).rows;
    expect(note.body).toContain('ana anahtarınızın modelleri çalışmaya devam eder');
    expect(note.body).not.toContain('belge okuma durdu');
    await api().post('/ai/ask').send({ text: 'Havalar nasıl olacak?', model: GPT }).expect(429);
    expect((await ask({})).model).toBe(OPUS);
    await api().put('/ai/own-keys/openai/cap').send({ monthlyCapUsd: null }).expect(200);

    // Yanıt vermezse ana anahtar yanıtlar; yanıtın sağlayıcısı doğru yazılır ve model listede kalır.
    fail = { [GPT]: 500 };
    expect((await ask({ model: GPT })).model).toBe(OPUS);
    expect((await db.query(`SELECT provider FROM ai_messages WHERE account_id = $1 AND role = 'ASSISTANT' AND model IS NOT NULL ORDER BY created_at DESC LIMIT 1`, [A.accountId])).rows).toEqual([{ provider: 'claude' }]);
    expect((await api().get('/ai')).body.models.map((m: any) => m.key)).toContain(GPT);
    // Anahtar reddedilirse açık hata yazar, model listeden kalkar.
    fail = { [GPT]: 401 };
    await api().post('/ai/ask').send({ text: 'Havalar nasıl olacak?', model: GPT }).expect(502);
    expect((await api().get('/ai')).body.models.map((m: any) => m.key)).toEqual(claudeOnly);
    fail = {};
    await api().post('/ai/own-keys/openai/test').send({}).expect(200);
    expect((await api().get('/ai')).body.models.map((m: any) => m.key)).toContain(GPT);

    // Ana anahtar bırakılınca öteki anahtar kendiliğinden kullanılmaz.
    await api().post('/ai/own-keys/deactivate').send({}).expect(200);
    expect((await api().get('/ai')).body.models.map((m: any) => m.key)).not.toContain(GPT);
    await api().post('/ai/own-keys/claude/activate').send({}).expect(200);
    await api().delete('/ai/own-keys/openai').expect(200);
    expect((await api().get('/ai')).body.models.map((m: any) => m.key)).toEqual(claudeOnly);
  });

  it('karşılaştırma bu işletmede ölçülen ortancayı, liste fiyatını ve kapanan modeli verir; başka işletmenin süresi girmez', async () => {
    const conv = (await db.query('SELECT conversation_id, id FROM ai_messages WHERE account_id = $1 LIMIT 1', [A.accountId])).rows[0].conversation_id;
    await db.query("UPDATE ai_messages SET duration_ms = 1000 WHERE account_id = $1 AND model = $2", [A.accountId, HAIKU]);
    for (const [ms, days] of [[2000, 1], [60_000, 2], [9, 120]]) {
      await db.query("INSERT INTO ai_messages (id, account_id, conversation_id, role, content, provider, model, duration_ms, created_at) VALUES (gen_random_uuid(), $1, $2, 'ASSISTANT', 'x', 'claude', $3, $4, now() - make_interval(days => $5))", [A.accountId, conv, HAIKU, ms, days]);
    }
    const c = (await api().get('/ai/own-keys/comparison').expect(200)).body;
    const list = claude(c).models;
    const haiku = list.find((m: any) => m.id === HAIKU);
    // 120 gün önceki yanıt sayılmaz; 1, 2 ve 60 saniyenin ortancası 2 saniyedir.
    expect(haiku.chat).toEqual({ medianMs: 2000, count: 3 });
    expect(haiku.price).toEqual({ inputUsd: 0.1, outputUsd: 0.5, over: { units: 100_000, inputUsd: 0.5, outputUsd: 2.5 } });
    expect(list.find((m: any) => m.id === 'claude-fable-5-2')).toMatchObject({ chat: null, invoice: null, closing: null });
    expect(c).toMatchObject({ days: 90, pricesReadOn: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) });
    expect(claude((await api(B).get('/ai/own-keys/comparison').expect(200)).body).models.every((m: any) => m.chat === null)).toBe(true);
  });

  it('fatura okuma süresi taslakla saklanır', async () => {
    const [user] = (await db.query('SELECT user_id FROM memberships WHERE account_id = $1 LIMIT 1', [A.accountId])).rows;
    const loaded = await app.get(AccessService).load(user.user_id, A.accountId);
    if (!loaded.ok) throw new Error('yetki okunamadı');
    const draft = await new AiInvoiceReader(app.get(AiService), app.get(AI_PROVIDER)).read({ access: loaded.access, fileName: 'f.png', mimeType: 'image/png', bytes: Buffer.from('x') } as any);
    expect(draft).toMatchObject({ readerProvider: 'claude', readerModel: OPUS, readerMs: expect.any(Number) });
    const business = (await db.query('SELECT id FROM businesses WHERE account_id = $1 LIMIT 1', [A.accountId])).rows[0].id;
    const batch = (await db.query("INSERT INTO invoice_read_batches (id, account_id, business_id, name, created_by_name, updated_at) VALUES (gen_random_uuid(), $1, $2, 'P', 'K', now()) RETURNING id", [A.accountId, business])).rows[0].id;
    await db.query("INSERT INTO invoice_read_items (id, account_id, batch_id, business_id, position, file_name, mime_type, size_bytes, file_hash, xml, status, draft, read_at, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, 0, 'f.png', 'image/png', 1, 'h', 'x', 'READ', $4, now(), now())", [A.accountId, batch, business, JSON.stringify({ ...draft, readerMs: 4200 })]);
    const c = (await api().get('/ai/own-keys/comparison').expect(200)).body;
    expect(claude(c).models.find((m: any) => m.id === OPUS).invoice).toEqual({ medianMs: 4200, count: 1 });
  });

  it('önerilen her modelin fiyatı vardır ve hiçbiri kapanmış değildir; kapanan model yenisini söyler', () => {
    const now = new Date('2027-01-15T00:00:00Z');
    for (const p of OWN_KEY_PROVIDERS) for (const s of PROVIDER_INFO[p].suggestions) {
      expect([s.id, modelPrice(p, s.id)]).toEqual([s.id, expect.any(Object)]);
      expect(modelClosing(p, s.id, now)).toBeNull();
    }
    expect(modelClosing('openai', 'gpt-5-2025-08-07', now)).toMatchObject({ closed: true, replacement: 'gpt-6.2-sol' });
    expect(modelClosing('openai', 'gpt-5.1', now)).toMatchObject({ closed: false, on: '2027-04-01' });
    expect(modelPrice('openai', 'bilinmeyen')).toBeNull();
  });

  it('harcama tavanı yanıtlayan modelin fiyatıyla sayılır; fiyatı bilinmeyen model tavan varken eklenmez', async () => {
    const cap = (body: object) => api().put('/ai/own-keys/claude/cap').send(body);
    const spent = async () => Number((await db.query('SELECT spend_micros FROM ai_own_keys WHERE account_id = $1', [A.accountId])).rows[0].spend_micros);
    await api().put('/ai/own-keys/claude').send({ model: HAIKU, taskModels: {} }).expect(200);
    await cap({ monthlyCapUsd: 20, inputPricePerMillionUsd: 0.1, outputPricePerMillionUsd: 0.5 }).expect(200);
    await put([FABLE], [HAIKU]).expect(200);
    const start = await spent();
    // Soru başına iki istek (rapor seçimi ve yanıt), her biri 100 girdi, 50 çıktı birimi: Haiku 2 x 35, Fable 2 x 2.800 mikro dolar.
    await ask({ model: HAIKU });
    expect((await spent()) - start).toBe(2 * 35);
    await ask({ model: FABLE });
    expect((await spent()) - start).toBe(2 * (35 + 2800));

    expect((await put(['claude-yeni-model']).expect(400)).body.message).toContain('claude-yeni-model modelinin liste fiyatı bilinmiyor');
    await api().put('/ai/own-keys/claude').send({ model: HAIKU, taskModels: { INVOICE_READ: 'claude-yeni-model' } }).expect(400);
    // Ana model değişince tavan yeni modelin fiyatıyla sürer.
    const moved = await api().put('/ai/own-keys/claude').send({ model: OPUS, taskModels: {} }).expect(200);
    expect(claude(moved.body).cap).toMatchObject({ monthlyCapUsd: 20, inputPricePerMillionUsd: 4, outputPricePerMillionUsd: 20 });
    // Tavan yokken fiyatı bilinmeyen model eklenir; o durumda tavan konamaz.
    await cap({ monthlyCapUsd: null }).expect(200);
    await put(['claude-yeni-model'], [FABLE]).expect(200);
    expect((await cap({ monthlyCapUsd: 20, inputPricePerMillionUsd: 4, outputPricePerMillionUsd: 20 }).expect(400)).body.message).toContain('claude-yeni-model');
    await put([HAIKU], ['claude-yeni-model']).expect(200);
  });
});

/**
 * Asistan yanıtının ayrıntısı: seçilen derinlik sohbette kalır, yanıt
 * sağlayıcısını, birimini, derinliğini ve süresini taşır, okunan raporlar
 * süresi ve sonucuyla listelenir, kredi hareketi yalnız kişinin kendi
 * sohbetini gösterir. Sahte taşıyıcıyla çalışır; gerçek sağlayıcıya gidilmez.
 */
import { randomUUID } from 'node:crypto';

import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import type { HttpRequest, HttpResponse } from '../src/ai/own-key/providers';
import { AI_PROVIDER, PlatformAiProvider } from '../src/ai/provider';
import { AiToolsService } from '../src/ai/tools';
import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';

const reply = (text: string, input = 40, output = 10): HttpResponse => ({
  status: 200,
  json: { stop_reason: 'end_turn', content: [{ type: 'text', text }], usage: { input_tokens: input, output_tokens: output } },
});

describe('asistan yanıtının ayrıntısı', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let B: SignedUp;
  let mgr: { token: string; accountId: string };
  const calls: HttpRequest[] = [];
  let answer: (r: HttpRequest) => HttpResponse | Promise<HttpResponse> = () => reply('Tamam.');

  const api = (who: { token: string; accountId: string } = A) => as(app, who.token, who.accountId);
  const ask = async (body: Record<string, unknown>, who: { token: string; accountId: string } = A) => (await api(who).post('/ai/ask').send(body).expect(200)).body;

  beforeAll(async () => {
    const env = { AI_DRIVER: 'claude', AI_API_KEY: 'sk-ant-api03-PLATFORMTESTANAHTARI9876', AI_MODELS: 'claude-opus-5-5,claude-3-5-haiku-latest' };
    const before = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]]));
    Object.assign(process.env, env);
    try {
      app = await createTestApp();
    } finally {
      for (const [k, v] of Object.entries(before)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
    app.get<PlatformAiProvider>(AI_PROVIDER).transport = async (r) => (calls.push(r), answer(r));
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Ayrıntı Kafe');
    B = await signup(app, 'Komşu Kafe');
    for (const who of [A, B]) await api(who).put('/modules/AI').send({ enabled: true }).expect(200);
    const role = (await api().get('/roles').expect(200)).body.find((r: { name: string }) => r.name === 'Şube Müdürü');
    const inv = await api().post('/invitations').send({ email: uniqueEmail('ayrinti'), roleId: role.id, units: [{ branchId: A.branchId }] }).expect(201);
    const joined = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: 'Müdür Kişi', password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    mgr = { token: joined.body.accessToken, accountId: A.accountId };
  });
  beforeEach(() => {
    answer = () => reply('Tamam.');
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  it('uzun sohbet son iletileriyle açılır: pencere soruyla başlar, kalan sayı ve birim bildirilir', async () => {
    const first = await ask({ text: 'Birinci soru?' });
    const id = first.conversation.id;
    for (const text of ['İkinci soru?', 'Üçüncü soru?']) await ask({ text, conversationId: id });
    const read = async (query = '') => (await api().get(`/ai/conversations/${id}${query}`).expect(200)).body;
    const all = await read();
    expect(all.messages).toHaveLength(6);
    expect(all).not.toHaveProperty('older');
    const two = await read('?last=2');
    expect(two.messages).toEqual(all.messages.slice(4));
    // Her soru iki istektir (rapor seçimi ve yanıt); birimleri yanıtta toplanır.
    expect(two.older).toEqual({ count: 4, inputTokens: 2 * 80, outputTokens: 2 * 20 });
    // Üçüncü ileti sorusuz bir yanıt olurdu; önceki parçaya bırakılır.
    expect((await read('?last=3')).messages).toEqual(two.messages);
    expect(await read('?last=6')).toMatchObject({ messages: all.messages, older: { count: 0, inputTokens: 0, outputTokens: 0 } });
    expect((await read('?last=40')).older.count).toBe(0);
    await api().get(`/ai/conversations/${id}?last=0`).expect(400);
    await api(mgr).get(`/ai/conversations/${id}?last=2`).expect(404);
  });

  it('bağlam sınırı kendi koduyla döner, kredi düşmez', async () => {
    const before = (await api().get('/ai').expect(200)).body.balance.balance;
    answer = () => ({ status: 400, json: null, contextLimit: true });
    const r = await api().post('/ai/ask').send({ text: 'Çok uzun soru' }).expect(502);
    expect(r.body).toMatchObject({ code: 'AI_PROVIDER_CONTEXT_LIMIT', message: expect.stringContaining('Yeni sohbet açın') });
    expect((await api().get('/ai').expect(200)).body.balance).toMatchObject({ balance: before, reserved: 0 });
  });

  it('model listesi desteklenen derinlikleri verir; seçilen derinlik sohbette saklanır', async () => {
    const models = (await api().get('/ai').expect(200)).body.models;
    expect(models.map((m: any) => [m.key, m.thinkingLevels])).toEqual([
      ['claude-opus-5-5', ['low', 'medium', 'high', 'xhigh', 'max']],
      ['claude-3-5-haiku-latest', []],
    ]);
    const { conversation } = await ask({ text: 'Derin düşün', effort: 'high' });
    const path = `/ai/conversations/${conversation.id}`;
    const saved = async () => (await api().get(path).expect(200)).body.effort;
    expect(await saved()).toBe('high');
    expect((await api().get('/ai/conversations').expect(200)).body.items.find((c: any) => c.id === conversation.id).effort).toBe('high');
    expect((await api().patch(path).send({ effort: 'low' }).expect(200)).body.effort).toBe('low');
    expect(await saved()).toBe('low');
    await api().patch(path).send({ effort: 'çok' }).expect(400);
    await api(mgr).patch(path).send({ effort: 'high' }).expect(404);
    await api(B).patch(path).send({ effort: 'high' }).expect(404);
    expect(await saved()).toBe('low');
    // Hazır soru derinlik kullanmaz; saklanan seçim değişmez.
    await ask({ text: 'Onay bekleyen neler var?', tool: 'pending_approvals', conversationId: conversation.id });
    expect(await saved()).toBe('low');
  });

  it('yanıt sağlayıcı, birim, derinlik ve süreyle döner; eski kayıtta alanlar null olur', async () => {
    const empty = { provider: null, inputTokens: null, outputTokens: null, effort: null, durationMs: null };
    answer = async () => {
      await new Promise((ok) => setTimeout(ok, 40));
      return reply('Yanıt.', 1234, 56);
    };
    const r = await ask({ text: 'Kısa yanıt ver', effort: 'low' });
    const [question, given] = r.messages;
    expect(given).toMatchObject({ provider: 'claude', inputTokens: 2 * 1234, outputTokens: 2 * 56, effort: 'low' });
    expect(given.durationMs).toBeGreaterThanOrEqual(39);
    expect(question).toMatchObject(empty);
    const read = async () => (await api().get(`/ai/conversations/${r.conversation.id}`).expect(200)).body.messages;
    expect((await read())[1]).toEqual(given);
    // Hazır soruda sağlayıcı yoktur, süre vardır.
    const preset = (await ask({ text: 'Onay bekleyen neler var?', tool: 'pending_approvals' })).messages[1];
    expect(preset).toMatchObject({ provider: null, inputTokens: null, outputTokens: null, effort: null, durationMs: expect.any(Number) });
    // Birim saymayan sağlayıcı: sıfır değil, bilinmiyor.
    answer = () => reply('Yanıt.', 0, 0);
    expect((await ask({ text: 'Birimsiz' })).messages[1]).toMatchObject({ provider: 'claude', inputTokens: null, outputTokens: null, effort: 'medium' });
    await db.query('UPDATE ai_messages SET provider=NULL, input_tokens=NULL, output_tokens=NULL, effort=NULL, duration_ms=NULL WHERE conversation_id=$1', [r.conversation.id]);
    expect((await read())[1]).toMatchObject({ content: 'Yanıt.', ...empty });
  });

  it('düzenlenen soru eskisinin kimliğini taşır; başka sohbetin ya da değişmemiş sorunun kimliği saklanmaz', async () => {
    const first = await ask({ text: 'Menümü sadeleştir' });
    const conversationId = first.conversation.id;
    const old = first.messages[0].id;
    expect(first.messages[0].editedFrom).toBeNull();
    const edited = await ask({ conversationId, text: 'Menümü üç ürüne indir', editedFrom: old });
    expect(edited.messages.map((m: { editedFrom: string | null }) => m.editedFrom)).toEqual([old, null]);
    const read = async () => (await api().get(`/ai/conversations/${conversationId}`).expect(200)).body.messages.filter((m: { role: string }) => m.role === 'USER');
    expect((await read()).map((m: { content: string; editedFrom: string | null }) => [m.content, m.editedFrom])).toEqual([['Menümü sadeleştir', null], ['Menümü üç ürüne indir', old]]);

    // Aynı metin düzenleme sayılmaz; yanıtın ya da başka sohbetin iletisi kabul edilmez.
    expect((await ask({ conversationId, text: 'Menümü sadeleştir', editedFrom: old })).messages[0].editedFrom).toBeNull();
    expect((await ask({ conversationId, text: 'Başka', editedFrom: first.messages[1].id })).messages[0].editedFrom).toBeNull();
    const other = await ask({ text: 'Yeni sohbet', editedFrom: old });
    expect(other.messages[0].editedFrom).toBeNull();
    await api().post('/ai/ask').send({ conversationId, text: 'Bozuk', editedFrom: 'x' }).expect(400);

    // Arka planda yanıtlanan soruda da aynı; aynı istek kimliği aynı işi döndürür.
    const body = { requestId: randomUUID(), conversationId, text: 'Menümü ikiye böl', editedFrom: old };
    const run = (await api().post('/ai/runs').send(body).expect(202)).body;
    expect(run.question.editedFrom).toBe(old);
    expect((await api().post('/ai/runs').send(body).expect(202)).body.id).toBe(run.id);
  });

  it('okunan her rapor süresi ve sonucuyla listelenir; biri okunamazsa ötekiler yanıtlanır', async () => {
    const one = (await ask({ text: 'Onay bekleyen neler var?', tool: 'pending_approvals' })).messages[1];
    expect(one.reports).toEqual([{ key: 'pending_approvals', label: expect.any(String), path: expect.stringMatching(/^\/panel/), ok: true, durationMs: expect.any(Number) }]);
    expect((await ask({ text: 'Merhaba nasılsın' })).messages[1].reports).toEqual([]);

    const tools = app.get(AiToolsService) as unknown as { runners: Record<string, () => Promise<unknown>> };
    const real = tools.runners.revenue_today;
    tools.runners.revenue_today = async () => {
      throw new Error('sorgu zaman aşımı');
    };
    try {
      const r = await ask({ text: 'Bugün neye öncelik vermeliyim?', tool: 'daily_priorities' });
      const given = r.messages[1];
      expect(given.content).toContain('okunamayan alanlar: Satış');
      expect(given.reports.length).toBeGreaterThan(1);
      expect(given.reports.filter((x: any) => !x.ok).map((x: any) => x.key)).toEqual(['revenue_today']);
      expect(given.reports.map((x: any) => x.key)).not.toContain('daily_priorities');
      const saved = (await api().get(`/ai/conversations/${r.conversation.id}`).expect(200)).body.messages[1];
      expect(saved.reports).toEqual(given.reports);
      expect(JSON.stringify(saved)).not.toContain('zaman aşımı');
      await db.query("UPDATE ai_messages SET data = data - 'reports' WHERE id = $1", [saved.id]);
      expect((await api().get(`/ai/conversations/${r.conversation.id}`).expect(200)).body.messages[1].reports).toBeNull();
    } finally {
      tools.runners.revenue_today = real;
    }
  });

  it('listenin bir kısmı okunduysa kaç satırdan kaçının okunduğu yazılır; tamamı okunduysa yazılmaz', async () => {
    const overdue = (n: number) =>
      db.query("INSERT INTO tasks (id, account_id, branch_id, title, due_at, created_by_id, updated_at) SELECT gen_random_uuid(), $1, $2, 'Kasa sayımı', now() - interval '1 day', (SELECT id FROM users LIMIT 1), now() FROM generate_series(1, $3)", [A.accountId, A.branchId, n]);
    const read = async () => {
      const r = await ask({ text: 'Geciken görevler?', tool: 'overdue_tasks' });
      return (await api().get(`/ai/conversations/${r.conversation.id}`).expect(200)).body.messages[1];
    };
    await overdue(15);
    expect((await read()).reports[0]).not.toHaveProperty('partial');
    await overdue(2);
    const m = await read();
    expect(m.table.rows).toHaveLength(15);
    expect(m.reports[0]).toMatchObject({ key: 'overdue_tasks', ok: true, partial: { rows: 15, of: 17 } });
    // Sorgunun kendi sınırına dayanan listede toplam bilinmez.
    await overdue(190);
    expect((await read()).reports[0].partial).toEqual({ rows: 15, of: null });
  });

  it('kredi hareketi yalnız kişinin kendi sohbetini gösterir', async () => {
    answer = () => reply('Tamam.', 4000, 400);
    const mine = (await ask({ text: 'Sahibin sorusu' })).conversation;
    const other = (await ask({ text: 'Müdürün gizli sorusu' }, mgr)).conversation;
    const gone = (await ask({ text: 'Silinecek soru' })).conversation;
    await api().delete(`/ai/conversations/${gone.id}`).expect(200);
    const usage = await api().get('/ai/usage?kind=USAGE').expect(200);
    expect(usage.body.items.slice(0, 3).map((i: any) => [i.conversationId, i.conversationTitle])).toEqual([[null, null], [null, null], [mine.id, 'Sahibin sorusu']]);
    expect(usage.text).not.toContain(other.id);
    expect(usage.text).not.toContain('gizli');
    expect(usage.body.items[1].personName).toBe('Müdür Kişi');
    await api(mgr).get('/ai/usage').expect(403);
    expect((await api(B).get('/ai/usage').expect(200)).text).not.toContain(mine.id);
  });
});

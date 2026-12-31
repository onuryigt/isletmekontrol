/**
 * Arka planda yanıtlanan asistan sorusu: sayfa kapansa da yanıt kaydolur,
 * durum ucu adımı ve sonucu verir, kredi bir kez düşer, aynı istek iki kez
 * çalışmaz. Sunucu yeniden başlarsa iş ya yeniden alınır ya da sağlayıcıya
 * ikinci kez sorulmadan kapanır. Sahte taşıyıcıyla çalışır.
 */
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import request from 'supertest';

import { AccessService } from '../src/access/access.service';
import { AiService } from '../src/ai/ai.service';
import { AiFileQuestionService } from '../src/ai/file-question.service';
import type { HttpRequest, HttpResponse } from '../src/ai/own-key/providers';
import { AI_PROVIDER, PlatformAiProvider } from '../src/ai/provider';
import { AiRunsScheduler } from '../src/ai/runs.scheduler';
import { AiRunsService } from '../src/ai/runs.service';
import { AiToolsService } from '../src/ai/tools';
import { PrismaService } from '../src/db/prisma.service';
import { NotificationsService } from '../src/notifications/notifications.service';
import { withChoice } from './asistan-secim-kit';
import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const reply = (text: string, input = 4000, output = 400): HttpResponse => ({
  status: 200,
  json: { stop_reason: 'end_turn', content: [{ type: 'text', text }], usage: { input_tokens: input, output_tokens: output } },
});
interface Who { token: string; accountId: string; membershipId?: string }

describe('arka planda yanıtlanan asistan sorusu', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let B: SignedUp;
  let mgr: Required<Who>;
  let roles: { id: string; name: string }[];
  const calls: HttpRequest[] = [];
  let answer: (r: HttpRequest) => HttpResponse | Promise<HttpResponse> = () => reply('Tamam.');

  const api = (who: Who = A) => as(app, who.token, who.accountId);
  const runs = () => app.get(AiRunsService);
  const post = (body: Record<string, unknown>, who: Who = A) => api(who).post('/ai/runs').send({ requestId: randomUUID(), ...body });
  const start = async (body: Record<string, unknown>, who: Who = A) => (await post(body, who).expect(202)).body;
  const status = async (id: string, who: Who = A) => (await api(who).get(`/ai/runs/${id}`).expect(200)).body;
  const row = async (id: string) => (await db.query('SELECT * FROM ai_runs WHERE id=$1', [id])).rows[0];
  /** Durum ucuna dokunmadan bekler: sayfa kapalıdır. */
  async function settled(id: string) {
    for (let i = 0; i < 400; i += 1) {
      const r = await row(id);
      if (r.status === 'READY' || r.status === 'FAILED') return r;
      await sleep(25);
    }
    throw new Error('Yanıt hazırlanmadı.');
  }
  const wallet = async (accountId = A.accountId) =>
    (await db.query(`SELECT (SELECT count(*)::int FROM ai_credit_entries WHERE account_id=$1 AND kind='USAGE') AS entries,
      (SELECT coalesce(-sum(amount),0)::int FROM ai_credit_entries WHERE account_id=$1 AND kind='USAGE') AS used,
      (SELECT count(*)::int FROM ai_call_holds WHERE account_id=$1 AND state='reserved') AS held`, [accountId])).rows[0];
  /** Yanıtı tutar: `go` çağrılana kadar sağlayıcı dönmez. */
  function gate() {
    let go!: () => void;
    const open = new Promise<void>((r) => (go = r));
    let entered!: () => void;
    const reached = new Promise<void>((r) => (entered = r));
    answer = async () => {
      entered();
      await open;
      return reply('Beklenen yanıt.');
    };
    return { go, reached };
  }
  async function invite(roleName: string): Promise<Required<Who>> {
    const inv = await api().post('/invitations').send({ email: uniqueEmail('asistan'), roleId: roles.find((r) => r.name === roleName)!.id, units: [{ branchId: A.branchId }] }).expect(201);
    const joined = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: `${roleName} Kişi`, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    return { token: joined.body.accessToken, accountId: A.accountId, membershipId: joined.body.membershipId };
  }
  /** Kendiliğinden başlamadan bekleyen iş: sunucu tam o anda kapanmış gibi. */
  async function queued(body: Record<string, unknown>) {
    runs().autoStart = false;
    try {
      return await start(body);
    } finally {
      runs().autoStart = true;
    }
  }
  const age = (id: string, set = '') => db.query(`UPDATE ai_runs SET heartbeat_at = heartbeat_at - interval '5 minutes'${set} WHERE id=$1`, [id]);
  const tick = () => app.get(AiRunsScheduler).tick();

  beforeAll(async () => {
    const env = { AI_DRIVER: 'claude', AI_API_KEY: 'sk-ant-api03-PLATFORMTESTANAHTARI9876', AI_MODELS: 'claude-opus-5-5' };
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
    app.get<PlatformAiProvider>(AI_PROVIDER).transport = withChoice(async (r) => (calls.push(r), answer(r)));
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Arka Plan Kafe');
    B = await signup(app, 'Komşu Kafe');
    for (const who of [A, B]) await api(who).put('/modules/AI').send({ enabled: true }).expect(200);
    roles = (await api().get('/roles').expect(200)).body;
    mgr = await invite('Şube Müdürü');
  });
  beforeEach(() => {
    answer = () => reply('Tamam.');
    calls.length = 0;
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  it('sayfa kapansa da yanıt kaydolur; durum ucu adımı ve sonucu verir, kredi bir kez düşer', async () => {
    const before = await wallet();
    const g = gate();
    const run = await start({ text: 'Menümü nasıl sadeleştiririm?', effort: 'low' });
    expect(run).toMatchObject({ status: expect.stringMatching(/PENDING|RUNNING/), answer: null, question: { role: 'USER', content: 'Menümü nasıl sadeleştiririm?' }, errorCode: null, credits: 0 });
    await g.reached;
    expect(await status(run.id)).toMatchObject({ status: 'RUNNING', step: 'THINKING', answer: null });
    // Sayfa yeniden açılınca soru da işin durumu da oradadır.
    const open = (await api().get(`/ai/conversations/${run.conversationId}`).expect(200)).body;
    expect(open).toMatchObject({ effort: 'low', messages: [{ content: 'Menümü nasıl sadeleştiririm?' }], run: { id: run.id, status: 'RUNNING' } });
    const listed = async () => (await api().get('/ai/conversations').expect(200)).body.items.find((c: any) => c.id === run.conversationId).running;
    expect(await listed()).toBe(true);
    expect((await wallet()).held).toBe(1);
    g.go();
    await settled(run.id);
    const done = await status(run.id);
    expect(done).toMatchObject({ status: 'READY', step: null, answer: { role: 'ASSISTANT', content: 'Beklenen yanıt.', questionId: run.questionId, effort: 'low', provider: 'claude' } });
    expect(done.credits).toBeGreaterThan(0);
    expect(done.answer.credits).toBe(done.credits);
    expect(await wallet()).toEqual({ entries: before.entries + 1, used: before.used + done.credits, held: 0 });
    const after = (await api().get(`/ai/conversations/${run.conversationId}`).expect(200)).body;
    expect(after.messages.map((m: any) => m.role)).toEqual(['USER', 'ASSISTANT']);
    expect(after).toMatchObject({ run: null, creditsUsed: done.credits });
    expect(await listed()).toBe(false);
    expect(calls).toHaveLength(1);
    expect((await api().get('/ai').expect(200)).body.backgroundAnswers).toEqual({ pollSeconds: 3 });
  });

  it('hazır soru kredisiz yanıtlanır; okunan rapor durumda görünür', async () => {
    const tools = app.get(AiToolsService) as unknown as { runners: Record<string, (...a: unknown[]) => Promise<unknown>> };
    const real = tools.runners.pending_approvals;
    let go!: () => void;
    const open = new Promise<void>((r) => (go = r));
    tools.runners.pending_approvals = async (...a) => (await open, real(...a));
    try {
      const run = await start({ text: 'Onay bekleyen neler var?', tool: 'pending_approvals' });
      let s = run;
      for (let i = 0; i < 100 && s.step !== 'READING'; i += 1) {
        await sleep(20);
        s = await status(run.id);
      }
      expect(s).toMatchObject({ status: 'RUNNING', step: 'READING', reading: { key: 'pending_approvals', label: expect.any(String) } });
      go();
      await settled(run.id);
      expect(await status(run.id)).toMatchObject({ status: 'READY', credits: 0, reading: null, answer: { intent: 'pending_approvals', reports: [{ key: 'pending_approvals', ok: true }] } });
    } finally {
      tools.runners.pending_approvals = real;
    }
    expect(calls).toHaveLength(0);
  });

  it('kredisi biten hesapta hazır soru arka planda da yanıtlanır; serbest soru kredi bitti der', async () => {
    const serbest = await start({ text: 'Bana kısa bir şiir yaz' }, B);
    await settled(serbest.id);
    const { rows } = await db.query('SELECT coalesce(sum(amount),0)::int AS left, max(period) AS period FROM ai_credit_entries WHERE account_id=$1', [B.accountId]);
    await db.query("INSERT INTO ai_credit_entries (id, account_id, kind, amount, period) VALUES ($1, $2, 'USAGE', $3, $4)", [randomUUID(), B.accountId, -rows[0].left, rows[0].period]);
    calls.length = 0;
    const once = await wallet(B.accountId);
    // Hazır soru kimliğiyle de, yazılan metinden tanınınca da kredi istemez.
    for (const body of [{ text: 'Bugünkü ciro ne kadar?', tool: 'revenue_today' }, { text: 'Bugünkü ciro ne kadar?' }]) {
      const run = await start(body, B);
      await settled(run.id);
      expect(await status(run.id, B)).toMatchObject({ status: 'READY', errorCode: null, credits: 0, answer: { intent: 'revenue_today' } });
    }
    expect(await wallet(B.accountId)).toEqual(once);
    const biten = await start({ text: 'Bana uzun bir şiir yaz' }, B);
    await settled(biten.id);
    expect(await status(biten.id, B)).toMatchObject({ status: 'FAILED', credits: 0, errorCode: expect.stringMatching(/CREDIT/) });
    expect(calls).toHaveLength(0);
  });

  it('aynı istek iki kez çalışmaz; aynı kimlikle başka soru reddedilir', async () => {
    const before = await wallet();
    const requestId = randomUUID();
    const body = { requestId, text: 'Aynı anda iki kez gönderilen soru' };
    const [x, y] = await Promise.all([post(body), post(body)]);
    expect([x.status, y.status]).toEqual([202, 202]);
    expect(x.body.id).toBe(y.body.id);
    await settled(x.body.id);
    expect((await start(body)).id).toBe(x.body.id);
    expect(calls).toHaveLength(1);
    expect((await wallet()).entries).toBe(before.entries + 1);
    expect((await db.query('SELECT count(*)::int AS n FROM ai_messages WHERE conversation_id=$1', [x.body.conversationId])).rows[0].n).toBe(2);
    expect((await post({ ...body, text: 'Başka soru' }).expect(409)).body.code).toBe('AI_REQUEST_REUSED');
    await post({ text: 'Kimliksiz', requestId: undefined }).expect(400);
  });

  it('bir sohbette tek yanıt, kişi başına en çok üç yanıt hazırlanır', async () => {
    const g = gate();
    const first = await start({ text: 'Birinci' });
    expect((await post({ text: 'Araya giren', conversationId: first.conversationId }).expect(409)).body.code).toBe('AI_RUN_ACTIVE');
    const others = [await start({ text: 'İkinci' }), await start({ text: 'Üçüncü' })];
    expect((await post({ text: 'Dördüncü' }).expect(409)).body.code).toBe('AI_RUN_LIMIT');
    // Sınır kişiye özeldir.
    const his = await start({ text: 'Müdürün sorusu' }, mgr);
    g.go();
    for (const r of [first, ...others, his]) expect((await settled(r.id)).status).toBe('READY');
    await start({ text: 'Sonraki soru', conversationId: first.conversationId }).then((r) => settled(r.id));
    expect(calls.at(-1)!.body).toMatchObject({ messages: [{ content: 'Birinci' }, { content: 'Beklenen yanıt.' }, { content: expect.stringContaining('Sonraki soru') }] });
  });

  it('başkasının ve komşu hesabın işi yok sayılır', async () => {
    const run = await start({ text: 'Bana özel soru' });
    await settled(run.id);
    for (const who of [mgr, B]) {
      await api(who).get(`/ai/runs/${run.id}`).expect(404);
      await api(who).post(`/ai/runs/${run.id}/retry`).send({ requestId: randomUUID() }).expect(404);
      await post({ text: 'Araya gir', conversationId: run.conversationId }, who).expect(404);
    }
    const staff = await invite('Personel');
    await post({ text: 'İzinsiz' }, staff).expect(403);
    await api(staff).get(`/ai/runs/${run.id}`).expect(403);
    // Satır güvenliği: hesap bağlamı olmadan ya da başka hesapla hiçbir satır görünmez.
    const prisma = app.get(PrismaService);
    expect(await prisma.run({ accountId: B.accountId }, (tx) => tx.$queryRaw`SELECT id FROM ai_runs WHERE id = ${run.id}::uuid`)).toEqual([]);
  });

  it('sağlayıcı hatası kendi koduyla kaydolur, kredi düşmez; yanıtsız soru geçmişe girmez', async () => {
    const before = await wallet();
    answer = () => ({ status: 400, json: null, contextLimit: true });
    const run = await start({ text: 'Çok uzun soru' });
    await settled(run.id);
    expect(await status(run.id)).toMatchObject({ status: 'FAILED', errorCode: 'AI_PROVIDER_CONTEXT_LIMIT', error: expect.stringContaining('Yeni sohbet açın'), answer: null, credits: 0 });
    expect((await as(app, A.token, A.accountId).get(`/ai/runs/${run.id}`).set('Accept-Language', 'en').expect(200)).body.error).toContain('Start a new chat');
    expect(await wallet()).toEqual({ ...before, held: 0 });
    expect((await api().get(`/ai/conversations/${run.conversationId}`).expect(200)).body.run).toMatchObject({ id: run.id, status: 'FAILED' });
    answer = () => reply('Kısa soru yanıtı.');
    const next = await start({ text: 'Kısa soru', conversationId: run.conversationId });
    expect((await settled(next.id)).status).toBe('READY');
    expect(JSON.stringify(calls.at(-1)!.body)).not.toContain('Çok uzun soru');
  });

  it('sunucu sağlayıcıya gitmeden kapandıysa iş yeniden alınır; bir kez çalışır', async () => {
    const run = await queued({ text: 'Yeniden başlayan sunucu' });
    await tick();
    expect((await row(run.id)).status).toBe('PENDING');
    // Başka bir sunucu rapor okurken yarıda bırakmış.
    await age(run.id, ", status='RUNNING', step='READING', attempts=1");
    const other = new AiRunsService(app.get(PrismaService), app.get(AccessService), app.get(AiService), app.get(AiToolsService), app.get(NotificationsService), app.get(AiFileQuestionService));
    await Promise.all([tick(), other.runAccount(A.accountId)]);
    expect(await settled(run.id)).toMatchObject({ status: 'READY', attempts: 2 });
    expect(calls).toHaveLength(1);
  });

  it('sağlayıcıya gidilmişse ikinci kez sorulmaz: başarısız kapanır, ayrılan kredi geri döner', async () => {
    const before = await wallet();
    const run = await queued({ text: 'Yanıt beklerken kapanan sunucu' });
    const hold = (await db.query(`INSERT INTO ai_call_holds (account_id, membership_id, feature, model, credits, period, created_at, expires_at)
      SELECT account_id, membership_id, 'ASSISTANT', 'claude-opus-5-5', 3, to_char(now(),'YYYY-MM'), now(), now() + interval '10 minutes' FROM ai_runs WHERE id=$1 RETURNING id`, [run.id])).rows[0].id;
    await age(run.id, `, status='RUNNING', step='THINKING', attempts=1, hold_id='${hold}'`);
    await tick();
    expect(await row(run.id)).toMatchObject({ status: 'FAILED', error_code: 'AI_RUN_INTERRUPTED' });
    expect(await wallet()).toEqual({ ...before, held: 0 });
    expect(calls).toHaveLength(0);
    // Geç dönen eski deneme sonucu yazamaz; kullanıcı yeniden dener.
    const again = (await api().post(`/ai/runs/${run.id}/retry`).send({ requestId: randomUUID() }).expect(202)).body;
    expect(again.questionId).toBe(run.questionId);
    expect((await settled(again.id)).status).toBe('READY');
  });

  it('yanıt beklerken konuşma silinirse yanıt yazılmaz, kredi düşmez', async () => {
    const before = await wallet();
    const g = gate();
    const run = await start({ text: 'Silinecek konuşma' });
    await g.reached;
    await api().delete(`/ai/conversations/${run.conversationId}`).expect(200);
    g.go();
    for (let i = 0; i < 200 && (await wallet()).held; i += 1) await sleep(25);
    expect(await wallet()).toEqual({ ...before, held: 0 });
    await api().get(`/ai/runs/${run.id}`).expect(404);
  });

  it('yetkisi alınan kişinin bekleyen sorusu yanıtlanmaz', async () => {
    const person = await invite('Şube Müdürü');
    runs().autoStart = false;
    const run = await start({ text: 'Yetkim değişecek' }, person).finally(() => (runs().autoStart = true));
    await api().patch(`/members/${person.membershipId}`).send({ roleId: roles.find((r) => r.name === 'Personel')!.id }).expect(200);
    await age(run.id);
    await tick();
    expect(await row(run.id)).toMatchObject({ status: 'FAILED', error_code: 'AI_ACCESS_CHANGED' });
    expect(calls).toHaveLength(0);
  });

  it('belgenin metni saklanmaz; yeniden denemede yeniden istenir', async () => {
    const attachment = { name: 'sozlesme.txt', text: 'Gizli kira bedeli 987654' };
    answer = () => ({ status: 503, json: null });
    const run = await start({ text: 'Bu belgede ne yazıyor?', attachment });
    expect((await settled(run.id)).status).toBe('FAILED');
    const dump = await db.query('SELECT to_jsonb(r)::text AS t FROM ai_runs r WHERE id=$1 UNION ALL SELECT to_jsonb(m)::text FROM ai_messages m WHERE conversation_id=$2', [run.id, run.conversationId]);
    expect(JSON.stringify(dump.rows)).not.toContain('987654');
    answer = () => reply('Kira sözleşmesi.');
    const retry = (body: object) => api().post(`/ai/runs/${run.id}/retry`).send({ requestId: randomUUID(), ...body });
    expect((await retry({}).expect(400)).body.code).toBe('AI_ATTACHMENT_REQUIRED');
    expect((await retry({ attachment: { ...attachment, name: 'baska.txt' } }).expect(400)).body.code).toBe('AI_ATTACHMENT_DIFFERENT');
    const again = (await retry({ attachment }).expect(202)).body;
    await settled(again.id);
    expect(await status(again.id)).toMatchObject({ status: 'READY', answer: { content: 'Kira sözleşmesi.', intent: 'document' } });
  });

  it('yeniden deneme soruyu yinelemez; yanıt süreyi ve bütün denemelerin toplam kredisini verir', async () => {
    const retry = async (id: string, body: object = {}) => (await api().post(`/ai/runs/${id}/retry`).send({ requestId: randomUUID(), ...body }).expect(202)).body;
    answer = () => ({ status: 503, json: null });
    const failed = await start({ text: 'Üç kez denenen soru', effort: 'low' });
    await settled(failed.id);
    expect(await status(failed.id)).toMatchObject({ status: 'FAILED', attempts: 1, totalCredits: 0 });

    answer = () => reply('İlk yanıt.');
    const second = await retry(failed.id);
    await settled(second.id);
    const one = await status(second.id);
    expect(one).toMatchObject({ status: 'READY', attempts: 2, answer: { effort: 'low', attempts: 2 } });
    expect(one.totalCredits).toBe(one.credits);

    answer = () => reply('Derin yanıt.', 9000, 4000);
    const requestId = randomUUID();
    const third = await retry(second.id, { requestId, effort: 'high' });
    await settled(third.id);
    expect((await retry(second.id, { requestId, effort: 'high' })).id).toBe(third.id);
    const two = await status(third.id);
    expect(two.credits).toBeGreaterThan(one.credits);
    expect(two.answer).toMatchObject({ content: 'Derin yanıt.', effort: 'high', credits: two.credits, attempts: 3, totalCredits: one.credits + two.credits, durationMs: expect.any(Number) });
    // İlk yanıt, yeniden denenen sorunun geçmişine girmez.
    expect(JSON.stringify(calls.at(-1)!.body)).not.toContain('İlk yanıt.');
    const conv = (await api().get(`/ai/conversations/${failed.conversationId}`).expect(200)).body;
    expect(conv.messages.map((m: any) => [m.content, m.attempts, m.totalCredits])).toEqual([
      ['Üç kez denenen soru', null, null],
      ['İlk yanıt.', 3, one.credits + two.credits],
      ['Derin yanıt.', 3, one.credits + two.credits],
    ]);
    expect(conv).toMatchObject({ creditsUsed: one.credits + two.credits, effort: 'high' });
    // Sohbet sonradan açılınca da yanıt yeniden denenebilir: işinin kimliği yanındadır.
    expect(conv.messages.map((m: any) => m.runId)).toEqual([null, second.id, third.id]);
    expect(two.answer.runId).toBe(third.id);
    // Ekranın beklediği yanıt tek denemedir.
    const direct = (await api().post('/ai/ask').send({ text: 'Doğrudan' }).expect(200)).body;
    expect(direct.messages[1]).toMatchObject({ attempts: 1, totalCredits: direct.credits, runId: null });
  });

  it('yanıt görülmeden okunmamış sayılır, sohbet açılınca sıfırlanır; kişinin sorusu sayılmaz', async () => {
    const who = await invite('Şube Müdürü');
    const unread = async () => (await api(who).get('/ai/unread-count').expect(200)).body.unread;
    const list = async (q = '') => (await api(who).get(`/ai/conversations${q}`).expect(200)).body;
    const g = gate();
    const run = await start({ text: 'Okunacak soru' }, who);
    await g.reached;
    expect(await unread()).toBe(0);
    g.go();
    await settled(run.id);
    expect(await unread()).toBe(1);
    // Durum ucunu yoklamak okundu saymaz.
    await status(run.id, who);
    expect((await list()).items[0]).toMatchObject({ id: run.conversationId, unreadCount: 1 });
    expect((await api(who).get('/ai').expect(200)).body.unread).toBe(1);
    await api(who).get(`/ai/conversations/${run.conversationId}`).expect(200);
    expect(await unread()).toBe(0);

    // Ekranın beklediği yanıt okunmuş sayılır.
    await api(who).post('/ai/ask').send({ text: 'Beklenen', conversationId: run.conversationId }).expect(200);
    expect(await unread()).toBe(0);

    const made = [];
    for (const text of ['Bir', 'İki', 'Üç']) {
      const r = await start({ text }, who);
      await settled(r.id);
      made.push(r.conversationId);
    }
    expect((await list('?unread=1')).items.map((c: any) => c.id).sort()).toEqual([...made].sort());
    expect((await list()).items).toHaveLength(4);
    for (const other of [A, B]) await api(other).post(`/ai/conversations/${made[0]}/read`).expect(404);
    await api().post('/ai/conversations/read').expect(200);
    expect(await unread()).toBe(3);
    expect((await api(who).post(`/ai/conversations/${made[0]}/read`).expect(200)).body).toEqual({ updated: 1, unread: 2 });
    expect((await api(who).post('/ai/conversations/read').expect(200)).body).toEqual({ updated: 2, unread: 0 });
    expect((await list('?unread=1')).items).toEqual([]);
    await api(await invite('Personel')).get('/ai/unread-count').expect(403);
  });

  it('aynı anda gelen farklı sorularda da kişi başına üç yanıt aşılmaz', async () => {
    // Üç yanıtın ayırdığı kredi önceki testlerin harcamasına takılmasın; burada yalnız sayı sınırı denenir.
    await db.query(`INSERT INTO ai_credit_entries (id, account_id, kind, amount, period, note) SELECT gen_random_uuid(), account_id, 'ADJUSTMENT', 500, period, 'test' FROM ai_credit_entries WHERE account_id=$1 AND kind='MONTHLY_GRANT' ORDER BY period DESC LIMIT 1`, [A.accountId]);
    const who = await invite('Şube Müdürü');
    const g = gate();
    const sent = await Promise.all(Array.from({ length: 8 }, (_, i) => post({ text: `Soru ${i}` }, who)));
    expect(sent.map((r) => r.status).sort()).toEqual([202, 202, 202, 409, 409, 409, 409, 409]);
    g.go();
    for (const r of sent.filter((x) => x.status === 202)) expect(await settled(r.body.id)).toMatchObject({ status: 'READY' });
    // Reddedilen soru geride boş sohbet bırakmaz.
    expect((await api(who).get('/ai/conversations').expect(200)).body.items).toHaveLength(3);
  });

  it('arşivdeki sohbette yeniden denenen soru sohbeti arşivden çıkarır; yanıtı okunmamış sayılır', async () => {
    const who = await invite('Şube Müdürü');
    answer = () => ({ status: 503, json: null });
    const run = await start({ text: 'Arşivlenen soru' }, who);
    await settled(run.id);
    await api(who).patch(`/ai/conversations/${run.conversationId}`).send({ archived: true }).expect(200);
    answer = () => reply('Geç yanıt.');
    const again = (await api(who).post(`/ai/runs/${run.id}/retry`).send({ requestId: randomUUID() }).expect(202)).body;
    await settled(again.id);
    expect((await api(who).get('/ai/unread-count').expect(200)).body.unread).toBe(1);
    expect((await api(who).get('/ai/conversations?unread=1').expect(200)).body.items.map((c: any) => c.id)).toEqual([run.conversationId]);
  });

  it.each(['kaydedilmeden', 'kaydedildikten sonra'])('yanıt yazılırken bağlantı %s koparsa yanıt ve kredi bir kez yazılır', async (when) => {
    const before = await wallet();
    const g = gate();
    const run = await start({ text: `Kopan kayıt ${when}` });
    await g.reached;
    const ai = app.get(AiService);
    const prisma = app.get(PrismaService);
    const real = ai.writeRunAnswer.bind(ai);
    const realRun = prisma.run.bind(prisma);
    let wrote = false;
    const write = jest.spyOn(ai, 'writeRunAnswer').mockImplementation(async (...a) => {
      const spent = await real(...a);
      if (!wrote && when === 'kaydedilmeden') {
        wrote = true;
        throw new Error('bağlantı koptu');
      }
      wrote = true;
      return spent;
    });
    let broke = false;
    const spy = jest.spyOn(prisma, 'run').mockImplementation(async (...a: Parameters<typeof prisma.run>) => {
      const out = await realRun(...a);
      if (when !== 'kaydedilmeden' && wrote && !broke) {
        broke = true;
        throw new Error('bağlantı koptu');
      }
      return out as any;
    });
    g.go();
    await settled(run.id);
    await sleep(900);
    write.mockRestore();
    spy.mockRestore();
    const done = await status(run.id);
    expect(done).toMatchObject({ status: 'READY', answer: { content: 'Beklenen yanıt.' } });
    expect(done.credits).toBeGreaterThan(0);
    expect(await wallet()).toEqual({ entries: before.entries + 1, used: before.used + done.credits, held: 0 });
    const conv = (await api().get(`/ai/conversations/${run.conversationId}`).expect(200)).body;
    expect(conv).toMatchObject({ creditsUsed: done.credits, messages: [{ role: 'USER' }, { role: 'ASSISTANT' }] });
    expect(calls).toHaveLength(1);
  });

  it('zamanlayıcının hesap taraması büyük tabloda dizinle yapılır', async () => {
    await db.query('BEGIN');
    try {
      await db.query('ALTER TABLE ai_runs DROP CONSTRAINT ai_runs_account_id_conversation_id_fkey');
      await db.query(`INSERT INTO ai_runs (id, account_id, membership_id, user_id, conversation_id, question_id, answer_id, request_id, request_hash, status, finished_at)
        SELECT gen_random_uuid(), $1, gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), repeat('a',64), 'READY', now() FROM generate_series(1,60000)`, [A.accountId]);
      await db.query('ANALYZE ai_runs');
      const plan = (await db.query(`EXPLAIN SELECT DISTINCT account_id FROM ai_runs WHERE notice_pending OR status IN ('PENDING','RUNNING')`)).rows.map((r) => r['QUERY PLAN']).join('\n');
      expect(plan).toContain('ai_runs_notice_pending');
      expect(plan).toContain('ai_runs_open_conversation');
      expect(plan).not.toContain('Seq Scan');
    } finally {
      await db.query('ROLLBACK');
    }
  });

  describe('bildirim', () => {
    const notes = async (conversationId: string) =>
      (await db.query(`SELECT kind, title, body, link, membership_id, read_at FROM notifications WHERE entity_type='AI_CONVERSATION' AND entity_id=$1 ORDER BY created_at`, [conversationId])).rows;
    const away = (id: string) => db.query(`UPDATE ai_runs SET watched_at = watched_at - interval '1 minute' WHERE id=$1`, [id]);
    async function noted(conversationId: string) {
      for (let i = 0; i < 100 && !(await notes(conversationId)).length; i += 1) await sleep(20);
      return notes(conversationId);
    }
    afterEach(() => (runs().noticeDelayMs = 15_000));

    it('sohbeti kapatan kişi yanıt hazır olunca o sohbete giden tek bildirim alır', async () => {
      const signal = jest.spyOn(app.get(NotificationsService), 'signal');
      const g = gate();
      const run = await start({ text: 'Uzun süren soru' }, mgr);
      await g.reached;
      await away(run.id);
      g.go();
      await settled(run.id);
      expect(await noted(run.conversationId)).toMatchObject([
        { kind: 'AI_REPLY_READY', title: 'Asistan yanıtınız hazır', body: 'Uzun süren soru', membership_id: mgr.membershipId, read_at: null, link: `/panel/yapay-zeka?sekme=asistan&sohbet=${run.conversationId}&hesap=${A.accountId}` },
      ]);
      // Kişinin açık öteki ekranı adımda, sonuçta ve bildirimde tazelenir.
      expect(signal.mock.calls.filter(([topic, to]) => topic === 'ASSISTANT_REPLIES' && to.includes(mgr.membershipId)).length).toBeGreaterThanOrEqual(3);
      signal.mockRestore();
      // Zamanlayıcı ve ikinci sunucu yinelemez.
      runs().noticeDelayMs = 0;
      await Promise.all([tick(), runs().runAccount(A.accountId, new Date(Date.now() + 60_000))]);
      expect(await notes(run.conversationId)).toHaveLength(1);
      const inbox = (await api(mgr).get('/notifications?limit=100').expect(200)).body.items;
      expect(inbox.filter((n: any) => n.entityId === run.conversationId)).toHaveLength(1);
      // Sohbet açılınca bildirim de okunur.
      await api(mgr).get(`/ai/conversations/${run.conversationId}`).expect(200);
      expect((await notes(run.conversationId))[0].read_at).not.toBeNull();
    });

    it('yanıt alınamazsa da tek bildirim gider', async () => {
      const g = gate();
      const run = await start({ text: 'Alınamayan yanıt' });
      await g.reached;
      await away(run.id);
      answer = () => ({ status: 503, json: null });
      await db.query(`UPDATE ai_runs SET status='FAILED', step=NULL, error_code='AI_RUN_FAILED', error='x', finished_at=now() - interval '5 minutes' WHERE id=$1`, [run.id]);
      await Promise.all([tick(), runs().runAccount(A.accountId)]);
      g.go();
      expect(await noted(run.conversationId)).toMatchObject([{ kind: 'AI_REPLY_FAILED', title: 'Asistan yanıtı hazırlanamadı' }]);
      for (let i = 0; i < 200 && (await wallet()).held; i += 1) await sleep(25);
      // Geç dönen yanıt kapanmış işe yazılmaz, kredi düşmez.
      expect((await db.query('SELECT count(*)::int AS n FROM ai_messages WHERE conversation_id=$1', [run.conversationId])).rows[0].n).toBe(1);
      expect(await notes(run.conversationId)).toHaveLength(1);
    });

    it('yanıtı ekranda gören kişiye bildirim gitmez; bekleyip görmeden ayrılana gider', async () => {
      runs().noticeDelayMs = 400;
      const seen = await start({ text: 'Ekranda beklenen' });
      const left = await start({ text: 'Görmeden ayrılan' });
      await Promise.all([settled(seen.id), settled(left.id)]);
      await api().post(`/ai/conversations/${seen.conversationId}/read`).expect(200);
      expect(await notes(left.conversationId)).toEqual([]);
      expect(await noted(left.conversationId)).toHaveLength(1);
      expect(await notes(seen.conversationId)).toEqual([]);
    });

    it('türü kapatan kişiye bildirim gitmez; seçenek asistanı kullananda görünür', async () => {
      const prefs = (await api(mgr).get('/notifications/preferences').expect(200)).body.categories;
      expect(prefs.find((c: any) => c.code === 'ASSISTANT_REPLIES')).toMatchObject({ label: 'Asistan yanıtları' });
      await api(mgr).put('/notifications/preferences').send({ categories: [{ code: 'ASSISTANT_REPLIES', inApp: false, push: false }] }).expect(200);
      const run = await start({ text: 'Sessiz soru' }, mgr);
      await settled(run.id);
      await db.query(`UPDATE ai_runs SET finished_at = finished_at - interval '5 minutes' WHERE id=$1`, [run.id]);
      await tick();
      expect((await row(run.id)).notice_pending).toBe(false);
      expect(await notes(run.conversationId)).toEqual([]);
      expect((await api(mgr).get('/ai/unread-count').expect(200)).body.unread).toBeGreaterThan(0);
    });
  });

  it('kaydedilemeyen metin sağlayıcıya gitmeden reddedilir, kredi ayrılmış kalmaz', async () => {
    const before = await wallet();
    for (const [body, field] of [
      [{ text: 'Menüm nasıl?\u0000' }, 'text'],
      [{ text: 'Menüm nasıl? \ud83c' }, 'text'],
      [{ text: 'Belgeyi özetle', attachment: { name: 'liste\u0000.txt', text: 'Un 10 kg' } }, 'attachment.name'],
    ] as const) {
      const r = await api().post('/ai/ask').send(body);
      expect([r.status, r.body.code, r.body.field]).toEqual([400, 'TEXT_INVALID', field]);
      const run = await post(body);
      expect([run.status, run.body.code, run.body.field]).toEqual([400, 'TEXT_INVALID', field]);
    }
    expect(calls).toHaveLength(0);
    expect(await wallet()).toEqual(before);
    // Belgenin metni saklanmaz; içindeki sıfır baytı soruyu engellemez.
    await api().post('/ai/ask').send({ text: 'Belgeyi özetle', attachment: { name: 'liste.txt', text: 'Un\u0000 10 kg' } }).expect(200);
  });
});

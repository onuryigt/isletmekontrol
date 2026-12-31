/**
 * Kardo son tur (s-ai): asistan konuşmalarında konu, yeniden adlandırma ve arşiv;
 * sohbete yüklenen fotoğraftan fatura taslağı; API kullanımında anahtar başına
 * özet; kendi anahtarda görev başına model ve düşünme çabası.
 * Gerçek sağlayıcıya gidilmez: belge okuyucu ve taşıyıcı sahtedir.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';

import type { HttpRequest, HttpResponse } from '../src/ai/own-key/providers';
import { OwnKeysService } from '../src/ai/own-key/own-keys.service';
import { as, createTestApp, signup, SignedUp, testEnv } from './helpers';

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const KEY = 'sk-proj-GOREVMODELIGOREVMODELI12345';

describe('asistan: konu, taslak fatura, kullanım, görev modeli', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let B: SignedUp;
  let keys: OwnKeysService;
  const calls: HttpRequest[] = [];
  let reply: (r: HttpRequest) => HttpResponse = () => ({ status: 200, json: {} });
  const prevReader = process.env.INVOICE_READER_DRIVER;
  const api = (who: SignedUp) => as(app, who.token, who.accountId);

  beforeAll(async () => {
    delete process.env.AI_DRIVER;
    process.env.INVOICE_READER_DRIVER = 'fake';
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Konu Kafe');
    B = await signup(app, 'Öbür Kafe');
    keys = app.get(OwnKeysService);
    keys.transport = async (r) => {
      calls.push(r);
      return reply(r);
    };
    await api(A).put('/modules/AI').send({ enabled: true }).expect(200);
    await api(B).put('/modules/AI').send({ enabled: true }).expect(200);
    for (const who of [A, B]) {
      await api(who).put('/modules/FINANCE').send({ enabled: true }).expect(200);
      await api(who).put('/modules/API_ACCESS').send({ enabled: true }).expect(200);
    }
  });
  afterAll(async () => {
    if (prevReader === undefined) delete process.env.INVOICE_READER_DRIVER;
    else process.env.INVOICE_READER_DRIVER = prevReader;
    await db.end();
    await app.close();
  });

  let draftConversation: string;

  it('fotoğraftan taslak fatura: taslak yazılır, geri alınabilir iş kaydı ve sohbet mesajları oluşur', async () => {
    const res = await api(A).post('/ai/invoice-draft').query({ branchId: A.branchId, kind: 'PURCHASE' }).attach('file', PNG, { filename: 'fis.png', contentType: 'image/png' }).expect(200);
    expect(res.body.via).toBe('READER');
    expect(res.body.result.error ?? res.body.result.status).toBe('APPLIED');
    const party = await db.query("SELECT name, is_supplier FROM ledger_parties WHERE account_id = $1", [A.accountId]);
    expect(party.rows).toEqual([{ name: 'Okunan Tedarikçi', is_supplier: true }]);
    expect(res.body.conversation.topic).toBe('FINANCE');
    draftConversation = res.body.conversation.id;
    const roles = res.body.messages.map((m: any) => m.role);
    expect(roles).toEqual(['USER', 'ASSISTANT']);
    const answer = res.body.messages[1];
    expect(answer.content).toContain('Okunan Tedarikçi');
    // Yanıt kapsam bilgisiyle saklanır: aramada bulunur ve sonraki soruda modele gider.
    expect((await api(A).get('/ai/conversations').query({ q: 'Okunan Tedarikçi' }).expect(200)).body.items.map((c: any) => c.id)).toContain(draftConversation);
    const inv = (await api(A).get(`/finance/invoices/${res.body.result.invoiceId}`).expect(200)).body;
    expect(inv).toMatchObject({ status: 'DRAFT', documentNo: 'OKU2027000000001', partyName: 'Okunan Tedarikçi' });
    const act = await db.query("SELECT kind, source FROM ai_write_actions WHERE account_id = $1 ORDER BY created_at", [A.accountId]);
    expect(act.rows).toEqual([{ kind: 'PARTY_CREATE', source: 'ASSISTANT' }, { kind: 'INVOICE_DRAFT', source: 'ASSISTANT' }]);
    // İkinci belge aynı tedarikçiyi adla bulur, ikinci kart açılmaz.
    await api(A).post('/ai/invoice-draft').query({ branchId: A.branchId, conversationId: res.body.conversation.id }).attach('file', PNG, { filename: 'fis2.png', contentType: 'image/png' }).expect(200);
    expect((await db.query('SELECT count(*)::int AS n FROM ledger_parties WHERE account_id = $1', [A.accountId])).rows[0].n).toBe(1);
    // Başka hesabın şubesine taslak yazılamaz.
    const other = await api(B).post('/ai/invoice-draft').query({ branchId: A.branchId, kind: 'PURCHASE' }).attach('file', PNG, { filename: 'fis.png', contentType: 'image/png' });
    expect(other.status).toBe(404);
    // Boş dosya reddedilir.
    await api(A).post('/ai/invoice-draft').query({ branchId: A.branchId }).expect(400);
  });

  it('konuşmalar konuya göre ayrılır; yeniden adlandırma, konu değiştirme ve arşiv', async () => {
    const list = (await api(A).get('/ai/conversations').expect(200)).body;
    expect(list.topics.find((t: any) => t.key === 'FINANCE').count).toBe(1);
    expect(list.archivedCount).toBe(0);
    expect((await api(A).get('/ai/conversations?topic=STAFF').expect(200)).body.items).toHaveLength(0);

    const upd = await api(A).patch(`/ai/conversations/${draftConversation}`).send({ title: 'Manav faturası', topic: 'OPERATIONS' }).expect(200);
    expect(upd.body).toMatchObject({ title: 'Manav faturası', topic: 'OPERATIONS' });
    await api(A).patch(`/ai/conversations/${draftConversation}`).send({ topic: 'YOK' }).expect(400);

    await api(A).patch(`/ai/conversations/${draftConversation}`).send({ archived: true }).expect(200);
    const after = (await api(A).get('/ai/conversations').expect(200)).body;
    expect(after.items.find((c: any) => c.id === draftConversation)).toBeUndefined();
    expect(after.archivedCount).toBe(1);
    const arch = (await api(A).get('/ai/conversations?archived=1').expect(200)).body;
    expect(arch.items.map((c: any) => c.id)).toContain(draftConversation);

    // Başka hesap düzenleyemez.
    await api(B).patch(`/ai/conversations/${draftConversation}`).send({ title: 'x' }).expect(404);
    await api(A).patch(`/ai/conversations/${draftConversation}`).send({ archived: false }).expect(200);
    const logs = await db.query("SELECT meta::text AS meta FROM audit_logs WHERE account_id = $1 AND action = 'ai.conversation_updated'", [A.accountId]);
    expect(logs.rows.length).toBeGreaterThanOrEqual(3);
    expect(logs.rows.map((r) => r.meta).join(' ')).not.toContain('Manav');
  });

  it('API kullanımında her anahtar, trafiği olmasa da görünür', async () => {
    const k = await api(A).post('/api-access/keys').send({ name: 'Boşta anahtar', scope: 'READ' }).expect(201);
    const usage = (await api(A).get('/api-access/usage?days=7').expect(200)).body;
    const row = usage.byKey.find((r: any) => r.keyId === (k.body.id ?? k.body.key?.id));
    expect(row).toMatchObject({ requests: 0, lastUsedAt: null, scope: 'READ', archived: false });
  });

  it('kendi anahtarda görev başına model: her model sınanır, istek görev modeline gider, düşünme çabası iletilir', async () => {
    reply = (r) => ({ status: 200, json: { id: r.url.split('/').at(-1) } });
    calls.length = 0;
    const saved = await api(A)
      .put('/ai/own-keys/openai')
      .send({ apiKey: KEY, model: 'gpt-5', taskModels: { INVOICE_READ: 'gpt-5-mini', SHIFT_EXPLAIN: '' }, activate: true })
      .expect(200);
    const p = saved.body.providers.find((x: any) => x.provider === 'openai');
    expect(p).toMatchObject({ model: 'gpt-5', taskModels: { INVOICE_READ: 'gpt-5-mini' }, status: 'OK', active: true });
    expect(calls.map((c) => c.url)).toEqual(['https://api.openai.com/v1/models/gpt-5', 'https://api.openai.com/v1/models/gpt-5-mini']);
    await api(A).put('/ai/own-keys/openai').send({ model: 'gpt-5', taskModels: { ASSISTANT: 'kötü ad!' } }).expect(400);
    await api(A).put('/ai/own-keys/openai').send({ model: 'gpt-5', taskModels: { BILINMEYEN: 'gpt-5' } }).expect(400);

    reply = () => ({ status: 200, json: { output: [{ type: 'message', content: [{ type: 'output_text', text: 'Tamam.' }] }], usage: { input_tokens: 10, output_tokens: 2 } } });
    const ask = await api(A).post('/ai/ask').send({ text: 'Bana kısa bir karşılama cümlesi yaz', effort: 'low' }).expect(200);
    expect(ask.body.messages.find((m: any) => m.role === 'ASSISTANT').model).toBe('gpt-5');
    const body = calls.at(-1)!.body as any;
    expect(body).toMatchObject({ model: 'gpt-5', reasoning: { effort: 'low' } });

    // Kullanım model adına göre değil anahtar satırına yazılır; serbest soru rapor seçimi ve yanıt olarak iki istektir.
    const list = (await api(A).get('/ai/own-keys').expect(200)).body;
    expect(list.providers.find((x: any) => x.provider === 'openai').requestCount).toBe(2);
  });

  it('görev modeli sınamada çalışmazsa hangi model olduğu söylenir', async () => {
    reply = (r) => ({ status: r.url.endsWith('/gpt-5-mini') ? 404 : 200, json: {} });
    const t = await api(A).post('/ai/own-keys/openai/test').expect(200);
    expect(t.body).toMatchObject({ ok: false, status: 'MODEL_NOT_FOUND', failedModel: 'gpt-5-mini' });
    expect(t.body.message).toContain('gpt-5-mini');
  });
});

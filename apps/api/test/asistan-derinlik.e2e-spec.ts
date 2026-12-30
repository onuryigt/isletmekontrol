/**
 * Düşünme derinliği: sohbette modelin desteklediği düzeyler, yöneticinin model
 * sırasındaki satıra yazdığı ad ve derinlik, kendi anahtarda görev başına
 * derinlik. Gerçek istemci sahte taşıyıcıyla çalışır; sağlayıcıya gidilmez.
 */
import type { INestApplication } from '@nestjs/common';

import { AiService } from '../src/ai/ai.service';
import { OwnKeysService } from '../src/ai/own-key/own-keys.service';
import type { HttpRequest } from '../src/ai/own-key/providers';
import { AI_PROVIDER, PlatformAiProvider } from '../src/ai/provider';
import { AiInvoiceReader } from '../src/finance/e-belge/ai-invoice-reader';
import { AccessService } from '../src/access/access.service';
import { as, createTestApp, signup, type SignedUp } from './helpers';

const OPUS = 'claude-opus-5-5';
const HAIKU = 'claude-haiku-5-5';

describe('asistan düşünme derinliği', () => {
  let app: INestApplication;
  let A: SignedUp;
  const calls: HttpRequest[] = [];
  const ownCalls: HttpRequest[] = [];
  const api = () => as(app, A.token, A.accountId);
  const ask = async (body: object) => (await api().post('/ai/ask').send({ text: 'Havalar nasıl olacak?', ...body }).expect(200)).body;
  const asked = (list: HttpRequest[]) => list.filter((c) => c.url.endsWith('/messages')).at(-1)!;

  beforeAll(async () => {
    const env = { AI_DRIVER: 'claude', AI_API_KEY: 'sk-ant-api03-PLATFORMTESTANAHTARI9876', AI_MODELS: `${OPUS},${HAIKU}` };
    const before = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]]));
    Object.assign(process.env, env);
    try {
      app = await createTestApp();
    } finally {
      for (const [k, v] of Object.entries(before)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
    }
    const answer = (list: HttpRequest[]) => async (r: HttpRequest) => {
      list.push(r);
      return r.method === 'GET' ? { status: 200, json: { id: OPUS } } : { status: 200, json: { stop_reason: 'end_turn', content: [{ type: 'text', text: '{"documentNo":"A1","lines":[{"productName":"Un","quantity":1,"unitPrice":100,"vatRate":1}]}' }], usage: { input_tokens: 100, output_tokens: 50 } } };
    };
    app.get<PlatformAiProvider>(AI_PROVIDER).transport = answer(calls);
    app.get(OwnKeysService).transport = answer(ownCalls);
    A = await signup(app, 'Derinlik Kafe');
    await api().put('/modules/AI').send({ enabled: true }).expect(200);
  });
  afterAll(async () => app?.close());

  it('platform kredisinde en derin düzey sunulmaz ve istenirse yüksekle yanıtlanır; düşünme kapatılabilen modelde kapanır', async () => {
    const o = (await api().get('/ai').expect(200)).body;
    const model = (key: string) => o.models.find((m: any) => m.key === key);
    expect(o.autoModel).toBe(OPUS);
    expect(model(OPUS)).toMatchObject({ efforts: ['low', 'medium', 'high'], defaultEffort: 'medium' });
    expect(model(HAIKU).efforts).toEqual(['off', 'low', 'medium', 'high']);

    const deep = await ask({ model: OPUS, effort: 'max' });
    expect(asked(calls).body).toMatchObject({ output_config: { effort: 'high' }, max_tokens: 16000 });
    expect(asked(calls).timeoutMs).toBe(90_000);
    expect(deep.messages[1].effort).toBe('high');
    await ask({ model: HAIKU, effort: 'off' });
    expect(asked(calls).body).toMatchObject({ thinking: { type: 'disabled' }, max_tokens: 2048 });
    expect(asked(calls).body).not.toHaveProperty('output_config');
    expect((await api().post('/ai/ask').send({ text: 'x', effort: 'asiri' })).status).toBe(400);
  });

  it('satır adı ve derinliği sıraya yazılır; asistan ve fatura okuma onu kullanır, ayrılan kredi derinliği sayar', async () => {
    const put = (body: object) => api().put('/ai/settings').send(body);
    const plain = (await app.get(AiService).invoiceReadStatus(await access())).models!.find((m) => m.key === OPUS)!;
    await put({ modelRows: { INVOICE_READ: { [OPUS]: { effort: 'xhigh' } } } }).expect(400);
    await put({ modelRows: { INVOICE_READ: { yok: { effort: 'low' } } } }).expect(400);
    await put({ modelRows: { BASKA: {} } }).expect(400);
    await put({ modelRows: { GENERAL: { [OPUS]: { name: 'x'.repeat(61) } } } }).expect(400);
    const saved = await put({
      taskModelOrder: { INVOICE_READ: [OPUS] },
      modelRows: { GENERAL: { [OPUS]: { effort: 'low' } }, INVOICE_READ: { [OPUS]: { name: 'Dikkatli okuma', effort: 'high' } } },
    }).expect(200);
    expect(saved.body.settings.modelRows).toEqual({ GENERAL: { [OPUS]: { effort: 'low' } }, INVOICE_READ: { [OPUS]: { name: 'Dikkatli okuma', effort: 'high' } } });
    expect(saved.body.models.find((m: any) => m.key === OPUS).defaultEffort).toBe('low');
    // Gönderilmeyen sıranın satırları durur.
    expect((await put({ modelRows: { SHIFT_EXPLAIN: {} } }).expect(200)).body.settings.modelRows.GENERAL).toBeDefined();

    expect((await ask({})).messages[1].effort).toBe('low');
    expect(asked(calls).body).toMatchObject({ output_config: { effort: 'low' } });

    const reader = new AiInvoiceReader(app.get(AiService), app.get(AI_PROVIDER));
    const status = (await reader.statusFor(await access())).models!.find((m) => m.key === OPUS)!;
    expect(status.label).toBe('Dikkatli okuma');
    expect(status.credits).toBeGreaterThan(plain.credits);
    await reader.read({ access: await access(), fileName: 'f.jpg', mimeType: 'image/jpeg', bytes: Buffer.from('x') });
    expect(asked(calls).body).toMatchObject({ output_config: { effort: 'high' }, max_tokens: 16000 });
  });

  it('kendi anahtarda en derin düzey sorulur, sohbette saklanır; her görevin derinliği ayrı yazılır', async () => {
    const own = (body: object) => api().put('/ai/own-keys/claude').send({ model: OPUS, ...body });
    await own({ apiKey: 'sk-ant-api03-MUSTERIANAHTARIMUSTERI5432', activate: true }).expect(200);
    await own({ taskEfforts: { INVOICE_READ: 'asiri' } }).expect(400);
    await own({ taskEfforts: { BASKA: 'low' } }).expect(400);
    const list = (await own({ taskEfforts: { ASSISTANT: 'high', INVOICE_READ: 'max', SHIFT_EXPLAIN: null } }).expect(200)).body;
    expect(list.providers.find((p: any) => p.provider === 'claude')).toMatchObject({ taskEfforts: { ASSISTANT: 'high', INVOICE_READ: 'max' }, active: true, status: 'OK' });
    const o = (await api().get('/ai').expect(200)).body;
    expect(o.models[0]).toMatchObject({ key: OPUS, efforts: ['low', 'medium', 'high', 'xhigh', 'max'], defaultEffort: 'high' });

    await ask({});
    expect(asked(ownCalls).body).toMatchObject({ output_config: { effort: 'high' } });
    const res = await ask({ effort: 'max' });
    expect(asked(ownCalls)).toMatchObject({ timeoutMs: 280_000, body: { output_config: { effort: 'max' }, max_tokens: 64000 } });
    expect(res.messages[1].effort).toBe('max');
    expect((await api().get(`/ai/conversations/${res.conversation.id}`).expect(200)).body.effort).toBe('max');

    const reader = new AiInvoiceReader(app.get(AiService), app.get(AI_PROVIDER));
    await reader.read({ access: await access(), fileName: 'f.jpg', mimeType: 'image/jpeg', bytes: Buffer.from('x') });
    expect(asked(ownCalls).body).toMatchObject({ output_config: { effort: 'max' } });
  });

  async function access() {
    const loaded = await app.get(AccessService).load(A.userId, A.accountId);
    if (!loaded.ok) throw new Error('Yetki okunamadı.');
    return loaded.access;
  }
});

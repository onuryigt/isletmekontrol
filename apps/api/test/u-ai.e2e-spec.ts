/**
 * u-ai: platform yapay zekâ sağlayıcısı (gerçek istemci, sahte taşıyıcı),
 * kredi ayırma ve iadesi, yanıtta kaynak gösterimi, kendi anahtarda aylık
 * harcama tavanı. Gerçek sağlayıcıya gidilmez.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { OwnKeysService } from '../src/ai/own-key/own-keys.service';
import { OwnKeyError, type HttpRequest, type HttpResponse } from '../src/ai/own-key/providers';
import { AI_PROVIDER, PlatformAiProvider } from '../src/ai/provider';
import { choiceReply, withChoice } from './asistan-secim-kit';
import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';

const PLATFORM_KEY = 'sk-ant-api03-PLATFORMTESTANAHTARI9876';
const OWN_KEY = 'sk-ant-api03-MUSTERIANAHTARIMUSTERI5432';

const claudeReply = (text: string, input: number, output: number): HttpResponse => ({
  status: 200,
  json: { stop_reason: 'end_turn', content: [{ type: 'text', text }], usage: { input_tokens: input, output_tokens: output } },
});

function mondayOf(d: Date): string {
  const x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  x.setUTCDate(x.getUTCDate() - ((x.getUTCDay() + 6) % 7) + 7);
  return x.toISOString().slice(0, 10);
}

describe('u-ai: platform sağlayıcısı, kaynak gösterimi, kendi anahtar tavanı', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let K: SignedUp;
  let staffToken: string;
  let platform: PlatformAiProvider;
  const platformCalls: HttpRequest[] = [];
  /** Rapor seçme adımının yanıtı; çoğu test yalnız asıl yanıta bakar. */
  let choice = () => choiceReply();
  let platformReply: (r: HttpRequest) => HttpResponse | Promise<HttpResponse> = () => claudeReply('Tamam.', 10, 10);
  const ownCalls: HttpRequest[] = [];
  let ownReply: (r: HttpRequest) => HttpResponse = () => ({ status: 200, json: { id: 'claude-opus-5-5' } });

  const api = (who: { token: string; accountId: string }) => as(app, who.token, who.accountId);
  const balance = async (who: SignedUp) => (await api(who).get('/ai').expect(200)).body.balance;

  beforeAll(async () => {
    const keys = ['AI_DRIVER', 'AI_API_KEY', 'AI_MODELS', 'AI_TASK_MODELS', 'INVOICE_READER_DRIVER'] as const;
    const prev = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
    Object.assign(process.env, {
      AI_DRIVER: 'claude',
      AI_API_KEY: PLATFORM_KEY,
      AI_MODELS: 'claude-opus-5-5,claude-haiku-5-5',
      AI_TASK_MODELS: 'SHIFT_EXPLAIN=claude-haiku-5-5',
      INVOICE_READER_DRIVER: 'ai',
    });
    try {
      app = await createTestApp();
    } finally {
      for (const k of keys) {
        if (prev[k] === undefined) delete process.env[k];
        else process.env[k] = prev[k];
      }
    }
    platform = app.get(AI_PROVIDER);
    platform.transport = withChoice(async (r) => {
      platformCalls.push(r);
      return platformReply(r);
    }, () => choice());
    const own = app.get(OwnKeysService);
    own.transport = withChoice(async (r) => {
      ownCalls.push(r);
      return ownReply(r);
    });
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Platform Kafe');
    K = await signup(app, 'Anahtarlı Kafe');
    await api(A).put('/modules/AI').send({ enabled: true }).expect(200);
    await api(K).put('/modules/AI').send({ enabled: true }).expect(200);
    const roles = await api(K).get('/roles').expect(200);
    const role = roles.body.find((r: any) => r.name === 'Personel');
    const inv = await api(K).post('/invitations').send({ email: uniqueEmail('uai'), roleId: role.id, units: [{ branchId: K.branchId }] }).expect(201);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: 'Kasa Kişisi', password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    staffToken = acc.body.accessToken;
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  it('platform sürücüsü gerçek modelleri sunar; serbest soru açık', async () => {
    const res = await api(A).get('/ai').expect(200);
    expect(res.body).toMatchObject({ driver: 'claude', providerAvailable: true, features: { freeText: true, document: true } });
    expect(res.body.models.map((m: any) => [m.key, m.creditMultiplier])).toEqual([
      ['claude-opus-5-5', 1],
      ['claude-haiku-5-5', 0.5],
    ]);
    expect(JSON.stringify(res.body)).not.toContain(PLATFORM_KEY);
  });

  it('kredi sağlayıcıya gitmeden ayrılır, gerçek kullanım sayısıyla düşülür', async () => {
    const before = (await balance(A)).balance;
    let during: any = null;
    platformReply = async () => {
      during = await balance(A);
      // 4000 girdi + 3 × 400 çıktı = 5200 birim → 13 kredi (×1)
      return claudeReply('Bu ay giderlere dikkat edin.', 4000, 400);
    };
    const res = await api(A).post('/ai/ask').send({ text: 'Bu ay neye dikkat etmeliyim?' }).expect(200);
    expect(during.reserved).toBeGreaterThan(0);
    expect(during.balance).toBe(before - during.reserved);
    expect(res.body.credits).toBe(13);
    expect(res.body.balance.balance).toBe(before - 13);
    expect(res.body.balance.reserved).toBe(0);
    expect(res.body.messages[1]).toMatchObject({ intent: 'free', model: 'claude-opus-5-5', credits: 13, grounding: 'none' });
    const call = platformCalls.at(-1)!;
    expect(call.url).toBe('https://api.anthropic.com/v1/messages');
    expect(call.headers['x-api-key']).toBe(PLATFORM_KEY);
    // Ayrılan kredi, düşünme payıyla birlikte sağlayıcıya izin verilen en çok çıktıyı karşılar.
    const allowed = (call.body as { max_tokens: number }).max_tokens;
    expect(allowed).toBeGreaterThan(2048);
    expect(during.reserved).toBeGreaterThanOrEqual((3 * allowed) / 400);
    const holds = await db.query("SELECT state, charged FROM ai_call_holds WHERE account_id = $1", [A.accountId]);
    expect(holds.rows).toEqual([{ state: 'charged', charged: 13 }]);
    const usage = await db.query("SELECT amount, unique_key FROM ai_credit_entries WHERE account_id = $1 AND kind = 'USAGE'", [A.accountId]);
    expect(usage.rows).toHaveLength(1);
    expect(usage.rows[0].amount).toBe(-13);
  });

  it('rapor seçme adımının birimleri yanıtla birlikte tek harekette düşer', async () => {
    const entries = async () => (await db.query("SELECT amount FROM ai_credit_entries WHERE account_id=$1 AND kind='USAGE'", [A.accountId])).rows;
    const before = (await entries()).length;
    platformReply = () => claudeReply('Yanıt.', 4000, 400);
    choice = () => choiceReply([], 4000, 400);
    const res = await api(A).post('/ai/ask').send({ text: 'Bu ay sence nasıl geçer?' }).expect(200);
    choice = () => choiceReply();
    expect(res.body.credits).toBe(26);
    expect(await entries()).toHaveLength(before + 1);
    expect(res.body.balance.reserved).toBe(0);
  });

  it('sağlayıcı hatası ve zaman aşımında kredi geri bırakılır; konuşmaya yazılmaz', async () => {
    const before = (await balance(A)).balance;
    const convs = (await api(A).get('/ai/conversations').expect(200)).body.items.length;
    platformReply = () => ({ status: 500, json: { error: 'iç ayrıntı' } });
    const err = await api(A).post('/ai/ask').send({ text: 'Neden?' }).expect(502);
    expect(err.body.code).toBe('AI_PROVIDER_PROVIDER_ERROR');
    expect(err.body.message).toContain('kredi düşülmedi');
    expect(JSON.stringify(err.body)).not.toContain('iç ayrıntı');
    platformReply = () => {
      throw new OwnKeyError('UNREACHABLE');
    };
    expect((await api(A).post('/ai/ask').send({ text: 'Yine?' }).expect(502)).body.code).toBe('AI_PROVIDER_UNREACHABLE');
    const after = await balance(A);
    expect(after.balance).toBe(before);
    expect(after.reserved).toBe(0);
    const released = await db.query("SELECT count(*)::int AS n FROM ai_call_holds WHERE account_id = $1 AND state = 'released'", [A.accountId]);
    // İki sorunun her birinde iki model denendi; dört ayırma da geri bırakıldı.
    expect(released.rows[0].n).toBe(4);
    expect((await api(A).get('/ai/conversations').expect(200)).body.items.length).toBe(convs);
  });

  it('görev varsayılan modeli: vardiya açıklaması ortamdaki modelle ve onun çarpanıyla', async () => {
    platformReply = () => claudeReply('Öneri kural tabanlıdır.', 2000, 200);
    const res = await api(A).post('/ai/shift-explain').send({ branchId: A.branchId, weekStart: mondayOf(new Date()) }).expect(200);
    expect((platformCalls.at(-1)!.body as any).model).toBe('claude-haiku-5-5');
    // 2000 + 600 = 2600 birim → 7 × 0,5 → 4 kredi
    expect(res.body.credits).toBe(4);
  });

  it('kaynak gösterimi: geçerli imler korunur, uydurulan im silinir, dayanak işaretlenir', async () => {
    platformReply = (r) => {
      const ctx = JSON.stringify((r.body as any).messages);
      expect(ctx).toContain('K1');
      expect((r.body as any).system).toContain('[K1]');
      return claudeReply('Belgede iki kalem var [K1]. Bir de tahmin [K4].', 300, 50);
    };
    const res = await api(A).post('/ai/ask').send({ text: 'Özetle', attachment: { name: 'fatura.csv', text: 'urun;tutar\nun;120\nyag;80' } }).expect(200);
    const answer = res.body.messages[1];
    expect(answer.content).toBe('Belgede iki kalem var [K1]. Bir de tahmin.');
    expect(answer.sources).toEqual([{ label: 'Eklenen belge: fatura.csv', path: '', ref: 'K1', cited: true }]);
    expect(answer.grounding).toBe('document');
    expect(typeof answer.asOf).toBe('string');
    // Hazır soru: panel verisine dayanır, kredi harcamaz.
    const preset = await api(A).post('/ai/ask').send({ text: 'Onay bekleyen neler var?', tool: 'pending_approvals' }).expect(200);
    expect(preset.body.messages[1]).toMatchObject({ grounding: 'data', credits: 0 });
    // Kayıttan yeniden okununca da aynı.
    const conv = await api(A).get(`/ai/conversations/${res.body.conversation.id}`).expect(200);
    expect(conv.body.messages[1]).toMatchObject({ grounding: 'document', sources: [{ ref: 'K1', cited: true }] });
  });

  describe('ilk model hata verince sıradaki dener', () => {
    const OPUS = 'claude-opus-5-5', HAIKU = 'claude-haiku-5-5';
    const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64)]);
    const modelOf = (r: HttpRequest) => (r.body as any).model as string;
    const usage = async (who: SignedUp) => (await db.query("SELECT amount, model FROM ai_credit_entries WHERE account_id = $1 AND kind = 'USAGE' ORDER BY created_at", [who.accountId])).rows;
    let F: SignedUp;
    const since = (n: number) => platformCalls.slice(n).map(modelOf);

    beforeAll(async () => {
      F = await signup(app, 'Yedek Kafe');
      for (const m of ['AI', 'FINANCE']) await api(F).put('/modules/' + m).send({ enabled: true }).expect(200);
    });

    it('sohbet: kredi yalnız yanıt veren modelden bir kez düşer; seçilen modelde ve modelin reddinde geçiş yok', async () => {
      const before = (await balance(F)).balance, from = platformCalls.length;
      platformReply = (r) => (modelOf(r) === OPUS ? { status: 529, json: {} } : claudeReply('Yedekten yanıt.', 4000, 400));
      const res = await api(F).post('/ai/ask').send({ text: 'Bu hafta neye bakmalıyım?' }).expect(200);
      expect(since(from)).toEqual([OPUS, HAIKU]);
      expect(res.body.messages[1]).toMatchObject({ content: 'Yedekten yanıt.', model: HAIKU, credits: 7 });
      expect(await usage(F)).toEqual([{ amount: -7, model: HAIKU }]);
      expect(await balance(F)).toMatchObject({ balance: before - 7, reserved: 0 });

      const picked = platformCalls.length;
      await api(F).post('/ai/ask').send({ text: 'Peki sonra?', model: OPUS }).expect(502);
      expect(since(picked)).toEqual([OPUS]);
      const refused = platformCalls.length;
      platformReply = () => { throw new OwnKeyError('REFUSED'); };
      await api(F).post('/ai/ask').send({ text: 'Peki ya bu?' }).expect(502);
      expect(since(refused)).toEqual([OPUS]);
      expect(await usage(F)).toHaveLength(1);
    });

    it('hesabın sırasında tek model varsa başkasına geçilmez', async () => {
      await api(F).put('/ai/settings').send({ taskModelOrder: { ASSISTANT: [OPUS] } }).expect(200);
      const from = platformCalls.length;
      platformReply = () => ({ status: 500, json: {} });
      await api(F).post('/ai/ask').send({ text: 'Neden?' }).expect(502);
      expect(since(from)).toEqual([OPUS]);
      await api(F).put('/ai/settings').send({ taskModelOrder: { ASSISTANT: [] } }).expect(200);
    });

    it('fatura okuma: ilk model okuyamayınca sıradaki okur, taslak ve düşüm bir tane', async () => {
      const from = platformCalls.length, spent = (await usage(F)).length;
      const doc = { documentNo: 'YDK2026000000001', documentDate: '2026-01-15', supplierName: 'Yedek Gıda', lines: [{ productName: 'Un', quantity: 2, unit: 'Kg', unitPrice: 5_000, vatRate: 1 }], expectedTotal: 10_100 };
      platformReply = (r) => claudeReply(modelOf(r) === OPUS ? '{"lines":[]}' : JSON.stringify(doc), 1000, 100);
      const res = await api(F).post('/ai/invoice-draft').query({ branchId: F.branchId, kind: 'PURCHASE' }).attach('file', PNG, { filename: 'fis.png', contentType: 'image/png' }).expect(200);
      expect(since(from)).toEqual([OPUS, HAIKU]);
      expect(res.body).toMatchObject({ result: { status: 'APPLIED' }, reading: { documentNo: doc.documentNo, model: HAIKU } });
      expect((await db.query('SELECT count(*)::int AS n FROM ledger_invoices WHERE account_id = $1', [F.accountId])).rows[0].n).toBe(1);
      const rows = await usage(F);
      expect(rows).toHaveLength(spent + 1);
      expect(rows.at(-1).model).toBe(HAIKU);
    });

    it('kendi anahtarı: görevin modeli hata verince ana model yanıtlar, kredi düşmez', async () => {
      ownReply = () => ({ status: 200, json: { id: OPUS } });
      await api(F).put('/ai/own-keys/claude').send({ apiKey: OWN_KEY, model: OPUS, taskModels: { ASSISTANT: HAIKU }, activate: true }).expect(200);
      const from = ownCalls.length, spent = (await usage(F)).length;
      ownReply = (r) => (modelOf(r) === HAIKU ? { status: 429, json: {} } : claudeReply('Ana modelden.', 10, 10));
      const res = await api(F).post('/ai/ask').send({ text: 'Nasıl gidiyor?' }).expect(200);
      expect(ownCalls.slice(from).map(modelOf)).toEqual([HAIKU, OPUS]);
      expect(res.body.messages[1]).toMatchObject({ content: 'Ana modelden.', model: OPUS, credits: 0 });
      expect(await usage(F)).toHaveLength(spent);
      expect((await api(F).get('/ai/own-keys').expect(200)).body.providers[0]).toMatchObject({ status: 'OK' });
    });
  });

  describe('kendi anahtarda aylık harcama tavanı', () => {
    beforeAll(async () => {
      ownReply = () => ({ status: 200, json: { id: 'claude-opus-5-5' } });
      await api(K).put('/ai/own-keys/claude').send({ apiKey: OWN_KEY, model: 'claude-opus-5-5', activate: true }).expect(200);
    });

    it('yalnız yönetici; tavan fiyat ister; değerler doğrulanır', async () => {
      await as(app, staffToken, K.accountId).put('/ai/own-keys/claude/cap').send({ monthlyCapUsd: 5 }).expect(403);
      const noPrice = await api(K).put('/ai/own-keys/claude/cap').send({ monthlyCapUsd: 5 }).expect(400);
      expect(noPrice.body.message).toContain('fiyat');
      await api(K).put('/ai/own-keys/claude/cap').send({ monthlyCapUsd: -1, inputPricePerMillionUsd: 3, outputPricePerMillionUsd: 15 }).expect(400);
      await api(K).put('/ai/own-keys/claude/cap').send({ monthlyCapUsd: 1, inputPricePerMillionUsd: 3, outputPricePerMillionUsd: 15, warnPercent: 100 }).expect(400);
      await api(K).put('/ai/own-keys/openai/cap').send({ monthlyCapUsd: 1, inputPricePerMillionUsd: 3, outputPricePerMillionUsd: 15 }).expect(404);
      await api(A).put('/ai/own-keys/claude/cap').send({ monthlyCapUsd: 1, inputPricePerMillionUsd: 3, outputPricePerMillionUsd: 15 }).expect(404);
    });

    it('harcama sayılır; eşikte ve tavanda yöneticiye bildirim; tavan dolunca istek sağlayıcıya gitmez', async () => {
      const set = await api(K).put('/ai/own-keys/claude/cap').send({ monthlyCapUsd: 0.01, inputPricePerMillionUsd: 3, outputPricePerMillionUsd: 15, warnPercent: 50 }).expect(200);
      expect(set.body.providers[0].cap).toMatchObject({ monthlyCapUsd: 0.01, inputPricePerMillionUsd: 3, outputPricePerMillionUsd: 15, warnPercent: 50, spentUsd: 0, reached: false });
      // Her istek 1000 girdi + 100 çıktı = 0,0045 $ (tavan 0,01 $).
      ownReply = () => claudeReply('Tamam.', 1000, 100);
      const first = await api(K).post('/ai/ask').send({ text: 'Birinci soru' }).expect(200);
      expect(first.body.credits).toBe(0);
      const kinds = async () =>
        (await db.query("SELECT kind FROM notifications WHERE account_id = $1 AND kind LIKE 'AI_OWN_KEY_CAP%' ORDER BY created_at", [K.accountId])).rows.map((r) => r.kind);
      expect(await kinds()).toEqual([]);
      await api(K).post('/ai/ask').send({ text: 'İkinci soru' }).expect(200);
      expect(await kinds()).toEqual(['AI_OWN_KEY_CAP_NEAR']);
      await api(K).post('/ai/ask').send({ text: 'Üçüncü soru' }).expect(200);
      expect(await kinds()).toEqual(['AI_OWN_KEY_CAP_NEAR', 'AI_OWN_KEY_CAP_REACHED']);
      const list = await api(K).get('/ai/own-keys').expect(200);
      expect(list.body.providers[0].cap).toMatchObject({ reached: true, percent: 135 });
      const callsBefore = ownCalls.length;
      const blocked = await api(K).post('/ai/ask').send({ text: 'Dördüncü soru' }).expect(429);
      expect(blocked.body.code).toBe('AI_OWN_KEY_CAP');
      expect(ownCalls.length).toBe(callsBefore);
      // Tavana takılan istek sessizce platform kredisine düşmez.
      expect(platformCalls.every((c) => c.headers['x-api-key'] !== OWN_KEY)).toBe(true);
      // Hazır sorular çalışmaya devam eder.
      await api(K).post('/ai/ask').send({ text: 'Onay bekleyen neler var?', tool: 'pending_approvals' }).expect(200);
      // Tavanı yükseltmek kilidi açar; tavan kaldırılabilir.
      await api(K).put('/ai/own-keys/claude/cap').send({ monthlyCapUsd: 1, inputPricePerMillionUsd: 3, outputPricePerMillionUsd: 15 }).expect(200);
      await api(K).post('/ai/ask').send({ text: 'Beşinci soru' }).expect(200);
      const off = await api(K).put('/ai/own-keys/claude/cap').send({ monthlyCapUsd: null }).expect(200);
      expect(off.body.providers[0].cap.monthlyCapUsd).toBeNull();
      const audit = await db.query("SELECT count(*)::int AS n FROM audit_logs WHERE account_id = $1 AND action = 'ai.own_key_cap_set'", [K.accountId]);
      expect(audit.rows[0].n).toBe(3);
    });
  });
});

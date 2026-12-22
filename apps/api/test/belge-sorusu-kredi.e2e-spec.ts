/**
 * Dosyaya soru: para, yarış ve sonuç kesinliği. Onaylanan azami tutar hiç
 * aşılmaz, yanıt kaydedilmeden kredi düşmez, bir onay en çok bir kez çalışır.
 * Sahte sağlayıcı kullanılır; dışarıya bağlanılmaz.
 */
import type { INestApplication } from '@nestjs/common';
import type { Client } from 'pg';

import { AiService } from '../src/ai/ai.service';
import { creditPeriod } from '../src/ai/credits';
import { AI_PROVIDER, type AiDocumentAnswer, type AiDocumentQuestionInput, FakeAiProvider, platformError } from '../src/ai/provider';
import * as questionFile from '../src/ai/question-file';
import { PrismaService } from '../src/db/prisma.service';
import type { SignedUp } from './helpers';
import { aiAccount, appWithAi, type Ask, holdRow, kit, member, openDb, pdf, photo, setBalance, usageRows } from './belge-sorusu-kit';
import { manyScans } from './cok-taramali-jpeg';

describe('dosyaya soru: kredi ve yarış', () => {
  let app: INestApplication;
  let db: Client;
  let k: ReturnType<typeof kit>;
  let fake: FakeAiProvider;
  let ask: jest.SpyInstance<Promise<AiDocumentAnswer>, [AiDocumentQuestionInput]>;
  let ai: AiService;
  let A: SignedUp & { membershipId: string };
  let img: Buffer;
  let doc: Buffer;
  const answer = (o: Partial<AiDocumentAnswer> = {}): AiDocumentAnswer => ({ text: 'Belgede kira bedeli yazıyor.', model: 'fake-dengeli', inputUnits: 1500, outputUnits: 100, truncated: false, ...o });
  const messages = async (who: { accountId: string }) => (await db.query('SELECT count(*)::int AS n FROM ai_messages WHERE account_id = $1', [who.accountId])).rows[0].n;
  const fresh = (name: string) => aiAccount(app, db, name);

  beforeAll(async () => {
    app = await appWithAi({ AI_DRIVER: 'fake' });
    db = await openDb();
    k = kit(app);
    fake = app.get(AI_PROVIDER);
    ai = app.get(AiService);
    img = await photo();
    doc = await pdf(2);
    A = await fresh('Belge Kafe');
  });
  beforeEach(() => {
    ask = jest.spyOn(fake, 'askDocument').mockImplementation(async () => answer());
  });
  afterEach(() => {
    jest.restoreAllMocks();
    ai.now = () => new Date();
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  it('denetim ücretsizdir: sağlayıcı çağrılmaz, konuşma ve kullanım yazılmaz, bakiye ayrılmaz', async () => {
    const before = await k.wallet(A);
    const q = (await k.quote(A, { file: img, text: 'Ne yazıyor?' }).expect(200)).body;
    expect(q).toMatchObject({ status: 'QUOTED', blocked: null, message: null, expiresInSec: 600, model: { key: 'fake-dengeli', label: 'Deneme Dengeli' }, me: before.me, balance: before.balance });
    expect(q.maxCredits).toBeGreaterThan(20);
    expect(new Date(q.expiresAt).getTime()).toBeGreaterThan(Date.now() + 590_000);
    expect(ask).not.toHaveBeenCalled();
    expect(await usageRows(db, A)).toEqual([]);
    expect(await messages(A)).toBe(0);
    expect((await k.wallet(A)).balance).toEqual(before.balance);
    expect((await k.status(A, q.approvalId).expect(200)).body).toMatchObject({ approvalId: q.approvalId, status: 'QUOTED', credits: 0, conversationId: null, maxCredits: q.maxCredits });
  });

  it.each([['fotoğraf', 'image/jpeg'], ['PDF', 'application/pdf']])('%s: tek kullanım hareketi; düşülen, mesaj ve bakiye aynı sayıyı söyler', async (_n, mimeType) => {
    const before = (await k.wallet(A)).balance.balance;
    const rows = (await usageRows(db, A)).length;
    const { q, res } = await k.approve(A, { file: mimeType === 'image/jpeg' ? img : doc, mimeType, text: 'Kira ne kadar?' });
    expect(res.status).toBe(200);
    // 1500 girdi + 3 × 100 çıktı = 1800 birim → 5 kredi
    expect(res.body).toMatchObject({ approvalId: q.approvalId, status: 'DONE', credits: 5, maxCredits: q.maxCredits, expiresInSec: 0 });
    const conv = (await k.api(A).get(`/ai/conversations/${res.body.conversationId}`).expect(200)).body;
    expect(conv.creditsUsed).toBe(5);
    expect(conv.messages[1]).toMatchObject({ role: 'ASSISTANT', credits: 5, intent: 'document', grounding: 'document', asOf: null, sources: [], model: 'fake-dengeli' });
    const usage = await usageRows(db, A);
    expect(usage).toHaveLength(rows + 1);
    expect(usage.at(-1)).toMatchObject({ amount: -5, feature: 'DOCUMENT', model: 'fake-dengeli', conversation_id: res.body.conversationId, unique_key: `call:${q.approvalId}`, membership_id: A.membershipId });
    expect((await k.wallet(A)).balance).toMatchObject({ balance: before - 5, reserved: 0 });
    expect(await holdRow(db, q.approvalId)).toMatchObject({ state: 'charged', charged: 5, request_hash: null });
  });

  it('sağlayıcı çok daha fazlasını bildirse de düşülen, onaylanan tutarı aşmaz', async () => {
    ask.mockResolvedValue(answer({ inputUnits: 900_000, outputUnits: 90_000 }));
    const before = (await k.wallet(A)).balance.balance;
    const { q, res } = await k.approve(A, { file: img, text: 'Hepsini anlat' });
    expect(res.body.credits).toBe(q.maxCredits);
    expect((await k.wallet(A)).balance.balance).toBe(before - q.maxCredits);
  });

  it('sağlayıcı sıfır birim bildirirse en az 1 kredi düşer', async () => {
    ask.mockResolvedValue(answer({ inputUnits: 0, outputUnits: 0 }));
    expect((await k.approve(A, { file: img, text: 'Sıfır' })).res.body.credits).toBe(1);
  });

  it('aynı onay on kez aynı anda: tek sağlayıcı çağrısı, tek düşüm; bakiye tam yetse de 402 yok', async () => {
    const B = await fresh('Yarış Kafe');
    const a: Ask = { file: img, text: 'Yarış sorusu' };
    const q = (await k.quote(B, a).expect(200)).body;
    await setBalance(db, k, B, q.maxCredits);
    ask.mockImplementation(async () => {
      await new Promise((r) => setTimeout(r, 400));
      return answer({ inputUnits: 900_000 });
    });
    const all = await Promise.all(Array.from({ length: 10 }, () => k.run(B, q.approvalId, a, q.maxCredits)));
    expect(ask).toHaveBeenCalledTimes(1);
    const codes = all.map((r) => (r.status === 200 ? r.body.status : r.body.code));
    expect(codes.filter((c) => c === 'DONE').length).toBeGreaterThanOrEqual(1);
    expect(codes.filter((c) => c !== 'DONE' && c !== 'AI_APPROVAL_RUNNING')).toEqual([]);
    const running = all.find((r) => r.status === 409);
    if (running) expect(running.body).toMatchObject({ approvalId: q.approvalId, expiresAt: expect.any(String), expiresInSec: expect.any(Number) });
    expect(await usageRows(db, B)).toHaveLength(1);
    expect((await k.wallet(B)).balance.balance).toBe(0);
    // Bittikten sonra yinelemek aynı sonucu verir: çağrı, düşüm ve mesaj eklenmez; kredi bitmiş olsa da.
    const again = await k.run(B, q.approvalId, a, q.maxCredits).expect(200);
    expect(again.body).toMatchObject({ status: 'DONE', credits: q.maxCredits, conversationId: all.find((r) => r.status === 200)!.body.conversationId });
    expect(ask).toHaveBeenCalledTimes(1);
    expect(await messages(B)).toBe(2);
  });

  it('iki ayrı onay, bakiye yalnız birine yeter: ikincisi 402 alır ve sağlayıcıya gitmez', async () => {
    const B = await fresh('Tek Kredi Kafe');
    const [a, b]: Ask[] = [{ file: img, text: 'Birinci' }, { file: img, text: 'İkincis' }];
    const qa = (await k.quote(B, a).expect(200)).body;
    const qb = (await k.quote(B, b).expect(200)).body;
    await setBalance(db, k, B, qa.maxCredits);
    ask.mockImplementation(async () => {
      await new Promise((r) => setTimeout(r, 500));
      return answer();
    });
    const res = await Promise.all([k.run(B, qa.approvalId, a, qa.maxCredits), k.run(B, qb.approvalId, b, qb.maxCredits)]);
    expect(res.map((r) => r.status).sort()).toEqual([200, 402]);
    expect(res.find((r) => r.status === 402)!.body.code).toBe('AI_CREDITS_EXHAUSTED');
    expect(ask).toHaveBeenCalledTimes(1);
    // Reddedilen onay kapanmadı; hâlâ kullanılabilir durumda.
    const loser = res[0].status === 402 ? qa : qb;
    expect((await k.status(B, loser.approvalId).expect(200)).body.status).toBe('QUOTED');
  });

  it('bakiye ya da kişi sınırı azami tutara yetmezse onay açılmaz; ek kredi sayılır', async () => {
    const B = await fresh('Az Kredi Kafe');
    await setBalance(db, k, B, 5);
    const q = (await k.quote(B, { file: img, text: 'Yetmez' }).expect(200)).body;
    expect(q).toMatchObject({ approvalId: null, status: 'BLOCKED', blocked: 'CREDITS', expiresAt: null, expiresInSec: null, message: expect.any(String) });
    expect(q.maxCredits).toBeGreaterThan(5);
    // Aylık kısım bitse de ek kredi yeter.
    await db.query(`DELETE FROM ai_credit_entries WHERE account_id = $1 AND kind = 'ADJUSTMENT'`, [B.accountId]);
    await db.query(`INSERT INTO ai_credit_entries (id, account_id, kind, amount, period, feature) VALUES (gen_random_uuid(), $1, 'USAGE', -500, $2, 'ASSISTANT')`, [B.accountId, creditPeriod(new Date())]);
    await setBalance(db, k, B, 100);
    const extra = (await k.wallet(B)).balance;
    expect(extra).toMatchObject({ balance: 100, extra: 100 });
    expect((await k.quote(B, { file: img, text: 'Yeter' }).expect(200)).body.status).toBe('QUOTED');
    await k.api(B).put('/ai/settings').send({ perUserMonthlyLimit: 10 }).expect(200);
    expect((await k.quote(B, { file: img, text: 'Sınır' }).expect(200)).body).toMatchObject({ status: 'BLOCKED', blocked: 'USER_LIMIT', approvalId: null, me: { used: 0, limit: 10 } });
    await setBalance(db, k, B, 1);
    expect((await k.quote(B, { file: img, text: 'İkisi' }).expect(200)).body.blocked).toBe('CREDITS');
  });

  it('kişi sınırı denetimden sonra düşerse 429; onay süresi dolana dek geçerli kalır', async () => {
    const B = await fresh('Sınır Kafe');
    const a: Ask = { file: img, text: 'Sınır sonradan' };
    const q = (await k.quote(B, a).expect(200)).body;
    await k.api(B).put('/ai/settings').send({ perUserMonthlyLimit: q.maxCredits - 1 }).expect(200);
    expect((await k.run(B, q.approvalId, a, q.maxCredits).expect(429)).body.code).toBe('AI_USER_LIMIT');
    expect(ask).not.toHaveBeenCalled();
    await k.api(B).put('/ai/settings').send({ perUserMonthlyLimit: q.maxCredits }).expect(200);
    await k.run(B, q.approvalId, a, q.maxCredits).expect(200);
  });

  it('istemci çağrı sürerken koparsa iş biter ve durum ucu sonucu verir', async () => {
    const a: Ask = { file: img, text: 'Kopan istek' };
    const q = (await k.quote(A, a).expect(200)).body;
    let entered!: () => void;
    const inside = new Promise<void>((r) => { entered = r; });
    ask.mockImplementation(async () => {
      entered();
      await new Promise((r) => setTimeout(r, 500));
      return answer();
    });
    const req = k.run(A, q.approvalId, a, q.maxCredits);
    const gone = new Promise<void>((r) => { req.end(() => r()); });
    await inside;
    expect((await k.status(A, q.approvalId).expect(200)).body).toMatchObject({ status: 'RUNNING', credits: 0, conversationId: null });
    req.abort();
    let s: any;
    for (let i = 0; i < 40 && s?.status !== 'DONE'; i++) {
      await new Promise((r) => setTimeout(r, 100));
      s = (await k.status(A, q.approvalId).expect(200)).body;
    }
    expect(s).toMatchObject({ status: 'DONE', credits: 5, conversationId: expect.any(String) });
    void gone;
  });

  it('sağlayıcı hatası, ret, boş yanıt: iade edilir, mesaj ve hareket yazılmaz, onay kapanır', async () => {
    const before = await k.wallet(A);
    const rows = (await usageRows(db, A)).length;
    const msgs = await messages(A);
    const cases: [() => Promise<AiDocumentAnswer>, string][] = [
      [async () => { throw platformError('UNREACHABLE'); }, 'AI_PROVIDER_UNREACHABLE'],
      [async () => { throw platformError('PROVIDER_ERROR'); }, 'AI_PROVIDER_PROVIDER_ERROR'],
      [async () => { throw platformError('REFUSED'); }, 'AI_PROVIDER_REFUSED'],
      [async () => answer({ text: ' \u0000 [K1] ' }), 'AI_PROVIDER_EMPTY_RESPONSE'],
    ];
    for (const [impl, code] of cases) {
      ask.mockImplementationOnce(impl);
      const a: Ask = { file: img, text: `Hata ${code}` };
      const { q, res } = await k.approve(A, a);
      expect([res.status, res.body.code]).toEqual([502, code]);
      expect((await k.status(A, q.approvalId).expect(200)).body).toMatchObject({ status: 'FAILED', credits: 0, conversationId: null, expiresInSec: 0 });
      expect((await k.run(A, q.approvalId, a, q.maxCredits).expect(409)).body.code).toBe('AI_APPROVAL_CLOSED');
    }
    expect(ask).toHaveBeenCalledTimes(cases.length);
    expect((await k.wallet(A)).balance).toEqual(before.balance);
    expect(await usageRows(db, A)).toHaveLength(rows);
    expect(await messages(A)).toBe(msgs);
  });

  it('PDF sayımı hata verirse ya da bütçeyi aşarsa soru gönderilmez, kredi iade edilir', async () => {
    const before = (await k.wallet(A)).balance;
    const count = jest.spyOn(fake, 'countDocument').mockRejectedValueOnce(platformError('UNREACHABLE'));
    const a: Ask = { file: doc, mimeType: 'application/pdf', text: 'Sayılamaz' };
    const one = await k.approve(A, a);
    expect([one.res.status, one.res.body.code]).toEqual([502, 'AI_PROVIDER_UNREACHABLE']);
    count.mockResolvedValueOnce({ inputUnits: 999_999 });
    const two = await k.approve(A, a);
    expect(two.res.status).toBe(422);
    expect(two.res.body).toMatchObject({ code: 'AI_FILE_LIMIT', limit: 'PDF_TOKENS', min: null, actual: 999_999, max: expect.any(Number) });
    expect((await k.status(A, two.q.approvalId).expect(200)).body.status).toBe('FAILED');
    expect(ask).not.toHaveBeenCalled();
    expect((await k.wallet(A)).balance).toEqual(before);
  });

  it('son kayıt başarısız olursa hiçbir parça kalmaz: mesaj yok, hareket yok, kredi geri', async () => {
    const before = (await k.wallet(A)).balance;
    const msgs = await messages(A);
    const convs = (await db.query('SELECT count(*)::int AS n FROM ai_conversations WHERE account_id = $1', [A.accountId])).rows[0].n;
    await db.query(`CREATE FUNCTION test_mesaj_engeli() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.role = 'ASSISTANT' THEN RAISE EXCEPTION 'test'; END IF; RETURN NEW; END $$`);
    await db.query('CREATE TRIGGER test_mesaj_engeli BEFORE INSERT ON ai_messages FOR EACH ROW EXECUTE FUNCTION test_mesaj_engeli()');
    let q: any, res: any;
    try {
      ({ q, res } = await k.approve(A, { file: img, text: 'Kaydedilemeyen' }));
    } finally {
      await db.query('DROP TRIGGER test_mesaj_engeli ON ai_messages');
      await db.query('DROP FUNCTION test_mesaj_engeli()');
    }
    expect(res.status).toBe(500);
    expect((await k.status(A, q.approvalId).expect(200)).body).toMatchObject({ status: 'FAILED', credits: 0 });
    expect(await holdRow(db, q.approvalId)).toMatchObject({ state: 'released', charged: null });
    expect(await messages(A)).toBe(msgs);
    expect((await db.query('SELECT count(*)::int AS n FROM ai_conversations WHERE account_id = $1', [A.accountId])).rows[0].n).toBe(convs);
    expect((await k.wallet(A)).balance).toEqual(before);
  });

  it('son kayıt yazıldı ama onayı kaybolduysa yanıt DONE olur, 500 değil', async () => {
    const prisma = app.get(PrismaService);
    const original = prisma.run.bind(prisma);
    let lost = 0;
    jest.spyOn(prisma, 'run').mockImplementation(async (ctx: any, fn: any, opts: any) => {
      const r = await original(ctx, fn, opts);
      if (opts?.timeoutMs === 15_000) {
        lost += 1;
        throw new Error('bağlantı koptu');
      }
      return r as any;
    });
    const { q, res } = await k.approve(A, { file: img, text: 'Onayı kaybolan' });
    expect(lost).toBe(1);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ approvalId: q.approvalId, status: 'DONE', credits: 5 });
    expect((await usageRows(db, A)).filter((u) => u.unique_key === `call:${q.approvalId}`)).toHaveLength(1);
  });

  it('10 dakikadan sonra gelen yanıt atılır: FAILED, düşüm ve mesaj yok', async () => {
    const msgs = await messages(A);
    const before = (await k.wallet(A)).balance;
    ask.mockImplementation(async () => {
      const late = Date.now() + 11 * 60_000;
      ai.now = () => new Date(late);
      return answer();
    });
    const { q, res } = await k.approve(A, { file: img, text: 'Geç kalan' });
    expect([res.status, res.body.code]).toEqual([409, 'AI_APPROVAL_CLOSED']);
    expect((await k.status(A, q.approvalId).expect(200)).body).toMatchObject({ status: 'FAILED', credits: 0 });
    ai.now = () => new Date();
    expect(await messages(A)).toBe(msgs);
    expect((await k.wallet(A)).balance).toEqual(before);
  });

  it('süresi geçen onay çalışmaz; bir günden eski onaylar yeni denetimde silinir', async () => {
    const B = await fresh('Eski Onay Kafe');
    const a: Ask = { file: img, text: 'Bekleyen' };
    const q = (await k.quote(B, a).expect(200)).body;
    const t0 = Date.now();
    ai.now = () => new Date(t0 + 601_000);
    expect((await k.status(B, q.approvalId).expect(200)).body).toMatchObject({ status: 'EXPIRED', expiresInSec: 0 });
    expect((await k.run(B, q.approvalId, a, q.maxCredits).expect(409)).body.code).toBe('AI_APPROVAL_EXPIRED');
    expect(ask).not.toHaveBeenCalled();
    ai.now = () => new Date(t0 + 25 * 3_600_000);
    await k.quote(B, { file: img, text: 'Yeni' }).expect(200);
    await k.status(B, q.approvalId).expect(404);
  });

  it('ay denetimle çalıştırma arasında değişirse yeni ayın kredisi yazılır ve iş yürür', async () => {
    const B = await fresh('Ay Dönümü Kafe');
    const a: Ask = { file: img, text: 'Ay dönümü' };
    ai.now = () => new Date('2027-03-31T20:55:00.000Z');
    const q = (await k.quote(B, a).expect(200)).body;
    ai.now = () => new Date('2027-03-31T21:01:00.000Z');
    const res = await k.run(B, q.approvalId, a, q.maxCredits).expect(200);
    expect(res.body.status).toBe('DONE');
    expect(await usageRows(db, B)).toEqual([expect.objectContaining({ period: '2027-04', amount: -5 })]);
    expect((await k.wallet(B)).balance).toMatchObject({ balance: 495, period: '2027-04' });
  });

  it('ay çalıştırmayla yanıt arasında değişirse tutarın tamamı eski aydan düşer', async () => {
    const B = await fresh('Gece Yarısı Kafe');
    ai.now = () => new Date('2027-03-31T20:58:00.000Z');
    ask.mockImplementation(async () => {
      ai.now = () => new Date('2027-03-31T21:02:00.000Z');
      return answer({ inputUnits: 4000 });
    });
    const { res } = await k.approve(B, { file: img, text: 'Gece yarısı' });
    // 4000 + 300 = 4300 birim → 11 kredi; yeni ayın kredisi henüz yazılmamış olsa da eksilmez.
    expect(res.body).toMatchObject({ status: 'DONE', credits: 11 });
    expect(await usageRows(db, B)).toEqual([expect.objectContaining({ period: '2027-03', amount: -11 })]);
    const entries = (await db.query(`SELECT kind, amount, period FROM ai_credit_entries WHERE account_id = $1 AND kind = 'EXPIRY'`, [B.accountId])).rows;
    expect(entries).toEqual([{ kind: 'EXPIRY', amount: -489, period: '2027-03' }]);
    expect(creditPeriod(ai.now())).toBe('2027-04');
    expect((await k.wallet(B)).balance.balance).toBe(500);
  });

  it('fiyatı belirleyen çarpan değişir ya da model kalkarsa 409; sağlayıcıya gidilmez', async () => {
    const a: Ask = { file: img, text: 'Fiyat değişti' };
    const q = (await k.quote(A, a).expect(200)).body;
    const models = fake.models();
    const m = jest.spyOn(fake, 'models').mockReturnValue(models.map((x) => ({ ...x, creditMultiplier: x.creditMultiplier / 2 })));
    expect((await k.run(A, q.approvalId, a, q.maxCredits).expect(409)).body.code).toBe('AI_PRICE_CHANGED');
    m.mockReturnValue(models.filter((x) => x.key !== 'fake-dengeli'));
    expect((await k.run(A, q.approvalId, a, q.maxCredits).expect(409)).body.code).toBe('AI_PRICE_CHANGED');
    expect(ask).not.toHaveBeenCalled();
    expect((await k.status(A, q.approvalId).expect(200)).body.status).toBe('QUOTED');
  });

  it('yazılı azami tutar ve model onaydan gelir; pahalı model kendi çarpanıyla fiyatlanır', async () => {
    const base = (await k.quote(A, { file: img, text: 'Model farkı' }).expect(200)).body;
    const a: Ask = { file: img, text: 'Model farkı', model: 'fake-derin' };
    const { q, res } = await k.approve(A, a);
    expect(q.maxCredits).toBe(base.maxCredits * 3);
    expect(res.body.credits).toBe(15);
    expect(ask.mock.calls[0]![0].model).toBe('fake-derin');
  });

  it('bir üyenin çalışan işi kendi kişi sınırından düşer, başkasınınkinden düşmez', async () => {
    const B = await fresh('Ekip Kafe');
    const m = await member(app, B, 'Şube Müdürü');
    let during: any[] = [];
    ask.mockImplementation(async () => {
      during = [(await k.wallet(B)).me.used, (await k.wallet(m)).me.used, (await k.wallet(B)).balance.reserved];
      return answer();
    });
    const { q } = await k.approve(m, { file: img, text: 'Ekip sorusu' });
    expect(during).toEqual([0, q.maxCredits, q.maxCredits]);
  });

  it('kişi sınırında kullanılmış ve ayrılmış kredi sayılır: iki onaydan yalnız biri çalışır, sonraki denetim engellenir', async () => {
    const B = await fresh('Kişi Payı Kafe');
    const [a, b]: Ask[] = [{ file: img, text: 'Birinci' }, { file: img, text: 'İkincis' }];
    const qa = (await k.quote(B, a).expect(200)).body;
    const qb = (await k.quote(B, b).expect(200)).body;
    const limit = qa.maxCredits + 3;
    await k.api(B).put('/ai/settings').send({ perUserMonthlyLimit: limit }).expect(200);
    ask.mockImplementation(async () => {
      await new Promise((r) => setTimeout(r, 500));
      return answer();
    });
    const res = await Promise.all([k.run(B, qa.approvalId, a, qa.maxCredits), k.run(B, qb.approvalId, b, qb.maxCredits)]);
    expect(res.map((r) => r.status).sort()).toEqual([200, 429]);
    expect(res.find((r) => r.status === 429)!.body.code).toBe('AI_USER_LIMIT');
    expect(ask).toHaveBeenCalledTimes(1);
    expect((await k.quote(B, a).expect(200)).body).toMatchObject({ status: 'BLOCKED', blocked: 'USER_LIMIT', approvalId: null, me: { used: 5, limit } });
  });

  it('onayın son saniyelerinde başlayan iş yeni 10 dakika alır; yanıtı kaybolmaz', async () => {
    const B = await fresh('Son Saniye Kafe');
    const a: Ask = { file: img, text: 'Son saniyede' };
    const t0 = Date.now();
    ai.now = () => new Date(t0);
    const q = (await k.quote(B, a).expect(200)).body;
    ai.now = () => new Date(t0 + 595_000);
    let during: any;
    ask.mockImplementation(async () => {
      during = (await k.status(B, q.approvalId).expect(200)).body;
      ai.now = () => new Date(t0 + 700_000);
      return answer();
    });
    expect((await k.run(B, q.approvalId, a, q.maxCredits).expect(200)).body).toMatchObject({ status: 'DONE', credits: 5 });
    expect(during).toMatchObject({ status: 'RUNNING', expiresInSec: 600, expiresAt: new Date(t0 + 1_195_000).toISOString() });
  });

  it('dosya sorusu krediyi uyarı eşiğinin altına indirirse yöneticiye tek bildirim gider', async () => {
    const B = await fresh('Eşik Kafe');
    const low = async () => (await db.query(`SELECT count(*)::int AS n FROM notifications WHERE account_id = $1 AND kind = 'AI_CREDITS_LOW'`, [B.accountId])).rows[0].n;
    await setBalance(db, k, B, 103);
    expect(await low()).toBe(0);
    for (const text of ['Eşiği geçen', 'Eşiğin altında']) expect((await k.approve(B, { file: img, text })).res.status).toBe(200);
    expect(await low()).toBe(1);
  });

  it('çağrı sırasında bırakılan onay sonradan düşüm yapamaz', async () => {
    const B = await fresh('Bırakılan Kafe');
    ask.mockImplementation(async () => {
      await db.query(`UPDATE ai_call_holds SET state = 'released', finished_at = now() WHERE account_id = $1 AND state = 'reserved'`, [B.accountId]);
      return answer();
    });
    const { q, res } = await k.approve(B, { file: img, text: 'Bırakılan' });
    expect([res.status, res.body.code]).toEqual([409, 'AI_APPROVAL_CLOSED']);
    expect(await usageRows(db, B)).toEqual([]);
    expect(await messages(B)).toBe(0);
    expect((await k.status(B, q.approvalId).expect(200)).body).toMatchObject({ status: 'FAILED', credits: 0 });
  });

  it('başlığın kesildiği yere emoji denk gelince yanıt kaybolmaz: dosya sorusu ve serbest soru', async () => {
    const B = await fresh('Emoji Kafe');
    const text = `${'a'.repeat(56)}😀 bu fişte ne yazıyor?`;
    const { res } = await k.approve(B, { file: img, text });
    expect(res.status).toBe(200);
    const free = await k.api(B).post('/ai/ask').send({ text });
    expect(free.status).toBe(200);
    for (const id of [res.body.conversationId, free.body.conversation.id]) {
      expect((await k.api(B).get(`/ai/conversations/${id}`).expect(200)).body.title).toBe(`${'a'.repeat(56)}😀...`);
    }
  });

  it('aynı onayın dosyası hazırlanırken gelen ikinci istek dosyayı açmadan 409 alır; durum RUNNING görünür', async () => {
    const B = await fresh('Hazırlık Kafe');
    const a: Ask = { file: img, text: 'Hazırlanan' };
    const q = (await k.quote(B, a).expect(200)).body;
    const original = questionFile.prepareFile;
    let open!: () => void;
    let entered!: () => void;
    const gate = new Promise<void>((r) => { open = r; });
    const inside = new Promise<void>((r) => { entered = r; });
    const prepare = jest.spyOn(questionFile, 'prepareFile').mockImplementation(async (mime, bytes) => {
      entered();
      await gate;
      return original(mime, bytes);
    });
    const first = k.run(B, q.approvalId, a, q.maxCredits).then((r) => r);
    await inside;
    const others = Promise.all([1, 2, 3].map(() => k.run(B, q.approvalId, a, q.maxCredits)));
    const late = await Promise.race([others, new Promise<null>((r) => setTimeout(() => r(null), 5_000))]);
    const seen = (await k.status(B, q.approvalId).expect(200)).body;
    open();
    expect((await first).status).toBe(200);
    await others;
    expect(late?.map((r) => [r.status, r.body.code])).toEqual(Array(3).fill([409, 'AI_APPROVAL_RUNNING']));
    expect(late![0]!.body).toMatchObject({ approvalId: q.approvalId, expiresAt: expect.any(String), expiresInSec: 600 });
    expect(seen).toMatchObject({ status: 'RUNNING', credits: 0, conversationId: null, maxCredits: q.maxCredits, expiresInSec: 600 });
    expect(prepare).toHaveBeenCalledTimes(1);
    expect(ask).toHaveBeenCalledTimes(1);
    expect((await k.status(B, q.approvalId).expect(200)).body.status).toBe('DONE');
  });

  it('binlerce taramalı JPEG açılmadan reddedilir; onay kapanmaz, sağlayıcıya gidilmez', async () => {
    const B = await fresh('Tarama Kafe');
    const a: Ask = { file: manyScans(400, 1000), text: 'Tarama' };
    const q = (await k.quote(B, a).expect(200)).body;
    for (let i = 0; i < 2; i++) expect((await k.run(B, q.approvalId, a, q.maxCredits).expect(422)).body.code).toBe('AI_FILE_UNREADABLE');
    expect(ask).not.toHaveBeenCalled();
    expect((await k.status(B, q.approvalId).expect(200)).body).toMatchObject({ status: 'QUOTED', credits: 0 });
  });
});

/**
 * Ay sonu önerisi: ay kapanınca izinli kişiye bir kez gider, sayıları ay
 * raporlarıyla aynıdır, kredi en çok bir kez düşer. Gerçek sağlayıcıya gidilmez.
 */
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';

import type { HttpRequest, HttpResponse } from '../src/ai/own-key/providers';
import { AiService } from '../src/ai/ai.service';
import { MonthlyAdviceService } from '../src/ai/monthly-advice.service';
import { AI_PROVIDER, PlatformAiProvider } from '../src/ai/provider';
import { MONTHLY_KIND } from '../src/notifications/assistant-monthly';
import { NotificationsService } from '../src/notifications/notifications.service';
import { as, createTestApp, signup, SignedUp, testEnv } from './helpers';

const PATH = '/notifications/preferences';
const OCTOBER = { from: '2026-10-01', to: '2026-10-31' };
const tl = (kurus: number) => new Intl.NumberFormat('tr', { style: 'currency', currency: 'TRY' }).format(kurus / 100);
const reply = (text: string): HttpResponse => ({ status: 200, json: { stop_reason: 'end_turn', content: [{ type: 'text', text }], usage: { input_tokens: 4000, output_tokens: 400 } } });

describe('ay sonu önerisi', () => {
  let app: INestApplication;
  let db: Client;
  let other: SignedUp;
  const calls: HttpRequest[] = [];
  let answer: () => HttpResponse | Promise<HttpResponse> = () => reply('Kasımda çay kampanyası yapın.');
  let now = new Date('2026-10-20T09:00:00Z');

  const service = () => app.get(MonthlyAdviceService);
  const api = (p: SignedUp) => as(app, p.token, p.accountId);
  const choose = (p: SignedUp, change: object = {}) => api(p).put(PATH).send({ assistantMonthly: { enabled: true, branchId: p.branchId, comment: true, ...change } });
  const insert = async (table: string, cols: Record<string, unknown>) => {
    const all = { id: randomUUID() as unknown, ...cols };
    await db.query(`INSERT INTO ${table} (${Object.keys(all).join(', ')}) VALUES (${Object.keys(all).map((_, i) => `$${i + 1}`).join(', ')})`, Object.values(all));
    return all.id as string;
  };
  const notices = async (p: SignedUp) => (await api(p).get('/notifications').expect(200)).body.items.filter((n: { kind: string }) => n.kind === MONTHLY_KIND);
  const conversations = async (p: SignedUp) => (await api(p).get('/ai/conversations').expect(200)).body.items;
  const usage = async (p: SignedUp) => (await db.query("SELECT amount FROM ai_credit_entries WHERE account_id = $1 AND kind = 'USAGE'", [p.accountId])).rows.map((r) => r.amount);

  /** Eylül 1.000 TL, ekim 600 TL ciro; satan kişi iki ayda da aynı. */
  async function cafe(name: string, withSales = true) {
    const p = await signup(app, name);
    await api(p).put('/modules/AI').send({ enabled: true }).expect(200);
    if (!withSales) return p;
    const source = await insert('sales_sources', { account_id: p.accountId, business_id: p.businessId, name: 'Kasa', kind: 'FILE', updated_at: new Date() });
    for (const [day, product, total] of [['2026-09-10', 'Pide', 70_000], ['2026-09-11', 'Çay', 30_000], ['2026-10-10', 'Pide', 20_000], ['2026-10-11', 'Çay', 40_000]] as const) {
      const sale = await insert('sales', {
        account_id: p.accountId, business_id: p.businessId, branch_id: p.branchId, source_id: source, external_id: randomUUID(), sold_at: `${day}T09:00:00`, type: 'SALE', status: 'COMPLETED',
        total, discount_total: 0, currency: 'TRY', staff_ref: 'n:ece tan', staff_name: 'Ece Tan', updated_at: new Date(),
      });
      await insert('sale_items', { account_id: p.accountId, sale_id: sale, name: product, category: 'Yiyecek', quantity: 2, unit_price: total / 2, total, tax_rate_bp: 0 });
    }
    return p;
  }

  beforeAll(async () => {
    Object.assign(process.env, { AI_DRIVER: 'claude', AI_API_KEY: 'sk-ant-api03-AYLIKONERIDENEMESI1234', AI_MODELS: 'claude-opus-5-5' });
    app = await createTestApp();
    app.get<PlatformAiProvider>(AI_PROVIDER).transport = async (r) => {
      calls.push(r);
      return answer();
    };
    app.get(NotificationsService).now = () => now;
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    other = await signup(app, 'Başka Kafe');
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });
  beforeEach(() => {
    now = new Date('2026-10-20T09:00:00Z');
  });
  const closed = () => (now = new Date('2026-11-01T06:05:00Z'));

  it('varsayılan kapalıdır; yalnız erişilen şube seçilir; ayın ilk günü 09.00 beklenir', async () => {
    const p = await cafe('Öneri Kafe');
    expect((await api(p).get(PATH).expect(200)).body).toMatchObject({ assistantMonthly: { enabled: false, branchId: null, comment: false }, assistantMonthlyNextAt: null });
    await choose(p, { branchId: other.branchId }).expect(400);
    expect((await choose(p).expect(200)).body).toMatchObject({ assistantMonthly: { enabled: true, branchId: p.branchId, comment: true }, assistantMonthlyNextAt: '2026-11-01T06:00:00.000Z' });
    expect(await service().runAccount(p.accountId, new Date('2026-11-01T05:59:00Z'))).toBe(0);
    expect((await choose(p, { enabled: false }).expect(200)).body.assistantMonthlyNextAt).toBeNull();
    expect(await service().runAccount(p.accountId, closed())).toBe(0);
  });

  it('eşzamanlı iki zamanlayıcı tek öneri yazar; sayılar ay raporuyla aynıdır, kredi bir kez düşer', async () => {
    const p = await cafe('Tek Kafe');
    await choose(p).expect(200);
    closed();
    const n = calls.length;
    const sent = await Promise.all([service().runDue(now), service().runAccount(p.accountId, now)]);
    expect(sent[0] + sent[1]).toBe(1);
    expect(calls.length - n).toBe(1);
    expect(JSON.stringify(calls.at(-1)!.body)).not.toContain('Ece');
    expect(await usage(p)).toEqual([-13]);

    const [conv, ...rest] = await conversations(p);
    expect(rest).toEqual([]);
    const { messages } = (await api(p).get(`/ai/conversations/${conv.id}`).expect(200)).body;
    const message = messages.at(-1);
    const report = (await api(p).get('/sales-reports/branches').query({ ...OCTOBER, branchId: p.branchId }).expect(200)).body.totals;
    expect(report).toMatchObject({ net: 60_000, receipts: 2, avgBasket: 30_000 });
    expect(message.table.rows.slice(0, 3)).toEqual([['Net ciro', tl(report.net), tl(100_000)], ['Fiş sayısı', String(report.receipts), '2'], ['Ortalama hesap', tl(report.avgBasket), tl(50_000)]]);
    expect(message.content).toContain('Ciro önceki aya göre %40 düştü. Asıl düşüş ortalama hesapta');
    expect(message.content).toContain(`Pide satışı ${tl(70_000)} tutarından ${tl(20_000)} tutarına indi`);
    expect(message.content).toContain(`En çok ciroyu Çay getirdi: ${tl(40_000)}`);
    expect(message.content).toContain('Kasımda çay kampanyası yapın.');
    expect(message).toMatchObject({ credits: 13, model: 'claude-opus-5-5' });

    const items = await notices(p);
    expect(items).toHaveLength(1);
    expect(items[0].link).toContain(conv.id);
    expect(items[0].title).toContain('Ekim 2026');
    // Aynı gün yeniden açılsa da kapanan ay ikinci kez gelmez; sıradaki aralık başıdır.
    expect((await choose(p).expect(200)).body.assistantMonthlyNextAt).toBe('2026-12-01T06:00:00.000Z');
    await db.query('UPDATE notification_preferences SET assistant_monthly_next_at = $2 WHERE account_id = $1', [p.accountId, '2026-11-01T06:00:00']);
    expect(await service().runAccount(p.accountId, now)).toBe(0);
    expect(await notices(p)).toHaveLength(1);
  });

  it('yorum kapalıysa ya da alınamazsa öneri kredisiz gider', async () => {
    const [off, failing] = [await cafe('Yorumsuz Kafe'), await cafe('Hatalı Kafe')];
    await choose(off, { comment: false }).expect(200);
    await choose(failing).expect(200);
    closed();
    const n = calls.length;
    expect(await service().runAccount(off.accountId, now)).toBe(1);
    expect(calls).toHaveLength(n);
    answer = () => ({ status: 500, json: {} });
    expect(await service().runAccount(failing.accountId, now)).toBe(1);
    answer = () => reply('Tamam.');
    for (const p of [off, failing]) expect(await usage(p)).toEqual([]);
    const text = async (p: SignedUp) => (await api(p).get(`/ai/conversations/${(await conversations(p))[0].id}`).expect(200)).body.messages.at(-1).content;
    expect(await text(off)).not.toContain('Yapay zekâ yorumu');
    expect(await text(failing)).toContain('Yapay zekâ yorumu hazırlanamadı; kredi düşülmedi.');
  });

  it('kişi geçmiş ayı seçip öneri alır; aynı istek ikinci sohbet açmaz ve ikinci kez kredi harcamaz', async () => {
    const p = await cafe('Seçen Kafe');
    const ask = (body: object, who = p) => api(who).post('/ai/monthly-advice').send({ requestId: randomUUID(), branchId: p.branchId, month: '2026-10', comment: false, ...body });
    app.get(AiService).now = () => now;
    try {
      // Ekim 20'sinde ekim bitmemiştir; kapanış saati geçmeden de bitmiş sayılmaz.
      expect((await ask({}).expect(400)).body.message).toContain('Kapanmış bir ay seçin');
      await ask({ month: '2026-13' }).expect(400);
      expect((await api(p).get(PATH).expect(200)).body.assistantMonthlyChoices).toEqual([{ branchId: p.branchId, from: '2024-10', to: '2026-09' }]);
      await ask({ month: '2024-09' }).expect(400);
      now = new Date('2026-12-15T09:00:00Z');
      const requestId = randomUUID();
      const n = calls.length;
      const [a, b] = await Promise.all([ask({ requestId, comment: true }), ask({ requestId, comment: true })]);
      const again = await ask({ requestId, comment: true }).expect(200);
      expect(a.body).toEqual({ conversationId: expect.any(String) });
      expect([b.body, again.body]).toEqual([a.body, a.body]);
      expect(calls.length - n).toBe(1);
      expect(await usage(p)).toEqual([-13]);
      expect(await conversations(p)).toHaveLength(1);
      // Başka bir sunucu süreci aynı isteği aynı anda hazırlıyorsa ikincisi hata vermez, ilk sohbeti döndürür.
      const shared = randomUUID();
      const seen = jest.spyOn((service() as unknown as { inFlight: Map<string, unknown> }).inFlight, 'get').mockReturnValue(undefined);
      const [c, d] = await Promise.all([ask({ requestId: shared, month: '2026-09' }), ask({ requestId: shared, month: '2026-09' })]);
      expect(seen).toHaveBeenCalledTimes(2);
      seen.mockRestore();
      expect([c.status, d.status]).toEqual([200, 200]);
      expect(d.body).toEqual(c.body);
      expect(await conversations(p)).toHaveLength(2);
      const saved = (await api(p).get(`/ai/conversations/${a.body.conversationId}`).expect(200)).body;
      expect(saved.title).toContain('Ekim 2026');
      expect(saved.messages.at(-1)).toMatchObject({ credits: 13, content: expect.stringContaining('Ciro önceki aya göre %40 düştü') });
      expect(saved.messages.at(-1).table.columns).toEqual(['Gösterge', 'Ekim 2026', 'Eylül 2026']);
      expect(saved.messages.at(-1).table.rows[0]).toEqual(['Net ciro', tl(60_000), tl(100_000)]);
      // Kişinin kendi istediği öneri için bildirim gitmez; aylık gönderim ayarına dokunulmaz.
      expect(await notices(p)).toEqual([]);

      // Yorumsuz öneri kredisizdir; satışı olmayan ayda sohbet açılmaz.
      await ask({ month: '2026-09' }).expect(200);
      expect(await usage(p)).toEqual([-13]);
      expect((await ask({ month: '2026-02' }).expect(400)).body.code).toBe('AI_NO_SALES');
      expect(await conversations(p)).toHaveLength(3);
      // Başka hesabın şubesi ve kapalı asistan.
      await ask({ branchId: other.branchId }).expect(404);
      await api(p).put('/ai/settings').send({ assistantEnabled: false }).expect(200);
      expect((await ask({}).expect(403)).body.code).toBe('AI_FEATURE_OFF');
    } finally {
      app.get(AiService).now = () => new Date();
    }
  });

  it('yarıda kalan iş yeniden alınır ama ikinci kez kredi harcamaz', async () => {
    const p = await cafe('Yarım Kafe');
    await choose(p).expect(200);
    closed();
    await db.query("UPDATE notification_preferences SET assistant_monthly_started = '2026-10-01' WHERE account_id = $1", [p.accountId]);
    const n = calls.length;
    expect(await service().runAccount(p.accountId, now)).toBe(1);
    expect(calls).toHaveLength(n);
    expect(await usage(p)).toEqual([]);
  });

  it('hazırlanırken kapatılırsa yazılmaz; satışı olmayan ve yetkisi kalkan kişiye gitmez', async () => {
    const [closing, empty, denied] = [await cafe('Kapatan Kafe'), await cafe('Boş Kafe', false), await cafe('Yetkisiz Kafe')];
    for (const p of [closing, empty, denied]) await choose(p).expect(200);
    await api(denied).put('/modules/AI').send({ enabled: false }).expect(200);
    closed();
    answer = async () => {
      await choose(closing, { enabled: false }).expect(200);
      return reply('Geç kaldı.');
    };
    for (const p of [closing, empty, denied]) {
      expect(await service().runAccount(p.accountId, now)).toBe(0);
      expect(await notices(p)).toEqual([]);
    }
    answer = () => reply('Tamam.');
    expect(await conversations(closing)).toEqual([]);
    // Yetki geri gelirse seçimi silinmemiştir; ertesi gün yeniden bakılır.
    await api(denied).put('/modules/AI').send({ enabled: true }).expect(200);
    now = new Date('2026-11-02T06:10:00Z');
    expect(await service().runAccount(denied.accountId, now)).toBe(1);
  });

  it('zamanı gelmişken ya da yanıt beklenirken ayarı yeniden kaydetmek öneriyi düşürmez', async () => {
    const [due, waiting] = [await cafe('Bekleyen Kafe'), await cafe('Kaydeden Kafe')];
    for (const p of [due, waiting]) await choose(p).expect(200);
    closed();
    expect((await choose(due).expect(200)).body.assistantMonthlyNextAt).toBe('2026-11-01T06:00:00.000Z');
    expect(await service().runAccount(due.accountId, now)).toBe(1);
    answer = async () => {
      await choose(waiting, { comment: true }).expect(200);
      return reply('Yine de geldi.');
    };
    expect(await service().runAccount(waiting.accountId, now)).toBe(1);
    answer = () => reply('Tamam.');
    expect(await notices(waiting)).toHaveLength(1);
    expect(await usage(waiting)).toEqual([-13]);
  });

  it('önceki ay iki para birimliyse kapanan ay kıyassız gider', async () => {
    const p = await cafe('Dövizli Kafe');
    await db.query("UPDATE sales SET currency = 'EUR' WHERE account_id = $1 AND sold_at::date = '2026-09-11'", [p.accountId]);
    await choose(p, { comment: false }).expect(200);
    closed();
    expect(await service().runAccount(p.accountId, now)).toBe(1);
    const message = (await api(p).get(`/ai/conversations/${(await conversations(p))[0].id}`).expect(200)).body.messages.at(-1);
    expect(message.table.rows[0]).toEqual(['Net ciro', tl(60_000), '-']);
  });
});

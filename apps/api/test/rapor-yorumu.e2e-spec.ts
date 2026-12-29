/**
 * Açık satış raporunun yorumu: sayılar ekrandaki raporla aynıdır, kişi adı
 * modele gitmez, kredi bir kez düşer. Gerçek sağlayıcıya gidilmez.
 */
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import type { HttpRequest, HttpResponse } from '../src/ai/own-key/providers';
import { AI_PROVIDER, PlatformAiProvider } from '../src/ai/provider';
import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';

const RANGE = { from: '2026-10-01', to: '2026-10-31' };
const reply = (text: string): HttpResponse => ({ status: 200, json: { stop_reason: 'end_turn', content: [{ type: 'text', text }], usage: { input_tokens: 4000, output_tokens: 400 } } });

describe('satış raporu yorumu', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  const calls: HttpRequest[] = [];
  let answer: () => HttpResponse = () => reply('Tamam.');

  const api = () => as(app, A.token, A.accountId);
  const panel = async (slug: string, query: Record<string, string>) => (await api().get(`/sales-reports/${slug}`).query(query).expect(200)).body;
  const comment = (slug: string, params: Record<string, unknown>) => api().post('/ai/report-comment').send({ slug, params });
  const balance = async () => (await api().get('/ai').expect(200)).body.balance;
  const sent = () => JSON.stringify(calls.at(-1)!.body);
  const insert = async (table: string, cols: Record<string, unknown>) => {
    const all = { id: randomUUID() as unknown, ...cols };
    await db.query(`INSERT INTO ${table} (${Object.keys(all).join(', ')}) VALUES (${Object.keys(all).map((_, i) => `$${i + 1}`).join(', ')})`, Object.values(all));
    return all.id as string;
  };
  async function member(permission: string) {
    const role = (await api().post('/roles').send({ name: `Rol ${randomUUID().slice(0, 6)}`, permissions: [{ permission, scope: 'BRANCH' }] }).expect(201)).body;
    const inv = await api().post('/invitations').send({ email: uniqueEmail('yorum'), roleId: role.id, units: [{ branchId: A.branchId }] }).expect(201);
    const acc = await request(app.getHttpServer()).post('/invitations/accept').send({ token: inv.body.token, fullName: 'Deneme Kişisi', password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true }).expect(200);
    return as(app, acc.body.accessToken, A.accountId);
  }

  beforeAll(async () => {
    // Her test dosyasının ortam değişkenleri kendine aittir.
    Object.assign(process.env, { AI_DRIVER: 'claude', AI_API_KEY: 'sk-ant-api03-RAPORYORUMUDENEME1234', AI_MODELS: 'claude-opus-5-5,claude-haiku-5-5' });
    app = await createTestApp();
    app.get<PlatformAiProvider>(AI_PROVIDER).transport = async (r) => {
      calls.push(r);
      return answer();
    };
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Yorum Kafe');
    await api().put('/modules/AI').send({ enabled: true }).expect(200);
    const source = await insert('sales_sources', { account_id: A.accountId, business_id: A.businessId, name: 'Kasa', kind: 'FILE', updated_at: new Date() });
    for (const [staff, name, total] of [['Ece Tan', 'Pide', 23_450], ['Veli Kaya', 'Çay', 6_000]] as const) {
      const sale = await insert('sales', {
        account_id: A.accountId, business_id: A.businessId, branch_id: A.branchId, source_id: source, external_id: randomUUID(), sold_at: '2026-10-10T09:00:00', type: 'SALE', status: 'COMPLETED',
        total, discount_total: 0, currency: 'TRY', staff_ref: `n:${staff.toLocaleLowerCase('tr')}`, staff_name: staff, updated_at: new Date(),
      });
      await insert('sale_items', { account_id: A.accountId, sale_id: sale, name, category: 'Yiyecek', quantity: 2, unit_price: total / 2, total, tax_rate_bp: 0 });
      await insert('sale_payments', { account_id: A.accountId, sale_id: sale, method: 'OTHER', label: 'Veresiye Ahmet Yılmaz', amount: total });
    }
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  it('modele ekrandaki sayılar gider; kredi bir kez düşer', async () => {
    const before = (await balance()).balance;
    const screen = await panel('sell-counts', { ...RANGE, groupBy: 'product' });
    answer = () => reply('En çok ciroyu Pide getirdi.');
    const res = await comment('sell-counts', { ...RANGE, groupBy: 'product' }).expect(200);
    expect(res.body).toMatchObject({
      text: 'En çok ciroyu Pide getirdi.', model: 'claude-opus-5-5', credits: 13,
      report: { slug: 'sell-counts', currency: 'TRY', totals: screen.totals, rowsUsed: 2, rowCount: 2, range: { fromDay: RANGE.from, toDay: RANGE.to } },
    });
    expect(screen.totals.revenue).toBe(29_450);
    for (const part of ['Pide', '234.5', '294.5']) expect(sent()).toContain(part);
    expect(await balance()).toMatchObject({ balance: before - 13, reserved: 0 });
    const usage = await db.query("SELECT amount, feature FROM ai_credit_entries WHERE account_id = $1 AND kind = 'USAGE'", [A.accountId]);
    expect(usage.rows).toEqual([{ amount: -13, feature: 'ASSISTANT' }]);
  });

  it('yanıtı kaybolan ya da çift gönderilen istek bir kez sorulur, bir kez kredi harcar', async () => {
    answer = () => reply('Tek yorum.');
    const ask = (clientRequestId: string, over: object = {}, who = api()) => who.post('/ai/report-comment').send({ slug: 'sell-counts', params: { ...RANGE, groupBy: 'product' }, clientRequestId, ...over });
    const before = (await balance()).balance;
    const n = calls.length;
    const id = randomUUID();
    const [one, two] = await Promise.all([ask(id).expect(200), ask(id).expect(200)]);
    const later = await ask(id).expect(200);
    expect([two.body, later.body]).toEqual([one.body, one.body]);
    expect(calls.length).toBe(n + 1);
    expect((await balance()).balance).toBe(before - one.body.credits);
    // Aynı kimlik başka rapora ya da başka kişiye eski yorumu vermez.
    await ask(id, { params: { ...RANGE, groupBy: 'category' } }).expect(200);
    await ask(randomUUID()).expect(200);
    expect(calls.length).toBe(n + 3);
    await (await member('AI_USE')).post('/ai/report-comment').send({ slug: 'sell-counts', params: { ...RANGE, groupBy: 'product' }, clientRequestId: id }).expect(403);
    // Başarısız istek saklanmaz: aynı kimlikle yeniden denenince yanıt gelir.
    const failed = randomUUID();
    answer = () => ({ status: 500, json: {} });
    await ask(failed).expect(502);
    answer = () => reply('Sonra geldi.');
    expect((await ask(failed).expect(200)).body.text).toBe('Sonra geldi.');
    await ask('kimlik-değil').expect(400);
  });

  it('kişi adı hiçbir raporda modele gitmez; yanıtta geri gelir', async () => {
    answer = () => reply('@1 öne çıktı.');
    const cases: [string, Record<string, string>][] = [
      ['staff-matrix', {}], ['matrix', { dim: 'staff', bucket: 'day' }], ['items', {}], ['register', { groupBy: 'staff' }],
      ['register', {}], ['matrix', { dim: 'payment', bucket: 'day' }], ['day-compare', { from: '', to: '', day: '2026-10-10', day2: '2026-10-09' }], ['payments', {}],
      ['sell-counts', { groupBy: 'product', staffs: encodeURIComponent('n:ece tan') }],
    ];
    for (const [slug, params] of cases) {
      const res = await comment(slug, { ...RANGE, ...params }).expect(200);
      expect({ slug, sent: /Ece Tan|Veli Kaya|Ahmet/i.test(sent()) }).toEqual({ slug, sent: false });
      if (slug === 'staff-matrix') expect(res.body.text).toBe('Ece Tan öne çıktı.');
    }
  });

  it('hata alınca kredi düşmez; süzgeç, yetki ve ayar denetlenir', async () => {
    const before = await balance();
    answer = () => ({ status: 500, json: {} });
    await comment('sell-counts', RANGE).expect(502);
    expect(await balance()).toEqual(before);
    const n = calls.length;
    await comment('olmayan', RANGE).expect(404);
    await comment('sell-counts', { ...RANGE, bilinmeyen: '1' }).expect(400);
    await comment('sell-counts', { ...RANGE, branchId: randomUUID() }).expect((r) => expect([403, 404]).toContain(r.status));
    for (const permission of ['AI_USE', 'SALES_VIEW']) await (await member(permission)).post('/ai/report-comment').send({ slug: 'sell-counts', params: RANGE }).expect(403);
    await api().put('/ai/settings').send({ freeTextEnabled: false }).expect(200);
    expect((await comment('sell-counts', RANGE).expect(403)).body.code).toBe('AI_FEATURE_OFF');
    await api().put('/ai/settings').send({ freeTextEnabled: true }).expect(200);
    await api().put('/modules/AI').send({ enabled: false }).expect(200);
    await comment('sell-counts', RANGE).expect(403);
    expect(calls).toHaveLength(n);
  });
});

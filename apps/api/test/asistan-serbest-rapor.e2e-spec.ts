/**
 * Hazır soruyla eşleşmeyen serbest soru: model hangi raporların okunacağını seçer,
 * sunucu onları soranın kendi yetkisiyle okur. Başka şubenin rakamı, kişi adı taşıyan
 * rapor ya da kapanan yetkinin verisi modele gitmez.
 */
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { AiService } from '../src/ai/ai.service';
import { AI_PROVIDER, FakeAiProvider } from '../src/ai/provider';
import { FinanceReportsService } from '../src/finance/finance-reports.service';
import { SalesDepthService } from '../src/sales/sales-depth.service';
import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';

const NOW = new Date('2026-12-20T15:00:00+03:00');
const SORU = 'İşlerimiz sence iyiye mi gidiyor?';

describe('asistan serbest soruda rapor okur', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let kadikoy: string;
  let role: string;
  let member: { accessToken: string; membershipId: string };
  let provider: FakeAiProvider;

  const ask = async (body: Record<string, unknown>, token = A.token) => (await as(app, token, A.accountId).post('/ai/ask').send(body).expect(200)).body;
  const choose = (...raporlar: unknown[]) => (provider.choice = () => JSON.stringify({ raporlar }));
  type Sent = { okunmayanlar?: { rapor: string; kapsam?: string; neden: string }[]; raporlar?: { tool: string; text: string; table: { rows: unknown[][] } | null }[] } | null;
  const sent = () => provider.calls.at(-1)!.context as Sent;
  const usage = async () => (await db.query("SELECT count(*)::int AS n, coalesce(sum(amount),0)::float AS total FROM ai_credit_entries WHERE account_id=$1 AND kind='USAGE'", [A.accountId])).rows[0];
  const holds = async () => (await db.query('SELECT count(*)::int AS n FROM ai_call_holds WHERE account_id=$1 AND state=\'reserved\'', [A.accountId])).rows[0].n;

  beforeAll(async () => {
    const previous = process.env.AI_DRIVER;
    process.env.AI_DRIVER = 'fake';
    try {
      app = await createTestApp();
    } finally {
      if (previous === undefined) delete process.env.AI_DRIVER;
      else process.env.AI_DRIVER = previous;
    }
    for (const s of [AiService, SalesDepthService, FinanceReportsService]) (app.get(s) as { now: () => Date }).now = () => NOW;
    provider = app.get<FakeAiProvider>(AI_PROVIDER);
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Serbest Kafe');
    const api = as(app, A.token, A.accountId);
    for (const m of ['AI', 'FINANCE']) await api.put(`/modules/${m}`).send({ enabled: true }).expect(200);
    kadikoy = (await api.post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    const source = randomUUID();
    await db.query("INSERT INTO sales_sources(id,account_id,business_id,name,kind,updated_at) VALUES ($1,$2,$3,'Kasa','FILE',now())", [source, A.accountId, A.businessId]);
    for (const [branch, at, name, total] of [
      [A.branchId, '2026-11-10T13:00', 'Merkez çorbası', 11_100],
      [kadikoy, '2026-11-12T13:00', 'Kadıköy tostu', 22_200],
      [A.branchId, '2026-12-05T13:00', 'Merkez pilavı', 33_300],
      [kadikoy, '2026-12-06T13:00', 'Kadıköy ayranı', 44_400],
    ] as const) {
      const id = randomUUID();
      await db.query(
        `INSERT INTO sales(id,account_id,business_id,branch_id,source_id,external_id,sold_at,type,status,total,currency,updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,'SALE','COMPLETED',$8,'TRY',now())`,
        [id, A.accountId, A.businessId, branch, source, id, new Date(`${at}:00+03:00`).toISOString().slice(0, 19), total],
      );
      await db.query('INSERT INTO sale_items(id,account_id,sale_id,name,category,quantity,unit_price,total) VALUES ($1,$2,$3,$4,$4,1,$5,$5)', [randomUUID(), A.accountId, id, name, total]);
    }
    role = (await api.post('/roles').send({ name: 'Şube rolü', permissions: ['SALES_VIEW', 'FINANCE_VIEW', 'AI_USE'].map((permission) => ({ permission, scope: 'BRANCH' })) }).expect(201)).body.id;
    const inv = await api.post('/invitations').send({ email: uniqueEmail('serbest'), roleId: role, units: [{ branchId: A.branchId }] }).expect(201);
    member = (await request(app.getHttpServer()).post('/invitations/accept').send({ token: inv.body.token, fullName: 'Şube Sorumlusu', password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true }).expect(200)).body;
  });
  beforeEach(() => {
    provider.calls = [];
    provider.choices = [];
    provider.choice = undefined;
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  it('seçilen raporlar okunur, yanıt onlara dayanır ve kaynakları gösterilir', async () => {
    choose({ ad: 'sales_by_category', donem: 'geçen ay' }, { ad: 'net_profit', donem: 'geçen ay' });
    const before = await usage();
    const r = await ask({ text: SORU });
    expect(provider.choices).toHaveLength(1);
    expect(provider.calls).toHaveLength(1);
    expect(sent()!.raporlar!.map((x) => x.tool)).toEqual(['sales_by_category', 'net_profit']);
    expect(JSON.stringify(sent())).toContain('Kadıköy tostu');
    expect(sent()!.raporlar![0].text).toContain('1 Kasım 2026 – 30 Kasım 2026');
    const answer = r.messages[1];
    expect(answer).toMatchObject({ intent: 'free', grounding: 'data' });
    expect(answer.sources.length).toBeGreaterThanOrEqual(2);
    // Seçim adımına veri gitmez; iki adım tek harekette düşer, askıda kredi kalmaz.
    expect(JSON.stringify(provider.choices[0])).not.toMatch(/Kadıköy tostu|Merkez/);
    const after = await usage();
    expect(after.n - before.n).toBe(1);
    expect(r.credits).toBeGreaterThan(0);
    expect(await holds()).toBe(0);
  });

  it('şube sorumlusu yalnız kendi şubesinin verisiyle yanıt alır, başka şubeyi adıyla da açamaz', async () => {
    choose({ ad: 'sales_by_category', donem: 'geçen ay' });
    await ask({ text: SORU }, member.accessToken);
    expect(JSON.stringify(sent())).toContain('Merkez çorbası');
    expect(JSON.stringify(sent())).not.toMatch(/Kadıköy tostu|222,00/);
    choose({ ad: 'sales_by_category', donem: 'geçen ay', sube: 'Kadıköy' });
    await ask({ text: 'Kadıköy için ne düşünüyorsun, toparlar mı?' }, member.accessToken);
    expect(JSON.stringify(sent())).not.toMatch(/Kadıköy tostu|222,00|Merkez çorbası/);
  });

  it('soruda adı geçen şubenin rakamı okunur, öteki şube karışmaz', async () => {
    choose({ ad: 'sales_by_category', donem: 'geçen ay', sube: 'Kadıköy' });
    await ask({ text: 'Kadıköy için ne düşünüyorsun, toparlar mı?' });
    expect(JSON.stringify(sent())).toContain('Kadıköy tostu');
    expect(JSON.stringify(sent())).not.toContain('Merkez çorbası');
  });

  it('iki şube ya da iki dönem kıyaslanınca ikisi de okunur', async () => {
    choose({ ad: 'sales_by_category', donem: 'geçen ay', sube: 'Kadıköy' }, { ad: 'sales_by_category', donem: 'aralık', sube: 'Kadıköy' });
    await ask({ text: 'Kadıköy kasımdan aralığa sence toparladı mı?' });
    expect(sent()!.raporlar).toHaveLength(2);
    expect(JSON.stringify(sent())).toContain('Kadıköy tostu');
    expect(JSON.stringify(sent())).toContain('Kadıköy ayranı');
    expect(JSON.stringify(sent())).not.toMatch(/Merkez çorbası|Merkez pilavı/);
  });

  it('model şubeyi ve dönemi yazmasa da soruda geçenler okunur', async () => {
    choose({ ad: 'sales_by_category' });
    await ask({ text: 'Kadıköy kasım ayında sence neden zorlandı?' });
    expect(JSON.stringify(sent())).toContain('Kadıköy tostu');
    expect(JSON.stringify(sent())).not.toMatch(/Kadıköy ayranı|Merkez çorbası/);
  });

  it('okunamayan raporun gerekçesi modele gider, rakam gitmez', async () => {
    choose({ ad: 'sales_by_category', donem: 'son 5 yıl' });
    const r = await ask({ text: 'Son 5 yılda sence nereye geldik?' });
    expect(sent()!.raporlar).toBeUndefined();
    expect(sent()!.okunmayanlar).toEqual([{ rapor: 'sales_by_category', kapsam: 'son 5 yıl', neden: expect.stringMatching(/okuyamadım|en fazla/) }]);
    expect(provider.calls[0].system).toContain('okunmayanlar');
    expect(r.messages[1]).toMatchObject({ grounding: 'none', sources: [] });
  });

  it('listede olmayan ya da kişi adı taşıyan rapor seçilse de okunmaz', async () => {
    choose({ ad: 'staff_sales' }, { ad: 'hepsini_oku' });
    const r = await ask({ text: SORU });
    expect(sent()?.raporlar).toBeUndefined();
    expect(r.messages[1]).toMatchObject({ grounding: 'none', sources: [] });
    expect(provider.calls[0].system).toContain('Rapor okunmadı');
  });

  it('satış izni kapanınca aynı konuşmada rapor da eski yanıt da modele gitmez', async () => {
    choose({ ad: 'sales_by_category', donem: 'geçen ay' });
    const first = await ask({ text: SORU }, member.accessToken);
    await db.query("DELETE FROM role_permissions WHERE role_id=$1 AND permission='SALES_VIEW'", [role]);
    await ask({ text: 'Peki sence toparlar mıyız?', conversationId: first.conversation.id }, member.accessToken);
    expect(JSON.stringify(provider.choices.at(-1))).not.toContain('sales_by_category');
    expect(provider.calls.at(-1)!.messages).toHaveLength(1);
    expect(JSON.stringify(provider.calls.at(-1))).not.toContain('Merkez çorbası');
    await db.query("INSERT INTO role_permissions(role_id,permission,scope) VALUES ($1,'SALES_VIEW','BRANCH')", [role]).catch(() => undefined);
  });

  it('eşleşen hazır soru ücretsiz kalır ve seçim adımına girmez', async () => {
    const r = await ask({ text: 'Geçen ay kategori ciroları' });
    expect(r.credits).toBe(0);
    expect(provider.choices).toHaveLength(0);
    expect(provider.calls).toHaveLength(0);
  });

  it('seçim adımı hata verirse ayrılan kredi geri bırakılır', async () => {
    const before = await usage();
    provider.choice = () => { throw new Error('ulaşılamadı'); };
    await as(app, A.token, A.accountId).post('/ai/ask').send({ text: SORU }).expect((res) => expect(res.status).toBeGreaterThanOrEqual(500));
    expect(provider.calls).toHaveLength(0);
    expect(await usage()).toEqual(before);
    expect(await holds()).toBe(0);
  });
});

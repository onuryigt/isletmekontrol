import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';
import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';
import { AiService } from '../src/ai/ai.service';
import { AI_PROVIDER, FakeAiProvider } from '../src/ai/provider';

describe('İşletme asistanı · yetki, iş günü, iade ve bölünmüş ödeme', () => {
  let app: INestApplication;
  let db: Client;
  let owner: SignedUp;
  let token: string;
  let roleId: string;
  const api = (who = owner.token) => as(app, who, owner.accountId);
  const ask = async (text: string, who = token) => {
    const res = await api(who).post('/ai/ask').send({ text }).expect(200);
    expect(res.body.credits).toBe(0);
    return res.body.messages[1];
  };
  const now = new Date('2026-12-21T01:30:00+03:00');
  beforeAll(async () => {
    const previous = process.env.AI_DRIVER;
    process.env.AI_DRIVER = 'fake';
    try {
      app = await createTestApp();
    } finally {
      if (previous === undefined) delete process.env.AI_DRIVER;
      else process.env.AI_DRIVER = previous;
    }
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    owner = await signup(app, 'Günlük Özet');
    app.get(AiService).now = () => now;
    for (const m of ['AI', 'SALES', 'POS']) await api().put('/modules/' + m).send({ enabled: true }).expect(200);
    const other = (await api().post('/branches').send({ businessId: owner.businessId, name: 'Kapsam dışı' }).expect(201)).body.id;
    const role = (await api().post('/roles').send({ name: 'Dar asistan', permissions: [
      { permission: 'SALES_VIEW', scope: 'ACCOUNT' }, { permission: 'AI_USE', scope: 'BRANCH' },
    ] }).expect(201)).body;
    roleId = role.id;
    const inv = await api().post('/invitations').send({ email: uniqueEmail('brief'), roleId: role.id, units: [{ branchId: owner.branchId }] }).expect(201);
    token = (await request(app.getHttpServer()).post('/invitations/accept').send({ token: inv.body.token, fullName: 'Dar Yetki', password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true }).expect(200)).body.accessToken;
    await db.query('UPDATE branches SET day_cutoff_hour=4 WHERE account_id=$1', [owner.accountId]);
    const source = randomUUID();
    await db.query("INSERT INTO sales_sources(id,account_id,business_id,name,kind,updated_at) VALUES ($1,$2,$3,'Kasa','FILE',now())", [source, owner.accountId, owner.businessId]);
    for (const [id, branch, at, type, status, amount, discount, nonRevenue, guests, product, qty] of [
      ['A', owner.branchId, '2026-12-20 15:00', 'SALE', 'COMPLETED', 10500, 500, 500, 2, 'Kahve', 3],
      ['B', owner.branchId, '2026-12-20 22:00', 'RETURN', 'COMPLETED', 2000, 0, 0, null, 'Kahve', 1],
      ['C', owner.branchId, '2026-12-20 16:00', 'SALE', 'CANCELLED', 90000, 0, 0, 5, 'İptal', 30],
      ['D', other, '2026-12-20 14:00', 'SALE', 'COMPLETED', 29700, 0, 0, 10, 'Gizli ürün', 40],
      ['E', owner.branchId, '2026-12-13 15:00', 'SALE', 'COMPLETED', 5000, 0, 0, 10, 'Geçen hafta', 42],
      ['F', owner.branchId, '2026-12-13 23:00', 'SALE', 'COMPLETED', 6000, 0, 0, 8, 'Sonraki saat', 50],
    ] as const) {
      const sale = randomUUID();
      await db.query(`INSERT INTO sales(id,account_id,business_id,branch_id,source_id,external_id,receipt_no,sold_at,type,status,total,discount_total,non_revenue_total,guest_count,updated_at)
        VALUES ($1,$2,$3,$4,$5,$6,$6,$7,$8,$9,$10,$11,$12,$13,now())`,
        [sale, owner.accountId, owner.businessId, branch, source, 'F-123' + id, at, type, status, amount, discount, nonRevenue, guests]);
      await db.query('INSERT INTO sale_items (id,account_id,sale_id,name,quantity,unit_price,total) VALUES ($1,$2,$3,$4,$5,$6,$6)',
        [randomUUID(), owner.accountId, sale, product, qty, amount - nonRevenue]);
      if (id === 'A') await db.query(`INSERT INTO sale_payments (id,account_id,sale_id,method,amount)
        VALUES ($1,$2,$3,'CASH',5000),($4,$2,$3,'CARD',5500)`, [randomUUID(), owner.accountId, sale, randomUUID()]);
    }
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  it('gün kesimini, iadeyi ve ciro dışı kalemi dikkate alır, karşılaştırmayı aynı saatte keser', async () => {
    const a = await ask('Bugün ciro ne kadar?');
    expect(a.intent).toBe('revenue_today');
    expect(a.table.rows).toEqual([[expect.any(String), '2026-12-20', '80,00 TL', 1, '50,00 TL']]);
    expect(a.content).toContain('30,00 TL daha yüksek');
    expect(a.suggestions.map((s: { key: string }) => s.key)).toContain('payments_today');
    expect(JSON.stringify(a)).not.toContain('Kapsam dışı');
  });

  it('iade adedi düşer, satış indirimi bölünmüş ödeme kadar çoğalmaz, kuver yalnız satıştan hesaplanır', async () => {
    const products = await ask('Bugün en çok ne sattık?');
    expect(products.table.rows).toEqual([['Kahve', 2, '80,00 TL']]);
    const payments = await ask('Nakit ve kart tutarları?');
    expect(payments.content).toContain('5,00 TL');
    expect(payments.table.rows).toContainEqual(['Nakit', 1, '50,00 TL']);
    expect(payments.table.rows).toContainEqual(['Kredi/banka kartı', 1, '55,00 TL']);
    const covers = await ask('Bugün kaç misafir ağırladık?');
    expect(covers.table.rows).toEqual([[expect.any(String), 2, '50,00 TL', 0]]);
  });

  it('özet sadece görülebilen alanı ve takip sorusunu içerir, eski araç da dar kapsamı kullanır', async () => {
    const a = await ask('Bugün neye dikkat edeyim?');
    expect(a.table.rows).toEqual([['Satış', expect.stringContaining('80,00 TL'), expect.any(String)]]);
    expect(a.suggestions.map((s: { key: string }) => s.key)).toEqual(['revenue_today']);
    expect((await ask('F-123D numaralı fiş')).content).toContain('bulunamadı');
    expect((await ask('İşletme kurulumunda neler eksik?')).sources).toEqual([]);
  });

  it('sahip iki şubeyi ve eksik kasa adımlarını görür, özel alanlar yanıtlanmaz', async () => {
    const a = await ask('Kurulumu kontrol eder misin?', owner.token);
    expect(a.sources).toContainEqual(expect.objectContaining({ path: '/panel?kurulum=1' }));
    expect(a.sources).toContainEqual(expect.objectContaining({ path: expect.stringContaining('sube=' + owner.branchId) }));
    expect(JSON.stringify(a.table.rows)).toContain('Kasa eşleştirme');
    expect(JSON.stringify(a)).not.toContain(owner.email);
  });

  it('takip sorusunda güncel özeti okur, yetki kalkınca geçmişi modele, aramaya ve ekrana taşımaz', async () => {
    const provider = app.get<FakeAiProvider>(AI_PROVIDER);
    const request = (text: string, conversationId?: string) => api(token).post('/ai/ask').send({ text, conversationId }).expect(200);
    const result = (await request('Bugünkü ciro ne kadar?')).body;
    const conv = result.conversation.id;
    expect(result.credits).toBe(0);
    const followUp = await request('Buna göre ne önerirsin?', conv);
    expect(followUp.body.credits).toBeGreaterThan(0);
    expect(provider.calls.at(-1)?.context).toMatchObject({ tool: 'revenue_today', text: expect.stringContaining('80,00 TL'), data: null });
    await db.query("DELETE FROM role_permissions WHERE role_id=$1 AND permission='SALES_VIEW'", [roleId]);
    const hidden = (await api(token).get('/ai/conversations/' + conv).expect(200)).body;
    expect(JSON.stringify(hidden)).not.toContain('80,00 TL');
    expect((await api(token).get('/ai/conversations').query({ q: '80,00 TL' }).expect(200)).body.items).toEqual([]);
    const calls = provider.calls.length;
    const refused = (await request('Bu sonucu yorumla', conv)).body;
    expect(refused).toMatchObject({ credits: 0, messages: [{}, { intent: 'revenue_today', model: null, sources: [] }] });
    expect(refused.messages[1].content).toContain('Erişim kapsamınız değişti');
    expect(JSON.stringify(refused)).not.toContain('80,00 TL');
    expect(provider.calls).toHaveLength(calls);
  });
});

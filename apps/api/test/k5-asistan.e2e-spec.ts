/**
 * k5-kapanis (78): asistanın tek kayıt araçları (fiş/adisyon, fatura, cari).
 * - kayıt bulunur ve kaynak bağlantısı tek kayda iner (`?fis=`, `?belge=`, cari ayrıntısı);
 * - şube kapsamlı kişi başka şubenin kaydını görmez, bağlantısı verilmez;
 * - yetkisi olmayan kişi araçtan veri alamaz;
 * - başka hesabın kaydı hiç görünmez.
 * Sağlayıcı çağrısı yoktur: araçlar kural tabanlı yoldan ve doğrudan çağrılır.
 */
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { Access } from '../src/access/access';
import { AccessService } from '../src/access/access.service';
import { AiToolsService } from '../src/ai/tools';
import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';

jest.setTimeout(120000);

const istDay = (offsetDays: number) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() + offsetDays * 86_400_000));

describe('k5-kapanis · asistan tek kayıt kaynakları', () => {
  let app: INestApplication;
  let db: Client;
  let tools: AiToolsService;
  let A: SignedUp;
  let B: SignedUp;
  let kadikoy: string;
  let manager: { token: string; membershipId: string };
  let clerk: { token: string; membershipId: string };
  const ids: Record<string, string> = {};

  const api = (who: { token: string }, acc: SignedUp = A) => as(app, who.token, acc.accountId);
  /** Yanıt mesajı (kural tabanlı yol: sağlayıcı gerekmez). */
  const ask = async (who: { token: string }, text: string, acc: SignedUp = A) => {
    const body = (await api(who, acc).post('/ai/ask').send({ text }).expect(200)).body;
    return { message: body.messages.find((m: any) => m.role === 'ASSISTANT') };
  };
  const accessOf = async (who: { userId?: string; membershipId?: string }, accountId: string): Promise<Access> => {
    const userId = who.userId ?? (await db.query('SELECT user_id FROM memberships WHERE id = $1', [who.membershipId])).rows[0].user_id;
    const loaded = await app.get(AccessService).load(userId, accountId);
    if (!loaded.ok) throw new Error('erişim yüklenemedi');
    return loaded.access;
  };

  async function invite(roleId: string, units: object[], name: string) {
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('k5ai'), roleId, units }).expect(201);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: name, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    return { token: acc.body.accessToken, membershipId: acc.body.membershipId };
  }

  async function sale(acc: SignedUp, branchId: string, receiptNo: string, total: number) {
    const sourceId = randomUUID();
    await db.query(`INSERT INTO sales_sources (id, account_id, business_id, name, kind, updated_at) VALUES ($1, $2, $3, 'Kasa', 'FILE', now())`, [sourceId, acc.accountId, acc.businessId]);
    const id = randomUUID();
    await db.query(
      `INSERT INTO sales (id, account_id, business_id, branch_id, source_id, external_id, receipt_no, sold_at, total, updated_at) VALUES ($1, $2, $3, $4, $5, $6, $6, now() - interval '1 hour', $7, now())`,
      [id, acc.accountId, acc.businessId, branchId, sourceId, receiptNo, total],
    );
    return id;
  }

  const invoice = (acc: SignedUp, branchId: string, partyId: string, documentNo: string) =>
    api(acc, acc)
      .post('/finance/invoices')
      .send({ branchId, kind: 'PURCHASE', partyType: 'SUPPLIER', partyId, documentNo, documentDate: istDay(-2), lines: [{ productName: 'Domates', quantity: 2, unit: 'kg', unitPrice: 1_000, vatRate: 1 }] })
      .expect(201)
      .then((r) => r.body.id as string);

  beforeAll(async () => {
    delete process.env.AI_DRIVER;
    app = await createTestApp();
    tools = app.get(AiToolsService);
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Asistan Kafe');
    B = await signup(app, 'Öbür Hesap');
    for (const [who, acc] of [[A, A], [B, B]] as const) for (const m of ['AI', 'FINANCE']) await api(who, acc).put(`/modules/${m}`).send({ enabled: true }).expect(200);
    kadikoy = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;

    // Şube müdürü: yalnız merkez şubede satış ve finans görür.
    const mgrRole = (
      await api(A)
        .post('/roles')
        .send({ name: 'Şube müdürü K5', permissions: ['SALES_VIEW', 'FINANCE_VIEW', 'AI_USE'].map((permission) => ({ permission, scope: 'BRANCH' })) })
        .expect(201)
    ).body.id;
    manager = await invite(mgrRole, [{ branchId: A.branchId }], 'Merkez Müdürü');
    // Yalnız asistanı kullanan kişi: satış ve finans yetkisi yok.
    const clerkRole = (await api(A).post('/roles').send({ name: 'Asistan K5', permissions: [{ permission: 'AI_USE', scope: 'BRANCH' }] }).expect(201)).body.id;
    clerk = await invite(clerkRole, [{ branchId: A.branchId }], 'Yalnız Asistan');

    ids.partyA = (await api(A).post('/finance/parties').send({ businessId: A.businessId, name: 'Hal Sebze Toptan', isSupplier: true }).expect(201)).body.id;
    ids.partyB = (await api(B, B).post('/finance/parties').send({ businessId: B.businessId, name: 'Hal Sebze Toptan', isSupplier: true }).expect(201)).body.id;
    ids.saleMain = await sale(A, A.branchId, 'K5-7001', 12_500);
    ids.saleKadikoy = await sale(A, kadikoy, 'K5-7002', 9_900);
    ids.saleOther = await sale(B, B.branchId, 'K5-7001', 4_000);
    ids.invMain = await invoice(A, A.branchId, ids.partyA, 'K5F-001');
    ids.invKadikoy = await invoice(A, kadikoy, ids.partyA, 'K5F-002');
    ids.invOther = await invoice(B, B.branchId, ids.partyB, 'K5F-001');
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  it('sahip: fiş, fatura ve cari tek kayda bağlanır; başka hesabın kaydı görünmez', async () => {
    const s = await ask(A, 'K5-7001 numaralı fiş');
    expect(s.message.intent).toBe('find_sale');
    expect(s.message.content).toContain('K5-7001 numaralı fiş');
    expect(s.message.content).toContain('125,00');
    const saleLinks = s.message.sources.filter((x: any) => x.kind === 'sale');
    expect(saleLinks).toEqual([expect.objectContaining({ id: ids.saleMain, path: `/panel/fisler?fis=${ids.saleMain}`, label: 'K5-7001' })]);

    const f = await ask(A, 'K5F-001 numaralı fatura');
    expect(f.message.intent).toBe('find_invoice');
    expect(f.message.sources.filter((x: any) => x.kind === 'invoice')).toEqual([expect.objectContaining({ id: ids.invMain, path: `/panel/finans/faturalar?belge=${ids.invMain}` })]);

    const c = await ask(A, 'Hal Sebze carisinin bakiyesi');
    expect(c.message.intent).toBe('find_party');
    expect(c.message.content).toContain('Hal Sebze Toptan');
    expect(c.message.sources.filter((x: any) => x.kind === 'party')).toEqual([expect.objectContaining({ id: ids.partyA, path: `/panel/finans/cariler/${ids.partyA}` })]);
    expect(JSON.stringify([s, f, c])).not.toContain(ids.partyB);
    expect(JSON.stringify([s, f, c])).not.toContain(ids.saleOther);
    expect(JSON.stringify([s, f, c])).not.toContain(ids.invOther);
  });

  it('şube müdürü: başka şubenin fişi ve faturası dönmez, bağlantısı verilmez', async () => {
    const own = await ask(manager, 'K5-7001 numaralı adisyon');
    expect(own.message.sources.filter((x: any) => x.kind === 'sale').map((x: any) => x.id)).toEqual([ids.saleMain]);

    const other = await ask(manager, 'K5-7002 numaralı fiş');
    expect(other.message.content).toContain('bulunamadı');
    expect(JSON.stringify(other)).not.toContain(ids.saleKadikoy);

    const inv = await ask(manager, 'K5F-002 numaralı fatura');
    expect(inv.message.content).toContain('bulunamadı');
    expect(JSON.stringify(inv)).not.toContain(ids.invKadikoy);

    // Ad aramasında da yalnız kendi şubesinin belgesi.
    const byName = await ask(manager, 'Hal Sebze faturası K5F');
    expect(byName.message.sources.filter((x: any) => x.kind === 'invoice').map((x: any) => x.id)).toEqual([ids.invMain]);
  });

  it('yetkisiz kişi: araç veri döndürmez, bağlantı yok', async () => {
    for (const text of ['K5-7001 numaralı fiş', 'K5F-001 numaralı fatura', 'Hal Sebze carisinin bakiyesi']) {
      const r = await ask(clerk, text);
      expect(r.message.sources).toEqual([]);
      expect(r.message.content).not.toContain('Hal Sebze Toptan');
      expect(r.message.content).not.toContain('125,00');
    }
  });

  it('araç doğrudan çağrılınca da kapsam sunucuda: başka şube kaydına bağlantı düşer, başka hesap boş', async () => {
    const mgr = await accessOf(manager, A.accountId);
    const r = await tools.run('find_sale', mgr, new Date(), { q: 'K5-700' });
    expect(r.sources.filter((x) => (x as any).kind === 'sale').map((x) => (x as any).id)).toEqual([ids.saleMain]);
    expect(JSON.stringify(r)).not.toContain(ids.saleKadikoy);

    const owner = await accessOf(A, A.accountId);
    const all = await tools.run('find_sale', owner, new Date(), { q: 'K5-700' });
    expect(all.sources.filter((x) => (x as any).kind === 'sale').map((x) => (x as any).id).sort()).toEqual([ids.saleMain, ids.saleKadikoy].sort());

    const otherAcc = await accessOf(B, B.accountId);
    const p = await tools.run('find_party', otherAcc, new Date(), { q: 'Hal Sebze' });
    expect(p.sources.filter((x) => (x as any).kind === 'party').map((x) => (x as any).id)).toEqual([ids.partyB]);

    const empty = await tools.run('find_invoice', owner, new Date(), { q: '' });
    expect(empty.text).toContain('Hangi faturayı');
    expect(empty.sources.some((x) => (x as any).kind)).toBe(false);
  });

  it('MCP: tek kayıt araçları arama şemasıyla listelenir', async () => {
    const res = await api(A).post('/ai/connections').send({ name: 'Masaüstü', days: 30 }).expect(201);
    const mcp = () => request(app.getHttpServer()).post('/mcp').set('Authorization', `Bearer ${res.body.token}`);
    const list = await mcp().send({ jsonrpc: '2.0', id: 1, method: 'tools/list' }).expect(200);
    const tool = list.body.result.tools.find((t: any) => t.name === 'find_sale');
    expect(tool.inputSchema.required).toEqual(['q']);
    const call = await mcp().send({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'find_sale', arguments: { q: 'K5-7001' } } }).expect(200);
    expect(call.body.result.structuredContent.sources).toEqual(expect.arrayContaining([expect.objectContaining({ id: ids.saleMain })]));
    expect(JSON.stringify(call.body)).not.toContain(ids.saleOther);
  });
});

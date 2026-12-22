/**
 * "Bunu yorumla" gibi takip soruları: yorum, önceki yanıtın çözülmüş tarihi ve
 * şubesiyle yapılır; soru metni yeni saatle yeniden okunmaz. Kapsam bilinmiyor
 * ya da artık görülemiyorsa yorum yapılmaz ve kredi ayrılmaz.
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

const NIGHT = new Date('2026-12-31T23:30:00+03:00');
const NEW_YEAR = new Date('2027-01-01T00:30:00+03:00');

describe('asistan takip sorusu', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let B: SignedUp;
  let kadikoy: string;
  let clock = NIGHT;
  let provider: FakeAiProvider;

  const post = async (body: Record<string, unknown>, token = A.token) => (await as(app, token, A.accountId).post('/ai/ask').send(body).expect(200)).body;
  const first = async (text: string, token = A.token) => {
    clock = NIGHT;
    const r = await post({ text }, token);
    expect(r.credits).toBe(0);
    return { conversationId: r.conversation.id as string, answer: r.messages[1] };
  };
  const follow = (conversationId: string, at = NEW_YEAR, text = 'Bunu yorumla', token = A.token) => {
    clock = at;
    return post({ text, conversationId }, token);
  };
  const context = () => provider.calls.at(-1)?.context as { tool: string; text: string; table: { rows: unknown[][] } | null; data: unknown; tarih?: string };
  const ledger = async () =>
    (await db.query(`SELECT (SELECT count(*) FROM ai_call_holds WHERE account_id=$1)::int AS holds, (SELECT count(*) FROM ai_credit_entries WHERE account_id=$1 AND kind='USAGE')::int AS entries`, [A.accountId])).rows[0];

  /** Sağlayıcı çağrılmadan ve kredi ayrılmadan yeni soru istenir. */
  async function asksAgain(run: () => Promise<any>, tool: string) {
    const before = { calls: provider.calls.length, ledger: await ledger() };
    const r = await run();
    expect(r.credits).toBe(0);
    expect(r.messages[1]).toMatchObject({ intent: tool, credits: 0, model: null, sources: [], table: null, grounding: 'none' });
    expect(r.messages[1].content).toMatch(/soru(?:yu|nuzu).*yeniden sorun/i);
    expect(r.messages[1].content).not.toMatch(/\d,\d\d TL/);
    expect({ calls: provider.calls.length, ledger: await ledger() }).toEqual(before);
    return r;
  }

  beforeAll(async () => {
    const previous = process.env.AI_DRIVER;
    process.env.AI_DRIVER = 'fake';
    try {
      app = await createTestApp();
    } finally {
      if (previous === undefined) delete process.env.AI_DRIVER;
      else process.env.AI_DRIVER = previous;
    }
    for (const s of [AiService, SalesDepthService, FinanceReportsService]) (app.get(s) as { now: () => Date }).now = () => clock;
    provider = app.get<FakeAiProvider>(AI_PROVIDER);
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Takip Kafe');
    B = await signup(app, 'Yabancı Kafe');
    const api = as(app, A.token, A.accountId);
    for (const m of ['AI', 'FINANCE']) await api.put(`/modules/${m}`).send({ enabled: true }).expect(200);
    kadikoy = (await api.post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    const source = randomUUID();
    await db.query("INSERT INTO sales_sources(id,account_id,business_id,name,kind,updated_at) VALUES ($1,$2,$3,'Kasa','FILE',now())", [source, A.accountId, A.businessId]);
    for (const [branch, at, category, total] of [
      [A.branchId, '2026-11-10T13:00', 'Kasım ürünü', 11_100],
      [kadikoy, '2026-11-12T13:00', 'Kasım Kadıköy', 22_200],
      [A.branchId, '2026-12-05T13:00', 'Aralık ürünü', 33_300],
      [A.branchId, '2026-12-31T20:00', 'Yılbaşı', 44_400],
      [A.branchId, '2027-01-01T00:10', 'Ocak ürünü', 55_500],
    ] as const) {
      const id = randomUUID();
      await db.query(
        `INSERT INTO sales(id,account_id,business_id,branch_id,source_id,external_id,sold_at,type,status,total,currency,updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,'SALE','COMPLETED',$8,'TRY',now())`,
        [id, A.accountId, A.businessId, branch, source, id, new Date(`${at}:00+03:00`).toISOString().slice(0, 19), total],
      );
      await db.query('INSERT INTO sale_items(id,account_id,sale_id,name,category,quantity,unit_price,total) VALUES ($1,$2,$3,$4,$4,1,$5,$5)', [randomUUID(), A.accountId, id, category, total]);
    }
    const category = randomUUID();
    await db.query("INSERT INTO expense_categories(id,account_id,business_id,name,updated_at) VALUES ($1,$2,$3,'Malzeme',now())", [category, A.accountId, A.businessId]);
    for (const [day, amount] of [['2026-12-02', 12_300], ['2027-01-01', 45_600]] as const) {
      await db.query("INSERT INTO expenses(id,account_id,business_id,branch_id,category_id,business_date,amount,payment_method,created_by_name,updated_at) VALUES ($1,$2,$3,$4,$5,$6,$7,'CASH','Test',now())", [randomUUID(), A.accountId, A.businessId, A.branchId, category, day, amount]);
    }
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  it('31 Aralık\'ta sorulan "geçen ay", 1 Ocak\'ta yorumlanınca yine Kasım\'dır', async () => {
    const q = await first('Geçen ay kategori ciroları');
    expect(q.answer.content).toContain('1 Kasım 2026 – 30 Kasım 2026');
    const r = await follow(q.conversationId);
    expect(r.credits).toBeGreaterThan(0);
    expect(context()).toMatchObject({ tool: 'sales_by_category', data: null, table: q.answer.table });
    expect(context().text).toContain('1 Kasım 2026 – 30 Kasım 2026');
    expect(JSON.stringify(context())).not.toMatch(/Aralık ürünü|Yılbaşı|Ocak ürünü/);
    // Çözülmüş kapsam ekrana verilmez.
    expect(JSON.stringify(q.answer)).not.toContain('previous');
  });

  it('adı yazılan şube ve süren ay da ilk yanıttaki gibidir', async () => {
    const branch = await first('Geçen ay Kadıköy şubesinde kategori ciroları');
    expect(branch.answer.table.rows).toEqual([['Kasım Kadıköy', 1, '222,00 TL', '%100']]);
    await follow(branch.conversationId);
    expect(context().table).toEqual(branch.answer.table);
    expect(context().text).toContain('Kadıköy');

    const month = await first('Bu ay kategori ciroları');
    await follow(month.conversationId, NEW_YEAR, 'Neden böyle?');
    expect(context().table).toEqual(month.answer.table);
    expect(context().text).toContain('1 Aralık 2026 – 31 Aralık 2026');

    const chart = await first('Bu ay gelir gider');
    expect(chart.answer.intent).toBe('income_expense');
    await follow(chart.conversationId);
    expect(context().text).toContain('1 Aralık 2026 – 31 Aralık 2026');
    expect(context().text).not.toContain('henüz bitmedi');
  });

  it('günlük ciro ve ay gideri de ilk yanıtın günüyle yorumlanır', async () => {
    const today = await first('Bugün ciro ne kadar?');
    expect(today.answer.content).toContain('444,00 TL');
    await follow(today.conversationId);
    expect(context()).toMatchObject({ tool: 'revenue_today', table: today.answer.table });
    expect(context().tarih).toContain('31 Aralık 2026');

    const spent = await first('Bu ay giderler ne kadar?');
    expect(spent.answer).toMatchObject({ intent: 'expenses_month', content: expect.stringContaining('123,00 TL') });
    await follow(spent.conversationId);
    expect(context().text).toContain('123,00 TL');
    expect(context().text).not.toContain('456,00 TL');
  });

  it('yalnız şu anı gösteren yanıt ertesi gün yorumlanmaz, aynı gün yorumlanır', async () => {
    for (const [text, tool] of [['Bugün neye dikkat edeyim?', 'daily_priorities'], ['Vadesi geçen faturalar', 'overdue_invoices']] as const) {
      const q = await first(text);
      expect(q.answer.intent).toBe(tool);
      await asksAgain(() => follow(q.conversationId), tool);
      const same = await first(text);
      expect((await follow(same.conversationId, new Date(NIGHT.getTime() + 60_000))).credits).toBeGreaterThan(0);
      expect(context().tool).toBe(tool);
    }
  });

  it('kapsamı saklanmamış eski yanıtta yeni soru istenir; kredi ayrılmaz', async () => {
    const q = await first('Geçen ay kategori ciroları');
    await db.query("UPDATE ai_messages SET data = data - 'answered' WHERE conversation_id=$1", [q.conversationId]);
    const r = await asksAgain(() => follow(q.conversationId), 'sales_by_category');
    expect(r.messages[1].suggestions[0].key).toBe('sales_by_category');
    // Yanıtsız kalan takip yeniden yazılınca da tahmin edilmez.
    await asksAgain(() => follow(q.conversationId, new Date(NEW_YEAR.getTime() + 60_000)), 'sales_by_category');

    const older = await first('Geçen ay kategori ciroları');
    await db.query('UPDATE ai_messages SET data = NULL WHERE conversation_id=$1', [older.conversationId]);
    await asksAgain(() => follow(older.conversationId), 'sales_by_category');

    const broken = await first('Geçen ay kategori ciroları');
    await db.query(`UPDATE ai_messages SET data = jsonb_set(data::jsonb, '{answered,period,from}', '"dün"') WHERE conversation_id=$1 AND role='ASSISTANT'`, [broken.conversationId]);
    await asksAgain(() => follow(broken.conversationId), 'sales_by_category');
  });

  it('yanıt verilmemiş dönem sorusu yorumlanmaz', async () => {
    const q = await first('Geçen ay Bostancı şubesinde kategori ciroları');
    expect(q.answer.grounding).toBe('none');
    await asksAgain(() => follow(q.conversationId), 'sales_by_category');
  });

  it('saklanan şube görülemiyorsa ya da yetki değiştiyse yorum yapılmaz', async () => {
    const foreign = await first('Geçen ay Kadıköy şubesinde kategori ciroları');
    await db.query(`UPDATE ai_messages SET data = jsonb_set(data::jsonb, '{answered,branchId}', to_jsonb($2::text)) WHERE conversation_id=$1 AND role='ASSISTANT'`, [foreign.conversationId, B.branchId]);
    await asksAgain(() => follow(foreign.conversationId), 'sales_by_category');

    const api = as(app, A.token, A.accountId);
    const role = (await api.post('/roles').send({ name: 'Takip rolü', permissions: ['SALES_VIEW', 'FINANCE_VIEW', 'AI_USE'].map((permission) => ({ permission, scope: 'BRANCH' })) }).expect(201)).body.id;
    const inv = await api.post('/invitations').send({ email: uniqueEmail('takip'), roleId: role, units: [{ branchId: A.branchId }, { branchId: kadikoy }] }).expect(201);
    const member = (await request(app.getHttpServer()).post('/invitations/accept').send({ token: inv.body.token, fullName: 'Şube Sorumlusu', password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true }).expect(200)).body;
    const q = await first('Geçen ay kategori ciroları', member.accessToken);
    expect(q.answer.content).toContain('222,00');
    // Arada yorum olsa da rapor bulunur.
    await follow(q.conversationId, new Date(NIGHT.getTime() + 60_000), 'Bunu yorumla', member.accessToken);
    expect(context().table).toEqual(q.answer.table);
    await db.query('DELETE FROM membership_units WHERE membership_id=$1 AND branch_id=$2', [member.membershipId, kadikoy]);
    const r = await asksAgain(() => follow(q.conversationId, NEW_YEAR, 'Bunu yorumla', member.accessToken), 'sales_by_category');
    expect(r.messages[1].content).toContain('Erişim kapsamınız değişti');
    await db.query("DELETE FROM role_permissions WHERE role_id=$1 AND permission='SALES_VIEW'", [role]);
    const none = await asksAgain(() => follow(q.conversationId, new Date(NEW_YEAR.getTime() + 60_000), 'Bunu yorumla', member.accessToken), 'sales_by_category');
    expect(none.messages[1].suggestions ?? []).not.toContainEqual(expect.objectContaining({ key: 'sales_by_category' }));
  });

  it('art arda yorumların hepsi ilk raporun kapsamını kullanır', async () => {
    for (const [text, tool] of [['Geçen ay Kadıköy şubesinde kategori ciroları', 'sales_by_category'], ['Bugün ciro ne kadar?', 'revenue_today']] as const) {
      const q = await first(text);
      for (const [i, ask] of ['Bunu yorumla', 'Neden böyle?', 'Ne yapmalıyım?'].entries()) {
        const r = await follow(q.conversationId, new Date(NEW_YEAR.getTime() + i * 60_000), ask);
        expect(r.credits).toBeGreaterThan(0);
        expect(context()).toMatchObject({ tool, table: q.answer.table });
        expect(context().tarih).toContain('31 Aralık 2026');
        expect(r.messages[1]).toMatchObject({ intent: 'free', grounding: 'data' });
        expect(JSON.stringify(r.messages)).not.toMatch(/"basis"|"answered"|"units"/);
      }
    }
  });

  it('yorumda dayanılan raporun kapsamı yoksa sonraki yorum da ücretsiz geri çevrilir', async () => {
    const q = await first('Geçen ay kategori ciroları');
    await follow(q.conversationId);
    await db.query("UPDATE ai_messages SET data = data - 'answered' WHERE conversation_id=$1", [q.conversationId]);
    await asksAgain(() => follow(q.conversationId, new Date(NEW_YEAR.getTime() + 60_000)), 'sales_by_category');
    await asksAgain(() => follow(q.conversationId, new Date(NEW_YEAR.getTime() + 120_000)), 'sales_by_category');

    // Dayanağı saklanmamış eski yorumların ardındaki rapor bulunur.
    const older = await first('Geçen ay kategori ciroları');
    await follow(older.conversationId);
    await follow(older.conversationId, new Date(NEW_YEAR.getTime() + 60_000));
    await db.query("UPDATE ai_messages SET data = data - 'basis' - 'answered' WHERE conversation_id=$1 AND intent='free'", [older.conversationId]);
    expect((await follow(older.conversationId, new Date(NEW_YEAR.getTime() + 120_000))).credits).toBeGreaterThan(0);
    expect(context().table).toEqual(older.answer.table);
    await db.query("UPDATE ai_messages SET data = data - 'basis' - 'answered' WHERE conversation_id=$1", [older.conversationId]);
    await asksAgain(() => follow(older.conversationId, new Date(NEW_YEAR.getTime() + 180_000)), 'sales_by_category');
  });

  it('araya giren serbest sorudan sonra önceki rapor yorumlanmış sayılmaz', async () => {
    const q = await first('Geçen ay kategori ciroları');
    await follow(q.conversationId, NEW_YEAR, 'Hava nasıl olacak?');
    expect(provider.calls.at(-1)?.context).toBeNull();
    await follow(q.conversationId, new Date(NEW_YEAR.getTime() + 60_000));
    expect(provider.calls.at(-1)?.context).toBeNull();
  });

  // Yeni şube hesap kapsamını değiştirmez; bu yüzden en sonda.
  it('kapsanan şubeler değiştiyse yeni soru istenir', async () => {
    const all = await first('Geçen ay kategori ciroları');
    const one = await first('Geçen ay Kadıköy şubesinde kategori ciroları');
    await as(app, A.token, A.accountId).post('/branches').send({ businessId: A.businessId, name: 'Moda' }).expect(201);
    await asksAgain(() => follow(all.conversationId), 'sales_by_category');
    await follow(one.conversationId);
    expect(context().table).toEqual(one.answer.table);
  });

  it('şube arşivlendiyse günlük ciro yeniden sorulur; ay gideri arşivdeki şubeyle aynı kalır', async () => {
    const id = randomUUID();
    await db.query(
      `INSERT INTO sales(id,account_id,business_id,branch_id,source_id,external_id,sold_at,type,status,total,currency,updated_at)
       SELECT $1::uuid,account_id,business_id,$2::uuid,source_id,($1::uuid)::text,'2026-12-31T18:00:00','SALE','COMPLETED',10000,'TRY',now() FROM sales WHERE account_id=$3 LIMIT 1`,
      [id, kadikoy, A.accountId],
    );
    await db.query(
      `INSERT INTO expenses(id,account_id,business_id,branch_id,category_id,business_date,amount,payment_method,created_by_name,updated_at)
       SELECT gen_random_uuid(),account_id,business_id,$1::uuid,category_id,'2026-12-10',10000,'CASH','Test',now() FROM expenses WHERE account_id=$2 LIMIT 1`,
      [kadikoy, A.accountId],
    );
    const today = await first('Bugün ciro ne kadar?');
    expect(today.answer.content).toContain('544,00 TL');
    const repeated = await first('Bugün ciro ne kadar?');
    await follow(repeated.conversationId, new Date(NIGHT.getTime() + 60_000));
    const spent = await first('Bu ay giderler ne kadar?');
    expect(spent.answer.content).toContain('223,00 TL');

    await db.query('UPDATE branches SET archived_at = now() WHERE id = $1', [kadikoy]);
    const r = await asksAgain(() => follow(today.conversationId), 'revenue_today');
    expect(r.messages[1].content).toContain('şubeleri artık aynı değil');
    await asksAgain(() => follow(repeated.conversationId), 'revenue_today');
    await follow(spent.conversationId);
    expect(context().tool).toBe('expenses_month');
    expect(context().text).toContain('223,00 TL');
  });
});

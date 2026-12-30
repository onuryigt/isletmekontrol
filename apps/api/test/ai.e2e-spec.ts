/**
 * 56. aşama: yapay zekâ asistanı. Modül kapalıyken kapalı; hazır sorular
 * kredisiz; sağlayıcı yokken yardım yanıtı; konuşmalar yalnızca sahibine;
 * kredi defteri, kişi sınırı, bitme ve ay devri (deneme sağlayıcısıyla);
 * dış asistan bağlantısı (MCP); hesaplar arası ayrım ve kişisel veri dökümü.
 */
import { INestApplication } from '@nestjs/common';
import { unzipSync } from 'fflate';
import { Client } from 'pg';
import request from 'supertest';

import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail, uniqueVkn } from './helpers';
import { localStamp } from '../src/reports/local-stamp';

interface Person {
  token: string;
  membershipId: string;
}

const istDay = (offsetDays: number) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() + offsetDays * 86_400_000));
const ist = (day: string, hm: string) => new Date(`${day}T${hm}:00+03:00`).toISOString();

function mondayOf(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  const wd = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - wd);
  return d.toISOString().slice(0, 10);
}

async function inviteInto(app: INestApplication, owner: SignedUp, roleName: string, units: object[], name: string): Promise<Person> {
  const api = as(app, owner.token, owner.accountId);
  const roles = await api.get('/roles').expect(200);
  const role = roles.body.find((r: any) => r.name === roleName);
  const inv = await api.post('/invitations').send({ email: uniqueEmail('yz'), roleId: role.id, units }).expect(201);
  const acc = await request(app.getHttpServer())
    .post('/invitations/accept')
    .send({ token: inv.body.token, fullName: name, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
    .expect(200);
  return { token: acc.body.accessToken, membershipId: acc.body.membershipId };
}

describe('yapay zekâ asistanı (sağlayıcı tanımlı değil)', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let B: SignedUp;
  let mgr: Person;
  let staff: Person;
  let mgrConv: string;
  let ownerConv: string;

  const api = (p: { token: string }, account: SignedUp = A) => as(app, p.token, account.accountId);
  const mcp = (token: string | null) => {
    const r = request(app.getHttpServer()).post('/mcp');
    if (token) r.set('Authorization', `Bearer ${token}`);
    return r;
  };
  const rpc = (token: string, method: string, params?: object, id: number | string = 1) => mcp(token).send({ jsonrpc: '2.0', id, method, ...(params ? { params } : {}) });

  beforeAll(async () => {
    delete process.env.AI_DRIVER;
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Asistan Kafe');
    B = await signup(app, 'Başka Hesap');
    mgr = await inviteInto(app, A, 'Şube Müdürü', [{ branchId: A.branchId }], 'Müdür Asistan');
    staff = await inviteInto(app, A, 'Personel', [{ branchId: A.branchId }], 'Yarınki Çalışan');
    const tomorrow = istDay(1);
    await api(A)
      .post('/shifts')
      .send({ branchId: A.branchId, membershipId: staff.membershipId, startsAt: ist(tomorrow, '09:00'), endsAt: ist(tomorrow, '17:00'), allowWarnings: true })
      .expect(201);
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  it('modül kapalıyken asistan, bağlantı ve kullanım uçları kapalı', async () => {
    for (const r of [api(A).get('/ai'), api(A).post('/ai/ask').send({ text: 'merhaba' }), api(A).get('/ai/usage'), api(A).get('/ai/connections')]) {
      const res = await r;
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('MODULE_DISABLED');
    }
    const mods = await api(A).get('/modules').expect(200);
    expect(mods.body.find((m: any) => m.key === 'AI')).toMatchObject({ enabled: false });
    await api(A).put('/modules/AI').send({ enabled: true }).expect(200);
  });

  it('genel bakış: aylık kredi, hazır sorular, sağlayıcı yok', async () => {
    const res = await api(A).get('/ai').expect(200);
    expect(res.body).toMatchObject({ driver: 'none', providerAvailable: false, canManage: true, monthlyCredits: 500, retentionDays: 90 });
    expect(res.body.balance).toMatchObject({ balance: 500, monthly: { granted: 500, used: 0, remaining: 500 }, exhausted: false });
    expect(res.body.models).toEqual([]);
    expect(res.body.features.freeText).toBe(false);
    expect(res.body.presets.filter((p: any) => p.featured)).toHaveLength(4);
    // Stok modülü kapalı: stok sorusu listede yok.
    expect(res.body.presets.map((p: any) => p.key)).not.toContain('critical_stock');
    expect(res.body.categories.map((c: any) => c.key)).toEqual(['SALES', 'FINANCE', 'STAFF', 'OPERATIONS']);
    expect(typeof res.body.greeting).toBe('string');
    expect(res.body.settings).toMatchObject({ warnPercent: 20, perUserMonthlyLimit: null });
    // İkinci açılışta aylık kredi ikinci kez yazılmaz.
    expect((await api(A).get('/ai').expect(200)).body.balance.balance).toBe(500);
  });

  it('personel asistanı kullanamaz; müdür kullanır ama yönetemez', async () => {
    await api(staff).get('/ai').expect(403);
    const m = await api(mgr).get('/ai').expect(200);
    expect(m.body.canManage).toBe(false);
    expect(m.body.settings).toBeNull();
    expect(m.body.presets.some((p: any) => p.key === 'tomorrow_shifts')).toBe(true);
    await api(mgr).put('/ai/settings').send({ warnPercent: 10 }).expect(403);
    await api(mgr).get('/ai/usage').expect(403);
  });

  it('hazır soru kendi verisiyle ve kredisiz yanıtlanır', async () => {
    const res = await api(A).post('/ai/ask').send({ text: 'Yarın kimler çalışıyor?', tool: 'tomorrow_shifts' }).expect(200);
    expect(res.body.credits).toBe(0);
    expect(res.body.balance.balance).toBe(500);
    expect(res.body.messages).toHaveLength(2);
    const answer = res.body.messages[1];
    expect(answer).toMatchObject({ role: 'ASSISTANT', intent: 'tomorrow_shifts', credits: 0, model: null });
    expect(answer.content).toContain('1 kişi');
    expect(JSON.stringify(answer.table.rows)).toContain('Yarınki Çalışan');
    expect(answer.sources[0]).toMatchObject({ path: '/panel/vardiya' });
    ownerConv = res.body.conversation.id;
    // Aynı konuşmaya serbest metin; anahtar sözcükle eşleşir.
    const more = await api(A).post('/ai/ask').send({ conversationId: ownerConv, text: 'yarın kim çalışıyor acaba' }).expect(200);
    expect(more.body.messages[1].intent).toBe('tomorrow_shifts');
    const conv = await api(A).get(`/ai/conversations/${ownerConv}`).expect(200);
    expect(conv.body.messages).toHaveLength(4);
  });

  it('eşleşmeyen soru ve belge: sağlayıcı yok diye yardım yanıtı, kredi düşmez', async () => {
    const res = await api(mgr).post('/ai/ask').send({ text: 'hava nasıl olacak' }).expect(200);
    expect(res.body.messages[1].intent).toBe('help');
    expect(res.body.messages[1].content).toContain('sağlayıcı');
    expect(res.body.messages[1].suggestions.length).toBeGreaterThan(0);
    mgrConv = res.body.conversation.id;
    const doc = await api(mgr).post('/ai/ask').send({ text: 'Bu belgeyi özetle', attachment: { name: 'not.txt', text: 'tedarikçi listesi' } }).expect(200);
    expect(doc.body.messages[1].content).toContain('Belge okumak');
    expect(doc.body.messages[0].attachmentName).toBe('not.txt');
    expect(doc.body.credits).toBe(0);
    await api(mgr).post('/ai/ask').send({ text: '' }).expect(400);
    await api(mgr).post('/ai/ask').send({ text: 'x', tool: 'yok_boyle' }).expect(400);
  });

  it('konuşmalar yalnızca sahibine görünür; aranır ve silinir', async () => {
    await api(A).get(`/ai/conversations/${mgrConv}`).expect(404);
    await api(A).delete(`/ai/conversations/${mgrConv}`).expect(404);
    await api(A).post('/ai/ask').send({ conversationId: mgrConv, text: 'merhaba' }).expect(404);
    const mine = await api(A).get('/ai/conversations').expect(200);
    expect(mine.body.items.map((c: any) => c.id)).toEqual([ownerConv]);
    const mgrList = await api(mgr).get('/ai/conversations?q=özetle').expect(200);
    expect(mgrList.body.items).toHaveLength(1);
    expect((await api(mgr).get('/ai/conversations?q=bulunmayan-sozcuk').expect(200)).body.items).toHaveLength(0);
    const del = await api(mgr).post('/ai/ask').send({ text: 'silinecek soru' }).expect(200);
    await api(mgr).delete(`/ai/conversations/${del.body.conversation.id}`).expect(200);
    await api(mgr).get(`/ai/conversations/${del.body.conversation.id}`).expect(404);
    const log = await db.query(`SELECT 1 FROM audit_logs WHERE account_id = $1 AND action = 'ai.conversation_deleted'`, [A.accountId]);
    expect(log.rowCount).toBe(1);
  });

  it('90 günden eski konuşmalar kendiliğinden silinir', async () => {
    const old = await api(A).post('/ai/ask').send({ text: 'eski soru' }).expect(200);
    await db.query(`UPDATE ai_conversations SET last_message_at = now() - interval '91 days' WHERE id = $1`, [old.body.conversation.id]);
    const list = await api(A).get('/ai/conversations').expect(200);
    expect(list.body.items.map((c: any) => c.id)).not.toContain(old.body.conversation.id);
    const left = await db.query('SELECT 1 FROM ai_messages WHERE conversation_id = $1', [old.body.conversation.id]);
    expect(left.rowCount).toBe(0);
  });

  it('ayarlar: doğrulama, özellik kapatma, işlem kaydı', async () => {
    await api(A).put('/ai/settings').send({ modelOrder: ['olmayan-model'] }).expect(400);
    await api(A).put('/ai/settings').send({ warnPercent: 120 }).expect(400);
    const res = await api(A).put('/ai/settings').send({ assistantEnabled: false, perUserMonthlyLimit: 50 }).expect(200);
    expect(res.body.settings).toMatchObject({ assistantEnabled: false, perUserMonthlyLimit: 50 });
    const off = await api(mgr).post('/ai/ask').send({ text: 'Yarın kimler çalışıyor?' }).expect(403);
    expect(off.body.code).toBe('AI_FEATURE_OFF');
    await api(A).put('/ai/settings').send({ assistantEnabled: true, perUserMonthlyLimit: null }).expect(200);
    const log = await db.query(`SELECT meta FROM audit_logs WHERE account_id = $1 AND action = 'ai.settings_updated' ORDER BY created_at`, [A.accountId]);
    expect(log.rowCount).toBe(2);
    expect(log.rows[0].meta.changed).toEqual(expect.arrayContaining(['assistantEnabled', 'perUserMonthlyLimit']));
  });

  it('vardiya önerisi açıklaması sağlayıcı ister', async () => {
    const res = await api(A).post('/ai/shift-explain').send({ branchId: A.branchId, weekStart: mondayOf(istDay(7)) }).expect(403);
    expect(res.body.code).toBe('AI_FEATURE_OFF');
  });

  describe('dış asistan bağlantısı (MCP)', () => {
    let token: string;
    let connId: string;

    it('jeton bir kez gösterilir; süre 90 günü aşamaz', async () => {
      await api(A).post('/ai/connections').send({ name: 'Uzun', days: 91 }).expect(400);
      await api(A).post('/ai/connections').send({ name: '' }).expect(400);
      const res = await api(A).post('/ai/connections').send({ name: 'Claude', days: 30 }).expect(201);
      token = res.body.token;
      connId = res.body.connection.id;
      expect(token).toMatch(/^ikm_/);
      expect(res.body.connection).toMatchObject({ status: 'ACTIVE', daysLeft: 30, mine: true });
      const list = await api(A).get('/ai/connections').expect(200);
      expect(JSON.stringify(list.body)).not.toContain(token);
      const stored = await db.query('SELECT token_hash FROM ai_connections WHERE id = $1', [connId]);
      expect(stored.rows[0].token_hash).not.toBe(token);
    });

    it('initialize, bildirim, araç listesi ve araç çağrısı', async () => {
      const init = await rpc(token, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'deneme', version: '1' } }).expect(200);
      expect(init.body.result).toMatchObject({ protocolVersion: '2025-06-18', serverInfo: { name: 'isletmekontrol' }, capabilities: { tools: {} } });
      await mcp(token).send({ jsonrpc: '2.0', method: 'notifications/initialized' }).expect(202);
      const list = await rpc(token, 'tools/list', undefined, 2).expect(200);
      const names = list.body.result.tools.map((t: any) => t.name);
      expect(names).toContain('tomorrow_shifts');
      expect(list.body.result.tools.every((t: any) => t.annotations.readOnlyHint === true)).toBe(true);
      const call = await rpc(token, 'tools/call', { name: 'tomorrow_shifts', arguments: {} }, 3).expect(200);
      expect(call.body.result.isError).toBe(false);
      expect(call.body.result.content[0].text).toContain('Yarınki Çalışan');
      expect(call.body.result.structuredContent.tool).toBe('tomorrow_shifts');
      const bad = await rpc(token, 'tools/call', { name: 'create_shift' }, 4).expect(200);
      expect(bad.body.error.code).toBe(-32602);
      const unknown = await rpc(token, 'resources/list', undefined, 5).expect(200);
      expect(unknown.body.error.code).toBe(-32601);
      // Kredi harcanmaz.
      expect((await api(A).get('/ai').expect(200)).body.balance.balance).toBe(500);
    });

    it('jetonsuz, yanlış jetonla ve GET ile erişilemez', async () => {
      const none = await mcp(null).send({ jsonrpc: '2.0', id: 1, method: 'ping' }).expect(401);
      expect(none.headers['www-authenticate']).toContain('Bearer');
      await mcp('ikm_yanlis').send({ jsonrpc: '2.0', id: 1, method: 'ping' }).expect(401);
      await mcp(A.token).send({ jsonrpc: '2.0', id: 1, method: 'ping' }).expect(401);
      await request(app.getHttpServer()).get('/mcp').set('Authorization', `Bearer ${token}`).expect(405);
    });

    it('çağrılar kaydedilir ve "Son erişimler"de görünür', async () => {
      const list = await api(A).get('/ai/connections').expect(200);
      const c = list.body.items.find((i: any) => i.id === connId);
      expect(c.callCount).toBeGreaterThanOrEqual(6);
      expect(c.lastTool).toBe('create_shift');
      expect(list.body.recentCalls.some((r: any) => r.tool === 'tomorrow_shifts' && r.ok)).toBe(true);
      expect(list.body.recentCalls.some((r: any) => r.method === 'resources/list' && !r.ok)).toBe(true);
    });

    it('veri grubu kısıtı ve kişinin güncel yetkisi', async () => {
      const sales = await api(A).post('/ai/connections').send({ name: 'Yalnızca satış', categories: ['SALES'] }).expect(201);
      const names = (await rpc(sales.body.token, 'tools/list').expect(200)).body.result.tools.map((t: any) => t.name);
      expect(names.length).toBeGreaterThan(0);
      expect(names).not.toContain('tomorrow_shifts');
      // Modül kapanınca bağlantı da durur; açılınca devam eder.
      await api(A).put('/modules/AI').send({ enabled: false }).expect(200);
      const off = await rpc(token, 'ping').expect(403);
      expect(off.body.code).toBe('MODULE_DISABLED');
      await api(A).put('/modules/AI').send({ enabled: true }).expect(200);
      await rpc(token, 'ping').expect(200);
      // Bağlantılar ayarlardan kapatılabilir.
      await api(A).put('/ai/settings').send({ connectionsEnabled: false }).expect(200);
      expect((await rpc(token, 'ping').expect(403)).body.code).toBe('AI_FEATURE_OFF');
      expect((await api(A).post('/ai/connections').send({ name: 'Yeni' }).expect(403)).body.code).toBe('AI_FEATURE_OFF');
      await api(A).put('/ai/settings').send({ connectionsEnabled: true }).expect(200);
    });

    it('müdürün jetonu müdürün yetkisiyle sınırlı; hesaptan çıkarılınca durur', async () => {
      const m = await api(mgr).post('/ai/connections').send({ name: 'Müdür asistanı' }).expect(201);
      const own = await api(mgr).get('/ai/connections').expect(200);
      expect(own.body.items.map((i: any) => i.id)).toEqual([m.body.connection.id]);
      await api(mgr).get('/ai/connections?all=true').expect(403);
      const all = await api(A).get('/ai/connections?all=true').expect(200);
      expect(all.body.items.some((i: any) => i.id === m.body.connection.id && i.personName === 'Müdür Asistan')).toBe(true);
      await rpc(m.body.token, 'ping').expect(200);
      await db.query(`UPDATE memberships SET status = 'DISABLED' WHERE id = $1`, [mgr.membershipId]);
      await rpc(m.body.token, 'ping').expect(401);
      await db.query(`UPDATE memberships SET status = 'ACTIVE' WHERE id = $1`, [mgr.membershipId]);
      await rpc(m.body.token, 'ping').expect(200);
      // Yönetici başkasının bağlantısını iptal edebilir.
      await api(A).post(`/ai/connections/${m.body.connection.id}/revoke`).expect(200);
      await rpc(m.body.token, 'ping').expect(401);
    });

    it('süresi dolan ve iptal edilen jeton çalışmaz; arşivleme', async () => {
      const exp = await api(A).post('/ai/connections').send({ name: 'Süresi dolacak', days: 1 }).expect(201);
      await db.query(`UPDATE ai_connections SET expires_at = now() - interval '1 minute' WHERE id = $1`, [exp.body.connection.id]);
      expect((await rpc(exp.body.token, 'ping').expect(401)).body.code).toBe('AI_CONNECTION_EXPIRED');
      expect((await api(A).post(`/ai/connections/${connId}/archive`).expect(409)).body.code).toBe('AI_CONNECTION_ACTIVE');
      await api(A).post(`/ai/connections/${connId}/revoke`).expect(200);
      await rpc(token, 'ping').expect(401);
      const again = await api(A).post(`/ai/connections/${connId}/revoke`).expect(200);
      expect(again.body.alreadyRevoked).toBe(true);
      await api(A).post(`/ai/connections/${connId}/archive`).expect(200);
      const arch = await api(A).post('/ai/connections/archive-inactive').expect(200);
      expect(arch.body.archived).toBe(1);
      const archived = await api(A).get('/ai/connections?archived=true').expect(200);
      expect(archived.body.items.map((i: any) => i.id)).toEqual(expect.arrayContaining([connId, exp.body.connection.id]));
      const active = await api(A).get('/ai/connections').expect(200);
      expect(active.body.items.map((i: any) => i.id)).not.toContain(connId);
      expect(active.body.totals.archived).toBeGreaterThanOrEqual(2);
      const actions = await db.query(`SELECT action FROM audit_logs WHERE account_id = $1 AND action LIKE 'ai.connection_%'`, [A.accountId]);
      expect(new Set(actions.rows.map((r) => r.action))).toEqual(new Set(['ai.connection_created', 'ai.connection_revoked', 'ai.connection_archived']));
    });

    it('kişi başı en çok 10 etkin bağlantı', async () => {
      const active = (await api(A).get('/ai/connections').expect(200)).body.items.filter((i: any) => i.status === 'ACTIVE' && i.mine).length;
      for (let i = active; i < 10; i++) await api(A).post('/ai/connections').send({ name: `Bağlantı ${i}` }).expect(201);
      expect((await api(A).post('/ai/connections').send({ name: 'Fazla' }).expect(409)).body.code).toBe('AI_CONNECTION_LIMIT');
    });

    it('başka hesap bağlantıları göremez ve değiştiremez', async () => {
      await api(B, B).put('/modules/AI').send({ enabled: true }).expect(200);
      const list = await api(B, B).get('/ai/connections?all=true').expect(200);
      expect(list.body.items).toEqual([]);
      expect(list.body.recentCalls).toEqual([]);
      const anyA = (await api(A).get('/ai/connections').expect(200)).body.items[0].id;
      await api(B, B).post(`/ai/connections/${anyA}/revoke`).expect(404);
      await api(B, B).post(`/ai/connections/${anyA}/archive`).expect(404);
      expect((await api(A).get('/ai/connections').expect(200)).body.items.find((i: any) => i.id === anyA).status).toBe('ACTIVE');
    });
  });

  it('başka hesap konuşmaları ve kredi hareketlerini göremez', async () => {
    await api(B, B).get(`/ai/conversations/${ownerConv}`).expect(404);
    await api(B, B).delete(`/ai/conversations/${ownerConv}`).expect(404);
    await api(B, B).post('/ai/ask').send({ conversationId: ownerConv, text: 'merhaba' }).expect(404);
    const usage = await api(B, B).get('/ai/usage').expect(200);
    expect(usage.body.items.every((i: any) => i.kind === 'MONTHLY_GRANT')).toBe(true);
    expect(usage.body.people).toEqual([]);
    expect((await api(B, B).get('/ai/conversations').expect(200)).body.items).toEqual([]);
    // A'nın konuşması duruyor.
    await api(A).get(`/ai/conversations/${ownerConv}`).expect(200);
  });

  it('kişisel veri dökümü konuşmanın içeriğini, hesap dökümü yalnızca özetini taşır', async () => {
    const me = await request(app.getHttpServer()).get('/me/export').set('Authorization', `Bearer ${A.token}`).expect(200);
    const mine = me.body.accounts.find((a: any) => a.ai)?.ai;
    const conv = mine.assistantConversations.find((c: any) => c.title === 'Yarın kimler çalışıyor?');
    expect(conv.messages.length).toBe(4);
    expect(JSON.stringify(conv.messages)).toContain('Yarınki Çalışan');
    expect(mine.assistantConnections.length).toBeGreaterThan(0);
    expect(mine.assistantConnections.every((c: any) => !('tokenHash' in c))).toBe(true);
    const acc = await api(A).get('/account/export').expect(200);
    expect(acc.body.ai.conversations.length).toBeGreaterThanOrEqual(2);
    expect(JSON.stringify(acc.body.ai.conversations)).not.toContain('Yarınki Çalışan');
    expect(acc.body.ai.creditEntries.length).toBeGreaterThan(0);
    expect(JSON.stringify(acc.body.ai.connections)).not.toContain('token_hash');
    expect(acc.body.ai.connections.every((c: any) => !('tokenHash' in c))).toBe(true);
  });
});

describe('yapay zekâ asistanı (deneme sağlayıcısı)', () => {
  let app: INestApplication;
  let db: Client;
  let C: SignedUp;
  let lead: Person;
  const api = (p: { token: string }) => as(app, p.token, C.accountId);
  const ask = (p: { token: string }, body: object) => api(p).post('/ai/ask').send(body);

  beforeAll(async () => {
    const prev = process.env.AI_DRIVER;
    process.env.AI_DRIVER = 'fake';
    try {
      app = await createTestApp();
    } finally {
      if (prev === undefined) delete process.env.AI_DRIVER;
      else process.env.AI_DRIVER = prev;
    }
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    C = await signup(app, 'Kredili Kafe');
    lead = await inviteInto(app, C, 'Vardiya Sorumlusu', [{ branchId: C.branchId }], 'Sorumlu Kişi');
    await api(C).put('/modules/AI').send({ enabled: true }).expect(200);
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  it('modeller ve özellikler açık', async () => {
    const res = await api(C).get('/ai').expect(200);
    expect(res.body).toMatchObject({ driver: 'fake', providerAvailable: true, features: { freeText: true, document: true, shiftExplain: true } });
    expect(res.body.models.map((m: any) => m.key)).toEqual(['fake-dengeli', 'fake-derin', 'fake-hizli']);
    await api(C).put('/ai/settings').send({ modelOrder: ['fake-hizli', 'fake-dengeli', 'fake-hizli'] }).expect(400);
    const ordered = await api(C).put('/ai/settings').send({ modelOrder: ['fake-hizli'] }).expect(200);
    expect(ordered.body.models[0].key).toBe('fake-hizli');
    await api(C).put('/ai/settings').send({ modelOrder: [] }).expect(200);
  });

  it('serbest soru ve belge kredi harcar; hazır soru harcamaz', async () => {
    const free = await ask(C, { text: 'Bu ay neye dikkat etmeliyim?' }).expect(200);
    expect(free.body.messages[1]).toMatchObject({ intent: 'free', model: 'fake-dengeli' });
    expect(free.body.messages[1].content).toContain('Deneme yanıtı');
    expect(free.body.credits).toBeGreaterThanOrEqual(1);
    expect(free.body.balance.balance).toBe(500 - free.body.credits);
    const deep = await ask(C, { text: 'Ayrıntılı değerlendir', model: 'fake-derin', conversationId: free.body.conversation.id }).expect(200);
    expect(deep.body.credits).toBeGreaterThanOrEqual(3);
    await ask(C, { text: 'x', model: 'olmayan' }).expect(400);
    const doc = await ask(C, { text: 'Özetle', attachment: { name: 'fatura.csv', text: 'urun;tutar\nun;120' } }).expect(200);
    expect(doc.body.messages[1].intent).toBe('document');
    expect(doc.body.messages[1].sources.some((s: any) => s.label.includes('fatura.csv'))).toBe(true);
    const preset = await ask(C, { text: 'Onay bekleyen neler var?', tool: 'pending_approvals' }).expect(200);
    expect(preset.body.credits).toBe(0);
    const conv = await api(C).get(`/ai/conversations/${free.body.conversation.id}`).expect(200);
    expect(conv.body.creditsUsed).toBe(free.body.credits + deep.body.credits);
  });

  it('kullanım geçmişi: kalan bakiye, kişi, özellik, süzgeç ve dışa aktarma', async () => {
    await ask(lead, { text: 'Sorumlu sorusu' }).expect(200);
    const res = await api(C).get('/ai/usage').expect(200);
    const usage = res.body.items.filter((i: any) => i.kind === 'USAGE');
    expect(usage.length).toBe(4);
    expect(res.body.items[res.body.items.length - 1]).toMatchObject({ kind: 'MONTHLY_GRANT', amount: 500, balanceAfter: 500, kindLabel: expect.any(String) });
    expect(res.body.items[0].balanceAfter).toBe((await api(C).get('/ai').expect(200)).body.balance.balance);
    expect(res.body.totals.used).toBe(usage.reduce((a: number, i: any) => a - i.amount, 0));
    expect(res.body.byFeature.map((f: any) => f.feature)).toEqual(expect.arrayContaining(['ASSISTANT', 'DOCUMENT']));
    expect(res.body.people.map((p: any) => p.name)).toEqual(expect.arrayContaining(['Sorumlu Kişi']));
    const onlyLead = await api(C).get(`/ai/usage?membershipId=${lead.membershipId}`).expect(200);
    expect(onlyLead.body.items).toHaveLength(1);
    expect(onlyLead.body.items[0].personName).toBe('Sorumlu Kişi');
    const docs = await api(C).get('/ai/usage?feature=DOCUMENT').expect(200);
    expect(docs.body.items).toHaveLength(1);
    await api(C).get('/ai/usage?from=2027-02-10&to=2027-02-01').expect(400);
    const csv = await api(C).get('/ai/usage/export?format=csv').expect(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.text).toContain('Hareket');
    expect(csv.text).toContain('Sorumlu Kişi');
    const xlsx = await api(C).get('/ai/usage/export?format=xlsx').expect(200);
    expect(xlsx.headers['content-disposition']).toContain('.xlsx');
    const log = await db.query(`SELECT 1 FROM audit_logs WHERE account_id = $1 AND action = 'report.exported' AND entity_id = 'ai-credits'`, [C.accountId]);
    expect(log.rowCount).toBe(2);
    // Konuşmanın içeriği kullanım listesinde yok.
    expect(JSON.stringify(res.body)).not.toContain('Sorumlu sorusu');
  });

  it('kişi ve özellik özeti harcanan krediyi ve işlem sayısını toplar; Excel hareketleri taşır', async () => {
    const { items, byPerson, byFeature } = (await api(C).get('/ai/usage').expect(200)).body;
    const usage = items.filter((i: any) => i.kind === 'USAGE');
    const sum = (list: any[]) => ({ credits: list.reduce((a, i) => a - i.amount, 0), count: list.length });
    const mine = usage.filter((i: any) => i.personName === 'Hesap Sahibi');
    const leads = usage.filter((i: any) => i.membershipId === lead.membershipId);
    expect([mine.length, leads.length]).toEqual([3, 1]);
    expect(byPerson.map((p: any) => ({ name: p.personName, credits: p.credits, count: p.count }))).toEqual([{ name: 'Hesap Sahibi', ...sum(mine) }, { name: 'Sorumlu Kişi', ...sum(leads) }]);
    expect(sum(mine).credits).toBeGreaterThan(sum(leads).credits);
    for (const [feature, count] of [['ASSISTANT', 3], ['DOCUMENT', 1]] as const) {
      expect(byFeature.find((f: any) => f.feature === feature)).toMatchObject({ ...sum(usage.filter((i: any) => i.feature === feature)), count });
    }
    const file = await api(C).get('/ai/usage/export?format=xlsx&feature=DOCUMENT').buffer(true).parse((r, cb) => {
      const chunks: Buffer[] = [];
      r.on('data', (c: Buffer) => chunks.push(c));
      r.on('end', () => cb(null, Buffer.concat(chunks)));
    }).expect(200);
    const xml = Buffer.from(unzipSync(new Uint8Array(file.body as Buffer))['xl/worksheets/sheet1.xml']).toString('utf8');
    const rows = [...xml.matchAll(/<row [^>]*>(.*?)<\/row>/gs)].map((r) => [...r[1].matchAll(/<(?:t|v)(?: [^>]*)?>(.*?)<\/(?:t|v)>/gs)].map((c) => c[1]));
    expect(rows).toHaveLength(2);
    expect(rows[0]).toEqual(['Tarih', 'Hareket', 'Özellik', 'Kullanan', 'Model', 'Kredi', 'Kalan', 'Ayrıntı']);
    const doc = usage.find((i: any) => i.feature === 'DOCUMENT');
    expect(rows[1]).toEqual(expect.arrayContaining([localStamp(new Date(doc.createdAt), 'Europe/Istanbul', true), 'Kullanım', doc.featureLabel, 'Hesap Sahibi', doc.model, String(doc.amount), String(doc.balanceAfter)]));
  });

  it('puan: aynı hesaptaki başka kişi puanlayamaz; özet model başına ve son 30 günle sınırlıdır', async () => {
    const free = (await api(C).get('/ai/conversations').expect(200)).body.items.find((c: any) => c.title.startsWith('Bu ay neye'));
    const answers = (await api(C).get(`/ai/conversations/${free.id}`).expect(200)).body.messages.filter((m: any) => m.role === 'ASSISTANT');
    expect(answers.map((m: any) => m.model)).toEqual(['fake-dengeli', 'fake-derin']);
    const rate = (who: { token: string }, id: string, rating: number) => api(who).post(`/ai/messages/${id}/rating`).send({ rating });
    await rate(lead, answers[0].id, 1).expect(404);
    expect((await rate(C, answers[0].id, 1).expect(200)).body.rating).toBe(1);
    await rate(C, answers[1].id, -1).expect(200);
    const ratings = async () => (await api(C).get('/ai').expect(200)).body.ratings;
    const summary = await ratings();
    expect(summary).toMatchObject({ up: 1, down: 1 });
    // Özet yalnız yöneticiye gider.
    expect((await api(lead).get('/ai').expect(200)).body.ratings).toBeNull();
    expect(summary.byModel).toHaveLength(2);
    expect(summary.byModel).toEqual(expect.arrayContaining([{ model: 'fake-dengeli', up: 1, down: 0 }, { model: 'fake-derin', up: 0, down: 1 }]));
    const age = (days: number) => db.query(`UPDATE ai_messages SET rated_at = now() - make_interval(days => $2) WHERE id = $1`, [answers[1].id, days]);
    await age(29);
    expect(await ratings()).toMatchObject({ up: 1, down: 1 });
    await age(31);
    expect(await ratings()).toEqual({ up: 1, down: 0, byModel: [{ model: 'fake-dengeli', up: 1, down: 0 }] });
  });

  it('önce aylık kredi harcanır; ek kredi durur, sonraki aya devreder, aylık bitince ondan düşer', async () => {
    const E = await signup(app, 'Ek Kredili Kafe');
    const e = as(app, E.token, E.accountId);
    await e.put('/modules/AI').send({ enabled: true }).expect(200);
    await e.put('/billing/profile').send({ partyType: 'CORPORATE', name: 'Ek Kredi Ltd. Şti.', taxId: uniqueVkn(), taxOffice: 'Kadıköy', address: 'Örnek Mah. No: 1', city: 'İstanbul', email: 'fatura@ornek.test' }).expect(200);
    const pack = (await e.get('/ai/credit-packs').expect(200)).body.packs.find((p: any) => p.key === 'S');
    await e.post('/ai/credit-packs/purchase').send({ pack: 'S', expectedTotalKurus: pack.totalKurus }).expect(201);
    const extra = pack.credits + pack.bonus;
    const balance = async () => (await e.get('/ai').expect(200)).body.balance;
    expect(await balance()).toMatchObject({ balance: 500 + extra, monthly: { used: 0, remaining: 500 }, extra });
    const first = (await e.post('/ai/ask').send({ text: 'Bu ay neye dikkat etmeliyim?' }).expect(200)).body.credits;
    expect(first).toBeGreaterThan(0);
    expect(await balance()).toMatchObject({ balance: 500 + extra - first, monthly: { used: first, remaining: 500 - first }, extra });

    const { AiService } = await import('../src/ai/ai.service');
    const svc = app.get(AiService);
    const prevNow = svc.now;
    svc.now = () => new Date(ist(istDay(32), '12:00'));
    try {
      expect(await balance()).toMatchObject({ balance: 500 + extra, monthly: { granted: 500, used: 0, remaining: 500 }, extra });
      const expiry = await db.query(`SELECT amount FROM ai_credit_entries WHERE account_id = $1 AND kind = 'EXPIRY'`, [E.accountId]);
      expect(expiry.rows).toEqual([{ amount: -(500 - first) }]);
      // Aylık kredinin 499'u harcandı: sıradaki kullanım kalan 1'i, sonrakiler ek krediyi harcar.
      await db.query(`INSERT INTO ai_credit_entries (id, account_id, kind, amount, period, created_at) SELECT gen_random_uuid(), account_id, 'USAGE', -499, period, created_at FROM ai_credit_entries WHERE account_id = $1 AND kind = 'MONTHLY_GRANT' ORDER BY period DESC LIMIT 1`, [E.accountId]);
      expect(await balance()).toMatchObject({ monthly: { remaining: 1 }, extra });
      const spent = (await e.post('/ai/ask').send({ text: 'Ayrıntılı değerlendir', model: 'fake-derin' }).expect(200)).body.credits;
      expect(spent).toBeGreaterThan(1);
      expect(await balance()).toMatchObject({ balance: 1 + extra - spent, monthly: { remaining: 0 }, extra: 1 + extra - spent });
    } finally {
      svc.now = prevNow;
    }
  });

  it('kişi başı aylık sınır', async () => {
    const used = (await api(lead).get('/ai').expect(200)).body.me.used;
    await api(C).put('/ai/settings').send({ perUserMonthlyLimit: used }).expect(200);
    expect((await ask(lead, { text: 'bir soru daha' }).expect(429)).body.code).toBe('AI_USER_LIMIT');
    // Hazır sorular sınırdan etkilenmez.
    await ask(lead, { text: 'Yarın kimler çalışıyor?' }).expect(200);
    await api(C).put('/ai/settings').send({ perUserMonthlyLimit: null }).expect(200);
  });

  it('bakiye azalınca ayda bir uyarı; bitince serbest soru durur', async () => {
    const balance = (await api(C).get('/ai').expect(200)).body.balance.balance;
    const period = (await db.query(`SELECT period FROM ai_credit_entries WHERE account_id = $1 AND kind = 'MONTHLY_GRANT'`, [C.accountId])).rows[0].period;
    await db.query(`INSERT INTO ai_credit_entries (id, account_id, kind, amount, period, note) VALUES (gen_random_uuid(), $1, 'USAGE', $2, $3, 'test')`, [C.accountId, -(balance - 60), period]);
    await ask(C, { text: 'eşiği geçen soru' }).expect(200);
    await ask(C, { text: 'ikinci soru' }).expect(200);
    const notes = (await api(C).get('/notifications?limit=100').expect(200)).body.items.filter((n: any) => n.kind === 'AI_CREDITS_LOW');
    expect(notes).toHaveLength(1);
    expect(notes[0].link).toBe('/panel/yapay-zeka?sekme=kredi');
    const leadNotes = (await api(lead).get('/notifications?limit=100').expect(200)).body.items.filter((n: any) => n.kind.startsWith('AI_'));
    expect(leadNotes).toHaveLength(0);
    const left = (await api(C).get('/ai').expect(200)).body.balance.balance;
    await db.query(`INSERT INTO ai_credit_entries (id, account_id, kind, amount, period, note) VALUES (gen_random_uuid(), $1, 'USAGE', $2, $3, 'test')`, [C.accountId, -left, period]);
    const done = await ask(C, { text: 'kredi yok' }).expect(402);
    expect(done.body.code).toBe('AI_CREDITS_EXHAUSTED');
    const ov = await api(C).get('/ai').expect(200);
    expect(ov.body.balance).toMatchObject({ balance: 0, exhausted: true });
    const preset = await ask(C, { text: 'Onay bekleyen neler var?' }).expect(200);
    expect(preset.body.credits).toBe(0);
  });

  it('ay dönünce kullanılmayan ücretsiz kredi düşer, yenisi yazılır', async () => {
    const { AiService } = await import('../src/ai/ai.service');
    const svc = app.get(AiService);
    const next = new Date(ist(istDay(32), '12:00'));
    const prevNow = svc.now;
    svc.now = () => next;
    try {
      await db.query(`DELETE FROM ai_credit_entries WHERE account_id = $1 AND note = 'test'`, [C.accountId]);
      const ov = await api(C).get('/ai').expect(200);
      expect(ov.body.balance).toMatchObject({ balance: 500, monthly: { granted: 500, used: 0, remaining: 500 }, extra: 0 });
      const day = next.toISOString().slice(0, 10);
      const usage = await api(C).get(`/ai/usage?from=${day.slice(0, 8)}01&to=${day}`).expect(200);
      expect(usage.body.items.map((i: any) => i.kind)).toEqual(['MONTHLY_GRANT', 'EXPIRY']);
      expect(usage.body.items[1].balanceAfter).toBe(0);
      const again = await api(C).get('/ai').expect(200);
      expect(again.body.balance.balance).toBe(500);
      const kinds = await db.query(`SELECT kind, count(*)::int AS n FROM ai_credit_entries WHERE account_id = $1 GROUP BY kind`, [C.accountId]);
      expect(kinds.rows.find((r) => r.kind === 'MONTHLY_GRANT').n).toBe(2);
      expect(kinds.rows.find((r) => r.kind === 'EXPIRY').n).toBe(1);
    } finally {
      svc.now = prevNow;
    }
  });

  it('vardiya önerisi açıklaması kredi harcar ve öneriyi değiştirmez', async () => {
    const { AiService } = await import('../src/ai/ai.service');
    const svc = app.get(AiService);
    const prevNow = svc.now;
    const next = new Date(ist(istDay(32), '12:00'));
    svc.now = () => next;
    try {
      const weekStart = mondayOf(istDay(7));
      const res = await api(C).post('/ai/shift-explain').send({ branchId: C.branchId, weekStart }).expect(200);
      expect(res.body.text).toContain('Deneme yanıtı');
      expect(res.body.credits).toBeGreaterThanOrEqual(1);
      expect(typeof res.body.summary).toBe('string');
      const shifts = await db.query('SELECT 1 FROM shifts WHERE account_id = $1', [C.accountId]);
      expect(shifts.rowCount).toBe(0);
      await api(C).put('/ai/settings').send({ shiftExplainEnabled: false }).expect(200);
      expect((await api(C).post('/ai/shift-explain').send({ branchId: C.branchId, weekStart }).expect(403)).body.code).toBe('AI_FEATURE_OFF');
      const usage = await api(C).get(`/ai/usage?feature=SHIFT_EXPLAIN&from=${next.toISOString().slice(0, 8)}01&to=${next.toISOString().slice(0, 10)}`).expect(200);
      expect(usage.body.items).toHaveLength(1);
    } finally {
      svc.now = prevNow;
    }
  });
});

describe('yapay zekâ ile belgeden okuma (55. aşamanın okuyucusu)', () => {
  let app: INestApplication;
  let db: Client;
  let D: SignedUp;
  let E: SignedUp;
  const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 0, 0, 0, 0]);
  const api = (p: SignedUp) => as(app, p.token, p.accountId);
  const read = (p: SignedUp) => api(p).post('/finance/invoice-reader/read').query({ businessId: p.businessId }).attach('file', PNG, 'fis.png');
  const status = async (p: SignedUp) => (await api(p).get('/finance/invoice-reader').expect(200)).body;

  beforeAll(async () => {
    const prev = { ai: process.env.AI_DRIVER, reader: process.env.INVOICE_READER_DRIVER };
    process.env.AI_DRIVER = 'fake';
    process.env.INVOICE_READER_DRIVER = 'ai';
    try {
      app = await createTestApp();
    } finally {
      if (prev.ai === undefined) delete process.env.AI_DRIVER;
      else process.env.AI_DRIVER = prev.ai;
      if (prev.reader === undefined) delete process.env.INVOICE_READER_DRIVER;
      else process.env.INVOICE_READER_DRIVER = prev.reader;
    }
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    D = await signup(app, 'Okuyan Kafe');
    E = await signup(app, 'Komşu Okuyan');
    for (const p of [D, E]) await api(p).put('/modules/FINANCE').send({ enabled: true }).expect(200);
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  it('AI modülü kapalıyken okuyucu kapalı görünür ve okuma 403 döner', async () => {
    expect(await status(D)).toMatchObject({ enabled: false, driver: 'ai', reason: expect.stringContaining('Yapay zekâ asistanı modülü') });
    const res = await read(D).expect(403);
    expect(res.body.code).toBe('AI_FEATURE_OFF');
  });

  it('modül açıkken fotoğraf okunur, taslak döner, kredi düşer, hiçbir fatura yazılmaz', async () => {
    await api(D).put('/modules/AI').send({ enabled: true }).expect(200);
    // Ekran okumadan önce modeli ve ayrılacak krediyi gösterir; ilk sıradaki seçim yapılmazsa okuyacak olandır.
    const open = await status(D);
    expect(open).toEqual({ enabled: true, driver: 'ai', background: true, balance: 500, models: expect.any(Array) });
    expect(open.models.map((m: { key: string; credits: number }) => [m.key, m.credits])).toEqual([['fake-dengeli', 36], ['fake-derin', 108], ['fake-hizli', 18]]);
    const before = (await db.query(`SELECT count(*)::int AS n FROM ledger_invoices WHERE account_id = $1`, [D.accountId])).rows[0].n;
    const res = await read(D).expect(201);
    expect(res.body).toMatchObject({ via: 'READER', model: expect.stringMatching(/\S/), durationMs: expect.any(Number) });
    expect(res.body.draft).not.toHaveProperty('readerModel');
    expect(res.body.draft).toMatchObject({ documentNo: 'YZ2027000000042', documentDate: '2027-01-15', supplierName: 'Yapay Zekâ Gıda Ltd.', expectedTotal: 300_000 });
    expect(res.body.draft.lines).toEqual([
      expect.objectContaining({ productName: 'Un (50 kg)', quantity: 2, unit: 'Çuval', unitPrice: 85_000, vatRate: 1, vatIncluded: false }),
      expect.objectContaining({ productName: 'Zeytinyağı', quantity: 4, unitPrice: 32_500, vatRate: 10, vatIncluded: true }),
    ]);
    expect(res.body.draft.warnings).toContain('Bu okuma 2 yapay zekâ kredisi harcadı.');
    const usage = await api(D).get('/ai/usage?feature=INVOICE_READ').expect(200);
    expect(usage.body.items).toHaveLength(1);
    expect(usage.body.items[0]).toMatchObject({ kind: 'USAGE', amount: -2, feature: 'INVOICE_READ' });
    expect((await api(D).get('/ai').expect(200)).body.balance.balance).toBe(498);
    expect((await db.query(`SELECT count(*)::int AS n FROM ledger_invoices WHERE account_id = $1`, [D.accountId])).rows[0].n).toBe(before);
    // Diğer hesap etkilenmez: kendi modülü kapalı, kredi defteri boş.
    expect(await status(E)).toMatchObject({ enabled: false });
    expect((await db.query(`SELECT count(*)::int AS n FROM ai_credit_entries WHERE account_id = $1 AND feature = 'INVOICE_READ'`, [E.accountId])).rows[0].n).toBe(0);
  });

  it('okuma uyarıları ve kapalı nedeni isteğin dilinde yazılır', async () => {
    const res = await read(D).set('accept-language', 'en').expect(201);
    expect(res.body.draft.warnings).toEqual(['The items were read by AI; compare the amounts with the document before saving.', 'This reading used 2 AI credits.']);
    const off = await api(E).get('/finance/invoice-reader').set('accept-language', 'de').expect(200);
    expect(off.body.reason).toBe('Zum Lesen von Dokumenten muss das Modul KI-Assistent aktiviert sein.');
  });

  it('seçilen model okur; olmayan model okumadan ve kredi düşmeden reddedilir', async () => {
    const pick = (model: string) => api(D).post('/finance/invoice-reader/read').query({ businessId: D.businessId, model }).attach('file', PNG, 'fis.png');
    const balance = async () => (await status(D)).balance as number;
    const before = await balance();
    expect((await pick('fake-hizli').expect(201)).body.model).toBe('fake-hizli');
    const after = await balance();
    expect(after).toBeLessThan(before);
    await pick('boyle-model-yok').expect(400);
    expect(await balance()).toBe(after);
  });

  it('ayarda fatura okuma kapalıysa ve kredi bitince okunmaz', async () => {
    await api(D).put('/ai/settings').send({ invoiceReadEnabled: false }).expect(200);
    expect(await status(D)).toMatchObject({ enabled: false, reason: 'Fatura okuma yapay zekâ ayarlarında kapalı.' });
    expect((await read(D).expect(403)).body.code).toBe('AI_FEATURE_OFF');
    await api(D).put('/ai/settings').send({ invoiceReadEnabled: true }).expect(200);
    await db.query(
      `INSERT INTO ai_credit_entries (id, account_id, kind, amount, period, note)
       SELECT gen_random_uuid(), account_id, 'USAGE', -498, period, 'test' FROM ai_credit_entries WHERE account_id = $1 AND kind = 'MONTHLY_GRANT' LIMIT 1`,
      [D.accountId],
    );
    expect(await status(D)).toMatchObject({ enabled: false, code: 'CREDITS', reason: expect.stringContaining('kredisi bitti') });
    expect((await read(D).expect(402)).body.code).toBe('AI_CREDITS_EXHAUSTED');
  });
});

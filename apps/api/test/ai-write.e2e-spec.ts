/**
 * ai2: dış asistanın yazma araçları (taslak ve onaylı öneri), yazma günlüğü,
 * bağlantı başına yazma anahtarı, OAuth onay akışı, görev başına model,
 * yanıt puanı. Sağlayıcı çağrısı yoktur.
 */
import { createHash, randomBytes } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail, secretScan } from './helpers';

interface Person {
  token: string;
  membershipId: string;
}

const istDay = (offsetDays: number) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() + offsetDays * 86_400_000));

async function inviteInto(app: INestApplication, owner: SignedUp, roleName: string, units: object[], name: string): Promise<Person> {
  const api = as(app, owner.token, owner.accountId);
  const roles = await api.get('/roles').expect(200);
  const role = roles.body.find((r: any) => r.name === roleName);
  const inv = await api.post('/invitations').send({ email: uniqueEmail('yz2'), roleId: role.id, units }).expect(201);
  const acc = await request(app.getHttpServer())
    .post('/invitations/accept')
    .send({ token: inv.body.token, fullName: name, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
    .expect(200);
  return { token: acc.body.accessToken, membershipId: acc.body.membershipId };
}

describe('yapay zekâ yazma araçları ve OAuth (ai2)', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let B: SignedUp;
  let staff: Person;
  let token: string;
  let connId: string;
  let supplierId: string;

  const api = (p: { token: string }, account: SignedUp = A) => as(app, p.token, account.accountId);
  const mcp = (t: string) => request(app.getHttpServer()).post('/mcp').set('Authorization', `Bearer ${t}`);
  let rpcId = 1;
  const call = async (t: string, name: string, args: object) => {
    const res = await mcp(t).send({ jsonrpc: '2.0', id: rpcId++, method: 'tools/call', params: { name, arguments: args } }).expect(200);
    return res.body.result as { isError: boolean; content: { text: string }[]; structuredContent: any };
  };
  const toolNames = async (t: string) => {
    const res = await mcp(t).send({ jsonrpc: '2.0', id: rpcId++, method: 'tools/list' }).expect(200);
    return res.body.result.tools as { name: string; annotations: { readOnlyHint: boolean }; inputSchema: any }[];
  };
  const writes = async (q = '') => (await api(A).get(`/ai/write-actions${q}`).expect(200)).body;

  beforeAll(async () => {
    delete process.env.AI_DRIVER;
    process.env.JWT_SECRET ||= 'test-jwt-secret';
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Yazan Kafe');
    B = await signup(app, 'Öbür Hesap');
    staff = await inviteInto(app, A, 'Personel', [{ branchId: A.branchId }], 'Vardiya Kişisi');
    for (const m of ['AI', 'FINANCE']) await api(A).put(`/modules/${m}`).send({ enabled: true }).expect(200);
    await api(B, B).put('/modules/AI').send({ enabled: true }).expect(200);
    supplierId = (await api(A).post('/finance/parties').send({ businessId: A.businessId, name: 'Hal Sebze', isSupplier: true, isCustomer: true }).expect(201)).body.id;
    const res = await api(A).post('/ai/connections').send({ name: 'Masaüstü asistan', days: 30 }).expect(201);
    token = res.body.token;
    connId = res.body.connection.id;
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  it('yazma kapalıyken yalnız okuma araçları; yazma aracı çağrılamaz', async () => {
    const tools = await toolNames(token);
    expect(tools.every((t) => t.annotations.readOnlyHint)).toBe(true);
    expect(tools.map((t) => t.name)).not.toContain('fatura_taslagi_yaz');
    const init = await mcp(token).send({ jsonrpc: '2.0', id: rpcId++, method: 'initialize', params: { protocolVersion: '2025-06-18' } }).expect(200);
    expect(init.body.result.instructions).toContain('salt okunur');
    const bad = await mcp(token).send({ jsonrpc: '2.0', id: rpcId++, method: 'tools/call', params: { name: 'fatura_taslagi_yaz', arguments: {} } }).expect(200);
    expect(bad.body.error.code).toBe(-32602);
  });

  it('yazmayı yalnız sahibi ya da yönetici açar; açılınca denetim kaydı', async () => {
    await api(staff).put(`/ai/connections/${connId}/write`).send({ enabled: true }).expect(403);
    await api(B, B).put(`/ai/connections/${connId}/write`).send({ enabled: true }).expect(404);
    await api(A).put(`/ai/connections/${connId}/write`).send({ enabled: 'evet' }).expect(400);
    await api(A).put(`/ai/connections/${connId}/write`).send({ enabled: true }).expect(200);
    const list = await api(A).get('/ai/connections').expect(200);
    expect(list.body.items.find((c: any) => c.id === connId)).toMatchObject({ writeEnabled: true, clientKind: 'TOKEN' });
    const a = await db.query(`SELECT count(*)::int AS n FROM audit_logs WHERE account_id = $1 AND action = 'ai.connection_write_toggled'`, [A.accountId]);
    expect(a.rows[0].n).toBe(1);
  });

  it('yazma açıkken yazma araçları şemalarıyla listelenir', async () => {
    const tools = await toolNames(token);
    const f = tools.find((t) => t.name === 'fatura_taslagi_yaz')!;
    expect(f.annotations.readOnlyHint).toBe(false);
    expect(f.inputSchema.required).toContain('satirlar');
    expect(tools.find((t) => t.name === 'kayit_ara')!.annotations.readOnlyHint).toBe(true);
    const init = await mcp(token).send({ jsonrpc: '2.0', id: rpcId++, method: 'initialize', params: { protocolVersion: '2025-06-18' } }).expect(200);
    expect(init.body.result.instructions).toContain('TASLAK');
  });

  it('kayit_ara kimlikleri bulur; vergi no maskelenir', async () => {
    const s = await call(token, 'kayit_ara', { tur: 'sube' });
    expect(s.isError).toBe(false);
    expect(s.structuredContent.items[0]).toMatchObject({ subeId: A.branchId, isletmeId: A.businessId });
    const c = await call(token, 'kayit_ara', { tur: 'cari', ara: 'hal' });
    expect(c.structuredContent.items.map((i: any) => i.cariId)).toEqual([supplierId]);
    const bad = await call(token, 'kayit_ara', { tur: 'sube', fazla: 1 });
    expect(bad.isError).toBe(true);
  });

  let invoiceActionId: string;
  let invoiceId: string;

  it('fatura taslağı yazılır: DRAFT, günlükte ve denetimde; tutar kayda yazılmaz', async () => {
    const r = await call(token, 'fatura_taslagi_yaz', {
      tur: 'alis',
      subeId: A.branchId,
      cariId: supplierId,
      belgeNo: 'YZ-1',
      belgeTarihi: istDay(0),
      satirlar: [{ urun: 'Domates', miktar: 2, birim: 'kg', birimFiyat: 12.5, kdvOrani: 1 }],
    });
    expect(r.isError).toBe(false);
    expect(r.structuredContent).toMatchObject({ status: 'APPLIED' });
    invoiceActionId = r.structuredContent.actionId;
    invoiceId = r.structuredContent.entityId;
    const inv = await db.query('SELECT status FROM ledger_invoices WHERE id = $1', [invoiceId]);
    expect(inv.rows[0].status).toBe('DRAFT');
    const w = await writes();
    expect(w.items[0]).toMatchObject({ id: invoiceActionId, kind: 'INVOICE_DRAFT', status: 'APPLIED', connectionName: 'Masaüstü asistan', path: `/panel/finans/faturalar/${invoiceId}/duzenle` });
    const place = await db.query('SELECT b.name AS branch, s.name AS business FROM branches b JOIN businesses s ON s.id = b.business_id WHERE b.id = $1', [A.branchId]);
    expect(w.items[0].target).toBe(`${place.rows[0].business} · ${place.rows[0].branch}`);
    const audit = await db.query(`SELECT meta::text AS m FROM audit_logs WHERE account_id = $1 AND action = 'ai.write_applied'`, [A.accountId]);
    expect(audit.rows).toHaveLength(1);
    expect(audit.rows[0].m).not.toContain('Domates');
    expect(secretScan(audit.rows[0].m)).not.toContain('1250');
  });

  it('geçersiz girdi ve başka şube: hiçbir şey yazılmaz, hata kaydedilir', async () => {
    const bad = await call(token, 'fatura_taslagi_yaz', { tur: 'alis', subeId: A.branchId, belgeNo: 'x', belgeTarihi: istDay(0), satirlar: [], status: 'APPROVED' });
    expect(bad.isError).toBe(true);
    const foreign = await call(token, 'tahsilat_taslagi_yaz', { subeId: B.branchId, cariId: supplierId, tutar: 10, tarih: istDay(0), odemeYontemi: 'nakit' });
    expect(foreign.isError).toBe(true);
    const failed = await writes('?status=FAILED');
    expect(failed.items.length).toBe(1);
    const n = await db.query('SELECT count(*)::int AS n FROM ledger_invoices WHERE account_id = $1', [A.accountId]);
    expect(n.rows[0].n).toBe(1);
  });

  it('taslak geri alınır; ikinci geri alma 409', async () => {
    await api(A).post(`/ai/write-actions/${invoiceActionId}/undo`).expect(200);
    const inv = await db.query('SELECT deleted_at FROM ledger_invoices WHERE id = $1', [invoiceId]);
    expect(inv.rows[0].deleted_at).not.toBeNull();
    await api(A).post(`/ai/write-actions/${invoiceActionId}/undo`).expect(409);
    expect((await writes('?status=UNDONE')).items[0].undoneBy).toBeTruthy();
  });

  let proposalId: string;

  it('cari kart önerisi onay bekler; reddedilen uygulanmaz; onaylanan açılır ve geri alınır', async () => {
    const p1 = await call(token, 'cari_kart_oner', { isletmeId: A.businessId, ad: 'Süt Çiftliği', isSupplier: true });
    expect(p1.structuredContent.status).toBe('PENDING');
    const p2 = await call(token, 'cari_kart_oner', { isletmeId: A.businessId, ad: 'Reddedilecek', isSupplier: true });
    let count = await db.query(`SELECT count(*)::int AS n FROM ledger_parties WHERE account_id = $1`, [A.accountId]);
    expect(count.rows[0].n).toBe(1);
    expect((await writes()).pending).toBe(2);
    await api(A).post(`/ai/write-actions/${p2.structuredContent.actionId}/reject`).send({ reason: 'gerek yok' }).expect(200);
    await api(A).post(`/ai/write-actions/${p2.structuredContent.actionId}/approve`).expect(409);
    proposalId = p1.structuredContent.actionId;
    const ok = await api(A).post(`/ai/write-actions/${proposalId}/approve`).expect(200);
    expect(ok.body.path).toBe(`/panel/finans/cariler/${ok.body.entityId}`);
    await api(A).post(`/ai/write-actions/${proposalId}/approve`).expect(409);
    count = await db.query(`SELECT count(*)::int AS n FROM ledger_parties WHERE account_id = $1 AND archived_at IS NULL`, [A.accountId]);
    expect(count.rows[0].n).toBe(2);
    await api(A).post(`/ai/write-actions/${proposalId}/undo`).expect(200);
    const arch = await db.query('SELECT archived_at FROM ledger_parties WHERE id = $1', [ok.body.entityId]);
    expect(arch.rows[0].archived_at).not.toBeNull();
  });

  it('cari güncelleme önerisi: önce/sonra görünür, onaylanır, geri alınca eski değer döner', async () => {
    await api(A).patch(`/finance/parties/${supplierId}`).send({ paymentTermDays: 15 }).expect(200);
    const p = await call(token, 'cari_kart_guncelleme_oner', { cariId: supplierId, paymentTermDays: 45 });
    expect(p.structuredContent.status).toBe('PENDING');
    const row = (await writes('?status=PENDING')).items[0];
    expect(row.payload).toEqual({ paymentTermDays: 45 });
    expect(row.before.paymentTermDays).toBe(15);
    // Payload'da işletme yok; carinin kendi işletmesinden bulunur.
    expect(row.target).toBeTruthy();
    expect(row.target).not.toContain(' · ');
    await api(A).post(`/ai/write-actions/${row.id}/approve`).expect(200);
    let t = await db.query('SELECT payment_term_days FROM ledger_parties WHERE id = $1', [supplierId]);
    expect(t.rows[0].payment_term_days).toBe(45);
    await api(A).post(`/ai/write-actions/${row.id}/undo`).expect(200);
    t = await db.query('SELECT payment_term_days FROM ledger_parties WHERE id = $1', [supplierId]);
    expect(t.rows[0].payment_term_days).toBe(15);
  });

  it('vardiya taslağı yazılır; kişiye duyurulmaz', async () => {
    const day = istDay(3);
    const r = await call(token, 'vardiya_taslagi_yaz', { subeId: A.branchId, personelId: staff.membershipId, baslangic: `${day}T09:00:00+03:00`, bitis: `${day}T17:00:00+03:00` });
    expect(r.isError).toBe(false);
    const d = await db.query('SELECT count(*)::int AS n FROM shift_drafts WHERE id = $1', [r.structuredContent.entityId]);
    expect(d.rows[0].n).toBe(1);
    const s = await db.query('SELECT count(*)::int AS n FROM shifts WHERE account_id = $1', [A.accountId]);
    expect(s.rows[0].n).toBe(0);
  });

  it('günlük: personel kendi kaydını görür, herkesinkini göremez; başka hesap göremez; dışa aktarma', async () => {
    await api(staff).get('/ai/write-actions').expect(403);
    await api(A).get('/ai/write-actions?all=true').expect(200);
    const other = await api(B, B).get('/ai/write-actions').expect(200);
    expect(other.body.total).toBe(0);
    await api(B, B).post(`/ai/write-actions/${proposalId}/undo`).expect(404);
    const csv = await api(A).get('/ai/write-actions/export?format=csv').expect(200);
    expect(csv.text).toContain('Cari kart açma');
    expect(csv.text).not.toContain('Süt Çiftliği');
  });

  it('yönetici olmayan kişi yalnız kendi bağlantısını ve yazmalarını görür, keser; rolden alınan izin bir sonraki çağrıda geçerlidir', async () => {
    const perms = (keys: string[]) => keys.map((permission) => ({ permission, scope: 'BRANCH' }));
    const role = (await api(A).post('/roles').send({ name: 'Asistan Kullanan', permissions: perms(['AI_USE', 'AI_CONNECT', 'SHIFT_VIEW', 'SHIFT_MANAGE']) }).expect(201)).body;
    const ece = await inviteInto(app, A, role.name, [{ branchId: A.branchId }], 'Ece Kullanan');
    const can = await inviteInto(app, A, role.name, [{ branchId: A.branchId }], 'Can Kullanan');
    const connect = async (p: Person, name: string) => {
      const { token: key, connection } = (await api(p).post('/ai/connections').send({ name }).expect(201)).body;
      await api(p).put(`/ai/connections/${connection.id}/write`).send({ enabled: true }).expect(200);
      return { key, id: connection.id as string };
    };
    const mine = await connect(ece, 'Ece asistanı');
    const his = await connect(can, 'Can asistanı');
    const shift = (offset: number) => ({ subeId: A.branchId, personelId: staff.membershipId, baslangic: `${istDay(offset)}T09:00:00+03:00`, bitis: `${istDay(offset)}T17:00:00+03:00` });
    const draft = (key: string, offset: number) => call(key, 'vardiya_taslagi_yaz', shift(offset));
    const written = (await draft(mine.key, 5)).structuredContent.actionId;
    const hisAction = (await draft(his.key, 6)).structuredContent.actionId;

    // Kendi yazmasını izler; başkasınınkini ve hesabın tamamını göremez.
    const log = (await api(ece).get('/ai/write-actions').expect(200)).body;
    expect(log).toMatchObject({ total: 1, canManage: false });
    expect(log.items).toEqual([expect.objectContaining({ id: written, kind: 'SHIFT_DRAFT', status: 'APPLIED', connectionName: 'Ece asistanı', personName: 'Ece Kullanan' })]);
    await api(ece).get('/ai/write-actions?all=true').expect(403);
    const everyone = (await api(A).get('/ai/write-actions?all=true').expect(200)).body.items.map((i: any) => i.id);
    expect(everyone).toEqual(expect.arrayContaining([written, hisAction]));
    await api(ece).post(`/ai/write-actions/${hisAction}/undo`).expect(404);

    // Rolden tek izin alınınca aynı anahtarla araç listeden düşer ve yazamaz; bağlantı çalışmaya devam eder.
    await api(A).patch(`/roles/${role.id}`).send({ permissions: perms(['AI_USE', 'AI_CONNECT', 'SHIFT_VIEW']) }).expect(200);
    expect((await toolNames(mine.key)).map((t) => t.name)).not.toContain('vardiya_taslagi_yaz');
    // Girdi geçerlidir: tek engel alınan izindir.
    const refused = await mcp(mine.key).send({ jsonrpc: '2.0', id: rpcId++, method: 'tools/call', params: { name: 'vardiya_taslagi_yaz', arguments: shift(7) } }).expect(200);
    expect(refused.body.error).toMatchObject({ code: -32602, message: expect.stringContaining('yetkinizin dışındaki araç') });
    expect((await api(ece).get('/ai/write-actions').expect(200)).body.total).toBe(1);

    // Başkasının bağlantısını kesemez, kendisininkini keser.
    await api(ece).post(`/ai/connections/${his.id}/revoke`).expect(404);
    await toolNames(his.key);
    await api(ece).post(`/ai/connections/${mine.id}/revoke`).expect(200);
    await mcp(mine.key).send({ jsonrpc: '2.0', id: rpcId++, method: 'ping' }).expect(401);
    expect((await api(ece).get('/ai/connections').expect(200)).body.items.map((c: any) => [c.id, c.status])).toEqual([[mine.id, 'REVOKED']]);
  });

  it('yazma kapatılınca araçlar kaybolur', async () => {
    await api(A).put(`/ai/connections/${connId}/write`).send({ enabled: false }).expect(200);
    expect((await toolNames(token)).map((t) => t.name)).not.toContain('cari_kart_oner');
  });

  describe('OAuth onay akışı', () => {
    const redirectUri = 'https://bağlayıcı.example/cb'.replace('ğ', 'g').replace('ı', 'i');
    const verifier = randomBytes(40).toString('base64url');
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    let clientId: string;
    let code: string;
    const http = () => request(app.getHttpServer());

    it('üst veri ve 401 başlığı bağlayıcıyı onay ekranına yönlendirir', async () => {
      const as = await http().get('/.well-known/oauth-authorization-server').expect(200);
      expect(as.body).toMatchObject({ code_challenge_methods_supported: ['S256'], grant_types_supported: ['authorization_code'] });
      expect(as.body.authorization_endpoint).toMatch(/\/api\/oauth\/authorize$/);
      const pr = await http().get('/.well-known/oauth-protected-resource/api/mcp').expect(200);
      expect(pr.body.resource).toMatch(/\/api\/mcp$/);
      const denied = await http().post('/mcp').send({ jsonrpc: '2.0', id: 1, method: 'ping' }).expect(401);
      expect(denied.headers['www-authenticate']).toContain('resource_metadata="');
    });

    it('kayıt: yalnız https dönüş adresi ve gizlisiz istemci', async () => {
      await http().post('/oauth/register').send({ redirect_uris: ['http://kotu.example/cb'] }).expect(400);
      await http().post('/oauth/register').send({ redirect_uris: [redirectUri], token_endpoint_auth_method: 'client_secret_basic' }).expect(400);
      const r = await http().post('/oauth/register').send({ client_name: 'Deneme Asistan', redirect_uris: [redirectUri] }).expect(201);
      clientId = r.body.client_id;
      expect(r.body.token_endpoint_auth_method).toBe('none');
    });

    it('yetkilendirme: kayıtsız dönüş adresine yönlendirmez; PKCE zorunlu; onay ekranına gider', async () => {
      const wrong = await http().get('/oauth/authorize').query({ response_type: 'code', client_id: clientId, redirect_uri: 'https://kotu.example/cb', code_challenge: challenge, code_challenge_method: 'S256' }).expect(400);
      expect(wrong.headers.location).toBeUndefined();
      const plain = await http().get('/oauth/authorize').query({ response_type: 'code', client_id: clientId, redirect_uri: redirectUri, code_challenge: challenge, code_challenge_method: 'plain', state: 's1' }).expect(302);
      expect(plain.headers.location).toContain('error=invalid_request');
      expect(plain.headers.location).toContain('state=s1');
      const ok = await http().get('/oauth/authorize').query({ response_type: 'code', client_id: clientId, redirect_uri: redirectUri, code_challenge: challenge, code_challenge_method: 'S256', state: 's2' }).expect(302);
      expect(ok.headers.location).toContain('/baglan/yapay-zeka?');
    });

    it('onay ekranı bilgisi ve onay; jeton bir kez alınır', async () => {
      const info = await api(A).get('/ai/oauth/request').query({ client_id: clientId, redirect_uri: redirectUri, state: 's2' }).expect(200);
      expect(info.body).toMatchObject({ clientName: 'Deneme Asistan', redirectHost: new URL(redirectUri).host, canWrite: true });
      await api(staff).post('/ai/oauth/approve').send({ clientId, redirectUri, codeChallenge: challenge }).expect(403);
      await api(A).post('/ai/oauth/approve').send({ clientId, redirectUri: 'https://kotu.example/cb', codeChallenge: challenge }).expect(400);
      const ok = await api(A).post('/ai/oauth/approve').send({ clientId, redirectUri, codeChallenge: challenge, state: 's2', categories: ['SALES'], write: true, days: 7 }).expect(200);
      const back = new URL(ok.body.redirectTo);
      expect(back.searchParams.get('state')).toBe('s2');
      code = back.searchParams.get('code')!;
      await http().post('/oauth/token').send({ grant_type: 'authorization_code', code, client_id: clientId, redirect_uri: redirectUri, code_verifier: 'x'.repeat(43) }).expect(400);
      const tok = await http().post('/oauth/token').type('form').send({ grant_type: 'authorization_code', code, client_id: clientId, redirect_uri: redirectUri, code_verifier: verifier }).expect(200);
      expect(tok.body).toMatchObject({ token_type: 'Bearer', scope: 'read:sales write:draft' });
      expect(tok.body.access_token).toMatch(/^ikm_/);
      const again = await http().post('/oauth/token').send({ grant_type: 'authorization_code', code, client_id: clientId, redirect_uri: redirectUri, code_verifier: verifier }).expect(400);
      expect(again.body.error).toBe('invalid_grant');
      const tools = await toolNames(tok.body.access_token);
      expect(tools.map((t) => t.name)).toContain('fatura_taslagi_yaz');
      const list = await api(A).get('/ai/connections').expect(200);
      expect(list.body.items.find((c: any) => c.clientKind === 'OAUTH')).toMatchObject({ name: 'Deneme Asistan', writeEnabled: true, oauthPending: false, categories: ['SALES'] });
      const audit = await db.query(`SELECT count(*)::int AS n FROM audit_logs WHERE account_id = $1 AND action = 'ai.oauth_authorized'`, [A.accountId]);
      expect(audit.rows[0].n).toBe(1);
    });

    it('başka hesabın kodu ve yarım kalmış onay jetona dönmez', async () => {
      const other = await api(B, B).post('/ai/oauth/approve').send({ clientId, redirectUri, codeChallenge: challenge }).expect(200);
      const c = new URL(other.body.redirectTo).searchParams.get('code')!;
      await db.query('UPDATE ai_connections SET revoked_at = now() WHERE account_id = $1 AND client_kind = $2', [B.accountId, 'OAUTH']);
      await http().post('/oauth/token').send({ grant_type: 'authorization_code', code: c, client_id: clientId, redirect_uri: redirectUri, code_verifier: verifier }).expect(400);
    });
  });

  it('görev başına model: bilinmeyen model reddedilir, boş dizi kabul', async () => {
    await api(A).put('/ai/settings').send({ taskModelOrder: { INVOICE_READ: ['yok-model'] } }).expect(400);
    await api(A).put('/ai/settings').send({ taskModelOrder: { BASKA: ['x'] } }).expect(400);
    await api(A).put('/ai/settings').send({ taskModelOrder: { INVOICE_READ: [] } }).expect(200);
    expect((await api(A).get('/ai').expect(200)).body.settings.taskModelOrder).toEqual({});
  });

  it('yanıt puanı: yalnız kendi asistan yanıtı; aynı puan kaldırır; yönetici özeti', async () => {
    const asked = await api(A).post('/ai/ask').send({ text: 'Yarın kim çalışıyor?', tool: 'tomorrow_shifts' }).expect(200);
    const [userMsg, answer] = asked.body.messages;
    await api(A).post(`/ai/messages/${userMsg.id}/rating`).send({ rating: 1 }).expect(400);
    await api(A).post(`/ai/messages/${answer.id}/rating`).send({ rating: 2 }).expect(400);
    await api(B, B).post(`/ai/messages/${answer.id}/rating`).send({ rating: 1 }).expect(404);
    expect((await api(A).post(`/ai/messages/${answer.id}/rating`).send({ rating: -1 }).expect(200)).body.rating).toBe(-1);
    const o = await api(A).get('/ai').expect(200);
    expect(o.body.ratings).toMatchObject({ up: 0, down: 1 });
    expect((await api(A).post(`/ai/messages/${answer.id}/rating`).send({ rating: -1 }).expect(200)).body.rating).toBeNull();
    const conv = await api(A).get(`/ai/conversations/${asked.body.conversation.id}`).expect(200);
    expect(conv.body.messages[1].rating).toBeNull();
  });
});

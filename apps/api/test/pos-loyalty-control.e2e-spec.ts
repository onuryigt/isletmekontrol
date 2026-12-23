import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import request from 'supertest';

import { MemoryMailSender } from '../src/mail/mail';
import { createTestApp, signup, SignedUp } from './helpers';
import { posKit } from './pos-helpers';

jest.setTimeout(180_000);

/**
 * Kasada sadakat denetimi: e-posta doğrulaması gerçekten uygulanır, dört göz
 * onaylı bakiye düzeltmesi, hesap dondurma, uyarılar ve incelemesi, içgörüler,
 * sunucuda kurulum sıfırlama ve gerçek XLSX dışa aktarma.
 */
describe('Kasada sadakat denetimi', () => {
  let app: INestApplication;
  let a: SignedUp;
  let b: SignedUp;
  const mail = new MemoryMailSender();
  const { api, invite } = posKit(() => app, () => a);
  const root = '/pos-admin/loyalty';
  const control = root + '/control';
  let second: { token: string; membershipId: string; name: string };
  const setup = (over: Record<string, unknown> = {}) => ({
    businessId: a.businessId, name: 'Denetim kartı', active: true, type: 'POINTS', productMode: false, earnRateBp: 500,
    earn: [], rewards: [], excluded: [], theme: 'Lavanta', icon: 'Kahve', location: '', appleLogo: '', samsungLogo: '',
    samsungColor: '#abcdef', verifyEmail: true, qrTopUp: false, codeFormat: 'BARCODE', ...over,
  });
  async function customer(name: string) {
    return (await api(a).post('/loyalty/members').send({ businessId: a.businessId, name, consent: true }).expect(201)).body as { id: string; code: string };
  }
  const linkOf = (to: string) => mail.sent.filter((m) => m.to === to).at(-1)?.text.match(/\/sadakat\/eposta#(\S+)/)?.[1];

  beforeAll(async () => {
    app = await createTestApp({ mail });
    a = await signup(app, 'Denetim bir');
    b = await signup(app, 'Denetim iki');
    for (const account of [a, b]) {
      for (const key of ['POS', 'LOYALTY']) await api(account, account).put('/modules/' + key).send({ enabled: true }).expect(200);
    }
    second = await invite('İşletme Yöneticisi', [{ businessId: a.businessId }], 'İkinci Yönetici');
    await api(a).put(root).send(setup()).expect(200);
  });
  afterAll(async () => { await app?.close(); });

  it('12 temayı ve Code 128 barkodu kabul eder, bilinmeyen temayı reddeder', async () => {
    await api(a).put(root).send(setup({ theme: 'Kömür' })).expect(200);
    await api(a).put(root).send(setup({ theme: 'Uydurma' })).expect(400);
    const join = (await api(a).get(root).query({ businessId: a.businessId }).expect(200)).body;
    const token = join.joinUrl.split('#')[1];
    expect((await request(app.getHttpServer()).get('/pos/loyalty-join').set('x-join-token', token).expect(200)).body).toMatchObject({ codeFormat: 'BARCODE' });
  });

  it('e-posta doğrulaması zorunluyken doğrulanmayan adres kampanyaya, aramaya ve dışa aktarmaya girmez', async () => {
    const m = await customer('Eposta üyesi');
    const email = `uye-${randomUUID().slice(0, 8)}@ornek.com`;
    const saved = (await api(a).put(root + '/wallet').send({ businessId: a.businessId, memberId: m.id, email, consent: true }).expect(200)).body;
    expect(saved).toEqual({ saved: true, verification: 'sent' });
    const token = linkOf(email);
    expect(token).toBeTruthy();
    const card = async () => (await api(a).get(root + '/records').query({ businessId: a.businessId, view: 'cards', q: 'Eposta' }).expect(200)).body;
    expect((await card()).items[0]).toMatchObject({ campaignReady: false, posWallet: { verifiedAt: null } });
    expect((await api(a).get(root + '/records').query({ businessId: a.businessId, view: 'cards', q: email }).expect(200)).body.items).toHaveLength(0);
    let csv = (await api(a).get(root + '/records/export').query({ businessId: a.businessId, view: 'cards', q: 'Eposta' }).expect(200)).text;
    expect(csv).not.toContain(email);
    // Hemen yeniden gönderim beklemeye takılır.
    expect((await api(a).post(control + '/verify-email').send({ businessId: a.businessId, memberId: m.id }).expect(201)).body).toMatchObject({ sent: false, status: 'cooldown' });
    // Bozuk jeton reddedilir; doğru jeton adresi doğrular.
    const server = request(app.getHttpServer());
    await server.post('/pos/loyalty-email/verify').send({ token: token!.slice(0, -3) + 'abc' }).expect(403);
    expect((await server.post('/pos/loyalty-email/verify').send({ token }).expect(201)).body).toMatchObject({ verified: true, campaign: true });
    expect((await card()).items[0]).toMatchObject({ campaignReady: true });
    expect((await card()).items[0].posWallet.verifiedAt).not.toBeNull();
    expect((await api(a).get(root + '/records').query({ businessId: a.businessId, view: 'cards', verified: 'yes', q: 'Eposta' }).expect(200)).body.items).toHaveLength(1);
    csv = (await api(a).get(root + '/records/export').query({ businessId: a.businessId, view: 'cards', q: 'Eposta' }).expect(200)).text;
    expect(csv).toContain(email);
    // Adres değişince doğrulama düşer ve eski bağlantı yeni adresi doğrulamaz.
    const next = `yeni-${randomUUID().slice(0, 8)}@ornek.com`;
    await api(a).put(root + '/wallet').send({ businessId: a.businessId, memberId: m.id, email: next, consent: true }).expect(200);
    await server.post('/pos/loyalty-email/verify').send({ token }).expect(403);
    expect((await card()).items[0]).toMatchObject({ campaignReady: false });
    // Başka hesabın jetonuyla bu hesabın üyesi doğrulanamaz (jeton hesap kimliğiyle imzalı).
    const forged = token!.replace(a.accountId, b.accountId);
    await server.post('/pos/loyalty-email/verify').send({ token: forged }).expect(403);
  });

  it('eşik üstü düzeltme ikinci yöneticinin onayını bekler; talep eden onaylayamaz', async () => {
    await api(a).put(control + '/settings').send({ businessId: a.businessId, adjustApprovalLimit: 10_000 }).expect(200);
    const m = await customer('Onay üyesi');
    // Eşik altı anında işler.
    expect((await api(a).post('/loyalty/members/' + m.id + '/adjust').send({ points: 500, note: 'Küçük düzeltme' }).expect(201)).body.balance).toBe(500);
    const big = (await api(a).post('/loyalty/members/' + m.id + '/adjust').send({ points: 20_000, note: 'Büyük düzeltme' }).expect(201)).body;
    expect(big).toMatchObject({ balance: 500, adjustRequest: { status: 'PENDING', points: 20_000 } });
    await api(a).post('/loyalty/members/' + m.id + '/adjust').send({ points: 15_000, note: 'İkinci büyük' }).expect(409);
    const list = (await api(a).get(control + '/adjust-requests').query({ businessId: a.businessId }).expect(200)).body.items;
    const req = list.find((r: { memberId: string }) => r.memberId === m.id);
    expect(req).toMatchObject({ mine: true, requestedByName: expect.any(String) });
    await api(a).post(control + '/adjust-requests/' + req.id + '/approve').send({ businessId: a.businessId }).expect(403);
    expect((await api(second).post(control + '/adjust-requests/' + req.id + '/approve').send({ businessId: a.businessId, note: 'Fiş görüldü' }).expect(201)).body)
      .toMatchObject({ status: 'APPROVED', balance: 20_500 });
    await api(second).post(control + '/adjust-requests/' + req.id + '/reject').send({ businessId: a.businessId }).expect(409);
    // Talep eden kendi talebini geri çeker, başkası reddeder.
    const again = (await api(a).post('/loyalty/members/' + m.id + '/adjust').send({ points: -12_000, note: 'Geri alınacak' }).expect(201)).body.adjustRequest;
    expect((await api(a).post(control + '/adjust-requests/' + again.id + '/reject').send({ businessId: a.businessId }).expect(201)).body.status).toBe('CANCELLED');
    // Başka hesap talebi göremez.
    await api(b, b).post(control + '/adjust-requests/' + req.id + '/approve').send({ businessId: b.businessId }).expect(404);
    const flags = (await api(a).get(control + '/flags').query({ businessId: a.businessId }).expect(200)).body.items;
    expect(flags.some((f: { rule: string; memberId: string }) => f.rule === 'BIG_ADJUST' && f.memberId === m.id)).toBe(true);
  });

  it('dondurulan hesapta puan verilmez; uyarı incelenir ve içgörüler kademe dağılımını verir', async () => {
    const m = await customer('Dondurulacak');
    await api(a).post(control + '/members/' + m.id + '/freeze').send({ businessId: a.businessId, reason: 'İnceleme' }).expect(201);
    await api(a).post(control + '/members/' + m.id + '/freeze').send({ businessId: a.businessId, reason: 'İnceleme' }).expect(409);
    const member = (await api(a).get('/loyalty/members/' + m.id).expect(200)).body;
    expect(member.frozenAt).toBeTruthy();
    await api(a).post('/loyalty/members/' + m.id + '/earn').send({ branchId: a.branchId, amount: 10_000 }).expect(409);
    await api(a).post(control + '/members/' + m.id + '/unfreeze').send({ businessId: a.businessId }).expect(201);
    await api(a).post('/loyalty/members/' + m.id + '/earn').send({ branchId: a.branchId, amount: 10_000 }).expect(201);

    const flags = (await api(a).get(control + '/flags').query({ businessId: a.businessId }).expect(200)).body.items as { memberId: string; rule: string; windowKey: string }[];
    const flag = flags.find((f) => f.rule === 'BIG_ADJUST')!;
    await api(a).post(control + '/flags/review').send({ businessId: a.businessId, memberId: flag.memberId, rule: flag.rule, windowKey: flag.windowKey, status: 'CLEARED', note: 'Fiş var' }).expect(201);
    const open = (await api(a).get(control + '/flags').query({ businessId: a.businessId }).expect(200)).body.items as typeof flags;
    expect(open.some((f) => f.windowKey === flag.windowKey)).toBe(false);
    const reviewed = (await api(a).get(control + '/flags').query({ businessId: a.businessId, state: 'reviewed' }).expect(200)).body.items;
    expect(reviewed[0]).toMatchObject({ review: { status: 'CLEARED', note: 'Fiş var' } });

    const insights = (await api(a).get(control + '/insights').query({ businessId: a.businessId }).expect(200)).body;
    expect(insights.tiers.map((t: { name: string }) => t.name)).toEqual(['Bronz', 'Gümüş', 'Altın', 'Platin', 'Elmas']);
    expect(insights.tiers.reduce((n: number, t: { members: number }) => n + t.members, 0)).toBe(insights.totals.members);
    expect(insights.totals).toMatchObject({ verified: 0, withEmail: 1 });
    expect(insights).toMatchObject({ verifyEmail: true, adjustApprovalLimit: 10_000 });
    // Aralık sınırı: genel rapor ve hareketlerde en çok bir yıl.
    await api(a).get('/loyalty/report').query({ businessId: a.businessId, from: '2024-01-01', to: '2026-01-01' }).expect(400);
    await api(a).get('/loyalty/transactions').query({ businessId: a.businessId, from: '2024-01-01', to: '2026-01-01' }).expect(400);
  });

  it('en sık gelen üyeler ziyaret sayısına göre azalan sırada gelir; elle düzeltme ziyaret sayılmaz', async () => {
    const visit = (id: string) => api(a).post('/loyalty/members/' + id + '/earn').send({ branchId: a.branchId, amount: 10_000 }).expect(201);
    // Az gelen önce kaydedilir ve önce gelir: sıra kayıt ya da geliş sırasından değil, sayıdan çıkar.
    const [few, most, mid] = [await customer('Az gelen'), await customer('En sık gelen'), await customer('Arada gelen')];
    await visit(few.id);
    for (let i = 0; i < 2; i++) await visit(mid.id);
    for (let i = 0; i < 4; i++) await visit(most.id);
    // Elle düzeltme bakiyeyi büyütür ama ziyaret değildir.
    await api(a).post('/loyalty/members/' + few.id + '/adjust').send({ points: 5_000, note: 'Telafi' }).expect(201);
    const report = (await api(a).get('/loyalty/report').query({ businessId: a.businessId }).expect(200)).body;
    const top = report.topMembers as { id: string; name: string; visits: number; balance: number }[];
    expect(top.filter((m) => [few.id, most.id, mid.id].includes(m.id)).map((m) => [m.name, m.visits, m.balance])).toEqual([
      ['En sık gelen', 4, 2_000], ['Arada gelen', 2, 1_000], ['Az gelen', 1, 5_500],
    ]);
    expect(top[0].id).toBe(most.id);
    expect(top.map((m) => m.visits)).toEqual([...top.map((m) => m.visits)].sort((x, y) => y - x));
  });

  it('kartları, adisyonları ve hareketleri gerçek XLSX olarak verir', async () => {
    for (const view of ['cards', 'tickets', 'history']) {
      const res = await api(a).get(root + '/records/export').query({ businessId: a.businessId, view, format: 'xlsx' })
        .buffer(true).parse((r, cb) => { const parts: Buffer[] = []; r.on('data', (c: Buffer) => parts.push(c)); r.on('end', () => cb(null, Buffer.concat(parts))); }).expect(200);
      expect(res.headers['content-type']).toContain('spreadsheetml');
      expect((res.body as Buffer).subarray(0, 2).toString()).toBe('PK');
    }
    const history = (await api(a).get(root + '/records/export').query({ businessId: a.businessId, view: 'history' }).expect(200)).text;
    expect(history.split('\n')[0]).toContain('Tür');
    await api(a).get(root + '/records/export').query({ businessId: a.businessId, view: 'products' }).expect(400);
  });

  it('kurulumu sunucuda sıfırlar: program kapanır, kurallar silinir, üyeler kalır', async () => {
    const before = (await api(a).get(root).query({ businessId: a.businessId }).expect(200)).body;
    expect(before.rules).toBeTruthy();
    expect(before.withBalance).toBeGreaterThan(0);
    const balances = async () => ((await api(a).get('/loyalty/members').query({ businessId: a.businessId, sort: 'name', limit: 200 }).expect(200)).body.items as { id: string; balance: number }[])
      .map((m) => [m.id, m.balance]).sort();
    const kept = await balances();
    expect(kept.some(([, balance]) => Number(balance) > 0)).toBe(true);
    // Bakiyeli üye varken birim değişikliği yine engelli.
    await api(a).put(root).send(setup({ type: 'STAMP', stampThreshold: 5 })).expect(409);
    const res = (await api(a).post(control + '/reset').send({ businessId: a.businessId }).expect(201)).body;
    expect(res).toMatchObject({ reset: true });
    expect(res.membersKept).toBe(kept.length);
    // Üye üye aynı bakiye: yalnız sayı değil, puanlar da korunur.
    expect(await balances()).toEqual(kept);
    const after = (await api(a).get(root).query({ businessId: a.businessId }).expect(200)).body;
    expect(after.rules).toBeNull();
    expect((await api(a).get('/loyalty/program').query({ businessId: a.businessId }).expect(200)).body.active).toBe(false);
    const audit = (await api(a).get('/audit-trail').query({ action: 'loyalty.setup_reset' }).expect(200)).body;
    expect(JSON.stringify(audit)).toContain('loyalty.setup_reset');
  });
});

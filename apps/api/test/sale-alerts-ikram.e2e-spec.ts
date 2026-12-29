/**
 * Şüpheli işlem: ikram ve ödenmez kuralı, bildirim alıcısı seçimi (bir kez,
 * yetkisi bitene gitmez) ve kişinin geçmişine göre sapma.
 */
import request from 'supertest';

import { as, setBusinessModel, signup, SignedUp } from './helpers';
import { istDay, pos5Setup, Pos5 } from './pos5-kit';

jest.setTimeout(180_000);

const HOUR = 3_600_000;
const ago = (hours: number) => new Date(Date.now() - hours * HOUR).toISOString();
const FREE = 'Ücretsiz ürün kuponu';

describe('şüpheli ikram, alıcı seçimi ve sapma', () => {
  let k: Pos5;
  let B: SignedUp;
  let otherBranch: string;
  let key: string;
  let key2: string;
  const cmd = (...a: Parameters<Pos5['kit']['cmd']>) => k.kit.cmd(...a);
  const api = (p: { token: string }, account: SignedUp = k.A) => as(k.app, p.token, account.accountId);
  const range = { from: istDay(3), to: istDay(0) };
  const rules = (body: object, status = 200) => api(k.A).put(`/sales-alerts/settings/${k.A.branchId}`).send(body).expect(status);
  const list = async (q: Record<string, unknown> = {}) => (await api(k.A).get('/sales-alerts').query({ ...range, limit: 200, ...q }).expect(200)).body;
  const notes = async (p: { token: string }) => (await api(p).get('/notifications?limit=100').expect(200)).body.items.filter((n: any) => n.kind === 'SALES_SUSPICIOUS') as any[];
  const push = (sales: object[], apiKey = key) => request(k.app.getHttpServer()).post('/integrations/sales').set('Authorization', `Bearer ${apiKey}`).send({ sales });
  const receipt = (id: string, treats: number, o: object = {}) => ({
    externalId: id, receiptNo: id, soldAt: ago(1), total: 100, staff: { id: 'g1', name: 'Ali Garson' }, payments: [{ method: 'CASH', amount: 100 }],
    items: [{ name: 'Kebap', quantity: 1, unitPrice: 100 }, ...(treats ? [{ name: 'Tatlı', quantity: 1, unitPrice: treats, treat: true }] : [])], ...o,
  });

  beforeAll(async () => {
    k = await pos5Setup('İkramlı Lokanta', ['SALES']);
    await setBusinessModel(k.A.accountId, 'MULTI_BRANCH');
    B = await signup(k.app, 'Başka Lokanta');
    otherBranch = (await api(k.A).post('/branches').send({ businessId: k.A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    const src = (await api(k.A).post('/sales-sources').send({ businessId: k.A.businessId, name: 'Dış kasa', kind: 'API' }).expect(201)).body.id;
    const keyFor = async (branchId: string) => (await api(k.A).post(`/sales-sources/${src}/keys`).send({ branchId, name: 'Kasa' }).expect(201)).body.key;
    key = await keyFor(k.A.branchId);
    key2 = await keyFor(otherBranch);
  });
  afterAll(async () => k?.close());

  it('satış ekranında kapanan adisyonun yüksek indirimi haber verilir; yeniden açılıp kapanınca ikinci kez gitmez', async () => {
    let t = await k.ticketWith(k.M(), [[k.items.kebap, 1]]);
    t = (await cmd(k.M(), t, { type: 'DISCOUNT', discountType: 'AMOUNT', discountValue: 15_000, reason: 'Sadık müşteri' })).ticket;
    expect(await notes(k.A)).toHaveLength(0);
    t = (await cmd(k.M(), t, { type: 'PAY', paymentMethodId: k.methods.cash.id, amount: t.total })).ticket;
    expect(t.status).toBe('PAID');
    expect((await notes(k.A)).map((n) => n.title)).toEqual(['Merkez: yüksek indirim yapıldı']);
    t = (await cmd(k.M(), t, { type: 'REOPEN', reason: 'Ödeme düzeltme' })).ticket;
    expect(t.status).toBe('OPEN');
    if (t.paidTotal < t.total) t = (await cmd(k.M(), t, { type: 'PAY', paymentMethodId: k.methods.cash.id, amount: t.total - t.paidTotal })).ticket;
    else t = (await cmd(k.M(), t, { type: 'CLOSE' })).ticket;
    expect(t.status).toBe('PAID');
    expect(await notes(k.A)).toHaveLength(1);
  });

  it('kişiye özel izinle satış görmesi kapatılan müdüre bildirim gitmez', async () => {
    const path = `/members/${k.manager.membershipId}/permission-overrides/SALES_VIEW`;
    const [owner, manager] = [(await notes(k.A)).length, (await notes(k.manager)).length];
    await api(k.A).put(path).send({ effect: 'REVOKE' }).expect(200);
    await push([receipt('IZIN-1', 0, { status: 'CANCELLED' })]).expect(200);
    expect([(await notes(k.A)).length, (await notes(k.manager)).length]).toEqual([owner + 1, manager]);
    await api(k.A).delete(path).expect(200);
  });

  it('olağandışı ikram raporu ücretsiz ürün kuponunu da ikram sayar', async () => {
    await push([receipt('KUPON-0', 0, { items: [{ name: 'Kola', quantity: 2, unitPrice: 80 }], total: 80, discountTotal: 80, payments: [{ method: 'CASH', amount: 80 }] })]).expect(200);
    await k.db.query(`UPDATE sale_items SET discount_total = 8000, discount_reason = $2, total = 8000, gross_total = 16000 WHERE sale_id = (SELECT id FROM sales WHERE account_id = $1 AND external_id = 'KUPON-0')`, [k.A.accountId, FREE]);
    const report = async (slug: string, q = {}) => (await api(k.A).get(`/sales-reports/${slug}`).query({ ...range, branchId: k.A.branchId, ...q }).expect(200)).body;
    expect((await report('treats')).totals).toMatchObject({ value: 8_000, quantity: 1 });
    expect((await report('unusual-treats', { factor: 1.2, minTreat: 0 })).totals).toMatchObject({ treat: 8_000, treatQty: 1 });
    expect((await report('items', { treated: 'yes' })).rows.map((r: any) => r.name)).toEqual(['Kola']);
    // İkramı olmayan, indirim sebebi boş kalem "ikram değil" süzgecinde kalır.
    expect((await report('items', { treated: 'no' })).rows.map((r: any) => r.name)).toContain('Kebap');
    await k.db.query(`DELETE FROM sales WHERE account_id = $1 AND external_id = 'KUPON-0'`, [k.A.accountId]);
  });

  it('kural kapalıyken ikram listeye ve bildirime girmez; bugünkü ekranın gönderdiği gövde yeni ayarı bozmaz', async () => {
    const before = (await notes(k.A)).length;
    await push([receipt('IK-0', 500)]).expect(200);
    expect(await notes(k.A)).toHaveLength(before);
    expect((await list({ kind: 'TREAT' })).total).toBe(0);
    expect((await api(k.A).get('/sales-alerts/settings').expect(200)).body.defaults).toMatchObject({ treatEnabled: false, unpaidEnabled: false });

    await rules({ treatMinTotal: -1 }, 400);
    const set = await rules({ treatEnabled: true, treatMinTotal: 50, unpaidEnabled: true, unpaidMinTotal: 40 });
    expect(set.body.rules).toMatchObject({ treatEnabled: true, treatMinTotal: 5_000, unpaidEnabled: true, unpaidMinTotal: 4_000, discountMinPct: 20 });
    const old = await rules({ notifyEnabled: true, cancelEnabled: true, cancelMinTotal: 0, returnEnabled: true, returnMinTotal: 0, discountEnabled: true, discountMinPct: 20, discountMinTotal: 0 });
    expect(old.body.rules).toMatchObject({ treatEnabled: true, treatMinTotal: 5_000, unpaidEnabled: true });
  });

  it('eşiği aşan ikram listeye düşer, bir kez haber verilir; eşik altı düşmez; toplam ikram raporuyla aynıdır', async () => {
    const before = (await notes(k.A)).length;
    await push([receipt('IK-1', 49.99), receipt('IK-2', 90)]).expect(200);
    const got = await notes(k.A);
    expect(got).toHaveLength(before + 1);
    expect(got[0]).toMatchObject({ title: 'Merkez: ikram yapıldı', entityType: 'SALE' });
    expect(got[0].body).toBe('Fiş IK-2 · 100 TL · ikram 90 TL · Ali Garson');
    // Aynı fiş yeniden gelir, iki istek aynı anda gelir, ikramı artar: ikinci kez haber verilmez.
    await push([receipt('IK-2', 90)]).expect(200);
    await Promise.all([push([receipt('IK-2', 120)]), push([receipt('IK-2', 120)])]);
    // Aynı anda gelen iki istek kalemleri iki kez yazmaz.
    expect((await k.db.query(`SELECT count(*)::int AS n FROM sale_items i JOIN sales s ON s.id = i.sale_id WHERE s.account_id = $1 AND s.external_id = 'IK-2'`, [k.A.accountId])).rows[0].n).toBe(2);
    expect(await notes(k.A)).toHaveLength(before + 1);

    const rows = (await list({ kind: 'TREAT' })).rows;
    expect(rows.map((r: any) => [r.externalId, r.kind, r.kinds, r.kindLabel, r.treatValue])).toEqual(expect.arrayContaining([['IK-2', 'TREAT', ['TREAT'], 'İkram', 12_000], ['IK-0', 'TREAT', ['TREAT'], 'İkram', 50_000]]));
    expect(rows).toHaveLength(2);
    expect((await api(k.A).get('/sales').query({ ...range, q: 'IK-2' }).expect(200)).body.rows[0].flags).toEqual(['TREAT']);
    const detail = (await api(k.A).get(`/sales/${rows[0].id}`).expect(200)).body;
    expect(detail).toMatchObject({ flags: ['TREAT'], canReview: true });
    await api(k.A).put(`/sales-alerts/${rows[0].id}/review`).send({ status: 'OK' }).expect(200);

    // Sonradan ikram eklenen kapalı fiş ilk kez eşiği aşınca haber verilir.
    await push([receipt('IK-3', 0)]).expect(200);
    await Promise.all([push([receipt('IK-3', 75)]), push([receipt('IK-3', 75)])]);
    expect((await notes(k.A)).filter((n) => n.body.includes('IK-3'))).toHaveLength(1);

    await rules({ treatMinTotal: 0 });
    const report = (await api(k.A).get('/sales-reports/treats').query(range).expect(200)).body;
    const sum = (await api(k.A).get('/sales-alerts/summary').query(range).expect(200)).body;
    expect(sum.totals).toMatchObject({ treatCount: 4, treatTotal: report.totals.value });
    expect(sum.staff.find((s: any) => s.name === 'Ali Garson')).toMatchObject({ treatCount: 4 });
    const csv = (await api(k.A).get('/sales-alerts/export').query({ ...range, table: 'suspicious', kind: 'TREAT' }).expect(200)).text;
    expect(csv).toContain(';IK-2;İkram;');
    await rules({ treatMinTotal: 50 });
  });

  it('hem indirimli hem ikramlı fiş tek işlem olarak, fişin numarasıyla haber verilir', async () => {
    await push([receipt('COK-1', 60, { discountTotal: 80 })]).expect(200);
    expect((await notes(k.A))[0]).toMatchObject({ title: 'Merkez: yüksek indirim yapıldı', body: 'Fiş COK-1 · 100 TL · indirim 80 TL (%44,4) · ikram 60 TL · Ali Garson' });
  });

  it('fişe o sırada inceleme yazılıyorsa kasadan gelen güncelleme beklemez', async () => {
    const { Client } = await import('pg');
    const { testEnv } = await import('./helpers');
    const other = new Client({ connectionString: testEnv().ownerUrl });
    await other.connect();
    try {
      await other.query('BEGIN');
      // İnceleme kaydının yabancı anahtarı fişi bu kilitle tutar.
      expect((await other.query(`SELECT 1 FROM sales WHERE account_id = $1 AND external_id = 'COK-1' FOR KEY SHARE`, [k.A.accountId])).rowCount).toBe(1);
      expect((await Promise.race([push([receipt('COK-1', 60, { discountTotal: 80 })]).then((r) => r.status), new Promise((r) => setTimeout(() => r('bekledi'), 4_000))]))).toBe(200);
    } finally {
      await other.query('ROLLBACK');
      await other.end();
    }
  });

  it('ödenmez: satış ekranında kapanan adisyon tek iş olarak haber verilir; kısmi ödenmezde ödenmez tutarı sayılır', async () => {
    const before = (await notes(k.A)).length;
    let t = await k.ticketWith(k.M(), [[k.items.kebap, 1]]);
    t = (await cmd(k.M(), t, { type: 'PAY', paymentMethodId: k.methods.unpaid.id, reason: 'Personel yemeği' })).ticket;
    expect(t.status).toBe('PAID');
    let got = await notes(k.A);
    expect(got).toHaveLength(before + 1);
    expect(got[0].title).toBe('Merkez: fiş ödenmez olarak kapatıldı');
    expect(got[0].body).toContain('ödenmez 300 TL');
    const row = (await list({ kind: 'UNPAID' })).rows[0];
    // Tamamı ödenmezle kapanan kalem ikram raporunda da ikramdır.
    expect(row).toMatchObject({ externalId: t.id, kind: 'UNPAID', kinds: ['UNPAID', 'TREAT'], unpaidValue: 30_000, treatValue: 30_000 });

    let p = await k.ticketWith(k.M(), [[k.items.kebap, 1], [k.items.tatli, 1]]);
    p = (await cmd(k.M(), p, { type: 'PAY', paymentMethodId: k.methods.cash.id, mode: 'AMOUNT', amount: 20_000 })).ticket;
    p = (await cmd(k.M(), p, { type: 'PAY', paymentMethodId: k.methods.unpaid.id, reason: 'Müşteri şikâyeti' })).ticket;
    expect(p.status).toBe('PAID');
    got = await notes(k.A);
    expect(got).toHaveLength(before + 2);
    expect(got[0].body).toContain('ödenmez 200 TL');
    // Kalemin ödenmeyen kısmı da ikramdır: gün defteri, ikram raporu ve bu kural aynı tutarı söyler.
    expect((await list({ kind: 'UNPAID' })).rows.find((r: any) => r.externalId === p.id)).toMatchObject({ kinds: ['UNPAID', 'TREAT'], unpaidValue: 20_000, treatValue: 20_000 });
  });

  it('seçilen alıcı: yalnız ona gider; şube yetkisi bitince gitmez; başka hesap, başka şube ve izinsiz rol giremez', async () => {
    const path = `/sales-alerts/settings/${k.A.branchId}/recipients`;
    const people = (await api(k.A).get(path).expect(200)).body;
    expect(people.everyone).toBe(true);
    expect(people.members.map((m: any) => m.name)).toEqual(['Hesap Sahibi', 'Mine Müdür']);
    // Kasiyer satışları görmez: seçilemez. Başka hesabın kişisi de.
    await rules({ notifyMemberIds: [k.cashier.membershipId] }, 400);
    const foreign = (await k.db.query('SELECT id FROM memberships WHERE account_id = $1', [B.accountId])).rows[0].id;
    await rules({ notifyMemberIds: [foreign] }, 400);
    await rules({ notifyMemberIds: ['x'] }, 400);
    for (const [p, account, status] of [[k.manager, k.A, 403], [k.cashier, k.A, 403], [B, B, 404]] as const) {
      await api(p, account).get(path).expect(status);
      await api(p, account).put(`/sales-alerts/settings/${k.A.branchId}`).send({ notifyMemberIds: [] }).expect(status);
    }

    expect((await rules({ notifyMemberIds: [k.manager.membershipId] })).body.notifyMemberIds).toEqual([k.manager.membershipId]);
    const count = async () => [(await notes(k.A)).length, (await notes(k.manager)).length];
    let [owner, manager] = await count();
    await push([receipt('AL-1', 200)]).expect(200);
    await push([receipt('AL-1', 200)]).expect(200);
    expect(await count()).toEqual([owner, manager + 1]);
    // Başka şubenin fişi seçimden etkilenmez.
    await push([receipt('AL-K', 0, { status: 'CANCELLED' })], key2).expect(200);
    expect(await count()).toEqual([owner + 1, manager + 1]);

    [owner, manager] = await count();
    const settings = async () => (await api(k.A).get('/sales-alerts/settings').expect(200)).body.branches.find((b: any) => b.branchId === k.A.branchId);
    expect(await settings()).toMatchObject({ notifyMemberIds: [k.manager.membershipId], activeRecipientCount: 1 });
    await k.db.query('UPDATE membership_units SET branch_id = $1 WHERE membership_id = $2', [otherBranch, k.manager.membershipId]);
    await push([receipt('AL-2', 200)]).expect(200);
    expect(await count()).toEqual([owner, manager]);
    expect(await settings()).toMatchObject({ activeRecipientCount: 0 });
    expect((await api(k.A).get(path).expect(200)).body).toMatchObject({ everyone: false, members: [{ name: 'Hesap Sahibi', selected: false, canReceive: true }, { name: 'Mine Müdür', selected: true, canReceive: false }] });
    // Gönderilemeyen haber "verildi" sayılmaz; kişi yeniden seçilince ilk değişiklikte gider.
    await rules({ notifyMemberIds: [] });
    await push([receipt('AL-2', 210)]).expect(200);
    expect(await count()).toEqual([owner + 1, manager]);
    await k.db.query('UPDATE membership_units SET branch_id = $1 WHERE membership_id = $2', [k.A.branchId, k.manager.membershipId]);
  });

  it('bildirim kaydı başka hesaba görünmez', async () => {
    expect((await k.db.query('SELECT count(*)::int AS n FROM sale_alert_notices WHERE account_id = $1', [k.A.accountId])).rows[0].n).toBeGreaterThan(3);
    const { Client } = await import('pg');
    const { testEnv } = await import('./helpers');
    const db = new Client({ connectionString: testEnv().appUrl });
    await db.connect();
    try {
      await db.query('BEGIN');
      await db.query(`SELECT set_config('app.account_id', $1, true)`, [B.accountId]);
      expect((await db.query('SELECT 1 FROM sale_alert_notices')).rowCount).toBe(0);
      await db.query('ROLLBACK');
    } finally {
      await db.end();
    }
  });

  describe('kişinin geçmişine göre sapma', () => {
    const many = (prefix: string, n: number, hours: number, staff: string, cancelled = 0) =>
      Array.from({ length: n }, (_, i) => ({ externalId: `${prefix}-${i}`, soldAt: ago(hours + i / 100), total: 100, staff: { id: staff, name: staff }, ...(i < cancelled ? { status: 'CANCELLED' } : {}) }));
    const deviations = async (p: { token: string }, q: Record<string, unknown> = {}, account = k.A, status = 200) =>
      (await api(p, account).get('/sales-alerts/deviations').query({ ...range, ...q }).expect(status)).body;

    beforeAll(async () => {
      await rules({ notifyEnabled: false });
      const old = 24 * 40;
      await push([...many('gc', 60, old, 'Can', 1), ...many('gd', 60, old + 48, 'Derya', 1), ...many('ge', 5, old, 'Eda')], key2).expect(200);
      await push([...many('sc', 30, 3, 'Can', 6), ...many('sd', 30, 3, 'Derya', 1), ...many('se', 30, 3, 'Eda', 10), ...many('sf', 4, 3, 'Filiz', 4)], key2).expect(200);
    });

    it('sapan kişi nedeni ve sayılarıyla başta gelir; geçmişi az olan kişi puan yerine neden alır', async () => {
      const r = await deviations(k.A, { branchId: otherBranch });
      expect(r.history).toEqual({ from: istDay(93), to: istDay(4), days: 90 });
      const by = Object.fromEntries(r.rows.map((x: any) => [x.name, x]));
      expect(r.rows[0].name).toBe('Can');
      expect(by.Can).toMatchObject({ status: 'DEVIATES', score: 100, reasons: ['İptal oranı %20 (6/30 fiş); kendi geçmişi %1,7, şube geçmişi %1,6.'] });
      expect(by.Derya).toMatchObject({ status: 'NORMAL', reasons: [] });
      expect(by.Eda).toMatchObject({ status: 'INSUFFICIENT', score: null, insufficient: [{ code: 'FEW_OWN_HISTORY', have: 5, need: 50 }] });
      expect(by.Filiz.insufficient.map((x: any) => x.code)).toEqual(['FEW_RECEIPTS', 'FEW_OWN_HISTORY']);
      expect(r).toMatchObject({ deviating: 1, rules: { minReceipts: 20 } });
      expect((await deviations(k.A, { branchId: otherBranch, limit: 1, offset: 1 })).rows).toHaveLength(1);
      const en = (await api(k.A).get('/sales-alerts/deviations').set('Accept-Language', 'en').query({ ...range, branchId: otherBranch }).expect(200)).body;
      expect(en.rows[0].reasons[0]).toContain('Cancellation rate 20% (6/30 receipts)');
      // Geçmiş kısaltılınca eldeki veri yetmez.
      expect((await deviations(k.A, { branchId: otherBranch, historyDays: 28 })).rows.every((x: any) => x.status === 'INSUFFICIENT')).toBe(true);
      await deviations(k.A, { historyDays: 5 }, k.A, 400);
    });

    it('kişi kendi şubelerinin dışını göremez; izinsiz rol ve başka hesap giremez', async () => {
      const mine = await deviations(k.manager);
      expect(mine.rows.every((r: any) => r.branchId === k.A.branchId)).toBe(true);
      await deviations(k.manager, { branchId: otherBranch }, k.A, 403);
      await deviations(k.cashier, {}, k.A, 403);
      await deviations(B, { branchId: otherBranch }, B, 404);
      expect((await deviations(B, {}, B)).rows).toEqual([]);
    });
  });
});

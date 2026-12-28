import { INestApplication } from '@nestjs/common';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from 'pg';

import { as, createTestApp, signup, SignedUp, testEnv, uniquePhone } from './helpers';

/**
 * Kayıtta hesap adı işletme adından kopyalanır; HQ listesi, panel ve çalışan başlığı hesap adını
 * okur. İşletme adı değişince kopya da değişir, elle verilmiş grup adı değişmez.
 */
describe('İşletme adı değişince hesap adı', () => {
  let app: INestApplication;
  let db: Client;
  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
  });
  afterAll(async () => { await db.end(); await app.close(); });

  const api = (s: SignedUp) => as(app, s.token, s.accountId);
  const kayitli = async (id: string) => (await db.query('SELECT name FROM accounts WHERE id = $1', [id])).rows[0].name as string;
  /** HQ listesi ve ayrıntısı bu işlevle okur; panel ve çalışan başlığı `/me` yanıtını gösterir. */
  const basliktaki = async (s: SignedUp) => (await api(s).get('/me/access').expect(200)).body.account.name as string;
  const adDegistir = (s: SignedUp, name: string, businessId = s.businessId) => api(s).patch('/businesses/' + businessId).send({ name }).expect(200);

  /** Aynı kişinin elle ad verdiği ikinci hesap (deneme kişiye bir kez verildiği için burada açılır). */
  async function grupHesabi(s: SignedUp, accountName: string, businessName: string) {
    const r = (await as(app, s.token).post('/accounts').send({ accountName, businessName, phone: uniquePhone() }).expect(201)).body;
    await db.query(`UPDATE accounts SET trial_denied_reason = NULL, trial_ends_at = now() + interval '5 days' WHERE id = $1`, [r.account.id]);
    return { ...s, accountId: r.account.id as string, businessId: r.business.id as string };
  }

  it('kayıttan gelen ad birlikte değişir; başka hesap etkilenmez', async () => {
    const a = await signup(app, 'Eski Kafe');
    const b = await signup(app, 'Eski Kafe');
    expect(await basliktaki(a)).toBe('Eski Kafe');
    await adDegistir(a, 'Yeni Kafe');
    expect([await kayitli(a.accountId), await basliktaki(a), await kayitli(b.accountId)]).toEqual(['Yeni Kafe', 'Yeni Kafe', 'Eski Kafe']);
    const { rows } = await db.query(`SELECT meta FROM audit_logs WHERE account_id = $1 AND action = 'account.renamed'`, [a.accountId]);
    expect(rows).toEqual([{ meta: { from: 'Eski Kafe', to: 'Yeni Kafe' } }]);
    await adDegistir(a, 'Son Kafe');
    expect(await kayitli(a.accountId)).toBe('Son Kafe');
    // Ad dışındaki değişiklik hesap adına dokunmaz.
    await api(a).patch('/businesses/' + a.businessId).send({ city: 'İzmir' }).expect(200);
    expect(await kayitli(a.accountId)).toBe('Son Kafe');
  });

  it('kurulum sihirbazında verilen ad da hesaba geçer', async () => {
    const a = await signup(app, 'Geçici Ad');
    await api(a).put('/onboarding/business').send({ name: 'Asıl Ad' }).expect(200);
    expect(await basliktaki(a)).toBe('Asıl Ad');
  });

  it('elle verilmiş grup adı ve ikinci işletmenin adı hesap adını değiştirmez', async () => {
    const a = await signup(app, 'İlk Kafe');
    const ikinci = (await api(a).post('/businesses').send({ name: 'İkinci Kafe' }).expect(201)).body.id as string;
    await adDegistir(a, 'İkinci Bistro', ikinci);
    expect(await kayitli(a.accountId)).toBe('İlk Kafe');
    // Aynı adı taşıyan iki işletmeden biri değişirse ad öbüründe yaşamayı sürdürür.
    await adDegistir(a, 'İlk Kafe', ikinci);
    await adDegistir(a, 'Bambaşka', ikinci);
    expect(await kayitli(a.accountId)).toBe('İlk Kafe');

    const g = await grupHesabi(a, 'Yıldız Grup', 'Yıldız Kafe');
    await adDegistir(g, 'Yıldız Bistro');
    expect(await kayitli(g.accountId)).toBe('Yıldız Grup');
  });

  it('geçiş: adı daha önce kopmuş kayıt düzelir, grup adı ve adı değişmemiş hesap kalır', async () => {
    const kopuk = await signup(app, 'Kopuk Eski');
    const ayni = await signup(app, 'Ayni Kafe');
    await adDegistir(kopuk, 'Kopuk Yeni');
    await db.query(`UPDATE accounts SET name = 'Kopuk Eski' WHERE id = $1`, [kopuk.accountId]);
    const g = await grupHesabi(kopuk, 'Kopuk Grup', 'Grup Kafe');
    await adDegistir(g, 'Grup Bistro');
    // Elle konmuş ad: kayıtta hiç yeniden adlandırma izi yok.
    await db.query(`UPDATE accounts SET name = 'Başka Ad' WHERE id = $1`, [ayni.accountId]);

    const sql = readFileSync(join(__dirname, '../prisma/migrations/20270301281300_hesap_adi_esitle/migration.sql'), 'utf8');
    await db.query('BEGIN');
    await db.query(sql);
    await db.query('COMMIT');
    expect([await kayitli(kopuk.accountId), await kayitli(g.accountId), await kayitli(ayni.accountId)]).toEqual(['Kopuk Yeni', 'Kopuk Grup', 'Başka Ad']);
    const { rows } = await db.query(`SELECT relname, relforcerowsecurity f FROM pg_class WHERE relname IN ('accounts','businesses','audit_logs','users','memberships','roles') AND relkind IN ('r','p') ORDER BY 1`);
    expect(rows.filter((r) => r.relname !== 'users').every((r) => r.f)).toBe(true);
  });
});

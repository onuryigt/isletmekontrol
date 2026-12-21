/**
 * k4-sadakat: sadakat üyesine doğum günü kutlaması.
 * Anahtar kapalıyken gönderim yok; iletişim izni olmayan üyeye yok; üye başına yılda bir
 * (veritabanı tekliği); her gönderim kayıtta (kanal, sonuç, puan, kod); puan ve hediye kodu
 * var olan mekanizmayla; panodan elle gönderim ve başarısız SMS'in yeniden denenmesi;
 * başka işletme üyeyi göremez; modül kapalıyken 403.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';

import { LoyaltyBirthdayService } from '../src/loyalty/loyalty-birthday.service';
import { LoyaltyBirthdayScheduler } from '../src/loyalty/loyalty-birthday.scheduler';
import { MemorySmsSender } from '../src/phone/sms';
import { as, createTestApp, signup, SignedUp, testEnv } from './helpers';

jest.setTimeout(180_000);

/** İstanbul'da bugünün tarihi ve öğlen (09:00 UTC). */
function istanbulToday() {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date()).map((x) => [x.type, x.value]));
  return { year: Number(p.year), month: Number(p.month), day: Number(p.day), noon: new Date(`${p.year}-${p.month}-${p.day}T09:00:00Z`), early: new Date(`${p.year}-${p.month}-${p.day}T04:00:00Z`) };
}

describe('k4-sadakat · üyeye doğum günü kutlaması', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let B: SignedUp;
  let svc: LoyaltyBirthdayService;
  const sms = new MemorySmsSender();
  const today = istanbulToday();
  const other = { month: today.month === 1 ? 2 : 1, day: 10 };
  let phoneN = 0;
  const api = (s: SignedUp = A) => as(app, s.token, s.accountId);

  async function member(name: string, opts: { consent?: boolean; birthday?: { month: number; day: number } | null; phone?: boolean; s?: SignedUp } = {}) {
    const s = opts.s ?? A;
    const phone = opts.phone === false ? null : `0532 ${String(1_000_000 + ++phoneN).slice(-7)}`;
    const m = (await api(s).post('/loyalty/members').send({ businessId: s.businessId, name, phone, consent: true }).expect(201)).body;
    const bd = opts.birthday === undefined ? { month: today.month, day: today.day } : opts.birthday;
    await api(s)
      .put(`/loyalty/members/${m.id}/birthday`)
      .send({ birthMonth: bd?.month ?? null, birthDay: bd?.day ?? null, contactConsent: opts.consent ?? true })
      .expect(200);
    return m as { id: string; code: string };
  }
  const balance = async (id: string) => (await api().get(`/loyalty/members/${id}`).expect(200)).body.balance as number;
  const sends = async (id: string) => (await db.query('SELECT * FROM loyalty_birthday_sends WHERE member_id = $1', [id])).rows;
  const settings = (body: object, s: SignedUp = A) => api(s).put('/loyalty/birthday/settings').send({ businessId: s.businessId, ...body });

  beforeAll(async () => {
    app = await createTestApp({ sms });
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    svc = app.get(LoyaltyBirthdayService);
    A = await signup(app, 'Doğum Kafe');
    B = await signup(app, 'Başka Kafe');
    for (const s of [A, B]) {
      await api(s).put('/modules/LOYALTY').send({ enabled: true }).expect(200);
      await api(s).put('/loyalty/program').send({ businessId: s.businessId, type: 'POINTS', active: true, name: 'Puan', earnRateBp: 500 }).expect(200);
    }
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  it('anahtar varsayılan kapalı; kapalıyken ne zamanlayıcı ne elle gönderim olur', async () => {
    const s0 = (await api().get('/loyalty/birthday/settings').query({ businessId: A.businessId }).expect(200)).body;
    expect(s0).toEqual(expect.objectContaining({ enabled: false, bonus: 0, giftProductId: null, programSaved: true, smsEnabled: true }));
    const m = await member('Kapalı Anahtar');
    const before = sms.sent.length;
    expect(await svc.runAccount(A.accountId, today.noon)).toBe(0);
    expect(await app.get(LoyaltyBirthdayScheduler).tick(today.noon)).toBe(0);
    const r = await api().post(`/loyalty/birthdays/${m.id}/send`).expect(409);
    expect(r.body.code).toBe('BIRTHDAY_DISABLED');
    expect(sms.sent.length).toBe(before);
    expect(await sends(m.id)).toHaveLength(0);
    // Panoda yine görünür; kutlanmadı.
    const list = (await api().get('/loyalty/birthdays/today').expect(200)).body;
    expect(list.businesses).toEqual([expect.objectContaining({ businessId: A.businessId, enabled: false })]);
    expect(list.items.find((x: { memberId: string }) => x.memberId === m.id)).toEqual(expect.objectContaining({ block: null, send: null }));
  });

  it('otomatik: izinli üyeye SMS, puan ve hediye kodu; izinsiz/telefonsuz/başka gün doğana gitmez; yılda bir; kayıt', async () => {
    const gift = (await api().post('/mobile-admin/catalog').query({ businessId: A.businessId }).send({ name: 'Doğum günü tatlısı', points: 500, stock: 5, validDays: 14 }).expect(201)).body;
    // Yüzde indirim değil: puan verilebilir; hediye ürünü başka işletmeden seçilemez.
    await settings({ enabled: true, bonus: 250, giftProductId: gift.id, message: 'Mutlu yıllar {ad}! {isletme} seni bekliyor.' }).expect(200);
    await settings({ enabled: true, giftProductId: gift.id }, B).expect(400);

    const yes = await member('Ayşe Yılmaz');
    const noConsent = await member('İzinsiz Üye', { consent: false });
    const noPhone = await member('Telefonsuz Üye', { phone: false });
    const notToday = await member('Başka Gün', { birthday: other });
    const before = sms.sent.length;

    // Gönderim saatinden önce hiçbir şey olmaz.
    expect(await svc.runAccount(A.accountId, today.early)).toBe(0);
    expect(await sends(yes.id)).toHaveLength(0);

    const sent = await svc.runAccount(A.accountId, today.noon);
    expect(sent).toBeGreaterThanOrEqual(1);
    const mine = sms.sent.slice(before);
    const toYes = mine.filter((x) => x.text.includes('Ayse'));
    expect(toYes).toHaveLength(1);
    expect(toYes[0].text).toMatch(/^Mutlu yillar Ayse! Dogum Kafe seni bekliyor\. Kartina 250 puan ekledik\. Hediye \(Dogum gunu tatlisi\) kodun: \d{6}, kasada soyle\.$/);
    expect(toYes[0].text.length).toBeLessThanOrEqual(160);
    expect(mine.some((x) => /Izinsiz|Telefonsuz|Baska/.test(x.text))).toBe(false);
    for (const id of [noConsent.id, noPhone.id, notToday.id]) expect(await sends(id)).toHaveLength(0);

    // Kayıt: üye, kanal, sonuç, puan, kod, yıl.
    const [row] = await sends(yes.id);
    expect(row).toEqual(expect.objectContaining({ account_id: A.accountId, business_id: A.businessId, year: today.year, trigger: 'AUTO', channel: 'SMS', status: 'SENT', bonus_points: 250, gift_name: 'Doğum günü tatlısı', attempts: 1, error: null }));
    expect(toYes[0].text).toContain(row.gift_code);
    // Puan var olan hareketle; hediye kodu var olan teslim koduyla (puansız, stoktan düşer).
    expect(await balance(yes.id)).toBe(250);
    const tx = (await db.query(`SELECT kind, points, note FROM loyalty_transactions WHERE member_id = $1`, [yes.id])).rows;
    expect(tx).toEqual([expect.objectContaining({ kind: 'ADJUST', points: 250, note: 'Doğum günü hediyesi' })]);
    const red = (await db.query('SELECT code, points, status, product_id FROM mobile_gift_redemptions WHERE id = $1', [row.gift_redemption_id])).rows[0];
    expect(red).toEqual({ code: row.gift_code, points: 0, status: 'ISSUED', product_id: gift.id });
    const issued = (await db.query('SELECT count(*)::int AS n FROM mobile_gift_redemptions WHERE product_id = $1', [gift.id])).rows[0].n;
    expect(issued).toBe(sent);
    expect((await db.query('SELECT stock FROM mobile_gift_products WHERE id = $1', [gift.id])).rows[0].stock).toBe(5 - issued);
    // Kasada var olan teslim ucuyla kullanılır.
    await api().post('/mobile-admin/redeem').send({ businessId: A.businessId, code: row.gift_code, branchId: A.branchId }).expect(200);

    // Yılda bir: zamanlayıcı yeniden çalışınca ikinci SMS, puan, kod yok; elle de gönderilemez.
    const n = sms.sent.length;
    await svc.runAccount(A.accountId, new Date(today.noon.getTime() + 3 * 3_600_000));
    expect(sms.sent.length).toBe(n);
    expect(await sends(yes.id)).toHaveLength(1);
    expect(await balance(yes.id)).toBe(250);
    expect((await api().post(`/loyalty/birthdays/${yes.id}/send`).expect(409)).body.code).toBe('BIRTHDAY_ALREADY_SENT');
    // Veritabanı tekliği: aynı üye ve yıl için ikinci satır girilemez.
    await expect(
      db.query(`INSERT INTO loyalty_birthday_sends (id, account_id, business_id, member_id, year, "trigger", channel, sent_by_name) VALUES (gen_random_uuid(), $1, $2, $3, $4, 'MANUAL', 'SMS', 'x')`, [A.accountId, A.businessId, yes.id, today.year]),
    ).rejects.toThrow(/loyalty_birthday_sends_once_key/);

    // Ayar ekranında son gönderimler; üyenin kartında geçmişi.
    const st = (await api().get('/loyalty/birthday/settings').query({ businessId: A.businessId }).expect(200)).body;
    expect(st.recent.find((r: { memberId: string }) => r.memberId === yes.id)).toEqual(expect.objectContaining({ memberName: 'Ayşe Yılmaz', status: 'SENT', bonusPoints: 250 }));
    const mb = (await api().get(`/loyalty/members/${yes.id}/birthday`).expect(200)).body;
    expect(mb).toEqual(expect.objectContaining({ birthMonth: today.month, birthDay: today.day, optedOut: false, hasPhone: true }));
    expect(mb.contactConsentAt).toBeTruthy();
    expect(mb.sends).toHaveLength(1);
    // Pano listesi: kutlandı; izinsiz üyenin nedeni yazılı.
    const list = (await api().get('/loyalty/birthdays/today').expect(200)).body.items;
    expect(list.find((x: { memberId: string }) => x.memberId === yes.id).send).toEqual(expect.objectContaining({ status: 'SENT' }));
    expect(list.find((x: { memberId: string }) => x.memberId === noConsent.id).block).toBe('NO_CONSENT');
    expect(list.find((x: { memberId: string }) => x.memberId === noPhone.id).block).toBe('NO_PHONE');
    expect(list.some((x: { memberId: string }) => x.memberId === notToday.id)).toBe(false);
  });

  it('elle gönderim: izin ve gün denetimi; başarısız SMS kayda geçer, yeniden denemede puan ikinci kez verilmez', async () => {
    const noConsent = await member('Elle İzinsiz', { consent: false });
    expect((await api().post(`/loyalty/birthdays/${noConsent.id}/send`).expect(409)).body.code).toBe('BIRTHDAY_NO_CONSENT');
    const notToday = await member('Elle Başka Gün', { birthday: other });
    await api().post(`/loyalty/birthdays/${notToday.id}/send`).expect(400);
    // İzin sonradan verilir.
    await api().put(`/loyalty/members/${noConsent.id}/birthday`).send({ contactConsent: true }).expect(200);

    sms.failNext = true;
    const r1 = (await api().post(`/loyalty/birthdays/${noConsent.id}/send`).expect(200)).body;
    expect(r1).toEqual(expect.objectContaining({ status: 'FAILED', trigger: 'MANUAL', channel: 'SMS', bonusPoints: 250, attempts: 1 }));
    expect(r1.error).toBeTruthy();
    expect(await balance(noConsent.id)).toBe(250);
    // Zamanlayıcı başarısız kaydı kendiliğinden yeniden göndermez.
    const n = sms.sent.length;
    await svc.runAccount(A.accountId, today.noon);
    expect(sms.sent.filter((x, i) => i >= n && x.text.includes('Elle'))).toHaveLength(0);

    const r2 = (await api().post(`/loyalty/birthdays/${noConsent.id}/send`).expect(200)).body;
    expect(r2).toEqual(expect.objectContaining({ id: r1.id, status: 'SENT', attempts: 2, bonusPoints: 250, error: null }));
    expect(r2.giftCode).toBe(r1.giftCode);
    expect(await balance(noConsent.id)).toBe(250);
    expect(await sends(noConsent.id)).toHaveLength(1);
    expect((await api().post(`/loyalty/birthdays/${noConsent.id}/send`).expect(409)).body.code).toBe('BIRTHDAY_ALREADY_SENT');
    // Denetim kaydı.
    const logs = (await db.query(`SELECT count(*)::int AS n FROM audit_logs WHERE action = 'loyalty.birthday_sent' AND entity_id = $1`, [noConsent.id])).rows[0].n;
    expect(logs).toBe(2);
  });

  it('başka işletme üyeyi göremez, gönderemez, listesinde görmez; ayarını değiştiremez', async () => {
    const m = await member('Gizli Üye');
    await api(B).get(`/loyalty/members/${m.id}/birthday`).expect(404);
    await api(B).put(`/loyalty/members/${m.id}/birthday`).send({ contactConsent: false }).expect(404);
    await api(B).post(`/loyalty/birthdays/${m.id}/send`).expect(404);
    const list = (await api(B).get('/loyalty/birthdays/today').expect(200)).body;
    expect(list.items.some((x: { memberId: string }) => x.memberId === m.id)).toBe(false);
    expect(list.businesses.every((x: { businessId: string }) => x.businessId === B.businessId)).toBe(true);
    await api(B).get('/loyalty/birthday/settings').query({ businessId: A.businessId }).expect((r) => expect([403, 404]).toContain(r.status));
    await api(B).put('/loyalty/birthday/settings').send({ businessId: A.businessId, enabled: false }).expect((r) => expect([403, 404]).toContain(r.status));
    // B'nin zamanlayıcısı A'nın üyesine dokunmaz (B'de anahtar kapalı).
    expect(await svc.runAccount(B.accountId, today.noon)).toBe(0);
    // Satır güvenliği: B hesabı bağlamında A'nın kayıtları görünmez.
    const seen = await app.get(LoyaltyBirthdayService)['db'].run({ accountId: B.accountId }, (tx: any) => tx.loyaltyBirthdaySend.count());
    expect(seen).toBe(0);
  });

  it('girdi denetimi ve modül kapısı', async () => {
    const m = await member('Denetim Üye', { birthday: null });
    await api().put(`/loyalty/members/${m.id}/birthday`).send({ birthMonth: 2, birthDay: 30 }).expect(400);
    await api().put(`/loyalty/members/${m.id}/birthday`).send({ birthMonth: 2 }).expect(400);
    await api().put(`/loyalty/members/${m.id}/birthday`).send({ birthMonth: 2, birthDay: 29 }).expect(200);
    await api(B).put('/loyalty/program').send({ businessId: B.businessId, type: 'DISCOUNT', active: true, name: 'İndirim', discountRateBp: 1000 }).expect(200);
    await settings({ enabled: true, bonus: 100 }, B).expect(400);
    await settings({ enabled: true, bonus: 0 }, B).expect(200);
    await api().put('/modules/LOYALTY').send({ enabled: false }).expect(200);
    const r = await api().get('/loyalty/birthdays/today').expect(403);
    expect(r.body.code).toBe('MODULE_DISABLED');
    await api().put('/modules/LOYALTY').send({ enabled: true }).expect(200);
  });
});

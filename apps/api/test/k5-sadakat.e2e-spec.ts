/**
 * k5-kapanis · sadakat ve stok kapanış işleri.
 * 6 doğum günü: üye iletişim iznini kendi kart ekranından verir/geri alır (zaman ve kaynak kayıtta,
 * yalnız kendi kaydına yazar); panelden verilen izin PANEL kaynaklı; yılda tek doğum günü puanı
 * (önce bizim kutlama, sonra uygulamanın doğum günü kuralı sırasında da puan ikinci kez verilmez).
 * 49–50 "Sayım iste": bugünün açık kartı varsa ürün o karta eklenir; zaten varsa eklenmez; kart
 * kapalıysa ek kart açılır; yanıt hangi karta ne olduğunu döndürür.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { LoyaltyBirthdayService } from '../src/loyalty/loyalty-birthday.service';
import { MobileExtrasService } from '../src/mobile-app/mobile-extras.service';
import { MemorySmsSender } from '../src/phone/sms';
import { as, createTestApp, signup, SignedUp, testEnv } from './helpers';

jest.setTimeout(180_000);

const TZ = 'Europe/Istanbul';
const DAY = 86_400_000;
const istDay = (offset = 0) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() + offset * DAY));

/** İstanbul'da bugünün tarihi ve öğlen (09:00 UTC = 12:00 İstanbul). */
function istanbulToday() {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date()).map((x) => [x.type, x.value]));
  return { year: Number(p.year), month: Number(p.month), day: Number(p.day), noon: new Date(`${p.year}-${p.month}-${p.day}T09:00:00Z`) };
}

describe('k5-sadakat', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let B: SignedUp;
  let appToken: string;
  const sms = new MemorySmsSender();
  const today = istanbulToday();
  const api = (s: SignedUp = A) => as(app, s.token, s.accountId);
  const http = () => request(app.getHttpServer());
  let phoneN = 0;
  const join = async (name: string) => {
    const m = (await http().post('/mobile-app/join').set({ 'x-app-token': appToken }).send({ name, consent: true }).expect(201)).body as { session: string; code: string };
    const id = (await db.query('SELECT id FROM loyalty_members WHERE code = $1 AND account_id = $2', [m.code, A.accountId])).rows[0].id as string;
    return { ...m, id };
  };
  const row = async (id: string) => (await db.query('SELECT contact_consent_at, contact_consent_source FROM loyalty_members WHERE id = $1', [id])).rows[0];
  const balance = async (id: string) => (await api().get(`/loyalty/members/${id}`).expect(200)).body.balance as number;

  beforeAll(async () => {
    app = await createTestApp({ sms });
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Beşinci Kafe');
    B = await signup(app, 'Yan Kafe');
    for (const s of [A, B]) {
      await api(s).put('/modules/LOYALTY').send({ enabled: true }).expect(200);
      await api(s).put('/modules/STOCK').send({ enabled: true }).expect(200);
      await api(s).put('/loyalty/program').send({ businessId: s.businessId, type: 'POINTS', active: true, name: 'Puan', earnRateBp: 500 }).expect(200);
    }
    appToken = (await api().get('/mobile-admin').query({ businessId: A.businessId }).expect(200)).body.appToken;
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  describe('6 doğum günü · üyenin iletişim izni', () => {
    it('varsayılan kapalı; üye kendi kart ekranından verir (MEMBER) ve geri alır; yalnız kendi kaydına yazar', async () => {
      const x = await join('İzin Veren');
      const y = await join('Komşu Üye');
      const hx = { 'x-member-session': x.session };
      // Varsayılan kapalı.
      expect((await http().get('/mobile-app/extras').set(hx).expect(200)).body.consent).toEqual({ contactConsentAt: null, source: null });
      expect(await row(x.id)).toEqual({ contact_consent_at: null, contact_consent_source: null });

      const given = (await http().put('/mobile-app/consent').set(hx).send({ consent: true }).expect(200)).body;
      expect(given.source).toBe('MEMBER');
      expect(given.contactConsentAt).toBeTruthy();
      const r = await row(x.id);
      expect(r.contact_consent_source).toBe('MEMBER');
      expect(r.contact_consent_at.toISOString()).toBe(given.contactConsentAt);
      // Komşu üyenin kaydı değişmedi.
      expect(await row(y.id)).toEqual({ contact_consent_at: null, contact_consent_source: null });
      // Panel kaynağı görür.
      const mb = (await api().get(`/loyalty/members/${x.id}/birthday`).expect(200)).body;
      expect(mb).toEqual(expect.objectContaining({ contactConsentAt: given.contactConsentAt, contactConsentSource: 'MEMBER' }));
      // Aynı durum yeniden gönderilirse zaman değişmez.
      expect((await http().put('/mobile-app/consent').set(hx).send({ consent: true }).expect(200)).body.contactConsentAt).toBe(given.contactConsentAt);

      // Geri alma: zaman ve kaynak birlikte silinir.
      expect((await http().put('/mobile-app/consent').set(hx).send({ consent: false }).expect(200)).body).toEqual({ contactConsentAt: null, source: null });
      expect(await row(x.id)).toEqual({ contact_consent_at: null, contact_consent_source: null });

      // Oturumsuz / bozuk oturum yazamaz; başka üyenin kimliği gövdeyle seçilemez.
      await http().put('/mobile-app/consent').send({ consent: true }).expect(401);
      await http().put('/mobile-app/consent').set({ 'x-member-session': x.session.slice(0, -3) + 'abc' }).send({ consent: true }).expect(401);
      await http().put('/mobile-app/consent').set(hx).send({ consent: true, memberId: y.id }).expect((res) => expect([200, 400]).toContain(res.status));
      expect(await row(y.id)).toEqual({ contact_consent_at: null, contact_consent_source: null });
      await http().put('/mobile-app/consent').set(hx).send({ consent: 'evet' }).expect(400);
    });

    it('panelden verilen izin PANEL kaynaklı; geri alınınca ikisi de boş; başka işletme yazamaz', async () => {
      const z = await join('Panel İzinli');
      await api().put(`/loyalty/members/${z.id}/birthday`).send({ contactConsent: true }).expect(200);
      expect((await row(z.id)).contact_consent_source).toBe('PANEL');
      expect((await http().get('/mobile-app/extras').set({ 'x-member-session': z.session }).expect(200)).body.consent.source).toBe('PANEL');
      expect((await api().get(`/loyalty/members/${z.id}/birthday`).expect(200)).body.contactConsentSource).toBe('PANEL');
      await api().put(`/loyalty/members/${z.id}/birthday`).send({ contactConsent: false }).expect(200);
      expect(await row(z.id)).toEqual({ contact_consent_at: null, contact_consent_source: null });
      await api(B).put(`/loyalty/members/${z.id}/birthday`).send({ contactConsent: true }).expect(404);
      expect(await row(z.id)).toEqual({ contact_consent_at: null, contact_consent_source: null });
    });
  });

  describe('6 doğum günü · yılda tek doğum günü puanı', () => {
    it('önce bizim kutlama puan verdiyse uygulamanın doğum günü kuralı o yıl puan vermez (yalnız bildirim)', async () => {
      await api().put('/loyalty/birthday/settings').send({ businessId: A.businessId, enabled: true, bonus: 250 }).expect(200);
      await api().put('/mobile-admin/auto-rules/BIRTHDAY').query({ businessId: A.businessId }).send({ active: true, days: 1, title: 'İyi ki doğdun {ad}', body: 'Kartına puan ekledik.', bonusPoints: 200, sendHour: 10 }).expect(200);

      const celebrated = await join('Kutlanan Üye');
      const appOnly = await join('Yalnız Uygulama');
      const phone = () => `0533 ${String(2_000_000 + ++phoneN).slice(-7)}`;
      await db.query('UPDATE loyalty_members SET phone = $2 WHERE id = $1', [celebrated.id, phone()]);
      for (const m of [celebrated, appOnly]) await http().put('/mobile-app/profile').set({ 'x-member-session': m.session }).send({ birthMonth: today.month, birthDay: today.day }).expect(200);
      // Yalnız ilki iletişim izni verir: bizim kutlama yalnız ona gider.
      await http().put('/mobile-app/consent').set({ 'x-member-session': celebrated.session }).send({ consent: true }).expect(200);

      await app.get(LoyaltyBirthdayService).runAccount(A.accountId, today.noon);
      const sent = (await db.query('SELECT bonus_points, status FROM loyalty_birthday_sends WHERE member_id = $1', [celebrated.id])).rows;
      expect(sent).toEqual([{ bonus_points: 250, status: 'SENT' }]);
      expect(await balance(celebrated.id)).toBe(250);

      await app.get(MobileExtrasService).runAutoRules(A.accountId, today.noon);
      const auto = async (id: string) => (await db.query('SELECT bonus_points FROM mobile_auto_sends WHERE member_id = $1', [id])).rows;
      // Bildirim kaydı var, puan 0; bakiye değişmedi.
      expect(await auto(celebrated.id)).toEqual([{ bonus_points: 0 }]);
      expect(await balance(celebrated.id)).toBe(250);
      // Bizim kutlamamızı almayan üye uygulamanın puanını alır (davranış değişmedi).
      expect(await auto(appOnly.id)).toEqual([{ bonus_points: 200 }]);
      expect(await balance(appOnly.id)).toBe(200);
      const notes = (await db.query(`SELECT points FROM loyalty_transactions WHERE member_id = $1 AND note = 'Doğum günü hediyesi'`, [celebrated.id])).rows;
      expect(notes).toEqual([{ points: 250 }]);
    });
  });

  describe('49–50 · "Sayım iste" bugünün kartına ekler', () => {
    let unit: Record<string, string>;
    let merkez: string;
    let cat: string;
    const product = async (name: string) => (await api().post('/stock/products').send({ businessId: A.businessId, categoryId: cat, name, unitId: unit.lt }).expect(201)).body.id as string;
    const lines = async (countId: string) => (await db.query('SELECT product_id FROM stock_count_lines WHERE count_id = $1 ORDER BY product_id', [countId])).rows.map((r) => r.product_id as string);

    beforeAll(async () => {
      unit = Object.fromEntries((await api().get('/stock/units').expect(200)).body.items.map((u: any) => [u.abbreviation, u.id]));
      merkez = (await api().get('/stock/warehouses').expect(200)).body.items.find((w: any) => w.isSales).id;
      cat = (await api().post('/stock/categories').send({ businessId: A.businessId, name: 'Süt ürünleri' }).expect(201)).body.id;
    });

    it('yeni kart / açık karta ekleme / zaten var / kapalı kart; yanıt hangi kartı söyler', async () => {
      const sut = await product('Süt K5');
      const krema = await product('Krema K5');
      const day = istDay(-2);
      const post = async (productIds: string[]) => (await api().post('/stock/counts').send({ warehouseIds: [merkez], productIds, countDate: day }).expect(201)).body;

      const first = await post([sut]);
      expect(first.created).toHaveLength(1);
      const countId = first.created[0];
      expect(first.results).toEqual([expect.objectContaining({ warehouseId: merkez, countId, outcome: 'CREATED', status: 'OPEN', added: 1 })]);

      // Açık kartta olmayan ürün karta eklenir (yeni kart açılmaz).
      const second = await post([krema]);
      expect(second.created).toEqual([]);
      expect(second.results).toEqual([expect.objectContaining({ countId, outcome: 'ADDED', added: 1 })]);
      expect(await lines(countId)).toEqual([sut, krema].sort());
      const logs = (await db.query(`SELECT meta FROM audit_logs WHERE action = 'stock.count_lines_added' AND entity_id = $1`, [countId])).rows;
      expect(logs).toHaveLength(1);
      expect(logs[0].meta.productIds).toEqual([krema]);

      // Zaten kartta olan ürün yinelenmez.
      const third = await post([sut, krema]);
      expect(third.results).toEqual([expect.objectContaining({ countId, outcome: 'ALREADY', added: 0 })]);
      expect(await lines(countId)).toHaveLength(2);

      // Önizleme karta dokunmaz.
      const peynir = await product('Peynir K5');
      const dry = (await api().post('/stock/counts').send({ warehouseIds: [merkez], productIds: [peynir], countDate: day, dryRun: true }).expect(201)).body;
      expect(dry.results).toEqual([expect.objectContaining({ outcome: 'ADDED', added: 1 })]);
      expect(await lines(countId)).toHaveLength(2);

      const enter = async (id: string, entries: { productId: string; quantity: number }[]) =>
        api().post(`/stock/counts/${id}/entries`).send({ entries }).expect(200);
      const approve = async (id: string) => api().post(`/stock/counts/${id}/approve`).send({ approveAll: true });
      const level = async () => (await db.query('SELECT quantity::float8 AS q FROM stock_levels WHERE warehouse_id = $1 AND product_id = $2', [merkez, sut])).rows[0].q;
      await enter(countId, [{ productId: sut, quantity: 5 }, { productId: krema, quantity: 4 }]);
      await api().post(`/stock/counts/${countId}/submit`).expect(200);
      // Ürünsüz istek eski davranışta: kart varsa atlanır.
      const whole = (await api().post('/stock/counts').send({ warehouseIds: [merkez], countDate: day }).expect(201)).body;
      expect(whole.skipped).toEqual([expect.objectContaining({ countId })]);
      expect(whole.results).toEqual([expect.objectContaining({ countId, outcome: 'EXISTS' })]);

      // Eşzamanlı ek istekler tek açık kartı paylaşır. Eski satırlar değişmez.
      const extra = await Promise.all([post([peynir]), post([sut]), post([sut])]);
      expect(extra.flatMap(r => r.created)).toHaveLength(1);
      const next = extra[0].results[0].countId;
      expect(next).not.toBe(countId);
      expect(extra.every(r => r.results[0].countId === next)).toBe(true);
      expect(await lines(countId)).toEqual([sut, krema].sort());
      expect(await lines(next)).toEqual([sut, peynir].sort());
      await enter(next, [{ productId: sut, quantity: 7 }, { productId: peynir, quantity: 1 }]);
      const detail = (await api().get(`/stock/counts/${next}`).expect(200)).body;
      expect(detail).toMatchObject({ pendingCountId: countId, can: { count: true, submit: false } });
      await api().post(`/stock/counts/${next}/submit`).expect(409);
      await api().post(`/stock/counts/${countId}/reopen`).send({ reason: 'Önceki karta dönüş denemesi' }).expect(409);
      // Tek ölçümün çift onayı ikinci düzeltme yazmamalı.
      const approvals = await Promise.all([approve(countId), approve(countId)]);
      expect(approvals.map(a => a.status).sort()).toEqual([200, 409]);
      expect(await level()).toBe(5);
      await api().post(`/stock/counts/${next}/submit`).expect(200);
      expect((await approve(next)).status).toBe(200);
      expect(await level()).toBe(7);
      await api().post(`/stock/counts/${countId}/reopen`).send({ reason: 'Eski onayı kaldırmayı dene' }).expect(409);
      expect(await level()).toBe(7);

      // Yeni kart boşken günün en son sayılmış miktarı korunur.
      const last = (await post([sut])).created[0];
      expect(last).toBeTruthy();
      const check = async (date: string) => (await api().get('/stock/counts/check').query({ branchId: A.branchId, date }).expect(200)).body;
      const totals = await check(day);
      expect(totals.warehouses).toHaveLength(1);
      expect(totals.items.find((i: any) => i.productId === sut)).toMatchObject({ counted: 7, expected: 5, diff: 2 });
      expect(totals.items.find((i: any) => i.productId === krema)).toMatchObject({ counted: 4 });
      await api().post(`/stock/counts/${last}/archive`).expect(200);
      const replacement = (await post([sut])).created[0];
      await api().post(`/stock/counts/${last}/restore`).expect(409);
      await api().post(`/stock/counts/${replacement}/archive`).expect(200);
      await api().post(`/stock/counts/${last}/restore`).expect(200);

      const tomorrow = istDay(-1);
      await api().post('/stock/counts').send({ warehouseIds: [merkez], productIds: [sut, krema], countDate: tomorrow }).expect(201);
      const nextDay = await check(tomorrow);
      expect(nextDay.items.find((i: any) => i.productId === sut).cells[0].previousCounted).toBe(7);
      expect(nextDay.items.find((i: any) => i.productId === krema).cells[0].previousCounted).toBe(4);

      // Başka hesap bu depoya sayım isteyemez.
      await api(B).post('/stock/counts').send({ warehouseIds: [merkez], productIds: [peynir] }).expect((r) => expect([403, 404]).toContain(r.status));
    });

    it('aynı depoda aynı gün yapılan üç düzeltme tek başına devamlı eksik uyarısı vermez', async () => {
      const id = await product('Yoğurt K5');
      const count = async (offset: number, quantity: number) => {
        const result = await api().post('/stock/counts').send({ warehouseIds: [merkez], productIds: [id], countDate: istDay(offset) }).expect(201);
        const path = `/stock/counts/${result.body.created[0]}`;
        await api().post(`${path}/entries`).send({ entries: [{ productId: id, quantity }] }).expect(200);
        await api().post(`${path}/submit`).expect(200);
        await api().post(`${path}/approve`).send({ approveAll: true }).expect(200);
      };
      const recurring = async (offset: number) => {
        const check = await api().get('/stock/counts/check').query({ branchId: A.branchId, date: istDay(offset) }).expect(200);
        return check.body.recurring.find((r: any) => r.productId === id);
      };
      await count(-7, 10);
      await count(-6, 9);
      await count(-5, 8);
      await count(-5, 7);
      await count(-5, 6);
      expect(await recurring(-5)).toBeUndefined();
      await count(-4, 5);
      expect(await recurring(-4)).toMatchObject({ times: 3, total: -5 });
    });

    const measuredCard = async (offset: number, productId: string, quantity: number) => {
      const { body } = await api().post('/stock/counts').send({ warehouseIds: [merkez], productIds: [productId], countDate: istDay(offset) }).expect(201);
      const id = body.created[0] as string;
      const path = `/stock/counts/${id}`;
      await api().post(`${path}/entries`).send({ entries: [{ productId, quantity }] }).expect(200);
      return {
        id, path,
        submit: () => api().post(`${path}/submit`),
        approve: () => api().post(`${path}/approve`).send({ approveAll: true }),
        reopen: () => api().post(`${path}/reopen`).send({ reason: 'Ölçümü tekrar denetlemek istiyorum' }),
        level: async () => (await db.query('SELECT quantity::float8 AS q FROM stock_levels WHERE warehouse_id = $1 AND product_id = $2', [merkez, productId])).rows[0].q,
      };
    };

    it('gece yarısında aynı ürün ikinci kez düzeltilmez, önceki onay yeni ölçümü geri alamaz', async () => {
      const id = await product('Ayran K5');
      const initial = await measuredCard(-12, id, 10);
      await initial.submit().expect(200);
      await initial.approve().expect(200);
      const first = await measuredCard(-11, id, 8);
      const second = await measuredCard(-10, id, 8);
      await first.submit().expect(200);
      await second.submit().expect(409);
      expect((await api().get(second.path).expect(200)).body).toMatchObject({ pendingCountId: first.id, can: { submit: false } });
      // Aynı deponun farklı ürününü gereksiz yere engelleme.
      const other = await measuredCard(-9, await product('Labne K5'), 3);
      await other.submit().expect(200);
      await other.approve().expect(200);
      await first.approve().expect(200);
      expect(await first.level()).toBe(8);
      await second.submit().expect(200);
      await first.reopen().expect(409);
      await second.approve().expect(200);
      await first.reopen().expect(409);
      expect(await second.level()).toBe(8);

      // Yeni ölçümde bir önceki satır onayı ve tekrar sayım geçerli değildir.
      await second.reopen().expect(200);
      await api().post(`${second.path}/entries`).send({ entries: [{ productId: id, quantity: 9 }] }).expect(200);
      await second.submit().expect(200);
      await api().post(`${second.path}/approve`).send({}).expect(400);
      await second.approve().expect(200);
      expect(await second.level()).toBe(9);
    });

    it('geriye tarihli onaydan sonra arşivdeki ve eski sürümde bekleyen ölçüm geçersizdir', async () => {
      const id = await product('Kaymak K5');
      const stale = await measuredCard(-13, id, 5);
      await stale.submit().expect(200);
      await api().post(`${stale.path}/archive`).expect(200);
      const later = await measuredCard(-14, id, 4);
      await later.submit().expect(200);
      await api().post(`${stale.path}/restore`).expect(409);
      await later.approve().expect(200);
      await api().post(`${stale.path}/restore`).expect(409);
      // Güncelleme öncesinden kalan ikinci SUBMITTED kaydını canlandır.
      await db.query('UPDATE stock_counts SET archived_at = NULL WHERE id = $1', [stale.id]);
      await stale.approve().expect(409);
      expect(await later.level()).toBe(4);
      await stale.reopen().expect(200);
      await stale.submit().expect(200);
      await stale.approve().expect(200);
      expect(await later.level()).toBe(5);
    });

    it('kısmi onayda dışarıda kalan ürünün önceki onaylı miktarı ertesi gün korunur', async () => {
      const id = await product('Süzme K5');
      const other = await product('Tereyağ K5');
      const morning = await measuredCard(-16, id, 5);
      await morning.submit().expect(200);
      await morning.approve().expect(200);
      const evening = await measuredCard(-16, id, 99);
      await api().post(`${evening.path}/entries`).send({ entries: [{ productId: other, quantity: 2 }] }).expect(200);
      await evening.submit().expect(200);
      await api().post(`${evening.path}/lines/approve`).send({ productIds: [other], approved: true }).expect(200);
      await api().post(`${evening.path}/approve`).send({}).expect(200);
      await measuredCard(-15, id, 5);
      const check = await api().get('/stock/counts/check').query({ branchId: A.branchId, date: istDay(-15) }).expect(200);
      expect(check.body.items.find((r: any) => r.productId === id).cells[0].previousCounted).toBe(5);
    });
  });
});

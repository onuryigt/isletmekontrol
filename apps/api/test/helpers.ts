import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from 'pg';
import request from 'supertest';

import { testEnvFile } from './global-setup';

export function testEnv(): { ownerUrl: string; appUrl: string } {
  return JSON.parse(readFileSync(testEnvFile(), 'utf8'));
}

/**
 * Test uygulaması. `mail` verilirse e-postalar gerçek gönderici yerine bu
 * nesneye gider (ör. `MemoryMailSender`). `connections` veritabanı bağlantı
 * sayısıdır; verilmezse 12.
 */
export async function createTestApp(
  opts: { mail?: unknown; payments?: unknown; invoices?: unknown; rateLimiter?: unknown; notificationChannels?: unknown[]; sms?: unknown; connections?: number } = {},
): Promise<INestApplication> {
  const { appUrl } = testEnv();
  // Bağlantı sayısı yazılmazsa makinenin çekirdeğine göre değişir; küçük makinede kilitte bekleyen
  // istekler bağlantı bulamaz ve yarış testleri yanlış kırmızı verir.
  const pooled = new URL(appUrl);
  pooled.searchParams.set('connection_limit', String(opts.connections ?? 12));
  process.env.APP_DATABASE_URL = pooled.toString();
  process.env.JWT_SECRET = 'test-secret-test-secret-test-secret-1234';
  // Özlük dosyasındaki hassas alanların şifreleme anahtarı (39. aşama): testlere özel.
  // Lira dışı ana birim canlıda kapalıdır; denemeler açık koşar, kapalı hâli `para-birimi-degisimi` dener.
  process.env.FOREIGN_BASE_CURRENCY ??= 'on';
  process.env.PERSONNEL_DATA_KEY ??= 'test-personnel-data-key-0123456789abcdef';
  // Modüller ortam değişkenleri ayarlandıktan sonra yüklenmeli.
  const { AppModule } = await import('../src/app.module');
  const { configureApp } = await import('../src/bootstrap');
  const { MAIL_SENDER, MemoryMailSender } = await import('../src/mail/mail');
  const { PAYMENT_PROVIDER, FakePaymentProvider } = await import('../src/billing/payment-provider');
  const { RATE_LIMITER, NoopRateLimiter } = await import('../src/common/rate-limit');
  const { NOTIFICATION_CHANNELS } = await import('../src/notifications/channels');
  const { INVOICE_PROVIDER } = await import('../src/billing/invoice-provider');
  const { SMS_SENDER, DisabledSmsSender } = await import('../src/phone/sms');
  let builder = Test.createTestingModule({ imports: [AppModule] });
  // SMS verilmezse telefon doğrulaması kapalı (eski davranış): diğer testler kodsuz kayıt olur.
  builder = builder.overrideProvider(SMS_SENDER).useValue(opts.sms ?? new DisabledSmsSender()) as typeof builder;
  // Fatura sağlayıcısı verilmezse ortamdaki sürücü ("log": kayıt açılır, elle kesilir) kalır.
  if (opts.invoices) builder = builder.overrideProvider(INVOICE_PROVIDER).useValue(opts.invoices) as typeof builder;
  const moduleRef = await builder
    .overrideProvider(MAIL_SENDER)
    .useValue(opts.mail ?? new MemoryMailSender())
    .overrideProvider(PAYMENT_PROVIDER)
    .useValue(opts.payments ?? new FakePaymentProvider())
    // Testler aynı adresten çok sayıda kayıt ve giriş yapar: sınır yalnızca kendi testinde açılır.
    .overrideProvider(RATE_LIMITER)
    .useValue(opts.rateLimiter ?? new NoopRateLimiter())
    .overrideProvider(NOTIFICATION_CHANNELS)
    .useValue(opts.notificationChannels ?? [])
    .compile();
  const app = configureApp(moduleRef.createNestApplication());
  await app.init();
  return app;
}

/** Bildirim gibi arka plan işleri bitene kadar bekler; sabit süre beklemek yavaş makinede yetmez. */
export async function backgroundDone(app: INestApplication) {
  const { PrismaService } = await import('../src/db/prisma.service');
  const left = await app.get(PrismaService).settleBackground();
  if (left) throw new Error(`Arka planda bitmeyen iş: ${left}`);
}

let counter = 0;
export function uniqueEmail(prefix = 'kisi') {
  counter += 1;
  return `${prefix}.${Date.now()}.${counter}@ornek.test`;
}

/** Her çağrıda farklı cep telefonu (deneme telefon başına bir kez verilir). */
export function uniquePhone() {
  return `05${String(Math.floor(Math.random() * 1e9)).padStart(9, '0')}`;
}

/** Her çağrıda farklı 10 haneli vergi kimlik numarası (deneme vergi numarası başına bir kez). */
export function uniqueVkn() {
  return String(1_000_000_000 + Math.floor(Math.random() * 8_999_999_999));
}

export interface SignedUp {
  token: string;
  accountId: string;
  businessId: string;
  branchId: string;
  userId: string;
  email: string;
}

/** Kişinin e-postasını doğrulanmış sayar (testlerde postadaki kodu girmek yerine). */
export async function markEmailVerified(userId: string, verified = true) {
  const db = new Client({ connectionString: testEnv().ownerUrl });
  await db.connect();
  try {
    await db.query('UPDATE users SET email_verified_at = $2 WHERE id = $1', [userId, verified ? new Date() : null]);
  } finally {
    await db.end();
  }
}

/**
 * Hesabın işletme türünü doğrudan yazar (franchise ve şube ayarı testleri
 * için). Müşteri ve platform geçiş kuralları business-model.e2e-spec.ts'te.
 */
export async function setBusinessModel(accountId: string, model: 'SINGLE' | 'MULTI_BRANCH' | 'FRANCHISE') {
  const db = new Client({ connectionString: testEnv().ownerUrl });
  await db.connect();
  try {
    await db.query(`UPDATE accounts SET business_model = $2::"AccountBusinessModel" WHERE id = $1`, [accountId, model]);
  } finally {
    await db.end();
  }
}

/**
 * Rapor zamanlayıcısı veritabanındaki bütün hesapları gezer; db testleri aynı
 * veritabanını paylaşır. Zamanlayıcıyı elle çalıştıran test, önceki dosyalardan
 * kalan abonelikleri kapatır ki yalnız kendi hesabının postasını görsün.
 */
export async function pauseOtherReportSubscriptions(accountId: string) {
  const db = new Client({ connectionString: testEnv().ownerUrl });
  await db.connect();
  try {
    await db.query('UPDATE report_subscriptions SET active = false WHERE account_id <> $1 AND active', [accountId]);
  } finally {
    await db.end();
  }
}

/**
 * Kayıt olur. Testlerin çoğu davet, abonelik gibi doğrulanmış e-posta
 * isteyen işler yaptığı için e-posta doğrulanmış sayılır; doğrulama
 * akışını deneyen testler `{ verified: false }` verir.
 */
export async function signup(
  app: INestApplication,
  businessName = 'Deneme Kafe',
  phone = uniquePhone(),
  opts: { verified?: boolean; branchName?: string | null; salesModule?: boolean; addons?: boolean } = {},
): Promise<SignedUp> {
  const email = uniqueEmail('sahip');
  // Testler ilk şubeyi "Merkez" diye anar. null verilirse şube adı gönderilmez
  // ve şube işletmenin adını alır (kayıt formu artık şube adı sormaz).
  const branchName = opts.branchName === undefined ? 'Merkez' : (opts.branchName ?? undefined);
  const res = await request(app.getHttpServer())
    .post('/auth/signup')
    .send({ fullName: 'Hesap Sahibi', email, phone, password: 'parola-12345', businessName, branchName, acceptTerms: true, acceptPrivacyNotice: true })
    .expect(201);
  if (opts.verified !== false) await markEmailVerified(res.body.user.id);
  // Yeni hesapta satış ve kasa ile satış ekranı açık gelir. Kapalı hâli
  // deneyen testler `salesModule: false` verir.
  if (opts.salesModule === false) {
    for (const key of ['POS', 'SALES']) {
      await request(app.getHttpServer())
        .put('/modules/' + key)
        .set('Authorization', `Bearer ${res.body.accessToken}`)
        .set('X-Account-Id', res.body.account.id)
        .send({ enabled: false })
        .expect(200);
    }
  }
  // Satış ekranının ek modülleri yeni hesapta kapalı gelir; QR, platform ve
  // rezervasyon denemeleri için burada açılır (`addons: false` kapalı bırakır).
  if (opts.salesModule !== false && opts.addons !== false) await openAddons(res.body.account.id);
  return {
    token: res.body.accessToken,
    accountId: res.body.account.id,
    businessId: res.body.business.id,
    branchId: res.body.branch.id,
    userId: res.body.user.id,
    email,
  };
}

async function openAddons(accountId: string) {
  const db = new Client({ connectionString: testEnv().ownerUrl });
  await db.connect();
  try {
    await db.query(`INSERT INTO account_modules (id, account_id, module, enabled, updated_at)
      SELECT gen_random_uuid(), $1::uuid, m, true, now() FROM unnest(ARRAY['QR','CHANNELS','RESERVATION']) m
      ON CONFLICT DO NOTHING`, [accountId]);
  } finally {
    await db.end();
  }
}

/**
 * E-postasız kasa personeli: e-postası, telefonu ve parolası olmayan, yalnız bu
 * hesaba ait kişi. Okuyan uçların boş e-postayla çalıştığını denemek için
 * doğrudan veritabanına yazılır.
 */
export async function addTillPerson(
  account: { accountId: string; branchId: string },
  fullName: string,
  opts: { roleName?: string; branchId?: string } = {},
): Promise<{ membershipId: string; userId: string }> {
  const db = new Client({ connectionString: testEnv().ownerUrl });
  await db.connect();
  try {
    await db.query('BEGIN');
    const userId = (
      await db.query(
        `INSERT INTO users (id, email, full_name, password_hash, till_account_id, updated_at)
         VALUES (gen_random_uuid(), NULL, $1, '!', $2, now()) RETURNING id`,
        [fullName, account.accountId],
      )
    ).rows[0].id as string;
    const membershipId = (
      await db.query(
        `INSERT INTO memberships (id, account_id, user_id, role_id, updated_at)
         SELECT gen_random_uuid(), $1, $2, id, now() FROM roles WHERE account_id = $1 AND name = $3 RETURNING id`,
        [account.accountId, userId, opts.roleName ?? 'Personel'],
      )
    ).rows[0].id as string;
    await db.query(
      `INSERT INTO membership_units (id, account_id, membership_id, branch_id) VALUES (gen_random_uuid(), $1, $2, $3)`,
      [account.accountId, membershipId, opts.branchId ?? account.branchId],
    );
    await db.query('COMMIT');
    return { membershipId, userId };
  } finally {
    await db.end();
  }
}

/** Bir hesap adına istek: jeton ve hesap başlığı hazır. */
export function as(app: INestApplication, token: string, accountId?: string) {
  const server = app.getHttpServer();
  const wrap = (r: request.Test) => {
    r.set('Authorization', `Bearer ${token}`);
    if (accountId) r.set('X-Account-Id', accountId);
    return r;
  };
  return {
    get: (url: string) => wrap(request(server).get(url)),
    post: (url: string) => wrap(request(server).post(url)),
    patch: (url: string) => wrap(request(server).patch(url)),
    put: (url: string) => wrap(request(server).put(url)),
    delete: (url: string) => wrap(request(server).delete(url)),
  };
}

/**
 * Gizli tutar aranacak metin. Bütünü saat olan değerler ve kayıt kimlikleri çıkarılır:
 * "19:44:29.174Z" içindeki 29.17 bir maliyet, "721990ec-…" içindeki 1990 bir doğum yılı değildir. Geri kalan her alan aranır.
 */
export const secretScan = (body: unknown) =>
  (typeof body === 'string' ? body : JSON.stringify(body))
    .replace(/"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{1,6})?(Z|[+-]\d\d:\d\d)"/g, '"<saat>"')
    .replace(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/gi, '<kimlik>')
    // `uniqueEmail` adrese anın milisaniyesini yazar: "sahip.1798432111453.1@ornek.test" içindeki 4321 bir tutar değildir.
    .replace(/\.\d{13}\.\d+@ornek\.test/g, '@ornek.test');

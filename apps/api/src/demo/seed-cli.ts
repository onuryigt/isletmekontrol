/**
 * Demo hesabını kurar (test sitesi için). Ayrıntı: docs/demo-verisi.md
 *
 *   DEMO_SEED=evet node dist/demo/seed-cli.js [--sifirla] [--gun 28]
 *
 * Uygulamayı bu süreçte, yalnızca 127.0.0.1'de açar ve kendi uçlarına istek
 * atarak veriyi yazar. E-posta, SMS, bildirim ve ödeme bu çalıştırmada
 * kapalıdır: kimseye bir şey gitmez. Üretim ortamında (NODE_ENV=production)
 * çalışmaz.
 */
import 'reflect-metadata';
import { randomBytes } from 'node:crypto';
import { AddressInfo } from 'node:net';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function main() {
  if (process.env.DEMO_SEED !== 'evet') {
    console.error('Demo verisi yalnızca DEMO_SEED=evet ile kurulur (yanlışlıkla çalışmasın diye).');
    process.exit(2);
  }
  if (process.env.NODE_ENV === 'production') {
    console.error('Üretim ortamında (NODE_ENV=production) demo verisi kurulmaz.');
    process.exit(2);
  }
  // Bu çalıştırmada dışarı hiçbir şey gitmesin; zamanlanmış işler de çalışmasın.
  Object.assign(process.env, {
    RATE_LIMIT_ENABLED: 'false',
    MAIL_DRIVER: 'none',
    SMS_DRIVER: 'none',
    PUSH_DRIVER: 'none',
    NOTIFICATION_CHANNELS: '',
    PAYMENT_DRIVER: 'none',
    INVOICE_DRIVER: 'log',
    SALES_TARGET_CHECK_INTERVAL_MINUTES: '0',
    POS_HUB_INTERVAL_MINUTES: '0',
    NOTIFICATION_OUTBOX_INTERVAL_MINUTES: '0',
    BILLING_JOBS_INTERVAL_MINUTES: '0',
    BILLING_RENEWAL_INTERVAL_MINUTES: '0',
    SHIFT_REQUEST_EXPIRY_INTERVAL_MINUTES: '0',
    TASK_RECURRENCE_INTERVAL_MINUTES: '0',
    ACCOUNT_PURGE_INTERVAL_MINUTES: '0',
  });
  if (!process.env.JWT_SECRET) process.env.JWT_SECRET = randomBytes(32).toString('hex');

  const { NestFactory } = await import('@nestjs/core');
  const { AppModule } = await import('../app.module');
  const { configureApp } = await import('../bootstrap');
  const { PrismaService } = await import('../db/prisma.service');
  const { runDemoSeed } = await import('./demo-seed');

  const app = configureApp(await NestFactory.create(AppModule, { logger: ['error', 'warn'] }));
  await app.listen(0, '127.0.0.1');
  const port = (app.getHttpServer().address() as AddressInfo).port;
  const started = Date.now();
  try {
    const days = Number(arg('--gun') ?? 28);
    if (!Number.isInteger(days) || days < 1 || days > 90) throw new Error('--gun 1 ile 90 arasında olmalı.');
    const res = await runDemoSeed({
      baseUrl: `http://127.0.0.1:${port}`,
      db: app.get(PrismaService),
      days,
      reset: process.argv.includes('--sifirla'),
      log: (line) => console.log(line),
    });
    console.log('');
    console.log(res.created ? 'Demo hesabı hazır.' : 'Demo hesabı zaten vardı (değiştirilmedi).');
    console.log(`  Giriş: ${res.email}`);
    console.log(`  Parola: ${res.password}`);
    console.log('  Şube müdürü ve personel girişleri: ad.soyad@kiyikahve.test, aynı parola (ör. mert.yilmaz@kiyikahve.test).');
    if (res.created) {
      console.log(`  Süre: ${Math.round((Date.now() - started) / 1000)} sn`);
      console.log(`  Kayıtlar: ${Object.entries(res.counts).map(([k, v]) => `${k} ${v}`).join(', ')}`);
    }
  } finally {
    await app.close();
  }
}

main().catch((e) => {
  console.error(`Demo verisi kurulamadı: ${(e as Error).message}`);
  console.error('Kurulum yarıda kaldı. Sorun giderilince komutu yeniden çalıştırın: yarım hesap kendiliğinden silinip baştan kurulur.');
  process.exit(1);
});

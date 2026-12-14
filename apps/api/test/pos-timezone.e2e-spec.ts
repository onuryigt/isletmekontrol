/**
 * Veritabanı sunucusunun saat dilimi UTC değilken (ör. Türkiye'de kurulmuş
 * bir sunucu: Europe/Istanbul) SQL'de yazılan `now()` zamanı kaymamalı.
 *
 * Sütunlar `timestamp without time zone` ve Prisma onlara UTC yazar; SQL'in
 * now()'ı ise oturumun dilimine çevrilir. `PrismaService.run` her işlemde
 * oturum dilimini UTC'ye sabitler. Bu test uygulama rolünün varsayılan
 * dilimini İstanbul yapar ve:
 *  - rolün işlem dışı bağlantısının gerçekten İstanbul'da olduğunu,
 *  - işlem içinde dilimin UTC olduğunu ve SQL now()'ının Prisma'nın UTC
 *    zamanına eşit yazıldığını
 * doğrular. (Örnek: kasa bağlantı merkezi `last_data_at = now()` yazar;
 * eskiden bu 3 saat ileri gidiyor, "kasadan veri gelmiyor" uyarısı 3 saat
 * gecikiyordu: test/pos-hub İstanbul'da koşunca düşüyordu.) CI veritabanı zaten UTC olduğu için bu durum başka testte görünmez.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';

import { PrismaService } from '../src/db/prisma.service';
import { createTestApp, testEnv } from './helpers';

jest.setTimeout(180_000);

describe('veritabanı saat dilimi UTC değilken zaman kaymaz', () => {
  let app: INestApplication;
  let owner: Client;
  let role: string;

  beforeAll(async () => {
    owner = new Client({ connectionString: testEnv().ownerUrl });
    await owner.connect();
    role = new URL(testEnv().appUrl).username;
    await owner.query(`ALTER ROLE "${role}" SET timezone = 'Europe/Istanbul'`);
    // Yeni uygulama yeni bağlantılar açar: rolün yeni varsayılanı geçerli olur.
    app = await createTestApp();
  });

  afterAll(async () => {
    await app?.close();
    await owner.query(`ALTER ROLE "${role}" RESET timezone`);
    await owner.end();
  });

  it('işlem içinde oturum dilimi UTC; now() UTC duvar saatine çevrilir', async () => {
    const db = app.get(PrismaService);
    const [inside] = await db.run({}, (tx) => tx.$queryRaw<{ tz: string }[]>`SELECT current_setting('TimeZone') AS tz`);
    expect(inside.tz).toBe('UTC');
    const probe = new Client({ connectionString: testEnv().appUrl });
    await probe.connect();
    expect((await probe.query(`SHOW TimeZone`)).rows[0].TimeZone).toBe('Europe/Istanbul');
    await probe.end();

    const [row] = await db.run({}, (tx) => tx.$queryRaw<{ ts: Date }[]>`SELECT now()::timestamp(3) AS ts`);
    expect(Math.abs(row.ts.getTime() - Date.now())).toBeLessThan(60_000);
  });
});

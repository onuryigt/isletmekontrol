/**
 * Kasadan toplu fiş gönderimi, tablo istatistikleri gönderen hesabı henüz
 * tanımıyorken de hızlı kalmalı.
 *
 * PostgreSQL istatistikleri başka bir hesabın verisiyle alınmışsa yeni
 * hesabın satırları için "1 satır" tahmini yapılır. Eşleme keşfi ve çözümü
 * (pos-hub/resolve.ts) fişleri kalemlerle birleştirirken bu tahminle iç içe
 * döngü seçiliyor, her (kalem, fiş) çifti için gönderilen fiş kimlikleri
 * yeniden taranıyordu: gönderim hesap büyüdükçe karesel yavaşlıyor, birkaç
 * bin fişte dakikalarca sürüyordu (37. aşamada görüldü).
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { as, createTestApp, signup, SignedUp, testEnv } from './helpers';

const BATCH = 500;

describe('kasa gönderimi: eski istatistikle toplu fiş', () => {
  let app: INestApplication;
  let db: Client;

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  async function source(name: string): Promise<{ acc: SignedUp; sourceId: string; key: string }> {
    const acc = await signup(app, name);
    const api = as(app, acc.token, acc.accountId);
    await api.put('/modules/SALES').send({ enabled: true }).expect(200);
    const src = await api.post('/sales-sources').send({ businessId: acc.businessId, name: 'Kasa', kind: 'API' }).expect(201);
    const key = await api.post(`/sales-sources/${src.body.id}/keys`).send({ branchId: acc.branchId, name: 'Kasa 1' }).expect(201);
    return { acc, sourceId: src.body.id, key: key.body.key };
  }

  async function push(key: string, batches: number) {
    const base = Date.now() - 3 * 3_600_000;
    for (let b = 0; b < batches; b++) {
      const sales = Array.from({ length: BATCH }, (_, i) => {
        const n = b * BATCH + i;
        return {
          externalId: `e${n}`,
          soldAt: new Date(base + n * 1_000).toISOString(),
          total: 250,
          items: [
            { name: 'Latte', quantity: 2, unitPrice: 90, category: 'İçecek', taxRate: 10 },
            { name: 'Tost', quantity: 1, unitPrice: 70, category: 'Yiyecek', taxRate: 10 },
          ],
          payments: [{ method: 'Nakit', amount: 250 }],
          staff: { id: `g${n % 3}`, name: `Garson ${n % 3}` },
        };
      });
      await request(app.getHttpServer()).post('/integrations/sales').set('Authorization', `Bearer ${key}`).send({ sales }).expect(200);
    }
  }

  it('istatistikler başka hesabın verisiyle alınmışken yeni hesabın gönderimi takılmaz, eşlemeler doğru sayılır', async () => {
    const old = await source('Eski Kafe');
    await push(old.key, 2);
    // İstatistikler yalnızca ilk hesabı görür; ikinci hesap için tahmin "1 satır" olur.
    await db.query('ANALYZE sales, sale_items, sale_payments');

    const fresh = await source('Yeni Kafe');
    const batches = 8;
    await push(fresh.key, batches);

    const total = batches * BATCH;
    const maps = await db.query<{ kind: string; label: string; seen: number }>(
      'SELECT kind::text AS kind, external_label AS label, seen_count AS seen FROM pos_mappings WHERE source_id = $1',
      [fresh.sourceId],
    );
    const seen = (kind: string) =>
      Object.fromEntries(maps.rows.filter((r) => r.kind === kind).map((r) => [r.label, r.seen]));
    expect(seen('PRODUCT')).toEqual({ Latte: total, Tost: total });
    expect(seen('CATEGORY')).toEqual({ İçecek: total, Yiyecek: total });
    expect(seen('PAYMENT')).toEqual({ Nakit: total });
    const staff = seen('STAFF');
    expect(Object.keys(staff).sort()).toEqual(['Garson 0', 'Garson 1', 'Garson 2']);
    expect(Object.values(staff).reduce((a, b) => a + b, 0)).toBe(total);

    // Çözüm adımı da çalıştı: nakit ödeme ve %10 KDV kendiliğinden eşlendi.
    const resolved = await db.query<{ sales: number; cash: number; taxed: number }>(
      `SELECT (SELECT count(*)::int FROM sales WHERE source_id = $1) AS sales,
              (SELECT count(*)::int FROM sale_payments sp JOIN sales s ON s.id = sp.sale_id WHERE s.source_id = $1 AND sp.method = 'CASH') AS cash,
              (SELECT count(*)::int FROM sale_items si JOIN sales s ON s.id = si.sale_id WHERE s.source_id = $1 AND si.tax_rate_bp = 1000) AS taxed`,
      [fresh.sourceId],
    );
    expect(resolved.rows[0]).toEqual({ sales: total, cash: total, taxed: total * 2 });
  }, 120_000);
});

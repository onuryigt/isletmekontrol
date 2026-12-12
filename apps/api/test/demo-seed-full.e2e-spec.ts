import { INestApplication } from '@nestjs/common';
import { AddressInfo } from 'node:net';

import { PrismaService } from '../src/db/prisma.service';
import { runDemoSeed } from '../src/demo/demo-seed';
import { createTestApp } from './helpers';

/**
 * Tam boy demo (4 hafta, gerçek fiş hacmi): test sitesindeki kurulumun
 * aynısı. Uzun sürdüğü için yalnızca DEMO_FULL=1 ile çalışır:
 *   DEMO_FULL=1 bash scripts/test-local.sh test/demo-seed-full.e2e-spec.ts
 */
const run = process.env.DEMO_FULL === '1' ? describe : describe.skip;

run('Demo verisi: tam boy', () => {
  let app: INestApplication;
  let baseUrl: string;
  let db: PrismaService;

  beforeAll(async () => {
    app = await createTestApp();
    await app.listen(0, '127.0.0.1');
    baseUrl = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
    db = app.get(PrismaService);
  }, 120_000);

  afterAll(async () => {
    await app.close();
  });

  it('28 gün, tam hacim baştan sona kurulur', async () => {
    const lines: string[] = [];
    const t0 = Date.now();
    const res = await runDemoSeed({ baseUrl, db, now: new Date(), days: 28, log: (l) => lines.push(l) });
    // eslint-disable-next-line no-console
    console.log(`süre ${Math.round((Date.now() - t0) / 1000)} sn\n${lines.join('\n')}\n${JSON.stringify(res.counts)}`);
    expect(res.created).toBe(true);
    expect(res.counts['fiş']).toBeGreaterThan(3000);
  }, 1_800_000);
});

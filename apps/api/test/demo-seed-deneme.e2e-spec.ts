import { INestApplication } from '@nestjs/common';
import { mkdtempSync, rmSync } from 'node:fs';
import { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { installDemoEgressGuard, removeDemoEgressGuard } from '../src/common/demo-egress';
import { PrismaService } from '../src/db/prisma.service';
import { DEMO_OWNER_EMAIL } from '../src/demo/demo-data';
import { runDemoSeed } from '../src/demo/demo-seed';
import { CARD_TERMINAL, type CardTerminal } from '../src/pos/card-terminal';
import { as, createTestApp } from './helpers';

/**
 * Deneme sunucusunun ayarlarıyla kurulum: dış bağlantı kapalı, bağlı kart cihazı yok
 * (`demo-seed.e2e-spec.ts` geliştirme varsayılanıyla, taklit cihazla kurar).
 */
describe('Demo verisi: deneme kurulumu', () => {
  const settings = { CARD_TERMINAL_DRIVER: 'none', APP_ENVIRONMENT: 'demo', UPLOAD_DIR: mkdtempSync(join(tmpdir(), 'demo-gorsel-')) };
  const previous = Object.fromEntries(Object.keys(settings).map((k) => [k, process.env[k]]));
  const passwords = { owner: 'mavi kapı 4412', staff: 'sarı pencere 87' };
  let app: INestApplication;
  let db: PrismaService;
  let api: ReturnType<typeof as>;
  let accountId = '';
  let businessId = '';

  beforeAll(async () => {
    Object.assign(process.env, settings);
    installDemoEgressGuard();
    app = await createTestApp();
    await app.listen(0, '127.0.0.1');
    db = app.get(PrismaService);
  }, 120_000);

  afterAll(async () => {
    await app?.close();
    removeDemoEgressGuard();
    for (const [k, v] of Object.entries(previous)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    rmSync(settings.UPLOAD_DIR, { recursive: true, force: true });
  });

  it('bağlı kart cihazı yokken kurulum biter; kart ödemeleri ayrı cihazda alınmış olarak yazılır', async () => {
    expect(app.get<CardTerminal>(CARD_TERMINAL).driver).toBe('none');
    const baseUrl = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
    const res = await runDemoSeed({ baseUrl, db, days: 3, scale: 0.05, passwords });
    expect(res.created).toBe(true);
    accountId = res.accountId;
    const login = await as(app, '').post('/auth/login').send({ email: DEMO_OWNER_EMAIL, password: passwords.owner }).expect(200);
    api = as(app, login.body.accessToken, accountId);
    businessId = (await api.get('/me/branches?permission=POS_MANAGE').expect(200)).body[0].businessId;

    const cards = await db.run({ accountId }, (tx) => tx.posTicketPayment.findMany({ where: { kind: 'CARD' }, select: { status: true, amount: true, ticket: { select: { status: true } } } }));
    expect(cards.length).toBeGreaterThanOrEqual(4); // üç şubede kartla kapanan masa, bir de nakit ve kartla bölünen hesap
    for (const p of cards) expect(p).toMatchObject({ status: 'SUCCESS', ticket: { status: 'PAID' } });
  }, 600_000);
});

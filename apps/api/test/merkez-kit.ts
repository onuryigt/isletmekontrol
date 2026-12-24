/** Merkez görevi, denetim itirazı, anket ve eğitim testlerinin ortak kurulumu: iki şubeli hesap ve davetli kişiler. */
import type { INestApplication } from '@nestjs/common';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from 'pg';
import request from 'supertest';

import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';

export interface Kisi {
  token: string;
  membershipId: string;
}

export interface MerkezKit {
  app: INestApplication;
  db: Client;
  A: SignedUp;
  B: SignedUp;
  /** A hesabının ikinci şubesi. */
  sube2: string;
  api: (p: { token: string }, account?: SignedUp) => ReturnType<typeof as>;
  davet: (rol: string, ad: string, units: object[]) => Promise<Kisi>;
  /** Kişinin verilen türdeki bildirim başlıkları. */
  bildirimler: (p: Kisi | SignedUp, kind: string) => Promise<string[]>;
  /** Hesabın denetim izindeki kayıtları. */
  izler: (action: string) => Promise<{ entityId: string; meta: any }[]>;
  kapat: () => Promise<void>;
}

export async function merkezKit(ad: string): Promise<MerkezKit> {
  const uploadDir = mkdtempSync(join(tmpdir(), 'merkez-kit-'));
  process.env.UPLOAD_DIR = uploadDir;
  const app = await createTestApp();
  const db = new Client({ connectionString: testEnv().ownerUrl });
  await db.connect();
  const A = await signup(app, ad);
  const B = await signup(app, `${ad} Komşu`);
  const api = (p: { token: string }, account = A) => as(app, p.token, account.accountId);
  const sube2 = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id as string;
  const roller = (await api(A).get('/roles').expect(200)).body as { id: string; name: string }[];
  return {
    app,
    db,
    A,
    B,
    sube2,
    api,
    async davet(rol, fullName, units) {
      const roleId = roller.find((r) => r.name === rol)!.id;
      const inv = await api(A).post('/invitations').send({ email: uniqueEmail('merkez'), roleId, units }).expect(201);
      const acc = await request(app.getHttpServer())
        .post('/invitations/accept')
        .send({ token: inv.body.token, fullName, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
        .expect(200);
      return { token: acc.body.accessToken, membershipId: acc.body.membershipId };
    },
    async bildirimler(p, kind) {
      const items = (await api(p).get('/notifications?limit=100').expect(200)).body.items as { kind: string; title: string }[];
      return items.filter((n) => n.kind === kind).map((n) => n.title);
    },
    async izler(action) {
      return (await db.query(`SELECT entity_id AS "entityId", meta FROM audit_logs WHERE account_id = $1 AND action = $2 ORDER BY created_at`, [A.accountId, action])).rows;
    },
    async kapat() {
      await db.end();
      await app.close();
      delete process.env.UPLOAD_DIR;
      rmSync(uploadDir, { recursive: true, force: true });
    },
  };
}

/** Dosyaya soru testlerinin ortak kurulumu: örnek dosyalar, denetim ve çalıştırma istekleri. */
import type { INestApplication } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { Client } from 'pg';
import PDFDocument from 'pdfkit';
import sharp from 'sharp';
import request from 'supertest';

import { as, createTestApp, signup, type SignedUp, testEnv, uniqueEmail } from './helpers';

export type Who = { token: string; accountId: string };

/** Uygulamayı verilen yapay zekâ ortam değişkenleriyle açar; ortamı geri koyar. */
export async function appWithAi(env: Record<string, string>, opts: Parameters<typeof createTestApp>[0] = {}): Promise<INestApplication> {
  const prev = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]]));
  Object.assign(process.env, env);
  try {
    return await createTestApp(opts);
  } finally {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

export const photo = (width = 400, height = 300) => sharp({ create: { width, height, channels: 3, background: '#c0a080' } }).jpeg().toBuffer();

export function pdf(pages: number, text = 'Kira sözleşmesi'): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ autoFirstPage: false });
    const parts: Buffer[] = [];
    doc.on('data', (d: Buffer) => parts.push(d));
    doc.on('end', () => resolve(Buffer.concat(parts)));
    doc.on('error', reject);
    for (let i = 0; i < pages; i++) doc.addPage().text(`${text} ${i + 1}`);
    doc.end();
  });
}

export const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');

export interface Ask {
  file: Buffer;
  text: string;
  mimeType?: string;
  conversationId?: string;
  model?: string;
}

export function kit(app: INestApplication) {
  const api = (who: Who) => as(app, who.token, who.accountId);
  const quote = (who: Who, a: Ask) =>
    api(who).post('/ai/file-questions').send({
      sha256: sha(a.file), size: a.file.length, mimeType: a.mimeType ?? 'image/jpeg', text: a.text,
      ...(a.conversationId ? { conversationId: a.conversationId } : {}), ...(a.model ? { model: a.model } : {}),
    });
  const run = (who: Who, id: string, a: Ask, credits: number | string, extra: Record<string, string> = {}) => {
    let r = api(who).post(`/ai/file-questions/${id}/run`).field('text', a.text).field('approvedCredits', String(credits));
    if (a.conversationId) r = r.field('conversationId', a.conversationId);
    for (const [k, v] of Object.entries(extra)) r = r.field(k, v);
    return r.attach('file', a.file, 'yuklenen-gizli-ad.bin');
  };
  const status = (who: Who, id: string) => api(who).get(`/ai/file-questions/${id}`);
  /** Denetimi yapar ve onaylanan tutarla hemen çalıştırır. */
  const approve = async (who: Who, a: Ask, extra: Record<string, string> = {}) => {
    const q = (await quote(who, a).expect(200)).body;
    return { q, res: await run(who, q.approvalId, a, q.maxCredits, extra) };
  };
  const wallet = async (who: Who) => (await api(who).get('/ai').expect(200)).body as { balance: any; me: any; fileQuestion: any };
  return { api, quote, run, status, approve, wallet };
}

export async function openDb(): Promise<Client> {
  const db = new Client({ connectionString: testEnv().ownerUrl });
  await db.connect();
  return db;
}

/** Yapay zekâ modülü açık yeni hesap ve sahibinin üyelik kimliği. */
export async function aiAccount(app: INestApplication, db: Client, name: string): Promise<SignedUp & { membershipId: string }> {
  const who = await signup(app, name);
  await as(app, who.token, who.accountId).put('/modules/AI').send({ enabled: true }).expect(200);
  const m = await db.query('SELECT id FROM memberships WHERE account_id = $1 AND user_id = $2', [who.accountId, who.userId]);
  return { ...who, membershipId: m.rows[0].id };
}

export async function member(app: INestApplication, owner: SignedUp, roleName: string): Promise<Who & { membershipId: string }> {
  const api = as(app, owner.token, owner.accountId);
  const role = (await api.get('/roles').expect(200)).body.find((r: { name: string }) => r.name === roleName);
  const inv = await api.post('/invitations').send({ email: uniqueEmail('belge'), roleId: role.id, units: [{ branchId: owner.branchId }] }).expect(201);
  const acc = await request(app.getHttpServer())
    .post('/invitations/accept')
    .send({ token: inv.body.token, fullName: 'Ekip Kişisi', password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
    .expect(200);
  return { token: acc.body.accessToken, accountId: owner.accountId, membershipId: acc.body.membershipId };
}

/** Hesabın kullanılabilir kredisini tam bu sayıya getirir (düzeltme hareketiyle). */
export async function setBalance(db: Client, k: ReturnType<typeof kit>, who: Who, credits: number) {
  const b = (await k.wallet(who)).balance;
  await db.query(
    `INSERT INTO ai_credit_entries (id, account_id, kind, amount, period, note) VALUES (gen_random_uuid(), $1, 'ADJUSTMENT', $2, $3, 'test')`,
    [who.accountId, credits - b.balance, b.period],
  );
}

export const usageRows = async (db: Client, who: Who) =>
  (await db.query(`SELECT amount, period, feature, model, conversation_id, unique_key, membership_id FROM ai_credit_entries WHERE account_id = $1 AND kind = 'USAGE' ORDER BY created_at`, [who.accountId])).rows;

export const holdRow = async (db: Client, id: string) =>
  (await db.query('SELECT state, credits, charged, period, request_hash, finished_at FROM ai_call_holds WHERE id = $1', [id])).rows[0];

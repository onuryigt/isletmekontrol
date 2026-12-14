/**
 * POS-6 mutfak e2e yardımcıları: hesap, POS modülü, personel (PIN), menü,
 * salon, satış terminali, KDS terminali (rolü "Mutfak ekranı"), istasyon ve
 * yazıcı kurulumu; genel SSE istemcisi.
 */
import { INestApplication } from '@nestjs/common';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';

import { createTestApp, signup, SignedUp, testEnv } from './helpers';
import { Person, posKit } from './pos-helpers';

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface SseEvent {
  event: string;
  data: any;
}
export interface SseStream {
  status: number;
  body: string;
  events: SseEvent[];
  waitFor(pred: (e: SseEvent) => boolean, ms?: number): Promise<SseEvent>;
  close(): void;
}

/** SSE akışı (gerçek HTTP bağlantısı). */
export function openSse(port: number, path: string, headers: Record<string, string> = {}): Promise<SseStream> {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port, path, headers: { Accept: 'text/event-stream', ...headers }, agent: false }, (res) => {
      const waiters: { pred: (e: SseEvent) => boolean; resolve: (e: SseEvent) => void }[] = [];
      let buf = '';
      const s: SseStream = {
        status: res.statusCode ?? 0,
        body: '',
        events: [],
        waitFor(pred, ms = 3_000) {
          const hit = s.events.find(pred);
          if (hit) return Promise.resolve(hit);
          return new Promise((ok, fail) => {
            const w = { pred, resolve: (e: SseEvent) => (clearTimeout(timer), ok(e)) };
            const timer = setTimeout(() => {
              waiters.splice(waiters.indexOf(w), 1);
              fail(new Error(`Olay ${ms} ms içinde gelmedi; gelenler: ${JSON.stringify(s.events.map((e) => e.event))}`));
            }, ms);
            waiters.push(w);
          });
        },
        close() {
          req.destroy();
        },
      };
      res.setEncoding('utf8');
      res.on('data', (chunk: string) => {
        if (s.status !== 200) {
          s.body += chunk;
          return;
        }
        buf += chunk;
        let i: number;
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const block = buf.slice(0, i);
          buf = buf.slice(i + 2);
          const e: Partial<SseEvent> = {};
          for (const line of block.split('\n')) {
            const at = line.indexOf(':');
            if (at <= 0) continue;
            const k = line.slice(0, at);
            const v = line.slice(at + 1).replace(/^ /, '');
            if (k === 'event') e.event = v;
            else if (k === 'data') e.data = JSON.parse(v);
          }
          if (!e.event) continue;
          s.events.push(e as SseEvent);
          for (const w of [...waiters]) if (w.pred(e as SseEvent)) (waiters.splice(waiters.indexOf(w), 1), w.resolve(e as SseEvent));
        }
      });
      res.on('error', () => undefined);
      if (s.status !== 200) res.on('end', () => resolve(s));
      else resolve(s);
    });
    req.on('error', (err) => ((err as NodeJS.ErrnoException).code === 'ECONNRESET' ? undefined : reject(err)));
  });
}

/** Koşul sağlanana dek yoklar. */
export async function until<T>(fn: () => Promise<T>, pred: (v: T) => boolean, ms = 3_000, every = 50): Promise<T> {
  const end = Date.now() + ms;
  let last = await fn();
  while (!pred(last)) {
    if (Date.now() > end) throw new Error(`Koşul ${ms} ms içinde sağlanmadı; son değer: ${JSON.stringify(last)}`);
    await sleep(every);
    last = await fn();
  }
  return last;
}

/** Uygulama (SSE için gerçek port), sahip veritabanı istemcisi. */
export async function kitchenApp() {
  const app = await createTestApp();
  await app.listen(0, '127.0.0.1');
  const port = (app.getHttpServer().address() as AddressInfo).port;
  const db = new Client({ connectionString: testEnv().ownerUrl });
  await db.connect();
  return { app, port, db };
}

/**
 * Şube kurulumu: POS modülü, garson (Personel) ve müdür (PIN'li), salon
 * (M1..M8), satış terminali (Kasa), KDS terminali (profil rolü KDS).
 */
export async function kitchenSetup(app: INestApplication, name = 'Mutfaklı Lokanta') {
  let A!: SignedUp;
  const kit = posKit(() => app, () => A);
  A = await signup(app, name);
  const admin = () => kit.api(A);
  await admin().put('/modules/POS').send({ enabled: true }).expect(200);
  const waiter: Person = await kit.invite('Personel', [{ branchId: A.branchId }], 'Ali Garson');
  const manager: Person = await kit.invite('Şube Müdürü', [{ branchId: A.branchId }], 'Mine Müdür');
  await admin().put(`/pos/staff/${waiter.membershipId}/pin`).send({ pin: '1357' }).expect(200);
  await admin().put(`/pos/staff/${manager.membershipId}/pin`).send({ pin: '8642' }).expect(200);
  const area = (await admin().post('/pos/areas').send({ branchId: A.branchId, name: 'Salon' }).expect(201)).body;
  const tbl = (n: string, x: number) => ({ name: n, shape: 'RECT', x, y: 0, w: 1, h: 1, rotation: 0, seats: 4 });
  const saved = (await admin().put(`/pos/areas/${area.id}/layout`).send({ layoutVersion: 1, tables: Array.from({ length: 8 }, (_, i) => tbl(`M${i + 1}`, i)), fixtures: [] }).expect(200)).body;
  const tables: Record<string, string> = Object.fromEntries(saved.tables.map((t: any) => [t.name, t.id]));
  const till = await kit.pairedTerminal(A, A.branchId, 'Kasa');
  const kdsT = await kit.pairedTerminal(A, A.branchId, 'Mutfak ekranı');
  const profile = (await admin().post('/pos/terminal-profiles').send({ businessId: A.businessId, name: 'Mutfak', role: 'KDS' }).expect(201)).body;
  await admin().patch(`/pos/terminals/${kdsT.id}`).send({ profileId: profile.id }).expect(200);
  const sW = await kit.login(till.deviceToken, waiter.membershipId, '1357');
  const sM = await kit.login(till.deviceToken, manager.membershipId, '8642');
  const W = () => kit.terminal(till.deviceToken, sW);
  const M = () => kit.terminal(till.deviceToken, sM);
  const K = () => kit.terminal(kdsT.deviceToken);

  const category = async (n: string, parentId?: string) => (await admin().post('/pos/menu/categories').send({ businessId: A.businessId, name: n, ...(parentId ? { parentId } : {}) }).expect(201)).body.id as string;
  const item = async (body: Record<string, unknown>) => (await admin().post('/pos/menu/items').send({ businessId: A.businessId, taxRateBp: 1000, ...body }).expect(201)).body.id as string;
  const station = async (n: string, extra: Record<string, unknown> = {}) => (await admin().post('/pos/stations').send({ businessId: A.businessId, name: n, ...extra }).expect(201)).body.id as string;
  const printer = async (n: string, extra: Record<string, unknown> = {}) => {
    const res = await admin().post('/pos/printers').send({ branchId: A.branchId, name: n, connection: 'CLOUD', ...extra });
    if (res.status !== 201) throw new Error(`Yazıcı açılamadı ${res.status}: ${JSON.stringify(res.body)}`);
    return res.body.id as string;
  };
  const kds = async (n: string, stationId: string) => printer(n, { kind: 'KDS', connection: 'NONE', stationId });
  const printSettings = (values: Record<string, unknown>) => admin().put('/pos/print-settings').send({ businessId: A.businessId, values }).expect(200);

  /** Adisyon açar (masa adı ya da hızlı satış), ürünleri ekler; `save` ile oturumu kapatır (kayda geçer). */
  async function ticket(t: ReturnType<typeof kit.terminal>, items: (string | [string, number] | Record<string, unknown>)[], opts: { table?: string; save?: boolean; guestCount?: number } = {}) {
    let tk = (await t.post('/pos/tickets').send({ clientOpId: randomUUID(), ...(opts.table ? { tableId: tables[opts.table], guestCount: opts.guestCount ?? 2 } : {}) }).expect(200)).body.ticket;
    for (const it of items) {
      const body = typeof it === 'string' ? { menuItemId: it } : Array.isArray(it) ? { menuItemId: it[0], quantity: it[1] } : it;
      tk = (await kit.cmd(t, tk, { type: 'ADD_ITEM', ...body })).ticket;
    }
    if (opts.save !== false) tk = (await t.post(`/pos/tickets/${tk.id}/unlock`).expect(200)).body.ticket;
    return tk;
  }
  const relock = async (t: ReturnType<typeof kit.terminal>, id: string) => (await t.post(`/pos/tickets/${id}/lock`).send({}).expect(200)).body.ticket;

  return { A, kit, admin, waiter, manager, tables, till, kdsT, W, M, K, category, item, station, printer, kds, printSettings, ticket, relock, cmd: kit.cmd };
}

/** Bir adisyonun mutfak kalemleri (sahip bağlantısıyla). */
export async function kitchenItems(db: Client, ticketId: string) {
  return (
    await db.query(
      `SELECT i.id, i.name, i.quantity::float AS quantity, i.status, i.station_id, i.line_id, i.parent_line_id, i.course, i.change_note, i.order_id, i.version, s.name AS station
       FROM pos_kitchen_items i LEFT JOIN pos_stations s ON s.id = i.station_id WHERE i.ticket_id = $1 ORDER BY i.created_at, i.name`,
      [ticketId],
    )
  ).rows as { id: string; name: string; quantity: number; status: string; station_id: string | null; station: string | null; line_id: string; parent_line_id: string | null; course: number | null; change_note: string | null; order_id: string; version: number }[];
}

/** Bir adisyonun yazdırma işleri. */
export async function printJobs(db: Client, ticketId: string) {
  return (await db.query(`SELECT j.id, j.kind, j.printer_id, p.name AS printer, j.dedupe_key, j.content, j.status FROM pos_print_jobs j JOIN pos_printers p ON p.id = j.printer_id WHERE j.ticket_id = $1 ORDER BY j.created_at`, [ticketId])).rows as {
    id: string;
    kind: string;
    printer_id: string;
    printer: string;
    dedupe_key: string;
    content: string;
    status: string;
  }[];
}

/** Büyük punto metin ön izlemesinde harf aralarına boşluk koyar. */
export function slipWords(content: string) {
  return content.replace(/\s+/g, '').toLocaleUpperCase('tr-TR');
}

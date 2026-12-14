/**
 * POS-6 yazdırma e2e yardımcıları: şube kurulumu (POS modülü, personel, PIN,
 * terminal) ve sahte köprü (hello, SSE akışı, onay, komut yanıtı).
 */
import { INestApplication } from '@nestjs/common';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import request from 'supertest';

import { PosBridgeRegistry } from '../src/pos/printing/bridge-registry';
import { PosBridgeService } from '../src/pos/printing/bridge.service';
import { PosPrintQueueService } from '../src/pos/printing/print-queue.service';
import { createTestApp, signup, SignedUp } from './helpers';
import { Person, posKit } from './pos-helpers';

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface SseEvent {
  event: string;
  data: any;
}

export interface BridgeStream {
  status: number;
  events: SseEvent[];
  waitFor(pred: (e: SseEvent) => boolean, ms?: number): Promise<SseEvent>;
  close(): void;
}

export async function printApp() {
  const app = await createTestApp();
  await app.listen(0, '127.0.0.1');
  const port = (app.getHttpServer().address() as AddressInfo).port;
  return {
    app,
    port,
    queue: app.get(PosPrintQueueService),
    registry: app.get(PosBridgeRegistry),
    bridgeService: app.get(PosBridgeService),
  };
}

/** Hesap + POS modülü + kasiyer (Personel) + sorumlu (çekmece yetkili) + kasa terminali + köprü terminali. */
export async function printSetup(app: INestApplication, name = 'Yazıcı Kafe') {
  let A!: SignedUp;
  const kit = posKit(
    () => app,
    () => A,
  );
  A = await signup(app, name);
  await kit.api(A).put('/modules/POS').send({ enabled: true }).expect(200);
  const cashier: Person = await kit.invite('Personel', [{ branchId: A.branchId }], 'Ayşe Kasiyer');
  const lead: Person = await kit.invite('Vardiya Sorumlusu', [{ branchId: A.branchId }], 'Selin Sorumlu');
  await kit.api(A).put(`/pos/staff/${cashier.membershipId}/pin`).send({ pin: '1357' }).expect(200);
  await kit.api(A).put(`/pos/staff/${lead.membershipId}/pin`).send({ pin: '9753' }).expect(200);
  const till = await kit.pairedTerminal(A, A.branchId, 'Kasa 1');
  const bridgeT = await kit.pairedTerminal(A, A.branchId, 'Köprü');
  const sCashier = await kit.login(till.deviceToken, cashier.membershipId, '1357');
  const sLead = await kit.login(till.deviceToken, lead.membershipId, '9753');
  return {
    A,
    kit,
    till,
    bridgeT,
    cashier,
    lead,
    /** Kasiyer oturumuyla kasa terminali. */
    T: () => kit.terminal(till.deviceToken, sCashier),
    /** Sorumlu oturumuyla kasa terminali (POS_CASH_DRAWER var). */
    L: () => kit.terminal(till.deviceToken, sLead),
    /** Köprü (yalnız cihaz anahtarı). */
    B: () => kit.terminal(bridgeT.deviceToken),
    admin: () => kit.api(A),
  };
}

export async function createPrinter(api: { post: (u: string) => request.Test }, body: Record<string, unknown>) {
  const res = await api.post('/pos/printers').send(body);
  if (res.status !== 201) throw new Error(`Yazıcı açılamadı ${res.status}: ${JSON.stringify(res.body)}`);
  return res.body as { id: string; name: string };
}

/** Köprünün canlı akışı (gerçek HTTP bağlantısı). */
export function openBridgeStream(port: number, deviceToken: string): Promise<BridgeStream> {
  return new Promise((resolve, reject) => {
    const req = http.get(
      {
        host: '127.0.0.1',
        port,
        path: '/pos/bridge/stream',
        headers: {
          Authorization: `Bearer ${deviceToken}`,
          Accept: 'text/event-stream',
        },
        agent: false,
      },
      (res) => {
        const waiters: {
          pred: (e: SseEvent) => boolean;
          resolve: (e: SseEvent) => void;
        }[] = [];
        let buf = '';
        const s: BridgeStream = {
          status: res.statusCode ?? 0,
          events: [],
          waitFor(pred, ms = 3_000) {
            const hit = s.events.find(pred);
            if (hit) return Promise.resolve(hit);
            return new Promise((ok, fail) => {
              const w = {
                pred,
                resolve: (e: SseEvent) => (clearTimeout(timer), ok(e)),
              };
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
      },
    );
    req.on('error', (err) => ((err as NodeJS.ErrnoException).code === 'ECONNRESET' ? undefined : reject(err)));
  });
}

/** Koşul sağlanana dek yoklar (ms içinde). */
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

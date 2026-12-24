/** Kişinin canlı akışını (`GET /notifications/stream`) gerçek HTTP bağlantısıyla açar. */
import type { INestApplication } from '@nestjs/common';
import http from 'node:http';
import type { AddressInfo } from 'node:net';

export interface LiveEvent {
  event: string;
  data: any;
}

export interface LiveStream {
  status: number;
  body: string;
  events: LiveEvent[];
  /** Son okumadan beri gelen konular (`changed`). */
  topics(): string[];
  count(event: string): number;
  waitFor(what: string | ((s: LiveStream) => boolean), ms?: number): Promise<void>;
  reset(): void;
  close(): void;
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Gelmemesi gereken olay için beklenen süre: iki yazma aralığından uzun. */
export const QUIET_MS = 2_300;

export async function openLive(app: INestApplication, person?: { token: string }, accountId?: string): Promise<LiveStream> {
  if (!app.getHttpServer().listening) await app.listen(0, '127.0.0.1');
  const port = (app.getHttpServer().address() as AddressInfo).port;
  const headers: Record<string, string> = { Accept: 'text/event-stream' };
  if (person) headers.Authorization = `Bearer ${person.token}`;
  if (accountId) headers['X-Account-Id'] = accountId;
  return new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port, path: '/notifications/stream', headers, agent: false }, (res) => {
      let buf = '';
      const s: LiveStream = {
        status: res.statusCode ?? 0,
        body: '',
        events: [],
        topics: () => [...new Set(s.events.filter((e) => e.event === 'changed').flatMap((e) => e.data.topics as string[]))].sort(),
        count: (event) => s.events.filter((e) => e.event === event).length,
        async waitFor(what, ms = 5_000) {
          const ok = typeof what === 'string' ? () => s.count(what) > 0 : () => what(s);
          for (const end = Date.now() + ms; !ok(); await sleep(20)) {
            if (Date.now() > end) throw new Error(`Olay ${ms} ms içinde gelmedi; gelenler: ${JSON.stringify(s.events)}`);
          }
        },
        reset() {
          s.events.length = 0;
          s.body = '';
        },
        close: () => void req.destroy(),
      };
      res.setEncoding('utf8');
      res.on('data', (chunk: string) => {
        s.body += chunk;
        buf += chunk;
        for (let i = buf.indexOf('\n\n'); i >= 0; i = buf.indexOf('\n\n')) {
          const lines = buf.slice(0, i).split('\n');
          buf = buf.slice(i + 2);
          const event = lines.find((l) => l.startsWith('event: '))?.slice(7);
          const data = lines.find((l) => l.startsWith('data: '))?.slice(6);
          if (event) s.events.push({ event, data: data ? JSON.parse(data) : null });
        }
      });
      res.on('error', () => undefined);
      if (s.status !== 200) res.on('end', () => resolve(s));
      else resolve(s);
    });
    req.on('error', (err) => ((err as NodeJS.ErrnoException).code === 'ECONNRESET' ? undefined : reject(err)));
  });
}

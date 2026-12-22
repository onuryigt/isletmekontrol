/**
 * Aynı anda gelen istekleri belli bir sırayla karşılaştırır: dışarıdan bir
 * bağlantı satırı kilitler, istekler okuyup bu kilitte bekler, sonra kilit
 * bırakılır. Böylece "ikisi de eski durumu okudu" anı her seferinde oluşur.
 */
import { Client } from 'pg';
import type request from 'supertest';

export interface Answer {
  status: number;
  body: any;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function raceKit(db: () => Client, holder: () => Client) {
  const waiting = async () =>
    Number((await db().query(`SELECT count(*) AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`)).rows[0].n);

  /** `lock` bekletilirken istekleri sırayla başlatır; hepsi beklemeye geçince kilidi bırakır. */
  async function race(lock: { sql: string; params: unknown[] }, ...requests: (() => request.Test)[]): Promise<Answer[]> {
    await holder().query('BEGIN');
    const running: Promise<Answer>[] = [];
    try {
      await holder().query(lock.sql, lock.params);
      for (const [i, start] of requests.entries()) {
        running.push(start().then((r) => ({ status: r.status, body: r.body })));
        for (let n = 0; n < 60 && (await waiting()) < i + 1; n++) await sleep(20);
      }
    } finally {
      await holder().query('COMMIT');
    }
    return Promise.all(running);
  }

  const row = (table: string, ...ids: string[]) => ({ sql: `SELECT 1 FROM ${table} WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE`, params: [ids] });

  return { race, row };
}

export const codes = (r: Answer[]) => r.map((x) => x.status);

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';

import { QUEUE_KEY, RESULT_KEY, TILL_KEY, type TillJob, type TillResult, printOnTill, tillAlive } from './tillPrint';

/*
 * Kasa uygulamasının sayfada çalıştırdığı betiğin kendisi (LocalPrints.cs içindeki PageFunction)
 * bu dosyanın öbür ucuyla birlikte sınanır; C# testleri betiği çalıştıramaz.
 */
const cs = readFileSync(join(__dirname, '../../../../../windows-branch/LocalPrints.cs'), 'utf8');
const body = /const string PageFunction =([\s\S]*?");\r?\n/.exec(cs)![1];
const script = [...body.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((m) => JSON.parse(`"${m[1]}"`) as string).join('');

type Turn = (write: Record<string, Partial<TillResult>>, paired: boolean, take: boolean) => { saved?: boolean; jobs?: TillJob[] };

let now: number;
let full: boolean;
let data: Map<string, string>;
let turn: Turn;
const store = {
  getItem: (k: string) => data.get(k) ?? null,
  setItem: (k: string, v: string) => {
    if (full) throw new Error('QuotaExceededError');
    data.set(k, v);
  },
};
const get = (k: string) => JSON.parse(data.get(k) ?? 'null') as unknown;
const job = (id: string): TillJob => ({
  id, kind: 'RECEIPT', copies: 1, at: now,
  printer: { id: 'p', name: 'Kasa', connection: 'USB', host: null, port: null, usbName: 'POS-80', columns: 42 },
});

beforeEach(() => {
  now = 1e12;
  full = false;
  data = new Map();
  turn = new Function('localStorage', 'Date', `return (${script});`)(store, { now: () => now }) as Turn;
});

describe('kasa uygulamasının tur betiği', () => {
  it('kuyruğu bir kez alır; eşleşmemiş ya da meşgul kasa almaz', () => {
    data.set(QUEUE_KEY, JSON.stringify([job('a')]));
    expect(turn({}, false, false)).toEqual({});
    expect(data.has(TILL_KEY)).toBe(false);
    expect(turn({}, true, false)).toEqual({});
    expect(tillAlive(store, now)).toBe(true);
    expect(get(QUEUE_KEY)).toHaveLength(1);
    expect(turn({}, true, true).jobs?.map((j) => j.id)).toEqual(['a']);
    expect(turn({}, true, true)).toEqual({});
  });

  it('kuyruk boşaltılamıyorsa iş alınmaz, taşınamayacak kadar büyük kuyruk yerinde kalır', () => {
    data.set(QUEUE_KEY, JSON.stringify([job('a')]));
    full = true;
    expect(turn({}, true, true)).toEqual({});
    full = false;
    const big = JSON.stringify(['a'.repeat(4_000_001)]);
    data.set(QUEUE_KEY, big);
    expect(turn({}, true, true)).toEqual({});
    expect(data.get(QUEUE_KEY)).toBe(big);
  });

  it('taşınamayacak kadar büyük kuyrukta bekleyeni kalmamış iş "basılmadı" yazılıp çıkarılır, yeni fişin yolu açılır', () => {
    const big = { ...job('eski'), at: now - 60_001, text: 'a'.repeat(4_000_001) } as TillJob;
    data.set(QUEUE_KEY, JSON.stringify([big, job('yeni')]));
    data.set(RESULT_KEY, JSON.stringify({ eski: { ok: false, waiting: true, at: now - 60_001 } }));
    expect(turn({}, true, false)).toEqual({});
    expect(get(QUEUE_KEY)).toHaveLength(2);
    expect(turn({}, true, true)).toEqual({});
    expect(get(QUEUE_KEY)).toEqual([job('yeni')]);
    expect(get(RESULT_KEY)).toEqual({ eski: { ok: false, code: 'TIMEOUT', error: 'Fiş zamanında alınamadı.', at: now } });
    expect(turn({}, true, true).jobs?.map((j) => j.id)).toEqual(['yeni']);
  });

  it('sonucu ancak gerçekten yazınca "yazıldı" der; öbür sonuçlara dokunmaz, bozuk kaydı yeniler', () => {
    full = true;
    expect(turn({ x: { ok: true } }, true, true)).toEqual({});
    full = false;
    data.set(RESULT_KEY, '{bozuk');
    expect(turn({ x: { ok: true } }, true, true)).toEqual({ saved: true });
    now += 1000;
    expect(turn({ y: { ok: false, code: 'OFFLINE' } }, true, true)).toEqual({ saved: true });
    expect(get(RESULT_KEY)).toEqual({ x: { ok: true, at: now - 1000 }, y: { ok: false, code: 'OFFLINE', at: now } });
    expect(turn({}, true, true)).toEqual({});
  });

  it('sayfa: alınan işin sonucunu okur, 46. saniyedeki reddi basılmadı bilir, sonucu gelmeyeni belirsiz sayar', async () => {
    turn({}, true, true);
    const taken: string[] = [];
    const sleep = async (ms: number) => {
      now += ms;
      if (now % 1000) return;
      const age = now - 1e12;
      const done: Record<string, Partial<TillResult>> =
        age === 14_000 ? { a: { ok: true } } : age === 46_000 ? { b: { ok: false, code: 'TIMEOUT' } } : {};
      taken.push(...(turn(done, true, !taken.length).jobs ?? []).map((j) => j.id));
    };
    const out = await printOnTill([job('a'), job('b'), job('c')], { store, now: () => now, sleep });
    expect(taken).toEqual(['a', 'b', 'c']);
    expect(out.a.ok).toBe(true);
    expect(out.b).toMatchObject({ ok: false, code: 'TIMEOUT' });
    expect(out.c).toMatchObject({ ok: false, code: 'DELIVERY_UNKNOWN' });
    expect(now - 1e12).toBe(60_000);
  });

  it('sayfa: meşgul kasanın almadığı işi 8 saniyede geri çeker; kasa onu sonra da alamaz', async () => {
    turn({}, true, true);
    const sleep = async (ms: number) => {
      now += ms;
      if (now % 1000 === 0) turn({}, true, false);
    };
    const out = await printOnTill([job('d')], { store, now: () => now, sleep });
    expect(out.d).toMatchObject({ ok: false, code: 'TIMEOUT' });
    expect(now - 1e12).toBe(8000);
    expect(turn({}, true, true)).toEqual({});
  });
});

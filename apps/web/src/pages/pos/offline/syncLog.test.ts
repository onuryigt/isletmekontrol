import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';

import { createPosDb, memoryDb, type PosDb } from './idb';
import { SyncLog, SYNC_LOG_LIMIT } from './syncLog';

/** Depo çağrılarını sayan sarmalayıcı. */
function counting(db: PosDb) {
  const calls = { getAll: 0, deleted: 0 };
  const wrapped: PosDb = Object.create(db);
  wrapped.getAll = (s) => {
    calls.getAll++;
    return db.getAll(s);
  };
  wrapped.delete = (s, key) => {
    calls.deleted += Array.isArray(key) ? key.length : 1;
    return db.delete(s, key);
  };
  return { db: wrapped, calls };
}

const texts = async (db: PosDb) => (await db.getAll<{ text: string }>('synclog')).map((e) => e.text);

describe('eşitleme günlüğü sınırı', () => {
  it.each([
    ['bellek', () => memoryDb()],
    ['IndexedDB', () => createPosDb(new IDBFactory())],
  ])('%s: sınır aşılınca günlüğün tamamı okunmadan en eskiler silinir; sıra korunur', async (_, make) => {
    const { db, calls } = counting(make());
    const log = new SyncLog(db);
    await log.ready;
    for (let i = 0; i < SYNC_LOG_LIMIT; i++) void log.add('sent', `#${i}`);
    await log.add('sent', 'dolu');
    const readsAtLimit = calls.getAll;
    for (let i = 0; i < 30; i++) void log.add('queued', `yeni ${i}`);
    await log.add('queued', 'son');

    expect(calls.getAll).toBe(readsAtLimit);
    expect(calls.deleted).toBe(32);
    expect(await db.count('synclog')).toBe(SYNC_LOG_LIMIT);
    const stored = await texts(db);
    expect(stored[0]).toBe('#32');
    expect(stored.slice(-2)).toEqual(['yeni 29', 'son']);
    expect(log.entries().map((e) => e.text)).toEqual(stored);
  });

  it('başka bir yazar (sekme) da eklediyse bir kez okuyup eşitlenir, en yeni 500 kalır', async () => {
    const shared = memoryDb();
    const { db, calls } = counting(shared);
    const a = new SyncLog(db);
    const b = new SyncLog(shared);
    await Promise.all([a.ready, b.ready]);
    for (let i = 0; i < SYNC_LOG_LIMIT - 5; i++) await a.add('sent', `a${i}`);
    for (let i = 0; i < 10; i++) await b.add('sent', `b${i}`);
    const reads = calls.getAll;
    await a.add('sent', 'a-son');
    expect(calls.getAll).toBe(reads + 1);
    expect(await shared.count('synclog')).toBe(SYNC_LOG_LIMIT);
    const stored = await texts(shared);
    expect(stored[0]).toBe('a6');
    expect(stored.at(-1)).toBe('a-son');
    // Eşitlendikten sonra yeniden okumaz.
    await a.add('sent', 'a-son2');
    expect(calls.getAll).toBe(reads + 1);
    expect((await texts(shared))[0]).toBe('a7');
  });

  it('günlük temizlenince yeni kayıtlar sınırdan sayılır', async () => {
    const { db, calls } = counting(memoryDb());
    const log = new SyncLog(db);
    await log.ready;
    for (let i = 0; i < 10; i++) await log.add('sent', `#${i}`);
    await log.clear();
    for (let i = 0; i < SYNC_LOG_LIMIT + 3; i++) void log.add('sent', `x${i}`);
    await log.add('sent', 'son');
    expect(calls.getAll).toBe(1); // yalnız açılış
    expect(await db.count('synclog')).toBe(SYNC_LOG_LIMIT);
    expect((await texts(db))[0]).toBe('x4');
  });
});

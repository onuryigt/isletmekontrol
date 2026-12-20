import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';

import { createPosDb, POS_DB_VERSION } from '../idb';
import { idbRelayLog } from './server';

/** Sürüm 1 veritabanını (bu dalın öncesindeki şema) elle kurar. */
function openV1(factory: IDBFactory, name: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = factory.open(name, 1);
    r.onupgradeneeded = () => {
      const db = r.result;
      db.createObjectStore('outbox', { keyPath: 'seq', autoIncrement: true });
      db.createObjectStore('snapshots');
      db.createObjectStore('pins');
      db.createObjectStore('meta');
      db.createObjectStore('synclog', { keyPath: 'id', autoIncrement: true });
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

const done = (tx: IDBTransaction) => new Promise<void>((res, rej) => {
  tx.oncomplete = () => res();
  tx.onerror = () => rej(tx.error);
});

describe('idb sürüm 2', () => {
  it('sürüm 1 verisi korunur, relaylog deposu eklenir', async () => {
    const factory = new IDBFactory();
    const v1 = await openV1(factory, 'ik-pos-test');
    const tx = v1.transaction(['outbox', 'meta', 'snapshots'], 'readwrite');
    tx.objectStore('outbox').put({ opId: 'op-eski', ticketId: 't1', kind: 'COMMAND' });
    tx.objectStore('meta').put(7, 'tempNumber:term-1');
    tx.objectStore('snapshots').put({ at: 1 }, 'floor');
    await done(tx);
    v1.close();

    const db = createPosDb(factory, 'ik-pos-test');
    await db.ready;
    expect(db.persistent).toBe(true);
    expect(POS_DB_VERSION).toBe(2);
    const outbox = await db.getAll<{ seq: number; opId: string }>('outbox');
    expect(outbox).toEqual([{ seq: 1, opId: 'op-eski', ticketId: 't1', kind: 'COMMAND' }]);
    expect(await db.get('meta', 'tempNumber:term-1')).toBe(7);
    expect(await db.get('snapshots', 'floor')).toEqual({ at: 1 });
    // Kendiliğinden artan anahtar kaldığı yerden sürer.
    expect(await db.put('outbox', { opId: 'op-yeni' })).toBe(2);

    const log = idbRelayLog(db);
    await log.put({ opId: 'op-1', fingerprint: 'f', terminalId: 'kasa-2', response: { v: 1, app: 't', opId: 'op-1', result: 'accepted', boot: 'b', stateVersion: 1 }, at: 100 });
    await log.put({ opId: 'op-2', fingerprint: 'f', terminalId: 'kasa-2', response: { v: 1, app: 't', opId: 'op-2', result: 'accepted', boot: 'b', stateVersion: 2 }, at: 900 });
    expect((await log.get('op-1'))?.response.stateVersion).toBe(1);
    expect(await log.prune(500)).toBe(1);
    expect(await log.get('op-1')).toBeUndefined();
    expect(await log.get('op-2')).toBeDefined();
    db.close();

    // Yeniden açılış: günlük kalıcı.
    const again = createPosDb(factory, 'ik-pos-test');
    expect((await idbRelayLog(again).get('op-2'))?.terminalId).toBe('kasa-2');
    again.close();
  });
});

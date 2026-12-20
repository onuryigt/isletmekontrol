import { describe, expect, it } from 'vitest';

import { clearHubInbox, drainHubInbox, HUB_KEYS, localStorageRelay, readRelayLink, readRelayState, type RelayQueueItem, writeHubReply, writeHubState } from './channel';
import type { CommandRequest } from './protocol';
import { HubState } from './server';
import { memStore, openEntry } from './testkit';

const request = (): CommandRequest => ({ v: 1, app: 't', requestId: 'r1', entry: openEntry() });

describe('ana kasa kanalı (ik.pos.hub.*)', () => {
  it('gelen kutusu: geçerli istekler alınır, bozuklar atılır, liste boşalır', () => {
    const s = memStore();
    s.setItem(HUB_KEYS.inbox, JSON.stringify([{ requestId: 'a', path: '/v1/komut', body: {}, at: 1 }, { yanlis: true }, null]));
    expect(drainHubInbox(s).map((x) => x.requestId)).toEqual(['a']);
    expect(s.getItem(HUB_KEYS.inbox)).toBeNull();
    s.setItem(HUB_KEYS.inbox, '{bozuk');
    expect(drainHubInbox(s)).toEqual([]);
    s.setItem(HUB_KEYS.inbox, JSON.stringify({ nesne: 1 }));
    expect(drainHubInbox(s)).toEqual([]);
    s.setItem(HUB_KEYS.inbox, '[]');
    clearHubInbox(s);
    expect(s.getItem(HUB_KEYS.inbox)).toBeNull();
  });

  it('yanıtlar: eskiler budanır; depo dolarsa yalnız yeni yanıtla yeniden denenir', () => {
    const s = memStore(400);
    expect(writeHubReply('eski', { status: 200, body: { x: 'a'.repeat(100) } }, 0, s)).toBe(true);
    expect(writeHubReply('r2', { status: 200, body: { x: 'b'.repeat(100) } }, 1000, s)).toBe(true);
    expect(Object.keys(JSON.parse(s.getItem(HUB_KEYS.outbox)!))).toEqual(['eski', 'r2']);
    expect(writeHubReply('r3', { status: 200, body: { x: 'c'.repeat(100) } }, 60_000, s)).toBe(true);
    expect(Object.keys(JSON.parse(s.getItem(HUB_KEYS.outbox)!))).toEqual(['r3']);
    // Kota dolu: önceki yanıtlar bırakılır.
    expect(writeHubReply('r4', { status: 200, body: { x: 'd'.repeat(300) } }, 60_001, s)).toBe(true);
    expect(Object.keys(JSON.parse(s.getItem(HUB_KEYS.outbox)!))).toEqual(['r4']);
    // Tek başına sığmayan yanıt: false (C# 503 döner, istemci yeniden dener).
    expect(writeHubReply('r5', { status: 200, body: { x: 'e'.repeat(500) } }, 60_002, s)).toBe(false);
    s.setItem(HUB_KEYS.outbox, 'bozuk');
    expect(writeHubReply('r6', { status: 200, body: {} }, 60_003, s)).toBe(true);
  });

  it('yayın kaydı yazılır; sığmazsa false', () => {
    const st = new HubState('b', 'hub-1');
    st.publish([{ id: 't', tableId: null, label: 'x', version: 0, lines: [], total: 0, lockedBy: null }]);
    const s = memStore();
    expect(writeHubState(st.record(), s)).toBe(true);
    expect(JSON.parse(s.getItem(HUB_KEYS.state)!)).toMatchObject({ boot: 'b', version: 1 });
    expect(writeHubState(st.record(), memStore(10))).toBe(false);
  });
});

describe('istemci kanalı (ik.pos.relay.*)', () => {
  /** Kabuk sahtesi: her beklemede kuyruğu okur ve senaryoya göre yanıtlar. */
  function shell(s: ReturnType<typeof memStore>, clock: { t: number }, mode: 'answer' | 'ignore' | 'pick_only' | 'garbage') {
    return async (ms: number) => {
      clock.t += ms;
      if (mode === 'ignore') return;
      const q = JSON.parse(s.getItem(HUB_KEYS.relayQueue) ?? '[]') as RelayQueueItem[];
      if (!q.length) return;
      s.setItem(HUB_KEYS.relayQueue, '[]');
      if (mode === 'pick_only') return;
      if (mode === 'garbage') {
        s.setItem(HUB_KEYS.relayResults, '{bozuk');
        return;
      }
      const r: Record<string, unknown> = {};
      for (const item of q) r[item.opId] = { kind: 'response', body: { ok: item.request.requestId }, latencyMs: 4, at: clock.t };
      s.setItem(HUB_KEYS.relayResults, JSON.stringify(r));
    };
  }

  it('kabuk alır ve yanıtlar: yanıt döner, sonuç temizlenir', async () => {
    const s = memStore();
    const clock = { t: 1000 };
    const t = localStorageRelay({ store: s, now: () => clock.t, sleep: shell(s, clock, 'answer') });
    const r = await t.send(request(), 5000);
    expect(r).toEqual({ kind: 'response', body: { ok: 'r1' }, latencyMs: 4 });
    expect(JSON.parse(s.getItem(HUB_KEYS.relayResults)!)).toEqual({});
  });

  it('kabuk 8 sn içinde almazsa kayıt geri çekilir (not_picked)', async () => {
    const s = memStore();
    const clock = { t: 1000 };
    const t = localStorageRelay({ store: s, now: () => clock.t, sleep: shell(s, clock, 'ignore') });
    expect(await t.send(request(), 5000)).toEqual({ kind: 'not_picked' });
    expect(JSON.parse(s.getItem(HUB_KEYS.relayQueue)!)).toEqual([]);
    expect(clock.t - 1000).toBeGreaterThanOrEqual(8000);
  });

  it('alındı ama sonuç yok ya da sonuç bozuk: timeout', async () => {
    for (const mode of ['pick_only', 'garbage'] as const) {
      const s = memStore();
      const clock = { t: 1000 };
      const t = localStorageRelay({ store: s, now: () => clock.t, sleep: shell(s, clock, mode) });
      expect(await t.send(request(), 5000)).toEqual({ kind: 'timeout' });
    }
  });

  it('kanal dolu: kayıt yazılamaz, gönderilmedi sayılır; bozuk kuyruk yok sayılır', async () => {
    const s = memStore(50);
    const t = localStorageRelay({ store: s, now: () => 0, sleep: async () => undefined });
    expect(await t.send(request(), 5000)).toEqual({ kind: 'not_picked' });
    const s2 = memStore();
    s2.setItem(HUB_KEYS.relayQueue, '{bozuk');
    const clock = { t: 0 };
    const t2 = localStorageRelay({ store: s2, now: () => clock.t, sleep: shell(s2, clock, 'answer') });
    expect((await t2.send(request(), 5000)).kind).toBe('response');
  });

  it('bağlantı ve yayın kayıtları güvenli okunur', () => {
    const s = memStore();
    expect(readRelayLink(s)).toBeNull();
    s.setItem(HUB_KEYS.relayLink, JSON.stringify({ at: 5, ok: true, latencyMs: 3, hubTerminalId: 'hub-1' }));
    expect(readRelayLink(s)).toMatchObject({ ok: true, hubTerminalId: 'hub-1' });
    s.setItem(HUB_KEYS.relayLink, JSON.stringify({ ok: 'evet' }));
    expect(readRelayLink(s)).toBeNull();
    s.setItem(HUB_KEYS.relayState, 'bozuk');
    expect(readRelayState(s)).toBeNull();
  });
});

import { describe, expect, it } from 'vitest';

import { memoryDb } from '../idb';
import { Outbox } from '../outbox';
import { HUB_KEYS } from './channel';
import { HubLink, type HubLinkDeps } from './link';
import { memStore, uuid } from './testkit';

/** İnterneti olan ikinci kasa. `atis`: kasa uygulaması bu turda sayfaya uğradı. */
function ikinciKasa() {
  const store = memStore();
  const clock = { t: Date.parse('2026-12-20T10:00:00Z') };
  const link = new HubLink({
    app: 'test', store, now: () => clock.t, terminalId: () => 'kasa-2',
    fetchAssignment: async () => ({ hub: { role: 'client', terminalId: 'hub-1', name: 'Kasa 1', epoch: 1, port: 1 } }),
    cloudReachable: () => true, outbox: new Outbox(memoryDb()), kick: () => undefined, newId: uuid,
  } as unknown as HubLinkDeps);
  const atis = () => {
    store.setItem('ik.pos.till', JSON.stringify({ at: clock.t }));
    store.setItem(HUB_KEYS.shell, JSON.stringify({ v: 1, role: 'client', listening: false, port: null, linked: true, code: null, message: null, at: clock.t }));
  };
  const tur = async (saniye: number, uygulama: boolean) => {
    for (let i = 0; i < saniye; i += 3) {
      clock.t += 3_000;
      if (uygulama) atis();
      await link.slow();
    }
  };
  return { link, atis, tur };
}

describe('kasa uygulamasının kalp atışı ve rol', () => {
  it('uygulama sayfadan sonra hazır olursa rol bir dakika içinde öğrenilir', async () => {
    const k = ikinciKasa();
    await k.link.refresh();
    await k.tur(60, true);
    expect(k.link.role).toBe('client');
  });

  it('kalp atışı 12 saniye durup sürerse rol geri gelir (yavaş yazıcı, uyuyan bilgisayar)', async () => {
    const k = ikinciKasa();
    k.atis();
    await k.link.refresh();
    expect(k.link.role).toBe('client');
    await k.tur(12, false);
    await k.tur(60, true);
    expect(k.link.role).toBe('client');
  });
});

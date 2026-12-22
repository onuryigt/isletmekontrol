/**
 * Bulut geçici olarak yanıt vermezken kayıtlı görev yetki vermez, yalnız korur:
 * daha önce ikinci kasa olan cihaz ana kasa doğrulanana kadar ödemeyi durdurur.
 * Tek kasa ise hiçbir kesintide durdurulmaz.
 */
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';

import { ApiError } from '../../../../api/client';
import { createPosDb, memoryDb } from '../idb';
import { Outbox } from '../outbox';
import { Snapshots } from '../snapshots';
import { HUB_KEYS } from './channel';
import { HubLink, type HubLinkDeps } from './link';
import type { HubInfo } from './link';
import { memStore, uuid } from './testkit';

const SAAT = 3600_000;
const SAHIP = JSON.stringify(['hesap-1', 'sube-1', 'kasa-2']);
const gorev = (over: Record<string, unknown> = {}) => ({ role: 'client', terminalId: 'hub-1', name: 'Kasa 1', epoch: 1, addresses: [], port: 0, ...over }) as unknown as HubInfo;
const HATA = {
  502: () => Promise.reject(new ApiError(502, 'Bad Gateway', 'BAD_GATEWAY')),
  503: () => Promise.reject(new ApiError(503, 'x', 'SERVICE_UNAVAILABLE')),
  504: () => Promise.reject(new ApiError(504, 'x', 'GATEWAY_TIMEOUT')),
  kesik: () => Promise.reject(new TypeError('Failed to fetch')),
} as const;
type Yanit = () => Promise<unknown>;
const cevap = (hub: unknown): Yanit => async () => ({ hub });

interface Kurulum { yanit: Yanit; kayit?: unknown; yas?: number; sahip?: string; kayitSahibi?: string; kabuk?: 'client' | 'off' | null }
async function kur(o: Kurulum) {
  const db = createPosDb(new IDBFactory());
  if (o.kayit !== undefined) {
    await db.put('snapshots', { value: o.kayit, savedAt: new Date(Date.now() - (o.yas ?? 0)).toISOString() }, `hubRole:${o.kayitSahibi ?? SAHIP}`);
  }
  const store = memStore();
  const d = { yanit: o.yanit, sahip: o.sahip ?? SAHIP };
  const rol = o.kabuk === undefined ? 'off' : o.kabuk; // `null`: kasa uygulaması kapalı
  if (rol) {
    store.setItem('ik.pos.till', JSON.stringify({ at: Date.now() }));
    store.setItem(HUB_KEYS.shell, JSON.stringify({ v: 1, role: rol, listening: false, port: null, linked: rol === 'client', code: null, message: null, at: Date.now() }));
  }
  const link = new HubLink({
    app: 'test', store, now: () => Date.now(), terminalId: () => 'kasa-2', roleOwner: () => d.sahip, snapshots: new Snapshots(db),
    fetchAssignment: () => d.yanit(), cloudReachable: () => true, outbox: new Outbox(memoryDb()), kick: () => undefined, newId: uuid,
  } as unknown as HubLinkDeps);
  return { link, d, db };
}
async function cihaz(o: Kurulum) {
  const c = await kur(o);
  await c.link.refresh();
  return c;
}
/** `queuePay`in ana kasa doğrulaması istediği durumlar. */
const korunur = (l: HubLink) => l.needsPaymentCheck || l.role === 'client';

describe('önceden ikinci kasa olan cihaz', () => {
  it.each(['502', '503', '504', 'kesik'] as const)('bulut %s verirken görev kaydından korunur', async (h) => {
    const { link } = await cihaz({ yanit: HATA[h], kayit: gorev() });
    expect(korunur(link)).toBe(true);
    expect(link.route).not.toBe('hub');
  });

  it.each<[string, { kayit: unknown; yas?: number }]>([
    ['25 saatlik', { kayit: gorev(), yas: 25 * SAAT }],
    ['30 günlük', { kayit: gorev(), yas: 720 * SAAT }],
    ['gelecekten (saat geri alınmış)', { kayit: gorev(), yas: -2 * SAAT }],
    ['ana kasası bozuk', { kayit: gorev({ terminalId: null }) }],
    ['dönemi bozuk', { kayit: gorev({ epoch: 'x' }) }],
    ['ana kasası kendisi görünen', { kayit: gorev({ terminalId: 'kasa-2' }) }],
  ])('%s kayıt görevi geri vermez ama ödemeyi doğrulamasız bırakmaz', async (_ad, o) => {
    const { link } = await cihaz({ yanit: HATA[502], ...o });
    expect(link.role).toBe('none');
    expect(link.needsPaymentCheck).toBe(true);
  });

  it('kaydı hiç yoksa kasa uygulamasının ikinci kasa işareti korur', async () => {
    const { link } = await cihaz({ yanit: HATA[503], kabuk: 'client' });
    expect(link.role).toBe('none');
    expect(link.needsPaymentCheck).toBe(true);
  });

  it('kasa uygulaması henüz açılmamışken de korunur', async () => {
    expect((await cihaz({ yanit: HATA[502], kayit: gorev(), kabuk: null })).link.needsPaymentCheck).toBe(true);
    expect((await cihaz({ yanit: HATA[502], kayit: gorev(), yas: 25 * SAAT, kabuk: null })).link.needsPaymentCheck).toBe(true);
  });

  it('bulut yanıtı askıda kaldıkça korunur', async () => {
    let cevapla!: (v: unknown) => void;
    const { link } = await kur({ yanit: () => new Promise((ok) => { cevapla = ok; }), kayit: gorev(), yas: 25 * SAAT });
    const sorgu = link.refresh();
    await new Promise((r) => setTimeout(r, 50));
    expect(link.needsPaymentCheck).toBe(true);
    cevapla({ hub: null });
    await sorgu;
    expect(link.needsPaymentCheck).toBe(false);
  });

  it('bulut iyi ve kötü arasında gidip gelirken koruma her kötü turda sürer', async () => {
    const { link, d } = await cihaz({ yanit: cevap(gorev()) });
    for (const h of ['502', '504', 'kesik', '503'] as const) {
      expect(korunur(link)).toBe(true);
      d.yanit = HATA[h];
      await link.refresh();
      expect(korunur(link)).toBe(true);
      d.yanit = cevap(gorev());
      await link.refresh();
    }
    expect(link.role).toBe('client');
  });

  it('sunucu ana kasanın kaldırıldığını söyleyince serbest kalır ve sonraki kesintide de serbesttir', async () => {
    const { link, d, db } = await cihaz({ yanit: HATA[502], kayit: gorev(), yas: 25 * SAAT });
    expect(korunur(link)).toBe(true);
    d.yanit = cevap(null);
    await link.refresh();
    expect(korunur(link)).toBe(false);
    expect(await new Snapshots(db).knownHubClient(SAHIP)).toBe(false);
    d.yanit = HATA[502];
    await link.refresh();
    expect(korunur(link)).toBe(false);
  });

  it('ana kasa değişince yeni ana kasa kaydedilir', async () => {
    const { link, d, db } = await cihaz({ yanit: cevap(gorev()) });
    d.yanit = cevap(gorev({ terminalId: 'hub-9', epoch: 2 }));
    await link.refresh();
    expect(link.role).toBe('client');
    expect(await new Snapshots(db).loadHubRole(SAHIP, 'kasa-2')).toMatchObject({ terminalId: 'hub-9', epoch: 2 });
  });
});

describe('hesap, şube ya da terminal değişince', () => {
  it.each([
    ['başka hesabın', ['hesap-2', 'sube-1', 'kasa-2']], ['başka şubenin', ['hesap-1', 'sube-2', 'kasa-2']], ['başka terminalin', ['hesap-1', 'sube-1', 'kasa-3']],
  ])('%s görev kaydı bu kasaya taşınmaz', async (_ad, kimlik) => {
    const { link } = await cihaz({ yanit: HATA[502], kayit: gorev(), kayitSahibi: JSON.stringify(kimlik) });
    expect(link.role).toBe('none');
    expect(korunur(link)).toBe(false);
  });

  it('çalışırken sahip değişirse eski görev düşer, eski sahibe dönünce koruma geri gelir', async () => {
    const { link, d } = await cihaz({ yanit: cevap(gorev()) });
    expect(link.role).toBe('client');
    d.yanit = HATA[502];
    d.sahip = JSON.stringify(['hesap-1', 'sube-2', 'kasa-2']);
    await link.refresh();
    expect(korunur(link)).toBe(false);
    d.sahip = SAHIP;
    await link.refresh();
    expect(korunur(link)).toBe(true);
  });
});

it.each(['502', '503', '504', 'kesik'] as const)('tek kasa bulut %s verirken, kaydı olsun olmasın ödemede durdurulmaz', async (h) => {
  for (const o of [{}, { kayit: null }, { kayit: 'bozuk' }, { kabuk: null }]) {
    const { link } = await cihaz({ yanit: HATA[h], ...o });
    expect(korunur(link)).toBe(false);
  }
});

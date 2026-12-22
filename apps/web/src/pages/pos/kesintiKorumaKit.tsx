/**
 * Kesinti koruması testlerinin ortak parçaları (docs/sozlesme/kesinti-islemleri.md, 2. adım):
 * kişiye göre işlem ayarı ve oturum veren sunucu, kasa uygulamasının (yazıcı) yerini
 * tutan taklit ve cihazdaki bütün depolarda düz PIN araması.
 */
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect } from 'vitest';

import type { SalePackage } from '../../lib/pos';
import type { TerminalOps } from '../../lib/posTicketOps';
import { defaultBlocks } from '../../lib/printRender/receipt-blocks';
import { createPosDb } from './offline/idb';
import { type PrintKit, saveKit } from './offline/localPrint';
import type { OutboxEntry } from './offline/outbox';
import { QUEUE_KEY, RESULT_KEY, TILL_KEY, type TillJob } from './offline/tillPrint';
import { home, type Json, offlineServer, pkg, renderPos } from './offlineTestKit';

/** Altı hane: zaman damgası ve kimliklerde rastlantıyla geçmez. */
export const PIN: Record<string, string> = { 'm-ayse': '739164', 'm-ali': '528037' };

const LATTE = '0a000000-0000-4000-8000-000000000003';
const PEYNIR = '0a000000-0000-4000-8000-000000000004';
const SUT = '0c000000-0000-4000-8000-000000000001';
/** Hazır pakete ek olarak seçenekli (Latte) ve tartılan (Peynir) ürün. */
export const genisPaket: SalePackage = {
  ...pkg,
  version: 'v2',
  items: [
    ...pkg.items,
    { ...pkg.items[0], id: LATTE, name: 'Latte', price: 9000, sortOrder: 2, groupIds: [SUT] },
    { ...pkg.items[0], id: PEYNIR, name: 'Peynir', price: 40000, sortOrder: 3, saleUnit: 'KG' },
  ],
  optionGroups: [{ id: SUT, name: 'Süt', prompt: null, kind: 'OPTION', minSelect: 1, maxSelect: 1, allowRepeat: false, options: [{ id: 'sut-tam', name: 'Tam yağlı', priceDelta: 0, isDefault: true }, { id: 'sut-yulaf', name: 'Yulaf', priceDelta: 0, isDefault: false }] }],
} as SalePackage;

export const opsOf = (over: Partial<Omit<TerminalOps, 'can'>> & { can?: Partial<TerminalOps['can']> } = {}): TerminalOps => ({
  reasons: { VOID: [{ name: 'Müşteri vazgeçti', needsNote: false }], WASTE: [{ name: 'Yere düştü', needsNote: false }], TREAT: [{ name: 'Sadık müşteri', needsNote: false }], CANCEL: [{ name: 'Müşteri ayrıldı', needsNote: false }], DISCOUNT: [{ name: 'Sadık müşteri', needsNote: false }], PRICE: [{ name: 'Fiyat hatalı', needsNote: false }] },
  discounts: [],
  policy: { serviceChargeType: 'NONE', serviceChargeValue: 0, serviceChargeAuto: false, serviceChargeOrderTypes: [], allowedDiscountRates: [], onlyDefinedDiscounts: false },
  rules: [],
  limit: null,
  mergeUndoMinutes: 30,
  local: {},
  ...over,
  can: { treat: true, void: true, waste: true, discount: true, priceOverride: true, moveTable: true, mergeTable: true, moveLines: true, approve: false, cancelTicket: true, ...over.can },
} as TerminalOps);

export interface Istek { method: string; path: string; body?: Json; kisi: string | null; kesikken: boolean }

/** `offlineServer` + kişi başına PIN, oturum ve işlem ayarı. `ops[kişi]` yoksa o kişinin ayar isteği yolda düşer. */
export function korumaSunucusu(ops: Record<string, TerminalOps> = {}) {
  const srv = offlineServer({ replay: true });
  const asil = srv.fetchImpl;
  /** Cihazdan çıkan her istek; ağ kesikken denenenler de. */
  const istekler: Istek[] = [];
  /** Verilirse kişinin ayar yanıtı bu söz tutulana kadar yolda bekler. */
  const geciken: Record<string, Promise<void> | undefined> = {};
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input), 'http://test.local').pathname.replace(/^\/api/, '');
    const method = (init?.method ?? 'GET').toUpperCase();
    const body = init?.body ? (JSON.parse(String(init.body)) as Json) : undefined;
    const kisi = new Headers(init?.headers).get('X-Pos-Session')?.replace(/^pss_/, '') ?? null;
    istekler.push({ method, path, body, kisi, kesikken: srv.net.down });
    if (srv.net.down) throw new TypeError('Failed to fetch');
    if (path === '/pos/menu/terminal') return json(200, genisPaket);
    if (path === '/pos/print/kit') return json(200, yazdirmaPaketi);
    if (path === '/pos/terminal/ops') {
      const kim = kisi === 'ayse' ? 'm-ayse' : (kisi ?? '');
      const o = ops[kim];
      await geciken[kim];
      if (!o) throw new TypeError('Failed to fetch');
      return json(200, o);
    }
    if (method === 'POST' && path === '/pos/session') {
      const staff = home.staff.find((s) => s.membershipId === body!.membershipId)!;
      if (body!.pin !== PIN[staff.membershipId]) return json(401, { statusCode: 401, code: 'POS_PIN_INVALID', attemptsLeft: 4, message: 'PIN hatalı. 4 deneme hakkınız kaldı.' });
      return json(200, { sessionToken: `pss_${staff.membershipId}`, expiresAt: new Date(Date.now() + 8 * 3600_000).toISOString(), staff: { membershipId: staff.membershipId, name: staff.name, initials: staff.initials } });
    }
    return asil(input, init);
  }) as typeof fetch;
  return Object.assign(srv, { fetchImpl, istekler, ops, geciken });
}
export type KorumaSunucusu = ReturnType<typeof korumaSunucusu>;

export const ac = (srv: KorumaSunucusu, factory: IDBFactory, signedIn = false) => renderPos(srv, { factory, signedIn });

// ---- Personel ----

export async function gir(ad: 'Ayşe Yılmaz' | 'Ali Demir') {
  await userEvent.click(await screen.findByRole('button', { name: new RegExp(`^${ad}(, çevrimdışı girebilir)?$`) }));
  await userEvent.keyboard(PIN[ad === 'Ali Demir' ? 'm-ali' : 'm-ayse']);
  await screen.findByRole('button', { name: /^Çay, ₺/ });
}

export async function kilitle() {
  await userEvent.click(screen.getByRole('button', { name: 'Ekranı kilitle' }));
  await screen.findByRole('button', { name: /^Ayşe Yılmaz/ });
}

/** PIN kaydı arka planda yazılır; çevrimdışı giriş ondan önce denenmesin. */
export const pinKaydi = (factory: IDBFactory, adet: number) => waitFor(async () => expect(await createPosDb(factory).count('pins')).toBe(adet));

/** Ağı ve tarayıcı bağlantısını birlikte keser; durum yoklamayı beklemeden değişir. */
export async function kes(srv: KorumaSunucusu) {
  srv.net.down = true;
  await act(async () => { window.dispatchEvent(new Event('offline')); });
}

export async function baglan(srv: KorumaSunucusu) {
  srv.net.down = false;
  await act(async () => { window.dispatchEvent(new Event('online')); });
}

// ---- Kasa uygulaması (yazıcı) ----

const FIRIN = '11111111-1111-4111-8111-111111111111';
export const yazdirmaPaketi: PrintKit = {
  version: 1, at: '2026-12-19T20:00:00.000Z',
  business: { name: 'Lokanta', legalName: null, address: null, phone: null, taxOffice: null, taxNumber: null } as PrintKit['business'],
  branchName: 'Kadıköy', terminalName: 'Kasa 1', timezone: 'Europe/Istanbul', currency: 'TRY', wifi: [], footer: null, qr: null,
  settings: { quickSaleKitchen: true },
  rules: [{ id: 'r1', event: 'ORDER', channels: [], target: 'STATIONS', copies: 1, enabled: true }] as PrintKit['rules'],
  printers: [{ id: FIRIN, name: 'Fırın', connection: 'NETWORK', host: '10.0.0.9', port: 9100, usbName: null, columns: 42, copies: 1, stationId: 's' }],
  stations: [{ id: 's', name: 'Fırın' }], billPrinterId: null, paymentDrawer: false, methods: [],
  destinations: {}, fallback: [{ stationId: 's', printerIds: [FIRIN] }],
  blocks: { kitchen: defaultBlocks('KITCHEN'), kitchenByStation: {}, bill: defaultBlocks('BILL') },
};

/** Kasa uygulamasının yaptığı: kalp atışı yazar, sıradaki fişi alır, sonucunu bırakır. */
export function kasaUygulamasi() {
  saveKit(yazdirmaPaketi);
  const st = { basar: true, isler: [] as TillJob[] };
  const tik = () => {
    localStorage.setItem(TILL_KEY, JSON.stringify({ at: Date.now() }));
    const q = JSON.parse(localStorage.getItem(QUEUE_KEY) ?? '[]') as TillJob[];
    if (!q.length) return;
    st.isler.push(...q);
    localStorage.setItem(QUEUE_KEY, '[]');
    localStorage.setItem(RESULT_KEY, JSON.stringify(Object.fromEntries(q.map((j) => [j.id, st.basar ? { ok: true, at: Date.now() } : { ok: false, code: 'PRINTER_OFFLINE', error: 'yazıcı kapalı', at: Date.now() }]))));
  };
  tik();
  const timer = setInterval(tik, 20);
  return Object.assign(st, { kapat: () => clearInterval(timer) });
}

// ---- Ekran ----

/** Basılan ürün gönderilmiş sekmesinde gösterilebilir: iki sekme varsa hepsi açılır. */
export const satirlar = (ad: string) => {
  const hepsi = screen.queryByRole('tab', { name: 'Tümü' });
  if (hepsi && hepsi.getAttribute('aria-selected') !== 'true') fireEvent.click(hepsi);
  const list = screen.queryByRole('list', { name: 'Kalemler' });
  return list ? within(list).queryAllByRole('button', { name: new RegExp(`^${ad}, [\\d.,]+ (adet|kg)`) }) : [];
};
/** Ekrandaki toplam adet: basılan ve basılmayan adet ayrı satırda da durabilir. */
export const adet = (ad: string) => satirlar(ad).reduce((n, b) => n + Number(/, ([\d.,]+) (?:adet|kg)/.exec(b.getAttribute('aria-label')!)![1].replace(',', '.')), 0);

export const kuyruk = (factory: IDBFactory) => createPosDb(factory).getAll<OutboxEntry>('outbox');

// ---- Düz PIN araması ----

function* metinler(v: unknown, seen = new Set<unknown>()): Generator<string> {
  if (typeof v === 'string' || typeof v === 'number') yield String(v);
  else if (v && typeof v === 'object') {
    if (seen.has(v)) return;
    seen.add(v);
    if (v instanceof ArrayBuffer || ArrayBuffer.isView(v)) {
      const b = v instanceof ArrayBuffer ? new Uint8Array(v) : new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
      yield new TextDecoder().decode(b);
    } else if (v instanceof Map || v instanceof Set) for (const x of v) yield* metinler(x, seen);
    else for (const [k, x] of Object.entries(v)) { yield k; yield* metinler(x, seen); }
  }
}

const bekle = <T,>(r: IDBRequest<T>) => new Promise<T>((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });

/** Tarayıcının üç deposundaki bütün anahtar ve değerler (IndexedDB'de hangi veritabanı ve depo olursa olsun). */
export async function depoMetinleri(factory: IDBFactory): Promise<{ yer: string; metin: string }[]> {
  const out: { yer: string; metin: string }[] = [];
  for (const [ad, s] of [['localStorage', localStorage], ['sessionStorage', sessionStorage]] as const) {
    for (let i = 0; i < s.length; i++) out.push({ yer: ad, metin: `${s.key(i)}=${s.getItem(s.key(i)!)}` });
  }
  for (const { name } of await factory.databases()) {
    const db = await bekle(factory.open(name!) as unknown as IDBRequest<IDBDatabase>);
    for (const store of Array.from(db.objectStoreNames)) {
      const st = db.transaction(store).objectStore(store);
      const [keys, values] = await Promise.all([bekle(st.getAllKeys()), bekle(st.getAll())]);
      for (const metin of metinler([keys, values])) out.push({ yer: `${name}/${store}`, metin });
    }
    db.close();
  }
  return out;
}

/** Hiçbir depoda PIN yok: düz ya da base64. */
export async function pinSaklanmadi(factory: IDBFactory, pinler: string[] = Object.values(PIN)) {
  const hepsi = await depoMetinleri(factory);
  expect(hepsi.some((x) => x.yer.includes('/'))).toBe(true); // gerçekten bir veritabanı okundu
  for (const pin of pinler) {
    expect(hepsi.filter((x) => x.metin.includes(pin) || x.metin.includes(btoa(pin).replace(/=+$/, ''))).map((x) => x.yer)).toEqual([]);
  }
}

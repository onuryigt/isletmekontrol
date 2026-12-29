/**
 * İki kasa testleri: gerçek satış ekranı (bir ya da iki tane), gerçek kalıcı
 * kuyruk ve gerçek ana kasa. Taklit edilen yalnız dış dünyadır: sunucu
 * (`offlineServer`) ve kasa uygulaması (`Kabuk`). Kabuk gerçek uygulama gibi
 * yalnız `localStorage` kanallarını okur ve yazar: ikinci kasanın isteğini ana
 * kasaya taşır, yanıtı ve yayını geri getirir, fişi basar, çekmeceyi açar.
 *
 * İki ekran aynı belgede durur; her ekranın pencereleri kendi kutusunda açılır,
 * böylece `kasa.q` yalnız o kasada görüneni arar. Klavye olayları pencereye
 * gittiği için iki ekranda da duyulur: tutarlar `fireEvent.change` ile yazılır.
 */
import { CacheProvider } from '@emotion/react';
import { createTheme, ThemeProvider } from '@mui/material/styles';
import { act, fireEvent, render, waitFor, within } from '@testing-library/react';
import { IDBFactory } from 'fake-indexeddb';
import { expect, vi } from 'vitest';

import { DEFAULT_SETTINGS, type PayButton } from '../../lib/posFloor';
import { POS_PACKAGE_KEY, POS_SESSION_KEY, POS_TERMINAL_KEY } from '../../lib/posTerminal';
import { defaultBlocks } from '../../lib/printRender/receipt-blocks';
import { freshEmotionCache } from '../../test/emotion';
import { makeTheme } from '../../theme';
import { HUB_EVENT, HUB_KEYS } from './offline/hub/channel';
import { HubLink } from './offline/hub/link';
import { HUB_LIMITS } from './offline/hub/protocol';
import { answerState } from './offline/hub/server';
import { createPosDb } from './offline/idb';
import type { PrintKit } from './offline/localPrint';
import { QUEUE_KEY, RESULT_KEY, TILL_KEY, type TillJob } from './offline/tillPrint';
import type { SalePackage } from '../../lib/pos';
import { home, ITEM_TOST, type Json, offlineServer, pkg, session } from './offlineTestKit';
import { PosScreen } from './PosScreenPage';

// Yoğun makinede iki ekran aynı iş parçacığını paylaşır: ana kasanın yanıtı 2,5 saniyeye sığmayabilir.
(HUB_LIMITS as { payCheckMs: number }).payCheckMs = 8_000;

export const ANA = 'term-1';
export const IKINCI = 'term-2';
export const UCUNCU = 'term-3';
export const NAKIT = pkg.paymentMethods[0].id;
export const KART = pkg.paymentMethods[1].id;
export const YAZICI = '0c000000-0000-4000-8000-000000000001';

export type Server = ReturnType<typeof offlineServer>;
export const bekle = (ms: number) => act(() => new Promise<void>((r) => setTimeout(r, ms)));

const oku = <T,>(key: string, bos: T): T => JSON.parse(localStorage.getItem(key) ?? 'null') ?? bos;
const yaz = (key: string, v: unknown) => localStorage.setItem(key, JSON.stringify(v));

/** Kapanışta fiş, her nakitte çekmece; mutfak fişi yok. */
const baskiPaketi = (terminalName: string): PrintKit => ({
  version: 1, at: '2026-12-19T20:00:00.000Z',
  business: { name: 'Lokanta', legalName: null, address: null, phone: null, taxOffice: null, taxNumber: null } as PrintKit['business'],
  branchName: 'Merkez', terminalName, timezone: 'Europe/Istanbul', currency: 'TRY', wifi: [], footer: null, qr: null,
  settings: { printOnCloseTable: true, printOnCloseQuick: true },
  rules: [{ id: 'r1', event: 'CLOSE_QUICK', channels: [], target: 'BILL_PRINTER', copies: 1, enabled: true }] as PrintKit['rules'],
  printers: [{ id: YAZICI, name: 'Kasa yazıcısı', connection: 'USB', host: null, port: null, usbName: 'POS-80', columns: 42, copies: 1, stationId: null }],
  stations: [], billPrinterId: YAZICI, paymentDrawer: true,
  methods: [{ id: NAKIT, name: 'Nakit', openDrawer: true, printReceipt: true }, { id: KART, name: 'Kredi kartı', openDrawer: false, printReceipt: true }],
  destinations: {}, fallback: [],
  blocks: { kitchen: defaultBlocks('KITCHEN'), kitchenByStation: {}, bill: defaultBlocks('BILL') },
});

export interface Yanit { status: number; body: Json }

/** Kasa uygulaması: ağ taşıması ve yazıcı. */
export class Kabuk {
  /** `bas`: hemen basar · `tut`: işi alır, sonucu `birak` ile verilir · `hata`: basamaz. */
  yazici: 'bas' | 'tut' | 'hata' = 'bas';
  /** İşi alınmış, sonucu bekleyen fişler. */
  tutulan: TillJob[] = [];
  fisler: TillJob[] = [];
  /** Yazıcıya ulaşan işler (`ok`: basıldı, çekmece açıldı). */
  isler: { id: string; kind: string; ok: boolean; openDrawer: boolean }[] = [];
  /** İkinci kasaya dönen yanıt yolda kaybolsun mu (istek ana kasada işlenmiştir). */
  yanitKayip: (cmd: Json) => boolean = () => false;
  /** İkinci kasanın isteği ana kasaya hiç ulaşmasın mı. */
  istekKayip: (cmd: Json) => boolean = () => false;
  /** Ana kasanın ikinci kasaya yanıtı yolda beklesin mi; `yanitlariBirak` ile ulaşır. */
  yanitTut: (cmd: Json) => boolean = () => false;
  /** Yalnız adisyon yayınını geciktirir. Bağlantı, istek ve yanıtlar sürer. */
  yayinTut = false;
  private tutulanYanit: (() => void)[] = [];
  /** İkinci kasanın ana kasaya gönderdiği istekler. */
  giden: Json[] = [];
  /** `new Date()` sahnenin saat kaydırmasından etkilenmez. */
  private readonly acilis = new Date().toISOString();
  private bekleyen = new Map<string, (r: Yanit) => void>();
  private timer: ReturnType<typeof setInterval>;

  constructor() {
    this.adim();
    this.timer = setInterval(() => this.adim(), 20);
  }

  kapat() {
    clearInterval(this.timer);
  }

  /** Kasa uygulaması kapanır: son kalp atışı bayatlar, öbür kayıtları cihazda kalır. */
  uygulamaKapandi() {
    clearInterval(this.timer);
    yaz(TILL_KEY, { at: Date.now() - 60_000 });
  }

  /** Kasa uygulaması sayfayla konuşmaya (yeniden) başlar. */
  uygulamaAcildi() {
    clearInterval(this.timer);
    this.adim();
    this.timer = setInterval(() => this.adim(), 20);
  }

  get bekleyenYanit() {
    return this.tutulanYanit.length;
  }

  /** Yolda bekleyen yanıtlar ikinci kasaya şimdi ulaşır. */
  yanitlariBirak() {
    this.yanitTut = () => false;
    for (const f of this.tutulanYanit.splice(0)) f();
  }

  /** Kalp atışı: saat ileri alınınca kasa uygulaması kapanmış sanılmasın. */
  nabiz() {
    const now = Date.now();
    yaz(TILL_KEY, { at: now });
    yaz(HUB_KEYS.shell, { v: 1, role: 'hub', listening: true, port: 1, linked: true, code: null, message: null, at: now });
  }

  private yaziciSonucu(jobs: TillJob[], ok: boolean) {
    if (!jobs.length) return;
    const out = oku<Json>(RESULT_KEY, {});
    for (const j of jobs) {
      out[j.id] = ok ? { ok: true, at: Date.now() } : { ok: false, code: 'DRIVER_ERROR', error: 'Kağıt bitti', at: Date.now() };
      this.isler.push({ id: j.id, kind: j.kind, ok, openDrawer: !!j.document?.openDrawer });
    }
    yaz(RESULT_KEY, out);
  }

  /** Tutulan fişleri bitirir; yazıcı bundan sonra hemen basar. */
  async birak(ok = true) {
    this.yazici = 'bas';
    await act(async () => this.yaziciSonucu(this.tutulan.splice(0), ok));
  }

  /** Ana kasaya bir istek bırakır; yanıtı ana kasa ekranı üretir. */
  anaKasayaBirak(device: string, body: Json): Promise<Yanit> {
    return new Promise((resolve, reject) => {
      // Yanıtsız istek testi süresiz bekletmez (açık kalan bekleme sonraki testleri de bozar).
      const sure = setTimeout(() => {
        this.bekleyen.delete(body.requestId);
        reject(new Error(`Ana kasa isteği yanıtlamadı: ${JSON.stringify(body.entry.cmd ?? body.entry.kind)}`));
      }, 30_000);
      this.bekleyen.set(body.requestId, (r) => {
        clearTimeout(sure);
        resolve(r);
      });
      yaz(HUB_KEYS.inbox, [...oku<Json[]>(HUB_KEYS.inbox, []), { requestId: body.requestId, device, path: '/v1/komut', body, at: Date.now() }]);
      window.dispatchEvent(new Event(HUB_EVENT));
    });
  }

  private adim() {
    const now = Date.now();
    this.nabiz();
    // Yazıcı.
    const jobs = oku<TillJob[]>(QUEUE_KEY, []);
    if (jobs.length) {
      yaz(QUEUE_KEY, []);
      this.fisler.push(...jobs.filter(j => j.kind === 'RECEIPT'));
      if (this.yazici === 'tut') this.tutulan.push(...jobs);
      else this.yaziciSonucu(jobs, this.yazici === 'bas');
    }
    // Ana kasanın yanıtları.
    const out = oku<Record<string, Yanit>>(HUB_KEYS.outbox, {});
    for (const [id, r] of Object.entries(out)) {
      const done = this.bekleyen.get(id);
      if (!done) continue;
      this.bekleyen.delete(id);
      delete out[id];
      yaz(HUB_KEYS.outbox, out);
      done(r);
    }
    // İkinci kasanın istekleri.
    const q = oku<Json[]>(HUB_KEYS.relayQueue, []);
    if (q.length) {
      yaz(HUB_KEYS.relayQueue, []);
      const sonuc = (opId: string, r: Json) => yaz(HUB_KEYS.relayResults, { ...oku<Json>(HUB_KEYS.relayResults, {}), [opId]: { ...r, at: Date.now() } });
      for (const { opId, request } of q) {
        // Önceki testin kapanan sayfası hâlâ yeniden deniyorsa bu sahneye karışmaz ve durur.
        if (request.entry.createdAt < this.acilis) {
          sonuc(opId, { kind: 'error', status: 426, code: 'HUB_VERSION' });
          continue;
        }
        this.giden.push(request.entry);
        if (this.istekKayip(request.entry.cmd ?? {})) {
          sonuc(opId, { kind: 'timeout' });
          continue;
        }
        // İşlem imzasını gerçek uygulama ekler; imzasız kayıt buluta aktarılmaz.
        const imzali = { ...request, entry: { ...request.entry, origin: { ...request.entry.origin, sig: 'imza', epoch: 1 } } };
        void this.anaKasayaBirak(request.entry.origin.terminalId, imzali).then(
          (r) => {
            if (this.yanitKayip(request.entry.cmd ?? {})) sonuc(opId, { kind: 'timeout' });
            else {
              const ilet = () => sonuc(opId, { kind: r.status === 200 ? 'response' : 'error', status: r.status, body: r.body });
              if (this.yanitTut(request.entry.cmd ?? {})) this.tutulanYanit.push(ilet);
              else ilet();
            }
          },
          () => sonuc(opId, { kind: 'timeout' }),
        );
      }
    }
    // Yayın ve bağlantı.
    const rec = oku<Json | null>(HUB_KEYS.state, null);
    if (rec) {
      if (!this.yayinTut) yaz(HUB_KEYS.relayState, answerState(rec as never, {}, 'test'));
      yaz(HUB_KEYS.relayLink, { at: now, ok: true, hubTerminalId: ANA });
    }
  }

  /** Ana kasanın yayınladığı adisyon. */
  yayin(ticketId: string): Json | undefined {
    return oku<Json>(HUB_KEYS.state, { tickets: [] }).tickets.find((t: Json) => t.id === ticketId);
  }
}

export interface Kasa {
  id: string;
  ad: string;
  q: ReturnType<typeof within>;
  /** Cihazın kalıcı kuyruğu (sayfa kapansa da durur). */
  depo: IDBFactory;
  /** Yalnız bu kasanın interneti kesik mi (yerel ağ çalışır). */
  ag: { kopuk: boolean };
  kapat(): void;
}

/** Cihaza inen menü (varsayılan: ortak menü, o cihazın adıyla). */
export type MenuSec = (terminalId: string) => SalePackage;

function kasaAc(srv: Server, id: string, ad: string, rol: 'hub' | 'client', o: { depo?: IDBFactory; payButtons?: PayButton[]; kartSonra?: boolean; menu?: MenuSec; currency?: 'TRY' | 'EUR'; masasiz?: boolean } = {}): Kasa {
  const terminal = { ...home.terminal, id, name: ad, currency: o.currency ?? home.terminal.currency };
  const yanit = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
  const ag = { kopuk: false };
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (ag.kopuk) throw new TypeError('Failed to fetch');
    const path = new URL(String(input), 'http://test.local').pathname.replace(/^\/api/, '');
    if (!srv.net.down) {
      if (path === '/pos/hub') return yanit({ hub: { role: rol, terminalId: ANA, name: 'Kasa 1', epoch: 1, addresses: [], port: 1 } });
      if (path === '/pos/print/kit') return yanit(baskiPaketi(ad));
      if (path === '/pos/menu/terminal') return yanit({ ...(o.menu?.(id) ?? pkg), terminal });
      if (path === '/pos/terminal') {
        return yanit({
          ...home, terminal,
          ...(o.payButtons || o.kartSonra || (o.masasiz && rol === 'hub') ? { settings: { role: 'CASHIER', roleLabel: 'Kasa', profile: null, bridge: null, settings: { ...DEFAULT_SETTINGS, ...(o.payButtons && { payButtons: o.payButtons }), tableSales: false, quickSales: true, startPage: 'QUICK' }, source: {}, version: 'kart-sonra', offline: { enabled: true, maxMinutes: 240, allowCash: true, cardLater: !!o.kartSonra } } } : {}),
        });
      }
      // Bulut, ana kasanın aktardığı işlemleri de aynı işlem kimliğiyle tek sayar.
      if (path === '/pos/hub/replay') return srv.fetchImpl('/api/pos/replay', init);
    }
    return srv.fetchImpl(input, init);
  }) as typeof fetch;
  const host = document.body.appendChild(document.createElement('section'));
  host.setAttribute('aria-label', ad);
  const depo = o.depo ?? new IDBFactory();
  const r = render(
    <CacheProvider value={freshEmotionCache()}>
      <ThemeProvider theme={createTheme(makeTheme('light'), { components: { MuiModal: { defaultProps: { container: host } } } })}>
        <PosScreen
          fetchImpl={fetchImpl}
          retryDelays={[5]}
          liveBackoffMs={[50, 50]}
          idbFactory={depo}
          pinIterations={1000}
          connectivity={{ failRetryMs: 20, offlineProbeMs: 40, onlineProbeMs: 60_000 }}
        />
      </ThemeProvider>
    </CacheProvider>,
    { container: host.appendChild(document.createElement('div')) },
  );
  return {
    id, ad, depo, ag, q: within(host),
    kapat: () => {
      r.unmount();
      host.remove();
    },
  };
}

/** Bağlantı geldiğinde sunucuya gidecek ödeme komutunu doğrudan kuyruktan denetle. */
export async function tekFisKontrolu(s: Sahne, ticketId: string, opId: string) {
  expect(s.kabuk.isler).toEqual([{ id: `${opId}:${YAZICI}:RECEIPT`, kind: 'RECEIPT', ok: true, openDrawer: false }]);
  const db = createPosDb(s.ana.depo);
  try {
    const payments = (await db.getAll<Json>('outbox')).filter(e => e.ticketId === ticketId && e.cmd?.type === 'PAY');
    expect(payments).toHaveLength(1);
    expect(payments[0].opId).toBe(opId);
    expect(payments[0].cmd.localPrinted).toHaveLength(2);
    expect(payments[0].cmd.localPrinted).toEqual(expect.arrayContaining(['DRAWER', `${YAZICI}:RECEIPT`]));
  } finally {
    db.close();
  }
}

/** Bu adisyonun kalıcı kuyruktaki ödemeleri: hangi kasa, kaç kuruş. */
export async function odemeler(kasa: Kasa, ticketId?: string): Promise<{ opId: string; kasa: string; tutar: number; kart: boolean }[]> {
  const db = createPosDb(kasa.depo);
  try {
    // Kuyruk okunurken ana kasanın bildirimi iki ekranı da güncelleyebilir.
    const all = await act(async () => db.getAll<Json>('outbox'));
    return all
      .filter((e) => e.cmd?.type === 'PAY' && (!ticketId || e.ticketId === ticketId))
      .map((e) => ({ opId: e.opId, kasa: e.relayed ? e.origin?.terminalId ?? e.terminalId : e.terminalId, tutar: e.cmd.amount, kart: !!e.cmd.matchLater }));
  } finally {
    db.close();
  }
}
export const toplam = (l: { tutar: number }[]) => l.reduce((n, p) => n + p.tutar, 0);
export const ozet = (l: { kasa: string; tutar: number }[]) => l.map((p) => [p.kasa, p.tutar]);

export interface Sahne {
  srv: Server;
  kabuk: Kabuk;
  ana: Kasa;
  ikinci: Kasa | null;
  /** Kasa kapatılıp aynı cihazda yeniden açılır (kuyruk kalır). */
  yenidenAc(kasa: Kasa): Kasa;
  /** Cihaz saatini ileri alır (ayırma süresi için). */
  ileri(ms: number): void;
  bitir(): void;
}

/**
 * İkinci kasa kesinti sürerken yeniden açılır. Gerçekte her cihazın menü kopyası
 * kendi deposundadır; burada depo ortak olduğundan açılırken ona ödünç verilir.
 */
export async function ikinciyiYenidenAc(s: Sahne): Promise<Kasa> {
  const eski = s.ikinci!;
  const paket = localStorage.getItem(POS_PACKAGE_KEY)!;
  eski.kapat();
  localStorage.setItem(POS_PACKAGE_KEY, JSON.stringify({ ...JSON.parse(paket), terminal: { ...home.terminal, id: eski.id } }));
  try {
    const yeni = s.yenidenAc(eski);
    await yeni.q.findByRole('button', { name: /^Tost, ₺/ }, { timeout: 20_000 });
    await yeni.q.findByRole('button', { name: /^Bağlantı: Çevrimdışı/ }, { timeout: 20_000 });
    return yeni;
  } finally {
    localStorage.setItem(POS_PACKAGE_KEY, paket);
  }
}

/** Kasaları internet varken açar, rolleri öğrenmelerini bekler. */
export async function sahne(o: { anaMenusu?: boolean; payButtons?: PayButton[]; ownTicket?: boolean; ikinci?: boolean; kartSonra?: boolean; menu?: MenuSec; currency?: 'TRY' | 'EUR'; masasiz?: boolean } = {}): Promise<Sahne> {
  let fark = 0;
  const gercek = Date.now.bind(Date);
  const saat = vi.spyOn(Date, 'now').mockImplementation(() => gercek() + fark);
  localStorage.setItem(POS_TERMINAL_KEY, 'ipt_device');
  sessionStorage.setItem(POS_SESSION_KEY, JSON.stringify(session));
  const srv = offlineServer({ replay: true, ticketOwner: o.ownTicket ? session.staff.membershipId : undefined });
  const kabuk = new Kabuk();
  const acik: Kasa[] = [];
  const ac = (id: string, ad: string, rol: 'hub' | 'client', depo?: IDBFactory) => {
    const k = kasaAc(srv, id, ad, rol, { depo, payButtons: o.payButtons, kartSonra: o.kartSonra, menu: o.menu, currency: o.currency, masasiz: o.masasiz });
    acik.push(k);
    return k;
  };
  const ana = ac(ANA, 'Kasa 1', 'hub');
  const tostAdi = o.currency === 'EUR' ? /^Tost, €/ : /^Tost, ₺/;
  await ana.q.findByRole('button', { name: tostAdi }, { timeout: 20_000 });
  await waitFor(() => expect(localStorage.getItem(HUB_KEYS.state)).not.toBeNull(), { timeout: 20_000 });
  // İki sanal cihaz aynı localStorage'ı kullanıyor. Ana kasa kendi paketinden
  // fiyat okuyacaksa ikinci ekran açıldıktan sonra özgün paketi geri koy.
  const key = POS_PACKAGE_KEY + '.TAKEAWAY';
  const anaMenu = o.anaMenusu ? localStorage.getItem(key) : null;
  const ikinci = o.ikinci ? ac(IKINCI, 'Kasa 2', 'client') : null;
  if (ikinci) await ikinci.q.findByRole('button', { name: tostAdi }, { timeout: 20_000 });
  if (o.anaMenusu) {
    if (!anaMenu || JSON.parse(anaMenu).terminal.id !== ANA) throw new Error('Ana kasa menüsü bulunamadı');
    localStorage.setItem(key, anaMenu);
  }
  await bekle(150); // kasa (çekmece) durumu ve baskı paketi öğrenildi
  return {
    srv, kabuk, ana, ikinci,
    yenidenAc: (k) => ac(k.id, k.ad, k.id === ANA ? 'hub' : 'client', k.depo),
    ileri: (ms) => {
      fark += ms;
      kabuk.nabiz();
    },
    bitir: () => {
      kabuk.kapat();
      for (const k of acik) k.kapat();
      saat.mockRestore();
      sessionStorage.clear();
      localStorage.clear();
    },
  };
}

// Çevrimiçi kart senaryosu iki kasanın da hazır olmasıyla başlar.
// İlk ürünün görünmesi, ana kasanın ilk yayınının alındığını garanti etmez.
export async function kartSahnesi(payButtons?: PayButton[]) {
  const status = vi.spyOn(HubLink.prototype, 'snapshot');
  let setup: Sahne | undefined;
  try {
    setup = await sahne({ ikinci: true, payButtons });
    await waitFor(() => {
      const client = status.mock.contexts.find((h): h is HubLink => h instanceof HubLink && h.role === 'client');
      expect(client?.onlineHoldReady).toBe(true);
    }, { timeout: 20_000 });
    const client = status.mock.contexts.find((h): h is HubLink => h instanceof HubLink && h.role === 'client')!;
    return Object.assign(setup, { client });
  } catch (error) {
    setup?.bitir();
    throw error;
  } finally {
    status.mockRestore();
  }
}

export async function kes(s: Sahne) {
  s.srv.net.down = true;
  for (const k of [s.ana, s.ikinci]) if (k) await k.q.findByRole('button', { name: /^Bağlantı: Çevrimdışı/ }, { timeout: 20_000 });
  // Yayın kesintiyi söylemeden ikinci kasa ana kasa yolunu seçmez.
  await waitFor(() => expect(oku<Json>(HUB_KEYS.state, {}).hub?.cloud).toBe('offline'), { timeout: 20_000 });
}

/** Ana kasanın kesintiyi duyurması, ikinci kasanın bu duyuruyu işlediği anlamına gelmez. */
export async function anaKasayaBaglananaKadar(kesinti: () => Promise<void>) {
  const durum = vi.spyOn(HubLink.prototype, 'snapshot');
  try {
    await kesinti();
    await waitFor(() => {
      const ikinci = durum.mock.contexts.find((kasa): kasa is HubLink => kasa instanceof HubLink && kasa.role === 'client');
      expect(ikinci?.route).toBe('hub');
    }, { timeout: 30_000 });
  } finally {
    durum.mockRestore();
  }
}

/** Yalnız ana kasanın interneti kesilir; ikinci kasa sunucuya da ana kasaya da ulaşır. */
export async function anaKasayiKes(s: Sahne) {
  s.ana.ag.kopuk = true;
  await s.ana.q.findByRole('button', { name: /^Bağlantı: Çevrimdışı/ }, { timeout: 30_000 });
  await waitFor(() => expect(oku<Json>(HUB_KEYS.state, {}).hub?.cloud).toBe('offline'), { timeout: 20_000 });
}

/** Kasada ürünleri ekler (kesinti sürerken); adisyon ana kasanın yayınına girince kimliği döner. */
export async function adisyon(kasa: Kasa, urunler: string[], tutar: string): Promise<string> {
  const once = new Set(oku<Json>(HUB_KEYS.state, { tickets: [] }).tickets.map((t: Json) => t.id));
  for (const ad of urunler) fireEvent.click(kasa.q.getByRole('button', { name: new RegExp(`^${ad}, ${tutar.startsWith('€') ? '€' : '₺'}`) }));
  await waitFor(() => expect(kasa.q.getByLabelText('Toplam')).toHaveTextContent(tutar), { timeout: 20_000 });
  let id = '';
  await waitFor(() => {
    const t = oku<Json>(HUB_KEYS.state, { tickets: [] }).tickets.find((x: Json) => !once.has(x.id) && x.lines.length === urunler.length);
    expect(t).toBeTruthy();
    id = t.id;
  }, { timeout: 20_000 });
  return id;
}

/** Başka kasanın ödeme isteği (ağdan, ana kasanın gelen kutusuna). `ayir`: yalnız ayırma; değilse para alınmış kesin kayıt. */
export function istek(ticketId: string, terminalId: string, o: { tutar: number; kalan: number; ayir?: boolean; opId?: string; ek?: Json }): Json {
  const at = new Date().toISOString();
  return {
    v: 1, app: 'test', requestId: crypto.randomUUID(),
    entry: {
      opId: o.opId ?? crypto.randomUUID(), ticketId, kind: 'COMMAND',
      cmd: { type: 'PAY', paymentMethodId: NAKIT, amount: o.tutar, mode: 'AMOUNT', tendered: o.tutar, expectedRemaining: o.kalan, ...(o.ayir ? { reserve: true } : { localPrinted: ['DRAWER'] }), ...o.ek },
      membershipId: 'm-ali', staffName: 'Ali Demir', createdAt: at,
      origin: { terminalId, terminalName: `Kasa ${terminalId.slice(-1)}`, deviceTime: at, sig: 'imza', epoch: 1 },
    },
  };
}
export async function gonder(s: Sahne, body: Json): Promise<Yanit> {
  let r!: Yanit;
  await act(async () => {
    r = await s.kabuk.anaKasayaBirak(body.entry.origin.terminalId, body);
  });
  return r;
}
export const ayir = async (s: Sahne, ticketId: string, terminalId: string, tutar: number, kalan: number) => (await gonder(s, istek(ticketId, terminalId, { tutar, kalan, ayir: true }))).body;
export const kesinKayit = async (s: Sahne, ticketId: string, terminalId: string, tutar: number, kalan: number, opId?: string) =>
  (await gonder(s, istek(ticketId, terminalId, { tutar, kalan, opId }))).body;

// ------------------------------------------------------------ kasiyer

/** Nakit penceresini açar. */
export async function nakitPenceresi(kasa: Kasa, ad = 'Nakit'): Promise<HTMLElement> {
  const b = await kasa.q.findByRole('button', { name: `${ad} ile öde` }, { timeout: 20_000 });
  await waitFor(() => expect(b).toBeEnabled(), { timeout: 20_000 });
  fireEvent.click(b);
  return kasa.q.findByRole('dialog', { name: `${ad} ile ödeme` });
}
export const tutarYaz = (pencere: HTMLElement, tutar: string) => fireEvent.change(within(pencere).getByLabelText('Alınan nakit'), { target: { value: tutar } });
/** Pencerenin onay düğmesine basar (tam, kısmi ya da "sonra eşle" kart). */
export const onayla = (pencere: HTMLElement) => fireEvent.click(within(pencere).getByRole('button', { name: /^Ödemeyi al|al, kalanı bırak|^Kart çekildi/ }));
/** Kısmi (tutar yazılırsa) ya da tam nakit alır; penceresini döner. */
export async function nakitAl(kasa: Kasa, tutar?: string): Promise<HTMLElement> {
  const p = await nakitPenceresi(kasa);
  if (tutar) tutarYaz(p, tutar);
  onayla(p);
  return p;
}

export const basariEkrani = (kasa: Kasa) => kasa.q.queryByRole('dialog', { name: 'Ödeme alındı' });
/** Kasada görünen bütün uyarı ve hata kutularının metni. */
export const uyarilar = (kasa: Kasa) =>
  [...new Set([...kasa.q.queryAllByRole('alert', { hidden: true }), ...kasa.q.queryAllByRole('status', { hidden: true })])]
    .filter((e) => !/MuiAlert-\w*[sS]uccess/.test(e.className))
    .map((e) => e.textContent ?? '')
    // Bağlantı şeridi ve "Ödenen · Kalan" satırı hep durur; uyarı değildir.
    .filter((t) => t && !/^(Çevrimdışı|Ana kasa( \(bu kasa\))?: |Sunucuya ulaşılamıyor|Bağlantı zayıf|Ödenen )/.test(t));
/** Fazla tahsilatı tutarıyla söyleyen uyarı (şerit, bildirim ya da ayrı pencere). */
export const fazlaUyarisi = (kasa: Kasa, tutar: string) =>
  [...uyarilar(kasa), ...kasa.q.queryAllByRole('dialog').map((e: HTMLElement) => e.textContent ?? '')].filter((t) => /fazla/i.test(t) && t.includes(tutar));

/** Fişi basılmış ama kaydedilmemiş ödeme: tutarı ve ne yapılacağını söyleyen uyarı. */
export const kaydedilmediUyarisi = (kasa: Kasa) => uyarilar(kasa).filter((t) => /kaydedilmedi/i.test(t));
/** Ana kasanın süren tahsilatı ya da başka kasanın ayırması nedeniyle para alınamaz. */
export const bekleUyarisi = (kasa: Kasa) => uyarilar(kasa).filter((t) => /Başka kasa|ödeme işlemi sürüyor|para almayın/i.test(t));

/** "Başka kasada ödeme alınıyor olabilir" uyarısı. */
export const mesgulUyarisi = (kasa: Kasa) => uyarilar(kasa).filter((t) => /Başka kasa/i.test(t));
/** Hesabın değiştiğini, ödendiğini ya da bu kasanın ödemesinin kaydedilmediğini söyleyen uyarı. */
export const degistiUyarisi = (kasa: Kasa) => uyarilar(kasa).filter((t) => /değiş|ödenmiş|kaydedilmedi/i.test(t));

/** Kasiyerin onayından sonra ya bir uyarı görünür ya da kasanın kendi ödemesi kuyruğa girer. */
export async function karar(depo: Kasa, ticketId: string, kasa: Kasa = depo): Promise<void> {
  await waitFor(async () => {
    const yazildi = (await odemeler(depo, ticketId)).some((p) => p.kasa === kasa.id);
    expect(yazildi || [mesgulUyarisi, degistiUyarisi, bekleUyarisi].some((f) => f(kasa).length > 0)).toBe(true);
  }, { timeout: 20_000 });
  await bekle(300);
}

/** Başka kasanın açtığı adisyon (yalnız ağ istekleriyle): bir Tost, ₺60,00. */
export async function baskaKasaninAdisyonu(s: Sahne, terminalId: string): Promise<string> {
  const id = crypto.randomUUID();
  const kayit = (kind: 'OPEN' | 'COMMAND', ek: Json) => {
    const b = istek(id, terminalId, { tutar: 1, kalan: 1 });
    delete b.entry.cmd;
    return { ...b, entry: { ...b.entry, kind, ...ek } };
  };
  expect((await gonder(s, kayit('OPEN', { open: { id } }))).body).toMatchObject({ result: 'accepted' });
  expect((await gonder(s, kayit('COMMAND', { cmd: { type: 'ADD_ITEM', menuItemId: ITEM_TOST, quantity: 1 } }))).body).toMatchObject({ result: 'accepted', ticket: { total: 6000 } });
  return id;
}

/** Öbür kasanın açtığı adisyonu "Bekleyenler" listesinden ekrana alır. */
export async function bekleyeniAc(kasa: Kasa, tutar: string) {
  fireEvent.click(await kasa.q.findByRole('button', { name: /^Bekleyenler \(\d+\)/ }, { timeout: 20_000 }));
  fireEvent.click(await kasa.q.findByRole('button', { name: /devam et$/ }, { timeout: 20_000 }));
  await waitFor(() => expect(kasa.q.getByLabelText('Toplam')).toHaveTextContent(tutar), { timeout: 20_000 });
}

/** Kasiyerin ödemesi bitti (fiş sonucu dahil): ödeme penceresi kapandı. */
export const pencereKapandi = async (kasa: Kasa) => {
  await waitFor(() => expect(kasa.q.queryByRole('dialog', { name: 'Nakit ile ödeme' })).not.toBeInTheDocument(), { timeout: 20_000 });
  await bekle(150);
};
/** Kasiyer ödemeden vazgeçer: "Vazgeç" düğmesi olan açık pencere kapanır. */
export async function vazgec(kasa: Kasa) {
  for (const p of kasa.q.queryAllByRole('dialog')) for (const b of within(p).queryAllByRole('button', { name: /^Vazgeç/ })) fireEvent.click(b);
  await pencereKapandi(kasa);
}

/** Basımdan sonra yazılmayan ödemenin kaydını kasiyer kapatır: "Kontrol et", "Para alınmadı veya iade edildi". */
export async function yarimKalaniKapat(kasa: Kasa, tutar: string) {
  const uyari = await waitFor(() => {
    const u = kasa.q.queryAllByRole('alert').find((e: HTMLElement) => e.textContent?.includes(`${tutar} · Ödeme belirsiz`));
    expect(u).toBeTruthy();
    return u!;
  }, { timeout: 20_000 });
  fireEvent.click(within(uyari).getByRole('button', { name: 'Kontrol et' }));
  fireEvent.click(await kasa.q.findByRole('button', { name: 'Para alınmadı veya iade edildi' }, { timeout: 20_000 }));
  await waitFor(() => expect(kasa.q.queryByText(/Ödeme belirsiz/)).not.toBeInTheDocument(), { timeout: 20_000 });
  await bekle(150);
}

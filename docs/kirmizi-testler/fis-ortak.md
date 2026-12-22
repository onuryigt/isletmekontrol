KIRMIZI TESTLER (commit edilmedi). Hepsi refs/pr/226 f205e7fb üzerinde koşuldu ve kırmızı.

=== 1. apps/web/src/pages/pos/offline/kesintiSonrasiMutfak.test.ts dosyasının SONUNA ekle ===
(4 test. İlk ikisinin eşdeğeri refs/pr/201'de yeşildi: 208/209 ile geldi. Diğer ikisinin yolu 201'de yok.)

describe('KIRMIZI: bekleyen mutfak gönderimi sessizce kaybolmaz', () => {
  const durum = (k: Awaited<ReturnType<typeof kasa>>) => ({ gonderilen: k.gonderilen(), sorulan: k.rt.kitchenPending() });
  const beklenen = (mod: string, id: string) => (mod === 'AUTO' ? { gonderilen: [id], sorulan: [] } : { gonderilen: [], sorulan: [id] });
  it.each(['AUTO', 'ASK'] as const)('%s: yarım kalan ödeme incelemesi kapatılınca bekleyen masa gönderilir ya da sorulur', async (mod) => {
    const k = await kasa({ mod });
    const id = await k.ekle();
    const r = k.inceleme(id);
    await k.rt.printReviews.begin(r);
    k.baglan();
    await yatis(k.rt);
    await k.rt.printReviews.remove(KASA, r.opId);
    k.rt.printReviews.finish(r.opId);
    await new Promise((x) => setTimeout(x, 1500));
    expect(durum(k)).toEqual(beklenen(mod, id));
  });
  it.each(['AUTO', 'ASK'] as const)('%s: inceleme kaydı diskten bir kez okunamazsa masa gönderilir, sorulur ya da kasiyer uyarılır', async (mod) => {
    const k = await kasa({ mod });
    const id = await k.ekle();
    vi.spyOn(k.rt.printReviews, 'list').mockRejectedValueOnce(new Error('disk'));
    const uyari: string[] = [];
    k.rt.onUi((e) => { if (e.type === 'toast' && /mutfa/i.test(e.text)) uyari.push(e.text); });
    k.baglan();
    await yatis(k.rt);
    await new Promise((x) => setTimeout(x, 1500));
    if (!uyari.length) expect(durum(k)).toEqual(beklenen(mod, id));
  });
});

=== 2. yeni dosya: apps/web/src/pages/pos/KesintiFisBilgisiKirmizi.test.tsx ===
(2 test. refs/pr/201'de yeşil: "fiş o zaman basılır" cümlesi 207 ile kalktı.)

import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it } from 'vitest';
import { yazdirmaPaketi, dur } from './kesintiKorumaKit';
import { offlineServer, renderPos } from './offlineTestKit';
import { KIT_KEY } from './offline/localPrint';
afterEach(() => { sessionStorage.clear(); localStorage.clear(); });
async function oku(kit: unknown) {
  const srv = offlineServer({ replay: true });
  renderPos(srv, { signedIn: true });
  await screen.findByRole('button', { name: /^Çay, ₺/ });
  await dur(500);
  srv.net.down = true;
  if (kit) localStorage.setItem(KIT_KEY, JSON.stringify(kit)); else localStorage.removeItem(KIT_KEY);
  await userEvent.click(screen.getByRole('button', { name: /^Çay, ₺/ }));
  await screen.findByRole('button', { name: /^Bağlantı: Çevrimdışı/ });
  await waitFor(() => expect(screen.getByRole('button', { name: 'Nakit ile öde' })).toBeEnabled());
  await userEvent.click(screen.getByRole('button', { name: 'Nakit ile öde' }));
  const d = await screen.findByRole('dialog', { name: 'Nakit ile ödeme' });
  await userEvent.click(within(d).getByRole('button', { name: /^Ödemeyi al/ }));
  const paid = await screen.findByRole('dialog', { name: 'Ödeme alındı' });
  return [paid.textContent, ...screen.queryAllByRole('alert').map((a) => a.textContent)].join(' | ');
}
it('C: yazıcısız cihazda fişin basılmadığı söylenir', async () => { expect(await oku(null)).toMatch(/fiş.*(basıl|bağlantı)/i); });
it('D: kasa uygulaması kapalı, kapanış fişi kuralı yok, mutfak fişi var: basılmadığı söylenir', async () => { expect(await oku(yazdirmaPaketi)).toMatch(/(mutfa|fiş).*(basıl|gönder)/i); });

=== 3. apps/web/src/pages/pos/offline/hub/link.test.ts ===
kitchenPair içinde:
  const till = fakeTill(o.fail);
yerine:
  const till0 = fakeTill(o.fail); const unsure = { on: false }; const till = { ...till0, printTill: async (js: TillJob[]) => { const r = await till0.printTill(js); return unsure.on ? Object.fromEntries(js.map((j) => [j.id, { ok: false, code: 'DELIVERY_UNKNOWN', error: 'yanıt yok', at: 0 }])) : r; } };
ve dönen nesneye `unsure` ekle; sonra dosyanın sonuna:
(F: refs/pr/201'de de kırmızı, eski hata. E: 201 bu durumda fişi basıyordu; 226 basmıyor ve söylemiyor.)

describe('KIRMIZI ADAY', () => {
  it('F: SEND sonucu belirsizse ana kasa "basılamadı" demez ve bulutta ikinci fiş çıkmaz', async () => {
    const k = await kitchenPair({ waitForever: false });
    const orj = k.till.printTill;
    void orj;
    k.unsure.on = true;
    const op = await orderAndSend(k);
    void op;
    await new Promise((r) => setTimeout(r, 20));
    const send = k.hub.outbox.entries().find((e) => e.cmd?.type === 'SEND')!;
    expect({ marks: (send.cmd as { localPrinted?: string[] }).localPrinted ?? [], hub: k.notes.hub }).toEqual({ marks: expect.arrayContaining([`${OVEN}:KITCHEN:2000`]), hub: [expect.stringMatching(/kontrol/)] });
  });
  it('E: önceki ödeme doğrulanamıyorsa ana kasa fişi basmaz ama bunu söyler', async () => {
    const k = await kitchenPair({ waitForever: false });
    saveKit(hubBill(), k.hub.store);
    const t = { id: 's9', number: 7, status: 'OPEN', version: 3, total: 30000, paidTotal: 0, pendingTotal: 10000, tableId: null, orderType: 'TAKEAWAY', openedAt: '2026-12-20T09:00:00.000Z',
      lines: [{ id: 'L1', menuItemId: 'kebap', name: 'Kebap', quantity: 1, note: null, unitPrice: 30000, total: 30000, displayTotal: 30000, taxRateBp: 1000, sent: true, children: [] }] } as unknown as Ticket;
    k.hub.engine.noteTicket(t); k.client.engine.noteTicket(t); await k.client.link.slow();
    const d = entry({ ticketId: 's9', cmd: { type: 'PAY', paymentMethodId: 'nakit', amount: 20000, mode: 'AMOUNT', tendered: 20000, expectedRemaining: 20000 } as never });
    expect((await k.client.link.payCheck(d)).kind).toBe('accepted');
    await k.client.outbox.add({ ...d, cmd: { ...d.cmd!, localPrinted: [] } as never });
    await k.client.link.sendPay(d.opId);
    await new Promise((r) => setTimeout(r, 20));
    expect({ jobs: k.till.jobs.flat().length, notes: [...k.notes.hub, ...k.notes.client].length }).toEqual({ jobs: 0, notes: expect.toSatisfy((n: number) => n > 0) });
  });
});
const hubBill = (): PrintKit => ({ ...hubKit(true), settings: { printOnCloseQuick: true, printOnCloseTable: true } as PrintKit['settings'], billPrinterId: OVEN, paymentDrawer: true,
  methods: [{ id: 'nakit', name: 'Nakit', openDrawer: true, printReceipt: true }],
  rules: [...hubKit(true).rules, { id: 'r2', event: 'CLOSE_QUICK', channels: [], target: 'BILL', copies: 1, enabled: true }] as PrintKit['rules'] });


===== HEDEF: apps/web/src/pages/pos/payment/TwoTillPartialKitchen.test.tsx (yeni dosya; gerçek yığında görülen 5m/5n, kırmızı) =====
/**
 * Kesintide ikinci kasanın ödemesi ana kasaya fiş sonucuyla gelir: hangi fişi
 * kendisi bastıysa (mutfak, hesap fişi, çekmece) o yinelenmez, basamadığını ana
 * kasa basar ve müşteri fişi eksik kalmaz. Çekmeceyi ana kasa hiçbir durumda
 * açmaz. Yazıcının geç yanıtı yalnız kendi fişini etkiler; ana kasa sayfası
 * basarken kapansa da fiş ikinci kez çıkmaz. Buluta giden kayıt da sınanır.
 */
import { act, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { PrintKit } from '../offline/localPrint';
import { KIT_KEY } from '../offline/localPrint';
import { RESULT_KEY, type TillJob, type TillResult } from '../offline/tillPrint';
import type { Json } from '../offlineTestKit';
import { adisyon, bekle, gonder, IKINCI, istek, kes, kesinKayit, nakitAl, odemeler, ozet, pencereKapandi, type Sahne, sahne, uyarilar } from '../twoTillTestKit';

vi.setConfig({ testTimeout: 120_000 });
const UZUN = { timeout: 20_000 };
const KASA = '0c000000-0000-4000-8000-000000000001';
const FIRIN = '0c000000-0000-4000-8000-00000000000f';
const BAR = '0c000000-0000-4000-8000-0000000000ba';
const FIS = `${KASA}:RECEIPT`;
const FIRIN_1 = `${FIRIN}:KITCHEN:1000`;
const BAR_1 = `${BAR}:KITCHEN:1000`;

let s: Sahne;
afterEach(() => s?.bitir());

/** Kasa yazıcısının yanına fırın ve bar: tost fırına, çay bara. */
function mutfakliPaket() {
  const kit = JSON.parse(localStorage.getItem(KIT_KEY)!) as PrintKit;
  const y = (id: string, name: string, stationId: string) => ({ ...kit.printers[0], id, name, connection: 'NETWORK', host: '10.0.0.9', usbName: null, stationId });
  const cay = '0a000000-0000-4000-8000-000000000001';
  localStorage.setItem(KIT_KEY, JSON.stringify({
    ...kit,
    settings: { ...kit.settings, quickSaleKitchen: true },
    rules: [...kit.rules, { id: 'r9', event: 'ORDER', channels: [], target: 'STATIONS', copies: 1, enabled: true }],
    printers: [kit.printers[0], y(FIRIN, 'Fırın', 'f'), y(BAR, 'Bar', 'b')],
    stations: [{ id: 'f', name: 'Fırın' }, { id: 'b', name: 'Bar' }],
    destinations: {},
    fallback: [{ stationId: 'f', printerIds: [FIRIN] }],
  }));
}

/** Ana kasada mutfağa gitmemiş ₺75,00 (tost + çay), kesinti sürüyor; yazıcı işi alır, sonucunu test verir. */
async function hesapIki() {
  s = await sahne();
  await waitFor(() => expect(localStorage.getItem(KIT_KEY)).not.toBeNull(), UZUN);
  await kes(s);
  mutfakliPaket();
  s.kabuk.yazici = 'tut';
  return adisyon(s.ana, ['Tost', 'Çay'], '₺75,00');
}
/** İkinci kasanın kesin kaydı; `isaretler` onun bastıkları. */
const ode = (id: string, isaretler: string[], tutar = 7500, kalan = 7500, opId = crypto.randomUUID() as string) =>
  gonder(s, istek(id, IKINCI, { tutar, kalan, opId, ek: { localPrinted: isaretler } })).then((r) => ({ opId, body: r.body, status: r.status }));

/** Şimdiye kadar yazıcıya verilen işler; `yanitla` hepsini alır ve sonuç yazar. */
const basilan: TillJob[] = [];
afterEach(() => { basilan.length = 0; });
async function yanitla(sonuc: (j: TillJob) => Omit<TillResult, 'at'> | null = () => ({ ok: true })) {
  await bekle(80);
  const jobs = s.kabuk.tutulan.splice(0);
  basilan.push(...jobs);
  await act(async () => yaz(jobs, sonuc));
  await bekle(400);
  return jobs;
}
function yaz(jobs: TillJob[], sonuc: (j: TillJob) => Omit<TillResult, 'at'> | null) {
  const m = JSON.parse(localStorage.getItem(RESULT_KEY) ?? '{}') as Record<string, TillResult>;
  for (const j of jobs) { const r = sonuc(j); if (r) m[j.id] = { ...r, at: Date.now() }; }
  localStorage.setItem(RESULT_KEY, JSON.stringify(m));
}
const ad = (j: TillJob) => (j.kind === 'KITCHEN' ? `mutfak ${j.printer.name}` : j.kind === 'RECEIPT' ? 'hesap' : 'çekmece');
const cekmece = (jobs: TillJob[]) => jobs.filter((j) => j.kind === 'DRAWER' || j.document?.openDrawer);
/** İnternet gelir: buluta giden tek ödeme kaydının işaretleri. */
async function bulutta(adet = 1): Promise<string[][]> {
  s.srv.net.down = false;
  await waitFor(() => expect(s.srv.applied.filter((c: Json) => c.type === 'PAY')).toHaveLength(adet), UZUN);
  await bekle(300);
  const pay = s.srv.applied.filter((c: Json) => c.type === 'PAY');
  expect(pay).toHaveLength(adet);
  return pay.map((c: Json) => [...(c.localPrinted ?? [])].sort());
}

describe('ikinci kasa aynı yazıcıda ürünlerin yalnız bir kısmını bastıysa', () => {
  // Gerçek yığında görüldü: ana kasa gönderilmemiş tost ekler, ikinci kasa kendi eklediği çayı basıp ödemeyi alır.
  it('kalan ürün mutfağa ulaşır ya da kasiyere söylenir', async () => {
    const id = await hesapIki();
    const r = await ode(id, [FIRIN_1, FIS, 'DRAWER']);
    expect(r.body).toMatchObject({ result: 'accepted' });
    await yanitla();
    const mutfak = basilan.filter(j => j.kind === 'KITCHEN').map(j => j.qty);
    const uyari = (r.body as Json).print?.kitchenCheck === true || (r.body as Json).print?.missed?.length > 0 || uyarilar(s.ana).some((x: string) => /mutfak/i.test(x));
    expect({ mutfak, uyari }).not.toEqual({ mutfak: [], uyari: false });
  });
});

===== 4. İKİNCİ İNCELEME EKLERİ (commit edilmedi, hepsi refs/pr/226 üzerinde kırmızı) =====
--- HEDEF: apps/web/src/pages/pos/offline/hub/link.test.ts sonuna (bölüm 3'teki kitchenPair değişikliği ve hubBill gerekir). G: 'DRAWER' örneği 201 ve 208'de yeşil, 209 ile kırmızı; boş işaret örneği 201'de de kırmızı.
describe('KIRMIZI G: ödeme bitince adisyon kapanmıyorsa', () => {
  it.each([['istemci çekmeceyi açtı', ['DRAWER']], ['istemci hiçbir şey basamadı', []]] as [string, string[]][])('%s: ana kasa kapanış fişi basmaz', async (_ad, marks) => {
    const k = await kitchenPair({ waitForever: false });
    saveKit(hubBill(), k.hub.store);
    const t = { id: 's9', number: 7, status: 'OPEN', version: 3, total: 30000, paidTotal: 0, pendingTotal: 0, tableId: null, orderType: 'TAKEAWAY', openedAt: '2026-12-20T09:00:00.000Z',
      lines: [{ id: 'L1', menuItemId: 'kebap', name: 'Kebap', quantity: 1, note: null, unitPrice: 30000, total: 30000, displayTotal: 30000, taxRateBp: 1000, sent: true, children: [] }] } as unknown as Ticket;
    k.hub.engine.noteTicket(t); k.client.engine.noteTicket(t); await k.client.link.slow();
    const d = { ...entry({ ticketId: 's9', cmd: { type: 'PAY', paymentMethodId: 'nakit', amount: 30000, mode: 'AMOUNT', tendered: 30000, expectedRemaining: 30000 } as never }), closes: false };
    expect((await k.client.link.payCheck(d)).kind).toBe('accepted');
    await k.client.outbox.add({ ...d, cmd: { ...d.cmd!, localPrinted: marks } as never });
    await k.client.link.sendPay(d.opId);
    await new Promise((r) => setTimeout(r, 20));
    expect(k.till.jobs.flat().map((j) => j.kind)).toEqual([]);
  });
});

--- HEDEF: apps/web/src/pages/pos/offline/kesintiSonrasiMutfak.test.ts sonuna. H: 201'de de kırmızı.
describe('KIRMIZI H: gönderim sırasında adisyon değişirse', () => {
  it('AUTO: sürüm çakışması mutfak siparişini sessizce unutturmaz', async () => {
    const k = await kasa({ mod: 'AUTO' });
    const id = await k.ekle();
    let n = 0;
    k.ara.fn = (_m, _p, body) => { if (body?.type === 'SEND' && !n++) { const t = k.srv.tickets.get(id)!; t.version = (t.version ?? 0) + 1; } };
    const uyari: string[] = [];
    k.rt.onUi((e) => { if (e.type === 'toast') uyari.push(e.text); });
    k.baglan();
    await yatis(k.rt);
    await new Promise((x) => setTimeout(x, 1500));
    const uygulanan = k.srv.applied.filter((c) => c.type === 'SEND').length;
    expect({ n, uygulanan, sorulan: k.rt.kitchenPending().length, uyari: uyari.filter((u) => /mutfa/i.test(u)).length }).not.toEqual({ n: 1, uygulanan: 0, sorulan: 0, uyari: 0 });
  });
});

describe('KIRMIZI J: sayfa eşitlemeden sonra, karar verilmeden kapanırsa', () => {
  it.each(['AUTO', 'ASK'] as const)('%s: yeniden açılışta masa gönderilir ya da sorulur', async (mod) => {
    const factory = new IDBFactory();
    const ilk = await kasa({ mod, factory });
    const id = await ilk.ekle();
    let okundu = false;
    ilk.ara.fn = (m, p) => (m === 'GET' && p === `/pos/tickets/${id}` && !ilk.rt.outbox.size ? new Promise<void>(() => { okundu = true; }) : undefined);
    ilk.baglan();
    await yatis(ilk.rt);
    if (mod === 'ASK') expect(ilk.rt.kitchenPending()).toEqual([id]); else expect(okundu).toBe(true);
    ilk.rt.stop(); ilk.rt.db.close();
    const k = await kasa({ mod, factory, srv: ilk.srv });
    k.baglan();
    await yatis(k.rt);
    await new Promise((x) => setTimeout(x, 1500));
    expect(mod === 'AUTO' ? k.gonderilen() : k.rt.kitchenPending()).toEqual([id]);
  });
});

--- HEDEF: apps/web/src/pages/pos/offline/fisSonucu.test.ts sonuna (K).
it('KIRMIZI K: 41 mutfak yazıcısı', async () => {
  const k = kasa(() => TAMAM);
  const cok = Array.from({ length: 41 }, (_, i) => ({ ...paket.printers[0], id: `44444444-4444-4444-8444-${String(i).padStart(12, '0')}`, name: `y${i}` }));
  saveKit({ ...paket, printers: [...cok, paket.printers[2]], destinations: {}, fallback: [{ stationId: 'f', printerIds: cok.map((p) => p.id) }] }, k.store);
  const r = await k.ode();
  expect(r.marks.length).toBeLessThanOrEqual(40);
});


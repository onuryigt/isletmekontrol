/**
 * KIRMIZI. Yer: apps/web/src/pages/pos/PosKesintiFisUyarisiKirmizi.test.tsx
 * Kesintide nakit alınırken fişin ya da çekmecenin sonucu belirsiz kalırsa kasiyer
 * uyarıyı para üstüyle birlikte görür; sonraki bildirim uyarıyı örtmez. Tam ödeme,
 * parçalı ödeme ve eşit bölme gerçek ekranla, kuyruk ve sunucuya kadar sınanır.
 */
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it } from 'vitest';

import { dur, ekle, kes, type KorumaSunucusu, kuyruk, urun, yazdirmaPaketi } from './kesintiKorumaKit';
import { type PrintKit, saveKit } from './offline/localPrint';
import { QUEUE_KEY, RESULT_KEY, TILL_KEY, type TillJob, type TillResult } from './offline/tillPrint';
import { offlineServer, pkg, renderPos } from './offlineTestKit';

const KASA = '33333333-3333-4333-8333-333333333333';
const slow = { timeout: 20_000 };
const nakit = pkg.paymentMethods.find((m) => m.kind === 'CASH')!.id;
const paket: PrintKit = {
  ...yazdirmaPaketi,
  settings: { quickSaleKitchen: true, printOnCloseQuick: true } as PrintKit['settings'],
  rules: [...yazdirmaPaketi.rules, { id: 'r2', event: 'CLOSE_QUICK', channels: [], target: 'BILL_PRINTER', copies: 1, enabled: true }] as PrintKit['rules'],
  printers: [...yazdirmaPaketi.printers, { ...yazdirmaPaketi.printers[0], id: KASA, name: 'Kasa', host: '10.0.0.10', stationId: null }],
  billPrinterId: KASA, paymentDrawer: true, methods: [{ id: nakit, name: 'Nakit', openDrawer: true, printReceipt: true }],
};

type Yanit = Omit<TillResult, 'at'>;
const BILINMIYOR: Yanit = { ok: false, code: 'DELIVERY_UNKNOWN', error: 'Yazıcı yanıt vermedi.' };
let sonuc: (j: TillJob) => Yanit;
let isler: TillJob[];
let timer: ReturnType<typeof setInterval>;
let factory: IDBFactory;
let srv: KorumaSunucusu;

beforeEach(() => {
  factory = new IDBFactory();
  isler = [];
  sonuc = (j) => (j.kind === 'KITCHEN' ? { ok: true } : BILINMIYOR);
  timer = setInterval(() => {
    localStorage.setItem(TILL_KEY, JSON.stringify({ at: Date.now() }));
    const q = JSON.parse(localStorage.getItem(QUEUE_KEY) ?? '[]') as TillJob[];
    if (!q.length) return;
    localStorage.setItem(QUEUE_KEY, '[]');
    isler.push(...q);
    const eski = JSON.parse(localStorage.getItem(RESULT_KEY) ?? '{}') as object;
    localStorage.setItem(RESULT_KEY, JSON.stringify({ ...eski, ...Object.fromEntries(q.map((j) => [j.id, { ...sonuc(j), at: Date.now() }])) }));
  }, 20);
});
afterEach(() => {
  clearInterval(timer);
  cleanup();
  sessionStorage.clear();
  localStorage.clear();
});

/** Kesintide Tost + Çay: 75 TL. */
async function satis() {
  srv = offlineServer({ replay: true }) as KorumaSunucusu;
  renderPos(srv, { factory, signedIn: true });
  await urun('Çay');
  await dur(500); // kasa durumu öğrenildi
  await kes(srv);
  saveKit(paket);
  await waitFor(() => expect(JSON.parse(localStorage.getItem(TILL_KEY) ?? 'null')).not.toBeNull());
  await ekle('Tost');
  await ekle('Çay');
  await waitFor(() => expect(screen.getByLabelText('Toplam')).toHaveTextContent('₺75,00'), slow);
}
async function pencere() {
  const dugme = await screen.findByRole('button', { name: 'Nakit ile öde' }, slow);
  await waitFor(() => expect(dugme).toBeEnabled(), slow);
  await userEvent.click(dugme);
  return screen.findByRole('dialog', { name: 'Nakit ile ödeme' }, slow);
}
const odemeler = async () => (await kuyruk(factory)).filter((e) => e.cmd?.type === 'PAY');
const isaret = (c: unknown) => [...((c as { localPrinted?: string[] }).localPrinted ?? [])].sort();

it('kasa uygulaması kapalıyken alınan ödemede fişin bağlantı gelince basılacağı kasiyere yazılır', async () => {
  await satis();
  clearInterval(timer);
  localStorage.removeItem(TILL_KEY);
  await userEvent.click(within(await pencere()).getByRole('button', { name: /^Ödemeyi al/ }));
  const paid = await screen.findByRole('dialog', { name: 'Ödeme alındı' }, slow);
  expect(isler).toEqual([]);
  expect((await odemeler()).map((e) => isaret(e.cmd))).toEqual([[]]);
  // Hiçbir fiş çıkmadı; ekran bunu ya da fişin sonra basılacağını söylemeli.
  expect(paid.textContent).toMatch(/fiş[^.]*(basıl|çık)/i);
}, 60_000);

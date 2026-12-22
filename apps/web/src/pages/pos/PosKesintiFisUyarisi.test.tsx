/**
 * Kesintide nakit alınırken fişin ya da çekmecenin sonucu belirsiz kalırsa kasiyer
 * uyarıyı para üstüyle birlikte görür; sonraki bildirim uyarıyı örtmez. Tam ödeme,
 * parçalı ödeme ve eşit bölme gerçek ekranla, kuyruk ve sunucuya kadar sınanır.
 */
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it } from 'vitest';

import { baglan, dur, ekle, kes, type KorumaSunucusu, kuyruk, urun, yazdirmaPaketi } from './kesintiKorumaKit';
import { type PrintKit, saveKit } from './offline/localPrint';
import { QUEUE_KEY, RESULT_KEY, TILL_KEY, type TillJob, type TillResult } from './offline/tillPrint';
import { offlineServer, pkg, renderPos } from './offlineTestKit';

const KASA = '33333333-3333-4333-8333-333333333333';
const FIRIN = yazdirmaPaketi.printers[0].id;
const FIS = `${KASA}:RECEIPT`;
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
async function sunucuda(n: number) {
  await baglan(srv);
  await waitFor(() => expect(srv.applied.filter((c) => c.type === 'PAY')).toHaveLength(n), slow);
  await waitFor(async () => expect(await kuyruk(factory)).toEqual([]), slow);
  expect(srv.paymentsByOp.size).toBe(n);
  return srv.applied.filter((c) => c.type === 'PAY').map(isaret);
}

it('tam ödeme: belirsiz fiş uyarısı para üstüyle aynı ekranda kalır, Enter yeni satışa geçer; fiş yinelenmez', async () => {
  await satis();
  const d = within(await pencere());
  await userEvent.click(d.getByRole('button', { name: '₺100,00 alındı' }));
  await userEvent.click(d.getByRole('button', { name: /^Ödemeyi al/ }));
  const paid = await screen.findByRole('dialog', { name: 'Ödeme alındı' }, slow);
  expect(within(paid).getByText(/Fiş sonucu belirsiz\. Tekrar basmadan önce yazıcıyı ve çekmeceyi kontrol edin\./)).toBeVisible();
  expect(within(paid).getByLabelText('Verilecek para üstü')).toHaveTextContent('₺25,00');
  await waitFor(() => expect(within(paid).getByRole('button', { name: /^Yeni satış/ })).toHaveFocus());
  await userEvent.keyboard('{Enter}');
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Ödeme alındı' })).toBeNull(), slow);
  expect(isler.map((j) => j.kind).sort()).toEqual(['KITCHEN', 'RECEIPT']);
  expect(await sunucuda(1)).toEqual([[FIS, `${FIRIN}:KITCHEN:2000`, 'DRAWER'].sort()]);
}, 60_000);

it('mutfak ve hesap fişi birlikte belirsizse iki uyarı da yazar', async () => {
  sonuc = () => BILINMIYOR;
  await satis();
  await userEvent.click(within(await pencere()).getByRole('button', { name: /^Ödemeyi al/ }));
  const paid = within(await screen.findByRole('dialog', { name: 'Ödeme alındı' }, slow));
  const uyari = paid.getByText(/Fiş sonucu belirsiz/);
  expect(uyari).toHaveTextContent('Mutfak fişinin sonucu belirsiz. Mutfakta kontrol edin.');
}, 60_000);

it('parçalı ödeme: çekmece uyarısı "alındı, kalan" bildirimiyle birlikte görünür; ikinci ödemede çekmece ayrıca açılır', async () => {
  await satis();
  const d = within(await pencere());
  const alan = d.getByRole('textbox', { name: 'Alınan nakit' });
  await userEvent.clear(alan);
  await userEvent.type(alan, '20');
  await userEvent.click(await d.findByRole('button', { name: /al, kalanı bırak/ }));
  const uyari = await screen.findByText(/Çekmecenin açıldığı doğrulanamadı\. Tekrar açmadan önce kontrol edin\./, undefined, slow);
  expect(uyari).toHaveTextContent(/Kuyruğa yazıldı: Nakit ₺20,00 alındı, kalan ₺55,00/);
  expect((await odemeler()).map((e) => e.pendingPaymentPrint?.map((p) => p.marks))).toEqual([[['DRAWER']]]);
  sonuc = () => ({ ok: true });
  await userEvent.click(within(await pencere()).getByRole('button', { name: /^Ödemeyi al/ }));
  const paid = within(await screen.findByRole('dialog', { name: 'Ödeme alındı' }, slow));
  expect(paid.queryByText(/belirsiz|doğrulanamadı/)).toBeNull();
  expect(isler.map((j) => j.kind).sort()).toEqual(['DRAWER', 'KITCHEN', 'RECEIPT']);
  expect(await sunucuda(2)).toEqual([['DRAWER', `${FIRIN}:KITCHEN:2000`].sort(), [FIS, 'DRAWER'].sort()]);
}, 60_000);

it('yazıcı kesin "basılmadı" derse kasiyere fişin bağlantı gelince basılacağı yazılır ve işaret gitmez', async () => {
  sonuc = (j) => (j.kind === 'KITCHEN' ? { ok: true } : { ok: false, code: 'PAPER_OUT', error: 'Yazıcıda kâğıt bitti.' });
  await satis();
  await userEvent.click(within(await pencere()).getByRole('button', { name: /^Ödemeyi al/ }));
  const paid = within(await screen.findByRole('dialog', { name: 'Ödeme alındı' }, slow));
  expect(paid.getByText(/Fiş kasadan basılamadı \(Kasa: Yazıcıda kâğıt bitti\.\)\. Bağlantı gelince basılacak\./)).toBeVisible();
  expect(await sunucuda(1)).toEqual([[`${FIRIN}:KITCHEN:2000`]]);
}, 60_000);

it('eşit bölme: her payın çekmece uyarısı bölme penceresinde kalır, sonraki pay sorunsuzsa kalkar', async () => {
  await satis();
  const bol = screen.getByRole('button', { name: 'Böl' });
  await waitFor(() => expect(bol).toBeEnabled(), slow);
  await userEvent.click(bol);
  const sor = await screen.findByRole('dialog', { name: 'Kaç kişiye bölünsün?' });
  await userEvent.type(within(sor).getByLabelText('Kişi sayısı'), '3{Enter}');
  const pay = async (kisi: string) => {
    const p = within(await screen.findByRole('dialog', { name: 'Eşit böl' }, slow));
    await p.findByText(kisi, undefined, slow);
    const dugme = p.getByRole('button', { name: 'Nakit · ₺25,00' });
    await waitFor(() => expect(dugme).toBeEnabled(), slow);
    await userEvent.click(dugme);
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'Nakit ile ödeme' }, slow)).getByRole('button', { name: /^Ödemeyi al/ }));
  };
  await pay('Kişi 1/3');
  const bolme = within(await screen.findByRole('dialog', { name: 'Eşit böl' }, slow));
  expect(await bolme.findByText(/Çekmecenin açıldığı doğrulanamadı/, undefined, slow)).toBeVisible();
  sonuc = () => ({ ok: true });
  await pay('Kişi 2/3');
  await within(await screen.findByRole('dialog', { name: 'Eşit böl' }, slow)).findByText('Kişi 3/3', undefined, slow);
  expect(within(screen.getByRole('dialog', { name: 'Eşit böl' })).queryByText(/doğrulanamadı/)).toBeNull();
  sonuc = () => BILINMIYOR;
  await pay('Kişi 3/3');
  const paid = within(await screen.findByRole('dialog', { name: 'Ödeme alındı' }, slow));
  expect(paid.getByText(/Fiş sonucu belirsiz/)).toBeVisible();
  const giden = await sunucuda(3);
  expect(giden.filter((m) => m.includes('DRAWER'))).toHaveLength(3);
  expect(giden.filter((m) => m.includes(FIS))).toHaveLength(1);
}, 90_000);

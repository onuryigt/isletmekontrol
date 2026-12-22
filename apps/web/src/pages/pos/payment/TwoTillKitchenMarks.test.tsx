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
    destinations: { [cay]: [{ stationId: 'b', printerIds: [BAR] }] },
    fallback: [{ stationId: 'f', printerIds: [FIRIN] }],
  }));
}

/** Ana kasada mutfağa gitmemiş ₺75,00 (tost + çay), kesinti sürüyor; yazıcı işi alır, sonucunu test verir. */
async function hesap() {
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

describe('ana kasa yalnız eksik fişi basar, çekmeceyi açmaz', () => {
  it.each([
    ['hiçbirini basamadı', [], ['hesap', 'mutfak Bar', 'mutfak Fırın']],
    ['yalnız mutfağı bastı', [FIRIN_1, BAR_1], ['hesap']],
    ['yalnız bir istasyonu bastı', [FIRIN_1], ['hesap', 'mutfak Bar']],
    ['mutfağı bastı, çekmeceyi açtı', [FIRIN_1, BAR_1, 'DRAWER'], ['hesap']],
    ['yalnız çekmeceyi açtı', ['DRAWER'], ['hesap', 'mutfak Bar', 'mutfak Fırın']],
    ['hesap fişini bastı, çekmeceyi açtı', [FIS, 'DRAWER'], ['mutfak Bar', 'mutfak Fırın']],
    ['hepsini bastı', [FIRIN_1, BAR_1, FIS, 'DRAWER'], []],
  ] as const)('ikinci kasa %s', async (_ad, isaretler, beklenen) => {
    const id = await hesap();
    const r = await ode(id, [...isaretler]);
    expect(r.body).toMatchObject({ result: 'accepted' });
    await yanitla();
    // Yanıtı kaybolan kayıt aynı numarayla yeniden gelir.
    expect((await ode(id, [...isaretler], 7500, 7500, r.opId)).body).toMatchObject({ result: 'duplicate' });
    await yanitla();
    expect(basilan.map(ad).sort()).toEqual([...beklenen]);
    expect(cekmece(basilan)).toEqual([]);
    expect(ozet(await odemeler(s.ana, id))).toEqual([[IKINCI, 7500]]);
    const hepsi = [FIRIN_1, BAR_1, FIS, ...(isaretler.includes('DRAWER' as never) ? ['DRAWER'] : [])].sort();
    expect(await bulutta()).toEqual([hepsi]);
  });
});

describe('geç yanıt yalnız kendi fişini etkiler', () => {
  it.each([
    ['PAPER_OUT', 'hesap', [BAR_1, FIRIN_1]],
    ['NO_PRINTER', 'hesap', [BAR_1, FIRIN_1]],
    ['COVER_OPEN', 'mutfak Bar', [FIRIN_1, FIS]],
    ['DRIVER_ERROR', 'mutfak Fırın', [BAR_1, FIS]],
  ] as const)('ana kasada %s geç gelir (%s)', async (code, kim, kalan) => {
    const id = await hesap();
    await ode(id, []);
    // Üç işin de sonucu belirsiz: hiçbiri yinelenmez, ikisi de kasiyere yazar.
    const jobs = await yanitla(() => ({ ok: false, code: 'DELIVERY_UNKNOWN' }));
    expect(jobs.map(ad).sort()).toEqual(['hesap', 'mutfak Bar', 'mutfak Fırın']);
    await waitFor(() => expect(s.ana.q.getAllByText(/belirsiz/i).length).toBeGreaterThan(0), UZUN);
    yaz(jobs, (j) => (ad(j) === kim ? { ok: false, code } : { ok: true }));
    expect(await bulutta()).toEqual([[...kalan].sort()]);
    expect(await yanitla()).toEqual([]);
  });
});

describe('ana kasa sayfası basarken kapanır', () => {
  it('yeniden açılışta fiş çıkmaz, kasiyer uyarılır; geç "kâğıt bitti" yalnız hesap fişini buluta bırakır', async () => {
    const id = await hesap();
    await ode(id, []);
    await bekle(80);
    const jobs = s.kabuk.tutulan.splice(0);
    expect(jobs).toHaveLength(3);
    s.ana.kapat();
    await bekle(300);
    s.ana = s.yenidenAc(s.ana);
    await waitFor(() => expect(uyarilar(s.ana).join('\n')).toMatch(/Ödeme fişi belirsiz.*Mutfakta kontrol edin/), UZUN);
    await bekle(500);
    expect(s.kabuk.tutulan).toEqual([]);
    const gec = () => yaz(jobs, (j) => (j.kind === 'RECEIPT' ? { ok: false, code: 'PAPER_OUT' } : { ok: true }));
    // Test ortamında kapanan sayfanın yoklaması sürer ve ilk yazılanı siler; gerçekte sayfa ölüdür. Yanıt onun ardından yeniden yazılır.
    gec();
    await bekle(800);
    gec();
    expect(await bulutta()).toEqual([[BAR_1, FIRIN_1].sort()]);
  });
});

describe('paylar', () => {
  it('ikinci kasadan üç pay: mutfak ilk payda bir kez, hesap fişi son payda bir kez ve bütün payları yazar', async () => {
    const id = await hesap();
    for (const kalan of [7500, 5000, 2500]) {
      expect((await ode(id, [], 2500, kalan)).body).toMatchObject({ result: 'accepted' });
      await yanitla();
    }
    expect(basilan.map(ad)).toEqual(['mutfak Fırın', 'mutfak Bar', 'hesap']);
    expect(cekmece(basilan)).toEqual([]);
    const metin = JSON.stringify(basilan[2].document);
    expect(metin.match(/25,00/g)!.length).toBeGreaterThanOrEqual(3);
    expect(await bulutta(3)).toEqual([[BAR_1, FIRIN_1].sort(), [], [FIS]]);
  });

  it('ilk payın mutfak fişi basılırken gelen ikinci pay onu yeniden basmaz', async () => {
    const id = await hesap();
    expect((await ode(id, [], 2500, 7500)).body).toMatchObject({ result: 'accepted' });
    await bekle(80);
    expect(s.kabuk.tutulan.map(ad).sort()).toEqual(['mutfak Bar', 'mutfak Fırın']);
    expect((await ode(id, [], 2500, 5000)).body).toMatchObject({ result: 'accepted' });
    await yanitla();
    await yanitla();
    expect(basilan.map(ad).sort()).toEqual(['mutfak Bar', 'mutfak Fırın']);
    expect(await bulutta(2)).toEqual([[BAR_1, FIRIN_1].sort(), []]);
  });

  it('ana kasa ₺25,00 alır, kalanı ikinci kasa öder: mutfak yinelenmez, çekmece yalnız ana kasanın payında açılır, fiş iki payı da yazar', async () => {
    const id = await hesap();
    await nakitAl(s.ana, '25');
    await yanitla();
    await pencereKapandi(s.ana);
    expect(basilan.map(ad).sort()).toEqual(['mutfak Bar', 'mutfak Fırın', 'çekmece'].sort());
    expect(await kesinKayit(s, id, IKINCI, 5000, 5000)).toMatchObject({ result: 'accepted' });
    const son = await yanitla();
    expect(son.map(ad)).toEqual(['hesap']);
    expect(cekmece(basilan).map(ad)).toEqual(['çekmece']);
    const metin = JSON.stringify(son[0].document);
    for (const t of ['25,00', '50,00', '75,00']) expect(metin).toContain(t);
    expect(await bulutta(2)).toEqual([[BAR_1, FIRIN_1, 'DRAWER'].sort(), [FIS, 'DRAWER'].sort()]);
  });
});

describe('işaret sınırı (40)', () => {
  const cok = (n: number) => Array.from({ length: n }, (_, i) => `0c000000-0000-4000-8000-${String(i + 100).padStart(12, '0')}:KITCHEN:1000`);
  it('birleşik işaretler tam 40 olunca eksik fişler basılır ve buluta 40 işaret gider', async () => {
    const id = await hesap();
    await ode(id, cok(37));
    await yanitla();
    expect(basilan.map(ad).sort()).toEqual(['hesap', 'mutfak Bar', 'mutfak Fırın']);
    expect((await bulutta())[0]).toHaveLength(40);
  });
  it('41 olacaksa hiçbir ek fiş başlamaz, basılmayanlar adıyla yazılır, gelen işaretler korunur', async () => {
    const id = await hesap();
    const gelen = cok(38);
    expect((await ode(id, gelen)).body).toMatchObject({ result: 'accepted' });
    await yanitla();
    expect(basilan).toEqual([]);
    await waitFor(() => expect(uyarilar(s.ana).join('\n')).toMatch(/Fırın, Bar, Kasa yazıcısı basılamadı; bu fiş internet gelince basılacak/), UZUN);
    expect(await bulutta()).toEqual([[...gelen].sort()]);
  });
  it('41 işaretli kayıt kabul edilmez, ödeme ana kasaya yazılmaz', async () => {
    const id = await hesap();
    expect(await ode(id, cok(41))).toMatchObject({ status: 400 });
    await bekle(200);
    expect(await odemeler(s.ana, id)).toEqual([]);
    expect(s.kabuk.tutulan).toEqual([]);
  });
});

import { act, fireEvent, within, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { createPosDb } from '../offline/idb';
import { HubLink } from '../offline/hub/link';
import type { StateBroadcast } from '../offline/hub/protocol';
import { HUB_KEYS } from '../offline/hub/channel';
import { PrintReviews } from '../offline/printReview';
import { ITEM_TOST, pkg } from '../offlineTestKit';
import { ANA, adisyon, kes, kesinKayit, uyarilar, anaKasayiKes, bekle, bekleyeniAc, nakitAl, nakitPenceresi, odemeler, type Sahne, sahne, kartSahnesi, UCUNCU, IKINCI, KART, istek, gonder, ayir } from '../twoTillTestKit';

vi.setConfig({ testTimeout: 120_000 });
const UZUN = { timeout: 30_000 };
let s: Sahne;
afterEach(() => s?.bitir());

async function ac(): Promise<string> {
  s = await sahne({ ikinci: true });
  const id = crypto.randomUUID();
  await s.srv.fetchImpl('/api/pos/tickets', { method: 'POST', body: JSON.stringify({ id, clientOpId: crypto.randomUUID() }) });
  s.srv.otherDevice(id, { type: 'ADD_ITEM', menuItemId: ITEM_TOST, quantity: 1 });
  await bekleyeniAc(s.ana, '₺60,00');
  await bekleyeniAc(s.ikinci!, '₺60,00');
  await anaKasayiKes(s);
  return id;
}

it('kart ayırması ana kasada tahsilata dönüşmez, başka kasanın nakdini durdurur', async () => {
  const id = await ac();
  const opId = crypto.randomUUID();
  const ask = (cloudPhase: string) => gonder(s, istek(id, IKINCI, {
    tutar: 2000, kalan: 6000, ayir: true, opId, ek: { cloudPhase, paymentMethodId: KART },
  }));
  expect((await ask('hold')).body).toMatchObject({ result: 'accepted', cloudHeld: true });
  // İlk yanıt kaybolduysa aynı ayırma ikinci kilit oluşturmadan doğrulanmalı.
  expect((await ask('hold')).body).toMatchObject({ result: 'accepted', cloudHeld: true });
  for (const [terminal, amount] of [[UCUNCU, 2000], [IKINCI, 1000]] as const) {
    const other = await gonder(s, istek(id, terminal, {
      tutar: amount, kalan: 6000, ayir: true, opId, ek: { cloudPhase: 'hold', paymentMethodId: KART },
    }));
    expect(other.body).toMatchObject({ result: 'rejected' });
  }
  await ask('check');
  const result = (terminalId: string, tutar: number) => gonder(s, istek(id, terminalId, {
    tutar, kalan: 6000, ayir: true, opId,
    ek: { cloudPhase: 'result', paymentMethodId: KART, cloudResult: { status: 'REJECTED' } },
  }));
  expect((await result(UCUNCU, 2000)).body).toMatchObject({ result: 'rejected' });
  expect((await result(IKINCI, 1000)).body).toMatchObject({ result: 'rejected' });
  const db = createPosDb(s.ana.depo);
  try {
    const fresh = new PrintReviews(db, id => id);
    expect(await fresh.interrupted(ANA)).toMatchObject([
      { ticketId: id, opId, originTerminalId: IKINCI, amount: 2000, card: true, confirmation: true },
    ]);
  } finally { db.close(); }
  expect(await ayir(s, id, UCUNCU, 6000, 6000)).toMatchObject({ result: 'rejected', paymentUncertain: true });
  expect(await odemeler(s.ana, id)).toEqual([]);
  expect((await result(IKINCI, 2000)).body).toMatchObject({ result: 'accepted' });
  expect((await ask('hold')).body).toMatchObject({ result: 'rejected' });
  expect(await ayir(s, id, UCUNCU, 6000, 6000)).toMatchObject({ result: 'accepted' });
});

it('ikinci kasa kartla tahsil edince ana kasa sonucu doğrulayana kadar nakit alamaz', async () => {
  const id = await ac();
  await bekle(4_000);
  fireEvent.click(within(await nakitPenceresi(s.ikinci!, 'Kredi kartı')).getByRole('button', { name: 'Cihazda onaylandı, kaydet' }));
  await waitFor(() => expect(s.srv.tickets.get(id)!.payments).toHaveLength(1), UZUN);
  expect(await ayir(s, id, UCUNCU, 6000, 6000)).toMatchObject({ result: 'rejected', paymentUncertain: true });
  expect(await odemeler(s.ana, id)).toEqual([]);
});

it('bilinmeyen hesap, eski kalan ve ayırma olmayan kart iletisi para veya kilit oluşturmaz', async () => {
  const id = await ac();
  const ask = (ticketId: string, kalan: number, ayir: boolean) => gonder(s, istek(ticketId, IKINCI, {
    tutar: 2000, kalan, ayir, ek: { cloudPhase: 'hold', paymentMethodId: KART },
  }));
  expect((await ask(crypto.randomUUID(), 6000, true)).body).toMatchObject({ result: 'rejected' });
  expect((await ask(id, 7000, true)).body).toMatchObject({ result: 'rejected' });
  expect((await ask(id, 6000, false)).status).toBe(400);
  expect(await ayir(s, id, UCUNCU, 6000, 6000)).toMatchObject({ result: 'accepted' });
  expect(await odemeler(s.ana)).toEqual([]);
});

it('ikinci kasada mobil ödeme de önce ana kasada aynı hesabı ayırır', async () => {
  const mobil = { ...pkg.paymentMethods[1], kind: 'MOBILE' as const, name: 'Mobil', id: crypto.randomUUID() };
  const eski = pkg.paymentMethods.splice(1, 1, mobil);
  try {
    const id = await ac();
    await bekle(4_000);
    fireEvent.click(s.ikinci!.q.getByRole("button", { name: "Ödeme ekranı" }));
    fireEvent.click(within(await nakitPenceresi(s.ikinci!, 'Mobil')).getByRole('button', { name: 'Cihazda onaylandı, kaydet' }));
    await waitFor(() => expect(s.srv.tickets.get(id)!.payments).toHaveLength(1), UZUN);
    expect(await ayir(s, id, UCUNCU, 6000, 6000)).toMatchObject({ result: 'rejected' });
    expect(await odemeler(s.ana, id)).toEqual([]);
  } finally {
    pkg.paymentMethods.splice(1, 1, ...eski);
  }
});

it('ikinci kasada kesintide sonradan eşlenecek kartla tahsilat başlatılamaz', async () => {
  s = await sahne({ ikinci: true, kartSonra: true });
  await kes(s);
  const id = await adisyon(s.ikinci!, ['Tost'], '₺60,00');
  const button = s.ikinci!.q.queryByRole('button', { name: 'Kredi kartı ile öde' });
  if (button) expect(button).toBeDisabled();
  expect(s.ikinci!.q.getByRole('button', { name: 'Nakit ile öde' })).toBeEnabled();
  expect(await odemeler(s.ikinci!, id)).toEqual([]);
});

it('ana kasa bağlantısı kopunca bilinen nakit sunucuya ulaşmadan tam kart tahsilatı yapılamaz', async () => {
  const id = await ac();
  expect(await kesinKayit(s, id, UCUNCU, 2000, 6000)).toMatchObject({ result: 'accepted' });
  await bekle(4_000);
  s.kabuk.uygulamaKapandi();
  localStorage.setItem('ik.hub.relay.link', '');
  await bekle(20_000);
  fireEvent.click(within(await nakitPenceresi(s.ikinci!, 'Kredi kartı')).getByRole('button', { name: 'Cihazda onaylandı, kaydet' }));
  await waitFor(() => expect(uyarilar(s.ikinci!).join(' ')).toMatch(/Başka kasada bu hesaptan ödeme alınmış/), UZUN);
  expect(s.srv.tickets.get(id)!.payments).toEqual([]);
});

async function karttanSonraKalanNakit() {
  const id = await ac();
  await bekle(4000);
  const k = s.ikinci!;
  fireEvent.click(k.q.getByRole('button', { name: 'Ödeme ekranı' }));
  for (const n of ['2', '0']) fireEvent.click(k.q.getAllByRole('button').find((b: HTMLElement) => b.textContent === n)!);
  fireEvent.click(within(await nakitPenceresi(k, 'Kredi kartı')).getByRole('button', { name: 'Cihazda onaylandı, kaydet' }));
  await waitFor(() => expect(s.srv.tickets.get(id)?.paidTotal).toBe(2000), UZUN);
  await bekle(3000);
  expect(s.kabuk.yayin(id)?.paid).toBe(2000);
  expect(await ayir(s, id, UCUNCU, 6000, 6000)).toMatchObject({ result: 'rejected' });
  expect(await ayir(s, id, UCUNCU, 4000, 4000)).toMatchObject({ result: 'accepted' });
  return id;
}

it('ikinci kasada 20 TL karttan sonra ana kasa 60 yerine yalnız kalan 40 TL için izin verir', async () => {
  const id = await karttanSonraKalanNakit();
  const db = createPosDb(s.ana.depo);
  try {
    const [op] = s.srv.paymentsByOp.keys();
    const key = 'hubChecks:' + ANA;
    expect(await db.get('meta', key)).toMatchObject([{ opId: op, ticketId: id }]);
    const fetch = s.srv.fetchImpl;
    let checked = false;
    s.srv.fetchImpl = async (url, init) => {
      if (String(url).endsWith('/ops/' + op)) checked = true;
      return fetch(url, init);
    };
    s.ana.ag.kopuk = false;
    await waitFor(async () => expect(await db.get('meta', key)).toEqual([]), { timeout: 60_000 });
    expect(checked).toBe(true);
    expect(s.srv.paymentsByOp.size).toBe(1);
    await waitFor(() => expect(s.ana.q.getByLabelText('Kalan')).toHaveTextContent('₺40,00'), UZUN);
    await nakitAl(s.ana);
    await waitFor(() => expect(s.srv.tickets.get(id)).toMatchObject({
      status: 'PAID', remaining: 0, paidTotal: 6000,
      payments: [{ kind: 'CARD', amount: 2000 }, { kind: 'CASH', amount: 4000 }],
    }), UZUN);
    expect(s.srv.paymentsByOp.size).toBe(2);
    expect(await odemeler(s.ana, id)).toEqual([]);
  } finally { db.close(); }
});

it.each([[true, 403], [false, 403], [true, 409], [false, 409]] as const)('harici cihaz %s, %i sonrası yalnız çekim onaylanmamışsa kilit kalkar', async (harici, status) => {
  const eski = pkg.paymentMethods[1];
  if (!harici) pkg.paymentMethods[1] = { ...eski, terminalType: 'CARD', terminalAvailable: true };
  try {
    const id = await ac();
    await bekle(4000);
    const fetch = s.srv.fetchImpl;
    let rejected = false;
    s.srv.fetchImpl = async (url, init) => {
      if (String(url).endsWith('/commands') && String(init?.body).includes('"PAY"')) {
        rejected = true;
        return new Response(JSON.stringify({ statusCode: status, code: status === 409 ? 'TICKET_VERSION' : 'FORBIDDEN', message: 'Bu yöntem kapalı.' }), { status, headers: { 'Content-Type': 'application/json' } });
      }
      return fetch(url, init);
    };
    fireEvent.click(within(await nakitPenceresi(s.ikinci!, 'Kredi kartı')).getByRole('button', { name: harici ? 'Cihazda onaylandı, kaydet' : 'Terminale gönder' }));
    await waitFor(() => expect(rejected).toBe(true), UZUN);
    await bekle(3000);
    expect(await ayir(s, id, UCUNCU, 6000, 6000)).toMatchObject({ result: harici ? 'rejected' : 'accepted' });
    expect(s.srv.tickets.get(id)?.paidTotal).toBe(0);
  } finally { pkg.paymentMethods[1] = eski; }
});

it('kartı cihazda çekme talimatı açılmadan hesap ayrılır, çekim yapılmadıysa serbest kalır', async () => {
  const id = await ac();
  await bekle(4000);
  const dialog = await nakitPenceresi(s.ikinci!, 'Kredi kartı');
  const db = createPosDb(s.ikinci!.depo);
  try {
    const reviews = new PrintReviews(db, id => id);
    expect(await reviews.interrupted(IKINCI)).toMatchObject([
      { ticketId: id, methodId: KART, amount: 6000, card: true, confirmation: true, external: 'ASK' },
    ]);
    await expect(reviews.verify(IKINCI, id)).rejects.toThrow();
  } finally { db.close(); }
  expect(await ayir(s, id, UCUNCU, 6000, 6000)).toMatchObject({ result: 'rejected', paymentUncertain: true });
  fireEvent.click(within(dialog).getByRole('button', { name: /Çekim yapılmadı/ }));
  await bekle(1000);
  expect(await ayir(s, id, UCUNCU, 6000, 6000)).toMatchObject({ result: 'accepted' });
  expect(s.srv.tickets.get(id)?.paidTotal).toBe(0);
});

it('karttan sonra nakitle kapanan adisyonun fişi iki yöntemi ayrı gösterir ve tekrar basılmaz', async () => {
  const id = await karttanSonraKalanNakit();
  const opId = crypto.randomUUID();
  expect(await kesinKayit(s, id, UCUNCU, 4000, 4000, opId)).toMatchObject({ result: 'accepted' });
  expect(await kesinKayit(s, id, UCUNCU, 4000, 4000, opId)).toMatchObject({ result: 'duplicate' });
  expect(s.kabuk.fisler).toHaveLength(1);
  const rows = s.kabuk.fisler[0].document?.lines.map(line => JSON.stringify(line)) ?? [];
  expect(rows.filter(r => r.includes('Kredi kartı'))).toHaveLength(1);
  expect(rows.find(r => r.includes('Kredi kartı'))).toContain('20,00');
  expect(rows.filter(r => r.includes('Nakit'))).toHaveLength(1);
  expect(rows.find(r => r.includes('Nakit'))).toContain('40,00');
});

it('tek kasada kart kaydı ve sorgu yanıtı kaybolduğunda ilk anahtar yeniden açılışa kalır', async () => {
  s = await sahne();
  const id = crypto.randomUUID();
  await s.srv.fetchImpl('/api/pos/tickets', { method: 'POST', body: JSON.stringify({ id, clientOpId: crypto.randomUUID() }) });
  s.srv.otherDevice(id, { type: 'ADD_ITEM', menuItemId: ITEM_TOST, quantity: 1 });
  await bekleyeniAc(s.ana, '₺60,00');
  const fetch = s.srv.fetchImpl;
  const keys: string[] = [];
  s.srv.fetchImpl = async (url, init) => {
    if (String(init?.body).includes('"PAY"')) {
      keys.push(JSON.parse(String(init!.body)).clientOpId);
      s.srv.net.down = true;
      throw new TypeError('Yanıt alınamadı');
    }
    return fetch(url, init);
  };
  fireEvent.click(within(await nakitPenceresi(s.ana, 'Kredi kartı')).getByRole('button', { name: /Cihazda onaylandı/ }));
  await waitFor(() => expect(keys).toHaveLength(1), UZUN);
  const db = createPosDb(s.ana.depo);
  try {
    await waitFor(async () => expect(await db.get('meta', 'lostOps')).toMatchObject([{ opId: keys[0] }]), UZUN);
    await bekle(500);
    const reviews = new PrintReviews(db, value => value);
    expect(await reviews.interrupted(ANA)).toMatchObject([{ ticketId: id, opId: keys[0], external: 'CHARGED',
      amount: 6000, methodId: KART, recovery: { mode: 'FULL' } }]);
    await expect(reviews.verify(ANA, id)).rejects.toThrow();
    // Ağ tekrarları aynı işlem numarasını taşır.
    expect(new Set(keys)).toEqual(new Set([keys[0]]));
    expect(s.srv.paymentsByOp.size).toBe(0);
  } finally { db.close(); }
});

it('kart penceresi açıkken internet kesilirse bağlantı kurulduğunda ana kasa yeni nakdi durdurur', async () => {
  s = await kartSahnesi();
  const id = crypto.randomUUID();
  await s.srv.fetchImpl('/api/pos/tickets', { method: 'POST', body: JSON.stringify({ id, clientOpId: crypto.randomUUID() }) });
  s.srv.otherDevice(id, { type: 'ADD_ITEM', menuItemId: ITEM_TOST, quantity: 1 });
  await bekleyeniAc(s.ikinci!, '₺60,00');
  await bekleyeniAc(s.ana, '₺60,00');
  const dialog = await nakitPenceresi(s.ikinci!, 'Kredi kartı');
  s.srv.net.down = true;
  fireEvent.click(within(dialog).getByRole('button', { name: /Cihazda onaylandı/ }));
  const db = createPosDb(s.ana.depo);
  try {
    const rows = new PrintReviews(db, value => value);
    await waitFor(async () => expect(await rows.interrupted(ANA)).toMatchObject([
      { ticketId: id, amount: 6000, originTerminalId: IKINCI, methodId: KART },
    ]), UZUN);
    expect(await ayir(s, id, UCUNCU, 6000, 6000)).toMatchObject({ result: 'rejected', paymentUncertain: true });
    expect(s.srv.paymentsByOp.size).toBe(0);
    expect(await odemeler(s.ana, id)).toEqual([]);
  } finally { db.close(); }
});

it('başka sekme çekimi kaydedince eski pencereden çekim yapılmadı denilse de ayırma korunur', async () => {
  const id = await ac();
  await bekle(4000);
  const dialog = await nakitPenceresi(s.ikinci!, 'Kredi kartı');
  const db = createPosDb(s.ikinci!.depo);
  try {
    const reviews = new PrintReviews(db, key => key);
    const [ask] = await reviews.interrupted(IKINCI);
    expect(ask).toMatchObject({ ticketId: id, external: 'ASK', reservedHub: true });
    await reviews.markCharged(ask);
    fireEvent.click(within(dialog).getByRole('button', { name: /Çekim yapılmadı/ }));
    await bekle(7000);
    const main = createPosDb(s.ana.depo);
    try {
      const hub = new PrintReviews(main, key => key);
      await waitFor(async () => expect(await hub.interrupted(ANA)).toMatchObject([
        { opId: ask.opId, external: 'CHARGED', originTerminalId: IKINCI },
      ]), UZUN);
    } finally { main.close(); }
    expect(await reviews.interrupted(IKINCI)).toMatchObject([{ opId: ask.opId, external: 'CHARGED' }]);
    expect(await ayir(s, id, UCUNCU, 6000, 6000)).toMatchObject({ result: 'rejected', paymentUncertain: true });
  } finally { db.close(); }
});

it('bildirilen çekim ana kasada saklanır, eski ekrandan para alınmadı denemez', async () => {
  const id = await ac();
  const opId = crypto.randomUUID();
  const ask = (cloudPhase: string, terminal = IKINCI, tutar = 2000) => gonder(s, istek(id, terminal, {
    tutar, kalan: 6000, ayir: true, opId, ek: { cloudPhase, paymentMethodId: KART },
  }));
  expect((await ask('hold')).body).toMatchObject({ result: 'accepted' });
  const db = createPosDb(s.ana.depo);
  try {
    const fresh = new PrintReviews(db, id => id);
    const [old] = await act(() => fresh.interrupted(ANA));
    for (const reply of [await ask('charged', UCUNCU), await ask('charged', IKINCI, 1000), await ask('notice', UCUNCU), await ask('notice', IKINCI, 1000)]) {
      expect(reply.body).toMatchObject({ result: 'rejected' });
    }
    expect((await act(() => fresh.interrupted(ANA)))[0].external).toBeUndefined();
    for (let i = 0; i < 2; i++) expect((await ask('charged')).body).toMatchObject({ result: 'accepted', cloudHeld: true });
    await act(async () => {
      expect(await fresh.interrupted(ANA)).toMatchObject([{ opId, originTerminalId: IKINCI, originTerminalName: 'Kasa 2', external: 'CHARGED' }]);
      await expect(fresh.remove(ANA, opId, old)).rejects.toMatchObject({ code: 'POS_PAY_REVIEW' });
      await expect(fresh.deferAbandon(old, old.membershipId)).rejects.toMatchObject({ code: 'POS_PAY_REVIEW' });
    });
    expect(await ayir(s, id, UCUNCU, 6000, 6000)).toMatchObject({ result: 'rejected', paymentUncertain: true });
    expect(await odemeler(s.ana, id)).toEqual([]);
  } finally { db.close(); }
});

it('reddedilen ayırma için gelen iptal bildirimi bir kez kayda alınır ve yeniden kilitlemez', async () => {
  const id = await ac();
  const opId = crypto.randomUUID();
  const message = (phase: 'hold' | 'result', kalan: number, terminal = IKINCI, status = 'REJECTED') =>
    gonder(s, istek(id, terminal, { tutar: 2000, kalan, ayir: true, opId, ek: {
      cloudPhase: phase, paymentMethodId: KART,
      ...(phase === 'result' && { cloudResult: status === 'REJECTED' ? { status } :
        { status, paymentId: crypto.randomUUID(), version: 2, remaining: 4000 } }),
    } }));
  expect((await message('hold', 7000)).body).toMatchObject({ result: 'rejected' });
  expect((await message('result', 7000, IKINCI, 'SUCCESS')).body).toMatchObject({ result: 'rejected' });
  for (let i = 0; i < 2; i++) expect((await message('result', 7000)).body).toMatchObject({ result: 'accepted', cloudHeld: true });
  expect((await message('result', 7000, UCUNCU)).body).toMatchObject({ result: 'rejected' });
  expect((await message('hold', 6000)).body).toMatchObject({ result: 'rejected' });
  expect(await ayir(s, id, UCUNCU, 6000, 6000)).toMatchObject({ result: 'accepted' });
  expect(await odemeler(s.ana)).toEqual([]);
});

it('ana kasadan ilk kart bağlantısı alınmadan ikinci kasada harici çekim başlatılmaz', async () => {
  const ready = vi.spyOn(HubLink.prototype, 'onlineHoldReady', 'get').mockReturnValue(false);
  try {
    s = await sahne({ ikinci: true });
    const id = crypto.randomUUID();
    await s.srv.fetchImpl('/api/pos/tickets', { method: 'POST', body: JSON.stringify({ id, clientOpId: crypto.randomUUID() }) });
    s.srv.otherDevice(id, { type: 'ADD_ITEM', menuItemId: ITEM_TOST, quantity: 1 });
    const second = s.ikinci!;
    await bekleyeniAc(second, '₺60,00');
    const card = await second.q.findByRole('button', { name: 'Kredi kartı ile öde' });
    await waitFor(() => expect(card).toBeEnabled(), UZUN);
    fireEvent.click(card);
    await waitFor(() => expect(uyarilar(second).join(' ')).toMatch(/Kart çekmeyin/i), UZUN);
    expect(second.q.queryByRole('dialog', { name: 'Kredi kartı ile ödeme' })).toBeNull();
    expect(s.srv.paymentsByOp.size).toBe(0);
  } finally {
    ready.mockRestore();
  }
});

it.each([true, false])('iki kasa çevrimiçiyken ikinci kasanın belirsiz çekimi ana kasada tekrar tahsilatı engeller (önceden açık: %s)', async opened => {
  s = await kartSahnesi();
  const id = crypto.randomUUID();
  await s.srv.fetchImpl('/api/pos/tickets', { method: 'POST', body: JSON.stringify({ id, clientOpId: crypto.randomUUID() }) });
  s.srv.otherDevice(id, { type: 'ADD_ITEM', menuItemId: ITEM_TOST, quantity: 1 });
  await bekleyeniAc(s.ikinci!, '₺60,00');
  if (opened) await bekleyeniAc(s.ana, '₺60,00');
  const fetch = s.srv.fetchImpl;
  const keys = new Set<string>();
  s.srv.fetchImpl = async (url, init) => {
    if (String(init?.body).includes('"PAY"')) {
      keys.add(JSON.parse(String(init!.body)).clientOpId);
      throw new TypeError('Ödeme yanıtı kayboldu');
    }
    return fetch(url, init);
  };
  fireEvent.click(within(await nakitPenceresi(s.ikinci!, 'Kredi kartı')).getByRole('button', { name: /Cihazda onaylandı/ }));
  const db = createPosDb(s.ana.depo);
  try {
    const rows = new PrintReviews(db, value => value);
    await waitFor(() => expect(keys.size).toBe(1), UZUN);
    await waitFor(async () => expect(await rows.interrupted(ANA)).toMatchObject([
      { opId: [...keys][0], ticketId: id, originTerminalId: IKINCI, amount: 6000, external: 'CHARGED' },
    ]), { timeout: 15000 });
    await act(async () => { await expect(rows.verify(ANA, id)).rejects.toThrow(); });
    if (!opened) await bekleyeniAc(s.ana, '₺60,00');
    await nakitAl(s.ana);
    await waitFor(() => expect(uyarilar(s.ana).join(' ')).toMatch(/kontrol|belirsiz|doğrula/i));
    await bekle(500);
    expect(s.srv.net.down).toBeFalsy();
    expect(s.srv.paymentsByOp.size).toBe(0);
    expect(keys.size).toBe(1);
  } finally { db.close(); }
});

it.each([true, false])('çevrimiçi kart onayından önce ana kasa kilitlenir, vazgeçince açılır (açık: %s)', async opened => {
  s = await sahne({ ikinci: true });
  const id = crypto.randomUUID();
  await s.srv.fetchImpl('/api/pos/tickets', { method: 'POST', body: JSON.stringify({ id, clientOpId: crypto.randomUUID() }) });
  s.srv.otherDevice(id, { type: 'ADD_ITEM', menuItemId: ITEM_TOST, quantity: 1 });
  await bekleyeniAc(s.ikinci!, '₺60,00');
  if (opened) await bekleyeniAc(s.ana, '₺60,00');
  await bekle(3000);
  const dialog = await nakitPenceresi(s.ikinci!, 'Kredi kartı');
  const db = createPosDb(s.ana.depo);
  try {
    const reviews = new PrintReviews(db, value => value);
    await act(async () => { await expect(reviews.verify(ANA, id)).rejects.toMatchObject({ code: 'POS_PAY_REVIEW' }); });
    expect(await reviews.interrupted(ANA)).toMatchObject([{ ticketId: id, originTerminalId: IKINCI, amount: 6000 }]);
    fireEvent.click(within(dialog).getByRole('button', { name: /Çekim yapılmadı/ }));
    await waitFor(async () => expect(await reviews.interrupted(ANA)).toEqual([]), UZUN);
    expect(s.srv.tickets.get(id)?.paidTotal).toBe(0);
  } finally { db.close(); }
});

it('çevrimiçi kart iki dokunuşta yalnız bir kez tahsil edilir, ana kasada ek fiş üretmez', async () => {
  s = await sahne({ ikinci: true });
  const id = crypto.randomUUID();
  await s.srv.fetchImpl('/api/pos/tickets', { method: 'POST', body: JSON.stringify({ id, clientOpId: crypto.randomUUID() }) });
  s.srv.otherDevice(id, { type: 'ADD_ITEM', menuItemId: ITEM_TOST, quantity: 1 });
  await bekleyeniAc(s.ikinci!, '₺60,00');
  await bekle(3000);
  const dialog = await nakitPenceresi(s.ikinci!, 'Kredi kartı');
  const db = createPosDb(s.ana.depo);
  try {
    const rows = new PrintReviews(db, value => value);
    const [hold] = await rows.interrupted(ANA);
    expect(hold).toMatchObject({ ticketId: id, originTerminalId: IKINCI, amount: 6000 });
    const ok = within(dialog).getByRole('button', { name: /Cihazda onaylandı/ });
    fireEvent.click(ok);
    fireEvent.click(ok);
    await waitFor(() => expect(s.srv.tickets.get(id)?.paidTotal).toBe(6000), UZUN);
    await waitFor(async () => expect(await rows.interrupted(ANA)).toEqual([]), UZUN);
    expect([...s.srv.paymentsByOp.keys()]).toEqual([hold.opId]);
    expect(s.srv.tickets.get(id)?.payments).toHaveLength(1);
    expect(s.kabuk.fisler).toHaveLength(0);
  } finally { db.close(); }
});

it('kaynak kasa cihaz iadesini bildirince on dakika sonra ana kasada kilit kalmaz', async () => {
  s = await sahne({ ikinci: true });
  const id = crypto.randomUUID();
  await s.srv.fetchImpl('/api/pos/tickets', { method: 'POST', body: JSON.stringify({ id, clientOpId: crypto.randomUUID() }) });
  s.srv.otherDevice(id, { type: 'ADD_ITEM', menuItemId: ITEM_TOST, quantity: 1 });
  const source = s.ikinci!;
  await bekleyeniAc(source, '₺60,00');
  await bekleyeniAc(s.ana, '₺60,00');
  await bekle(3000);
  const fetch = s.srv.fetchImpl;
  let opId = '';
  let abandoned = false;
  s.srv.fetchImpl = async (url, init) => {
    if (String(init?.body).includes('"PAY"')) {
      opId = JSON.parse(String(init?.body)).clientOpId;
      const ticket = s.srv.tickets.get(id)!;
      s.srv.tickets.set(id, { ...ticket, version: ticket.version + 1, status: 'CANCELLED' });
      throw new TypeError('Yanıt alınamadı');
    }
    if (opId && String(url).endsWith('/ops/' + opId + '/abandon')) abandoned = true;
    if (opId && String(url).includes('/ops/' + opId)) {
      return Response.json({ clientOpId: opId, applied: false, ...(abandoned ? { ticketId: id, abandoned: { at: new Date().toISOString() } } : {}) });
    }
    return fetch(url, init);
  };
  const db = createPosDb(s.ana.depo);
  const second = createPosDb(source.depo);
  try {
    const main = new PrintReviews(db, value => value);
    const reviews = new PrintReviews(second, value => value);
    fireEvent.click(within(await nakitPenceresi(source, 'Kredi kartı')).getByRole('button', { name: /Cihazda onaylandı/ }));
    await waitFor(() => expect(opId).not.toBe(''), UZUN);
    await waitFor(async () => expect(await main.interrupted(ANA)).toMatchObject([{ opId, external: 'CHARGED' }]), UZUN);
    s.ileri(180000);
    source.kapat();
    const next = s.yenidenAc(source);
    fireEvent.click(await next.q.findByRole('button', { name: 'Kontrol et' }, UZUN));
    fireEvent.click(await next.q.findByRole('button', { name: 'Cihazdaki iptal veya iadeyi bildir' }));
    fireEvent.click(await next.q.findByRole('button', { name: /Cihaz fişini kontrol ettim/ }));
    await waitFor(() => expect(abandoned).toBe(true), UZUN);
    await waitFor(async () => expect(await reviews.interrupted(IKINCI)).toEqual([]), UZUN);
    s.ileri(600000);
    await waitFor(async () => expect(await main.interrupted(ANA)).toEqual([]), UZUN);
    await expect(main.verify(ANA, id)).resolves.toBeUndefined();
    expect(s.srv.paymentsByOp.size).toBe(0);
    expect(s.kabuk.fisler).toHaveLength(0);
  } finally { db.close(); second.close(); }
});

it('indirim sonrası bildirilen cihaz iadesi aynı ekranda yalnız ilgili belirsizlik uyarısını kaldırır', async () => {
  const id = await ac();
  await bekle(4000);
  const source = s.ikinci!;
  const fetch = s.srv.fetchImpl;
  let opId = '';
  let closed = false;
  s.srv.fetchImpl = async (url, init) => {
    if (!closed && String(init?.body).includes('"PAY"')) {
      opId = JSON.parse(String(init?.body)).clientOpId;
      throw new TypeError('Yanıt alınamadı');
    }
    if (opId && String(url).endsWith('/ops/' + opId + '/abandon')) closed = true;
    if (opId && String(url).includes('/ops/' + opId)) {
      return Response.json({ clientOpId: opId, applied: false, ...(closed ? { ticketId: id, abandoned: { at: new Date().toISOString() } } : {}) });
    }
    return fetch(url, init);
  };
  const db = createPosDb(s.ana.depo);
  try {
    const main = new PrintReviews(db, value => value);
    fireEvent.click(within(await nakitPenceresi(source, 'Kredi kartı')).getByRole('button', { name: /Cihazda onaylandı/ }));
    const unknown = () => uyarilar(source).some(text => text.includes('Ödemenin sonucu bilinmiyor'));
    await waitFor(() => expect(unknown()).toBe(true), UZUN);
    await waitFor(async () => expect(await main.interrupted(ANA)).toMatchObject([{ opId, external: 'CHARGED' }]), UZUN);
    s.ana.ag.kopuk = false;
    const ticket = s.srv.tickets.get(id)!;
    s.srv.tickets.set(id, { ...ticket, total: 4000, remaining: 4000, version: ticket.version + 1 });
    s.ileri(180000);
    fireEvent.click(await source.q.findByRole('button', { name: 'Kontrol et' }, UZUN));
    fireEvent.click(await source.q.findByRole('button', { name: 'Cihazdaki iptal veya iadeyi bildir' }, { timeout: 45000 }));
    expect(unknown()).toBe(true);
    fireEvent.click(await source.q.findByRole('button', { name: /Cihaz fişini kontrol ettim/ }));
    await waitFor(() => expect(closed).toBe(true), UZUN);
    await waitFor(async () => expect(await main.interrupted(ANA)).toEqual([]), UZUN);
    s.ileri(600000);
    await act(async () => { await expect(main.verify(ANA, id)).resolves.toBeUndefined(); });
    await waitFor(() => expect(unknown()).toBe(false));
    expect(s.srv.tickets.get(id)).toMatchObject({ remaining: 4000, payments: [] });
    expect(s.kabuk.fisler).toHaveLength(0);
    await waitFor(() => expect(s.ana.q.getByLabelText('Toplam')).toHaveTextContent('₺40,00'));
    await nakitAl(s.ana);
    await waitFor(() => expect(s.srv.tickets.get(id)).toMatchObject({
      status: 'PAID', remaining: 0, payments: [{ kind: 'CASH', amount: 4000 }],
    }), UZUN);
  } finally { db.close(); }
});

it('ana kasa iade sonrası yeni tutarı öğrenemezse kilit kalır, aynı sonuç yeniden iletilebilir', async () => {
  const id = await ac();
  const opId = crypto.randomUUID();
  const send = (cloudPhase: string) => gonder(s, istek(id, IKINCI, {
    tutar: 6000, kalan: 6000, ayir: true, opId, ek: { cloudPhase, paymentMethodId: KART,
      ...(cloudPhase === 'result' ? { cloudResult: { status: 'REJECTED' } } : {}) },
  }));
  expect((await send('hold')).body).toMatchObject({ result: 'accepted' });
  expect((await send('charged')).body).toMatchObject({ result: 'accepted' });
  expect((await send('result')).body).toMatchObject({ result: 'rejected' });
  expect(await ayir(s, id, UCUNCU, 6000, 6000)).toMatchObject({ result: 'rejected', paymentUncertain: true });
  const ticket = s.srv.tickets.get(id)!;
  s.srv.tickets.set(id, { ...ticket, total: 4000, remaining: 4000, version: ticket.version + 1 });
  s.ana.ag.kopuk = false;
  await waitFor(async () => expect((await send('result')).body).toMatchObject({ result: 'accepted' }), { ...UZUN, interval: 1000 });
  await waitFor(() => expect(s.ana.q.getByLabelText('Toplam')).toHaveTextContent('₺40,00'));
  expect((await send('result')).body).toMatchObject({ result: 'accepted' });
  expect(s.srv.paymentsByOp.size).toBe(0);
});

it('önceden ayrılmayan çekim eski bakiye ile bildirilince yeni tahsilat engellenir', async () => {
  const id = await ac();
  const opId = crypto.randomUUID();
  const reply = await gonder(s, istek(id, IKINCI, {
    tutar: 3000, kalan: 3000, ayir: true, opId, ek: { cloudPhase: 'notice', paymentMethodId: KART },
  }));
  expect(reply.body).toMatchObject({ result: 'accepted', cloudHeld: true });
  expect(await ayir(s, id, UCUNCU, 6000, 6000)).toMatchObject({ result: 'rejected' });
  expect(await odemeler(s.ana)).toEqual([]);
  const db = createPosDb(s.ana.depo);
  try {
    expect(await new PrintReviews(db, x => x).interrupted(ANA)).toMatchObject([
      { opId, ticketId: id, external: 'CHARGED', amount: 3000, originTerminalId: IKINCI },
    ]);
  } finally { db.close(); }
});

it.each([true, false])('ana kasada kart sorusu açıkken diğer kasaya çekim izni vermez (onay: %s)', async onay => {
  s = await sahne({ ikinci: true });
  const id = crypto.randomUUID();
  await s.srv.fetchImpl('/api/pos/tickets', { method: 'POST', body: JSON.stringify({ id, clientOpId: crypto.randomUUID() }) });
  s.srv.otherDevice(id, { type: 'ADD_ITEM', menuItemId: ITEM_TOST, quantity: 1 });
  await bekleyeniAc(s.ana, '₺60,00');
  await bekle(3000);
  const dialog = await nakitPenceresi(s.ana, 'Kredi kartı');
  const ask = () => gonder(s, istek(id, IKINCI, {
    tutar: 6000, kalan: 6000, ayir: true, ek: { cloudPhase: 'onlineHold', paymentMethodId: KART },
  }));
  expect((await ask()).body).toMatchObject({ result: 'rejected' });
  expect(s.srv.tickets.get(id)?.paidTotal).toBe(0);
  fireEvent.click(within(dialog).getByRole('button', { name: onay ? /Cihazda onaylandı/ : /Çekim yapılmadı/ }));
  if (onay) {
    await waitFor(() => expect(s.srv.tickets.get(id)?.paidTotal).toBe(6000), UZUN);
    expect(s.srv.tickets.get(id)?.payments).toHaveLength(1);
    expect((await ask()).body).toMatchObject({ result: 'rejected' });
  } else {
    await waitFor(async () => expect((await ask()).body).toMatchObject({ result: 'accepted', cloudHeld: true }), UZUN);
    expect(s.srv.tickets.get(id)?.paidTotal).toBe(0);
  }
});

it('ana kasa onay anında giderse henüz gönderilmemiş kart çekimi beklemeden incelenebilir', async () => {
  s = await sahne({ ikinci: true });
  const id = crypto.randomUUID();
  await s.srv.fetchImpl('/api/pos/tickets', { method: 'POST', body: JSON.stringify({ id, clientOpId: crypto.randomUUID() }) });
  s.srv.otherDevice(id, { type: 'ADD_ITEM', menuItemId: ITEM_TOST, quantity: 1 });
  await bekleyeniAc(s.ikinci!, '₺60,00');
  await bekle(3000);
  const dialog = await nakitPenceresi(s.ikinci!, 'Kredi kartı');
  const link = vi.spyOn(HubLink.prototype, 'payCheck').mockResolvedValue({ kind: 'unreachable' });
  const db = createPosDb(s.ikinci!.depo);
  try {
    const rows = new PrintReviews(db, value => value);
    fireEvent.click(within(dialog).getByRole('button', { name: /Cihazda onaylandı/ }));
    await waitFor(() => expect(link).toHaveBeenCalled(), UZUN);
    await waitFor(async () => expect(await rows.interrupted(IKINCI)).toMatchObject([
      { ticketId: id, external: 'CHARGED', reservedHub: true, unsentCharge: true },
    ]));
    expect(s.srv.paymentsByOp.size).toBe(0);
    const [hold] = await rows.interrupted(IKINCI);
    fireEvent.click(await s.ikinci!.q.findByRole('button', { name: 'Kontrol et' }, UZUN));
    fireEvent.click(await s.ikinci!.q.findByRole('button', { name: /Karttan çekildi, kaydet/ }, UZUN));
    await waitFor(() => expect([...s.srv.paymentsByOp.keys()]).toEqual([hold.opId]), UZUN);
    // Sunucunun yanıtı tek başına yeterli değil. Yerel inceleme de kapanmalı.
    await waitFor(async () => expect(await rows.interrupted(IKINCI)).toEqual([]), UZUN);
    await waitFor(() => expect(s!.ikinci!.q.queryByRole('button', { name: /Karttan çekildi, kaydet/ })).toBeNull(), UZUN);
    expect([...s.srv.paymentsByOp.keys()]).toEqual([hold.opId]);
    expect(s.srv.tickets.get(id)?.paidTotal).toBe(6000);
  } finally { link.mockRestore(); db.close(); }
});

it.each([
  [false, false, false], [true, false, false], [false, true, false], [true, true, false],
  [false, true, true], [true, true, true],
])(
  'ana kasa kapalı, internet var: ikinci kasada kart kontrolü (özel düğme: %s, kesinti sonrası: %s, bekleyen: %s)', async (custom, outage, pending) => {
    const scene = await kartSahnesi(custom ? [{ name: 'Banka kartı', steps: [{ type: 'PAY', paymentMethodId: KART }] }] : undefined);
    s = scene;
    const id = crypto.randomUUID();
    await s.srv.fetchImpl('/api/pos/tickets', { method: 'POST', body: JSON.stringify({ id, clientOpId: crypto.randomUUID() }) });
    s.srv.otherDevice(id, { type: 'ADD_ITEM', menuItemId: ITEM_TOST, quantity: 1 });
    const k = s.ikinci!;
    await bekleyeniAc(k, '₺60,00');
    if (outage) {
      await kes(s);
      await waitFor(() => expect(scene.client.route).toBe('hub'), UZUN);
    }
    s.ana.kapat();
    // Sanal aktarım da son yayını tekrar tekrar canlı göstermesin.
    localStorage.removeItem(HUB_KEYS.state);
    // Son yayında bu hesabın işlemi varsa, ana kasaya ulaşmadan çekim başlatma.
    if (pending) {
      // Belleği doğrudan değiştirmek yerine son yayını ikinci kasaya gerçekten ulaştır.
      const previous: StateBroadcast = JSON.parse(localStorage.getItem(HUB_KEYS.relayState)!);
      const unsettled = [{ ticketId: id, opId: crypto.randomUUID() }];
      const latest = { ...previous, version: previous.version + 1, hub: { ...previous.hub, unsettled } };
      localStorage.setItem(HUB_KEYS.relayState, JSON.stringify(latest));
      await waitFor(() => expect(scene.client.mirror.hub?.unsettled).toEqual(unsettled), UZUN);
      // Önceki tam yayın gecikmeli gelse de bu işlem hâlâ bekliyor.
      localStorage.setItem(HUB_KEYS.relayState, JSON.stringify(previous));
    }
    s.srv.net.down = false;
    s.ileri(120_000);
    await waitFor(() => expect(scene.client.snapshot().directCard).toBe(true), UZUN);
    fireEvent.click(await k.q.findByRole('button', { name: 'Ödeme ekranı' }));
    const kart = (await k.q.findAllByRole('button', { name: custom ? 'Banka kartı' : /^Kredi kartı/ })).at(-1)!;
    await waitFor(() => expect(kart).toBeEnabled(), UZUN);
    fireEvent.click(kart);
    if (pending) {
      await waitFor(() => expect(uyarilar(k).join(' ')).toMatch(/ödeme geçmişini kontrol edin/i), UZUN);
      expect(k.q.queryByRole('button', { name: /Cihazda onaylandı/ })).toBeNull();
      expect(s.srv.paymentsByOp.size).toBe(0);
      return;
    }
    const confirm = await k.q.findByRole('button', { name: /Cihazda onaylandı/ }, UZUN);
    expect(s.srv.paymentsByOp.size).toBe(0);
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    await waitFor(() => expect(s.srv.tickets.get(id)?.paidTotal).toBe(6000), UZUN);
    expect(s.srv.paymentsByOp.size).toBe(1);
  });

import { describe, expect, it } from 'vitest';

import { memoryDb } from '../idb';
import { entryFingerprint, HUB_LIMITS, type CommandResponse, type HubErrorBody, type HubLine, type HubTicket, type LockResponse, type StateBroadcast } from './protocol';
import { answerState, HubState, idbRelayLog, payStale, type RelayLog } from './server';
import { cmdEntry, fakeHub, openEntry, req, uuid } from './testkit';

const body = (r: { body: unknown }) => r.body as CommandResponse;

describe('ana kasa: komut kabulü', () => {
  it('açılışı kuyruğa alır; geçici numarayı ana kasa verir, origin ve relayed yazar', async () => {
    const h = fakeHub();
    const e = openEntry({ tableId: 'masa-3', tempNumber: 9 });
    const r = await h.server.command(req(e));
    expect(r.status).toBe(200);
    expect(body(r)).toMatchObject({ result: 'accepted', opId: e.opId, tempNumber: 1 });
    expect(h.queue).toHaveLength(1);
    expect(h.queue[0]).toMatchObject({ opId: e.opId, relayed: true, offline: true, terminalId: 'kasa-2', origin: { terminalId: 'kasa-2' }, open: { tempNumber: 1, tableId: 'masa-3' } });
    // Yanıttaki sürüm bu işlemi içerir.
    const s = h.server.stateFor({});
    expect(s.version).toBeGreaterThanOrEqual(body(r).stateVersion);
    expect(s.tickets.map((t) => t.id)).toEqual([e.ticketId]);
  });

  it('aynı opId ikinci kez gelince ilk sonucu döner, kuyrukta tek kayıt', async () => {
    const h = fakeHub();
    const e = openEntry();
    const first = body(await h.server.command(req(e, 'r1')));
    const second = body(await h.server.command(req(e, 'r1')));
    expect(first.result).toBe('accepted');
    expect(second).toMatchObject({ result: 'duplicate', opId: e.opId, tempNumber: first.tempNumber });
    expect(h.queue).toHaveLength(1);
  });

  it('ana kasa yeniden başlasa da (yeni boot, aynı depo) aynı opId duplicate', async () => {
    const db = memoryDb();
    const a = fakeHub({ db });
    const e = openEntry();
    await a.server.command(req(e));
    const b = fakeHub({ db, queue: a.queue, tickets: a.tickets, clock: a.clock });
    expect(b.server.state.boot).not.toBe(a.server.state.boot);
    const r = body(await b.server.command(req(e)));
    expect(r.result).toBe('duplicate');
    expect(r.boot).toBe(b.server.state.boot);
    expect(a.queue).toHaveLength(1);
  });

  it('aynı opId başka içerikle gelirse reddedilir ve uygulanmaz', async () => {
    const h = fakeHub();
    const e = openEntry();
    await h.server.command(req(e));
    const r = body(await h.server.command(req({ ...e, membershipId: 'm-baska' })));
    expect(r).toMatchObject({ result: 'rejected', code: 'OP_ID_MISMATCH' });
    expect(h.queue).toHaveLength(1);
  });

  it('kuyruğa yazılıp günlük yazılamadan kesildiyse yeniden gelişte duplicate', async () => {
    const real = idbRelayLog(memoryDb());
    let fail = true;
    const flaky: RelayLog = { ...real, put: async (rec) => (fail ? Promise.reject(new Error('disk')) : real.put(rec)) };
    const h = fakeHub({ relayLog: flaky });
    const e = openEntry();
    await expect(h.server.command(req(e))).rejects.toThrow('disk');
    fail = false;
    expect(body(await h.server.command(req(e))).result).toBe('duplicate');
    expect(h.queue).toHaveLength(1);
    // Artık günlükte: üçüncü geliş de duplicate.
    expect(body(await h.server.command(req(e))).result).toBe('duplicate');
  });

  it('iki istemci aynı masaya açılış yazarsa ikincisi TABLE_BUSY ve masadaki adisyonu alır', async () => {
    const h = fakeHub();
    const a = openEntry({ tableId: 'masa-5', terminalId: 'kasa-2' });
    const b = openEntry({ tableId: 'masa-5', terminalId: 'kasa-3' });
    const [ra, rb] = await Promise.all([h.server.command(req(a)), h.server.command(req(b))]);
    expect(body(ra).result).toBe('accepted');
    expect(body(rb)).toMatchObject({ result: 'rejected', code: 'TABLE_BUSY', tableTicketId: a.ticketId });
    expect(body(rb).ticket?.id).toBe(a.ticketId);
    expect(h.queue.map((q) => q.opId)).toEqual([a.opId]);
    // Ret de ilk sonuçtur: masa sonra boşalsa da aynı opId aynı yanıtı alır.
    h.tickets.get(a.ticketId)!.open = false;
    h.server.publish([h.tickets.get(a.ticketId)!]);
    expect(body(await h.server.command(req(b)))).toMatchObject({ result: 'rejected', code: 'TABLE_BUSY' });
  });

  it('yalnız çevrimiçi komutlar ONLINE_ONLY; nakit ödeme (§24) kuyruğa girer, "sonra eşle" ödeme geçersiz istek', async () => {
    const h = fakeHub();
    const o = openEntry();
    await h.server.command(req(o));
    const move = body(await h.server.command(req(cmdEntry(o.ticketId, { type: 'MOVE_TABLE', tableId: 'masa-9' }))));
    expect(move).toMatchObject({ result: 'rejected', code: 'ONLINE_ONLY' });
    const pay = body(await h.server.command(req(cmdEntry(o.ticketId, { type: 'PAY', paymentMethodId: 'nakit', amount: 100, mode: 'AMOUNT', tendered: 150, expectedRemaining: 100, localPrinted: ['DRAWER'] } as never))));
    expect(pay).toMatchObject({ result: 'accepted' });
    const later = await h.server.command(req(cmdEntry(o.ticketId, { type: 'PAY', paymentMethodId: 'kart', amount: 100, mode: 'AMOUNT', matchLater: true } as never)));
    expect(later.status).toBe(400);
    expect(h.queue.map((e) => e.cmd?.type ?? e.kind)).toEqual(['OPEN', 'PAY']);
  });

  it('kuyruk doluysa QUEUE_FULL (saklanmaz); yer açılınca aynı opId kabul edilir', async () => {
    const h = fakeHub({ limit: 0 });
    const e = openEntry();
    expect(body(await h.server.command(req(e)))).toMatchObject({ result: 'rejected', code: 'QUEUE_FULL' });
    h.limit.n = 10;
    expect(body(await h.server.command(req(e))).result).toBe('accepted');
  });

  it('base denetimi: değişmiş kalem LINE_CHANGED; değişmemiş ve eklemeli komut kabul', async () => {
    const h = fakeHub();
    const o = openEntry();
    await h.server.command(req(o));
    const add = cmdEntry(o.ticketId, { type: 'ADD_ITEM', menuItemId: 'cay', quantity: 1 });
    await h.server.command(req(add));
    const lineId = `tmp-${add.opId}`;
    // Kasa 3 adedi 2 yaptı.
    const k3 = body(await h.server.command(req(cmdEntry(o.ticketId, { type: 'SET_QUANTITY', lineId, quantity: 2 }, { base: { lineId, quantity: 1 }, origin: { terminalId: 'kasa-3', deviceTime: 'x' } }))));
    expect(k3.result).toBe('accepted');
    // Kasa 2 eski hali (1) görerek 5 yapmak istiyor: çakışma.
    const stale = body(await h.server.command(req(cmdEntry(o.ticketId, { type: 'SET_QUANTITY', lineId, quantity: 5 }, { base: { lineId, quantity: 1 } }))));
    expect(stale).toMatchObject({ result: 'rejected', code: 'LINE_CHANGED' });
    expect(stale.ticket?.lines[0].quantity).toBe(2);
    // Eklemeli komut güncel halin üzerine uygulanır.
    expect(body(await h.server.command(req(cmdEntry(o.ticketId, { type: 'ADD_ITEM', menuItemId: 'su' })))).result).toBe('accepted');
    // Kapanmış adisyon.
    h.tickets.get(o.ticketId)!.open = false;
    expect(body(await h.server.command(req(cmdEntry(o.ticketId, { type: 'ADD_ITEM', menuItemId: 'su' }))))).toMatchObject({ code: 'TICKET_CLOSED' });
  });

  it('sürüm uyumsuzluğu 426 HUB_VERSION, bilinmeyen alan 400', async () => {
    const h = fakeHub();
    const e = openEntry();
    const v2 = await h.server.command({ ...req(e), v: 2 });
    expect(v2.status).toBe(426);
    expect(v2.body as HubErrorBody).toMatchObject({ error: 'HUB_VERSION', minV: 1, maxV: 1 });
    const extra = await h.server.command({ ...req(e), yeni: 1 });
    expect(extra.status).toBe(400);
    const extraEntry = await h.server.command(req({ ...e, gizli: 'x' } as typeof e));
    expect(extraEntry.status).toBe(400);
    const printed = await h.server.command(req(cmdEntry(e.ticketId, { type: 'SEND', localPrinted: ['p:RECEIPT'] })));
    expect(printed.status).toBe(400);
    expect(h.queue).toHaveLength(0);
  });
});

describe('ana kasa: kiralama', () => {
  const lock = (h: ReturnType<typeof fakeHub>, action: string, terminalId: string, ticketId = 't1') =>
    h.server.lock({ v: 1, app: 'test', action, ticketId, terminalId, staffName: terminalId === 'kasa-2' ? 'Ayşe' : 'Mehmet' }).body as LockResponse;

  it('başkasındaki kiralama TICKET_LOCKED; süresi dolunca düşer; yenileme uzatır; bırakma', async () => {
    const h = fakeHub();
    expect(lock(h, 'acquire', 'kasa-2')).toMatchObject({ ok: true, lease: { terminalId: 'kasa-2' } });
    expect(lock(h, 'acquire', 'kasa-3')).toMatchObject({ ok: false, code: 'TICKET_LOCKED', lease: { terminalId: 'kasa-2', staffName: 'Ayşe' } });
    h.clock.t += 50_000;
    expect(lock(h, 'renew', 'kasa-2').ok).toBe(true);
    h.clock.t += 50_000; // yenilemeden 50 sn sonra: hâlâ geçerli
    expect(lock(h, 'acquire', 'kasa-3').ok).toBe(false);
    h.clock.t += 10_001; // süresi doldu
    expect(lock(h, 'acquire', 'kasa-3')).toMatchObject({ ok: true, lease: { terminalId: 'kasa-3' } });
    expect(lock(h, 'release', 'kasa-2').ok).toBe(false);
    expect(lock(h, 'release', 'kasa-3').ok).toBe(true);
    expect(lock(h, 'acquire', 'kasa-2').ok).toBe(true);
  });

  it('kiralama yayına yansır; süresi dolunca yayında kalkar; yeniden başlamada düşer', async () => {
    const h = fakeHub();
    const o = openEntry();
    await h.server.command(req(o));
    lock(h, 'acquire', 'kasa-2', o.ticketId);
    const v1 = h.server.stateFor({});
    expect(v1.tickets[0].lockedBy).toMatchObject({ terminalId: 'kasa-2' });
    h.clock.t += 60_001;
    const v2 = h.server.stateFor({ since: v1.version, boot: v1.boot });
    expect(v2.full).toBe(false);
    expect(v2.tickets[0].lockedBy).toBeNull();
    // Yeniden başlama: kiralama bellekteydi.
    lock(h, 'acquire', 'kasa-2', o.ticketId);
    const b = fakeHub({ db: h.db, queue: h.queue, tickets: h.tickets, clock: h.clock });
    b.server.publish([...h.tickets.values()]);
    expect(b.server.stateFor({}).tickets[0].lockedBy).toBeNull();
    expect(lock(b, 'acquire', 'kasa-3', o.ticketId).ok).toBe(true);
  });
});

describe('ana kasa: durum yayını', () => {
  const t = (id: string, n = 0) => ({ id, tableId: null, label: id, version: n, lines: [], total: n, lockedBy: null });

  it('since yoksa tam; varsa yalnız değişenler ve kapananlar', () => {
    const s = new HubState('boot-1', 'hub-1');
    s.publish([t('a'), t('b')]);
    const v = s.current;
    s.publish([t('a', 1), t('b')], []); // b değişmedi: sürüm artmaz
    s.publish([], ['b']);
    const full = answerState(s.record(), {}, 'x');
    expect(full).toMatchObject({ full: true, removed: [] });
    expect(full.tickets.map((x) => x.id)).toEqual(['a']);
    const delta = answerState(s.record(), { since: v, boot: 'boot-1' }, 'x');
    expect(delta).toMatchObject({ full: false, from: v, removed: ['b'] });
    expect(delta.tickets.map((x) => x.id)).toEqual(['a']);
    expect(answerState(s.record(), { since: s.current, boot: 'boot-1' }, 'x').tickets).toEqual([]);
  });

  it('boot farklı, since ileride ya da pencereden eski ise tam görüntü; budama yayını sınırlar', () => {
    const s = new HubState('boot-1', 'hub-1', 5);
    for (let i = 0; i < 20; i++) {
      s.publish([t(`k${i}`)]);
      s.publish([], [`k${i}`]);
    }
    const rec = s.record();
    expect(rec.version).toBe(40);
    expect(rec.base).toBe(35);
    expect(rec.removed.length).toBeLessThanOrEqual(5);
    expect(rec.tickets).toEqual([]);
    expect(answerState(rec, { since: 10, boot: 'boot-1' }, 'x').full).toBe(true);
    expect(answerState(rec, { since: 36, boot: 'boot-1' }, 'x').full).toBe(false);
    expect(answerState(rec, { since: 36, boot: 'boot-0' }, 'x').full).toBe(true);
    expect(answerState(rec, { since: 99, boot: 'boot-1' }, 'x').full).toBe(true);
  });

  it('ana kasa bilgisi değişince sürüm artar (uzun yoklama erken döner)', () => {
    const s = new HubState('b', 'hub-1');
    const v = s.current;
    s.setStatus({ cloud: 'offline', pending: 0 });
    expect(s.current).toBe(v);
    s.setStatus({ pending: 3 });
    const d: StateBroadcast = answerState(s.record(), { since: v, boot: 'b' }, 'x');
    expect(d).toMatchObject({ full: false, hub: { pending: 3 }, tickets: [], removed: [] });
  });

  it('§24 iki aşama: ayırma ödeme yaratmaz; öteki kasa uyarı alır (engel değil); kesin kayıt reddedilmez, yalnız kendi ayırmasını bırakır; ayırma kendiliğinden düşer', async () => {
    const h = fakeHub();
    const o = openEntry();
    await h.server.command(req(o));
    const v = h.tickets.get(o.ticketId)!;
    v.ticket = { ...v.ticket, lines: [{ id: 'L1', name: 'Kebap', quantity: 1, note: null, total: 30000 }], total: 30000, paid: 0 };
    const pay = (over: Record<string, unknown> = {}) => ({ type: 'PAY', paymentMethodId: 'nakit', amount: 30000, mode: 'AMOUNT', expectedRemaining: 30000, ...over }) as never;
    const kasa2 = { origin: { terminalId: 'kasa-2', deviceTime: '2026-12-20T10:00:01.000Z', terminalName: 'Kasa 2' } };
    const kasa3 = { origin: { terminalId: 'kasa-3', deviceTime: '2026-12-20T10:00:01.000Z', terminalName: 'Kasa 3' } };
    expect(body(await h.server.command(req(cmdEntry(o.ticketId, pay({ reserve: true }), kasa2))))).toMatchObject({ result: 'accepted' });
    expect(h.queue.filter((e) => e.cmd?.type === 'PAY')).toEqual([]);
    // Öteki kasa: bilgi ("Yine de al" istemcide), adıyla.
    expect(body(await h.server.command(req(cmdEntry(o.ticketId, pay({ reserve: true }), kasa3))))).toMatchObject({ result: 'rejected', code: 'PAY_BUSY', message: 'Başka kasada (Kasa 2) ödeme alınıyor olabilir. Önce oraya sorun.' });
    // Kasa 3 yine de aldı: kesin kaydı Kasa 2'nin ayırmasını silmez (uyarı süresince kalır).
    const forced = cmdEntry(o.ticketId, pay({ amount: 10000, expectedRemaining: 30000, localPrinted: [] }), kasa3);
    expect(body(await h.server.command(req(forced)))).toMatchObject({ result: 'accepted' });
    expect(body(await h.server.command(req(cmdEntry(o.ticketId, pay({ amount: 1, expectedRemaining: 30000, reserve: true }), kasa3))))).toMatchObject({ code: 'PAY_BUSY' });
    // Kasa 2'nin kesin kaydı kendi ayırmasını bırakır.
    const done = cmdEntry(o.ticketId, pay({ amount: 20000, localPrinted: [] }), kasa2);
    expect(body(await h.server.command(req(done)))).toMatchObject({ result: 'accepted' });
    expect(h.queue.filter((e) => e.cmd?.type === 'PAY').map((e) => e.opId)).toEqual([forced.opId, done.opId]);
    v.ticket.paid = 30000;
    expect(body(await h.server.command(req(cmdEntry(o.ticketId, pay({ reserve: true }), kasa3))))).toMatchObject({ result: 'rejected', code: 'PAY_STALE', ticket: { id: o.ticketId, paid: 30000 } });
    // Para alınmış kesin kayıt hiç reddedilmez.
    expect(body(await h.server.command(req(cmdEntry(o.ticketId, pay({ localPrinted: [] }), kasa3))))).toMatchObject({ result: 'accepted' });
    // Kuyruktaki üç kesin kayıt dururken eski sıfır bakiye yeni tahsilata izin vermez.
    v.ticket.paid = 0;
    expect(body(await h.server.command(req(cmdEntry(o.ticketId, pay({ reserve: true }), kasa3))))).toMatchObject({ result: 'rejected', code: 'PAY_STALE' });
    // Kesin kayıt gelmeyen ayırmanın süresini ödemesiz başka bir adisyonda dene.
    const fresh = openEntry();
    await h.server.command(req(fresh));
    const next = h.tickets.get(fresh.ticketId)!;
    next.ticket = { ...v.ticket, id: fresh.ticketId };
    expect(body(await h.server.command(req(cmdEntry(fresh.ticketId, pay({ reserve: true }), kasa3))))).toMatchObject({ result: 'accepted' });
    expect(body(await h.server.command(req(cmdEntry(fresh.ticketId, pay({ reserve: true }), kasa2))))).toMatchObject({ code: 'PAY_BUSY' });
    h.clock.t += HUB_LIMITS.payReserveMs + 1;
    expect(body(await h.server.command(req(cmdEntry(fresh.ticketId, pay({ reserve: true }), kasa2))))).toMatchObject({ result: 'accepted' });
    expect(h.queue.filter((e) => e.cmd?.type === 'PAY')).toHaveLength(3);
  });

  it('§24: aynı cihaz art arda ayırarak adisyonu süresiz kilitleyemez (toplam tavan); yalnız açık tutmak (kiralama) ayırma sayılmaz', async () => {
    const h = fakeHub();
    const o = openEntry();
    await h.server.command(req(o));
    const v = h.tickets.get(o.ticketId)!;
    v.ticket = { ...v.ticket, lines: [{ id: 'L1', name: 'Kebap', quantity: 1, note: null, total: 30000 }], total: 30000, paid: 0 };
    const pay = { type: 'PAY', paymentMethodId: 'nakit', amount: 30000, mode: 'AMOUNT', expectedRemaining: 30000, reserve: true } as never;
    const kasa3 = { origin: { terminalId: 'kasa-3', deviceTime: '2026-12-20T10:00:01.000Z' } };
    // Kiralama başka cihazda: ödeme ayırması engellenmez.
    expect(h.server.leases.take(o.ticketId, 'kasa-9', 'Veli', h.clock.t).ok).toBe(true);
    expect(body(await h.server.command(req(cmdEntry(o.ticketId, pay))))).toMatchObject({ result: 'accepted' });
    // Kasa 2 her 60 sn'de yeniden ayırır; tavandan sonra Kasa 3 uyarı almaz.
    for (let t = 0; t < HUB_LIMITS.payReserveMaxMs; t += 60_000) {
      h.clock.t += 60_000;
      await h.server.command(req(cmdEntry(o.ticketId, pay)));
    }
    h.clock.t += 1;
    expect(body(await h.server.command(req(cmdEntry(o.ticketId, pay, kasa3))))).toMatchObject({ result: 'accepted' });
  });

  it('§24: ödeme denetimi: kalan değişti, kalandan fazla, ödenmiş; ödenen ya da fiyat bilinmiyorsa karar buluta kalır', () => {
    const view = (paid: number | undefined, incomplete = false) => ({
      open: true, lines: [],
      ticket: { id: 't', tableId: null, label: 'Ç-1', version: 1, total: 10000, lockedBy: null, ...(paid !== undefined ? { paid } : {}), lines: [{ id: 'L', name: 'X', quantity: 1, note: null, total: 10000, ...(incomplete ? { incomplete: true as const } : {}) }] },
    });
    expect(payStale({ amount: 4000, expectedRemaining: 6000 }, view(4000))).toBeNull();
    expect(payStale({ amount: 4000, expectedRemaining: 10000 }, view(4000))).toMatch(/Hesap değişmiş/);
    expect(payStale({ amount: 7000 }, view(4000))).toMatch(/kalandan fazla/);
    expect(payStale({ amount: 100, expectedRemaining: 0 }, view(10000))).toMatch(/ödenmiş/);
    expect(payStale({ amount: 4000, expectedRemaining: 10000 }, view(undefined))).toBeNull();
    expect(payStale({ amount: 4000, expectedRemaining: 1 }, view(0, true))).toBeNull();
    expect(payStale({ amount: 4000 }, null)).toBeNull();
  });

  it('§24: fiyatı bilinmeyen kalem indirimli adisyondaysa ya da tutar doğrulanamadıysa karar buluta kalmaz, ödeme durur', () => {
    const view = (ticket: Partial<HubTicket>, line: Partial<HubLine> = {}) => ({
      open: true, lines: [],
      ticket: { id: 't', tableId: null, label: 'Ç-1', version: 1, total: 10000, paid: 0, lockedBy: null, lines: [{ id: 'L', name: 'X', quantity: 1, note: null, total: 10000, incomplete: true as const, ...line }], ...ticket },
    });
    const cmd = { amount: 4000, expectedRemaining: 10000 };
    const discount = { type: 'PERCENT' as const, value: 1000, amount: 1000, name: null };
    // İndirimsiz: eskisi gibi buluta kalır.
    expect(payStale(cmd, view({}))).toBeNull();
    expect(payStale(cmd, view({ discount: null, discountTotal: 0, treatTotal: 0, promoTotal: 0, serviceCharge: null }))).toBeNull();
    const priced: [Partial<HubTicket>, Partial<HubLine>?][] = [
      [{ discount }], [{ discountTotal: 1000 }], [{ treatTotal: 1000 }], [{ promoTotal: 1000 }],
      [{ serviceCharge: { type: 'FIXED', value: 500, amount: 500, guestCountMissing: false } }],
      [{}, { discount }], [{}, { treat: true }], [{}, { promo: 500 }],
      // Ana kasanın kendi işareti kalemden bağımsız geçerlidir; ödenen bilinmese de durur.
      [{ priceIncomplete: true }, { incomplete: undefined }], [{ priceIncomplete: true, paid: undefined }, { incomplete: undefined }],
    ];
    for (const [ticket, line] of priced) expect(payStale(cmd, view(ticket, line)), JSON.stringify([ticket, line])).toMatch(/Para almayın/);
  });

  describe('ana kasanın hiç açmadığı hesap', () => {
    const pay = (id: string, kasa: string, amount: number, expectedRemaining: number, reserve = true) =>
      cmdEntry(id, { type: 'PAY', paymentMethodId: 'nakit', amount, mode: 'AMOUNT', expectedRemaining, ...(reserve ? { reserve: true } : { localPrinted: [] }) } as never,
        { origin: { terminalId: kasa, deviceTime: '2026-12-20T10:00:01.000Z' } });
    /** Hesabı başka cihaz internet varken açmıştır: ana kasa ne kalemini ne tutarını bilir. */
    const kur = () => {
      const h = fakeHub();
      return { h, sor: async (e: ReturnType<typeof cmdEntry>) => body(await h.server.command(req(e))) };
    };

    it.each([
      ['tam tutar', 7500, 7500], ['bölünmüş hesabın bir payı', 2500, 7500], ['indirimli net tutar', 6500, 6500],
      ['servis ücretli tutar', 8250, 8250], ['bir kuruş', 1, 7500],
    ])('başka kasa ödeme aldıysa %s da reddedilir, kuyruğa yazılmaz', async (_ad, tutar, kalan) => {
      const { h, sor } = kur();
      const id = uuid();
      expect(await sor(pay(id, 'kasa-3', 1000, kalan, false))).toMatchObject({ result: 'accepted' });
      expect(await sor(pay(id, 'kasa-2', tutar, kalan))).toMatchObject({ result: 'rejected', code: 'PAY_STALE', message: expect.stringMatching(/Para almayın/) });
      expect(h.queue).toHaveLength(1);
    });

    it.each([undefined, 0])('ana kasa eski hesabı açtığında diğer kasanın kuyruktaki payını yok saymaz (ödenen %s)', async paid => {
      const { h, sor } = kur();
      const id = uuid();
      expect(await sor(pay(id, 'kasa-3', 1000, 7500, false))).toMatchObject({ result: 'accepted' });
      const ticket = { id, label: 'Masa 3', tableId: null, lockedBy: null, version: 1, total: 7500, paid,
        lines: [{ id: 'L', name: 'Çay', quantity: 1, note: null, total: 7500 }] };
      h.tickets.set(id, { open: true, lines: [], ticket });
      expect(await sor(pay(id, 'kasa-2', 7500, 7500))).toMatchObject({ result: 'rejected', code: 'PAY_STALE' });
      expect(h.queue).toHaveLength(1);
      h.tickets.set(id, { open: true, lines: [], ticket: { ...ticket, paid: 1000 } });
      expect(await sor(pay(id, 'kasa-2', 6500, 6500))).toMatchObject({ result: 'accepted' });
    });

    it.each([{ amounts: [1000] }, { amounts: [400, 600] }])('diğer kasa ödemelerinin toplamı eski kopyadaki ödeneni aşarsa tahsilatı durdurur (%j)', async ({ amounts }) => {
      const { h, sor } = kur();
      const id = uuid();
      let left = 7500;
      for (const amount of amounts) {
        expect(await sor(pay(id, 'kasa-3', amount, left, false))).toMatchObject({ result: 'accepted' });
        left -= amount;
      }
      const ticket = { id, label: 'Masa 3', tableId: null, lockedBy: null, version: 2, total: 7500, paid: 999,
        lines: [{ id: 'L', name: 'Çay', quantity: 1, note: null, total: 7500 }] };
      h.tickets.set(id, { open: true, lines: [], ticket });
      expect(await sor(pay(id, 'kasa-2', 6501, 6501))).toMatchObject({ result: 'rejected', code: 'PAY_STALE' });
      expect(h.queue).toHaveLength(amounts.length);
      h.tickets.set(id, { open: true, lines: [], ticket: { ...ticket, paid: 1000 } });
      expect(await sor(pay(id, 'kasa-2', 6500, 6500))).toMatchObject({ result: 'accepted' });
    });

    it('kendi payını alan kasa kalanı da alır; başka hesaptaki ödeme bu hesabı durdurmaz', async () => {
      const { sor } = kur();
      const id = uuid();
      expect(await sor(pay(uuid(), 'kasa-3', 1000, 7500, false))).toMatchObject({ result: 'accepted' });
      expect(await sor(pay(id, 'kasa-2', 2500, 7500, false))).toMatchObject({ result: 'accepted' });
      expect(await sor(pay(id, 'kasa-2', 5000, 5000))).toMatchObject({ result: 'accepted' });
    });

    it('alınmış paranın kesin kaydı yine reddedilmez; güçlü uyarı yalnız başka kasa da aldıysa istenir', async () => {
      const { h, sor } = kur();
      const id = uuid();
      expect(await sor(pay(id, 'kasa-3', 7500, 7500, false))).toMatchObject({ result: 'accepted', paymentUnverified: { otherTill: false } });
      const ikinci = pay(id, 'kasa-2', 7500, 7500, false);
      expect(await sor(ikinci)).toMatchObject({ result: 'accepted', paymentUnverified: { otherTill: true } });
      // Yanıt kaybolup yeniden sorulursa bilgi yine gelir.
      expect(await sor(ikinci)).toMatchObject({ result: 'duplicate', paymentUnverified: { otherTill: true } });
      expect(h.queue.map((e) => !!e.hubOtherTill)).toEqual([false, true]);
    });

    it('başka kasanın süren ayırması da güçlü uyarı ister; süresi dolan ayırma istemez', async () => {
      const { h, sor } = kur();
      const [a, b] = [uuid(), uuid()];
      for (const id of [a, b]) expect(await sor(pay(id, 'kasa-3', 7500, 7500))).toMatchObject({ result: 'accepted' });
      expect(await sor(pay(a, 'kasa-2', 7500, 7500, false))).toMatchObject({ paymentUnverified: { otherTill: true } });
      h.clock.t += HUB_LIMITS.payReserveMs + 1;
      expect(await sor(pay(b, 'kasa-2', 7500, 7500, false))).toMatchObject({ paymentUnverified: { otherTill: false } });
    });
  });

  it('§24: indirimli adisyonda kalan, satır toplamından değil net tutardan hesaplanır', () => {
    const view = { open: true, lines: [], ticket: { id: 't', tableId: null, label: 'Ç-1', version: 1, total: 10000, net: 9000, paid: 4000, lockedBy: null, lines: [{ id: 'L', name: 'X', quantity: 1, note: null, total: 10000 }] } };
    expect(payStale({ amount: 5000, expectedRemaining: 5000 }, view)).toBeNull();
    expect(payStale({ amount: 5000, expectedRemaining: 6000 }, view)).toMatch(/kalan ₺50,00/);
    expect(payStale({ amount: 5001 }, view)).toMatch(/kalandan fazla/);
  });
});

it('adisyon kapandıktan sonra cihaz iadesinin sonucu doğrulanır, yeni ödeme başlatılmaz', async () => {
  const opId = uuid();
  const h = fakeHub({ cloudPayment: async (e, phase) => phase === 'result' && e.opId === opId && e.origin.terminalId === 'kasa-2' });
  const o = openEntry();
  await h.server.command(req(o));
  h.tickets.get(o.ticketId)!.open = false;
  const cmd = { type: 'PAY' as const, paymentMethodId: 'card', amount: 2000, expectedRemaining: 2000,
    reserve: true, cloudPhase: 'result', cloudResult: { status: 'REJECTED' } };
  const result = cmdEntry(o.ticketId, cmd, { opId });
  const reply = body(await h.server.command(req(result)));
  expect(reply).toMatchObject({ result: 'accepted', cloudHeld: true });
  await idbRelayLog(h.db).put({ opId, fingerprint: entryFingerprint(result), terminalId: result.origin.terminalId,
    at: h.clock.t, response: { ...reply, result: 'rejected', code: 'TICKET_CLOSED', cloudHeld: undefined } });
  expect(body(await h.server.command(req(result)))).toMatchObject({ result: 'accepted', cloudHeld: true });
  expect(body(await h.server.command(req({ ...result, origin: { ...result.origin, terminalId: 'kasa-3' } })))).toMatchObject({ result: 'rejected' });
  expect(body(await h.server.command(req(cmdEntry(o.ticketId, cmd))))).toMatchObject({ result: 'rejected' });
  expect(body(await h.server.command(req(cmdEntry(o.ticketId, { type: 'PAY', paymentMethodId: 'card', amount: 2000 }))))).toMatchObject({ code: 'TICKET_CLOSED' });
  expect(h.queue).toHaveLength(1);
});

it.each(['notice', 'charged'] as const)('kapalı hesaba yalnız çekim bildirimi ulaşır (%s)', async phase => {
  const opId = uuid();
  const h = fakeHub({ cloudPayment: async (entry, stage) => entry.opId === opId && stage === phase });
  const o = openEntry();
  await h.server.command(req(o));
  h.tickets.get(o.ticketId)!.open = false;
  const cmd = { type: 'PAY' as const, paymentMethodId: 'card', amount: 2000, expectedRemaining: 2000, reserve: true, cloudPhase: phase };
  const notice = cmdEntry(o.ticketId, cmd, { opId });
  expect(body(await h.server.command(req(notice)))).toMatchObject({ result: 'accepted', cloudHeld: true });
  expect(body(await h.server.command(req(cmdEntry(o.ticketId, cmd))))).toMatchObject({ result: 'rejected' });
  const hold = { ...cmd, cloudPhase: 'hold' };
  expect(body(await h.server.command(req(cmdEntry(o.ticketId, hold))))).toMatchObject({ code: 'TICKET_CLOSED' });
  expect(h.tickets.get(o.ticketId)?.open).toBe(false);
  expect(h.queue).toHaveLength(1);
});

it('çevrimiçi kartta eski 60 TL kopyası güncel 120 TL denetimini engellemez, kesinti ayırması eski tutarı aşamaz', async () => {
  const checked: string[] = [];
  const h = fakeHub({ cloudPayment: async (_, phase) => { checked.push(phase); return phase === 'onlineHold'; } });
  const id = uuid();
  h.tickets.set(id, { open: true, lines: [], ticket: { id, tableId: null, label: 'Masa', version: 1,
    total: 6000, paid: 0, lockedBy: null, lines: [{ id: 'a', name: 'Çay', quantity: 1, note: null, total: 6000 }] } });
  const reserve = (cloudPhase: string) => {
    const cmd = { type: 'PAY' as const, paymentMethodId: 'card', amount: 12000, expectedRemaining: 12000, reserve: true, cloudPhase };
    return h.server.command(req(cmdEntry(id, cmd))).then(body);
  };
  expect(await reserve('hold')).toMatchObject({ result: 'rejected', code: 'PAY_STALE' });
  expect(await reserve('onlineHold')).toMatchObject({ result: 'accepted', cloudHeld: true });
  expect(checked).toEqual(['onlineHold']);
});

describe('kesintide masa taşımanın ana kasada sıralanması', () => {
  it.each([false, true])('aynı boş masaya iki eşzamanlı istek, çoklu adisyon %s', async multiTicket => {
    const h = fakeHub({ moveTable: () => ({ multiTicket }) });
    const a = openEntry({ tableId: 'A' });
    const b = openEntry({ tableId: 'B', terminalId: 'kasa-3' });
    await h.server.command(req(a));
    await h.server.command(req(b));
    const first = cmdEntry(a.ticketId, { type: 'MOVE_TABLE', fromTableId: 'A', tableId: 'C' });
    const second = cmdEntry(b.ticketId, { type: 'MOVE_TABLE', fromTableId: 'B', tableId: 'C' }, { origin: b.origin });
    const [one, two] = await Promise.all([h.server.command(req(first)), h.server.command(req(second))]);
    expect(body(one).result).toBe('accepted');
    expect(body(two)).toMatchObject(multiTicket ? { result: 'accepted' } : { result: 'rejected', code: 'MOVE_REFUSED' });
    expect(body(await h.server.command(req(first))).result).toBe('duplicate');
    expect(h.queue.filter(e => e.cmd?.type === 'MOVE_TABLE')).toHaveLength(multiTicket ? 2 : 1);
    expect(body(await h.server.command(req(openEntry({ tableId: 'A' })))).result).toBe('accepted');
  });

  it('kaynak masayı doğrular, yetkisiz hedefe ve eski konumdan taşımaya izin vermez', async () => {
    const h = fakeHub({ moveTable: id => id === 'C' ? { multiTicket: false } : null });
    const o = openEntry();
    await h.server.command(req(o));
    const move = (fromTableId: string | null, tableId: string) =>
      h.server.command(req(cmdEntry(o.ticketId, { type: 'MOVE_TABLE', fromTableId, tableId })));
    expect(body(await move(null, 'D')).result).toBe('rejected');
    expect(body(await move('A', 'C')).result).toBe('rejected');
    expect(body(await move(null, 'C')).result).toBe('accepted');
    expect(body(await move(null, 'C')).result).toBe('rejected');
    expect(h.queue[1].cmd).toEqual({ type: 'MOVE_TABLE', fromTableId: null, tableId: 'C' });
  });
});

describe('ana kasa ile ikinci kasa aynı masayı kullanırken', () => {
  it.each([true, false])('açılış ve taşıma tek sıradadır, yerel açılış önce %s', async localFirst => {
    const h = fakeHub({ moveTable: () => ({ multiTicket: false }) });
    const a = openEntry({ tableId: 'A' });
    await h.server.command(req(a));
    const local = openEntry({ tableId: 'B', terminalId: 'hub-1' });
    let written = 0;
    const open = () => h.server.localTable(local, false, async () => { written++; return 'ok'; });
    const move = () => h.server.command(req(cmdEntry(a.ticketId, { type: 'MOVE_TABLE', fromTableId: 'A', tableId: 'B' })));
    const remote = localFirst ? undefined : move();
    const result = await Promise.all([open(), remote ?? move()]);
    expect(written).toBe(localFirst ? 1 : 0);
    expect(body(result[1]).result).toBe(localFirst ? 'rejected' : 'accepted');
    expect(result[0].ok).toBe(localFirst);
  });

  it('yerel taşıma yazılamazsa masa ayrılmaz, ikinci kasa açabilir', async () => {
    const h = fakeHub({ moveTable: () => ({ multiTicket: false }) });
    const a = openEntry({ tableId: 'A' });
    await h.server.command(req(a));
    const move = cmdEntry(a.ticketId, { type: 'MOVE_TABLE', fromTableId: 'A', tableId: 'C' });
    await expect(h.server.localTable(move, false, async () => { throw new Error('depo dolu'); })).rejects.toThrow('depo dolu');
    expect(body(await h.server.command(req(openEntry({ tableId: 'C' })))).result).toBe('accepted');
    expect(body(await h.server.command(req(openEntry({ tableId: 'A' })))).code).toBe('TABLE_BUSY');
  });
});

it.each(['kapandı', 'geri alındı'])('taşıma %s, eski hedefte hayalet doluluk kalmaz', async state => {
  const h = fakeHub({ moveTable: () => ({ multiTicket: false }) });
  const a = openEntry({ tableId: 'A' });
  await h.server.command(req(a));
  await h.server.command(req(cmdEntry(a.ticketId, { type: 'MOVE_TABLE', fromTableId: 'A', tableId: 'B' })));
  const row = h.tickets.get(a.ticketId)!;
  if (state === 'kapandı') row.open = false;
  else row.ticket.tableId = 'A';
  h.server.publish([row]);
  expect(body(await h.server.command(req(openEntry({ tableId: 'B' })))).result).toBe('accepted');
  if (row.open) expect(body(await h.server.command(req(openEntry({ tableId: 'A' })))).code).toBe('TABLE_BUSY');
});

describe('ana kasada iki hesabın birlikte tahsili', () => {
  const pay = (over: Record<string, unknown> = {}) => ({ type: 'PAY', paymentMethodId: 'pm-nakit', amount: 6000, mode: 'AMOUNT', tendered: 6000, expectedRemaining: 6000, ...over }) as never;
  async function setup() {
    const h = fakeHub();
    const o = openEntry({ tableId: 'masa-3' });
    await h.server.command(req(o));
    const bill = (total: number) => { const v = h.tickets.get(o.ticketId)!; v.ticket = { ...v.ticket, lines: [{ id: 'L1', name: 'Çay', quantity: 1, note: null, total }], total, paid: 0 }; };
    bill(6000);
    return { h, o, bill };
  }
  const own = { origin: { terminalId: 'hub-1', deviceTime: '2026-12-20T10:00:01.000Z', terminalName: 'Ana kasa' } };

  it('ayrılan hesabı öteki kasa tahsil edemez; bırakılınca edebilir', async () => {
    const { h, o } = await setup();
    const held = await h.server.holdPayment(cmdEntry(o.ticketId, pay(), own));
    expect(held?.check()).toBe(true);
    expect(body(await h.server.command(req(cmdEntry(o.ticketId, pay({ reserve: true })))))).toMatchObject({ result: 'rejected', code: 'PAY_BUSY' });
    held!.release();
    expect(held!.check()).toBe(false);
    expect(body(await h.server.command(req(cmdEntry(o.ticketId, pay({ reserve: true })))))).toMatchObject({ result: 'accepted' });
  });

  it('ilk hesabın ödemesi yazılırken ikinci hesabın ayırması denetlenir; biri ötekini kilitlemez', async () => {
    const { h, o } = await setup();
    const first = openEntry({ tableId: 'masa-4' });
    await h.server.command(req(first));
    const v = h.tickets.get(first.ticketId)!;
    v.ticket = { ...v.ticket, lines: [{ id: 'L2', name: 'Tost', quantity: 1, note: null, total: 4000 }], total: 4000, paid: 0 };
    const held = await h.server.holdPayment(cmdEntry(o.ticketId, pay(), own));
    const r = await h.server.localPayment(cmdEntry(first.ticketId, pay({ amount: 4000, expectedRemaining: 4000, tendered: 4000 }), own), async () => undefined, async () => held!.check());
    expect(r).toEqual({ ok: true, value: true });
    held!.release();
  });

  it('öteki kasa önce ayırdıysa ya da tutar farklıysa ayrılamaz; ayrıldıktan sonra hesap büyürse denetim düşer', async () => {
    const { h, o, bill } = await setup();
    expect(await h.server.holdPayment(cmdEntry(o.ticketId, pay({ amount: 5000, expectedRemaining: 5000 }), own))).toBeNull();
    const held = await h.server.holdPayment(cmdEntry(o.ticketId, pay(), own));
    bill(12000);
    expect(held!.check()).toBe(false);
    held!.release();
    await h.server.command(req(cmdEntry(o.ticketId, pay({ amount: 12000, expectedRemaining: 12000, reserve: true }))));
    expect(await h.server.holdPayment(cmdEntry(o.ticketId, pay({ amount: 12000, expectedRemaining: 12000 }), own))).toBeNull();
  });
});

import { describe, expect, it, vi } from 'vitest';

import { rebase } from '../rebase';
import { chooseRoute, HubLiveness, HubMirror, hubRejectionToOpError, ownSyncMaySend, type RelayMark, type RelaySenderOptions, type RelayTransport, relayEntry, type TransportResult } from './client';
import type { CommandRequest, HubEntry } from './protocol';
import { cmdEntry, fakeHub, type FakeHub, openEntry } from './testkit';

const T0 = Date.parse('2026-12-20T10:00:00Z');

describe('ana kasa göstergesi', () => {
  it('eşikler: yeşil ≤25 sn, sarı 25–45 sn ya da son 3 denemede hata, kırmızı >45 sn ya da 3 hata', () => {
    const l = new HubLiveness();
    expect(l.light(T0)).toBe('red');
    l.ok(T0);
    expect(l.light(T0 + 25_000)).toBe('green');
    expect(l.light(T0 + 25_001)).toBe('yellow');
    expect(l.light(T0 + 45_001)).toBe('red');
    l.fail();
    expect(l.light(T0 + 1000)).toBe('yellow');
    l.fail();
    l.fail();
    expect(l.light(T0 + 1000)).toBe('red');
    l.ok(T0 + 2000);
    expect(l.light(T0 + 2000)).toBe('yellow'); // son 3'te hâlâ hata var
    l.ok(T0 + 3000);
    l.ok(T0 + 4000);
    expect(l.light(T0 + 4000)).toBe('green');
    l.incompatible = true;
    expect(l.reachable(T0 + 4000)).toBe(false);
  });
});

describe('yol seçimi (§23.8)', () => {
  const cases: [string, Parameters<typeof chooseRoute>[0], string][] = [
    ['ana kasa çevrimdışı', { hubReachable: true, hub: { cloud: 'offline', pending: 0 }, cloudReachable: true }, 'hub'],
    ['ana kasada bekleyen iş var (istemcinin interneti olsa da)', { hubReachable: true, hub: { cloud: 'online', pending: 4 }, cloudReachable: true }, 'hub'],
    ['ana kasada internet var, istemcide yok', { hubReachable: true, hub: { cloud: 'online', pending: 0 }, cloudReachable: false }, 'hub'],
    ['herkes çevrimiçi, bekleyen yok', { hubReachable: true, hub: { cloud: 'online', pending: 0 }, cloudReachable: true }, 'cloud'],
    ['ana kasa yok, bulut var', { hubReachable: false, hub: null, cloudReachable: true }, 'cloud'],
    ['ana kasa ulaşılamaz (eski durum bilgisi olsa da)', { hubReachable: false, hub: { cloud: 'offline', pending: 3 }, cloudReachable: false }, 'local'],
    ['hiçbiri', { hubReachable: false, hub: null, cloudReachable: false }, 'local'],
  ];
  it.each(cases)('%s', (_n, input, want) => {
    expect(chooseRoute(input)).toBe(want);
  });
});

/** Gerçek ana kasa çekirdeğine bağlı sahte taşıyıcı; yanıtları istenirse düşürür. */
function wire(h: FakeHub, script: ('ok' | 'drop' | 'not_picked' | 'down' | 'v426')[] = []) {
  const sent: CommandRequest[] = [];
  const transport: RelayTransport = {
    async send(r): Promise<TransportResult> {
      sent.push(r);
      const step = script.shift() ?? 'ok';
      if (step === 'not_picked') return { kind: 'not_picked' };
      if (step === 'down') return { kind: 'error', status: 503, code: 'HUB_NOT_READY' };
      if (step === 'v426') return { kind: 'error', status: 426, code: 'HUB_VERSION' };
      const reply = await h.server.command(JSON.parse(JSON.stringify(r)));
      if (step === 'drop') return { kind: 'timeout' };
      return { kind: 'response', body: reply.body, latencyMs: 3 };
    },
  };
  return { transport, sent };
}

function opts(h: FakeHub, transport: RelayTransport, over: Partial<RelaySenderOptions> = {}) {
  const marks: { opId: string; mark: RelayMark }[] = [];
  const sleeps: number[] = [];
  const o: RelaySenderOptions = {
    transport,
    liveness: new HubLiveness(),
    app: 'test',
    now: () => h.clock.t,
    sleep: async (ms) => {
      sleeps.push(ms);
      h.clock.t += ms;
    },
    newRequestId: () => 'req-1',
    persist: async (opId, mark) => {
      marks.push({ opId, mark });
    },
    keepGoing: () => true,
    ...over,
  };
  return { o, marks, sleeps };
}

describe('komut gönderimi', () => {
  it('ana kasanın onay reddi bekleme veya tekrar oluşturmadan ikinci kasaya döner', async () => {
    const h = fakeHub();
    const { transport, sent } = wire(h);
    const { o, sleeps } = opts(h, transport);
    const entry = openEntry();
    vi.spyOn(h.queue, 'push').mockImplementationOnce(() => {
      throw Object.assign(new Error('özel hata metni'), { code: 'POS_OFFLINE_APPROVAL' });
    });
    const result = await relayEntry(entry, undefined, o);
    expect(result.kind).toBe('rejected');
    if (result.kind !== 'rejected') throw new Error('Ret bekleniyordu');
    expect(hubRejectionToOpError(result.response)).toMatchObject({
      code: 'APPROVAL_ONLINE', status: 422, message: expect.stringContaining('yönetici onayı'),
    });
    expect(JSON.stringify(result)).not.toContain('özel hata metni');
    expect(sent).toHaveLength(1);
    expect(sleeps).toHaveLength(0);
    expect(h.queue).toHaveLength(0);
    expect(h.server.stateFor({}).tickets).toHaveLength(0);
  });

  it.each(['entry', 'cmd'])('onay bilgisi taşıyan kayıt ana kasaya gönderilmez (%s)', async field => {
    const h = fakeHub();
    const { transport, sent } = wire(h);
    const { o, sleeps, marks } = opts(h, transport, { keepGoing: () => sent.length < 1 });
    const entry = cmdEntry('t', { type: 'TREAT', lineId: 'l' });
    Object.assign(field === 'entry' ? entry : entry.cmd!, { approval: { membershipId: 'm', pin: 'örnek' } });
    const result = await relayEntry(entry, undefined, o);
    expect(sent).toHaveLength(0);
    expect(marks).toHaveLength(0);
    expect(sleeps).toHaveLength(0);
    expect(result).toMatchObject({ kind: 'blocked', error: { status: 422, code: 'APPROVAL_ONLINE' } });
    expect(JSON.stringify(result)).not.toContain('örnek');
  });

  it('gönderim işareti beklenirken eklenen onayı da iletmez', async () => {
    const h = fakeHub();
    const { transport, sent } = wire(h);
    const entry = cmdEntry('t', { type: 'TREAT', lineId: 'l' });
    const { o } = opts(h, transport, {
      persist: async () => { Object.assign(entry.cmd!, { approval: { pin: 'örnek' } }); },
      keepGoing: () => sent.length < 1,
    });
    expect(await relayEntry(entry, undefined, o)).toMatchObject({ kind: 'blocked' });
    expect(sent).toHaveLength(0);
  });

  it('gönderimden önce maybeRelayed kalıcı yazılır; kabulde relayed olur', async () => {
    const h = fakeHub();
    const { transport } = wire(h);
    const { o, marks } = opts(h, transport);
    const out = await relayEntry(openEntry(), undefined, o);
    expect(out.kind).toBe('relayed');
    expect(marks[0].mark).toMatchObject({ relayState: 'sending', maybeRelayed: true });
    expect(marks.at(-1)!.mark).toMatchObject({ relayState: 'relayed', ack: { boot: h.server.state.boot } });
    expect(o.liveness.light(h.clock.t)).toBe('green');
  });

  it('yanıt kaybolunca aynı requestId/opId ile yeniden gönderir: ana kasada tek kayıt (duplicate)', async () => {
    const h = fakeHub();
    const { transport, sent } = wire(h, ['drop', 'down', 'ok']);
    const { o, sleeps } = opts(h, transport);
    const e = openEntry({ tableId: 'masa-1' });
    const out = await relayEntry(e, undefined, o);
    expect(out.kind).toBe('relayed');
    if (out.kind === 'relayed') expect(out.response.result).toBe('duplicate');
    expect(sent.map((s) => [s.requestId, s.entry.opId])).toEqual([['req-1', e.opId], ['req-1', e.opId], ['req-1', e.opId]]);
    expect(h.queue).toHaveLength(1);
    expect(sleeps).toEqual([1000, 2000]);
  });

  it('maybeRelayed sonrası ana kasa kaybolursa durur; kendi eşitleyicisi gönderebilir. Ana kasa dönünce tek kayıt', async () => {
    const h = fakeHub();
    const { transport } = wire(h, ['drop', 'down', 'down']);
    let tries = 0;
    const { o } = opts(h, transport, { keepGoing: () => tries++ < 3 });
    const e = openEntry();
    const out = await relayEntry(e, undefined, o);
    expect(out).toMatchObject({ kind: 'paused', mark: { relayState: 'sending', maybeRelayed: true } });
    expect(ownSyncMaySend(out.mark)).toBe(true);
    expect(o.liveness.light(h.clock.t)).toBe('red');
    // Ana kasa geri geldi: aynı işaretle yeniden.
    const again = await relayEntry(e, out.mark, { ...o, keepGoing: () => true });
    expect(again.kind).toBe('relayed');
    expect(ownSyncMaySend(again.mark)).toBe(false);
    expect(h.queue).toHaveLength(1);
  });

  it('yeniden deneme aralıkları 1, 2, 4, 8, 15, 15 sn; kabuk almadıysa da bekler', async () => {
    const h = fakeHub();
    const { transport } = wire(h, ['down', 'down', 'not_picked', 'down', 'down', 'down', 'ok']);
    const { o, sleeps } = opts(h, transport);
    expect((await relayEntry(openEntry(), undefined, o)).kind).toBe('relayed');
    expect(sleeps).toEqual([1000, 2000, 4000, 8000, 15000, 15000]);
  });

  it('sürüm uyumsuzluğunda durur ve ana kasayı kullanılmaz işaretler', async () => {
    const h = fakeHub();
    const { transport } = wire(h, ['v426']);
    const { o } = opts(h, transport);
    expect((await relayEntry(openEntry(), undefined, o)).kind).toBe('incompatible');
    expect(o.liveness.reachable(h.clock.t)).toBe(false);
  });

  it('tanınmayan sürümlü yanıt yok sayılır ve yeniden denenir', async () => {
    const h = fakeHub();
    let n = 0;
    const transport: RelayTransport = {
      async send(r) {
        n++;
        const reply = await h.server.command(r);
        return { kind: 'response', body: n === 1 ? { ...(reply.body as object), v: 9 } : reply.body };
      },
    };
    const { o } = opts(h, transport);
    const out = await relayEntry(openEntry(), undefined, o);
    expect(out.kind).toBe('relayed');
    expect(n).toBe(2);
    expect(h.queue).toHaveLength(1);
  });

  it('kuyruk dolu: fallback (istemcinin kendi kuyruğu); ret rebase çakışmasına çevrilir', async () => {
    const h = fakeHub({ limit: 0 });
    const { transport } = wire(h);
    const { o } = opts(h, transport);
    expect((await relayEntry(openEntry(), undefined, o)).kind).toBe('fallback');

    const g = fakeHub();
    const w = wire(g);
    const og = opts(g, w.transport).o;
    const open = openEntry();
    await relayEntry(open, undefined, og);
    const add = cmdEntry(open.ticketId, { type: 'ADD_ITEM', menuItemId: 'cay' });
    await relayEntry(add, undefined, { ...og, newRequestId: () => 'req-2' });
    const lineId = `tmp-${add.opId}`;
    await relayEntry(cmdEntry(open.ticketId, { type: 'SET_QUANTITY', lineId, quantity: 3 }, { base: { lineId, quantity: 1 } }), undefined, { ...og, newRequestId: () => 'req-3' });
    const stale: HubEntry = cmdEntry(open.ticketId, { type: 'SET_QUANTITY', lineId, quantity: 7 }, { base: { lineId, quantity: 1 } });
    const out = await relayEntry(stale, undefined, { ...og, newRequestId: () => 'req-4' });
    expect(out.kind).toBe('rejected');
    if (out.kind !== 'rejected') return;
    const decision = rebase(stale, hubRejectionToOpError(out.response), { canTakeover: false, now: () => new Date(T0) });
    expect(decision.action).toBe('conflict');
    if (decision.action === 'conflict') expect(decision.conflict.kind).toBe('line_changed');
  });

  it('iki istemci aynı masaya yazar: biri kabul, öteki TABLE_BUSY → masadaki adisyona geçer', async () => {
    const h = fakeHub();
    const a = opts(h, wire(h).transport, { newRequestId: () => 'ra' }).o;
    const b = opts(h, wire(h).transport, { newRequestId: () => 'rb' }).o;
    const ea = openEntry({ tableId: 'masa-7', terminalId: 'kasa-2' });
    const eb = openEntry({ tableId: 'masa-7', terminalId: 'kasa-3' });
    const [oa, ob] = await Promise.all([relayEntry(ea, undefined, a), relayEntry(eb, undefined, b)]);
    expect(oa.kind).toBe('relayed');
    expect(ob.kind).toBe('rejected');
    if (ob.kind !== 'rejected') return;
    expect(ob.response.tableTicketId).toBe(ea.ticketId);
    const d = rebase({ kind: 'OPEN' }, hubRejectionToOpError(ob.response), { canTakeover: false, now: () => new Date(T0) });
    expect(d.action === 'conflict' && d.conflict.tableTicketId).toBe(ea.ticketId);
  });
});

describe('yayın aynası', () => {
  it('gecikmiş tam yayın aynı açılıştaki bekleyen kart işlemini silemez', () => {
    const h = fakeHub();
    const m = new HubMirror();
    const old = h.server.stateFor({});
    const unsettled = [{ ticketId: 'adisyon', opId: 'kart' }];
    h.server.state.setStatus({ unsettled });
    const latest = h.server.stateFor({});
    expect(latest.hub.unsettled).toEqual(unsettled);
    expect(m.apply(latest, h.clock.t).applied).toBe(true);
    expect(m.apply(old, h.clock.t + 1).applied).toBe(false);
    expect(m.hub?.unsettled).toEqual(unsettled);
    expect(m.version).toBe(latest.version);
    expect(m.apply({ ...old, boot: 'yeni' }, h.clock.t + 2).applied).toBe(true);
  });

  it('tam görüntü, artımlı yanıt, sıra boşluğunda tam görüntü isteği', async () => {
    const h = fakeHub();
    const m = new HubMirror();
    expect(m.query()).toEqual({});
    await h.server.command({ v: 1, app: 't', requestId: 'r', entry: openEntry() });
    expect(m.apply(h.server.stateFor(m.query()), h.clock.t)).toEqual({ applied: true, needFull: false });
    expect(m.list()).toHaveLength(1);
    const v = m.version;
    // Bir değişiklik kaçırılır (istemci o yanıtı almadı).
    const missed = openEntry();
    await h.server.command({ v: 1, app: 't', requestId: 'r2', entry: missed });
    h.server.stateFor({ since: v, boot: m.boot! }); // kaybolan yanıt
    const third = openEntry();
    await h.server.command({ v: 1, app: 't', requestId: 'r3', entry: third });
    const afterThird = h.server.state.current;
    // Sahte: istemciye "from" ikinci değişiklikten başlayan yanıt gelir.
    const gap = h.server.stateFor({ since: afterThird - 1, boot: m.boot! });
    expect(m.apply(gap, h.clock.t)).toEqual({ applied: false, needFull: true });
    expect(m.query()).toEqual({});
    m.apply(h.server.stateFor(m.query()), h.clock.t);
    expect(m.list()).toHaveLength(3);
    expect(m.get(missed.ticketId)).toBeDefined();
    // Artımlı: kapanan adisyon düşer.
    const view = h.tickets.get(third.ticketId)!;
    view.open = false;
    h.server.publish([view]);
    expect(m.apply(h.server.stateFor(m.query()), h.clock.t).applied).toBe(true);
    expect(m.get(third.ticketId)).toBeUndefined();
    // Eski (sırası geçmiş) yanıt yok sayılır, tam görüntü istenmez.
    expect(m.apply(gap, h.clock.t)).toEqual({ applied: false, needFull: false });
  });

  it('ana kasa yeniden başlayınca tam görüntü; onay yeni açılıştaki tam görüntüyle yerleşir', async () => {
    const h = fakeHub();
    const m = new HubMirror();
    m.apply(h.server.stateFor({}), h.clock.t);
    const { transport } = wire(h);
    const out = await relayEntry(openEntry(), undefined, opts(h, transport).o);
    expect(m.settled(out.mark)).toBe(false);
    m.apply(h.server.stateFor(m.query()), h.clock.t);
    expect(m.settled(out.mark)).toBe(true);

    // Onay alındı, yayın gelmeden ana kasa yeniden başladı.
    const e2 = openEntry();
    const out2 = await relayEntry(e2, undefined, opts(h, wire(h).transport, { newRequestId: () => 'x2' }).o);
    expect(m.settled(out2.mark)).toBe(false);
    const b = fakeHub({ db: h.db, queue: h.queue, tickets: h.tickets, clock: h.clock });
    b.server.publish([...h.tickets.values()]);
    // Eski açılışın sürümüyle sorgu: yeni açılış tam görüntü döner.
    h.clock.t += 1;
    const full = b.server.stateFor(m.query());
    expect(full.full).toBe(true);
    // Başka açılıştan gelen artımlı yanıt uygulanmaz.
    expect(m.apply({ ...full, full: false, from: m.version }, h.clock.t)).toEqual({ applied: false, needFull: true });
    expect(m.apply(full, h.clock.t).applied).toBe(true);
    expect(m.boot).toBe(b.server.state.boot);
    expect(m.get(e2.ticketId)).toBeDefined();
    expect(m.settled(out2.mark)).toBe(true);
  });

  it('tanınmayan sürümlü yayın uygulanmaz', () => {
    const m = new HubMirror();
    expect(m.apply({ v: 2, app: 'x', boot: 'b', version: 1, full: true, hub: {}, tickets: [], removed: [] }, T0).applied).toBe(false);
    expect(m.apply('{bozuk', T0).applied).toBe(false);
  });
});

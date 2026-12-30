import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it, vi } from 'vitest';

import type { SalePackage } from '../../../lib/pos';
import { requiresOnlinePrice, type PriceRules } from '../automaticPricing';
import { writeCachedPackage, writeTerminalToken } from '../../../lib/posTerminal';
import { deviceLock, OfflineRuntime } from './runtime';
import { toHubEntry } from './hub/client';

const session = (id: string, token: string) => ({ sessionToken: token, expiresAt: new Date(Date.now() + 3600_000).toISOString(), staff: { membershipId: id, name: id, initials: 'X' } });

describe('çalışma ortamı (runtime)', () => {
  it('nakit uyarısı yalnız son duruma aittir, kasa kapanınca ve eski sunucuda silinir', async () => {
    const fetchImpl = vi.fn();
    const rt = new OfflineRuntime({ apiBase: '/api', idbFactory: null, fetchImpl, getDeviceToken: () => 'ipt', getSessionToken: () => 'pss' });
    const above = { open: true, cashLimit: { over: true, cash: 987654 } };
    try {
      for (const status of [above, { open: true, cashLimit: { over: false } }, above, { open: true }, above]) {
        fetchImpl.mockResolvedValueOnce(Response.json(status));
        await rt.refreshDrawer();
        expect(rt.cashWarning).toBe(status === above);
        expect(rt.drawer.state).toBe('open');
        expect(rt.drawer).not.toHaveProperty('cashLimit');
      }
      rt.setStaff({ membershipId: 'next', name: 'Yeni' });
      expect(rt.cashWarning).toBe(false);
      fetchImpl.mockResolvedValueOnce(Response.json(above));
      const late = rt.refreshDrawer();
      rt.noteDrawer('closed');
      await late;
      expect(rt.cashWarning).toBe(false);
      expect(rt.drawer.state).toBe('closed');
    } finally { rt.stop(); }
  });

  it('fiş ilk iadenin kimliğinden kalan ödemenin baskısına ulaşır', async () => {
    const root = '00000000-0000-4000-8000-000000000001';
    const rest = '00000000-0000-8000-8000-000000000002';
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).endsWith(root)) return Response.json({ applied: false, cashDiff: { reason: 'OVERPAID' } });
      if (String(input).endsWith(rest)) return Response.json({ applied: true, print: { jobs: [{ status: 'PRINTED' }] } });
      return Response.json({ applied: false });
    });
    const rt = new OfflineRuntime({ apiBase: '/api', idbFactory: null, fetchImpl, getDeviceToken: () => 'ipt', getSessionToken: () => 'pss' });
    try {
      await rt.trackPayPrint({ opId: root, ticketId: 'tk' }, 'Nakit');
      await rt.prints.refresh(rt.printDriver);
      expect(rt.prints.list()[0].status).toBe('printed');
      expect(fetchImpl).toHaveBeenCalledTimes(2);
    } finally {
      rt.stop();
    }
  });

  it.each(['devir', 'oturum', 'sürüm', 'ödeme', 'kapanış', 'sekme'])('geç kilit yanıtı yalnız aynı açık kopyayı kaldırır (%s)', async mode => {
    const rt = new OfflineRuntime({ apiBase: '/api', idbFactory: new IDBFactory(), fetchImpl: vi.fn(), getDeviceToken: () => 'ipt', getSessionToken: () => 'pss' });
    try {
      const staff = { membershipId: 's', name: 'Ali' };
      rt.staff = staff;
      const ticket = { id: 'tk', version: 4, status: 'OPEN', lines: [], payments: [] };
      rt.noteTicket(ticket as never);
      if (mode === 'oturum') rt.staff = { ...staff };
      if (mode === 'sürüm') rt.noteTicket({ ...ticket, version: 5 } as never);
      if (mode === 'sekme') await rt.snapshots.saveTicket({ ...ticket, version: 5 } as never);
      if (mode === 'kapanış') rt.noteTicket({ ...ticket, status: 'PAID', version: 5 } as never);
      if (mode === 'ödeme') {
        rt.engine.stop();
        await rt.outbox.add({ opId: crypto.randomUUID(), terminalId: 't', ticketId: 'tk', kind: 'COMMAND', membershipId: 's', staffName: 'Ali', createdAt: '', offline: true,
          cmd: { type: 'PAY', amount: 2000, paymentMethodId: 'cash', mode: 'AMOUNT' }, state: 'queued' });
      }
      await rt.hideReleasedTicket('tk', staff, 4);
      const disk = await rt.snapshots.ticket('tk');
      const memory = rt.engine.knownTicket('tk');
      if (mode === 'kapanış') {
        expect(memory?.status).toBe('PAID');
        expect(await rt.snapshots.closedTickets()).toHaveLength(1);
      } else {
        expect(disk?.version).toBe(mode === 'devir' ? undefined : ['sürüm', 'sekme'].includes(mode) ? 5 : 4);
        expect(memory?.version).toBe(['devir', 'sekme'].includes(mode) ? undefined : mode === 'sürüm' ? 5 : 4);
      }
      if (mode === 'ödeme') expect(rt.outbox.forTicket('tk')).toHaveLength(1);
    } finally { rt.stop(); }
  });

  it('kapanan adisyon uygulama yeniden açılınca da kapalı bilinir (ana kasa ona ödeme kabul etmesin)', async () => {
    const idbFactory = new IDBFactory();
    const ac = () => new OfflineRuntime({ apiBase: '/api', idbFactory, fetchImpl: vi.fn(async () => { throw new TypeError('ağ yok'); }), getDeviceToken: () => 'ipt', getSessionToken: () => null });
    const once = ac();
    once.noteTicket({ id: 'tk', version: 4, status: 'PAID', lines: [], payments: [] } as never);
    await once.snapshots.closedTickets();
    once.stop();
    const rt = ac();
    try {
      rt.start();
      await vi.waitFor(() => expect(rt.engine.knownTicket('tk')).toMatchObject({ status: 'PAID', version: 4 }));
    } finally {
      rt.stop();
    }
  });

  it('ödeme kararı gönderim onayından önce masaya eklenmiş gibi gösterilmez', async () => {
    const rt = new OfflineRuntime({ apiBase: '/api', idbFactory: null, fetchImpl: vi.fn(), getDeviceToken: () => 'ipt', getSessionToken: () => null });
    try {
      await rt.log.ready;
      rt.engine.stop();
      const entry = await rt.outbox.add({
        opId: crypto.randomUUID(), terminalId: 't', ticketId: 'tk', kind: 'COMMAND', membershipId: 'm-ali', staffName: 'Ali', createdAt: '', offline: true,
        cmd: { type: 'PAY', amount: 2000, paymentMethodId: 'cash', mode: 'AMOUNT' },
        state: 'conflict', conflict: {
          kind: 'payment', message: 'Kalan değişti', status: 409, at: '', options: ['pay_apply'],
          pay: { amount: 2000, remaining: 2500, expectedRemaining: 2000, closed: false },
        },
      });
      await rt.engine.resolve(entry.seq, 'pay_apply');
      expect(rt.outbox.find(entry.seq)?.state).toBe('queued');
      expect(rt.log.entries().at(-1)?.text).toContain('ödeme güncel kalan üzerinden yeniden gönderilecek');
    } finally {
      rt.stop();
    }
  });

  it('bar baskısını yinelemez, yalnız hatalı yazıcıları dener ve API hatasını kuyrukta gösterir', async () => {
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/mutfak/retry')) return Response.json({ code: 'POS_PRINT_UNCERTAIN', message: 'private printer' }, { status: 400 });
      if (url.endsWith('/soguk/retry')) return Response.json({ id: 'soguk', status: 'PENDING' });
      return Response.json({ applied: true, print: { jobs: [
        { id: 'bar', status: 'PRINTED' },
        { id: 'mutfak', revision: 'v1', status: 'FAILED', error: 'Yazıcı hatası.' },
        { id: 'soguk', revision: 'v2', status: 'FAILED' },
        { id: 'bekleyen', status: 'PENDING' },
      ] } });
    });
    const rt = new OfflineRuntime({ apiBase: '/api', idbFactory: null, fetchImpl, getDeviceToken: () => 'ipt', getSessionToken: () => 'pss' });
    try {
      const job = await rt.prints.add({ id: 'op:KITCHEN', opId: 'op', kind: 'KITCHEN', ticketId: 'tk', label: 'Masa 1' });
      await rt.prints.refresh(rt.printDriver);
      await rt.prints.retry(job.id, rt.printDriver);
      await rt.prints.refresh(rt.printDriver);

      expect(fetchImpl.mock.calls.map(([url]) => String(url).split('/').slice(-2).join('/')).filter((path) => path.endsWith('/retry'))).toEqual(['mutfak/retry', 'soguk/retry']);
      expect(rt.prints.list()[0]).toMatchObject({ status: 'failed', error: 'Teslim belirsiz. Çıktıyı kontrol edin.' });
    } finally {
      rt.stop();
    }
  });

  it.each([
    [{ errorCode: 'DELIVERY_UNKNOWN', revision: 'v' }, 'Teslim belirsiz'],
    [{ retrying: true, revision: 'v' }, 'Otomatik baskı'],
    [{ nextAttemptAt: '2026-11-12T12:00:00Z', revision: 'v' }, 'Otomatik baskı'],
    [{}, 'doğrulanamadı'],
    [{ revision: ' ' }, 'doğrulanamadı'],
  ] as const)('engellenen baskıyı atlar, diğer yazıcı başarılı olsa bile hata korunur %j', async (blocked, warning) => {
    let revision = 'eski';
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
      if (String(input).endsWith('/retry')) return Response.json({ id: 'bar', status: 'PENDING' });
      return Response.json({ applied: true, print: { jobs: [
        { id: 'mutfak', status: 'FAILED', error: 'private', ...blocked },
        { id: 'bar', status: 'FAILED', revision },
      ] } });
    });
    const rt = new OfflineRuntime({ apiBase: '/api', idbFactory: null, fetchImpl, getDeviceToken: () => 'ipt', getSessionToken: () => 'pss' });
    try {
      const job = await rt.prints.add({ id: 'op:KITCHEN', opId: 'op', kind: 'KITCHEN', ticketId: 'tk', label: 'Masa 1' });
      await rt.prints.refresh(rt.printDriver);
      expect(rt.prints.list()[0].error).toContain(warning);
      revision = 'guncel';
      await rt.prints.retry(job.id, rt.printDriver);
      const posts = fetchImpl.mock.calls.filter(([url]) => String(url).endsWith('/retry'));
      expect(posts).toHaveLength(1);
      expect(String(posts[0][0])).toMatch(/bar\/retry$/);
      expect(JSON.parse(String(posts[0][1]?.body))).toEqual({ expectedRevision: 'guncel' });
      expect(rt.prints.list()[0]).toMatchObject({ status: 'failed', error: expect.stringContaining(warning) });
    } finally {
      rt.stop();
    }
  });

  it.each([
    [200, { id: 'bar', status: 'PENDING' }, 'sent'],
    [200, { id: 'other', status: 'PENDING' }, 'failed'],
    [200, { id: 'bar', status: 'FAILED' }, 'failed'],
    [200, {}, 'failed'],
    [409, { code: 'POS_PRINT_CHANGED', message: 'private' }, 'failed'],
  ] as const)('baskı kabulü %i %j sonucunda %s olur', async (code, ack, status) => {
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => String(input).endsWith('/retry')
      ? Response.json(ack, { status: code })
      : Response.json({ applied: true, print: { jobs: [{ id: 'bar', status: 'FAILED', revision: 'v1' }] } }));
    const rt = new OfflineRuntime({ apiBase: '/api', idbFactory: null, fetchImpl, getDeviceToken: () => 'ipt', getSessionToken: () => 'pss' });
    try {
      const job = await rt.prints.add({ id: 'op:KITCHEN', opId: 'op', kind: 'KITCHEN', ticketId: 'tk', label: 'Masa 1' });
      await rt.prints.refresh(rt.printDriver);
      await rt.prints.retry(job.id, rt.printDriver);
      expect(rt.prints.list()[0].status).toBe(status);
      expect(rt.prints.list()[0].error ?? '').not.toContain('private');
      if (code === 409) expect(rt.prints.list()[0].error).toContain('değişti');
    } finally {
      rt.stop();
    }
  });

  it('kilitte kuyrukta işi olmayan personelin düz jetonu sekmeden silinir; kuyruğu bekleyeninki kalır', async () => {
    sessionStorage.clear();
    const rt = new OfflineRuntime({ apiBase: '/api', idbFactory: null, fetchImpl: vi.fn(), getDeviceToken: () => 'ipt', getSessionToken: () => null });
    await rt.outbox.ready;
    rt.registerSession(session('m-ali', 'pss_ali'));
    rt.registerSession(session('m-ayse', 'pss_ayse'));
    await rt.outbox.add({ opId: crypto.randomUUID(), terminalId: 't', ticketId: 'tk', kind: 'COMMAND', cmd: { type: 'ADD_ITEM', menuItemId: 'cay' }, membershipId: 'm-ali', staffName: 'Ali', createdAt: '', offline: true });
    rt.onLock();
    const stored = JSON.parse(sessionStorage.getItem('ik.pos.tokens')!);
    expect(Object.keys(stored)).toEqual(['m-ali']);
    expect(JSON.stringify(stored)).not.toContain('pss_ayse');
    expect(rt.staff).toBeNull();
    rt.onDayEnd();
    expect(sessionStorage.getItem('ik.pos.tokens')).toBe('{}');
    expect(rt.outbox.size).toBe(1);
    rt.stop();
  });

  it('tek gönderici: navigator.locks yoksa kilitsiz; varsa kilit başkasındayken iş yapılmaz', async () => {
    expect(deviceLock(undefined)).toBeUndefined();
    let held = false;
    const locks = {
      request: (_name: string, _opts: unknown, cb: (lock: object | null) => Promise<unknown>) => cb(held ? null : {}),
    } as unknown as LockManager;
    const run = deviceLock(locks)!;
    await expect(run(async () => 'gönderildi')).resolves.toBe('gönderildi');
    held = true;
    const fn = vi.fn(async () => 'x');
    await expect(run(fn)).resolves.toBeNull();
    expect(fn).not.toHaveBeenCalled();
  });
});

describe('terminal kuyruk bildirimi', () => {
  const empty = { pending: 0, payments: 0, paymentTotal: 0, oldestAt: null };
  const pay = (terminalId: string) => ({
    opId: crypto.randomUUID(), terminalId, ticketId: 'tk', kind: 'COMMAND' as const, membershipId: 'owner', staffName: 'Test',
    createdAt: '2026-01-01T10:00:00.000Z', offline: true, state: 'auth' as const,
    cmd: { type: 'PAY' as const, amount: 2500, paymentMethodId: 'cash', mode: 'AMOUNT' as const },
  });
  function setup(idbFactory: IDBFactory | null = null) {
    let token: string | null = 'session-1';
    const send = vi.fn(async (_body: typeof empty | { pending: number; oldestAt: string | null }) => Response.json({ ok: true }));
    const rt = new OfflineRuntime({
      apiBase: '/api', idbFactory, getDeviceToken: () => 'device', getSessionToken: () => token,
      connectivity: { onlineProbeMs: 3600_000 },
      fetchImpl: async (url,init) => String(url).endsWith('/queue-status') ? send(JSON.parse(String(init?.body))) : Response.json({}),
    });
    rt.setTerminal('first');
    rt.start();
    return { rt, send, lock: () => { token = null; rt.onLock(); } };
  }

  it('eski ödeme raporu yanıtını beklerken boşalan kuyruğu kaybetmez', async () => {
    vi.useFakeTimers();
    const { rt, send } = setup();
    try {
      await rt.reportQueue();
      expect(send).toHaveBeenLastCalledWith(empty);
      const row = await rt.outbox.add(pay('first'));
      let respond!: (r: Response) => void;
      send.mockImplementationOnce(() => new Promise<Response>(resolve => { respond = resolve; }));
      const pending = rt.reportQueue();
      await vi.advanceTimersByTimeAsync(0);
      expect(send).toHaveBeenLastCalledWith({ ...empty, pending: 1, payments: 1, paymentTotal: 2500, oldestAt: row.createdAt });
      await rt.outbox.remove(row.seq);
      const cleared = rt.reportQueue();
      await vi.advanceTimersByTimeAsync(0);
      expect(send).toHaveBeenCalledTimes(2);
      respond(Response.json({ok:true}));
      await Promise.all([pending,cleared]);
      expect(send).toHaveBeenCalledTimes(3);
      expect(send).toHaveBeenLastCalledWith(empty);
    } finally { rt.stop(); vi.useRealTimers(); }
  });

  it('farklı terminalde bekleyen ödemeyi taşımaz ve bağlantı dönünce güncel rapor verir', async () => {
    vi.useFakeTimers();
    const { rt, send } = setup();
    try {
      await rt.outbox.add(pay('first'));
      await rt.reportQueue();
      rt.setTerminal('second');
      await vi.advanceTimersByTimeAsync(2000);
      expect(send).toHaveBeenLastCalledWith(empty);
      send.mockClear();
      rt.conn.setBrowserOnline(false);
      await vi.advanceTimersByTimeAsync(2000);
      expect(send).not.toHaveBeenCalled();
      rt.conn.setBrowserOnline(true);
      await vi.advanceTimersByTimeAsync(2000);
      expect(send).toHaveBeenLastCalledWith(empty);
    } finally { rt.stop(); vi.useRealTimers(); }
  });

  it('yoğun işlem sırasında bildirim süresini her değişiklikte ileri atmaz', async () => {
    vi.useFakeTimers();
    const { rt, send } = setup();
    try {
      await vi.advanceTimersByTimeAsync(2000);
      send.mockClear();
      for (let i = 0; i < 6; i++) {
        await rt.outbox.add(pay('first'));
        await vi.advanceTimersByTimeAsync(500);
      }
      expect(send).toHaveBeenCalledTimes(2);
      expect(send).toHaveBeenLastCalledWith(expect.objectContaining({ pending: 6, payments: 6, paymentTotal: 15000 }));
    } finally { rt.stop(); vi.useRealTimers(); }
  });

  it('hata sonrası yeni ödeme varsa uzun yeniden deneme süresini beklemez', async () => {
    vi.useFakeTimers();
    const { rt, send } = setup();
    try {
      send.mockResolvedValueOnce(Response.json({}, { status: 503 }));
      await vi.advanceTimersByTimeAsync(2000);
      await rt.outbox.add(pay('first'));
      await vi.advanceTimersByTimeAsync(1500);
      expect(send).toHaveBeenCalledTimes(2);
      expect(send).toHaveBeenLastCalledWith(expect.objectContaining({ payments: 1, paymentTotal: 2500 }));
      await vi.advanceTimersByTimeAsync(15000);
      expect(send).toHaveBeenCalledTimes(2);
    } finally { rt.stop(); vi.useRealTimers(); }
  });

  it('yeniden açıldığında kalıcı depodaki sadece kendi terminaline ait ödemeleri bildirir', async () => {
    const storage = new IDBFactory();
    const first = setup(storage);
    try {
      await first.rt.outbox.add(pay('other'));
      await first.rt.outbox.add(pay('first'));
    } finally { first.rt.stop(); first.rt.db.close(); }
    const next = setup(storage);
    try {
      await next.rt.reportQueue();
      expect(next.send).toHaveBeenLastCalledWith(expect.objectContaining({ pending: 1, payments: 1, paymentTotal: 2500 }));
    } finally { next.rt.stop(); next.rt.db.close(); }
  });

  it('bekleyen raporun geç yanıtı yeni terminalin ilk bildirimini engellemez', async () => {
    vi.useFakeTimers();
    const { rt, send } = setup();
    try {
      let respond!: (r: Response) => void;
      send.mockImplementationOnce(() => new Promise<Response>(resolve => { respond = resolve; }));
      const pending = rt.reportQueue();
      await vi.advanceTimersByTimeAsync(0);
      rt.setTerminal('second');
      await vi.advanceTimersByTimeAsync(2000);
      respond(Response.json({ ok: true }));
      await pending;
      await vi.advanceTimersByTimeAsync(0);
      expect(send).toHaveBeenCalledTimes(2);
      expect(send).toHaveBeenLastCalledWith(empty);
    } finally { rt.stop(); vi.useRealTimers(); }
  });

  it('başka sekmenin bildirdiği ödeme silinirse önceki boş raporu güncel saymaz', async () => {
    const storage = new IDBFactory();
    const a = setup(storage);
    const b = setup(storage);
    try {
      await a.rt.reportQueue();
      const row = await b.rt.outbox.add(pay('first'));
      await b.rt.reportQueue();
      expect(b.send).toHaveBeenLastCalledWith(expect.objectContaining({payments:1}));
      await b.rt.outbox.remove(row.seq);
      await a.rt.reportQueue();
      expect(a.send).toHaveBeenCalledTimes(2);
      expect(a.send).toHaveBeenLastCalledWith(empty);
      await a.rt.reportQueue();
      expect(a.send).toHaveBeenCalledTimes(2);
    } finally {
      for (const {rt} of [a,b]) { rt.stop(); rt.db.close(); }
    }
  });

  it('geçici hata sonrası yeniden iletir, aktifken tazeler, kilit ve kapanışta durur', async () => {
    vi.useFakeTimers();
    const { rt, send, lock } = setup();
    try {
      send.mockResolvedValueOnce(Response.json({}, {status:503}));
      await vi.advanceTimersByTimeAsync(2000);
      expect(send).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(30000);
      expect(send).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(600000);
      expect(send).toHaveBeenCalledTimes(3);
      rt.stop();
      await vi.advanceTimersByTimeAsync(600000);
      expect(send).toHaveBeenCalledTimes(3);
      rt.start();
      await vi.advanceTimersByTimeAsync(2000);
      expect(send).toHaveBeenCalledTimes(4);
      lock();
      await vi.advanceTimersByTimeAsync(600000);
      expect(send).toHaveBeenCalledTimes(4);
    } finally { rt.stop(); vi.useRealTimers(); }
  });

  it('ana kasa bağlantı kesildiği anda fiyatı kesinti kuralıyla hesaplar: saklanan menü eski bağlantı durumunu taşımaz', async () => {
    writeCachedPackage({ terminal: { id: 'test' }, items: [], categories: [] } as unknown as SalePackage);
    const rt = new OfflineRuntime({ apiBase: '/api', idbFactory: null, fetchImpl: vi.fn(), getDeviceToken: () => 'ipt', getSessionToken: () => null });
    const menu = () => (rt as unknown as { hubMenu(table: boolean): { pricing?: { offline?: boolean } | null } }).hubMenu(false);
    try {
      rt.start();
      rt.setTerminal('test');
      rt.notePricing({ policy: {} } as never);
      expect(menu().pricing?.offline).toBe(false);
      rt.conn.setBrowserOnline(false);
      expect(rt.offline).toBe(true);
      expect(menu().pricing?.offline).toBe(true);
    } finally {
      writeCachedPackage(null);
      rt.stop();
    }
  });
});

it.each(['DINE_IN', 'TAKEAWAY'] as const)('ana kasa %s fiyatını menü değiştiği anda yeniler', async channel => {
  const rt = new OfflineRuntime({ apiBase: '/api', idbFactory: null, fetchImpl: vi.fn(), getDeviceToken: () => 'ipt', getSessionToken: () => null });
  const save = (price: number) => writeCachedPackage({
    terminal: { id: 't' }, version: String(price), categories: [], optionGroups: [],
    items: [{ id: 'tea', name: 'Çay', price, kind: 'ITEM', taxRateBp: 0, groupIds: [], slots: [] }],
  } as unknown as SalePackage, channel);
  try {
    rt.engine.stop();
    rt.setTerminal('t');
    rt.setStaff({ membershipId: 'm', name: 'Ali' });
    const open = await rt.newOpenEntry(channel === 'DINE_IN' ? { tableId: 'table' } : {}, false);
    await rt.outbox.add(open);
    save(1000);
    expect(rt.hub.view(open.ticketId)?.ticket.total).toBe(0);
    save(1200);
    await rt.outbox.add({
      opId: crypto.randomUUID(), terminalId: 't', ticketId: open.ticketId, kind: 'COMMAND', membershipId: 'm',
      staffName: 'Ali', createdAt: new Date().toISOString(), offline: true,
      cmd: { type: 'ADD_ITEM', menuItemId: 'tea', quantity: 1 },
    });
    expect(rt.hub.view(open.ticketId)?.ticket.total).toBe(1200);
    writeCachedPackage(null);
    expect(rt.hub.view(open.ticketId)?.ticket.lines[0].incomplete).toBe(true);
  } finally {
    writeCachedPackage(null);
    rt.stop();
  }
});

it('başka görevlinin kısmi ödemesi mutfağı bekleyen ürünü düşürmez, gönderim ve kapanış düşürür', () => {
  const rt = new OfflineRuntime({ apiBase: '/api', idbFactory: null, fetchImpl: vi.fn(), getDeviceToken: () => 'ipt', getSessionToken: () => 'pss' });
  const synced = (type: string, status = 'OPEN') => rt['onSyncEvent']({
    type: 'sent', ticket: { id: 't', status }, entry: { ticketId: 't', cmd: { type }, offline: true, membershipId: type === 'PAY' ? 'b' : 'a' },
  } as Parameters<OfflineRuntime['onSyncEvent']>[0]);
  try {
    synced('ADD_ITEM');
    synced('PAY');
    expect(rt['kitchenReady']('t')).toBe(true);
    synced('SEND');
    expect(rt['kitchenReady']('t')).toBe(false);
    synced('ADD_ITEM');
    synced('PAY', 'PAID');
    expect(rt['kitchenReady']('t')).toBe(false);
  } finally { rt.stop(); }
});

describe('ana kasanın sonradan doğruladığı kısmi kart çekimi', () => {
  it('inceleme temizlenince yalnız doğrulanan işlemin aynı sonuç bildirimini kabul eder', async () => {
    const opId = crypto.randomUUID();
    const at = new Date().toISOString();
    const row = { terminalId: 'ana', originTerminalId: 'ikinci', opId, ticketId: 't1', membershipId: 'm2',
      ticket: '#41', methodId: 'kart', expectedRemaining: 6000, amount: 6000, card: true, confirmation: true, external: 'CHARGED', at } as const;
    const payment = { id: 'p1', paymentMethodId: 'kart', amount: 6000, status: 'SUCCESS', kind: 'CARD' };
    const ticket = { id: 't1', status: 'OPEN', version: 5, total: 12000, paidTotal: 6000, remaining: 6000, payments: [payment], lines: [] };
    const rt = new OfflineRuntime({ apiBase: '/api', idbFactory: new IDBFactory(), getSessionToken: () => 'session', getDeviceToken: () => 'device',
      fetchImpl: async url => Response.json(String(url).endsWith(opId) ? { clientOpId: opId, type: 'PAY', ticketId: 't1', applied: true, ticket, payment } : {}) });
    try {
      rt.setTerminal('ana');
      rt.registerSession(session('m1', 'session'));
      await rt.printReviews.restore(row);
      const send = (change = {}, terminalId = 'ikinci') => {
        const cmd = { type: 'PAY', paymentMethodId: 'kart', amount: 6000, expectedRemaining: 6000, mode: 'AMOUNT',
          cloudResult: { status: 'SUCCESS', paymentId: 'p1', version: 5, remaining: 6000, ...change } } as const;
        return rt.hub['d'].cloudPayment!({ opId, ticketId: 't1', membershipId: 'm2', staffName: 'Ece',
          createdAt: at, kind: 'COMMAND', origin: { terminalId, deviceTime: at }, cmd }, 'result');
      };
      expect(await send()).toBe(false);
      ticket.remaining = 7000;
      expect(await rt.inspectPaymentReview(row, 'm1')).toBe('unknown');
      expect(await rt.printReviews.pendingAmount('ana', 't1')).toBe(6000);
      expect(rt.engine.knownTicket('t1')).toBeFalsy();
      ticket.remaining = 6000;
      expect(await rt.inspectPaymentReview(row, 'm1')).toBe('recorded');
      await rt.printReviews.remove('ana', opId, row);
      expect(await send({ paymentId: 'p2' })).toBe(false);
      expect(await send({ remaining: 100 })).toBe(false);
      expect(await send({ version: 6 })).toBe(false);
      expect(await send({}, 'üçüncü')).toBe(false);
      expect(await send()).toBe(true);
      expect(await send()).toBe(true);
      expect(rt.engine.knownTicket('t1')?.remaining).toBe(6000);
      expect(rt.outbox.entries()).toHaveLength(0);
    } finally { rt.stop(); }
  });
});

it.each([['cloud', true], ['hub', true], ['hub', false]] as const)('ana kasa değişince bekleyen çekim yeni kasaya bir kez bildirilir (%s, önceden ayrıldı %s)', async (route, reserved) => {
  const rt = new OfflineRuntime({ apiBase: '/api', idbFactory: new IDBFactory(), getSessionToken: () => 'session',
    getDeviceToken: () => 'device', fetchImpl: async () => Response.json({}) });
  const opId = crypto.randomUUID();
  try {
    rt.setTerminal('ikinci');
    rt.registerSession(session('m1', 'session'));
    await rt.db.ready;
    await rt.printReviews.restore({ terminalId: 'ikinci', opId, ticketId: 't1', membershipId: 'm1',
      ticket: '#41', methodId: 'kart', expectedRemaining: 6000, amount: 6000, card: true, confirmation: true,
      external: 'CHARGED', reservedHub: reserved, at: new Date().toISOString() });
    const hub = { cloud: 'online' as const, pending: 0, conflicts: 0, cloudReservations: true, onlineNotice: reserved ? true : undefined, chargeNotice: true } as const;
    rt['started'] = true;
    vi.spyOn(rt.hub, 'route', 'get').mockReturnValue(route);
    vi.spyOn(rt.hub, 'onlineNoticeReady', 'get').mockReturnValue(route === 'cloud');
    const send = vi.spyOn(rt.hub, 'payCheck').mockResolvedValue({ kind: 'accepted',
      response: { opId, cloudHeld: true } as import('./hub/protocol').CommandResponse });
    rt.hub.mirror.hub = { ...hub, terminalId: 'ilk' };
    await rt['announceInterruptedCharges']();
    await rt['announceInterruptedCharges']();
    expect(send).toHaveBeenCalledTimes(1);
    rt.hub.mirror.hub = { ...hub, terminalId: 'yeni' };
    await rt['announceInterruptedCharges']();
    await rt['announceInterruptedCharges']();
    expect(send.mock.calls.map(c => [c[0].opId, c[2]])).toEqual([[opId, 'notice'], [opId, 'notice']]);
    expect(rt.outbox.size).toBe(0);
    expect(await rt.printReviews.list('ikinci')).toMatchObject([{ external: 'CHARGED' }]);
  } finally { rt.stop(); }
});

describe('kesinti raporu ve ertelenen oturum kapatma', () => {
  it('aynı oturumda kuyruk boşalınca raporun yanıtını bekler ve tek rapor yollar', async () => {
    const calls: string[] = [];
    let release!: () => void;
    const wait = new Promise<void>(resolve => { release = resolve; });
    const rt = new OfflineRuntime({ apiBase: '/api', idbFactory: new IDBFactory(), getDeviceToken: () => 'dev',
      getSessionToken: () => 's', fetchImpl: async url => {
        if (String(url).endsWith('/sync-reports')) { calls.push('rapor'); await wait; }
        if (String(url).endsWith('/pos/session')) calls.push('kapat');
        return Response.json({});
      } });
    try {
      rt.setTerminal('k');
      await rt.log.ready;
      rt.log.beginOutage(false);
      rt['revokes'].set('s', 'ali');
      rt['onSyncEvent']({ type: 'drained', remaining: 0 });
      rt['onSyncEvent']({ type: 'drained', remaining: 0 });
      await vi.waitFor(() => expect(calls).toContain('rapor'));
      expect(calls).toEqual(['rapor']);
      release();
      await vi.waitFor(() => expect(calls).toEqual(['rapor', 'kapat']));
    } finally { release(); rt.stop(); }
  });

  it('reddedilen rapor gönderilmiş sayılmaz, yeni oturumda tekrar gönderilir', async () => {
    let token = 'eski';
    const reports: string[] = [];
    const rt = new OfflineRuntime({ apiBase: '/api', idbFactory: new IDBFactory(), getDeviceToken: () => 'dev',
      getSessionToken: () => token, fetchImpl: async url => {
        if (String(url).endsWith('/sync-reports')) {
          reports.push(token);
          if (token === 'eski') return Response.json({ message: 'Oturum kapandı' }, { status: 401 });
        }
        return Response.json({});
      } });
    try {
      rt.setTerminal('k');
      await rt.log.ready;
      rt.log.beginOutage(false);
      await rt['finishOutage']();
      expect(rt.log.entries().some(e => e.text.includes('raporu gönderildi'))).toBe(false);
      token = 'yeni';
      rt.registerSession(session('ali', token));
      await vi.waitFor(() => expect(reports).toEqual(['eski', 'yeni']));
      await vi.waitFor(() => expect(rt.log.entries().filter(e => e.text.includes('raporu gönderildi'))).toHaveLength(1));
    } finally { rt.stop(); }
  });

  it('işletme değişirse reddedilen raporu aynı adlı terminale göndermez', async () => {
    const reports: string[] = [];
    const rt = new OfflineRuntime({ apiBase: '/api', idbFactory: new IDBFactory(), getDeviceToken: () => 'dev',
      getSessionToken: () => 's', fetchImpl: async url => {
        if (String(url).endsWith('/sync-reports')) {
          reports.push('rapor');
          return Response.json({}, { status: 403 });
        }
        return Response.json({});
      } });
    try {
      rt.setTerminal('k', { businessId: 'ilk' });
      await rt.log.ready;
      rt.log.beginOutage(false);
      await rt['finishOutage']();
      expect(rt['pendingReports']).toHaveLength(1);
      rt.setTerminal('k', { businessId: 'ikinci' });
      rt.registerSession(session('veli', 's'));
      await rt['flushReports']();
      expect(reports).toEqual(['rapor']);
      expect(rt.log.entries().some(e => e.kind === 'report')).toBe(false);
    } finally { rt.stop(); }
  });

  it('rapor yanıtı takılırsa oturum kapatmayı en fazla üç saniye erteler', async () => {
    let closed = 0;
    let release!: () => void;
    const wait = new Promise<void>(resolve => { release = resolve; });
    const rt = new OfflineRuntime({ apiBase: '/api', idbFactory: new IDBFactory(), getDeviceToken: () => 'dev',
      getSessionToken: () => 's', fetchImpl: async url => {
        if (String(url).endsWith('/sync-reports')) await wait;
        if (String(url).endsWith('/pos/session')) closed++;
        return Response.json({});
      } });
    try {
      rt.setTerminal('k');
      await rt.log.ready;
      rt.log.beginOutage(false);
      rt['revokes'].set('s', 'ali');
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      const drain = rt['completeDrain']();
      await vi.advanceTimersByTimeAsync(3000);
      await drain;
      expect(closed).toBe(1);
    } finally { release(); vi.useRealTimers(); rt.stop(); }
  });
});

it.each([0,403,500,404])('çevrimiçi ikinci kasanın ayırması ana oturumdan bağımsızdır (%i)', async code => {
  const fetchImpl = vi.fn(async () => Response.json({ message: 'yanıt' }, {status:code || 500}));
  const rt = new OfflineRuntime({apiBase:'/api', idbFactory:new IDBFactory(), getDeviceToken:()=> 'device', getSessionToken:()=>code?'session':null, fetchImpl});
  try {
    rt.setTerminal('ana');
    await rt.printReviews.list('ana');
    const at = new Date().toISOString();
    const reserve = () => rt.hub['d'].cloudPayment!({ opId:'op', ticketId:'t1', membershipId:'m2', staffName:'Ece',
      createdAt:at, kind:'COMMAND', origin:{terminalId:'ikinci',deviceTime:at},
      cmd:{ type:'PAY', mode:'AMOUNT', paymentMethodId:'kart', amount:6000, expectedRemaining:6000 } }, 'onlineHold');
    expect(await reserve().catch(() => false)).toBe(code === 0 || code === 403);
    expect((await rt.printReviews.interrupted('ana')).length).toBe(code === 0 || code === 403 ? 1 : 0);
    if (!code) expect(fetchImpl).not.toHaveBeenCalled();
  } finally {rt.stop();}
});

it.each(['çekim', 'bağlantı', 'oturum', 'eşzamanlı çekim', 'ilk ret'] as const)('yerel ağda %s geldiğinde beş saniyelik tur beklenmeden çekim bildirilir', async trigger => {
  const rt = new OfflineRuntime({ apiBase: '/api', idbFactory: new IDBFactory(), getSessionToken: () => 'session',
    getDeviceToken: () => 'device', fetchImpl: async () => Response.json({}) });
  const opId = crypto.randomUUID();
  try {
    rt.setTerminal('ikinci');
    if (trigger !== 'oturum') rt.registerSession(session('m1', 'session'));
    await rt.db.ready;
    const route = vi.spyOn(rt.hub, 'route', 'get').mockReturnValue(trigger === 'bağlantı' ? 'local' : 'hub');
    vi.spyOn(rt.hub, 'role', 'get').mockReturnValue('client');
    vi.spyOn(rt.hub, 'onlineNoticeReady', 'get').mockReturnValue(false);
    vi.spyOn(rt.hub, 'start').mockImplementation(() => {});
    const changes = vi.spyOn(rt.hub, 'subscribe');
    const send = vi.spyOn(rt.hub, 'payCheck').mockResolvedValue({ kind: 'accepted',
      response: { opId, cloudHeld: true } as import('./hub/protocol').CommandResponse });
    if (trigger === 'ilk ret') send.mockResolvedValueOnce({ kind: 'rejected',
      response: { opId, code: 'PAY_STALE' } as import('./hub/protocol').CommandResponse });
    rt.start();
    rt.hub.mirror.hub = { terminalId: 'ana', cloud: 'offline', pending: 0, conflicts: 0,
      cloudReservations: true, onlineNotice: true, chargeNotice: true };
    if (trigger === 'eşzamanlı çekim') {
      let release!: () => void;
      const delayed = new Promise<void>(resolve => { release = resolve; });
      vi.spyOn(rt.printReviews, 'interrupted').mockImplementationOnce(async () => {
        await delayed;
        return [];
      });
      rt.printReviews.refresh();
      setTimeout(release, 20);
    }
    await rt.printReviews.restore({ terminalId: 'ikinci', opId, ticketId: 't1', membershipId: 'm1',
      ticket: '#41', methodId: 'kart', expectedRemaining: 6000, amount: 6000, card: true,
      external: 'CHARGED', at: new Date().toISOString() });
    if (trigger === 'ilk ret') {
      await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
      const [pending] = await rt.printReviews.list('ikinci');
      expect(pending.notifyingHub).toBe(true);
      expect(pending.chargeNotified).not.toBe(true);
      expect(send).toHaveBeenCalledTimes(1);
      route.mockReturnValue('local');
      for (const [notify] of changes.mock.calls) notify();
      route.mockReturnValue('hub');
      for (const [notify] of changes.mock.calls) notify();
    }
    if (trigger === 'oturum') rt.registerSession(session('m1', 'session'));
    if (trigger === 'bağlantı') {
      expect(send).not.toHaveBeenCalled();
      route.mockReturnValue('hub');
      for (const [notify] of changes.mock.calls) notify();
    }
    await vi.waitFor(async () => expect(await rt.printReviews.list('ikinci')).toMatchObject([
      { opId, chargeNotified: true, notifiedHubId: 'ana' },
    ]), { timeout: 1000 });
    expect(send.mock.calls.map(c => [c[0].opId, c[2]])).toEqual(Array(trigger === 'ilk ret' ? 2 : 1).fill([opId, 'notice']));
    expect(rt.outbox.size).toBe(0);
  } finally { rt.stop(); }
});

it('çekim alındısı kaybolup iki kasa yeniden açıldığında yinelenen bildirim tek ödeme engeli bırakır', async () => {
  const mainDb = new IDBFactory();
  const clientDb = new IDBFactory();
  const open = async (id: 'ana' | 'ikinci') => {
    const rt = new OfflineRuntime({ apiBase: '/api', idbFactory: id === 'ana' ? mainDb : clientDb,
      getDeviceToken: () => 'device', getSessionToken: () => id === 'ana' ? null : 's',
      fetchImpl: async () => Response.json({}) });
    rt.setTerminal(id);
    await rt.db.ready;
    if (id === 'ikinci') {
      rt.registerSession(session('m2', 's'));
      rt['started'] = true;
      vi.spyOn(rt.hub, 'route', 'get').mockReturnValue('hub');
      rt.hub.mirror.hub = { terminalId: 'ana', cloud: 'offline', pending: 0, conflicts: 0,
        onlineNotice: true, cloudReservations: true };
    }
    return rt;
  };
  const opId = crypto.randomUUID();
  let main = await open('ana');
  let client = await open('ikinci');
  try {
    await client.printReviews.restore({ terminalId: 'ikinci', ticketId: 't1', membershipId: 'm2',
      ticket: '#41', opId, at: new Date().toISOString(), card: true, methodId: 'kart',
      amount: 6000, expectedRemaining: 6000, external: 'CHARGED' });
    const first = vi.spyOn(client.hub, 'payCheck').mockImplementation(async entry => {
      await main.hub['d'].cloudPayment!(toHubEntry(entry), 'notice');
      return { kind: 'unreachable' };
    });
    await client['announceInterruptedCharges']();
    expect(first.mock.calls.map(([e, , phase]) => [e.opId, phase])).toEqual([[opId, 'notice']]);
    expect(await main.printReviews.list('ana')).toHaveLength(1);
    expect(await client.printReviews.list('ikinci')).toMatchObject([{ opId, notifyingHub: true }]);
    main.stop();
    client.stop();
    main = await open('ana');
    client = await open('ikinci');
    const retry = vi.spyOn(client.hub, 'payCheck').mockImplementation(async entry => {
      const deliver = () => main.hub['d'].cloudPayment!(toHubEntry(entry), 'notice');
      const replies = await Promise.all([deliver(), deliver()]);
      return { kind: 'accepted', response: { cloudHeld: replies.every(Boolean), opId: entry.opId } as import('./hub/protocol').CommandResponse };
    });
    await client['announceInterruptedCharges']();
    await client['announceInterruptedCharges']();
    expect(retry.mock.calls.map(([e, , phase]) => [e.opId, phase])).toEqual([[opId, 'notice']]);
    expect(await main.printReviews.list('ana')).toMatchObject([{ opId, external: 'CHARGED', amount: 6000 }]);
    expect(await client.printReviews.list('ikinci')).toMatchObject([{ opId, chargeNotified: true }]);
    await expect(main.verifyBeforePayment('t1')).rejects.toMatchObject({ code: 'POS_PAY_REVIEW' });
    expect(main.outbox.size + client.outbox.size).toBe(0);
  } finally { main.stop(); client.stop(); }
});

it('sunucuda tamamı ödenen adisyonun eski çekim bildirimi incelemeyi yeniden açmaz', async () => {
  const opId = crypto.randomUUID();
  const at = new Date().toISOString();
  const payment = { id: 'p1', paymentMethodId: 'kart', amount: 6000, status: 'SUCCESS', kind: 'CARD' };
  const ticket = { id: 't1', status: 'PAID', version: 5, total: 6000, paidTotal: 6000, remaining: 0, payments: [payment], lines: [] };
  const rt = new OfflineRuntime({ apiBase: '/api', idbFactory: new IDBFactory(), getSessionToken: () => 'session',
    getDeviceToken: () => 'device', fetchImpl: async url => Response.json(String(url).endsWith(opId)
      ? { clientOpId: opId, type: 'PAY', ticketId: 't1', applied: true, ticket, payment } : {}) });
  try {
    rt.setTerminal('ana');
    rt.registerSession(session('m1', 'session'));
    await rt.db.ready;
    const notify = (id: string) => rt.hub['d'].cloudPayment!({ opId: id, ticketId: 't1', membershipId: 'm2',
      staffName: 'Ece', createdAt: at, kind: 'COMMAND', origin: { terminalId: 'ikinci', deviceTime: at },
      cmd: { type: 'PAY', paymentMethodId: 'kart', amount: 6000, expectedRemaining: 6000, mode: 'AMOUNT' } }, 'notice');
    expect(await notify(opId)).toBe(true);
    const [row] = await rt.printReviews.list('ana');
    expect(await rt.inspectPaymentReview(row, 'm1')).toBe('recorded');
    await rt.finishPaymentReview(row);
    expect(await rt.printReviews.list('ana')).toHaveLength(0);
    await notify(opId);
    expect(await rt.printReviews.list('ana')).toHaveLength(0);
    const other = crypto.randomUUID();
    expect(await notify(other)).toBe(true);
    expect(await rt.printReviews.list('ana')).toMatchObject([{ opId: other, external: 'CHARGED' }]);
    expect(rt.outbox.size).toBe(0);
  } finally { rt.stop(); }
});

it('kilitli ana kasanın görmediği adisyonda doğrulanan ilk kart, ikinci payı kilitlemez', async () => {
  const rt = new OfflineRuntime({ apiBase: '/api', idbFactory: new IDBFactory(),
    getDeviceToken: () => 'dev', getSessionToken: () => null });
  try {
    rt.setTerminal('ana');
    await rt.db.ready;
    const at = new Date().toISOString();
    const cloud = rt.hub['d'].cloudPayment!;
    const first = { opId: crypto.randomUUID(), ticketId: 'new', membershipId: 'm2', staffName: 'Ece',
      createdAt: at, kind: 'COMMAND', origin: { terminalId: 'ikinci', deviceTime: at },
      cmd: { type: 'PAY', mode: 'AMOUNT', paymentMethodId: 'kart', amount: 3000, expectedRemaining: 6000 } } as const;
    expect(await cloud(first, 'onlineHold')).toBe(true);
    const result = (remaining: number) => {
      const cmd = { ...first.cmd, cloudResult: { status: 'SUCCESS', paymentId: 'p1', version: 2, remaining } };
      return cloud({ ...first, cmd }, 'result');
    };
    expect(await result(2900)).toBe(false);
    expect(await rt.printReviews.pendingAmount('ana', 'new')).toBe(3000);
    expect(await result(3000)).toBe(true);
    expect(await result(3000)).toBe(true);
    expect(await rt.printReviews.pendingAmount('ana', 'new')).toBeUndefined();
    expect(await cloud({ ...first, opId: crypto.randomUUID(), cmd: { ...first.cmd, expectedRemaining: 3000 } }, 'onlineHold')).toBe(true);
  } finally { rt.stop(); }
});

it('geç dönen fiş paketi yeni terminalin yazıcılarını ezmez', async () => {
  const { loadKit } = await import('./localPrint');
  writeTerminalToken('ipt');
  let release!: (r: Response) => void;
  const first = new Promise<Response>(resolve => { release = resolve; });
  const reply = (terminalName: string) => Response.json({ version: 1, printers: [], terminalName });
  const rt: OfflineRuntime = new OfflineRuntime({
    apiBase: '/api', idbFactory: null, getDeviceToken: () => 'ipt', getSessionToken: () => 'pss',
    fetchImpl: vi.fn(async (input: RequestInfo | URL) => String(input).includes('/print/kit')
      ? (rt.terminalId === 'a' ? first : reply('Yeni')) : Response.json({})),
  });
  try {
    rt.setTerminal('a');
    const old = rt.refreshPrintKit();
    rt.setTerminal('b');
    await rt.refreshPrintKit();
    release(reply('Eski'));
    await old;
    expect(loadKit()?.terminalName).toBe('Yeni');
  } finally { rt.stop(); writeTerminalToken(null); }
});

it('diğer sekme eşlemeyi kaldırınca eski oturum fiş paketini geri yazamaz', async () => {
  const { loadKit } = await import('./localPrint');
  writeTerminalToken('ipt');
  const rt = new OfflineRuntime({
    apiBase: '/api', idbFactory: null, getDeviceToken: () => 'ipt', getSessionToken: () => 'pss',
    fetchImpl: vi.fn(async () => {
      writeTerminalToken(null);
      return Response.json({ version: 1, printers: [], terminalName: 'Eski' });
    }),
  });
  try {
    await rt.refreshPrintKit();
    expect(loadKit()).toBeNull();
  } finally { rt.stop(); writeTerminalToken(null); }
});

it('yazdırma paketi geçici hatadan sonra sonraki yoklamada alınır, başarılı istek tekrarlanmaz', async () => {
  writeTerminalToken('ipt');
  let calls = 0;
  const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now());
  const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
    if (!String(input).endsWith('/pos/print/kit')) return Response.json({});
    if (++calls === 1) throw new TypeError('Ağ kesildi');
    return Response.json({ version: 1, printers: [] });
  });
  const rt = new OfflineRuntime({
    apiBase: '/api', idbFactory: null, getDeviceToken: () => 'ipt', getSessionToken: () => 'pss', fetchImpl,
  });
  try {
    await rt.refreshPrintKit();
    await rt.refreshPrintKit();
    expect(calls).toBe(1);
    clock.mockReturnValue(Date.now() + 10_000);
    await rt.refreshPrintKit();
    expect(calls).toBe(2);
    clock.mockReturnValue(Date.now() + 10_000);
    await rt.refreshPrintKit();
    expect(calls).toBe(2);
  } finally { clock.mockRestore(); rt.stop(); writeTerminalToken(null); }
});

it('yazdırma paketi eski isteği geç bitse de yeni ayar korunur', async () => {
  const { loadKit } = await import('./localPrint');
  let finish!: (r: Response) => void;
  const pending = new Promise<Response>(resolve => { finish = resolve; });
  const reply = (terminalName: string) => Response.json({ version: 1, printers: [], terminalName });
  let calls = 0;
  writeTerminalToken('ipt');
  const rt = new OfflineRuntime({
    apiBase: '/api', idbFactory: null, getDeviceToken: () => 'ipt', getSessionToken: () => 'pss',
    fetchImpl: vi.fn(async (input: RequestInfo | URL) => String(input).endsWith('/pos/print/kit')
      ? (++calls === 1 ? pending : reply('Yeni')) : Response.json({})),
  });
  try {
    const old = rt.refreshPrintKit();
    await rt.refreshPrintKit(true);
    finish(reply('Eski'));
    await old;
    expect(loadKit()?.terminalName).toBe('Yeni');
  } finally { rt.stop(); writeTerminalToken(null); }
});

it.each([true, false])('iki sekmede fiş ayarı değişince daha yeni paket kalır (eski yanıt gecikti: %s)', async lateOld => {
  const { loadKit } = await import('./localPrint');
  writeTerminalToken('ipt');
  const reply = (old: boolean) => Response.json({
    version: 1, at: old ? '2026-12-01T10:00:00Z' : '2026-12-01T10:00:02Z',
    printers: [], billPrinterId: old ? 'eski' : 'yeni',
    ...(old ? { billLogoByColumns: { 32: { stride: 1, height: 1, bits: 'gA==' } } } : {}),
  });
  let finish!: (r: Response) => void;
  const slow = new Promise<Response>(resolve => { finish = resolve; });
  const tab = (response: Promise<Response>) => new OfflineRuntime({
    apiBase: '/api', idbFactory: null, getDeviceToken: () => 'ipt', getSessionToken: () => 'pss',
    fetchImpl: vi.fn(async () => response),
  });
  const a = tab(slow);
  const b = tab(Promise.resolve(reply(!lateOld)));
  try {
    const pending = a.refreshPrintKit();
    await b.refreshPrintKit(true);
    finish(reply(lateOld));
    await pending;
    expect(loadKit()?.billPrinterId).toBe('yeni');
    expect(loadKit()?.billLogoByColumns).toBeUndefined();
  } finally { a.stop(); b.stop(); writeTerminalToken(null); }
});

it('fiş paketi yazma sırasındayken eşleme kalkarsa eski yazıcı dönmez', async () => {
  const { loadKit } = await import('./localPrint');
  writeTerminalToken('ipt');
  const rt = new OfflineRuntime({
    apiBase: '/api', idbFactory: null, getDeviceToken: () => 'ipt', getSessionToken: () => 'pss',
    fetchImpl: vi.fn(async () => Response.json({ version: 1, printers: [], terminalName: 'Eski' })),
  });
  const request = vi.fn(async (_key: string, run: () => void) => {
    writeTerminalToken(null);
    run();
  });
  vi.stubGlobal('navigator', { locks: { request } });
  try {
    await rt.refreshPrintKit();
    expect(request).toHaveBeenCalledOnce();
    expect(loadKit()).toBeNull();
  } finally { vi.unstubAllGlobals(); rt.stop(); writeTerminalToken(null); }
});

it('kapanmış kasanın geç gelen kuyruk bildirimi yeni kasanın yazıcı ayarlarını değiştirmeye çalışmaz', () => {
  const rt = new OfflineRuntime({ apiBase: '/api', idbFactory: null, fetchImpl: vi.fn(async () => Response.json({})),
    getDeviceToken: () => 'ipt', getSessionToken: () => 'pss' });
  rt.start();
  rt.stop();
  const refresh = vi.spyOn(rt, 'refreshPrintKit').mockResolvedValue(undefined);
  rt['onSyncEvent']({ type: 'drained', remaining: 0 });
  expect(refresh).not.toHaveBeenCalled();
});

it.each(['aynı', 'kilit', 'görevli', 'kapat', 'eşleme', 'yeniden aç', 'fiş kontrolü'])('mutfak isteğinde adisyon okunurken oturum değişimi (%s)', async mode => {
  let token = 's';
  let device = 'd';
  const commands: string[] = [];
  const ticket = { id: 'tk', number: 1, version: 1, status: 'OPEN', lines: [], payments: [] };
  const rt = new OfflineRuntime({ apiBase: '/api', idbFactory: new IDBFactory(), getDeviceToken: () => device, getSessionToken: () => token,
    fetchImpl: async input => {
      const path = String(input);
      if (path.endsWith('/tickets/tk/commands')) {
        commands.push(path);
        return Response.json({ ticket });
      }
      if (path.endsWith('/tickets/tk')) {
        if (mode === 'kilit') rt.onLock();
        if (mode === 'görevli') { token = 's2'; rt.setStaff({ membershipId: '2', name: 'Ece' }); }
        if (mode === 'kapat') rt.stop();
        if (mode === 'yeniden aç') { rt.stop(); rt['started'] = true; }
        if (mode === 'eşleme') device = 'd2';
        return Response.json(ticket);
      }
      return Response.json({});
    } });
  try {
    rt['started'] = true;
    rt.setStaff({ membershipId: '1', name: 'Ali' });
    if (mode === 'fiş kontrolü') vi.spyOn(rt.printReviews, 'verify').mockImplementationOnce(async () => { rt.onLock(); });
    rt['kitchenWait'].add('tk');
    await rt.sendKitchen('tk');
    expect(commands).toHaveLength(mode === 'aynı' ? 1 : 0);
    expect(rt['kitchenWait'].has('tk')).toBe(mode !== 'aynı');
  } finally { rt.stop(); }
});

it.each(['normal', 'kontrol', 'ilk gönderim'])('otomatik mutfak listesi oturum değiştirmez (%s)', async mode => {
  const rt = new OfflineRuntime({ apiBase: '/api', idbFactory: new IDBFactory(), getDeviceToken: () => 'd', getSessionToken: () => 's', fetchImpl: vi.fn() });
  try {
    rt['started'] = true;
    rt.setStaff({ membershipId: '1', name: 'Ali' });
    rt.setPolicy({ enabled: true, maxMinutes: 240, allowCash: true, cardLater: false, kitchenOnSync: 'AUTO' });
    for (const name of ['refreshPrintKit', 'refreshPrints', 'refreshDrawer', 'checkLostOps'] as const) {
      vi.spyOn(rt, name).mockResolvedValue(undefined);
    }
    rt['kitchenWait'].add('a');
    rt['kitchenWait'].add('b');
    vi.spyOn(rt.printReviews, 'list').mockImplementationOnce(async () => {
      if (mode === 'kontrol') rt.onLock();
      return [];
    });
    const send = vi.spyOn(rt, 'sendKitchen').mockImplementation(async () => {
      if (mode === 'ilk gönderim') rt.setStaff({ membershipId: '2', name: 'Ece' });
    });
    await rt['afterDrain']();
    expect(send.mock.calls.map(([id]) => id)).toEqual(mode === 'normal' ? ['a', 'b'] : mode === 'kontrol' ? [] : ['a']);
  } finally { rt.stop(); }
});

it('kesintide menü birimi değişse de geçen süre geri alınamaz', async () => {
  const rt = new OfflineRuntime({ apiBase: '/api', idbFactory: null, fetchImpl: vi.fn(), getDeviceToken: () => 'ipt', getSessionToken: () => null });
  await rt.outbox.ready;
  const tick = vi.spyOn(performance, 'now').mockReturnValue(0);
  try {
    const fetchedAt = Date.now();
    const rules = { policy: {}, fetchedAt, expiresAt: fetchedAt + 60000 } as PriceRules;
    rt.notePricing({ ...rules, currency: 'EUR' }, true);
    expect(requiresOnlinePrice(rt.pricing)).toBe(false);
    tick.mockReturnValue(61000);
    rt.notePricing({ ...rules, currency: 'USD' }, true);
    expect(rt.pricing?.currency).toBe('USD');
    expect(requiresOnlinePrice(rt.pricing)).toBe(true);
  } finally {
    tick.mockRestore();
    rt.stop();
  }
});

it('kesintide işlem uyarısında son masayı gösterir, açılış kaydının yerini değiştirmez', async () => {
  const rt = new OfflineRuntime({ apiBase: '/api', idbFactory: null, fetchImpl: vi.fn(), getDeviceToken: () => 'ipt', getSessionToken: () => null });
  try {
    rt.engine.stop();
    rt.setTerminal('t');
    rt.setStaff({ membershipId: 'm', name: 'Ali' });
    await rt.snapshots.save('floor', { areas: [{ id: 's', name: 'Salon', tables: [{ id: 'b', name: 'Masa 4' }] }] } as never);
    const open = await rt.newOpenEntry({ tableId: 'a', tableName: 'Masa 3' }, false);
    await rt.outbox.add(open);
    const move = (fromTableId: string, tableId: string) => rt.outbox.add({
      opId: crypto.randomUUID(), terminalId: 't', ticketId: open.ticketId, kind: 'COMMAND', membershipId: 'm',
      staffName: 'Ali', createdAt: new Date().toISOString(), offline: true,
      cmd: { type: 'MOVE_TABLE', fromTableId, tableId },
    });
    await move('a', 'b');
    await move('a', 'c');
    expect(rt.ticketName(open.ticketId)).toContain('Masa 4 ·');
    expect(rt.localTickets()[0].tableName).toBe('Masa 3');
    await move('b', 'c');
    expect(rt.ticketName(open.ticketId)).not.toContain('Masa');
  } finally { rt.stop(); }
});

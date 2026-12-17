import { describe, expect, it, vi } from 'vitest';

import { deviceLock, OfflineRuntime } from './runtime';

const session = (id: string, token: string) => ({ sessionToken: token, expiresAt: new Date(Date.now() + 3600_000).toISOString(), staff: { membershipId: id, name: id, initials: 'X' } });

describe('çalışma ortamı (runtime)', () => {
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
      if (url.endsWith('/mutfak/retry')) return Response.json({ message: 'Teslim belirsiz. Çıktıyı kontrol edin.' }, { status: 400 });
      if (url.endsWith('/soguk/retry')) return Response.json({});
      return Response.json({ applied: true, print: { jobs: [
        { id: 'bar', status: 'PRINTED' },
        { id: 'mutfak', status: 'FAILED', error: 'Yazıcı hatası.' },
        { id: 'soguk', status: 'FAILED' },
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

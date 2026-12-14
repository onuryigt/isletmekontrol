import { describe, expect, it, vi } from 'vitest';

import { deviceLock, OfflineRuntime } from './runtime';

const session = (id: string, token: string) => ({ sessionToken: token, expiresAt: new Date(Date.now() + 3600_000).toISOString(), staff: { membershipId: id, name: id, initials: 'X' } });

describe('çalışma ortamı (runtime)', () => {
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

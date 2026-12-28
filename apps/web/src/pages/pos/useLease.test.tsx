/**
 * Adisyon düzenleme kirasının (masa kilidi) zamanlama testleri. Beklenen
 * davranış yazılıdır, uygulama biçimi değil: ekrandan çıkınca masa kilitli
 * kalmaz, ekranda kalınca kilit sürer, başkasının kilidine dokunulmaz.
 * Kilit yanıtları elle bitirilir, süreler sahte saatle ilerletilir.
 */
import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiError } from '../../api/client';
import type { Ticket } from '../../lib/pos';
import type { LiveHub } from './floorHooks';
import { OfflineProvider } from './offline/OfflineContext';
import { OfflineRuntime } from './offline/runtime';
import type { PosApi } from './posApi';
import { useLease } from './useLease';

const RENEW = 200;
/** Göndermeden önceki yarım saniyelik beklemeyi rahatça aşar. */
const SEND_WAIT = 600;

const ticketOf = (id: string) => ({ id, status: 'OPEN', version: 1, lines: [] }) as unknown as Ticket;
const A = ticketOf('a');
const B = ticketOf('b');

type LiveEvent = Parameters<Parameters<LiveHub['subscribe']>[0]>[0];
type Send = 'sendOrder' | 'release';

const lockedByOther = () => new ApiError(409, 'Adisyonu başkası düzenliyor.', 'TICKET_LOCKED', { lock: { name: 'Görevli İki', terminalName: 'El 2' } });
const networkError = () => new ApiError(0, 'Bağlantı yok', 'NETWORK');

/** Yanıtı testin bitirdiği istek. */
function pendingCall<T>() {
  let resolve!: (value: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((ok, no) => { resolve = ok; reject = no; });
  return { promise, resolve, reject };
}

const lock = vi.fn<(id: string, takeover?: boolean) => Promise<{ ticket: Ticket }>>();
const unlock = vi.fn<(id: string) => Promise<{ ticket: Ticket; released: boolean }>>();
const api = { lock, unlock } as unknown as PosApi;
const onTicket = vi.fn<(t: Ticket) => void>();
const onFatal = vi.fn(() => false);
const listeners = new Set<(e: LiveEvent) => void>();
const live: LiveHub = {
  status: 'live',
  subscribe: (fn) => { listeners.add(fn); return () => { listeners.delete(fn); }; },
};
const emit = (e: LiveEvent) => act(() => listeners.forEach((fn) => fn(e)));

const mount = (first: Ticket | null = A, wrapper?: (p: { children: ReactNode }) => ReactNode) =>
  renderHook(({ ticket }) => useLease(api, ticket, live, { terminalId: 'd', onTicket, onFatal, renewMs: RENEW }), { initialProps: { ticket: first }, wrapper });
type Hook = ReturnType<typeof mount>;

const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const locks = (id: string) => lock.mock.calls.filter(([x]) => x === id).length;
const unlocks = (id: string) => unlock.mock.calls.filter(([x]) => x === id).length;

/** Gönderir ve sonucu (hata dahil) döndürür. */
async function send(hook: Hook, how: Send = 'sendOrder', id = 'a') {
  const result = (how === 'sendOrder' ? hook.result.current.sendOrder(id) : hook.result.current.release()).then(
    (value) => ({ ok: true as const, value }),
    (error: unknown) => ({ ok: false as const, error }),
  );
  await wait(SEND_WAIT);
  return result;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.resetAllMocks();
  onFatal.mockReturnValue(false);
  lock.mockImplementation(async (id) => ({ ticket: ticketOf(id) }));
  unlock.mockImplementation(async (id) => ({ ticket: ticketOf(id), released: true }));
});
afterEach(() => {
  vi.useRealTimers();
  listeners.clear();
});

describe('Masa kilidi · gönderme', () => {
  it.each<Send>(['sendOrder', 'release'])('%s başarılı olunca ekran kapanana dek kilit yenilenmez', async (how) => {
    const hook = mount();
    await wait(RENEW);
    expect(locks('a')).toBe(2);
    expect((await send(hook, how)).ok).toBe(true);
    expect(unlocks('a')).toBe(1);
    const before = locks('a');
    await wait(3 * RENEW);
    expect(locks('a')).toBe(before);
  });

  it.each<Send>(['sendOrder', 'release'])('%s ile bırakılan masa, ekran geç kapansa da ikinci kez bırakılmaz', async (how) => {
    const hook = mount();
    await wait(0);
    expect((await send(hook, how)).ok).toBe(true);
    await wait(RENEW);
    hook.unmount();
    await wait(3 * RENEW);
    expect(unlocks('a')).toBe(1);
  });

  it('gönderme sürerken kilit yenilenmez', async () => {
    const hook = mount();
    await wait(0);
    const answer = pendingCall<{ ticket: Ticket; released: boolean }>();
    unlock.mockReturnValueOnce(answer.promise);
    const sending = hook.result.current.sendOrder('a');
    await wait(SEND_WAIT + 3 * RENEW);
    expect(unlocks('a')).toBe(1);
    expect(locks('a')).toBe(1);
    await act(async () => { answer.resolve({ ticket: A, released: true }); await sending; });
  });

  it('aynı adisyonda kalınınca kilit yeniden alınır, yenilenir ve çıkışta bırakılır', async () => {
    const hook = mount();
    await wait(0);
    await send(hook);
    const before = locks('a');
    await act(async () => { expect(await hook.result.current.retry()).toBe(true); });
    expect(locks('a')).toBe(before + 1);
    await wait(3 * RENEW);
    expect(locks('a')).toBe(before + 4);
    expect(unlocks('a')).toBe(1);
    hook.unmount();
    await wait(RENEW);
    expect(unlocks('a')).toBe(2);
  });

  it('aynı adisyonda kalınca ilk kilit isteği ağda kaybolsa da yenileme sürer', async () => {
    const hook = mount();
    await wait(0);
    await send(hook);
    const before = locks('a');
    lock.mockRejectedValueOnce(networkError());
    await act(async () => { expect(await hook.result.current.retry()).toBe(false); });
    await wait(2 * RENEW);
    expect(locks('a')).toBe(before + 3);
    expect(hook.result.current.readOnly).toBeNull();
  });

  it('gönderdikten sonra açılan başka adisyonun kilidi alınır ve yenilenir', async () => {
    const hook = mount();
    await wait(0);
    await send(hook);
    hook.rerender({ ticket: B });
    await wait(2 * RENEW);
    expect(locks('b')).toBe(3);
    expect(unlocks('b')).toBe(0);
  });

  it('bırakma isteği başarısız olunca kilit elde kalır, yenileme sürer, çıkışta yeniden bırakılır', async () => {
    const hook = mount();
    await wait(0);
    unlock.mockRejectedValueOnce(networkError());
    expect(await send(hook)).toMatchObject({ ok: false, error: { code: 'NETWORK' } });
    const before = locks('a');
    await wait(2 * RENEW);
    expect(locks('a')).toBe(before + 2);
    expect(hook.result.current.readOnly).toBeNull();
    expect(unlocks('a')).toBe(1);
    hook.unmount();
    expect(unlocks('a')).toBe(2);
  });

  it('bırakma isteği başarısız olduktan hemen sonra çıkılınca kilit yine bırakılır', async () => {
    const hook = mount();
    await wait(0);
    unlock.mockRejectedValueOnce(networkError());
    const before = locks('a');
    const failed = hook.result.current.sendOrder('a').catch((error: unknown) => error);
    // Yalnız gönderme beklemesi kadar ilerle; araya giren yenileme kusuru gizler.
    await wait(500);
    expect(await failed).toBeInstanceOf(ApiError);
    expect(locks('a')).toBe(before);
    hook.unmount();
    await wait(0);
    expect(unlocks('a')).toBe(2);
  });

  it('sunucu released:false derse gönderildi sayılmaz, sonraki yenileme kilidin kimde olduğunu gösterir', async () => {
    const hook = mount();
    await wait(0);
    unlock.mockResolvedValueOnce({ ticket: A, released: false });
    const result = await send(hook);
    expect(result.ok).toBe(false);
    expect(!result.ok && (result.error as Error).message).toMatch(/kayda geçmedi/);
    lock.mockRejectedValue(lockedByOther());
    await wait(RENEW);
    expect(hook.result.current.readOnly).toMatchObject({ kind: 'locked', name: 'Görevli İki', terminalName: 'El 2' });
    hook.unmount();
    expect(unlocks('a')).toBe(1);
  });

  it.each([
    ['kilit boş ve bütün ürünler gönderilmişse sipariş kayıtlıdır', null, true, true],
    ['kilit boş ama gönderilmemiş ürün varsa kayıtlı sayılmaz', null, false, false],
    ['kilit başkasındaysa kayıtlı sayılmaz', { membershipId: 'x', name: 'Görevli İki' }, true, false],
  ])('ilk yanıt kaybolup istek yinelenince: %s', async (_ad, kilit, sent, ok) => {
    const hook = mount();
    await wait(0);
    const saved = { ...A, lock: kilit, lines: [{ id: 'l1', sent }] } as unknown as Ticket;
    unlock.mockResolvedValueOnce({ ticket: saved, released: false });
    const result = await send(hook);
    expect(result.ok).toBe(ok);
    hook.unmount();
  });
});

describe('Masa kilidi · gönderme yanıtı geç gelirse', () => {
  /** Gönderir; bırakma yanıtı testin elinde kalır. */
  async function pendingSend(hook: Hook) {
    await wait(0);
    const answer = pendingCall<{ ticket: Ticket; released: boolean }>();
    unlock.mockReturnValueOnce(answer.promise);
    const result = hook.result.current.sendOrder('a').then(() => 'gönderildi', (e: ApiError) => e.code);
    await wait(SEND_WAIT);
    return { answer, result };
  }

  it('ekran başka adisyona geçtiyse gönderilmiş sayılır, yeni adisyonun kilidine dokunulmaz', async () => {
    const hook = mount();
    const { answer, result } = await pendingSend(hook);
    hook.rerender({ ticket: B });
    await wait(0);
    await act(async () => { answer.resolve({ ticket: A, released: true }); });
    expect(await result).toBe('gönderildi');
    expect(unlocks('a')).toBe(1);
    const before = locks('b');
    await wait(2 * RENEW);
    expect(locks('b')).toBe(before + 2);
    hook.unmount();
    expect(unlocks('b')).toBe(1);
  });

  it('ekran başka adisyona geçmişken kayda geçmezse hata döner, yeni adisyonun kilidi yine bırakılır', async () => {
    const hook = mount();
    const { answer, result } = await pendingSend(hook);
    hook.rerender({ ticket: B });
    await wait(0);
    await act(async () => { answer.resolve({ ticket: A, released: false }); });
    expect(await result).toBe('POS_ORDER_NOT_SAVED');
    hook.unmount();
    expect(unlocks('b')).toBe(1);
    expect(unlocks('a')).toBe(1);
  });
});

describe('Masa kilidi · geç gelen yanıt', () => {
  it('ilk kilit yanıtı ekrandan çıkınca gelirse masa bir kez bırakılır', async () => {
    const answer = pendingCall<{ ticket: Ticket }>();
    lock.mockReturnValueOnce(answer.promise);
    const hook = mount();
    hook.unmount();
    await wait(RENEW);
    await act(async () => { answer.resolve({ ticket: A }); });
    await wait(5 * RENEW);
    expect(unlock.mock.calls).toEqual([['a']]);
    expect(onTicket).not.toHaveBeenCalled();
    expect(locks('a')).toBe(1);
  });

  it('yenileme yanıtı ekrandan çıkınca gelirse ardından masa bir kez bırakılır', async () => {
    const hook = mount();
    await wait(0);
    const answer = pendingCall<{ ticket: Ticket }>();
    lock.mockReturnValueOnce(answer.promise);
    await wait(RENEW);
    hook.unmount();
    await wait(RENEW);
    // Çıkıştaki bırakma, sunucuda bu yenilemeden önce işlenmiş olabilir.
    const before = unlocks('a');
    await act(async () => { answer.resolve({ ticket: A }); });
    await wait(5 * RENEW);
    expect(unlocks('a')).toBe(before + 1);
  });

  it('gönderirken bekleyen yenilemenin yanıtı ekrandan çıkınca gelirse ardından masa bir kez bırakılır', async () => {
    const hook = mount();
    await wait(0);
    const answer = pendingCall<{ ticket: Ticket }>();
    lock.mockReturnValueOnce(answer.promise);
    await wait(RENEW);
    const sending = hook.result.current.sendOrder('a').catch(() => undefined);
    await wait(SEND_WAIT);
    hook.unmount();
    const before = unlocks('a');
    await act(async () => { answer.resolve({ ticket: A }); });
    await wait(5 * RENEW);
    await sending;
    expect(unlocks('a')).toBe(before + 1);
  });

  it('gönderirken bekleyen yenilemenin yanıtı çıkmadan hemen önce gelirse de masa kilitli kalmaz', async () => {
    const hook = mount();
    await wait(0);
    const answer = pendingCall<{ ticket: Ticket }>();
    lock.mockReturnValueOnce(answer.promise);
    await wait(RENEW);
    const sending = hook.result.current.sendOrder('a').catch(() => undefined);
    await wait(SEND_WAIT);
    const before = unlocks('a');
    await act(async () => { answer.resolve({ ticket: A }); });
    hook.unmount();
    await wait(5 * RENEW);
    await sending;
    expect(unlocks('a')).toBe(before + 1);
  });

  it('çıktıktan sonra "başkası düzenliyor" yanıtı gelirse bırakma isteği gitmez', async () => {
    const answer = pendingCall<{ ticket: Ticket }>();
    lock.mockReturnValueOnce(answer.promise);
    const hook = mount();
    hook.unmount();
    await act(async () => { answer.reject(lockedByOther()); });
    await wait(5 * RENEW);
    expect(unlock).not.toHaveBeenCalled();
    expect(onFatal).not.toHaveBeenCalled();
  });

  it('istek beklerken başka adisyona geçilirse öncekinin geç yanıtı bir kez bırakılır', async () => {
    const answer = pendingCall<{ ticket: Ticket }>();
    lock.mockReturnValueOnce(answer.promise);
    const hook = mount();
    hook.rerender({ ticket: B });
    await wait(0);
    await act(async () => { answer.resolve({ ticket: A }); });
    await wait(2 * RENEW);
    expect(unlock.mock.calls).toEqual([['a']]);
  });

  it('istek beklerken başka adisyona geçilirse yeni adisyonun kilidi geç yanıttan etkilenmez', async () => {
    const answer = pendingCall<{ ticket: Ticket }>();
    lock.mockReturnValueOnce(answer.promise);
    const hook = mount();
    hook.rerender({ ticket: B });
    await wait(RENEW);
    await act(async () => { answer.resolve({ ticket: A }); });
    await wait(2 * RENEW);
    expect(locks('b')).toBe(4);
    expect(locks('a')).toBe(1);
    expect(unlocks('b')).toBe(0);
    expect(hook.result.current.readOnly).toBeNull();
    expect(onTicket.mock.calls.every(([t]) => t.id === 'b')).toBe(true);
    hook.unmount();
    expect(unlocks('b')).toBe(1);
  });

  it('bekleyen adisyona geri dönülürse eski yanıt yeni kilidi bıraktırmaz', async () => {
    const answer = pendingCall<{ ticket: Ticket }>();
    lock.mockReturnValueOnce(answer.promise);
    const hook = mount();
    hook.rerender({ ticket: B });
    await wait(0);
    hook.rerender({ ticket: A });
    await wait(0);
    await act(async () => { answer.resolve({ ticket: A }); });
    await wait(2 * RENEW);
    expect(unlocks('a')).toBe(0);
    expect(locks('a')).toBe(4);
    hook.unmount();
    expect(unlocks('a')).toBe(1);
  });

  it('ekran kapanıp aynı adisyon yeniden açılırsa kapanan ekranın geç yanıtı yeni kilidi bıraktırmaz', async () => {
    const answer = pendingCall<{ ticket: Ticket }>();
    lock.mockReturnValueOnce(answer.promise);
    mount().unmount();
    const again = mount();
    await wait(0);
    await act(async () => { answer.resolve({ ticket: A }); });
    await wait(2 * RENEW);
    expect(unlocks('a')).toBe(0);
    again.unmount();
    expect(unlocks('a')).toBe(1);
  });

  it('masa değişince eski masanın gecikmiş kilit reddi yeni masaya karışmaz ve eskisini bırakmaz', async () => {
    const hook = mount(A);
    await wait(0);
    const answer = pendingCall<{ ticket: Ticket }>();
    lock.mockReturnValueOnce(answer.promise);
    await wait(RENEW);
    hook.rerender({ ticket: B });
    await wait(0);
    await act(async () => { answer.reject(lockedByOther()); });
    expect(hook.result.current.readOnly).toBeNull();
    hook.unmount();
    expect(unlocks('a')).toBe(0);
    expect(unlocks('b')).toBe(1);
  });

  it.each(['devralma', 'komut reddi'])('%s sonrası ekran kapanınca geç kilit yanıtı başkasının siparişini bırakmaz', async durum => {
    const hook = mount();
    await wait(0);
    const answer = pendingCall<{ ticket: Ticket }>();
    lock.mockReturnValueOnce(answer.promise);
    await wait(RENEW);
    if (durum === 'devralma') emit({ type: 'takeover', ticketId: 'a', terminalId: 'd', byName: 'Görevli İki' } as LiveEvent);
    else act(() => { hook.result.current.markLocked(lockedByOther()); });
    hook.unmount();
    await act(async () => { answer.resolve({ ticket: A }); });
    expect(unlock).not.toHaveBeenCalled();
  });

  it('başka terminal devraldıktan sonra gelen yanıt ekranı yeniden düzenlemeye açmaz', async () => {
    const hook = mount();
    await wait(0);
    const answer = pendingCall<{ ticket: Ticket }>();
    lock.mockReturnValueOnce(answer.promise);
    await wait(RENEW);
    emit({ type: 'takeover', ticketId: 'a', terminalId: 'd', byName: 'Görevli İki', byTerminalName: 'El 2' } as LiveEvent);
    onTicket.mockClear();
    const before = locks('a');
    await act(async () => { answer.resolve({ ticket: A }); });
    await wait(5 * RENEW);
    expect(hook.result.current.readOnly).toMatchObject({ kind: 'taken', name: 'Görevli İki', terminalName: 'El 2' });
    expect(onTicket).not.toHaveBeenCalled();
    expect(locks('a')).toBe(before);
  });
});

describe('Masa kilidi · bağlantı yokken', () => {
  let rt: OfflineRuntime;
  const wrapper = ({ children }: { children: ReactNode }) => <OfflineProvider rt={rt}>{children}</OfflineProvider>;
  beforeEach(() => {
    rt = new OfflineRuntime({ apiBase: '/api', idbFactory: null, fetchImpl: vi.fn(), getDeviceToken: () => null, getSessionToken: () => null });
  });
  afterEach(() => rt.stop());

  it('eldeki kilitle çıkılınca bırakma isteği gitmez', async () => {
    const hook = mount(A, wrapper);
    await wait(RENEW);
    expect(locks('a')).toBe(2);
    act(() => rt.conn.setBrowserOnline(false));
    hook.unmount();
    await wait(5 * RENEW);
    expect(unlock).not.toHaveBeenCalled();
    expect(locks('a')).toBe(2);
  });

  it('çıktıktan sonra gelen kilit yanıtı da bırakma isteği göndermez', async () => {
    const answer = pendingCall<{ ticket: Ticket }>();
    lock.mockReturnValueOnce(answer.promise);
    const hook = mount(A, wrapper);
    act(() => rt.conn.setBrowserOnline(false));
    hook.unmount();
    await act(async () => { answer.resolve({ ticket: A }); });
    await wait(5 * RENEW);
    expect(unlock).not.toHaveBeenCalled();
  });

  it.each([0, 1, 3])('kuyruk sürerken masaya %i kez dönüp çıkınca kuyruk bitiminde yalnız bir kez bırakılır', async (tekrar) => {
    const hook = mount(A, wrapper);
    await wait(RENEW);
    let kayit!: Awaited<ReturnType<typeof rt.outbox.add>>;
    await act(async () => {
      kayit = await rt.outbox.add({ opId: 'op-1', ticketId: 'a', kind: 'COMMAND', cmd: { type: 'ADD_ITEM', menuItemId: 'x', quantity: 1 }, membershipId: 'm', at: new Date().toISOString() } as unknown as Parameters<typeof rt.outbox.add>[0]);
    });
    hook.unmount();
    for (let i = 0; i < tekrar; i++) {
      const yeni = mount(A, wrapper);
      await wait(RENEW);
      yeni.unmount();
    }
    await wait(5 * RENEW);
    expect(unlock).not.toHaveBeenCalled();
    await act(async () => { await rt.outbox.remove(kayit.seq); });
    await wait(5 * RENEW);
    expect(unlocks('a')).toBe(1);
  });

  it('masa bu sırada devralınmışsa eski oturum kuyruk bitince kilidi bırakmaz', async () => {
    const hook = mount(A, wrapper);
    await wait(RENEW);
    const kayit = await act(async () => rt.outbox.add({
      opId: 'op-3', ticketId: 'a', kind: 'COMMAND', cmd: { type: 'ADD_ITEM', menuItemId: 'x', quantity: 1 },
      membershipId: 'm', at: new Date().toISOString(),
    } as unknown as Parameters<typeof rt.outbox.add>[0]));
    hook.unmount();
    lock.mockRejectedValue(lockedByOther());
    const yeni = mount(A, wrapper);
    await wait(RENEW);
    expect(yeni.result.current.readOnly?.kind).toBe('locked');
    yeni.unmount();
    await act(async () => { await rt.outbox.remove(kayit.seq); });
    await wait(RENEW);
    expect(unlock).not.toHaveBeenCalled();
  });

  it.each(['ağ hatası', 'kesinti', 'sunucu yoğun', 'erken boşalma', 'devralma', 'komut reddi'])(
    'yeniden açıldığında kilit alınamazsa eski işlemin bırakma sorumluluğu korunur (%s)', async durum => {
      const hook = mount(A, wrapper);
      await wait(RENEW);
      const kayit = await act(async () => rt.outbox.add({
        opId: 'op-9', ticketId: 'a', kind: 'COMMAND', cmd: { type: 'ADD_ITEM', menuItemId: 'x', quantity: 1 },
        membershipId: 'm', at: new Date().toISOString(),
      } as unknown as Parameters<typeof rt.outbox.add>[0]));
      hook.unmount();
      if (durum === 'kesinti') act(() => rt.conn.setBrowserOnline(false));
      lock.mockRejectedValue(durum === 'sunucu yoğun' ? new ApiError(503, 'Yoğun', 'BUSY') : networkError());
      const yeni = mount(A, wrapper);
      await wait(RENEW);
      if (durum === 'devralma') emit({ type: 'takeover', ticketId: 'a', terminalId: 'd', byName: 'Görevli İki' } as LiveEvent);
      if (durum === 'komut reddi') act(() => { yeni.result.current.markLocked(lockedByOther()); });
      const clear = async () => act(async () => { await rt.outbox.remove(kayit.seq); });
      if (durum === 'erken boşalma') await clear();
      expect(unlock).not.toHaveBeenCalled();
      yeni.unmount();
      if (durum === 'kesinti') {
        act(() => rt.conn.setBrowserOnline(true));
        await wait(RENEW);
      }
      expect(rt.conn.offline).toBe(false);
      if (durum !== 'erken boşalma') await clear();
      await wait(RENEW);
      expect(unlocks('a')).toBe(durum === 'devralma' || durum === 'komut reddi' ? 0 : 1);
    },
  );

  it('yeni kilit alındıktan sonra kesintide çıkılırsa önceki çıkış kuyrukla geri gelmez', async () => {
    const first = mount(A, wrapper);
    await wait(RENEW);
    const entry = await act(async () => rt.outbox.add({
      opId: 'op-10', ticketId: 'a', kind: 'COMMAND', cmd: { type: 'ADD_ITEM', menuItemId: 'x', quantity: 1 },
      membershipId: 'm', at: new Date().toISOString(),
    } as unknown as Parameters<typeof rt.outbox.add>[0]));
    first.unmount();
    const next = mount(A, wrapper);
    await wait(10);
    expect(locks('a')).toBe(3);
    act(() => rt.conn.setBrowserOnline(false));
    next.unmount();
    act(() => rt.conn.setBrowserOnline(true));
    await wait(RENEW);
    expect(rt.conn.offline).toBe(false);
    await act(async () => { await rt.outbox.remove(entry.seq); });
    await wait(RENEW);
    expect(unlock).not.toHaveBeenCalled();
  });

  it('ilk isteğin geç reddi, ikinci istekte alınan kilidin çıkışını engellemez', async () => {
    const first = pendingCall<{ ticket: Ticket }>();
    lock.mockReturnValueOnce(first.promise);
    const hook = mount(A, wrapper);
    await act(async () => { expect(await hook.result.current.retry()).toBe(true); });
    expect(locks('a')).toBe(2);
    hook.unmount();
    expect(unlock).not.toHaveBeenCalled();
    await act(async () => { first.reject(lockedByOther()); });
    await wait(RENEW);
    expect(unlocks('a')).toBe(1);
  });

  it('kuyruk bitmeden aynı masaya dönülürse yeni kilit bırakılmaz', async () => {
    const hook = mount(A, wrapper);
    await wait(RENEW);
    let kayit!: Awaited<ReturnType<typeof rt.outbox.add>>;
    await act(async () => {
      kayit = await rt.outbox.add({ opId: 'op-2', ticketId: 'a', kind: 'COMMAND', cmd: { type: 'ADD_ITEM', menuItemId: 'x', quantity: 1 }, membershipId: 'm', at: new Date().toISOString() } as unknown as Parameters<typeof rt.outbox.add>[0]);
    });
    hook.unmount();
    const yeni = mount(A, wrapper);
    await wait(RENEW);
    await act(async () => { await rt.outbox.remove(kayit.seq); });
    await wait(RENEW);
    expect(unlock).not.toHaveBeenCalled();
    yeni.unmount();
    await wait(RENEW);
    expect(unlocks('a')).toBe(1);
  });
});

describe('başkasının düzenlediği hesaptan yeni satışa geçiş', () => {
  it.each([['kilitli açılan', false], ['elinden devralınan', true]] as const)('%s hesap bırakılınca salt okunur hal yeni satışta kalmaz', async (_ad, devralindi) => {
    if (!devralindi) lock.mockRejectedValue(lockedByOther());
    const hook = mount(A);
    await wait(10);
    if (devralindi) emit({ type: 'takeover', ticketId: 'a', terminalId: 'd', byName: 'Görevli İki' } as LiveEvent);
    expect(hook.result.current.readOnly).toMatchObject({ kind: devralindi ? 'taken' : 'locked' });
    hook.rerender({ ticket: null });
    await wait(10);
    expect(hook.result.current.readOnly).toBeNull();
  });

  it('geç gelen kilit hatası yeni satışı salt okunur yapmaz, uyarı yine gösterilir', async () => {
    const hook = mount(A);
    await wait(10);
    hook.rerender({ ticket: null });
    let uyar = false;
    act(() => { uyar = hook.result.current.markLocked(lockedByOther()); });
    expect(uyar).toBe(true);
    expect(hook.result.current.readOnly).toBeNull();
  });
});

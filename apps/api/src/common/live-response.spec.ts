import { EventEmitter } from 'node:events';

import type { Access } from '../access/access';
import { PanoController } from '../overview/pano.controller';
import type { PosEvent } from '../pos/events.service';
import { ApprovalPanelController } from '../pos/remote-approval.controller';

type Listener = (e: PosEvent) => void;

/** Şube ve kişi olaylarını elle yayınlayan kaynak. */
function source() {
  const listeners = new Set<Listener>();
  return {
    listeners,
    subscribe: (_key: string, fn: Listener) => {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
    emit: (e: Partial<PosEvent>) => [...listeners].forEach((fn) => fn(e as PosEvent)),
  };
}

const access = { branchWhere: () => ({}), membershipId: 'kisi', accountId: 'hesap' } as unknown as Access;
const branches = [{ id: 'b1' }, { id: 'b2' }];
/** Oturum kapanınca çağrılacak işlevi tutan izleyici. */
const watcher = { end: null as null | (() => void) };
const live = {
  follow: (_a: unknown, _s: unknown, end: () => void) => {
    watcher.end = end;
    return () => void (watcher.end = null);
  },
};
const session = { id: 'oturum', openedAt: new Date() };

const streams: [string, Partial<PosEvent>, (events: ReturnType<typeof source>, res: never) => unknown][] = [
  ['genel bakış', { type: 'ticket' }, (events, res) =>
    new PanoController(null as never, null as never, null as never, events as never, { run: async () => branches } as never, live as never).stream(access, session, res)],
  ['uzaktan onay', { type: 'approval' }, (events, res) => new ApprovalPanelController({ branches: async () => branches } as never, events as never, live as never).stream(access, session, res)],
];

describe.each(streams)('canlı akış: %s', (_name, event, start) => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  async function open(destroyed = false) {
    const text: string[] = [];
    let ended = false;
    let late = 0;
    const res = Object.assign(new EventEmitter(), {
      destroyed,
      set: jest.fn(),
      write: jest.fn((s: string) => (ended ? void late++ : void text.push(s))),
      end: jest.fn(() => void (ended = true)),
    });
    const events = source();
    await start(events, res as never);
    return { res, events, text, late: () => late };
  }

  // Biten yanıta yazmak yakalanmayan hata üretir ve sunucuyu düşürür.
  it('süresi dolunca, istemci son baytları okumamış olsa da bir daha yazılmaz', async () => {
    const s = await open();
    jest.advanceTimersByTime(299_990);
    s.events.emit(event);
    jest.advanceTimersByTime(10);
    expect(s.res.end).toHaveBeenCalledTimes(1);
    s.events.emit(event);
    jest.advanceTimersByTime(60_000);
    expect(s.late()).toBe(0);
    expect(s.events.listeners.size).toBe(0);
    s.res.emit('close');
    expect(jest.getTimerCount()).toBe(0);
  });

  it('istemci yetki denetimi sürerken koptuysa dinleme ve zamanlayıcı açık kalmaz', async () => {
    const s = await open(true);
    expect(s.events.listeners.size).toBe(0);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('oturum kapatılınca akış hemen biter; dinleme ve zamanlayıcı kalmaz', async () => {
    const s = await open();
    watcher.end!();
    expect(s.res.end).toHaveBeenCalledTimes(1);
    expect(s.events.listeners.size).toBe(0);
    expect(watcher.end).toBeNull();
    s.events.emit(event);
    s.res.emit('close');
    expect(s.late()).toBe(0);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('bağlanınca selam, sonra yalnız değişiklik işareti gider', async () => {
    const s = await open();
    s.events.emit({ type: 'settings' });
    jest.advanceTimersByTime(1_000);
    expect(s.text).toEqual(['event: hello\ndata: {}\n\n']);
    s.events.emit(event);
    jest.advanceTimersByTime(10_000);
    // Olay iki şubede de yayınlandı: bir ya da iki işaret gider, içerik gitmez.
    expect([...new Set(s.text.slice(1))]).toHaveLength(1);
    expect(s.text[1]).toMatch(/^event: (changed|approval)\ndata: \{\}\n\n$/);
  });
});

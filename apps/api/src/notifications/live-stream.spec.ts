import { EventEmitter } from 'node:events';

import type { PosEvent } from '../pos/events.service';
import { openPersonStream } from './live-stream';

describe('kişinin canlı akışı', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  function open() {
    let ended = false;
    let lateWrites = 0;
    const res = Object.assign(new EventEmitter(), {
      set: jest.fn(),
      write: jest.fn(() => void (ended && lateWrites++)),
      end: jest.fn(() => void (ended = true)),
    });
    let emit: (e: Partial<PosEvent>) => void = () => undefined;
    const off = jest.fn();
    openPersonStream(res as never, (fn) => ((emit = fn as never), off));
    return { res, off, emit: (e: Partial<PosEvent>) => emit(e), late: () => lateWrites };
  }

  // Biten yanıta yazmak yakalanmayan hata üretir ve sunucuyu düşürür.
  it('süresi dolan akışa, istemci son baytları okumamış olsa da bir daha yazılmaz', () => {
    const s = open();
    jest.advanceTimersByTime(299_950);
    s.emit({ type: 'person', topic: 'TASKS', inbox: true });
    jest.advanceTimersByTime(50);
    expect(s.res.end).toHaveBeenCalledTimes(1);
    expect(s.off).toHaveBeenCalled();
    s.emit({ type: 'person', topic: 'TASKS' });
    jest.advanceTimersByTime(60_000);
    expect(s.late()).toBe(0);
    s.res.emit('close');
    expect(jest.getTimerCount()).toBe(0);
  });
});

import 'reflect-metadata';
import { dayTotals, type SessionCount } from './finance';

const system = { cash: 0, card: 0, mobile: 0, cashPayout: 0, expenses: 0, flow: 0, collections: 0, courier: 0, refund: 0 };
type Pieces = SessionCount['denominations'];
const till = (drawerId: string, cash: number, denominations: Pieces, opening = 0, carryOver = 0) => ({ drawerId, opening, carryOver, system,
  count: { cash, banks: [], card: 0, mobile: 0, denominations, diff: { cash: 0, card: 0, mobile: 0 }, totalDiff: 0, note: undefined } as SessionCount });
const pieces = (...sessions: ReturnType<typeof till>[]) => dayTotals(sessions, system, 0).count.denominations;

describe('Günün küpür dökümü', () => {
  const main = till('ana', 50000, [{ value: 20000, count: 2 }, { value: 5000, count: 2 }]);

  it('iki kasa da küpürle sayıldıysa dökümler toplanır', () => {
    expect(pieces(main, till('bar', 30000, [{ value: 20000, count: 1 }, { value: 10000, count: 1 }])))
      .toEqual([{ value: 20000, count: 3 }, { value: 10000, count: 1 }, { value: 5000, count: 2 }]);
    expect(pieces(main, till('bar', 0, []))).toEqual(main.count.denominations);
  });

  it('döküm sayılan nakdi vermiyorsa boş kalır', () => {
    // Tek tutarla girilen sayım.
    expect(pieces(main, till('bar', 30000, []))).toEqual([]);
    // Sabah bırakılan 50 TL akşam yeniden sayıldı.
    expect(pieces(till('ana', 50000, main.count.denominations, 0, 5000), till('ana', 20000, [{ value: 20000, count: 1 }], 5000))).toEqual([]);
  });

  it('tek sayımda o sayımın dökümü olduğu gibi yazılır', () => {
    expect(pieces(main)).toEqual(main.count.denominations);
  });
});

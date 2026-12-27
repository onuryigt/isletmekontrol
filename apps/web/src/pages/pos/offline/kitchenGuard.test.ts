import { describe, expect, it } from 'vitest';

import type { HubTicket } from './hub/protocol';
import { movedKitchenMarks, sentAtHub } from './kitchenGuard';

const hub = (...lines: { id: string; quantity: number; sent?: boolean }[]) => ({ lines }) as unknown as HubTicket;
const view = (...lines: { id: string; quantity: number; sent?: boolean }[]) => ({ id: 't', lines });

describe('ana kasanın yayınında mutfağa gitmiş kalem (sentAtHub)', () => {
  it('bu kasanın eski kopyası "gönderilmedi" dese de yeniden basılmaz', () => {
    expect(sentAtHub(view({ id: 'a', quantity: 3, sent: false }), hub({ id: 'a', quantity: 3, sent: true })).lines[0].sent).toBe(true);
  });

  it('adedi farklıysa, ana kasada da bekliyorsa ya da yayın yoksa basılır: eksik fiş kalmaz', () => {
    for (const h of [hub({ id: 'a', quantity: 2, sent: true }), hub({ id: 'a', quantity: 3, sent: false }), hub({ id: 'a', quantity: 3 }), hub(), undefined]) {
      expect(sentAtHub(view({ id: 'a', quantity: 3, sent: false }), h).lines[0].sent).toBe(false);
    }
  });
});

it('aktarımda yalnız taşınan miktar kendi yazıcısında kalır, çekmeceye dokunulmaz', () => {
  const lines = [{ id: 'a', quantity: 0.125 }, { id: 'b', quantity: 0.875 }, { id: 'c', quantity: 1 }];
  const print = { lines, routes: { bar: ['a', 'b'], firin: ['c'] } };
  const marks = ['bar:KITCHEN:1000', 'firin:KITCHEN:1000', 'DRAWER'];
  expect(movedKitchenMarks(marks, print, new Set(['a']))).toEqual(['bar:KITCHEN:125', 'DRAWER']);
  expect(movedKitchenMarks(marks, { lines }, new Set(['a']))).toEqual(marks);
});

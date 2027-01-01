import { renderHook, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import type { PosApi } from './posApi';
import { nextOf, rewardOf, useReward } from './rewardHint';

const quote = (over: object = {}) => ({ ticketId: 'a', canPay: true, suggestedAmount: 1200, remaining: 5000, member: { balance: 1200 }, program: { type: 'POINTS' }, ...over });

it('kullanılabilecek tutarı ya da yeten ilk ödülün adını verir', () => {
  expect(rewardOf(quote(), 'a')).toEqual({ amount: 1200 });
  const rewards = [{ lineId: '1', name: 'Pasta', amount: 9000, cost: 2000 }, { lineId: '2', name: 'Çay', amount: 1500, cost: 800 }];
  expect(rewardOf(quote({ rewards }), 'a')).toEqual({ name: 'Çay', amount: 1500 });
});

it('hakkı yoksa, yanıt başka adisyonunsa ya da bozuksa bir şey söylemez', () => {
  for (const q of [quote({ canPay: false }), quote({ suggestedAmount: 0 }), quote({ ticketId: 'b' }), quote({ suggestedAmount: 'x' }), quote({ rewards: [] }), null, 'x']) expect(rewardOf(q, 'a')).toBeNull();
});

it('adisyon değişince yeniden sorar; başka müşteride eskisini göstermez, okunamazsa susar', async () => {
  let answer: unknown = quote();
  const ask = vi.fn(async () => { if (answer instanceof Error) throw answer; return answer; });
  const api = { loyaltyQuote: ask } as unknown as PosApi;
  type P = { t: { id: string; customerLabel: string | null; version: number } | null };
  const hook = renderHook(({ t }: P) => useReward(api, t, 0, 0), { initialProps: { t: { id: 'a', customerLabel: 'Ayşe', version: 1 } } as P });
  await waitFor(() => expect(hook.result.current.reward).toEqual({ amount: 1200 }));
  answer = quote({ suggestedAmount: 900 });
  hook.rerender({ t: { id: 'a', customerLabel: 'Ayşe', version: 2 } });
  // Yeni yanıt gelene kadar düğme kaybolup geri gelmez.
  expect(hook.result.current.reward).toEqual({ amount: 1200 });
  await waitFor(() => expect(hook.result.current.reward).toEqual({ amount: 900 }));
  answer = new Error('ağ');
  hook.rerender({ t: { id: 'a', customerLabel: 'Ali', version: 3 } });
  expect(hook.result.current).toEqual({ reward: null, next: null });
  await waitFor(() => expect(ask).toHaveBeenCalledTimes(3));
  expect(hook.result.current).toEqual({ reward: null, next: null });
  hook.rerender({ t: null });
  expect(hook.result.current).toEqual({ reward: null, next: null });
});

it('bu alışverişin kazandıracağı: eksik tutar yarı yol geçilince, damga yalnız hediyeye yaklaşınca söylenir', () => {
  const next = (earn: unknown, over: object = {}) => nextOf(quote({ earn, ...over }), 'a');
  expect(next({ type: 'STAMP', points: 0, missing: 2000 })).toEqual({ kind: 'MISSING', type: 'STAMP', amount: 2000 });
  expect(next({ type: 'POINTS', points: 0, missing: 5000 })).toEqual({ kind: 'MISSING', type: 'POINTS', amount: 5000 });
  expect(next({ type: 'POINTS', points: 0, missing: 5001 })).toBeNull();
  expect(next({ type: 'STAMP', points: 1, left: 0 })).toEqual({ kind: 'LEFT', stamps: 0 });
  expect(next({ type: 'STAMP', points: 1, left: 2 })).toEqual({ kind: 'LEFT', stamps: 2 });
  for (const earn of [{ type: 'STAMP', points: 1, left: 3 }, { type: 'STAMP', points: 1 }, { type: 'POINTS', points: 500 }, { type: 'X', left: 0 }, null, undefined]) expect(next(earn)).toBeNull();
  expect(next({ type: 'STAMP', points: 1, left: 0 }, { ticketId: 'b' })).toBeNull();
});

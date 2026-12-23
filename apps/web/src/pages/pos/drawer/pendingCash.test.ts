import { it, expect } from 'vitest';
import { cashAttempt } from './pendingCash';

it('onay kodu saklanmaz, değişen tutar veya gerekçeyle belirsiz işlem tekrarlanmaz', async () => {
  const body = { amount: 14567, reason: 'Kırtasiye', approval: { pin: 'ornek-onay' } };
  const first = await cashAttempt('expenses', body, '');
  expect(first).toBeTruthy();
  const marker = first!.marker;
  expect(marker).not.toContain(body.reason);
  expect(marker).not.toContain(body.approval.pin);
  expect(await cashAttempt('expenses', { ...body, approval: { pin: 'yeni' } }, marker)).toEqual(first);
  expect(await cashAttempt('expenses', { ...body, amount: 14568 }, marker)).toBeNull();
  expect(await cashAttempt('expenses', { ...body, reason: 'Diğer' }, marker)).toBeNull();
  expect(await cashAttempt('expenses', body, 'legacy')).toBeNull();
  expect((await cashAttempt('expenses', body, ''))?.id).not.toBe(first?.id);
});

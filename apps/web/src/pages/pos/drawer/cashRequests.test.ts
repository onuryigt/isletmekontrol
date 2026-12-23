import { translate } from '../terminalWords';
import { it, expect } from 'vitest';
import { cashAttempt } from './cashRequests';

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

it.each(['nl', 'ru', 'uz', 'pl', 'ro', 'sr'] as const)('%s kasa sonucunu sorgulama ile tekrar göndermeyi ayırır', language => {
  const labels = [
    'Last transaction unconfirmed.', 'Check result', 'Check record', 'Record found',
    'Retry opening', 'Retry movement', 'Retry expense', 'Checked with a manager',
    'No record found. You can retry with the same details.',
    'Keep this tab open until you verify the result.',
  ].map(key => translate(language, '', key));
  expect(labels.every(label => label.trim().length > 0)).toBe(true);
  expect(new Set(labels).size).toBe(labels.length);
});

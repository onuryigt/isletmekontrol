import { translate } from '../terminalWords';
import { it, expect } from 'vitest';
import { cashAttempt, cashRequestId, cashAmount, matchesTransfer } from './cashRequests';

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

it('yanıtı kayıp aktarmada sayfa yenilense de tutar ve iki oturum doğrulanabilir', async () => {
  const body = { kind: 'TRANSFER', amount: 22001, reason: 'Sabah bozuk parası',
    toDrawerId: crypto.randomUUID(), toSessionId: crypto.randomUUID() };
  const source = crypto.randomUUID();
  const attempt = (await cashAttempt('movements', body, '', source))!;
  expect(attempt.marker).not.toContain(body.reason);
  expect(cashRequestId(attempt.marker)).toEqual(attempt.id);
  expect(cashAmount(attempt.marker)).toBe(22001);
  const target = { drawerId: body.toDrawerId, sessionId: body.toSessionId, name: 'Paket' };
  const saved = { kind: 'OUT', amount: 22001, sessionId: source, transfer: target };
  expect(matchesTransfer(attempt.marker, saved)).toBe(true);
  for (const change of [{ kind: 'IN' }, { sessionId: undefined }, { sessionId: crypto.randomUUID() },
    { amount: 22000 }, { transfer: undefined }, { transfer: null },
    ...[{ drawerId: crypto.randomUUID() }, { sessionId: crypto.randomUUID() }, { sessionId: null }, { name: ' ' }]
      .map(x => ({ transfer: { ...target, ...x } }))]) {
    expect(matchesTransfer(attempt.marker, { ...saved, ...change })).toBe(false);
  }
  expect(await cashAttempt('movements', body, attempt.marker, source)).toEqual(attempt);
  expect(await cashAttempt('movements', body, attempt.marker, crypto.randomUUID())).toBeNull();
  expect(await cashAttempt('movements', { ...body, toSessionId: crypto.randomUUID() }, attempt.marker, source)).toBeNull();
});

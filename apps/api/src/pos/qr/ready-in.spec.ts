import { deliveryReady, itemsReady } from './ready-in';

const now = Date.parse('2026-12-31T10:00:00Z');
const ago = (m: number) => new Date(now - m * 60_000);
const prep = new Map([['burger', 12], ['kola', 2]]);
const none = () => 0;
const item = (menuItemId: string | null, status = 'SENT', sent = 0) => ({ menuItemId, status, sentAt: ago(sent) });

it('en geç hazır olacak kalemi esas alır, yoğunluk payını ekler', () => {
  expect(itemsReady([item('burger', 'PREPARING', 4), item('kola')], prep, none, now)).toEqual({ readyIn: 8 });
  expect(itemsReady([item('burger', 'PREPARING', 4)], prep, () => 10, now)).toEqual({ readyIn: 18 });
  expect(itemsReady([item('burger', 'READY', 4), item('kola', 'SENT', 0.5)], prep, none, now)).toEqual({ readyIn: 2 });
});

it('süresi bilinmeyen ya da bekletilen kalem varken, süre geçince ve hepsi hazırken söz vermez', () => {
  expect(itemsReady([item('burger'), item('su')], prep, none, now)).toEqual({});
  expect(itemsReady([item('burger'), item('kola', 'HELD')], prep, none, now)).toEqual({});
  expect(itemsReady([item('burger', 'SENT', 12)], prep, none, now)).toEqual({});
  expect(itemsReady([item('burger', 'READY'), item('su', 'VOIDED')], prep, none, now)).toEqual({});
  expect(itemsReady([], prep, none, now)).toEqual({});
});

it('paket siparişte yalnız şubenin onayda verdiği süreyi söyler', () => {
  const d = (timeSource: string, status = 'ACCEPTED') => ({ status, promisedAt: new Date(now + 14.2 * 60_000), acceptedAt: ago(1), timeline: [{ action: 'approve', timeSource }] });
  expect(deliveryReady(d('ESTIMATED') as never, now)).toEqual({ readyIn: 15 });
  expect(deliveryReady(d('CHOSEN') as never, now)).toEqual({});
  expect(deliveryReady(d('ESTIMATED', 'READY') as never, now)).toEqual({});
});

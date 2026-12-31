import { busyAt } from './busy';

const at = (m: number) => new Date(Date.parse('2026-12-31T10:00:00Z') + m * 60_000);
it('yoğunluk payı ürünün mutfağa gittiği ana bakar; yoğunluk bitince verilen süre değişmez', () => {
  const busy = { since: at(0).toISOString(), until: at(60).toISOString(), extra: 15, stop: false };
  expect([-1, 0, 59, 60].map((m) => busyAt({ busy }, at(m)))).toEqual([0, 15, 15, 0]);
  // Başlangıcı yazılmamış eski kayıt.
  expect(busyAt({ busy: { ...busy, since: undefined } }, at(-1))).toBe(15);
  expect(busyAt({}, at(1))).toBe(0);
});

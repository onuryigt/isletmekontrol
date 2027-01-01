import { coverStart } from './shift-cover';

describe('gelmeyenin yerine başlama saati', () => {
  it.each([
    ['14:00:00', '14:00'],
    ['14:00:01', '14:15'],
    ['14:07:00', '14:15'],
    ['23:50:00', '00:00'],
  ])('%s sonraki çeyrek saate çıkar', (now, start) => {
    expect(coverStart(new Date(`2026-12-15T${now}Z`)).toISOString().slice(11, 16)).toBe(start);
  });
});

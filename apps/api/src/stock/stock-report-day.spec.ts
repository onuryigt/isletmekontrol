import { stockReportDay } from './stock-common';

it('gece yarısında görünür şubelerin iş gününü UTC tarihine göre kesmez', () => {
  const now = new Date('2026-12-31T21:01:00Z');
  const tr = { tz: 'Europe/Istanbul' }, ny = { tz: 'America/New_York' };
  expect(stockReportDay([tr], now)).toBe('2027-01-01');
  expect(stockReportDay([ny, tr], now)).toBe('2027-01-01');
  expect(stockReportDay([ny], now)).toBe('2026-12-31');
  expect(stockReportDay([ny], new Date('2027-01-01T02:00:00Z'))).toBe('2026-12-31');
});

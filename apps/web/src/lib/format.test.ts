import { describe, expect, it } from 'vitest';
import { dayKey, fmtDate } from './format';

describe('Panelin yerel takvim günü', () => {
  it('saatli kayıtları cihazın gününe çevirir, takvim gününü sabit tutar', () => {
    const stamp = '2026-12-31T21:30:00.000Z';
    const localDay = dayKey(new Date(stamp));
    if (Intl.DateTimeFormat().resolvedOptions().timeZone === 'Europe/Istanbul') {
      expect(localDay).toBe('2027-01-01');
    }
    expect(fmtDate(stamp)).toBe(fmtDate(localDay));
    expect(fmtDate('2024-02-29')).not.toBe('–');
    expect(fmtDate('2026-12-31')).not.toBe(fmtDate('2027-01-01'));
  });

  it('geçersiz tarihte sayfayı durdurmaz', () => {
    for (const invalid of [null, '2026-02-29', '2026-02-29T00:00:00Z', '2026-12-31T30:00:00Z']) {
      expect(fmtDate(invalid as string)).toBe('–');
    }
  });
});

import { fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { MyAvailability } from '../../api/types';
import { addDays, dayKey } from '../../lib/format';
import { ACCOUNT_ID, signedInRoutes, staffAccess } from '../../test/fakeApi';
import { renderApp } from '../../test/render';
import { dayLabel, dayState, daysAway, weekText } from './myAvailabilityInsights';

describe('müsaitliğim derinliği', () => {
  it('gün durumu, hafta özeti ve kalan gün', () => {
    expect(dayLabel(dayState([{ start: '09:00', end: '17:00', kind: 'AVAILABLE' }, { start: '18:00', end: '00:00', kind: 'UNAVAILABLE' }]))).toBe('8 sa uygun');
    expect(dayLabel(dayState([{ start: '00:00', end: '00:00', kind: 'UNAVAILABLE' }]))).toBe('Tüm gün uygun değil');
    expect(dayLabel(dayState([{ start: '12:00', end: '18:00', kind: 'UNAVAILABLE' }]))).toBe('6 sa uygun değil');
    expect(dayLabel(dayState([]))).toBeNull();
    expect(weekText({ 1: [{ start: '09:00', end: '17:00', kind: 'AVAILABLE' }], 2: [{ start: '00:00', end: '24:00', kind: 'UNAVAILABLE' }], 3: [{ start: '10:00', end: '14:30', kind: 'AVAILABLE' }] })).toBe(
      '3 gün için bilgi verdiniz: toplam 12,5 sa uygun, 1 gün tamamen uygun değil. Boş günler: Perşembe, Cuma, Cumartesi, Pazar.',
    );
    expect(weekText({})).toMatch(/^Henüz hiçbir gün/);
    expect(daysAway('2026-12-13', '2026-12-13')).toBe('bugün');
    expect(daysAway('2026-12-14', '2026-12-13')).toBe('yarın');
    expect(daysAway('2026-12-18', '2026-12-13')).toBe('5 gün sonra');
  });

  it('ekranda özet, gün etiketi ve kaydedilmemiş uyarısı görünür', async () => {
    const mine: MyAvailability = {
      weekly: [{ id: 'w1', weekday: 1, date: null, start: '09:00', end: '17:00', kind: 'AVAILABLE', note: null }],
      dates: [{ id: 'd1', weekday: null, date: dayKey(addDays(new Date(), 1)), start: '00:00', end: '24:00', kind: 'UNAVAILABLE', note: null }],
    };
    renderApp('/m/musaitlik', { token: 'tok', accountId: ACCOUNT_ID, routes: { ...signedInRoutes(staffAccess()), 'GET /availability/mine': mine } });
    const monday = await screen.findByRole('region', { name: 'Pazartesi' });
    expect(screen.getByLabelText('Haftalık özet')).toHaveTextContent('1 gün için bilgi verdiniz: toplam 8 sa uygun.');
    expect(within(monday).getByText('8 sa uygun')).toBeInTheDocument();
    expect(screen.getByText('yarın')).toBeInTheDocument();
    expect(screen.queryByText('Kaydedilmemiş değişiklikleriniz var.')).not.toBeInTheDocument();
    fireEvent.change(within(monday).getByLabelText('Bitiş'), { target: { value: '13:00' } });
    expect(within(monday).getByText('4 sa uygun')).toBeInTheDocument();
    await userEvent.click(within(screen.getByRole('region', { name: 'Salı' })).getByLabelText('Tüm gün uygun değilim'));
    expect(screen.getByLabelText('Haftalık özet')).toHaveTextContent('2 gün için bilgi verdiniz: toplam 4 sa uygun, 1 gün tamamen uygun değil.');
    expect(screen.getByText('Kaydedilmemiş değişiklikleriniz var.')).toBeInTheDocument();
  });
});

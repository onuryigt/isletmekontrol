import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { BranchWorkingHours, ResolvedDay, SettingsOverview } from '../../../api/phase54';
import { ACCOUNT_ID, BRANCH_ID, business, ownerAccess, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';
import { describeDay } from './HolidaysSection';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const week = Array.from({ length: 7 }, (_, weekday) => ({ weekday, closed: false, openMinute: 540, closeMinute: 1380 }));
const day = (over: Partial<ResolvedDay>): ResolvedDay => ({ date: '2027-01-01', weekday: 4, closed: false, openMinute: 540, closeMinute: 1380, source: 'WEEK', holidayName: null, note: null, ...over });
const overview: SettingsOverview = {
  counts: { businesses: 1, branches: 1 },
  modules: null,
  recentChanges: [],
  branches: [{ id: BRANCH_ID, name: 'Kadıköy', businessId: business.id, dayCutoffHour: null, workingHoursConfigured: true }],
};
function hours(over: Partial<BranchWorkingHours> = {}): BranchWorkingHours {
  return {
    branchId: BRANCH_ID, branchName: 'Kadıköy', businessName: 'Yılmaz Kafe', configured: true, days: week, updatedAt: null,
    salesTarget: null, dayCutoffHour: null, suggestedCutoffHour: null, canEdit: true,
    closedOnHolidays: true,
    today: day({ date: '2026-12-21', weekday: 0 }),
    specialDays: [day({ closed: true, source: 'HOLIDAY_CLOSED', holidayName: 'Yılbaşı' })],
    ...over,
  };
}

async function openDialog(routes: Record<string, unknown>) {
  const r = renderApp('/panel/ayarlar?sekme=subeler', { ...signedIn, routes: { ...signedInRoutes(ownerAccess()), 'GET /settings/overview': overview, ...routes } });
  const list = await screen.findByRole('list', { name: 'Şubelerin çalışma saatleri' });
  await userEvent.click(await within(list).findByRole('button', { name: /Saatleri/ }));
  const dialog = await screen.findByRole('dialog', { name: 'Çalışma saatleri: Kadıköy' });
  return { ...r, dialog, section: within(dialog).getByRole('region', { name: 'Resmi tatil ve özel günler' }) };
}

describe('resmi tatil ve özel günler (F4)', () => {
  it('günün geçerli saatini açıklar', () => {
    expect(describeDay(day({}))).toBe('Açık 09:00 - 23:00');
    expect(describeDay(day({ closed: true, source: 'HOLIDAY_CLOSED' }))).toBe('Kapalı (resmi tatil)');
    expect(describeDay(day({ source: 'SPECIAL_OPEN', openMinute: 720, closeMinute: 960 }))).toBe('Açık 12:00 - 16:00 (istisna)');
    expect(describeDay(day({ source: 'ALWAYS', openMinute: 0, closeMinute: 0 }))).toMatch(/Saat tanımlı değil/);
  });

  it('bugünü, tatil kuralını ve tatilleri gösterir; "bu tatilde açığız" istisnası yazar', async () => {
    const opened = hours({ specialDays: [day({ source: 'SPECIAL_OPEN', holidayName: 'Yılbaşı', openMinute: 720, closeMinute: 1080 })] });
    const { api, section } = await openDialog({
      [`GET /branches/${BRANCH_ID}/working-hours`]: hours(),
      [`PUT /branches/${BRANCH_ID}/working-hours/special-days/2027-01-01`]: opened,
    });
    expect(within(section).getByText(/Bugün geçerli saat/)).toBeInTheDocument();
    expect(within(section).getByRole('switch', { name: 'Resmi tatillerde kendiliğinden kapalı' })).toBeChecked();
    expect(within(section).getByText('Kapalı (resmi tatil)')).toBeInTheDocument();
    await userEvent.click(within(section).getByRole('button', { name: 'Bu tatilde açığız' }));
    fireEvent.change(within(section).getByLabelText('Özel gün açılış'), { target: { value: '12:00' } });
    // Yalnız açılış: uyarır, göndermez.
    await userEvent.click(within(section).getByRole('button', { name: 'İstisnayı kaydet' }));
    expect(within(section).getByText(/birlikte girin/)).toBeInTheDocument();
    fireEvent.change(within(section).getByLabelText('Özel gün kapanış'), { target: { value: '18:00' } });
    await userEvent.click(within(section).getByRole('button', { name: 'İstisnayı kaydet' }));
    await waitFor(() => expect(api.find('PUT', `/branches/${BRANCH_ID}/working-hours/special-days/2027-01-01`)).toHaveLength(1));
    expect(api.find('PUT', `/branches/${BRANCH_ID}/working-hours/special-days/2027-01-01`)[0].body).toEqual({ open: true, openMinute: 720, closeMinute: 1080, note: null });
    expect(await within(section).findByText('Açık 12:00 - 18:00 (istisna)')).toBeInTheDocument();
  });

  it('tatil kuralını değiştirir ve istisnayı kaldırır', async () => {
    const specialDays = [day({ date: '2027-02-10', closed: true, source: 'SPECIAL_CLOSED', note: 'Tadilat' })];
    const { api, section } = await openDialog({
      [`GET /branches/${BRANCH_ID}/working-hours`]: hours({ specialDays }),
      [`PUT /branches/${BRANCH_ID}/working-hours/holiday-policy`]: hours({ closedOnHolidays: false, specialDays }),
      [`DELETE /branches/${BRANCH_ID}/working-hours/special-days/2027-02-10`]: hours({ specialDays: [] }),
    });
    await userEvent.click(within(section).getByRole('switch', { name: 'Resmi tatillerde kendiliğinden kapalı' }));
    await waitFor(() => expect(api.find('PUT', `/branches/${BRANCH_ID}/working-hours/holiday-policy`)[0]?.body).toEqual({ closedOnHolidays: false }));
    await waitFor(() => expect(within(section).getByRole('switch', { name: 'Resmi tatillerde kendiliğinden kapalı' })).not.toBeChecked());
    expect(within(section).getByText(/Tadilat/)).toBeInTheDocument();
    await userEvent.click(within(section).getByRole('button', { name: /istisnasını kaldır/ }));
    await waitFor(() => expect(api.find('DELETE', `/branches/${BRANCH_ID}/working-hours/special-days/2027-02-10`)).toHaveLength(1));
    expect(await within(section).findByText(/tatil ya da özel gün yok/)).toBeInTheDocument();
  });

  it('yetkisi olmayan düzenleyemez', async () => {
    const { section } = await openDialog({ [`GET /branches/${BRANCH_ID}/working-hours`]: hours({ canEdit: false }) });
    expect(within(section).getByRole('switch', { name: 'Resmi tatillerde kendiliğinden kapalı' })).toBeDisabled();
    expect(within(section).queryByRole('button', { name: 'Bu tatilde açığız' })).not.toBeInTheDocument();
    expect(within(section).queryByRole('button', { name: 'Özel gün ekle' })).not.toBeInTheDocument();
  });
});

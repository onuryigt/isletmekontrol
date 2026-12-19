import userEvent from '@testing-library/user-event';
import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import type { AttendanceRecord, Branch, KioskDevice } from '../../api/types';
import { ACCOUNT_ID, branch, BRANCH_ID, ownerAccess, signedInRoutes } from '../../test/fakeApi';
import { renderApp } from '../../test/render';
import { branchesWithoutKiosk, entryMethods, kioskHealth, silentText } from './kioskInsights';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const B2 = '66666666-6666-4666-8666-666666666666';
const other: Branch = { ...branch, id: B2, name: 'Bornova' };

function kiosk(over: Partial<KioskDevice> = {}): KioskDevice {
  return {
    id: 'k1', name: 'Kapı tableti', branchId: BRANCH_ID, branchName: 'Kadıköy', businessName: 'Yılmaz Kafe', status: 'PAIRED', tokenPrefix: 'abc',
    pairingExpiresAt: null, pairedAt: '2026-12-01T09:00:00Z', lastSeenAt: new Date().toISOString(), revokedAt: null, createdAt: '2026-12-01T09:00:00Z', ...over,
  };
}

function record(over: Partial<AttendanceRecord> = {}): AttendanceRecord {
  return {
    id: 'a1', branchId: BRANCH_ID, branchName: 'Kadıköy', membershipId: 'm1', personName: 'Ayşe', clockInAt: new Date().toISOString(), clockOutAt: null,
    clockInDistanceM: null, clockOutDistanceM: null, source: 'SELF', clockInMethod: 'QR', clockOutMethod: null, note: null, edited: false,
    grossMinutes: 0, breakMinutes: 0, unpaidBreakMinutes: 0, netMinutes: 0, breaks: [], openBreak: null, longBreaks: 0, ...over,
  };
}

describe('kiosk yardımcıları', () => {
  it('sağlık, sessizlik metni, giriş yolları, kioskı olmayan şube', () => {
    const now = new Date('2026-12-10T12:00:00Z');
    expect(kioskHealth(kiosk({ lastSeenAt: '2026-12-10T11:50:00Z' }), now)).toEqual({ state: 'online', minutesSilent: 10 });
    expect(kioskHealth(kiosk({ lastSeenAt: '2026-12-10T07:00:00Z' }), now)).toEqual({ state: 'offline', minutesSilent: 300 });
    expect(kioskHealth(kiosk({ status: 'PAIRING' }), now).state).toBe('pairing');
    expect(silentText(300)).toBe('5 sa');
    expect(silentText(4 * 1440)).toBe('4 gün');
    const rows = entryMethods([record(), record({ id: 'a2', clockInMethod: 'APP' }), record({ id: 'a3', source: 'MANAGER' }), record({ id: 'a4', branchId: B2, branchName: 'Bornova' })]);
    expect(rows[0]).toMatchObject({ branchName: 'Kadıköy', qr: 1, app: 1, manager: 1, total: 3, qrPct: 33 });
    expect(branchesWithoutKiosk([branch, other], [kiosk(), kiosk({ id: 'k2', branchId: B2, status: 'PAIRING' })]).map((b) => b.name)).toEqual(['Bornova']);
  });
});

describe('kiosk ekranı (derinlik)', () => {
  it.each([
    { branches: [branch], query: '', chosen: 'Kadıköy' },
    { branches: [branch,other], query: '', chosen: '' },
    { branches: [branch,other], query: '?sube='+B2, chosen: 'Bornova' },
  ])('yeni kiosk için şube kapsamını korur $chosen', async ({branches,query,chosen}) => {
    renderApp('/panel/giris-cikis/kiosk'+query, {
      ...signedIn, routes: { ...signedInRoutes(ownerAccess()), 'GET /branches': branches, 'GET /kiosks':[kiosk()], 'GET /attendance': [] },
    });
    const add = await screen.findByRole('button', { name:'Kiosk ekle' });
    await waitFor(()=>expect(add).toBeEnabled());
    await userEvent.click(add);
    const dialog = within(await screen.findByRole('dialog'));
    if (branches.length === 1) {
      expect(dialog.getByLabelText('Şube')).toHaveValue(chosen);
      expect(dialog.queryByRole('combobox')).toBeNull();
    } else if (chosen) expect(dialog.getByRole('combobox')).toHaveTextContent(chosen);
    if (chosen) expect(dialog.getByRole('button',{name:'Ekle ve kod al'})).toBeEnabled();
    else expect(dialog.getByRole('button',{name:'Ekle ve kod al'})).toBeDisabled();
  });

  it('kartlar, çevrimdışı rozeti ve giriş yolları tablosu', async () => {
    const stale = new Date(Date.now() - 3 * 3_600_000).toISOString();
    renderApp('/panel/giris-cikis/kiosk', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /branches': [branch, other],
        'GET /kiosks': [kiosk(), kiosk({ id: 'k2', name: 'Arka ekran', lastSeenAt: stale })],
        'GET /attendance': [record(), record({ id: 'a2', clockInMethod: 'APP' })],
      },
    });
    const tile = await screen.findByRole('region', { name: 'Kiosk' });
    expect(tile).toHaveTextContent('1 tanesi şu an çalışıyor');
    expect(screen.getByRole('region', { name: 'Çevrimdışı' })).toHaveTextContent('1');
    expect(screen.getByRole('region', { name: 'Kioskı olmayan şube' })).toHaveTextContent('Bornova');
    expect(within(screen.getByRole('region', { name: 'Kiosk Arka ekran' })).getByText('Son sinyal 3 sa önce')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('region', { name: 'QR ile giriş' })).toHaveTextContent('%50'));
    expect(within(screen.getByRole('table', { name: 'Giriş yolları' })).getByText('Kadıköy')).toBeInTheDocument();
  });
});

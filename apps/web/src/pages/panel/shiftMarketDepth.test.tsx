import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { OpenShift, OpenShiftApplication, ShiftRequest } from '../../api/types';
import { ACCOUNT_ID, BRANCH_ID, ownerAccess, signedInRoutes } from '../../test/fakeApi';
import { renderApp } from '../../test/render';
import { arrangeOpen, openShiftStats, startRisk, startsInText, takers } from './openShiftInsights';
import { byRequester, durationText, filterRequests, isUrgent, requestStats, typeCounts } from './shiftRequestInsights';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const H = 3_600_000;
const now = new Date('2026-12-10T12:00:00Z');
const iso = (hoursFromNow: number, base = now) => new Date(base.getTime() + hoursFromNow * H).toISOString();

function request(over: Partial<ShiftRequest> = {}): ShiftRequest {
  return {
    id: 'r1', type: 'SWAP', status: 'PENDING', branchId: BRANCH_ID, branchName: 'Kadıköy',
    requesterId: 'm-staff', requesterName: 'Ayşe Yılmaz', targetMembershipId: 'm-2', targetName: 'Can Demir',
    shift: { id: 's1', startsAt: iso(48), endsAt: iso(56) },
    targetShift: { id: 's2', startsAt: iso(72), endsAt: iso(80) },
    requestedStartsAt: null, requestedEndsAt: null, note: null, peerRespondedAt: null,
    decidedAt: null, decisionNote: null, createdAt: iso(-4), ...over,
  };
}

function application(over: Partial<OpenShiftApplication> = {}): OpenShiftApplication {
  return { id: 'a1', membershipId: 'm-staff', fullName: 'Ayşe Yılmaz', status: 'APPLIED', note: null, createdAt: iso(-2), decidedAt: null, conflict: null, availability: { status: 'OK', message: null }, ...over };
}

function openShift(over: Partial<OpenShift> = {}): OpenShift {
  return {
    id: 'o1', branchId: BRANCH_ID, branchName: 'Kadıköy', businessName: 'Yılmaz Kafe', startsAt: iso(10), endsAt: iso(18), note: null,
    status: 'OPEN', state: 'OPEN', filledShiftId: null, filledAt: null, cancelledAt: null, createdAt: iso(-20),
    filledMembershipId: null, filledName: null, applicantCount: 0, applications: [], ...over,
  };
}

describe('vardiya talepleri yardımcıları', () => {
  it('acil talep, özet sayılar, ortanca karar süresi', () => {
    const urgent = request({ canDecide: true, expiresAt: iso(5) });
    const calm = request({ id: 'r2', canDecide: true, expiresAt: iso(60) });
    const peer = request({ id: 'r3', status: 'PENDING_PEER' });
    expect(isUrgent(urgent, now)).toBe(true);
    expect(isUrgent(calm, now)).toBe(false);
    const done = [
      request({ id: 'd1', status: 'APPROVED', createdAt: iso(-10), decidedAt: iso(-8) }),
      request({ id: 'd2', status: 'APPROVED', createdAt: iso(-10), decidedAt: iso(-6) }),
      request({ id: 'd3', status: 'REJECTED', createdAt: iso(-10), decidedAt: iso(-4) }),
      request({ id: 'd4', status: 'EXPIRED', requesterId: 'm-2', requesterName: 'Can Demir' }),
    ];
    expect(requestStats([urgent, calm, peer], done, now)).toMatchObject({
      toDecide: 2, urgentToDecide: 1, elsewhere: 1, approved: 2, rejected: 1, expired: 1, approvalPct: 67, medianDecisionHours: 4,
    });
    expect(durationText(0.5)).toBe('30 dk');
    expect(durationText(5)).toBe('5 sa');
    expect(durationText(72)).toBe('3 gün');
    expect(byRequester([urgent], done)[0]).toMatchObject({ name: 'Ayşe Yılmaz', total: 4, open: 1, approved: 2, rejected: 1 });
  });

  it('tür ve arama süzgeci', () => {
    const list = [request(), request({ id: 'r2', type: 'CHANGE', requesterName: 'Zeynep Ak', targetName: null }), request({ id: 'r3', type: 'HANDOVER', branchName: 'Bornova' })];
    expect(typeCounts(list)).toEqual({ CHANGE: 1, SWAP: 1, HANDOVER: 1 });
    expect(filterRequests(list, '', 'CHANGE').map((r) => r.id)).toEqual(['r2']);
    expect(filterRequests(list, 'born', 'ALL').map((r) => r.id)).toEqual(['r3']);
    expect(filterRequests(list, 'can', 'ALL').map((r) => r.id)).toEqual(['r1', 'r3']);
  });
});

describe('açık vardiya yardımcıları', () => {
  it('risk, sıralama, doldurma oranı ve alanlar', () => {
    const empty = openShift({ id: 'e', startsAt: iso(10) });
    const soon = openShift({ id: 's', startsAt: iso(20), applicantCount: 1, applications: [application()] });
    const later = openShift({ id: 'l', startsAt: iso(100) });
    expect(startRisk(empty, now)).toBe('empty');
    expect(startRisk(soon, now)).toBe('soon');
    expect(startRisk(later, now)).toBe('none');
    expect(arrangeOpen([later, soon, empty]).map((o) => o.id)).toEqual(['e', 's', 'l']);
    expect(arrangeOpen([later, soon, empty], 'l').map((o) => o.id)).toEqual(['l', 'e', 's']);
    const done = [
      openShift({ id: 'f1', state: 'FILLED', createdAt: iso(-30), filledAt: iso(-24), applicantCount: 3, applications: [application({ status: 'SELECTED' }), application({ id: 'a2', membershipId: 'm-2', fullName: 'Can Demir', status: 'NOT_SELECTED' })] }),
      openShift({ id: 'p1', state: 'PAST', applicantCount: 0 }),
      openShift({ id: 'c1', state: 'CANCELLED' }),
    ];
    expect(openShiftStats([empty, soon, later], done, now)).toMatchObject({ open: 3, emptySoon: 1, awaitingChoice: 1, filled: 1, unfilled: 1, fillPct: 50, medianFillHours: 6, avgApplicants: 1.5 });
    expect(startsInText(6)).toBe('6 sa');
    expect(takers([soon], done)).toEqual([
      { id: 'm-staff', name: 'Ayşe Yılmaz', applied: 2, selected: 1 },
      { id: 'm-2', name: 'Can Demir', applied: 1, selected: 0 },
    ]);
  });
});

describe('vardiya talepleri ve açık vardiyalar ekranı (derinlik)', () => {
  it('talepler: kartlar, acil rozeti, tür süzgeci, kişi kartı', async () => {
    const t = Date.now();
    const at = (h: number) => new Date(t + h * H).toISOString();
    const urgent = request({ canDecide: true, expiresAt: at(5), createdAt: at(-3) });
    const change = request({ id: 'r2', type: 'CHANGE', requesterId: 'm-3', requesterName: 'Zeynep Ak', targetName: null, targetShift: null, requestedStartsAt: at(49), requestedEndsAt: at(57), canDecide: true, createdAt: at(-2) });
    const done = [request({ id: 'd1', status: 'APPROVED', createdAt: at(-30), decidedAt: at(-28) }), request({ id: 'd2', status: 'REJECTED', requesterId: 'm-3', requesterName: 'Zeynep Ak', createdAt: at(-30), decidedAt: at(-20) })];
    renderApp('/panel/vardiya-talepleri', {
      ...signedIn,
      routes: { ...signedInRoutes(ownerAccess()), 'GET /shift-requests': (req: { query: URLSearchParams }) => (req.query.get('state') === 'DONE' ? done : [change, urgent]) },
    });
    const tile = await screen.findByRole('region', { name: 'Onayınızı bekleyen' });
    expect(tile).toHaveTextContent('1 tanesi 24 saat içinde kendiliğinden kapanır');
    // Sonuçlanan talepler ayrı istekle gelir; oran o yanıt gelince dolar.
    await waitFor(() => expect(screen.getByRole('region', { name: 'Onay oranı' })).toHaveTextContent('%50'));
    const cards = screen.getAllByRole('region', { name: /vardiya talebi$/ });
    expect(cards[0]).toHaveAccessibleName('Ayşe Yılmaz vardiya talebi');
    expect(within(cards[0]).getByText('5 sa içinde kapanır')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Saat değişikliği (1)' }));
    expect(screen.getAllByRole('region', { name: /vardiya talebi$/ })).toHaveLength(1);
    expect(screen.getByRole('table', { name: 'Talep edenler' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Zeynep Ak kişi kartı' }));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/panel/kisiler/m-3'));
  });

  it('açık vardiyalar: kartlar, başvuran yok rozeti, en yakın önce, alanlar tablosu', async () => {
    const t = Date.now();
    const at = (h: number) => new Date(t + h * H).toISOString();
    const later = openShift({ id: 'o2', startsAt: at(120), endsAt: at(128), applicantCount: 1, applications: [application({ membershipId: 'm-2', fullName: 'Can Demir' })] });
    const empty = openShift({ id: 'o1', startsAt: at(10.2), endsAt: at(18) });
    const filled = openShift({ id: 'f1', state: 'FILLED', status: 'FILLED', filledName: 'Ayşe Yılmaz', createdAt: at(-50), filledAt: at(-47), applicantCount: 1, applications: [application({ status: 'SELECTED' })] });
    renderApp('/panel/acik-vardiyalar', {
      ...signedIn,
      routes: { ...signedInRoutes(ownerAccess()), 'GET /open-shifts': (req: { query: URLSearchParams }) => (req.query.get('state') === 'DONE' ? [filled] : [later, empty]) },
    });
    const tile = await screen.findByRole('region', { name: 'Açık vardiya' });
    expect(tile).toHaveTextContent('1 tanesi 48 saat içinde başlıyor, başvuran yok');
    expect(screen.getByRole('region', { name: 'Seçim bekleyen' })).toHaveTextContent('1');
    await waitFor(() => expect(screen.getByRole('region', { name: 'Doldurma oranı' })).toHaveTextContent('%100'));
    const cards = screen.getAllByRole('region', { name: /açık vardiya$/ });
    expect(cards[0]).toHaveTextContent('10 sa sonra başlıyor, başvuran yok');
    const table = screen.getByRole('table', { name: 'Başvuranlar ve alanlar' });
    expect(within(table).getAllByRole('row')[1]).toHaveTextContent('Ayşe Yılmaz');
    await userEvent.click(within(cards[1]).getByRole('button', { name: 'Can Demir' }));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/panel/kisiler/m-2'));
  });
});

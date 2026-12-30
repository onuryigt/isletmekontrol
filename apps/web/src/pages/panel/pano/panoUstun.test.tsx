/** u-pano: karttan izin kararı, doğum günü kutlaması, kanal/ödeme kıyası, POS onayında bekleme süresi. */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { HomePeople } from '../../../lib/panoHome';
import type { ReportRow } from '../../../lib/salesReports';
import { ACCOUNT_ID, ownerAccess, reply, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';
import { sortRequests, type RequestRow, waitText } from '../../pos/approvals';
import { pointsText, shareChanges, shareKey, topShares } from './PanoBreakdowns';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };

const people = (): HomePeople => ({
  today: '2026-12-21',
  leaves: {
    weekFrom: '2026-12-21',
    weekTo: '2026-12-27',
    approvedCount: 0,
    onLeaveToday: 0,
    approved: [],
    pendingCount: 2,
    pending: [
      { id: 'l2', membershipId: 'p2', personName: 'Mehmet Kaya', type: 'ANNUAL', typeLabel: 'Yıllık izin', startDate: '2026-12-24', endDate: '2026-12-24', startTime: null, endTime: null, onLeaveToday: false, canDecide: true },
      { id: 'l3', membershipId: 'me', personName: 'Kendim', type: 'ANNUAL', typeLabel: 'Yıllık izin', startDate: '2026-12-29', endDate: '2026-12-29', startTime: null, endTime: null, onLeaveToday: false, canDecide: false },
    ],
  },
  birthdays: {
    from: '2026-12-21',
    to: '2026-12-27',
    items: [
      { membershipId: 'p4', personName: 'Can Öz', date: '2026-12-21', monthDay: '12-21', inDays: 0, canCelebrate: true, celebrated: false },
      { membershipId: 'p6', personName: 'Ali Er', date: '2026-12-21', monthDay: '12-21', inDays: 0, canCelebrate: true, celebrated: true },
      { membershipId: 'p5', personName: 'Elif Su', date: '2026-12-25', monthDay: '12-25', inDays: 4, canCelebrate: false, celebrated: false },
    ],
  },
});

const routes = (over: Record<string, unknown> = {}) => ({ ...signedInRoutes(ownerAccess()), 'GET /overview/people': () => people(), ...over });

describe('karttan izin kararı', () => {
  it('yalnız karar verilebilen talepte düğme; onay tek dokunuş', async () => {
    const { api } = renderApp('/panel', { ...signedIn, routes: routes({ 'POST /leaves/l2/decide': { id: 'l2', status: 'APPROVED' } }) });
    const list = await screen.findByRole('list', { name: 'Bekleyen izin talepleri' });
    expect(within(list).getAllByRole('button', { name: /^Onayla:/ })).toHaveLength(1);
    expect(within(list).queryByRole('button', { name: /Kendim/ })).toBeNull();
    await userEvent.click(within(list).getByRole('button', { name: /^Onayla: Mehmet Kaya/ }));
    await waitFor(() => expect(api.find('POST', '/leaves/l2/decide')).toHaveLength(1));
    expect(api.find('POST', '/leaves/l2/decide')[0].body).toEqual({ decision: 'APPROVED' });
  });

  it('ret notla onay penceresinden gider; sunucu hatası pencerede görünür', async () => {
    let n = 0;
    const { api } = renderApp('/panel', {
      ...signedIn,
      routes: routes({
        'POST /leaves/l2/decide': () => {
          if (n++ === 0) return reply(409, { message: 'Bu talep zaten sonuçlanmış.' });
          return { id: 'l2', status: 'REJECTED' };
        },
      }),
    });
    await userEvent.click(await screen.findByRole('button', { name: /^Reddet: Mehmet Kaya/ }));
    const dialog = await screen.findByRole('dialog', { name: 'İzin talebi reddedilsin mi?' });
    await userEvent.type(within(dialog).getByLabelText('Neden (isteğe bağlı)'), 'O hafta kadro dar');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Reddet' }));
    await waitFor(() => expect(api.find('POST', '/leaves/l2/decide')).toHaveLength(1));
    expect(api.find('POST', '/leaves/l2/decide')[0].body).toEqual({ decision: 'REJECTED', note: 'O hafta kadro dar' });
    expect(await within(dialog).findByText(/zaten sonuçlanmış/)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Reddet' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
});

describe('doğum günü kutlaması', () => {
  it('yalnız bugün doğanlara "Kutla"; kutlanmış olan işaretli; not ile gönderilir', async () => {
    const { api } = renderApp('/panel', { ...signedIn, routes: routes({ 'POST /overview/birthdays/p4/celebrate': { delivered: true } }) });
    const list = await screen.findByRole('list', { name: 'Yaklaşan doğum günleri' });
    expect(within(list).getAllByRole('button', { name: /kutlama gönder/ })).toHaveLength(1);
    expect(within(list).getByText('Kutlandı')).toBeInTheDocument();
    await userEvent.click(within(list).getByRole('button', { name: 'Can Öz için kutlama gönder' }));
    const dialog = await screen.findByRole('dialog', { name: 'Can Öz için kutlama' });
    await userEvent.type(within(dialog).getByLabelText('Not (isteğe bağlı)'), 'İyi ki doğdun');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Gönder' }));
    await waitFor(() => expect(api.find('POST', '/overview/birthdays/p4/celebrate')).toHaveLength(1));
    expect(api.find('POST', '/overview/birthdays/p4/celebrate')[0].body).toEqual({ message: 'İyi ki doğdun' });
  });
});

describe('kanal ve ödeme kıyası', () => {
  const rows = (o: Record<string, number>): ReportRow[] => Object.entries(o).map(([label, amount]) => ({ label, amount }));

  it('tamamlanmış dönemde tutar yüzdesi ve pay puanı; yeni kalem işaretli', () => {
    const items = [
      { label: 'Salon', amount: 600, share: 60, receipts: 1 },
      { label: 'Paket', amount: 300, share: 30, receipts: 1 },
      { label: 'QR', amount: 100, share: 10, receipts: 1 },
    ];
    const c = shareChanges(items, rows({ Salon: 500, Paket: 500 }), true);
    expect(c.get('Salon')).toEqual({ previousAmount: 500, sharePoints: 10, amountPct: 20, isNew: false });
    expect(c.get('Paket')).toEqual({ previousAmount: 500, sharePoints: -20, amountPct: -40, isNew: false });
    expect(c.get('QR')).toMatchObject({ previousAmount: 0, amountPct: null, isNew: true });
  });

  it('bugünü içeren dönemde yalnız pay farkı; "Diğer" gösterilmeyen adların toplamı', () => {
    const items = [
      { label: 'Kart', amount: 800, share: 80, receipts: 1 },
      { rest: true as const, label: 'Other', amount: 200, share: 20, receipts: 1 },
    ];
    const c = shareChanges(items, rows({ Kart: 600, Nakit: 300, Havale: 100 }), false);
    expect(c.get('Kart')).toMatchObject({ amountPct: null, sharePoints: 20 });
    expect(c.get(shareKey(items[1]!))).toMatchObject({ previousAmount: 400, sharePoints: -20 });
    // Raporun kendi "Diğer" satırı kalanların toplamıyla karışmaz.
    const own = topShares(rows({ Diğer: 500, Kart: 300, Nakit: 200, Havale: 100 }), 3);
    const both = shareChanges(own, rows({ Diğer: 400, Kart: 300, Nakit: 250, Havale: 50 }), true);
    expect(own.map((i) => both.get(shareKey(i))!.previousAmount)).toEqual([400, 300, 300]);
    expect(pointsText(4.25)).toBe('+4,3 puan');
    expect(pointsText(-1)).toBe('−1 puan');
    expect(pointsText(0)).toBe('aynı');
  });
});

describe('POS onay talebinde bekleme', () => {
  const r = (id: string, created: string, decision = 'PENDING', expires = '2026-12-21T13:00:00Z') =>
    ({ id, ticketId: 't', action: 'TREAT', summary: '', amount: 0, decision, createdAt: created, expiresAt: expires }) as RequestRow;

  it('bekleme yazısı sunucu süresine ekranda geçen süreyi ekler', () => {
    expect(waitText(45)).toBe('45 sn bekliyor');
    expect(waitText(45, 30_000)).toBe('1 dk bekliyor');
    expect(waitText(3_900)).toBe('1 sa 5 dk bekliyor');
  });

  it('en uzun bekleyen önce; süresi dolan sona', () => {
    const now = Date.parse('2026-12-21T12:30:00Z');
    const list = [r('yeni', '2026-12-21T12:29:00Z'), r('dolmus', '2026-12-21T12:00:00Z', 'PENDING', '2026-12-21T12:10:00Z'), r('eski', '2026-12-21T12:20:00Z')];
    expect(sortRequests([...list], true, now).map((x) => x.id)).toEqual(['eski', 'yeni', 'dolmus']);
    expect(sortRequests([...list], false, now).map((x) => x.id)).toEqual(['yeni', 'eski', 'dolmus']);
  });
});

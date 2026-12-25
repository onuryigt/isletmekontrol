import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { Shift } from '../../api/types';
import { addDays, dayKey, startOfWeek } from '../../lib/format';
import { ACCOUNT_ID, BRANCH_ID, ownerAccess, reply, signedInRoutes } from '../../test/fakeApi';
import '../../test/gunOrtasi';
import { renderApp } from '../../test/render';
import { approveText, copyText, type ShiftDraft } from './ShiftDrafts';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const monday = dayKey(startOfWeek(new Date()));
const wed = dayKey(addDays(new Date(`${monday}T00:00:00`), 2));
const at = (day: string, hm: string) => new Date(`${day}T${hm}:00`).toISOString();
const staff = [
  { membershipId: 'm-1', fullName: 'Ayşe Yılmaz', roleName: 'Garson' },
  { membershipId: 'm-2', fullName: 'Can Demir', roleName: 'Garson' },
];
const shifts: Shift[] = [
  { id: 'sh1', branchId: BRANCH_ID, branchName: 'Kadıköy', membershipId: 'm-1', personName: 'Ayşe Yılmaz', startsAt: at(monday, '09:00'), endsAt: at(monday, '17:00'), note: null },
];
const draft: ShiftDraft = { id: 'd-1', branchId: BRANCH_ID, membershipId: 'm-2', personName: 'Can Demir', startsAt: at(wed, '10:00'), endsAt: at(wed, '18:00'), note: null, stationId: null };

const routes = (extra: Record<string, unknown> = {}) => ({
  ...signedInRoutes(ownerAccess()),
  'GET /shifts': shifts,
  [`GET /branches/${BRANCH_ID}/staff`]: staff,
  'GET /planning/quick-shifts': [],
  'GET /planning/stations': [],
  'GET /shift-suggestions': [],
  'GET /shift-drafts': [draft],
  ...extra,
});

describe('taslak metinleri', () => {
  it('onay ve kopyalama sonucunu anlatır', () => {
    expect(approveText({ approved: 0, skipped: [], warnings: 0, people: 0 })).toBe('Onaylanacak taslak yoktu.');
    expect(approveText({ approved: 3, skipped: [{ id: 'x', membershipId: 'm', personName: 'A', startsAt: '', endsAt: '', reason: 'Çakışma' }], warnings: 0, people: 2 })).toBe(
      '3 vardiya yayınlandı, 2 kişiye bildirim gitti, 1 taslak engel nedeniyle bekliyor.',
    );
    expect(copyText({ created: 4, skipped: [] })).toBe('4 taslak eklendi.');
  });
});

describe('vardiya planı: taslak', () => {
  it('taslağı ayrı gösterir ve tümünü onaylar; atlananı nedeniyle listeler', async () => {
    const { api } = renderApp('/panel/vardiya', {
      ...signedIn,
      routes: routes({
        'POST /shift-drafts/approve': reply(200, {
          approved: 0,
          people: 0,
          warnings: 0,
          skipped: [{ id: 'd-1', membershipId: 'm-2', personName: 'Can Demir', startsAt: draft.startsAt, endsAt: draft.endsAt, reason: 'Bu saatlerde başka vardiyası var.' }],
        }),
      }),
    });
    const bar = await screen.findByRole('region', { name: 'Taslak plan' });
    expect(await within(bar).findByText(/Bu hafta 1 taslak vardiya var/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Can Demir 10:00–18:00 taslağını düzenle' })).toBeInTheDocument();

    await userEvent.click(within(bar).getByRole('button', { name: 'Tümünü onayla (1)' }));
    await waitFor(() => expect(api.find('POST', '/shift-drafts/approve')).toHaveLength(1));
    const body = api.find('POST', '/shift-drafts/approve')[0].body as { branchId: string; from: string; to: string };
    expect(body.branchId).toBe(BRANCH_ID);
    expect(dayKey(new Date(body.from))).toBe(monday);
    const skipped = await within(bar).findByRole('list', { name: 'Atlanan satırlar' });
    expect(within(skipped).getByText(/Can Demir.*Bu saatlerde başka vardiyası var\./)).toBeInTheDocument();
  });

  it('taslak modunda + taslak penceresini açar ve taslak olarak kaydeder', async () => {
    const { api } = renderApp('/panel/vardiya', { ...signedIn, routes: routes({ 'GET /shift-drafts': [], 'POST /shift-drafts': reply(201, draft) }) });
    const bar = await screen.findByRole('region', { name: 'Taslak plan' });
    await userEvent.click(within(bar).getByRole('switch', { name: 'Taslak olarak planla' }));
    const plus = await screen.findAllByRole('button', { name: /Can Demir .* taslak ekle/ });
    await userEvent.click(plus[2]);
    const dialog = await screen.findByRole('dialog', { name: 'Taslak vardiya ekle' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('POST', '/shift-drafts')).toHaveLength(1));
    const sent = api.find('POST', '/shift-drafts')[0].body as { branchId: string; membershipId: string; startsAt: string };
    expect(sent).toMatchObject({ branchId: BRANCH_ID, membershipId: 'm-2' });
    expect(dayKey(new Date(sent.startsAt))).toBe(wed);
    expect(new Date(sent.startsAt).getHours()).toBe(9);
    // Onaylı vardiya ucu çağrılmaz.
    expect(api.find('POST', '/shifts')).toHaveLength(0);
  });

  it('geçen haftayı taslağa kopyalar', async () => {
    const { api } = renderApp('/panel/vardiya', { ...signedIn, routes: routes({ 'POST /shift-drafts/copy-week': reply(201, { created: 5, skipped: [] }) }) });
    const bar = await screen.findByRole('region', { name: 'Taslak plan' });
    await userEvent.click(within(bar).getByRole('button', { name: 'Geçen haftayı taslağa kopyala' }));
    await waitFor(() => expect(api.find('POST', '/shift-drafts/copy-week')).toHaveLength(1));
    expect(api.find('POST', '/shift-drafts/copy-week')[0].body).toEqual({
      branchId: BRANCH_ID,
      fromWeek: dayKey(addDays(new Date(`${monday}T00:00:00`), -7)),
      weekStart: monday,
    });
    expect(await within(bar).findByText('5 taslak eklendi.')).toBeInTheDocument();
    expect(within(bar).getByRole('switch', { name: 'Taslak olarak planla' })).toBeChecked();
  });
});

describe('vardiya şablonları: geçmişten üret', () => {
  it('önce analiz eder, sonra seçili dönemle kaydeder', async () => {
    const result = {
      saved: false,
      firstWeek: '2026-11-23',
      lastWeek: '2026-12-14',
      weeks: 4,
      threshold: 2,
      shiftsAnalyzed: 12,
      slots: [{ weekday: 1, start: '09:00', end: '17:00', membershipId: 'm-1', personName: 'Ayşe Yılmaz', label: null, weeksSeen: 3 }],
    };
    const { api } = renderApp('/panel/vardiya-sablonlari', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /shift-templates': [],
        'POST /shift-templates/from-history': (req: { body: { preview?: boolean } }) =>
          req.body.preview ? result : { ...result, saved: true, template: { id: 't-1', name: 'Düzenli plan', shiftCount: 1 } },
      },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Geçmişten üret' }));
    const dialog = await screen.findByRole('dialog', { name: 'Geçmişten şablon üret' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Analiz et' }));
    const table = await within(dialog).findByRole('table', { name: 'Şablona alınacak satırlar' });
    expect(within(table).getByText('3/4 hafta')).toBeInTheDocument();
    expect(within(dialog).getByRole('status')).toHaveTextContent('12 vardiyaya bakıldı; en az 2 haftada tekrarlanan 1 satır bulundu.');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Şablonu kaydet' }));
    expect(await within(dialog).findByText(/"Düzenli plan" şablonu 1 vardiyayla kaydedildi/)).toBeInTheDocument();
    const calls = api.find('POST', '/shift-templates/from-history');
    expect(calls[0].body).toEqual({ branchId: BRANCH_ID, name: 'Düzenli plan', weeks: 4, preview: true });
    expect(calls[1].body).toEqual({ branchId: BRANCH_ID, name: 'Düzenli plan', weeks: 4 });
  });
});

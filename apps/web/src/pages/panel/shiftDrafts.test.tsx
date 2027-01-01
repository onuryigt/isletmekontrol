import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { Shift } from '../../api/types';
import { addDays, dayKey, startOfWeek } from '../../lib/format';
import { ACCOUNT_ID, BRANCH_ID, ownerAccess, reply, signedInRoutes } from '../../test/fakeApi';
import '../../test/gunOrtasi';
import { renderApp } from '../../test/render';
import { telefonGenisligi } from '../../test/telefon';
import type { ApprovePreview } from './ApproveDraftsDialog';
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

const totals = { plannedMinutes: 480, plannedCost: 100_000, expectedNet: 1_000_000, ratio: 10, overLimit: 0 };
const preview = (over: Partial<ApprovePreview> = {}): ApprovePreview => ({
  weekStart: monday, draftIds: ['d-1'], shifts: 1, openShifts: 0, people: [{ membershipId: 'm-2', personName: 'Can Demir', shifts: 1, minutes: 480 }], sources: { MANUAL: 1 },
  skipped: [], warned: [], gaps: [], before: totals,
  after: { branchId: BRANCH_ID, weekStart: monday, timeZone: 'Europe/Istanbul', weeklyLimitMinutes: 2700, costVisible: true, salesVisible: true, lookbackWeeks: 4, people: [], leaves: [], days: [], missingRates: [], totals: { ...totals, plannedMinutes: 960, plannedCost: 300_000, ratio: 30 } },
  ...over,
});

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
        'POST /shift-drafts/approve-preview': preview({ shifts: 0, people: [], sources: {}, skipped: [{ id: 'd-1', membershipId: 'm-2', personName: 'Can Demir', startsAt: draft.startsAt, endsAt: draft.endsAt, reason: 'Can Demir: Bu saatlerde başka vardiyası var.' }], openShifts: 1 }),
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
    const dialog = await screen.findByRole('dialog', { name: 'Haftayı onaylarsanız' });
    const kept = await within(dialog).findByRole('region', { name: 'Yayınlanmaz, taslakta kalır' });
    expect(kept).toHaveTextContent('10:00–18:00: Bu saatlerde başka vardiyası var.');
    expect(api.find('POST', '/shift-drafts/approve')).toHaveLength(0);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Onayla ve yayınla (1)' }));
    await waitFor(() => expect(api.find('POST', '/shift-drafts/approve')).toHaveLength(1));
    const body = api.find('POST', '/shift-drafts/approve')[0].body as { branchId: string; from: string; to: string };
    expect(body.branchId).toBe(BRANCH_ID);
    expect(dayKey(new Date(body.from))).toBe(monday);
    const skipped = await within(bar).findByRole('list', { name: 'Atlanan satırlar' });
    expect(within(skipped).getByText(/Can Demir.*Bu saatlerde başka vardiyası var\./)).toBeInTheDocument();
  });

  describe('telefonda', () => {
    telefonGenisligi();

    it('bütün taslaklar onaylanınca sonuç yazısı ekranda kalır', async () => {
      let left = [draft];
      renderApp('/panel/vardiya', {
        ...signedIn,
        routes: routes({
          'GET /shift-drafts': () => left,
          'POST /shift-drafts/approve-preview': preview(),
          'POST /shift-drafts/approve': () => {
            left = [];
            return { approved: 1, people: 1, warnings: 0, skipped: [] };
          },
        }),
      });
      await userEvent.click(await screen.findByRole('button', { name: 'Tümünü onayla (1)' }));
      await userEvent.click(await screen.findByRole('button', { name: 'Onayla ve yayınla (1)' }));
      expect(await screen.findByText('Taslak yok.')).toBeInTheDocument();
      expect(screen.getByText(/^1 vardiya yayınlandı/)).toBeInTheDocument();
    });
  });

  it('onaydan önce haftayı anlatır; uyarısı olanlar taslakta bırakılabilir', async () => {
    const warned = { id: 'd-2', membershipId: 'm-1', personName: 'Ayşe Yılmaz', startsAt: at(wed, '09:00'), endsAt: at(wed, '18:00'), issues: [{ kind: 'WEEKLY_HOURS', severity: 'WARN' as const, message: 'Haftalık süreyi aşıyor.' }] };
    const full = preview({ draftIds: ['d-1', 'd-2'], shifts: 2, sources: { TEMPLATE: 1, MANUAL: 1 }, warned: [warned], gaps: [{ day: wed, start: '10:00', end: '12:00', required: 3, before: 0, planned: 2 }], people: [{ membershipId: 'm-1', personName: 'Ayşe Yılmaz', shifts: 1, minutes: 540 }, { membershipId: 'm-2', personName: 'Can Demir', shifts: 1, minutes: 480 }] });
    full.after = { ...full.after, people: [{ membershipId: 'm-1', personName: 'Ayşe Yılmaz', branchMinutes: 3240, weekMinutes: 3240, shiftCount: 6, overLimit: true, limitMinutes: 2700 }, { membershipId: 'm-2', personName: 'Can Demir', branchMinutes: 3000, weekMinutes: 3000, shiftCount: 6, overLimit: true, limitMinutes: 2700 }] };
    const { api } = renderApp('/panel/vardiya', {
      ...signedIn,
      routes: routes({
        'POST /shift-drafts/approve-preview': (req: { body: { draftIds?: string[] } }) => (req.body.draftIds ? preview({ draftIds: req.body.draftIds }) : full),
        'POST /shift-drafts/approve': reply(200, { approved: 1, people: 1, warnings: 0, skipped: [] }),
      }),
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Tümünü onayla (1)' }));
    const dialog = await screen.findByRole('dialog', { name: 'Haftayı onaylarsanız' });
    expect(await within(dialog).findByText('2 vardiya yayınlanır, 2 kişiye bildirim gider.')).toBeInTheDocument();
    expect(dialog).toHaveTextContent('Kaynağı: Şablon 1, Elle 1');
    expect(dialog).toHaveTextContent('Personel maliyeti ₺1.000,00 yerine ₺3.000,00 olur; beklenen cironun %30 kadarı.');
    expect(within(dialog).getByRole('region', { name: 'Haftalık sınırı aşanlar' })).toHaveTextContent(/^Haftalık sınırı aşanlarCan Demir: 50 sa, sınırı 45 sa\.$/);
    expect(within(dialog).getByRole('region', { name: 'Kişi eksiği kalan saatler' })).toHaveTextContent('10:00–12:00: en az 3 kişi gerekli, planda 2 kişi var.');
    const part = within(dialog).getByRole('region', { name: 'Uyarısı olanlar' });
    expect(part).toHaveTextContent('Haftalık süreyi aşıyor.');

    await userEvent.click(within(part).getByRole('switch', { name: 'Bunları taslakta bırak' }));
    await userEvent.click(await within(dialog).findByRole('button', { name: 'Onayla ve yayınla (1)' }));
    await waitFor(() => expect(api.find('POST', '/shift-drafts/approve')[0]?.body).toMatchObject({ draftIds: ['d-1'] }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('özetten sonra taslak değiştiyse onaylamaz, özeti yeniler', async () => {
    let n = 0;
    const { api } = renderApp('/panel/vardiya', {
      ...signedIn,
      routes: routes({
        'POST /shift-drafts/approve-preview': () => preview({ draftIds: ['d-1'], stamp: `s-${++n}` }),
        'POST /shift-drafts/approve': (req: { body: { stamp?: string } }) => (req.body.stamp === 's-1' ? reply(409, { statusCode: 409, code: 'DRAFTS_CHANGED', message: 'Taslaklar bu arada değişti.' }) : { approved: 1, people: 1, warnings: 0, skipped: [] }),
      }),
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Tümünü onayla (1)' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Haftayı onaylarsanız' }));
    await userEvent.click(await dialog.findByRole('button', { name: 'Onayla ve yayınla (1)' }));
    expect(await dialog.findByText('Taslaklar bu arada değişti.')).toBeInTheDocument();
    await waitFor(() => expect(api.find('POST', '/shift-drafts/approve-preview')).toHaveLength(2));
    await waitFor(() => expect(dialog.getByRole('button', { name: 'Onayla ve yayınla (1)' })).toBeEnabled());
    await userEvent.click(dialog.getByRole('button', { name: 'Onayla ve yayınla (1)' }));
    await waitFor(() => expect(api.find('POST', '/shift-drafts/approve').at(-1)!.body).toMatchObject({ stamp: 's-2' }));
  });

  it('özet hazırlanamazsa onay yine yapılabilir', async () => {
    const { api } = renderApp('/panel/vardiya', { ...signedIn, routes: routes({ 'POST /shift-drafts/approve-preview': reply(500, { message: 'Bakım var.' }), 'POST /shift-drafts/approve': reply(200, { approved: 1, people: 1, warnings: 0, skipped: [] }) }) });
    await userEvent.click(await screen.findByRole('button', { name: 'Tümünü onayla (1)' }));
    const dialog = await screen.findByRole('dialog', { name: 'Haftayı onaylarsanız' });
    expect(await within(dialog).findByText(/Özet hazırlanamadı/, undefined, { timeout: 9000 })).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Onayla ve yayınla (1)' }));
    await waitFor(() => expect(api.find('POST', '/shift-drafts/approve')[0]?.body).not.toHaveProperty('draftIds'));
  }, 15_000);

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

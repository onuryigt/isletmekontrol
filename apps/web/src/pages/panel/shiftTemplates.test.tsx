import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { ShiftTemplate, ShiftTemplatePlan } from '../../api/types';
import { addDays, dayKey, startOfWeek } from '../../lib/format';
import { ACCOUNT_ID, BRANCH_ID, ownerAccess, signedInRoutes } from '../../test/fakeApi';
import '../../test/gunOrtasi';
import { renderApp } from '../../test/render';
import { templateRowsError } from './ShiftTemplatesPage';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const staff = [
  { membershipId: 'm-1', fullName: 'Ayşe Yılmaz', roleName: 'Personel' },
  { membershipId: 'm-2', fullName: 'Can Demir', roleName: 'Personel' },
];

function template(over: Partial<ShiftTemplate> = {}): ShiftTemplate {
  return {
    id: 't1',
    branchId: BRANCH_ID,
    branchName: 'Merkez',
    name: 'Normal hafta',
    note: null,
    slots: [
      { id: 's1', weekday: 1, start: '09:00', end: '17:00', overnight: false, headcount: 1, label: 'Kasa', membershipId: 'm-1', personName: 'Ayşe Yılmaz', personActive: true },
      { id: 's2', weekday: 5, start: '18:00', end: '24:00', overnight: false, headcount: 2, label: null, membershipId: null, personName: null, personActive: null },
    ],
    shiftCount: 3,
    openCount: 2,
    totalHours: 20,
    lastAppliedWeek: null,
    lastAppliedAt: null,
    canManage: true,
    ...over,
  };
}

const nextMonday = dayKey(addDays(startOfWeek(new Date()), 7));
const at = (day: string, hm: string) => new Date(`${day}T${hm}:00`).toISOString();

function plan(over: Partial<ShiftTemplatePlan> = {}): ShiftTemplatePlan {
  return {
    templateId: 't1',
    templateName: 'Normal hafta',
    branchId: BRANCH_ID,
    branchName: 'Merkez',
    weekStart: nextMonday,
    mode: 'ADD',
    items: [
      { day: nextMonday, weekday: 1, startsAt: at(nextMonday, '09:00'), endsAt: at(nextMonday, '17:00'), label: 'Kasa', membershipId: 'm-1', personName: 'Ayşe Yılmaz', action: 'SHIFT', reason: null, availability: null },
    ],
    existing: [],
    existingOpen: [],
    counts: { shifts: 1, openShifts: 0, skipped: 0, removed: 0, kept: 0, cancelledOpen: 0, warnings: 0 },
    needsConfirmation: false,
    ...over,
  };
}

describe('vardiya şablonları', () => {
  it('satır denetimi', () => {
    expect(templateRowsError([{ weekday: 1, start: '09:00', end: '09:00', headcount: 1, membershipId: '' }])).toBe('1. satır: başlangıç ve bitiş aynı olamaz.');
    expect(templateRowsError([{ weekday: 1, start: '09:00', end: '17:00', headcount: 0, membershipId: '' }])).toBe('1. satır: kişi sayısı 1 ile 20 arasında olmalı.');
    expect(templateRowsError([{ weekday: 1, start: '22:00', end: '06:00', headcount: 3, membershipId: '' }])).toBeNull();
  });

  it('menüde görünür, şablonları listeler', async () => {
    renderApp('/panel/vardiya-sablonlari', { ...signedIn, routes: { ...signedInRoutes(ownerAccess()), 'GET /shift-templates': [template()] } });
    const card = await screen.findByRole('region', { name: 'Normal hafta şablonu' });
    expect(within(card).getByText('3 vardiya · 20 sa · 2 açık')).toBeInTheDocument();
    expect(within(card).getByText('Pzt 09:00–17:00 · Ayşe Yılmaz · Kasa')).toBeInTheDocument();
    expect(within(card).getByText('Cum 18:00–24:00 · 2 kişi')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Menüyü aç' }));
    expect(within(await screen.findByRole('navigation', { name: 'Ana menü' })).getByText('Vardiya şablonları')).toBeInTheDocument();
  });

  it('yeni şablonu satırlarıyla kaydeder', async () => {
    const { api } = renderApp('/panel/vardiya-sablonlari', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /shift-templates': [],
        [`GET /branches/${BRANCH_ID}/staff`]: staff,
        'POST /shift-templates': template(),
      },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Şablon ekle' }));
    await userEvent.type(screen.getByLabelText('Şablon adı'), 'Yoğun hafta');
    const first = screen.getByRole('group', { name: '1. satır' });
    fireEvent.change(within(first).getByLabelText('Başlangıç'), { target: { value: '22:00' } });
    fireEvent.change(within(first).getByLabelText('Bitiş'), { target: { value: '00:00' } });
    fireEvent.change(within(first).getByLabelText('Kişi sayısı'), { target: { value: '2' } });
    await userEvent.type(within(first).getByLabelText('Görev'), 'Garson');
    await userEvent.click(screen.getByRole('button', { name: 'Satır ekle' }));
    const second = screen.getByRole('group', { name: '2. satır' });
    await userEvent.click(within(second).getByLabelText('Kişi'));
    await userEvent.click(await screen.findByRole('option', { name: 'Can Demir' }));
    await userEvent.click(screen.getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('POST', '/shift-templates')).toHaveLength(1));
    expect(api.find('POST', '/shift-templates')[0].body).toEqual({
      branchId: BRANCH_ID,
      name: 'Yoğun hafta',
      slots: [
        { weekday: 1, start: '22:00', end: '24:00', headcount: 2, label: 'Garson' },
        { weekday: 1, start: '22:00', end: '24:00', headcount: 1, label: 'Garson', membershipId: 'm-2' },
      ],
    });
  });

  it('vardiya planından şablonu bir haftaya uygular; uyarı varsa "Yine de uygula"', async () => {
    const warned = plan({
      needsConfirmation: true,
      counts: { ...plan().counts, warnings: 1 },
      items: [{ ...plan().items[0], availability: { status: 'UNAVAILABLE', message: 'Ayşe Yılmaz bu saatlerde uygun olmadığını bildirdi.' } }],
    });
    const { api } = renderApp('/panel/vardiya', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /shifts': [],
        [`GET /branches/${BRANCH_ID}/staff`]: staff,
        'GET /shift-templates': [template()],
        'POST /shift-templates/t1/preview': (req: { body: { mode: string } }) => (req.body.mode === 'ADD' ? warned : plan({ mode: 'REPLACE' })),
        'POST /shift-templates/t1/apply': { applied: true, ...warned },
      },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Sonraki hafta' }));
    await userEvent.click(screen.getByRole('button', { name: 'Şablondan oluştur' }));
    await userEvent.click(await screen.findByLabelText('Hemen yayınla'));
    expect(await screen.findByText('1 vardiya yazılır.')).toBeInTheDocument();
    expect(screen.getByText(/uygun olmadığını bildiren birine yazılacak/)).toBeInTheDocument();
    expect(api.find('POST', '/shift-templates/t1/preview')[0].body).toEqual({ weekStart: nextMonday, mode: 'ADD', keepShiftIds: [] });
    await userEvent.click(screen.getByRole('button', { name: 'Yine de uygula' }));
    await waitFor(() => expect(api.find('POST', '/shift-templates/t1/apply')).toHaveLength(1));
    expect(api.find('POST', '/shift-templates/t1/apply')[0].body).toEqual({ weekStart: nextMonday, mode: 'ADD', keepShiftIds: [], allowUnavailable: true });
    expect(await screen.findByText('1 vardiya yazıldı. İlgili kişilere bildirim gitti.')).toBeInTheDocument();
  });

  it('temizleyip yeniden kurarken silinecek vardiyayı korumaya alabilir', async () => {
    const existing = { id: 'x1', membershipId: 'm-2', personName: 'Can Demir', startsAt: at(nextMonday, '12:00'), endsAt: at(nextMonday, '16:00'), note: null };
    const { api } = renderApp('/panel/vardiya?sablon=t1', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /shifts': [],
        [`GET /branches/${BRANCH_ID}/staff`]: staff,
        'GET /shift-templates': [template()],
        'POST /shift-templates/t1/preview': (req: { body: { mode: string; keepShiftIds: string[] } }) => {
          const kept = req.body.keepShiftIds.includes('x1');
          return plan({
            mode: req.body.mode as 'ADD' | 'REPLACE',
            existing: req.body.mode === 'REPLACE' ? [{ ...existing, action: kept ? 'KEEP' : 'REMOVE', protectedReason: kept ? 'Korunmasını seçtiniz.' : null }] : [],
            counts: { ...plan().counts, removed: req.body.mode === 'REPLACE' && !kept ? 1 : 0 },
          });
        },
      },
    });
    // Taslakta temizleme kapalı; önce "Hemen yayınla".
    expect(await screen.findByLabelText(/Temizleyip yeniden kur/)).toBeDisabled();
    await userEvent.click(screen.getByLabelText('Hemen yayınla'));
    await userEvent.click(screen.getByLabelText(/Temizleyip yeniden kur/));
    expect(await screen.findByText('1 vardiya yazılır, 1 vardiya silinir.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('checkbox', { name: /Can Demir .* korunsun/ }));
    expect(await screen.findByText('1 vardiya yazılır.')).toBeInTheDocument();
    const last = api.find('POST', '/shift-templates/t1/preview').at(-1)!;
    expect(last.body).toEqual({ weekStart: expect.any(String), mode: 'REPLACE', keepShiftIds: ['x1'] });
  });

  it('varsayılan olarak taslağa yazar: bildirim yok, atlananlar nedeniyle görünür', async () => {
    const twoRows = plan({
      items: [
        plan().items[0],
        { ...plan().items[0], startsAt: at(nextMonday, '18:00'), endsAt: at(nextMonday, '23:00'), membershipId: null, personName: null, label: null, action: 'OPEN' },
      ],
      counts: { ...plan().counts, openShifts: 1 },
    });
    const { api } = renderApp('/panel/vardiya?sablon=t1', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /shifts': [],
        [`GET /branches/${BRANCH_ID}/staff`]: staff,
        'GET /shift-templates': [template()],
        'POST /shift-templates/t1/preview': twoRows,
        'POST /shift-templates/t1/apply': {
          applied: true,
          ...twoRows,
          target: 'draft',
          drafted: 1,
          draftWarnings: 0,
          draftSkipped: [{ membershipId: null, personName: null, startsAt: at(nextMonday, '18:00'), endsAt: at(nextMonday, '23:00'), reason: 'Kişisiz satır; açık vardiya taslağa yazılmaz.' }],
        },
      },
    });
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByLabelText('Taslağa yaz (önerilen)')).toBeChecked();
    expect(await within(dialog).findByText(/1 vardiya taslağa yazılır, 1 kişisiz satır taslağa yazılmaz/)).toBeInTheDocument();
    expect(within(dialog).getByText(/Taslağa yazılmaz \(kişisiz\)/)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Taslağa yaz' }));
    await waitFor(() => expect(api.find('POST', '/shift-templates/t1/apply')).toHaveLength(1));
    expect(api.find('POST', '/shift-templates/t1/apply')[0].body).toEqual({ weekStart: expect.any(String), mode: 'ADD', keepShiftIds: [], target: 'draft' });
    const done = await screen.findByRole('dialog', { name: 'Şablon taslağa yazıldı' });
    expect(within(done).getByText(/1 vardiya taslağa yazıldı\. 1 satır atlandı\./)).toBeInTheDocument();
    expect(within(done).getByText(/Kimseye bildirim gitmedi/)).toBeInTheDocument();
    expect(within(within(done).getByRole('list', { name: 'Atlanan satırlar' })).getByText(/Kişisiz satır, .*açık vardiya taslağa yazılmaz/)).toBeInTheDocument();
    await userEvent.click(within(done).getByRole('button', { name: 'Taslakları göster' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('haftayı şablon olarak kaydeder', async () => {
    const shift = { id: 'sh1', branchId: BRANCH_ID, branchName: 'Merkez', membershipId: 'm-1', personName: 'Ayşe Yılmaz', startsAt: new Date().toISOString(), endsAt: new Date(Date.now() + 3_600_000).toISOString(), note: null };
    const { api } = renderApp('/panel/vardiya', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /shifts': [shift],
        [`GET /branches/${BRANCH_ID}/staff`]: staff,
        'POST /shift-templates/from-week': template({ name: 'Bu hafta' }),
      },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Haftayı şablon yap' }));
    await userEvent.type(screen.getByLabelText('Şablon adı'), 'Bu hafta');
    await userEvent.click(screen.getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('POST', '/shift-templates/from-week')).toHaveLength(1));
    expect(api.find('POST', '/shift-templates/from-week')[0].body).toEqual({ branchId: BRANCH_ID, weekStart: dayKey(startOfWeek(new Date())), name: 'Bu hafta' });
    expect(await screen.findByText(/şablonu 3 vardiyayla kaydedildi/)).toBeInTheDocument();
  });
});

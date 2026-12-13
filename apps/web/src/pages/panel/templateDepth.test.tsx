import { fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { ShiftTemplate, ShiftTemplateSlot } from '../../api/types';
import { ACCOUNT_ID, BRANCH_ID, ownerAccess, signedInRoutes } from '../../test/fakeApi';
import { renderApp } from '../../test/render';
import { busiestDay, personLoads, slotHours, templateWarnings, weekLoad } from './templateInsights';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };

let n = 0;
const slot = (over: Partial<ShiftTemplateSlot>): ShiftTemplateSlot => ({
  id: `s${++n}`, weekday: 1, start: '09:00', end: '17:00', overnight: false, headcount: 1, label: null, membershipId: null, personName: null, personActive: null, ...over,
});
const ayse = (weekday: number) => slot({ weekday, start: '08:00', end: '17:00', membershipId: 'm-1', personName: 'Ayşe Yılmaz', personActive: true });

function template(over: Partial<ShiftTemplate> = {}): ShiftTemplate {
  return {
    id: 't1', branchId: BRANCH_ID, branchName: 'Merkez', name: 'Yoğun hafta', note: null,
    slots: [
      ...[1, 2, 3, 4, 5, 6].map(ayse),
      slot({ weekday: 6, start: '10:00', end: '23:00', membershipId: 'm-2', personName: 'Can Demir', personActive: true }),
      slot({ weekday: 5, start: '18:00', end: '24:00', headcount: 2 }),
    ],
    shiftCount: 9, openCount: 2, totalHours: 79, lastAppliedWeek: '2026-12-07', lastAppliedAt: '2026-12-05T10:00:00Z', canManage: true, ...over,
  };
}

describe('şablon yardımcıları', () => {
  it('süre, gün yükü, kişi saati ve uyarılar', () => {
    expect(slotHours({ start: '22:00', end: '06:00' })).toBe(8);
    expect(slotHours({ start: '18:00', end: '24:00' })).toBe(6);
    expect(slotHours({ start: '18:00', end: '00:00' })).toBe(6);
    const t = template();
    const days = weekLoad(t.slots);
    expect(days[4]).toMatchObject({ shifts: 2, people: 3, open: 2, hours: 21 });
    expect(days[6]).toMatchObject({ shifts: 0, hours: 0 });
    expect(busiestDay(days)?.weekday).toBe(6);
    const people = personLoads(t.slots);
    expect(people[0]).toMatchObject({ name: 'Ayşe Yılmaz', hours: 54, days: 6, overWeekly: true, overDaily: false });
    expect(people[1]).toMatchObject({ name: 'Can Demir', hours: 13, overDaily: true });
    expect(templateWarnings(t.slots)).toEqual([
      'Ayşe Yılmaz haftada 54 sa çalışıyor; yasal üst sınır 45 sa.',
      'Can Demir bir günde 13 sa çalışıyor; günlük üst sınır 11 sa.',
      '1 gün boş kalıyor.',
    ]);
  });
});

describe('vardiya şablonları (derinlik)', () => {
  it('özet kartlar, gün gün yük, kişi başı saat ve uyarılar', async () => {
    renderApp('/panel/vardiya-sablonlari', {
      ...signedIn,
      routes: { ...signedInRoutes(ownerAccess()), 'GET /shift-templates': [template(), template({ id: 't2', name: 'Sakin hafta', slots: [slot({})], lastAppliedWeek: null, lastAppliedAt: null })] },
    });
    expect(await screen.findByRole('region', { name: 'Şablon' })).toHaveTextContent('1 tanesi hiç uygulanmadı');
    expect(screen.getByRole('region', { name: 'Son uygulanan' })).toHaveTextContent('Yoğun hafta');
    expect(screen.getByRole('region', { name: 'Uyarısı olan' })).toHaveTextContent('1');
    expect(screen.getByRole('region', { name: 'En yüksek kişi saati' })).toHaveTextContent('54 sa');
    const card = screen.getByRole('region', { name: 'Yoğun hafta şablonu' });
    expect(within(card).getByRole('listitem', { name: 'Cuma: 3 kişi, 21 sa' })).toHaveTextContent('2 açık');
    expect(within(card).getByText('En yoğun gün Cumartesi: 2 kişi, 22 kişi-saat.')).toBeInTheDocument();
    expect(within(within(card).getByRole('list', { name: 'Yoğun hafta uyarıları' })).getByText(/Ayşe Yılmaz haftada 54 sa/)).toBeInTheDocument();
    const table = within(card).getByRole('table', { name: 'Yoğun hafta kişi başı saat' });
    expect(within(table).getByText('45 sa üstü')).toBeInTheDocument();
    expect(within(table).getByText('Günlük 11 sa üstü')).toBeInTheDocument();
  });

  it('şablon düzenlerken canlı özet ve sınır uyarısı', async () => {
    renderApp('/panel/vardiya-sablonlari', {
      ...signedIn,
      routes: { ...signedInRoutes(ownerAccess()), 'GET /shift-templates': [], [`GET /branches/${BRANCH_ID}/staff`]: [{ membershipId: 'm-1', fullName: 'Ayşe Yılmaz', roleName: 'Personel' }] },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Şablon ekle' }));
    const summary = screen.getByRole('region', { name: 'Taslak özeti' });
    expect(summary).toHaveTextContent('Haftada 8 kişi-saat · 1 satır · 1 kişilik açık vardiya');
    const first = screen.getByRole('group', { name: '1. satır' });
    fireEvent.change(within(first).getByLabelText('Başlangıç'), { target: { value: '06:00' } });
    fireEvent.change(within(first).getByLabelText('Bitiş'), { target: { value: '19:00' } });
    await userEvent.click(within(first).getByLabelText('Kişi'));
    await userEvent.click(await screen.findByRole('option', { name: 'Ayşe Yılmaz' }));
    expect(await screen.findByText('Ayşe Yılmaz bir günde 13 sa çalışıyor; günlük üst sınır 11 sa.')).toBeInTheDocument();
  });
});

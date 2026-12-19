import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { Shift } from '../../../api/types';
import { BRANCH_ID, ownerAccess } from '../../../test/fakeApi';
import { card, detailRoutes, ID, signedIn } from '../../../test/personnelFixtures';
import { renderApp } from '../../../test/render';
import { monthGrid } from './WorkTabs';

/** Bu ayın 10'unda yerel 09:00–17:00 vardiyası (saat dilimi kaymasın diye yerel saatten kurulur). */
function shiftOfThisMonth(): Shift {
  const now = new Date();
  const start = new Date(now.getFullYear(), now.getMonth(), 10, 9, 0);
  const end = new Date(now.getFullYear(), now.getMonth(), 10, 17, 0);
  return {
    id: 'sh1',
    branchId: BRANCH_ID,
    branchName: 'Kadıköy',
    membershipId: ID,
    personName: 'Ali Demir',
    startsAt: start.toISOString(),
    endsAt: end.toISOString(),
    note: null,
  };
}

const check = { ok: true, blocked: false, needsConfirmation: false, issues: [], weekMinutes: 0, alternatives: [] };
const monthKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;

describe('personel kartı vardiya sekmesi (57. aşama)', () => {
  it('yeni mesai için şubeyi sorar, mevcut vardiyayı düzenlemeye açık tutar', async () => {
    const person = card({ branches: [...card().person.branches, { id: 'b2', name: 'Moda', businessName: 'Yılmaz Kafe' }] });
    renderApp(`/panel/kisiler/${ID}?sekme=vardiyalar&gorunum=takvim`, {
      ...signedIn,
      routes: { ...detailRoutes(ownerAccess(), person), 'GET /shifts': [shiftOfThisMonth()] },
    });
    expect(await screen.findByRole('button', { name: 'Yeni mesai' })).toBeDisabled();
    expect(await screen.findByRole('button', { name: /Kadıköy, düzenle/ })).toBeEnabled();
    await userEvent.click(screen.getByRole('combobox', { name: 'Yeni mesainin şubesi' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Moda' }));
    expect(screen.getByRole('button', { name: 'Yeni mesai' })).toBeEnabled();
  });

  it('ay takviminin haftaları pazartesiden başlar ve ayın bütün günlerini kapsar', () => {
    const grid = monthGrid(new Date(2026, 11, 1));
    expect(grid.length % 7).toBe(0);
    expect(grid[0].getDay()).toBe(1);
    expect(grid.some((d) => d.getMonth() === 11 && d.getDate() === 31)).toBe(true);
    expect(grid.some((d) => d.getMonth() === 11 && d.getDate() === 1)).toBe(true);
  });

  it('takvim görünümü adreste durur; vardiya gün hücresinde görünür, "Yeni mesai" kişiye ve şubeye yazar', async () => {
    const shift = shiftOfThisMonth();
    const { api } = renderApp(`/panel/kisiler/${ID}?sekme=vardiyalar`, {
      ...signedIn,
      routes: {
        ...detailRoutes(ownerAccess()),
        'GET /shifts': [shift],
        'POST /shifts/check': check,
        'POST /shifts': { ...shift, id: 'sh2' },
      },
    });
    // Liste görünümü varsayılan; takvime geçince adres değişir.
    expect(await screen.findByRole('table', { name: 'Vardiyalar' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Takvim' }));
    await waitFor(() => expect(screen.getByTestId('location').dataset.search).toContain('gorunum=takvim'));

    const calendar = await screen.findByRole('grid', { name: /vardiya takvimi/ });
    const cell = within(calendar).getByRole('gridcell', { name: /, 1 vardiya$/ });
    expect(within(cell).getByRole('button', { name: /09:00–17:00 Kadıköy, düzenle/ })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Şubelere göre saatler' })).toHaveTextContent('Kadıköy1 vardiya · 8 sa');

    // Var olan vardiyaya tıklanınca düzenleme penceresi açılır.
    await userEvent.click(within(cell).getByRole('button', { name: /düzenle/ }));
    const edit = await screen.findByRole('dialog', { name: 'Vardiyayı düzenle' });
    await userEvent.click(within(edit).getByRole('button', { name: 'Vazgeç' }));

    // Yeni mesai: kişi ve şube karttan gelir.
    await userEvent.click(screen.getByRole('button', { name: 'Yeni mesai' }));
    const dialog = await screen.findByRole('dialog', { name: 'Vardiya ekle' });
    expect(within(dialog).getByLabelText('Kişi')).toHaveTextContent('Ali Demir');
    await userEvent.click(await within(dialog).findByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('POST', '/shifts')).toHaveLength(1));
    const body = api.find('POST', '/shifts')[0].body;
    expect(body).toMatchObject({ membershipId: ID, branchId: BRANCH_ID });
    expect(new Date(body.endsAt).getTime() - new Date(body.startsAt).getTime()).toBe(8 * 3_600_000);
  });

  it('ay oklarla değişir ve sorgu o ayın takvim aralığını ister', async () => {
    const { api } = renderApp(`/panel/kisiler/${ID}?sekme=vardiyalar&gorunum=takvim`, {
      ...signedIn,
      routes: { ...detailRoutes(ownerAccess()), 'GET /shifts': [] },
    });
    await screen.findByRole('grid', { name: /vardiya takvimi/ });
    await userEvent.click(screen.getByRole('button', { name: 'Sonraki ay' }));
    const now = new Date();
    const next = new Date(now.getFullYear(), now.getMonth() + 1, 1);
    await waitFor(() => expect(screen.getByTestId('location').dataset.search).toContain(`ay=${monthKey(next)}`));
    expect(screen.getByRole('button', { name: 'Bu ay' })).toBeInTheDocument();
    await waitFor(() => {
      const calls = api.find('GET', '/shifts');
      const last = calls[calls.length - 1];
      expect(last.query.get('membershipId')).toBe(ID);
      expect(new Date(last.query.get('from')!).getTime()).toBeLessThanOrEqual(next.getTime());
      expect(new Date(last.query.get('to')!).getTime()).toBeGreaterThan(new Date(next.getFullYear(), next.getMonth() + 1, 0).getTime());
    });
  });

  it('mesaisi kapalı kişiye yeni mesai yazılmaz, takvimde ekleme düğmesi çıkmaz', async () => {
    renderApp(`/panel/kisiler/${ID}?sekme=vardiyalar&gorunum=takvim`, {
      ...signedIn,
      routes: { ...detailRoutes(ownerAccess(), card({ shiftEnabled: false })), 'GET /shifts': [shiftOfThisMonth()] },
    });
    expect(await screen.findByText(/Mesaisi kapalı: yeni vardiya yazılamaz/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Yeni mesai' })).not.toBeInTheDocument();
    const calendar = await screen.findByRole('grid', { name: /vardiya takvimi/ });
    expect(within(calendar).queryByRole('button', { name: /mesai ekle/ })).not.toBeInTheDocument();
  });
});

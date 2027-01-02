import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { ACCOUNT_ID, BRANCH_ID, ownerAccess, signedInRoutes, staffAccess } from '../../test/fakeApi';
import { renderApp } from '../../test/render';

const MIN = 60_000;
const at = (min: number) => new Date(Date.now() + min * MIN).toISOString();
const shift = (from: number, to: number) => ({ id: `s${from}`, membershipId: 'm-staff', branchId: BRANCH_ID, branchName: 'Kadıköy', startsAt: at(from), endsAt: at(to) });
const branches = [{ id: BRANCH_ID, name: 'Kadıköy', businessName: 'Yılmaz Kafe', requiresLocation: false, radiusM: null }];

function home(me: object, tasks: unknown[] = [], access = staffAccess()) {
  renderApp('/m', { token: 'tok', accountId: ACCOUNT_ID, routes: {
    ...signedInRoutes(access),
    'GET /attendance/me': { open: null, branches, upcomingShifts: [], recent: [], breakTypes: [], ...me },
    'GET /tasks': tasks,
  } });
}
const card = async () => within(await screen.findByRole('region', { name: 'Bugünüm' }));

describe('personel ana ekranı: bugünüm', () => {
  it('sıradaki vardiyayı ve ne kadar kaldığını yazar', async () => {
    home({ upcomingShifts: [shift(185.5, 600)] });
    const c = await card();
    expect(c.getByRole('heading', { name: 'Sıradaki vardiyanıza 3 sa 5 dk var' })).toBeInTheDocument();
    expect(c.getByText(/Kadıköy/)).toBeInTheDocument();
    expect(c.getByRole('link', { name: 'Giriş yap' })).toHaveAttribute('href', '/m/giris-cikis');
  });

  it('vardiyası başlayıp giriş yapmayana bunu söyler', async () => {
    home({ upcomingShifts: [shift(-20, 400)] });
    expect((await card()).getByRole('heading', { name: 'Vardiyanız başladı, giriş yapmadınız' })).toBeInTheDocument();
  });

  it('çalışıp çıkana "giriş yapmadınız" demez; arada çıkan yeniden girebilir', async () => {
    home({ upcomingShifts: [shift(-300, 15)], recent: [{ id: 'r1', clockInAt: at(-305), clockOutAt: at(-2) }] });
    const c = await card();
    expect(c.getByRole('heading', { name: /^Çıkışınız alındı: / })).toBeInTheDocument();
    expect(c.getByRole('link', { name: 'Yeniden giriş yap' })).toHaveClass('MuiButton-outlined');
  });

  it('önceki vardiyadan kalan çıkış bu vardiyaya sayılmaz', async () => {
    home({ upcomingShifts: [shift(-20, 400)], recent: [{ id: 'r1', clockInAt: at(-600), clockOutAt: at(-120) }] });
    expect((await card()).getByRole('heading', { name: 'Vardiyanız başladı, giriş yapmadınız' })).toBeInTheDocument();
  });

  it('saatlik izindeyken giriş beklemez', async () => {
    home({ upcomingShifts: [shift(-20, 400)], hourlyLeaveUntil: at(60) });
    const c = await card();
    expect(c.getByRole('heading', { name: 'Saatlik izindesiniz' })).toBeInTheDocument();
    expect(c.getByText(/^İzin bitişi/)).toBeInTheDocument();
    expect(c.getByRole('link', { name: 'Giriş yap' })).toHaveClass('MuiButton-outlined');
  });

  it('vardiyası olmayan yöneticide kart görünmez', async () => {
    home({}, [], ownerAccess());
    await screen.findByRole('region', { name: 'Görevlerim' });
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByRole('region', { name: 'Bugünüm' })).toBeNull();
  });

  it('çalışırken giriş saatini, vardiyanın bitişini ve çıkış düğmesini gösterir; moladaysa molayı yazar', async () => {
    home({ open: { id: 'r1', branchId: BRANCH_ID, branchName: 'Kadıköy', clockInAt: at(-60), openBreak: null }, upcomingShifts: [shift(-60, 120.5)] });
    const c = await card();
    expect(c.getByRole('heading', { name: 'Çalışıyorsunuz' })).toBeInTheDocument();
    expect(c.getByText(/Kadıköy · vardiyanızın bitmesine 2 sa/)).toBeInTheDocument();
    expect(c.getByRole('link', { name: 'Mola ya da çıkış' })).toBeInTheDocument();
  });

  it('moladaki kişiye molada olduğunu yazar', async () => {
    home({ open: { id: 'r1', branchId: BRANCH_ID, branchName: 'Kadıköy', clockInAt: at(-60), openBreak: { id: 'b1' } } });
    expect((await card()).getByRole('heading', { name: 'Moladasınız' })).toBeInTheDocument();
  });

  it('vardiyası olmayana da giriş düğmesi kalır', async () => {
    home({});
    const c = await card();
    expect(c.getByRole('heading', { name: 'Önümüzdeki 7 günde vardiyanız yok' })).toBeInTheDocument();
    expect(c.getByRole('link', { name: 'Giriş yap' })).toBeInTheDocument();
  });

  it('görev kutusu açık ve geciken görevi sayar', async () => {
    home({}, [{ id: 't1', status: 'OPEN', dueAt: at(-30) }, { id: 't2', status: 'OPEN', dueAt: null }, { id: 't3', status: 'DONE', dueAt: null, completedAt: at(-90) }]);
    const box = await screen.findByRole('region', { name: 'Görevlerim' });
    expect(await within(box).findByText('2 açık görev · 1 gecikmiş')).toBeInTheDocument();
    expect(within(box).getByText('Gecikti')).toBeInTheDocument();
  });
});

import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { DocumentTracking } from '../../api/types';
import { ownerAccess, signedInRoutes } from '../../test/fakeApi';
import { ID, signedIn, types } from '../../test/personnelFixtures';
import { renderApp } from '../../test/render';

describe('belge takibi', () => {
  const tracking: DocumentTracking = {
    today: '2026-12-09',
    summary: { expired: 1, expiring: 1, missing: 1, valid: 4, people: 6 },
    rows: [
      { membershipId: ID, personName: 'Ali Demir', branches: ['Kadıköy'], typeId: 't-hijyen', typeName: 'Hijyen belgesi', documentId: 'd1', number: 'HB-42', issuedOn: null, expiresOn: '2026-12-01', status: 'EXPIRED', daysLeft: -8, hasFile: true },
      { membershipId: 'm-2', personName: 'Bora Can', branches: ['Kadıköy'], typeId: 't-hijyen', typeName: 'Hijyen belgesi', documentId: null, number: null, issuedOn: null, expiresOn: null, status: 'MISSING', daysLeft: null, hasFile: false, uncoveredShiftOn: '2026-12-11' },
    ],
  };

  it('özet, süzgeç ve kişinin belgelerine bağlantı', async () => {
    const { api } = renderApp('/panel/belgeler', { ...signedIn, routes: { ...signedInRoutes(ownerAccess()), 'GET /personnel/documents/tracking': tracking, 'GET /personnel/document-types': types } });
    expect(await screen.findByRole('heading', { name: 'Belge takibi' })).toBeInTheDocument();
    const table = await screen.findByRole('table', { name: 'Belge takibi' });
    expect(screen.getByRole('region', { name: 'Süresi dolan' })).toHaveTextContent('1');
    expect(screen.getByRole('region', { name: 'Geçerli belge' })).toHaveTextContent('6 kişi');
    expect(within(table).getByRole('link', { name: 'Ali Demir' })).toHaveAttribute('href', `/panel/kisiler/${ID}?sekme=belgeler`);
    expect(within(table).getByText('8 gün önce doldu')).toBeInTheDocument();
    expect(within(table).getByText('Eksik')).toBeInTheDocument();
    expect(within(table).getAllByText(/günü belgesiz çalışacak/)).toHaveLength(1);
    expect(api.find('GET', '/personnel/documents/tracking')[0].query.get('status')).toBe('ATTENTION');

    await userEvent.click(screen.getByLabelText('Durum'));
    await userEvent.click(await screen.findByRole('option', { name: 'Süresi dolanlar' }));
    await waitFor(() => expect(api.find('GET', '/personnel/documents/tracking').some((c) => c.query.get('status') === 'EXPIRED')).toBe(true));
  });

  it('belge türü eklenir; şube kapsamındaki yönetici türleri yalnızca görür', async () => {
    const { api, unmount } = renderApp('/panel/belgeler?sekme=turler', {
      ...signedIn,
      routes: { ...signedInRoutes(ownerAccess()), 'GET /personnel/document-types': types, 'POST /personnel/document-types': { id: 't3' } },
    });
    const table = await screen.findByRole('table', { name: 'Belge türleri' });
    expect(within(table).getByText('Var · 30 gün önce uyarı')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Belge türü ekle' }));
    const dialog = await screen.findByRole('dialog', { name: 'Belge türü ekle' });
    await userEvent.type(within(dialog).getByLabelText('Tür adı'), 'İş güvenliği sertifikası');
    const days = within(dialog).getByLabelText('Bitişten kaç gün önce uyarılsın');
    await userEvent.clear(days);
    await userEvent.type(days, '45');
    await userEvent.click(within(dialog).getByRole('switch', { name: 'İsteğe bağlı' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('POST', '/personnel/document-types')).toHaveLength(1));
    expect(api.find('POST', '/personnel/document-types')[0].body).toEqual({ name: 'İş güvenliği sertifikası', hasExpiry: true, warnDays: 45, required: true });
    unmount();

    const access = ownerAccess();
    access.role.isOwner = false;
    access.permissions.PERSONNEL_MANAGE = 'BRANCH';
    renderApp('/panel/belgeler?sekme=turler', { ...signedIn, routes: { ...signedInRoutes(access), 'GET /personnel/document-types': types } });
    await screen.findByRole('table', { name: 'Belge türleri' });
    expect(screen.queryByRole('button', { name: 'Belge türü ekle' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Ehliyet türünü düzenle' })).not.toBeInTheDocument();
  });

  it('özlük görme izni olmayan belge takibine giremez', async () => {
    const access = ownerAccess();
    access.role.isOwner = false;
    delete access.permissions.PERSONNEL_VIEW;
    delete access.permissions.PERSONNEL_MANAGE;
    delete access.permissions.PERSONNEL_SENSITIVE;
    const { api, unmount } = renderApp('/panel/belgeler', { ...signedIn, routes: signedInRoutes(access) });
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent(/^\/panel$/));
    expect(api.find('GET', '/personnel/documents/tracking')).toHaveLength(0);
    unmount();

    // Menüde de görünmez; izni olan için Kişiler'in hemen altındadır.
    const denied = renderApp('/panel/kisiler', { ...signedIn, routes: { ...signedInRoutes(access), 'GET /members': [] } });
    await userEvent.click(await screen.findByRole('button', { name: 'Menüyü aç' }));
    expect(within(await screen.findByRole('navigation', { name: 'Ana menü' })).queryByText('Belge takibi')).not.toBeInTheDocument();
    denied.unmount();
    renderApp('/panel/kisiler', { ...signedIn, routes: { ...signedInRoutes(ownerAccess()), 'GET /members': [] } });
    await userEvent.click(await screen.findByRole('button', { name: 'Menüyü aç' }));
    expect(within(await screen.findByRole('navigation', { name: 'Ana menü' })).getByRole('link', { name: 'Belge takibi' })).toHaveAttribute('href', '/panel/belgeler');
  });
});

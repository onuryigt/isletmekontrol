/** Üstünlük turu, u-personel: eğitim oturumu takvim dosyası ve ihtiyaçtan doğrudan oturum açma. */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { MySession, NeedList, TrainingNeed } from '../lib/trainingSessions';
import { ACCOUNT_ID, ownerAccess, signedInRoutes, staffAccess } from '../test/fakeApi';
import { renderApp } from '../test/render';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };

const need: TrainingNeed = {
  id: 'n1',
  subject: 'Menü bilgisi',
  reason: 'Şikâyet geldi',
  priority: 'HIGH',
  priorityLabel: 'Yüksek',
  status: 'OPEN',
  statusLabel: 'Açık',
  membershipId: 'm7',
  personName: 'Ece',
  branchId: 'b1',
  branchName: 'Kadıköy',
  requestedByName: 'Ayşe Yılmaz',
  sourceType: null,
  sourceId: null,
  sourceLabel: null,
  courseId: null,
  courseTitle: null,
  sessionId: null,
  sessionTitle: null,
  note: null,
  createdAt: '2027-02-20T00:00:00Z',
  closedAt: null,
  canManage: true,
};
const planned: TrainingNeed = { ...need, id: 'n2', subject: 'Kasa', status: 'PLANNED', statusLabel: 'Planlandı', sessionId: 's1', sessionTitle: 'Kasa eğitimi' };
const needs: NeedList = { canManage: true, items: [need, planned], summary: [] };
const options = { accountScope: true, businesses: [], branches: [{ id: 'b1', name: 'Kadıköy', businessId: 'bz', businessName: 'Kafe' }], roles: [], people: [] };

describe('ihtiyaçtan oturum açma', () => {
  it('yalnız açık ve oturumsuz ihtiyaçta kısayol var; oturum ihtiyaca bağlı açılır', async () => {
    const { api } = renderApp('/panel/egitim?sekme=ihtiyaclar', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /training-needs': needs,
        'GET /training/options': options,
        'GET /training/courses': [],
        'GET /training-sessions': { canManage: true, items: [] },
        'POST /training-sessions': { id: 's9' },
      },
    });
    const table = await screen.findByRole('table', { name: 'Eğitim ihtiyaçları' });
    expect(within(table).getAllByRole('button', { name: /için oturum aç$/ })).toHaveLength(1);
    await userEvent.click(within(table).getByRole('button', { name: 'Menü bilgisi için oturum aç' }));
    const dialog = await screen.findByRole('dialog', { name: 'Yeni oturum' });
    expect(dialog).toHaveTextContent('Ece davet edilir');
    expect(within(dialog).getByLabelText('Oturum adı')).toHaveValue('Menü bilgisi');
    await userEvent.type(within(dialog).getByLabelText(/^Yer/), 'Salon');
    await userEvent.type(within(dialog).getByLabelText(/^Eğitmen/), 'Müdür');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Oturumu aç' }));
    await waitFor(() => expect(api.find('POST', '/training-sessions')).toHaveLength(1));
    expect(api.find('POST', '/training-sessions')[0].body).toMatchObject({ title: 'Menü bilgisi', branchId: 'b1', needId: 'n1', location: 'Salon' });
  });
});

describe('takvim dosyası', () => {
  const mine: MySession = {
    id: 's1',
    title: 'Yangın tatbikatı',
    description: null,
    courseId: null,
    courseTitle: null,
    branchName: null,
    location: 'Depo önü',
    trainerName: 'İtfaiye Ali',
    startsAt: '2099-03-01T07:00:00Z',
    endsAt: '2099-03-01T09:00:00Z',
    status: 'PLANNED',
    cancelReason: null,
    capacity: null,
    seatsLeft: null,
    rsvp: 'ACCEPTED',
    rsvpLabel: 'Katılacak',
    waitlistPosition: null,
    checkedInAt: null,
    completedAt: null,
    certificateId: null,
    rating: null,
    feedback: null,
    canRespond: true,
    canCheckIn: true,
    canRate: false,
  };

  it('personel oturumu telefon takvimine ekler; reddettiği oturumda düğme yok', async () => {
    const { api } = renderApp('/m/egitim', {
      ...signedIn,
      routes: {
        ...signedInRoutes(staffAccess()),
        'GET /training/my': { courses: [], certificates: [] },
        'GET /training-sessions/my': { items: [mine, { ...mine, id: 's2', title: 'Reddedilen', rsvp: 'DECLINED', rsvpLabel: 'Katılmayacak' }] },
        'GET /training-needs/my': { items: [] },
        'GET /training-sessions/my/s1/ics': 'BEGIN:VCALENDAR',
      },
    });
    const card = await screen.findByLabelText('Yangın tatbikatı');
    await userEvent.click(within(card).getByRole('button', { name: 'Yangın tatbikatı oturumunu takvime ekle' }));
    await waitFor(() => expect(api.find('GET', '/training-sessions/my/s1/ics')).toHaveLength(1));
    expect(within(screen.getByLabelText('Reddedilen')).queryByRole('button', { name: /takvime ekle/ })).toBeNull();
  });
});

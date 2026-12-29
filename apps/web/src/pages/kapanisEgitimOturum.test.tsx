/**
 * Kapanış turu (k-egitim): eğitim oturumu, eğitim ihtiyacı ve prim paylaşımı
 * kaydının defterde kilitli görünmesi.
 */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { StaffEntry, StaffList } from '../lib/staffPayments';
import type { MySession, NeedList, SessionDetail, SessionRow, TrainingNeed } from '../lib/trainingSessions';
import { ACCOUNT_ID, type FakeRequest, ownerAccess, reply, signedInRoutes, staffAccess } from '../test/fakeApi';
import { renderApp } from '../test/render';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };

const session: SessionRow = {
  id: 's1',
  title: 'Yangın tatbikatı',
  description: null,
  courseId: null,
  courseTitle: null,
  branchId: null,
  branchName: 'Kadıköy',
  location: 'Depo önü',
  trainerName: 'İtfaiye Ali',
  trainerMembershipId: null,
  startsAt: '2027-03-01T07:00:00Z',
  endsAt: '2027-03-01T09:00:00Z',
  capacity: 2,
  waitlist: true,
  certificate: true,
  status: 'PLANNED',
  closedAt: null,
  cancelledAt: null,
  cancelReason: null,
  counts: { invited: 4, accepted: 2, declined: 1, waitlist: 1, pending: 0, attended: 1 },
  full: true,
  canManage: true,
};

const detail: SessionDetail = {
  ...session,
  checkInCode: 'AB3K9X',
  checkInOpen: true,
  attendees: [
    { membershipId: 'm1', personName: 'Ayşe', rsvp: 'ACCEPTED', rsvpLabel: 'Katılacak', respondedAt: null, declineReason: null, waitlistedAt: null, checkedInAt: '2027-03-01T07:05:00Z', checkInMethod: 'CODE', completedAt: null, certificateId: null },
    { membershipId: 'm2', personName: 'Burak', rsvp: 'ACCEPTED', rsvpLabel: 'Katılacak', respondedAt: null, declineReason: null, waitlistedAt: null, checkedInAt: null, checkInMethod: null, completedAt: null, certificateId: null },
    { membershipId: 'm3', personName: 'Cem', rsvp: 'WAITLIST', rsvpLabel: 'Bekleme listesinde', respondedAt: null, declineReason: null, waitlistedAt: '2027-02-20T00:00:00Z', checkedInAt: null, checkInMethod: null, completedAt: null, certificateId: null },
  ],
  feedback: { count: 0, average: null, counts: [0, 0, 0, 0, 0], comments: [] },
  needs: [],
};

const need: TrainingNeed = {
  id: 'n1',
  subject: 'Menü bilgisi',
  reason: 'Şikâyet geldi',
  priority: 'HIGH',
  priorityLabel: 'Yüksek',
  status: 'OPEN',
  statusLabel: 'Açık',
  membershipId: null,
  personName: null,
  branchId: 'b1',
  branchName: 'Kadıköy',
  requestedByName: 'Ayşe Yılmaz',
  sourceType: 'COMPLAINT',
  sourceId: 'cmp1',
  sourceLabel: 'Şikâyet #1: Garson menüyü bilmiyordu',
  courseId: null,
  courseTitle: null,
  sessionId: null,
  sessionTitle: null,
  note: null,
  createdAt: '2027-02-20T00:00:00Z',
  closedAt: null,
  canManage: true,
};

const needs: NeedList = {
  canManage: true,
  items: [need],
  summary: [{ branchId: 'b1', branchName: 'Kadıköy', open: 1, planned: 0, done: 2, rejected: 0, highOpen: 1, topSubjects: [{ subject: 'menü bilgisi', count: 1 }] }],
};

const options = { accountScope: true, businesses: [], branches: [], roles: [], people: [{ id: 'm4', name: 'Deniz', roleName: 'Personel' }] };

describe('Eğitim oturumları (yönetici)', () => {
  it('oturum adı, eğitmen, yer ve kursla aranır', async () => {
    const user = userEvent.setup();
    renderApp('/panel/egitim?sekme=oturumlar', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        // Aramayı bilmeyen eski sunucu: eldeki liste süzülür.
        'GET /training-sessions': (r: FakeRequest) => (r.query.get('q') ? reply(400, { message: ['property q should not exist'] }) : { canManage: true, items: [{ ...session, title: 'Hijyen günü', trainerName: 'Işık Demir', location: 'Depo' }, { ...session, id: 's2', title: 'Kahve sunumu', trainerName: 'Ece Kaya', location: 'Salon' }] }),
        'GET /training/options': options,
        'GET /training/courses': [],
      },
    });
    const search = await screen.findByRole('searchbox', { name: 'Oturum ara' });
    const table = await screen.findByRole('table', { name: 'Oturumlar' });
    await user.type(search, 'depo isik');
    expect(within(table).getByText('Hijyen günü')).toBeInTheDocument();
    expect(within(table).queryByText('Kahve sunumu')).toBeNull();
    await user.clear(search);
    await user.type(search, 'olmayan');
    expect(await screen.findByText('Aramaya uyan oturum yok')).toBeInTheDocument();
    expect(screen.queryByText('Henüz oturum yok')).toBeNull();
  });

  it('katılımcı adı sunucuda aranır; eski sunucuda eldeki liste süzülür', async () => {
    const user = userEvent.setup();
    let old = false;
    const all = [{ ...session, title: 'Hijyen günü' }, { ...session, id: 's2', title: 'Kahve sunumu', trainerName: 'Ece Kaya', location: 'Salon' }];
    const { api } = renderApp('/panel/egitim?sekme=oturumlar', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /training-sessions': (r: FakeRequest) => (!r.query.get('q') ? { canManage: true, items: all } : old ? reply(400, { message: ['property q should not exist'] }) : { canManage: true, items: [all[1]] }),
        'GET /training/options': options,
        'GET /training/courses': [],
      },
    });
    const search = await screen.findByRole('searchbox', { name: 'Oturum ara' });
    await screen.findByText('Hijyen günü');
    await user.type(search, 'deniz');
    expect(await screen.findByText('Kahve sunumu')).toBeInTheDocument();
    expect(screen.queryByText('Hijyen günü')).toBeNull();
    expect(api.find('GET', '/training-sessions').filter((c) => c.query.get('q')).map((c) => c.query.get('q'))).toEqual(['deniz']);
    old = true;
    await user.clear(search);
    await user.type(search, 'hijyen');
    await waitFor(() => expect(api.find('GET', '/training-sessions').at(-1)?.query.get('q')).toBe('hijyen'));
    expect(await screen.findByText('Hijyen günü')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('oturum listesi ve ayrıntı: yoklama kodu, panelden yoklama, bitirme', async () => {
    const { api } = renderApp('/panel/egitim?sekme=oturumlar', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /training-sessions': { canManage: true, items: [session] },
        'GET /training-sessions/s1': detail,
        'GET /training/options': options,
        'GET /training/courses': [],
        'POST /training-sessions/s1/check-in': { ok: true },
        'POST /training-sessions/s1/close': { attended: 1, certificates: 1, needsMet: 0 },
      },
    });
    const table = await screen.findByRole('table', { name: 'Oturumlar' });
    expect(within(table).getByText('Yangın tatbikatı')).toBeInTheDocument();
    expect(within(table).getByText('2/2')).toBeInTheDocument();
    await userEvent.click(within(table).getByText('Yangın tatbikatı'));
    const dialog = await screen.findByRole('dialog', { name: 'Yangın tatbikatı' });
    expect(within(dialog).getByText('AB3K9X')).toBeInTheDocument();
    expect(within(dialog).getByText('Bekleme listesinde')).toBeInTheDocument();
    const att = within(dialog).getByRole('table', { name: 'Davetliler' });
    const burak = within(att).getByText('Burak').closest('tr')!;
    await userEvent.click(within(burak as HTMLElement).getByRole('button', { name: 'Geldi' }));
    await waitFor(() => expect(api.find('POST', '/training-sessions/s1/check-in')).toHaveLength(1));
    expect(api.find('POST', '/training-sessions/s1/check-in')[0].body).toEqual({ membershipId: 'm2', present: true });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Oturumu bitir' }));
    const confirm = await screen.findByRole('dialog', { name: 'Oturum bitirilsin mi?' });
    expect(confirm).toHaveTextContent('Yoklamadaki 1 kişi eğitimi tamamlamış sayılır ve sertifika alır');
    await userEvent.click(within(confirm).getByRole('button', { name: 'Bitir' }));
    await waitFor(() => expect(api.find('POST', '/training-sessions/s1/close')).toHaveLength(1));
  });

  it('katılmadı işareti ve puan; eski sunucuda ikisi de görünmez', async () => {
    const yeni = { ...detail, counts: { ...detail.counts, absent: 0 }, attendees: detail.attendees.map((a) => ({ ...a, attendance: a.checkedInAt ? ('PRESENT' as const) : null, score: null })) };
    const base = {
      ...signedInRoutes(ownerAccess()),
      'GET /training-sessions': { canManage: true, items: [session] },
      'GET /training-sessions/s1': yeni,
      'GET /training/options': options,
      'GET /training/courses': [],
      'POST /training-sessions/s1/check-in': { ok: true },
      'PUT /training-sessions/s1/attendees/m1/score': { ok: true, score: 85 },
    };
    const { api, unmount } = renderApp('/panel/egitim?sekme=oturumlar&oturum=s1', { ...signedIn, routes: base });
    const satir = async (ad: string) => within((await screen.findByRole('table', { name: 'Davetliler' })).querySelector('tbody')!).getByText(ad).closest('tr') as HTMLElement;
    // Bekleme listesindeki kişiye "katılmadı" yazılmaz; puan yalnız yoklamada olana verilir.
    expect(within(await satir('Cem')).queryByRole('button', { name: 'Katılmadı' })).not.toBeInTheDocument();
    expect(within(await satir('Burak')).queryByRole('button', { name: 'Puan ver' })).not.toBeInTheDocument();
    await userEvent.click(within(await satir('Burak')).getByRole('button', { name: 'Katılmadı' }));
    await waitFor(() => expect(api.find('POST', '/training-sessions/s1/check-in')[0]?.body).toEqual({ membershipId: 'm2', present: false, absent: true }));
    await userEvent.click(within(await satir('Ayşe')).getByRole('button', { name: 'Puan ver' }));
    const kutu = await screen.findByRole('dialog', { name: 'Ayşe: puan' });
    await userEvent.type(within(kutu).getByLabelText('Puan (0-100)'), '101');
    expect(within(kutu).getByRole('button', { name: 'Kaydet' })).toBeDisabled();
    await userEvent.clear(within(kutu).getByLabelText('Puan (0-100)'));
    await userEvent.type(within(kutu).getByLabelText('Puan (0-100)'), '85');
    await userEvent.click(within(kutu).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PUT', '/training-sessions/s1/attendees/m1/score')[0]?.body).toEqual({ score: 85 }));
    unmount();
    renderApp('/panel/egitim?sekme=oturumlar&oturum=s1', { ...signedIn, routes: { ...base, 'GET /training-sessions/s1': detail } });
    await satir('Burak');
    expect(screen.queryByRole('button', { name: 'Katılmadı' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Puan ver' })).not.toBeInTheDocument();
  });

  it('yeni oturum: kontenjan ve davetliler gider', async () => {
    const { api } = renderApp('/panel/egitim?sekme=oturumlar', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /training-sessions': { canManage: true, items: [] },
        'GET /training/options': options,
        'GET /training/courses': [],
        'POST /training-sessions': { id: 's9' },
      },
    });
    await screen.findByText('Henüz oturum yok');
    await userEvent.click(screen.getByRole('button', { name: 'Yeni oturum' }));
    const dialog = await screen.findByRole('dialog', { name: 'Yeni oturum' });
    await userEvent.type(within(dialog).getByLabelText('Oturum adı'), 'Kasa eğitimi');
    await userEvent.type(within(dialog).getByLabelText(/^Yer/), 'Kasa');
    await userEvent.type(within(dialog).getByLabelText(/^Eğitmen/), 'Müdür');
    await userEvent.type(within(dialog).getByRole('spinbutton', { name: /Kontenjan/ }), '8');
    await userEvent.click(within(dialog).getByLabelText('Davet edilecekler'));
    await userEvent.click(await screen.findByRole('option', { name: /Deniz/ }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Oturumu aç' }));
    await waitFor(() => expect(api.find('POST', '/training-sessions')).toHaveLength(1));
    expect(api.find('POST', '/training-sessions')[0].body).toMatchObject({ title: 'Kasa eğitimi', location: 'Kasa', trainerName: 'Müdür', capacity: 8, waitlist: true, membershipIds: ['m4'] });
  });
});

describe('Eğitim ihtiyaçları (yönetici)', () => {
  it('şube özeti ve kaynaklı ihtiyaç; oturuma bağlanır', async () => {
    const { api } = renderApp('/panel/egitim?sekme=ihtiyaclar', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /training-needs': needs,
        'GET /training/options': options,
        'GET /training/courses': [],
        'GET /training-sessions': { canManage: true, items: [session] },
        'PUT /training-needs/n1': { ok: true },
      },
    });
    const table = await screen.findByRole('table', { name: 'Eğitim ihtiyaçları' });
    expect(within(table).getByText('Şikâyet #1: Garson menüyü bilmiyordu')).toBeInTheDocument();
    expect(screen.getByText('1 yüksek')).toBeInTheDocument();
    expect(screen.getByText(/En çok: menü bilgisi \(1\)/)).toBeInTheDocument();
    await userEvent.click(within(table).getByText('Menü bilgisi'));
    const dialog = await screen.findByRole('dialog', { name: 'Eğitim ihtiyacı' });
    await userEvent.click(within(dialog).getByRole('combobox', { name: 'Oturum' }));
    await userEvent.click(await screen.findByRole('option', { name: /Yangın tatbikatı/ }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PUT', '/training-needs/n1')).toHaveLength(1));
    expect(api.find('PUT', '/training-needs/n1')[0].body).toMatchObject({ sessionId: 's1', courseId: null });
  });

  it('menüde oturum ve ihtiyaç satırları var', async () => {
    renderApp('/panel/egitim', { ...signedIn, routes: { ...signedInRoutes(ownerAccess()), 'GET /training/courses': [] } });
    await userEvent.click(await screen.findByRole('button', { name: 'Menüyü aç' }));
    const nav = await screen.findByRole('navigation', { name: 'Ana menü' });
    expect(within(nav).getByText('Eğitim oturumları')).toBeInTheDocument();
    expect(within(nav).getByText('Eğitim ihtiyaçları')).toBeInTheDocument();
  });
});

describe('Eğitimlerim: oturum ve ihtiyaç (personel)', () => {
  const mine: MySession = {
    id: 's1',
    title: 'Yangın tatbikatı',
    description: null,
    courseId: null,
    courseTitle: null,
    branchName: null,
    location: 'Depo önü',
    trainerName: 'İtfaiye Ali',
    startsAt: '2027-03-01T07:00:00Z',
    endsAt: '2027-03-01T09:00:00Z',
    status: 'PLANNED',
    cancelReason: null,
    capacity: 2,
    seatsLeft: 1,
    rsvp: 'INVITED',
    rsvpLabel: 'Yanıt bekleniyor',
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

  it('davete yanıt, kodla yoklama ve ihtiyaç bildirimi', async () => {
    const { api } = renderApp('/m/egitim', {
      ...signedIn,
      routes: {
        ...signedInRoutes(staffAccess()),
        'GET /training/my': { courses: [], certificates: [] },
        'GET /training-sessions/my': { items: [mine] },
        'GET /training-needs/my': { items: [] },
        'POST /training-sessions/s1/respond': { rsvp: 'ACCEPTED' },
        'POST /training-sessions/my/s1/respond': { rsvp: 'ACCEPTED' },
        'POST /training-sessions/my/check-in': { sessionId: 's1', title: 'Yangın tatbikatı', already: false },
        'POST /training-needs/my': { id: 'n2' },
      },
    });
    const card = await screen.findByLabelText('Yangın tatbikatı');
    expect(card).toHaveTextContent('1 yer kaldı');
    await userEvent.click(within(card).getByRole('button', { name: 'Katılacağım' }));
    await waitFor(() => expect(api.find('POST', '/training-sessions/my/s1/respond')).toHaveLength(1));
    expect(api.find('POST', '/training-sessions/my/s1/respond')[0].body).toEqual({ answer: 'ACCEPT' });

    await userEvent.type(screen.getByLabelText('Eğitmenin verdiği kod'), 'ab3k9x');
    await userEvent.click(screen.getByRole('button', { name: 'Yoklamaya yaz' }));
    expect(await screen.findByText('Yangın tatbikatı: yoklamaya yazıldınız.')).toBeInTheDocument();
    expect(api.find('POST', '/training-sessions/my/check-in')[0].body).toEqual({ code: 'AB3K9X' });

    await userEvent.click(within(screen.getByRole('region', { name: 'Eğitim ihtiyacım' })).getByRole('button', { name: 'Bildir' }));
    const dialog = await screen.findByRole('dialog', { name: 'Eğitim ihtiyacı bildir' });
    await userEvent.type(within(dialog).getByLabelText(/Konu/), 'Kahve makinesi');
    await userEvent.type(within(dialog).getByLabelText(/Neden gerekli/), 'Yeni makineyi bilmiyorum');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Bildir' }));
    await waitFor(() => expect(api.find('POST', '/training-needs/my')).toHaveLength(1));
    expect(api.find('POST', '/training-needs/my')[0].body).toEqual({ subject: 'Kahve makinesi', reason: 'Yeni makineyi bilmiyorum', priority: 'MEDIUM' });
  });
});

describe('personel ödemeleri: prim paylaşımı kaydı', () => {
  it('"Prim paylaşımı" etiketiyle görünür, düzenleme yerine açıklama gösterilir', async () => {
    const e: StaffEntry = {
      id: 'e-7',
      membershipId: 'm1',
      personName: 'Ali Kaya',
      kind: 'ACCRUAL',
      category: 'BONUS',
      amount: 60_000,
      entryDate: '2026-11-30',
      periodStart: null,
      periodEnd: null,
      method: null,
      bankName: null,
      description: 'Kasım bahşişi',
      source: 'BONUS_SHARE',
      locked: true,
      createdByName: 'Ayşe Yılmaz',
      createdAt: '2026-11-30T09:00:00Z',
      updatedByName: null,
      updatedAt: '2026-11-30T09:00:00Z',
      deletedAt: null,
      deletedByName: null,
      documents: [],
      canManage: false,
    };
    const list: StaffList = {
      items: [e],
      truncated: false,
      totals: { accrued: 60_000, paid: 0, balance: 60_000, count: 1 },
      byCategory: [{ category: 'BONUS', accrued: 60_000, paid: 0 }],
      people: [{ membershipId: 'm1', personName: 'Ali Kaya', left: false }],
      canManage: true,
    };
    renderApp('/panel/personel-odemeleri', { ...signedIn, routes: { ...signedInRoutes(ownerAccess()), 'GET /staff-payments': list } });
    const table = await screen.findByRole('table', { name: 'Personel ödemeleri' });
    expect(within(table).getByText(/Prim paylaşımı/)).toBeInTheDocument();
    expect(within(table).queryByRole('button', { name: /düzenle/ })).toBeNull();
    await userEvent.click(within(table).getByRole('button', { name: /aç$/ }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Bu kayıt prim paylaşımından aktarıldı; defterde değiştirilemez.');
    expect(within(dialog).getByRole('link', { name: 'prim paylaşımında' })).toHaveAttribute('href', '/panel/prim-paylasimi');
  });
});

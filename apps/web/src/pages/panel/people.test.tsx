import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { Member, MemberOverviewRow, MemberProfile, ProfileDay } from '../../api/types';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, ownerAccess, signedInRoutes, STAFF_ROLE } from '../../test/fakeApi';
import { card, overview as weekOverview } from '../../test/personnelFixtures';
import { renderApp } from '../../test/render';
import { filterMembers, monthLine } from './PeoplePage';
import { shiftMonth, tenureText } from './PersonProfilePage';
import { hoursText } from './personShared';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const OTHER_BRANCH = '66666666-6666-4666-8666-666666666666';

const member = (id: string, fullName: string, over: Partial<Member> = {}): Member => ({
  id,
  status: 'ACTIVE',
  user: { id: `u-${id}`, email: `${id}@ornek.com`, fullName, phone: null },
  role: { id: STAFF_ROLE, name: 'Personel', isOwner: false },
  units: [{ businessId: null, branchId: BRANCH_ID }],
  ...over,
});

const members: Member[] = [
  member('m-1', 'Ayşe Yılmaz'),
  member('m-2', 'Can Demir', { units: [{ businessId: null, branchId: OTHER_BRANCH }] }),
  member('m-3', 'Deniz Kaya', { status: 'DISABLED' }),
];

const row = (id: string, over: Partial<MemberOverviewRow> = {}): MemberOverviewRow => ({
  membershipId: id,
  now: { state: 'OFF', since: null, branchName: null, leaveType: null },
  workedMinutes: 0,
  plannedMinutes: 0,
  late: 0,
  absent: 0,
  ...over,
});

const overview = {
  month: '2026-12',
  people: [
    row('m-1', { now: { state: 'WORKING', since: '2026-12-13T06:02:00Z', branchName: 'Kadıköy', leaveType: null }, workedMinutes: 6720, plannedMinutes: 7200, late: 2, absent: 1 }),
    row('m-2', { now: { state: 'ON_LEAVE', since: null, branchName: null, leaveType: 'ANNUAL' } }),
    row('m-3'),
  ],
};

function days(month: string): ProfileDay[] {
  const n = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).getUTCDate();
  return Array.from({ length: n }, (_, i) => ({
    date: `${month}-${String(i + 1).padStart(2, '0')}`,
    workedMinutes: 0,
    plannedMinutes: 0,
    status: 'NONE' as const,
    lateMinutes: 0,
    earlyLeaveMinutes: 0,
    leaveType: null,
    missingClockOut: false,
  }));
}

function profile(over: Partial<MemberProfile> = {}): MemberProfile {
  const month = '2026-11';
  const d = days(month);
  d[9] = { ...d[9], status: 'LATE', workedMinutes: 460, plannedMinutes: 480, lateMinutes: 20 };
  d[10] = { ...d[10], status: 'ABSENT', plannedMinutes: 480 };
  d[11] = { ...d[11], status: 'ON_TIME', workedMinutes: 482, plannedMinutes: 480 };
  d[12] = { ...d[12], status: 'LEAVE', plannedMinutes: 480, leaveType: 'ANNUAL' };
  return {
    month,
    today: '2026-12-13',
    timeZone: 'Europe/Istanbul',
    person: {
      id: 'm-1',
      fullName: 'Ayşe Yılmaz',
      email: 'ayse@ornek.com',
      phone: '+905551112233',
      status: 'ACTIVE',
      role: { id: STAFF_ROLE, name: 'Personel', isOwner: false },
      units: [{ businessId: BUSINESS_ID, branchId: BRANCH_ID, label: 'Kıyı Kahve · Kadıköy' }],
      allBranches: false,
      memberSince: '2026-03-02T10:00:00Z',
      self: false,
    },
    visible: { attendance: true, shifts: true, leaves: true, pay: true, sales: true, tasks: true },
    now: { state: 'WORKING', since: '2026-12-13T06:02:00Z', branchName: 'Kadıköy', leaveType: null },
    attendance: {
      workedMinutes: 942,
      plannedMinutes: 1920,
      workedDays: 2,
      breakMinutes: 30,
      missingClockOut: 0,
      shifts: { total: 4, onTime: 1, late: 1, absent: 1, onLeave: 1, pending: 0, earlyLeave: 0, lateMinutes: 20, earlyLeaveMinutes: 0 },
      punctualityPct: 33.3,
      averageLateMinutes: 20,
      days: d,
      trend: ['2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11'].map((m, i) => ({ month: m, workedMinutes: 600 * i, plannedMinutes: 700 * i })),
    },
    recent: [
      { id: 'r1', branchId: BRANCH_ID, branchName: 'Kadıköy', clockInAt: '2026-12-13T06:02:00Z', clockOutAt: null, netMinutes: 60, breakMinutes: 0, missingClockOut: false, method: 'APP', manual: false },
      { id: 'r2', branchId: BRANCH_ID, branchName: 'Kadıköy', clockInAt: '2026-12-12T06:00:00Z', clockOutAt: '2026-12-12T14:00:00Z', netMinutes: 450, breakMinutes: 30, missingClockOut: false, method: 'QR', manual: true },
    ],
    upcoming: [{ id: 's1', branchId: BRANCH_ID, branchName: 'Kadıköy', startsAt: '2026-12-14T06:00:00Z', endsAt: '2026-12-14T14:00:00Z', note: 'Kasa' }],
    leaves: {
      year: 2026,
      usedByType: [{ type: 'ANNUAL', days: 6 }, { type: 'SICK', days: 2 }],
      usedDays: 8,
      pending: [{ id: 'l1', type: 'EXCUSE', status: 'PENDING', startDate: '2027-01-02', endDate: '2027-01-03', days: 2, note: null, createdAt: '2026-12-10T10:00:00Z' }],
      upcoming: [],
      history: [{ id: 'l1', type: 'EXCUSE', status: 'PENDING', startDate: '2027-01-02', endDate: '2027-01-03', days: 2, note: null, createdAt: '2026-12-10T10:00:00Z' }],
    },
    pay: { current: { payType: 'HOURLY', amount: 10000, monthlyHours: 225, effectiveFrom: '2026-01-01' }, upcoming: null, monthCost: 157000, plannedCost: 320000, missingRate: false },
    sales: {
      net: 30000,
      receipts: 2,
      averageReceipt: 15000,
      rank: 2,
      teamSize: 4,
      teamAverageNet: 40000,
      days: days('2026-11').map((x, i) => ({ date: x.date, net: i === 9 ? 30000 : 0 })),
      topProducts: [{ name: 'Latte', quantity: 2, revenue: 20000 }],
    },
    tasks: { doneThisMonth: 5, open: 2, overdue: 1 },
    ...over,
  };
}

/** Kartın kabuğu (künye ve sekmeler) personel dosyası ucundan gelir (39. aşama); ay görünümü `/members/:id/profile`. */
const cardRoutes = {
  'GET /personnel/people/m-1': card({
    id: 'm-1',
    user: { id: 'u-m-1', fullName: 'Ayşe Yılmaz', email: 'ayse@ornek.com', phone: '+905551112233' },
    joinedAt: '2026-03-02T10:00:00Z',
    hiredOn: null,
    seniority: null,
    documents: { total: 0, expired: 0, expiring: 0, missing: 0 },
  }),
  'GET /personnel/people/m-1/overview': weekOverview,
};

describe('kişiler listesi', () => {
  const routes = () => ({
    ...signedInRoutes(ownerAccess()),
    'GET /members': members,
    'GET /members/overview': overview,
    'GET /branches': [
      { id: BRANCH_ID, businessId: BUSINESS_ID, name: 'Kadıköy', address: null, latitude: null, longitude: null, geofenceRadiusM: 100, timezone: null, createdAt: '2026-12-01T00:00:00Z' },
      { id: OTHER_BRANCH, businessId: BUSINESS_ID, name: 'Moda', address: null, latitude: null, longitude: null, geofenceRadiusM: 100, timezone: null, createdAt: '2026-12-01T00:00:00Z' },
    ],
  });

  async function inviteConflict(code: string) {
    let sent = false;
    const email = 'davet@ornek.com';
    const { api } = renderApp('/panel/kisiler', { ...signedIn, routes: {
      ...routes(),
      'GET /roles': [{ id: STAFF_ROLE, name: 'Personel', templateKey: 'STAFF', isOwner: false, permissions: [] }],
      'GET /invitations': () => sent ? [{
        id: 'inv-1', email, roleId: STAFF_ROLE, units: [], createdAt: '2026-12-01T00:00:00Z', expiresAt: '2026-12-08T00:00:00Z',
      }] : [],
      'POST /invitations': () => {
        sent = true;
        return { status: 409, body: { code, message: 'Davet kaydedilemedi.' } };
      },
    } });
    await screen.findByRole('list', { name: 'Ekip' });
    await userEvent.click(screen.getByRole('button', { name: 'Kişi davet et' }));
    const form = within(await screen.findByRole('dialog'));
    const field = form.getByRole('textbox', { name: 'E-posta' });
    await userEvent.type(field, email);
    const create = form.getByRole('button', { name: 'Davet oluştur' });
    await userEvent.click(create);
    await form.findByText('Davet kaydedilemedi.');
    return { api, form, field, create, email };
  }

  it('ikinci daveti engeller ve yenilenen bekleyen davetler listesini açar', async () => {
    const { api, form, field, create, email } = await inviteConflict('INVITATION_PENDING');
    expect(create).toBeDisabled();
    await userEvent.type(field, '{Enter}');
    await userEvent.click(await form.findByRole('button', { name: 'Bekleyen davetler (1)' }));
    expect(await screen.findByRole('button', { name: email + ' davetini yeniden gönder' })).toBeInTheDocument();
    expect(api.find('POST', '/invitations')).toHaveLength(1);
  });

  it('bekleyen davet uyarısı yeni adresin gönderilmesini engellemez', async () => {
    const { field, create } = await inviteConflict('INVITATION_PENDING');
    await userEvent.clear(field);
    await userEvent.type(field, 'baska@ornek.com');
    expect(create).toBeEnabled();
  });

  it('başka bir çakışmayı bekleyen davet saymaz', async () => {
    const { form, create } = await inviteConflict('BRANCH_LIMIT');
    expect(form.queryByRole('button', { name: /Bekleyen davetler/ })).not.toBeInTheDocument();
    expect(create).toBeEnabled();
  });

  it('her kişinin şu anki durumunu ve ayın saatlerini gösterir', async () => {
    renderApp('/panel/kisiler', { ...signedIn, routes: routes() });
    const list = await screen.findByRole('list', { name: 'Ekip' });
    const ayse = within(list).getByRole('button', { name: /Ayşe Yılmaz kartını aç/ });
    expect(within(ayse).getByText(/İşte · Kadıköy · giriş/)).toBeInTheDocument();
    expect(ayse).toHaveTextContent('Bu ay 112 sa / 120 sa planlı · 2 geç · 1 gelmedi');
    expect(within(list).getByText('Yıllık izin')).toBeInTheDocument();
  });

  it('arama, durum ve şube süzgeci', async () => {
    renderApp('/panel/kisiler', { ...signedIn, routes: routes() });
    await screen.findByRole('list', { name: 'Ekip' });
    await userEvent.click(screen.getByRole('button', { name: 'Şu an işte 1' }));
    let list = screen.getByRole('list', { name: 'Ekip' });
    expect(within(list).getAllByRole('button', { name: /kartını aç/ })).toHaveLength(1);
    await userEvent.click(screen.getByRole('button', { name: 'Şu an işte 1' }));

    await userEvent.type(screen.getByLabelText('Ara'), 'can');
    list = screen.getByRole('list', { name: 'Ekip' });
    expect(within(list).getByText('Can Demir')).toBeInTheDocument();
    expect(within(list).queryByText('Ayşe Yılmaz')).not.toBeInTheDocument();
    await userEvent.clear(screen.getByLabelText('Ara'));
    await userEvent.type(screen.getByLabelText('Ara'), 'zzz');
    expect(screen.getByText('Bu süzgece uyan kişi yok')).toBeInTheDocument();
  });

  it('satıra basınca personel kartı açılır', async () => {
    renderApp('/panel/kisiler', { ...signedIn, routes: { ...routes(), ...cardRoutes, 'GET /members/m-1/profile': profile() } });
    await userEvent.click(await screen.findByRole('button', { name: /Ayşe Yılmaz kartını aç/ }));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/panel/kisiler/m-1'));
    expect(await screen.findByRole('heading', { name: 'Ayşe Yılmaz', level: 1 })).toBeInTheDocument();
  });

  it('mesai özeti alınamazsa liste yine görünür', async () => {
    const r: Record<string, unknown> = routes();
    delete r['GET /members/overview'];
    renderApp('/panel/kisiler', { ...signedIn, routes: r as ReturnType<typeof routes> });
    const list = await screen.findByRole('list', { name: 'Ekip' });
    expect(within(list).getAllByRole('button', { name: /kartını aç/ })).toHaveLength(3);
    expect(screen.queryByRole('button', { name: /Şu an işte/ })).not.toBeInTheDocument();
  });
});

describe('personel kartı', () => {
  const routes = (p: MemberProfile | ((req: { query: URLSearchParams }) => MemberProfile) = profile()) => ({
    ...signedInRoutes(ownerAccess()),
    ...cardRoutes,
    'GET /members': members,
    'GET /members/m-1/profile': p,
  });

  it('başlık, ay rakamları ve bölümler', async () => {
    renderApp('/panel/kisiler/m-1', { ...signedIn, routes: routes() });
    expect(await screen.findByRole('heading', { name: 'Ayşe Yılmaz', level: 1 })).toBeInTheDocument();
    expect(screen.getByText(/Kıyı Kahve · Kadıköy/)).toBeInTheDocument();
    expect(screen.getByText(/9 aydır ekipte/)).toBeInTheDocument();
    expect(within(await screen.findByRole('region', { name: 'Çalışılan saat' })).getByText('16 sa')).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Dakiklik' })).getByText('%33,3')).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Personel maliyeti' })).getByText('₺1.570')).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Satış' })).getByText(/ekipte 2\.\/4/)).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Görevler' })).getByLabelText('Süresi geçen: 1')).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'İzinler' })).getByText('Yıllık izin: 6 gün')).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Yaklaşan vardiyalar' })).getByText(/Kasa/)).toBeInTheDocument();
    const recent = within(screen.getByRole('region', { name: 'Son giriş-çıkışlar' }));
    expect(recent.getByText('İçeride')).toBeInTheDocument();
    expect(recent.getByText(/\(elle\)/)).toBeInTheDocument();
  });

  it('ay takvimi günleri durumlarıyla gösterir', async () => {
    renderApp('/panel/kisiler/m-1', { ...signedIn, routes: routes() });
    const grid = await screen.findByRole('grid', { name: 'Ay takvimi' });
    const cells = within(grid).getAllByRole('gridcell');
    expect(cells).toHaveLength(30);
    expect(cells[9]).toHaveAttribute('data-status', 'LATE');
    expect(cells[9].getAttribute('aria-label')).toMatch(/Geç geldi, 20 dk geç, 7 sa 40 dk çalıştı/);
    expect(cells[10]).toHaveAttribute('data-status', 'ABSENT');
    expect(cells[12].getAttribute('aria-label')).toMatch(/İzinli, Yıllık izin/);
    expect(screen.getByRole('list', { name: 'Son 6 ayın saatleri' })).toBeInTheDocument();
  });

  it('yetkisi olmayan bölümler çizilmez', async () => {
    renderApp('/panel/kisiler/m-1', {
      ...signedIn,
      routes: routes(profile({ pay: null, sales: null, visible: { attendance: true, shifts: true, leaves: true, pay: false, sales: false, tasks: true } })),
    });
    await screen.findByRole('heading', { name: 'Ayşe Yılmaz', level: 1 });
    expect(screen.queryByRole('region', { name: 'Personel maliyeti' })).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Satış performansı' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Ücret' })).not.toBeInTheDocument();
  });

  it('önceki aya geçer ve ayı sunucuya sorar', async () => {
    const { api } = renderApp('/panel/kisiler/m-1', {
      ...signedIn,
      routes: routes((req) => profile({ month: req.query.get('month') ?? '2026-12' })),
    });
    expect(await screen.findByText(/aralık 2026/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sonraki ay' })).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: 'Önceki ay' }));
    expect(await screen.findByText(/kasım 2026/i)).toBeInTheDocument();
    expect(api.find('GET', '/members/m-1/profile').some((r) => r.query.get('month') === '2026-11')).toBe(true);
    await userEvent.click(screen.getByRole('button', { name: 'Bu aya dön' }));
    expect(await screen.findByText(/aralık 2026/i)).toBeInTheDocument();
  });

  it('kişi bulunamazsa açıklar', async () => {
    renderApp('/panel/kisiler/yok', { ...signedIn, routes: { ...signedInRoutes(ownerAccess()) } });
    expect(await screen.findByRole('link', { name: 'Kişiler' })).toBeInTheDocument();
  });
});

describe('kişi yardımcıları', () => {
  it('süzgeç: arama, şube, rol ve durum', () => {
    const ov = new Map(overview.people.map((r) => [r.membershipId, r]));
    const f = { query: '', branchId: '', roleIds: [] as string[], state: 'all' as const };
    expect(filterMembers(members, f, ov)).toHaveLength(3);
    expect(filterMembers(members, { ...f, query: 'AYŞE' }, ov).map((m) => m.id)).toEqual(['m-1']);
    expect(filterMembers(members, { ...f, query: 'm-2@ornek' }, ov).map((m) => m.id)).toEqual(['m-2']);
    expect(filterMembers(members, { ...f, branchId: OTHER_BRANCH }, ov).map((m) => m.id)).toEqual(['m-2']);
    expect(filterMembers(members, { ...f, state: 'working' }, ov).map((m) => m.id)).toEqual(['m-1']);
    expect(filterMembers(members, { ...f, state: 'leave' }, ov).map((m) => m.id)).toEqual(['m-2']);
    expect(filterMembers(members, { ...f, state: 'disabled' }, ov).map((m) => m.id)).toEqual(['m-3']);
    expect(filterMembers(members, { ...f, roleIds: ['baska'] }, ov)).toHaveLength(0);
  });

  it('ay satırı ve süre yazıları', () => {
    expect(monthLine(undefined)).toBeNull();
    expect(monthLine(row('x'))).toBe('Bu ay kayıt yok');
    expect(monthLine(row('x', { workedMinutes: 300 }))).toBe('Bu ay 5 sa');
    expect(hoursText(0)).toBe('0 sa');
    expect(hoursText(460)).toBe('7 sa 40 dk');
    expect(hoursText(6720)).toBe('112 sa');
    expect(shiftMonth('2026-01', -1)).toBe('2025-12');
    expect(tenureText('2026-12-01T10:00:00Z', '2026-12-13')).toBe('Bu ay katıldı');
    expect(tenureText('2025-10-01T10:00:00Z', '2026-12-13')).toBe('1 yıl 2 aydır ekipte');
  });
});

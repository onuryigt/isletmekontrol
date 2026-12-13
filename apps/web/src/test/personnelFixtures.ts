/**
 * Personel dosyası (39. aşama) ekran testlerinin ortak örnek verisi.
 * Testler ayrı dosyalarda durur: tek dosyada biriken jsdom stilleri
 * form ağırlıklı testleri yavaşlatıyor.
 */
import type { Member, MemberDocument, MemberProfile, MyAccess, PersonCard, PersonnelProfile, PersonOverview, ProfileChangeRow } from '../api/types';
import { ACCOUNT_ID, BRANCH_ID, signedInRoutes, STAFF_ROLE } from './fakeApi';

export const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
export const ID = '77777777-7777-4777-8777-777777777777';
export const BRANCH2 = '66666666-6666-4666-8666-666666666666';

export const member = (id: string, name: string, over: Partial<Member> = {}): Member => ({
  id,
  status: 'ACTIVE',
  user: { id: `u-${id}`, fullName: name, email: `${id}@ornek.com`, phone: null },
  role: { id: STAFF_ROLE, name: 'Personel', isOwner: false },
  units: [{ businessId: null, branchId: BRANCH_ID }],
  hiredOn: '2024-03-01',
  shiftEnabled: true,
  leftOn: null,
  leaveReason: null,
  ...over,
});

export const ALL_TABS = ['overview', 'shifts', 'attendance', 'leaves', 'tasks', 'records', 'documents', 'profile', 'account'];

export function card(over: Partial<PersonCard['person']> = {}, extra: Partial<Omit<PersonCard, 'person'>> = {}): PersonCard {
  return {
    person: {
      id: ID,
      status: 'ACTIVE',
      state: 'ACTIVE',
      user: { id: 'u-ali', fullName: 'Ali Demir', email: 'ali@ornek.com', phone: '+90 555 111 22 33' },
      role: { id: STAFF_ROLE, name: 'Personel', isOwner: false },
      units: [{ businessId: null, branchId: BRANCH_ID }],
      allBranches: false,
      branches: [{ id: BRANCH_ID, name: 'Kadıköy', businessName: 'Yılmaz Kafe' }],
      joinedAt: '2026-01-10T08:00:00Z',
      hiredOn: '2024-03-01',
      seniority: { years: 2, months: 9, days: 12, totalDays: 1017, text: '2 yıl 9 ay' },
      shiftEnabled: true,
      leftOn: null,
      leaveReason: null,
      leaveNote: null,
      self: false,
      hasPhoto: false,
      documents: { total: 1, expired: 0, expiring: 1, missing: 1 },
      pendingChange: false,
      departedAt: null,
      departedByName: null,
      ...over,
    },
    can: { manageAccount: true, depart: true, fileView: true, fileManage: true, recordsView: true, sensitive: true, sensitiveManage: true, transferOwnership: true },
    tabs: [...ALL_TABS.map((key) => ({ key, state: 'open' as const })), { key: 'bonus', state: 'locked' as const, module: 'BONUS' }],
    ...extra,
  };
}

export const overview: PersonOverview = {
  timeZone: 'Europe/Istanbul',
  today: '2026-12-09',
  week: {
    from: '2026-12-07',
    to: '2026-12-13',
    days: ['07', '08', '09', '10', '11', '12', '13'].map((d, i) => ({
      date: `2026-12-${d}`,
      shifts: i === 2 ? [{ id: 's1', startsAt: '2026-12-09T06:00:00Z', endsAt: '2026-12-09T14:00:00Z', branchName: 'Kadıköy' }] : [],
      plannedMinutes: i === 2 ? 480 : 0,
      workedMinutes: i === 2 ? 455 : 0,
      breakMinutes: i === 2 ? 30 : 0,
      open: false,
    })),
    plannedMinutes: 480,
    workedMinutes: 455,
    breakMinutes: 30,
  },
  tasks: { open: 3, overdue: 1 },
  leaves: { pending: 1, upcoming: [{ id: 'l1', type: 'ANNUAL', startDate: '2026-12-20', endDate: '2026-12-24' }] },
};

export const profile = (over: Partial<PersonnelProfile> = {}): PersonnelProfile => ({
  birthDate: '1995-04-12',
  age: 31,
  nationality: 'TR',
  gender: null,
  maritalStatus: 'MARRIED',
  childCount: 1,
  educationStatus: 'GRADUATE',
  educationLevel: 'HIGH',
  lastSchool: null,
  addressLine: 'Moda Cad. No: 5',
  country: 'TR',
  city: 'İstanbul',
  district: 'Kadıköy',
  postalCode: null,
  homePhone: null,
  salaryDay: 5,
  bankName: 'Örnek Bank',
  bankAccountType: 'DEMAND',
  emergencyName: 'Zeynep Demir',
  emergencyPhone: '+90 555 000 11 22',
  emergencyRelation: 'Eşi',
  hasPhoto: false,
  sensitive: {
    nationalId: { set: true, masked: '•••••••••46' },
    iban: { set: true, masked: 'TR•• •••• •••• •••• •••• ••13 26' },
    accountNumber: { set: false, masked: null },
  },
  updatedAt: '2026-12-01T09:00:00Z',
  ...over,
});

export const doc = (over: Partial<MemberDocument> = {}): MemberDocument => ({
  id: 'd1',
  membershipId: ID,
  typeId: 't-hijyen',
  typeName: 'Hijyen belgesi',
  number: 'HB-42',
  issuedOn: '2025-12-20',
  expiresOn: '2026-12-20',
  note: null,
  status: 'EXPIRING',
  daysLeft: 11,
  hasFile: false,
  fileName: null,
  fileMime: null,
  fileSize: null,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
  ...over,
});

export const types = [
  { id: 't-hijyen', name: 'Hijyen belgesi', hasExpiry: true, warnDays: 30, required: true, archived: false, documentCount: 1 },
  { id: 't-ehliyet', name: 'Ehliyet', hasExpiry: false, warnDays: 0, required: false, archived: false, documentCount: 0 },
];

export const change = (over: Partial<ProfileChangeRow> = {}): ProfileChangeRow => ({
  id: 'c1',
  membershipId: ID,
  source: 'SELF',
  status: 'PENDING',
  note: 'Taşındım',
  fields: [
    { field: 'city', label: 'Şehir', sensitive: false },
    { field: 'iban', label: 'IBAN', sensitive: true },
  ],
  appliedFields: [],
  items: [
    { field: 'city', label: 'Şehir', sensitive: false, from: 'İstanbul', to: 'İzmir' },
    { field: 'iban', label: 'IBAN', sensitive: true, from: 'TR•• •••• •••• •••• •••• ••13 26', to: 'TR•• •••• •••• •••• •••• ••00 02' },
  ],
  createdAt: '2026-12-08T10:00:00Z',
  updatedAt: '2026-12-08T10:00:00Z',
  decidedAt: null,
  decidedByName: null,
  decisionNote: null,
  person: { id: ID, fullName: 'Ali Demir', roleName: 'Personel', state: 'ACTIVE' },
  can: { decide: true, decideSensitive: true, reveal: true },
  ...over,
});

/** Ay görünümü (`GET /members/:id/profile`): kartın künyesindeki durum rozeti ve "Genel görünüm" sekmesi. */
export const monthProfile = (over: Partial<MemberProfile> = {}): MemberProfile => ({
  month: '2026-12',
  today: '2026-12-09',
  timeZone: 'Europe/Istanbul',
  person: {
    id: ID,
    fullName: 'Ali Demir',
    email: 'ali@ornek.com',
    phone: '+90 555 111 22 33',
    status: 'ACTIVE',
    role: { id: STAFF_ROLE, name: 'Personel', isOwner: false },
    units: [{ businessId: null, branchId: BRANCH_ID, label: 'Yılmaz Kafe · Kadıköy' }],
    allBranches: false,
    memberSince: '2026-01-10T08:00:00Z',
    self: false,
  },
  visible: { attendance: false, shifts: false, leaves: false, pay: false, sales: false, tasks: true },
  now: { state: 'WORKING', since: '2026-12-09T06:02:00Z', branchName: 'Kadıköy', leaveType: null },
  attendance: null,
  recent: null,
  upcoming: null,
  leaves: null,
  pay: null,
  sales: null,
  tasks: { doneThisMonth: 4, open: 3, overdue: 1 },
  ...over,
});

export function detailRoutes(access: MyAccess, c: PersonCard = card()) {
  return {
    ...signedInRoutes(access),
    [`GET /personnel/people/${ID}`]: c,
    [`GET /personnel/people/${ID}/overview`]: overview,
    [`GET /members/${ID}/profile`]: monthProfile(),
    [`GET /personnel/people/${ID}/profile`]: profile(),
    [`GET /personnel/people/${ID}/documents`]: { documents: [doc()], missing: [{ typeId: 't-ehliyet', typeName: 'Ehliyet' }] },
    [`GET /personnel/people/${ID}/records`]: { counts: { NOTE: 0, WARNING: 1, REPRIMAND: 0, COMMENDATION: 0 }, records: [] },
    'GET /personnel/document-types': types,
    'GET /personnel/change-requests': { changes: [] },
  };
}

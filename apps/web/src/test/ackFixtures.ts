/** Belge onayı testleri için örnek veriler (45. aşama). */
import type {
  AckDocumentDetail,
  AckDocumentList,
  AckDocumentSummary,
  AckOptions,
  AckPersonRecord,
  AckRecords,
  MyAccess,
  MyAckDocument,
  MyAckDocumentDetail,
} from '../api/types';
import { BRANCH_ID, BUSINESS_ID, ownerAccess, STAFF_ROLE } from './fakeApi';

export const DOC_ID = 'd0000000-0000-4000-8000-000000000001';
export const V1 = 'd0000000-0000-4000-8000-0000000000a1';
export const V2 = 'd0000000-0000-4000-8000-0000000000a2';
export const HASH = 'a3f5c1d2e4b6a7980011223344556677889900aabbccddeeff00112233445566';
export const STATEMENT = 'Bu belgeyi baştan sona okudum, anladım ve içeriği hakkında bilgilendirildiğimi onaylıyorum.';
export const LEGAL =
  'Bu kayıt, uygulama içinde verilen bir okundu onayıdır. 5070 sayılı Elektronik İmza Kanunu kapsamında güvenli elektronik imza değildir ve ıslak imzanın yerini tutmaz.';

/** Belge onayı izinleri de olan hesap sahibi. */
export function ackOwnerAccess(): MyAccess {
  const access = ownerAccess();
  return { ...access, permissions: { ...access.permissions, DOC_ACK_MANAGE: 'ACCOUNT', DOC_ACK_VIEW: 'ACCOUNT' } };
}

export const ackOptions: AckOptions = {
  types: [
    { id: 'CONTRACT', name: 'Sözleşme', builtIn: true },
    { id: 'POLICY', name: 'Yönetmelik', builtIn: true },
    { id: 'INSTRUCTION', name: 'Talimat', builtIn: true },
    { id: 'NOTICE', name: 'Bilgilendirme', builtIn: true },
  ],
  canTargetAll: true,
  canTargetRolesAlone: true,
  canManageTypes: true,
  businesses: [{ id: BUSINESS_ID, name: 'Yılmaz Kafe' }],
  branches: [{ id: BRANCH_ID, name: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe' }],
  roles: [{ id: STAFF_ROLE, name: 'Personel' }],
  members: [
    { id: 'm-owner', name: 'Ayşe Yılmaz', roleId: 'r-owner', roleName: 'Hesap Sahibi', isOwner: true, branchIds: [] },
    { id: 'm-ali', name: 'Ali Demir', roleId: STAFF_ROLE, roleName: 'Personel', isOwner: false, branchIds: [BRANCH_ID] },
    { id: 'm-cem', name: 'Cem Kaya', roleId: STAFF_ROLE, roleName: 'Personel', isOwner: false, branchIds: [BRANCH_ID] },
  ],
  statement: STATEMENT,
  legalNote: LEGAL,
  maxFileMb: 10,
};

export function ackSummary(patch: Partial<AckDocumentSummary> = {}): AckDocumentSummary {
  return {
    id: DOC_ID,
    title: 'İş sözleşmesi eki',
    type: { id: 'CONTRACT', name: 'Sözleşme' },
    status: 'PUBLISHED',
    requiresConfirmation: true,
    dueDate: '2027-02-10',
    lateJoinerDays: 7,
    reconfirmOnNewVersion: true,
    audience: { all: true, businessIds: [], branchIds: [], roleIds: [], membershipIds: [] },
    audienceSummary: 'Herkes',
    audienceCount: 4,
    currentVersion: { id: V1, number: 1, publishedAt: '2027-01-20T09:00:00Z', publishedByName: 'Ayşe Yılmaz', hasFile: false },
    baselineVersionNumber: 1,
    hasDraft: false,
    progress: { total: 4, confirmed: 1, pending: 2, overdue: 1, rejected: 0, percent: 25 },
    openResponses: 1,
    createdByName: 'Ayşe Yılmaz',
    createdAt: '2027-01-19T09:00:00Z',
    publishedAt: '2027-01-20T09:00:00Z',
    archivedAt: null,
    lastReminderAt: null,
    reminderCount: 0,
    reminderWaitMinutes: 0,
    remindable: 3,
    canManage: true,
    canRemind: true,
    canViewRecords: true,
    ...patch,
  };
}

export function ackList(documents: AckDocumentSummary[] = [ackSummary()]): AckDocumentList {
  return {
    documents,
    totals: { published: documents.filter((d) => d.status === 'PUBLISHED').length, draft: 0, archived: 0, pending: 3, overdue: 1, openResponses: 1 },
    canCreate: true,
    canViewRecords: true,
  };
}

export function ackDetail(patch: Partial<AckDocumentDetail> = {}): AckDocumentDetail {
  return {
    ...ackSummary(),
    current: {
      id: V1,
      number: 1,
      title: 'İş sözleşmesi eki',
      body: '# Çalışma saatleri\nHaftalık çalışma süresi 45 saattir.\n\n- Mola 30 dakikadır\n- Fazla mesai yazılı onayla yapılır',
      changeNote: null,
      file: null,
      contentHash: HASH,
      requiresReconfirm: true,
      publishedAt: '2027-01-20T09:00:00Z',
      publishedByName: 'Ayşe Yılmaz',
      updatedAt: '2027-01-20T09:00:00Z',
    },
    draft: null,
    versions: [
      { id: V1, number: 1, title: 'İş sözleşmesi eki', changeNote: null, requiresReconfirm: true, publishedAt: '2027-01-20T09:00:00Z', publishedByName: 'Ayşe Yılmaz', contentHash: HASH, hasFile: false, confirmations: 1 },
    ],
    responses: [
      {
        id: 'resp-1',
        membershipId: 'm-cem',
        personName: 'Cem Kaya',
        kind: 'QUESTION',
        note: 'Mola süresi vardiyaya göre değişiyor mu?',
        versionNumber: 1,
        createdAt: '2027-01-21T10:00:00Z',
        answer: null,
        answeredAt: null,
        answeredByName: null,
        canAnswer: true,
      },
    ],
    statement: STATEMENT,
    legalNote: LEGAL,
    ...patch,
  };
}

export const ackRecords: AckRecords = {
  document: { id: DOC_ID, title: 'İş sözleşmesi eki', status: 'PUBLISHED', requiresConfirmation: true, currentVersionNumber: 1, dueDate: '2027-02-10' },
  progress: { total: 3, confirmed: 1, pending: 1, overdue: 1, rejected: 0, percent: 33 },
  rows: [
    {
      membershipId: 'm-zeynep', name: 'Zeynep Ak', roleId: STAFF_ROLE, roleName: 'Personel', branchIds: [BRANCH_ID], businessIds: [BUSINESS_ID], branchNames: ['Kadıköy'],
      joinedAt: '2026-12-01T00:00:00Z', inAudience: true, state: 'OVERDUE', stateLabel: 'Süresi geçti', dueDate: '2027-01-25', openedAt: null, confirmation: null, lastResponse: null,
    },
    {
      membershipId: 'm-cem', name: 'Cem Kaya', roleId: STAFF_ROLE, roleName: 'Personel', branchIds: [BRANCH_ID], businessIds: [BUSINESS_ID], branchNames: ['Kadıköy'],
      joinedAt: '2026-12-01T00:00:00Z', inAudience: true, state: 'PENDING', stateLabel: 'Bekliyor', dueDate: '2027-02-10', openedAt: '2027-01-21T09:55:00Z', confirmation: null,
      lastResponse: { id: 'resp-1', kind: 'QUESTION', note: 'Mola süresi vardiyaya göre değişiyor mu?', createdAt: '2027-01-21T10:00:00Z', versionNumber: 1, answered: false },
    },
    {
      membershipId: 'm-ali', name: 'Ali Demir', roleId: STAFF_ROLE, roleName: 'Personel', branchIds: [BRANCH_ID], businessIds: [BUSINESS_ID], branchNames: ['Kadıköy'],
      joinedAt: '2026-12-01T00:00:00Z', inAudience: true, state: 'CONFIRMED', stateLabel: 'Onayladı', dueDate: '2027-02-10', openedAt: '2027-01-20T12:00:00Z',
      confirmation: { id: 'c1', recordNo: '66C4C681', versionNumber: 1, outdated: false, confirmedAt: '2027-01-20T12:04:00Z', ip: '203.0.113.7', userAgent: 'Mozilla/5.0', contentHash: HASH, method: 'PASSWORD' },
      lastResponse: null,
    },
  ],
  filters: { roles: [{ id: STAFF_ROLE, name: 'Personel' }], branches: [{ id: BRANCH_ID, name: 'Kadıköy' }] },
  legalNote: LEGAL,
};

export const ackPersonRecord: AckPersonRecord = {
  account: { name: 'Yılmaz Gıda' },
  document: { id: DOC_ID, title: 'İş sözleşmesi eki', type: { id: 'CONTRACT', name: 'Sözleşme' }, status: 'PUBLISHED' },
  person: { membershipId: 'm-ali', name: 'Ali Demir', roleName: 'Personel', branchNames: ['Kadıköy'] },
  confirmations: [
    {
      id: 'c1', recordNo: '66C4C681', versionNumber: 1, versionTitle: 'İş sözleşmesi eki', versionBody: 'Haftalık çalışma süresi 45 saattir.', versionFile: null,
      versionPublishedAt: '2027-01-20T09:00:00Z', personName: 'Ali Demir', statement: STATEMENT, method: 'PASSWORD', openedAt: '2027-01-20T12:00:00Z', confirmedAt: '2027-01-20T12:04:00Z',
      ip: '203.0.113.7', userAgent: 'Mozilla/5.0', contentHash: HASH, hashMatches: true,
    },
  ],
  responses: [],
  timeZone: 'Europe/Istanbul',
  generatedAt: '2027-01-22T08:00:00Z',
  legalNote: LEGAL,
};

export function myAckDoc(patch: Partial<MyAckDocument> = {}): MyAckDocument {
  return {
    id: DOC_ID,
    title: 'İş sözleşmesi eki',
    type: { id: 'CONTRACT', name: 'Sözleşme' },
    archived: false,
    inAudience: true,
    requiresConfirmation: true,
    state: 'PENDING',
    stateLabel: 'Bekliyor',
    dueDate: '2027-02-10',
    versionId: V1,
    versionNumber: 1,
    publishedAt: '2027-01-20T09:00:00Z',
    hasFile: false,
    updatedSinceConfirm: false,
    confirmation: null,
    canConfirm: true,
    ...patch,
  };
}

export function myAckDetail(patch: Partial<MyAckDocumentDetail> = {}): MyAckDocumentDetail {
  return {
    ...myAckDoc(),
    version: { id: V1, number: 1, title: 'İş sözleşmesi eki', body: '# Çalışma saatleri\nHaftalık çalışma süresi 45 saattir.\n\n- Mola 30 dakikadır', changeNote: null, publishedAt: '2027-01-20T09:00:00Z', file: null },
    openedAt: null,
    history: [],
    responses: [],
    canRespond: true,
    canReject: true,
    statement: STATEMENT,
    legalNote: LEGAL,
    ...patch,
  };
}

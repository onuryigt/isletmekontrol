import { Access } from '../access/access';
import { supportTiming } from '../support/support.service';
import { firstReply, sideFor, unreadFor, waitState } from './hq-side';

const B1 = { id: '11111111-1111-1111-1111-111111111111', businessId: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa' };
const B2 = { id: '22222222-2222-2222-2222-222222222222', businessId: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb' };

function access(perms: { permission: string; scope: string }[], branches: (typeof B1)[] = [], isOwner = false) {
  return new Access({
    userId: 'u',
    accountId: 'a',
    membershipId: 'm',
    roleId: 'r',
    isOwner,
    permissions: perms as never,
    unitBusinessIds: [],
    unitBranches: branches.map((b) => ({ branchId: b.id, businessId: b.businessId })),
  } as never);
}

describe('genel merkez yanı', () => {
  it('sahip ve hesap kapsamlı yönetici genel merkezdir', () => {
    expect(sideFor(access([], [], true), B1)).toBe('HQ');
    expect(sideFor(access([{ permission: 'ANNOUNCEMENT_MANAGE', scope: 'ACCOUNT' }]), B2)).toBe('HQ');
  });
  it('şube kapsamlı müdür yalnız kendi şubesinde şube yanıdır', () => {
    const a = access([{ permission: 'TASK_MANAGE', scope: 'BRANCH' }], [B1]);
    expect(sideFor(a, B1)).toBe('BRANCH');
    expect(sideFor(a, B2)).toBeNull();
  });
  it('izni olmayan yazışmaz', () => {
    expect(sideFor(access([{ permission: 'TASK_VIEW', scope: 'BRANCH' }], [B1]), B1)).toBeNull();
  });
});

describe('bekleme ve okunma', () => {
  const now = new Date('2027-03-01T12:00:00Z');
  it('son mesajı yazan karşı yanı bekler; beklenen zaman geçtiyse gecikmiş', () => {
    const c = { status: 'OPEN', lastMessageSide: 'HQ', replyDueAt: new Date('2027-03-01T10:00:00Z') };
    expect(waitState(c, 'BRANCH', now)).toEqual({ waitingOn: 'BRANCH', waitingOnMe: true, overdue: true });
    expect(waitState(c, 'HQ', now).waitingOnMe).toBe(false);
    expect(waitState({ ...c, status: 'CLOSED' }, 'BRANCH', now).waitingOn).toBeNull();
  });
  it('karşı yanın son mesajı okunma zamanından sonraysa okunmamış', () => {
    const c = { lastMessageSide: 'HQ', lastMessageAt: now, hqReadAt: now, branchReadAt: new Date('2027-03-01T11:00:00Z') };
    expect(unreadFor(c, 'BRANCH')).toBe(true);
    expect(unreadFor(c, 'HQ')).toBe(false);
    expect(unreadFor({ ...c, branchReadAt: now }, 'BRANCH')).toBe(false);
  });
});

describe('destek yanıt süresi', () => {
  const created = new Date('2027-03-01T10:00:00Z');
  it('ilk yanıt süresi ve türüne göre hedef', () => {
    expect(supportTiming({ category: 'URGENT', status: 'ANSWERED', createdAt: created, firstSupportReplyAt: new Date('2027-03-01T11:30:00Z') })).toEqual({
      targetMinutes: 60,
      firstReplyMinutes: 90,
      waitingMinutes: null,
      overdue: true,
    });
  });
  it('yanıt yoksa bekleme süresi; iptal ve kapalıda sayılmaz', () => {
    const now = new Date('2027-03-01T12:00:00Z');
    expect(supportTiming({ category: 'TECHNICAL', status: 'OPEN', createdAt: created, firstSupportReplyAt: null }, now)).toMatchObject({ waitingMinutes: 120, overdue: false });
    expect(supportTiming({ category: 'TECHNICAL', status: 'CANCELLED', createdAt: created, firstSupportReplyAt: null }, now)).toMatchObject({ waitingMinutes: null, overdue: false });
  });
});

describe('ilk yanıt', () => {
  const createdAt = new Date('2027-03-01T10:00:00Z');
  const now = new Date('2027-03-01T14:30:00Z');
  it('yanıtsız yazışmada bekleme, yanıtlanmışta süre sayılır; acilin hedefi kısadır', () => {
    expect(firstReply({ priority: 'NORMAL', status: 'OPEN', createdAt, firstReplyAt: null }, now)).toEqual({ targetMinutes: 240, replyMinutes: null, waitingMinutes: 270, late: true });
    expect(firstReply({ priority: 'URGENT', status: 'OPEN', createdAt, firstReplyAt: new Date('2027-03-01T10:45:00Z') }, now)).toEqual({ targetMinutes: 60, replyMinutes: 45, waitingMinutes: null, late: false });
  });
  it('yanıtsız kapanan yazışma gecikmiş sayılmaz', () => {
    expect(firstReply({ priority: 'NORMAL', status: 'CLOSED', createdAt, firstReplyAt: null }, now)).toMatchObject({ waitingMinutes: null, late: false });
  });
});

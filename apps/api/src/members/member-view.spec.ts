import { Access, type AccessInput } from '../access/access';
import { memberViewOpens, viewedAccess } from './member-view';

const branches = [{ id: 'b1', businessId: 'i1' }, { id: 'b2', businessId: 'i1' }, { id: 'b3', businessId: 'i2' }];
const make = (id: string, permissions: [string, string][], units: Partial<AccessInput> = {}) =>
  new Access({
    userId: 'u-' + id, accountId: 'a', membershipId: 'm-' + id, roleId: 'r-' + id, isOwner: false,
    permissions: permissions.map(([permission, scope]) => ({ permission, scope: scope as never })),
    unitBusinessIds: [], unitBranches: [], ...units,
  });
const at = (...ids: string[]) => ({ unitBranches: branches.filter((b) => ids.includes(b.id)).map((b) => ({ branchId: b.id, businessId: b.businessId })) });
const view = (person: Access, viewer: Access, path = '/members', works: string[] = []) =>
  viewedAccess(person, viewer, { branches, businessIds: ['i1', 'i2'], worksAt: { SHIFT_VIEW: works, ATTENDANCE_VIEW: works, TASK_VIEW: works }, viewId: 'gorus', path });

describe('personelin gözünden görme sınırları', () => {
  it('yalnız iki tarafta da olan izinler kalır; kendisi kapsamı ve özel alanlar taşınmaz', () => {
    const person = make('p', [['TASK_VIEW', 'BRANCH'], ['POS_SELL', 'BRANCH'], ['ATTENDANCE_SELF', 'OWN'], ['AI_USE', 'ACCOUNT'], ['SUPPORT_CREATE', 'ACCOUNT']], at('b1'));
    const viewer = make('v', [['TASK_VIEW', 'ACCOUNT'], ['ATTENDANCE_SELF', 'OWN'], ['AI_USE', 'ACCOUNT'], ['SUPPORT_CREATE', 'ACCOUNT'], ['FINANCE_VIEW', 'ACCOUNT']]);
    expect(view(person, viewer).permissionMap()).toEqual({ TASK_VIEW: 'BRANCH' });
  });

  it('kapsamı bakanınkinden geniş ya da bakanın görmediği şubeye uzanan izin düşer', () => {
    const viewer = make('v', [['TASK_VIEW', 'BRANCH'], ['SHIFT_VIEW', 'BUSINESS']], at('b1'));
    expect(view(make('p', [['TASK_VIEW', 'ACCOUNT']]), viewer).permissionMap()).toEqual({});
    expect(view(make('p', [['TASK_VIEW', 'BRANCH']], at('b1', 'b2')), viewer).permissionMap()).toEqual({});
    expect(view(make('p', [['SHIFT_VIEW', 'BUSINESS']], at('b3')), viewer).permissionMap()).toEqual({});
    const same = view(make('p', [['TASK_VIEW', 'BRANCH'], ['SHIFT_VIEW', 'BUSINESS']], at('b1')), viewer);
    expect(same.permissionMap()).toEqual({ TASK_VIEW: 'BRANCH', SHIFT_VIEW: 'BUSINESS' });
    expect(branches.filter((b) => same.coversBranch('TASK_VIEW', b)).map((b) => b.id)).toEqual(['b1']);
  });

  it('görüntüleme kişinin kimliğini taşımaz', () => {
    const a = view(make('p', [['TASK_VIEW', 'ACCOUNT']]), make('v', [['TASK_VIEW', 'ACCOUNT']]));
    expect([a.userId, a.membershipId, a.roleId]).toEqual(['gorus', 'gorus', 'r-p']);
  });

  it('kendi hakkındaki kayıt kuralı hem bakan hem görülen için sürer; hesap sahibi bakıyorsa yalnız görülen için', () => {
    const person = make('p', [['TASK_VIEW', 'ACCOUNT']]);
    const about = (a: Access) => ['m-p', 'm-v', 'm-x'].filter((id) => a.isAbout(id));
    const a = view(person, make('v', [['TASK_VIEW', 'ACCOUNT']]));
    for (const each of [a, a.only(new Set(['TASK_VIEW'])), a.withoutBranches(['b1']), a.withScopeCeiling('TASK_VIEW')]) expect(about(each)).toEqual(['m-p', 'm-v']);
    expect(about(view(person, make('v', [['TASK_VIEW', 'ACCOUNT']], { isOwner: true })))).toEqual(['m-p']);
    expect(about(person)).toEqual(['m-p']);
  });

  it('kişinin kendi işi: yalnız kaydı olan bütün şubeleri gören kişiye, yalnız o listelerde kişinin kimliğiyle', () => {
    const person = make('p', [['SHIFT_VIEW', 'OWN'], ['TASK_VIEW', 'OWN'], ['LEAVE_REQUEST', 'OWN']], at('b1'));
    const viewer = make('v', [['SHIFT_VIEW', 'BRANCH'], ['TASK_VIEW', 'OWN'], ['LEAVE_REQUEST', 'OWN']], at('b1'));
    const list = view(person, viewer, '/shifts', ['b1']);
    expect(list.permissionMap()).toEqual({ SHIFT_VIEW: 'OWN' });
    expect([list.membershipId, list.userId]).toEqual(['m-p', 'gorus']);
    expect(view(person, viewer, '/shift-requests/options', ['b1']).membershipId).toBe('gorus');
    expect(view(person, viewer, '/tasks', ['b1']).membershipId).toBe('gorus');
    // Başka şubede vardiyası olan kişinin listesi bakana kapalıdır.
    const away = view(person, viewer, '/shifts', ['b1', 'b2']);
    expect([away.permissionMap(), away.membershipId]).toEqual([{}, 'gorus']);
  });

  it('yol listesi: izin bildirmeyen bilinmeyen yol ve kişisel yollar kapalıdır', () => {
    for (const path of ['/me/access', '/stock/levels', '/finance/invoices/:id', '/overview/today']) expect({ path, open: memberViewOpens(path, false) }).toEqual({ path, open: true });
    for (const path of ['/yeni-uc', '/billing', '/account/audit-logs', '/training-sessions/my', '/ack-documents/my/:id', '/personnel/my-file', '/hr-score/me']) expect({ path, open: memberViewOpens(path, false) }).toEqual({ path, open: false });
    for (const path of ['/leaves/mine', '/pos/me/pin', '/ai/conversations', '/members/:id/sessions', '/bonus/my', '/notifications']) expect({ path, open: memberViewOpens(path, true) }).toEqual({ path, open: false });
    expect(memberViewOpens('/members', true)).toBe(true);
  });
});

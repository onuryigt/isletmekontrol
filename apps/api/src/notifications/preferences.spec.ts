import { categoryOf, toStored, wantsInApp, wantsPush } from './preferences';

describe('bildirim tercihleri', () => {
  it('türler kategorilere ayrılır', () => {
    expect(categoryOf('SALES_NO_ACTIVITY')).toBe('SALES');
    expect(categoryOf('SHIFT_CHANGED')).toBe('SHIFTS');
    expect(categoryOf('TASK_ASSIGNED')).toBe('TASKS');
    expect(categoryOf('LEAVE_APPROVED')).toBe('LEAVES');
    expect(categoryOf('INVITATION_ACCEPTED')).toBe('ACCOUNT');
  });

  it('tercih yoksa her şey açık', () => {
    expect(wantsInApp(null, 'SALES_BEHIND_TARGET')).toBe(true);
    expect(wantsPush(undefined, 'TASK_ASSIGNED')).toBe(true);
  });

  it('uygulama içi kapalıysa telefona da gitmez; hesap kategorisi kapatılamaz', () => {
    const p = toStored([
      { code: 'SALES', inApp: false, push: true },
      { code: 'TASKS', inApp: true, push: false },
      { code: 'ACCOUNT', inApp: false, push: false },
    ]);
    expect(p).toEqual({ mutedInApp: ['SALES'], mutedPush: ['TASKS'] });
    expect(wantsInApp(p, 'SALES_TARGET_MISSED')).toBe(false);
    expect(wantsPush(p, 'SALES_TARGET_MISSED')).toBe(false);
    expect(wantsInApp(p, 'TASK_ASSIGNED')).toBe(true);
    expect(wantsPush(p, 'TASK_ASSIGNED')).toBe(false);
    expect(wantsPush(p, 'ACCOUNT_CLOSING')).toBe(true);
  });

  it('gönderilmeyen kategoriler önceki seçimini korur', () => {
    const p = toStored([{ code: 'SHIFTS', inApp: true, push: true }], { mutedInApp: ['SALES'], mutedPush: ['SHIFTS'] });
    expect(p).toEqual({ mutedInApp: ['SALES'], mutedPush: [] });
  });
});

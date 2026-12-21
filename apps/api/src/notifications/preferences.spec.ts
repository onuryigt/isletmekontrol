import { categoryOf, toStored, wantsEmail, wantsInApp, wantsPush } from './preferences';

describe('bildirim tercihleri', () => {
  it('türler kategorilere ayrılır', () => {
    expect(categoryOf('SALES_NO_ACTIVITY')).toBe('SALES');
    expect(categoryOf('SHIFT_CHANGED')).toBe('SHIFTS');
    expect(categoryOf('TASK_ASSIGNED')).toBe('TASKS');
    expect(categoryOf('LEAVE_APPROVED')).toBe('LEAVES');
    expect(categoryOf('INVITATION_ACCEPTED')).toBe('ACCOUNT');
    expect(categoryOf('POS_COMPLAINT_ESCALATED')).toBe('COMPLAINTS');
  });

  it('şikâyet devri e-postası varsayılan açık; kişi kapatabilir, uygulama içi kapalıysa gitmez', () => {
    expect(wantsEmail(null, 'POS_COMPLAINT_ESCALATED')).toBe(true);
    expect(wantsPush(null, 'POS_COMPLAINT_ESCALATED')).toBe(true);
    const off = toStored([{ code: 'COMPLAINTS', inApp: true, push: true, email: false }]);
    expect(wantsEmail(off, 'POS_COMPLAINT_ESCALATED')).toBe(false);
    const muted = toStored([{ code: 'COMPLAINTS', inApp: false, push: true }]);
    expect(wantsEmail(muted, 'POS_COMPLAINT_ESCALATED')).toBe(false);
    // Var olan kayıt (göçten önce açılmış, listede yok) olduğu gibi okunur.
    expect(wantsEmail({ mutedInApp: [], mutedPush: [], emailOn: [] }, 'POS_COMPLAINT_ESCALATED')).toBe(false);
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
    expect(p).toEqual({ mutedInApp: ['SALES'], mutedPush: ['TASKS'], emailOn: ['COMPLAINTS'] });
    expect(wantsInApp(p, 'SALES_TARGET_MISSED')).toBe(false);
    expect(wantsPush(p, 'SALES_TARGET_MISSED')).toBe(false);
    expect(wantsInApp(p, 'TASK_ASSIGNED')).toBe(true);
    expect(wantsPush(p, 'TASK_ASSIGNED')).toBe(false);
    expect(wantsPush(p, 'ACCOUNT_CLOSING')).toBe(true);
  });

  it('gönderilmeyen kategoriler önceki seçimini korur', () => {
    const p = toStored([{ code: 'SHIFTS', inApp: true, push: true }], { mutedInApp: ['SALES'], mutedPush: ['SHIFTS'] });
    expect(p).toEqual({ mutedInApp: ['SALES'], mutedPush: [], emailOn: [] });
  });

  it('e-posta varsayılan kapalı, hesap bildirimleri her zaman e-postayla gider', () => {
    expect(wantsEmail(null, 'TASK_ASSIGNED')).toBe(false);
    expect(wantsEmail(null, 'INVITATION_ACCEPTED')).toBe(true);
    const p = toStored([{ code: 'SALES', inApp: true, push: false, email: true }]);
    expect(p.emailOn).toEqual(['COMPLAINTS', 'SALES']);
    expect(wantsEmail(p, 'SALES_NO_ACTIVITY')).toBe(true);
    expect(wantsEmail(p, 'SHIFT_CHANGED')).toBe(false);
  });

  it('e-posta seçimi gönderilmezse korunur; uygulama içi kapalıysa e-posta da gitmez', () => {
    const prev = { mutedInApp: [], mutedPush: [], emailOn: ['TASKS'] };
    expect(toStored([{ code: 'TASKS', inApp: true, push: true }], prev).emailOn).toEqual(['TASKS']);
    expect(toStored([{ code: 'TASKS', inApp: true, push: true, email: false }], prev).emailOn).toEqual([]);
    const off = toStored([{ code: 'TASKS', inApp: false, push: true }], prev);
    expect(wantsEmail(off, 'TASK_ASSIGNED')).toBe(false);
  });
});

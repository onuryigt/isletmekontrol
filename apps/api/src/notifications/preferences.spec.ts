import { categoryOf, kindMuted, mutedKindMap, toStored, wantsEmail, wantsInApp, wantsPush, withKindMute } from './preferences';

describe('bildirim tercihleri', () => {
  it('türler kategorilere ayrılır', () => {
    expect(categoryOf('SALES_NO_ACTIVITY')).toBe('SALES');
    expect(categoryOf('SHIFT_CHANGED')).toBe('SHIFTS');
    expect(categoryOf('TASK_ASSIGNED')).toBe('TASKS');
    expect(categoryOf('LEAVE_APPROVED')).toBe('LEAVES');
    expect(categoryOf('INVITATION_ACCEPTED')).toBe('ACCOUNT');
    expect(categoryOf('AI_REPLY_READY')).toBe('ASSISTANT_REPLIES');
    expect(categoryOf('AI_CREDITS_LOW')).toBe('AI');
    expect(categoryOf('POS_COMPLAINT_ESCALATED')).toBe('COMPLAINTS');
    expect(categoryOf('RESERVATION_REQUEST')).toBe('RESERVATIONS');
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

  it('rapor dosyası kendi kategorisindedir: sessize alınabilir, e-postası varsayılan kapalı', () => {
    for (const kind of ['REPORT_FILE_READY', 'REPORT_FILE_FAILED']) {
      expect(categoryOf(kind)).toBe('REPORTS');
      expect(wantsInApp(null, kind)).toBe(true);
      expect(wantsPush(null, kind)).toBe(true);
      expect(wantsEmail(null, kind)).toBe(false);
      expect(wantsEmail(toStored([{ code: 'REPORTS', inApp: true, push: true, email: true }]), kind)).toBe(true);
      expect(wantsPush(toStored([{ code: 'REPORTS', inApp: false, push: true }]), kind)).toBe(false);
      expect(kindMuted({ mutedInApp: [], mutedPush: [], mutedKinds: { [kind]: null } }, kind)).toBe(true);
    }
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

  describe('tür bazında sessize alma', () => {
    const now = new Date('2027-03-01T10:00:00Z');
    const base = { mutedInApp: [], mutedPush: [], emailOn: ['TASKS'] };

    it('süreli sessiz bitene kadar her kanalı kapatır, aynı kategorideki diğer türlere dokunmaz', () => {
      const pref = { ...base, mutedKinds: withKindMute(base, 'TASK_ASSIGNED', { days: 1 }, now) };
      expect(wantsInApp(pref, 'TASK_ASSIGNED', now)).toBe(false);
      expect(wantsPush(pref, 'TASK_ASSIGNED', now)).toBe(false);
      expect(wantsEmail(pref, 'TASK_ASSIGNED', now)).toBe(false);
      expect(wantsInApp(pref, 'TASK_COMPLETED', now)).toBe(true);
      const later = new Date(now.getTime() + 86_400_000 + 1);
      expect(wantsInApp(pref, 'TASK_ASSIGNED', later)).toBe(true);
    });

    it('süresiz sessiz kaldırılana kadar sürer; kaldırınca ve süresi geçenler ayıklanır', () => {
      const once = withKindMute(base, 'SHIFT_CHANGED', { days: null }, now);
      const withOld = { ...base, mutedKinds: { ...once, TASK_ASSIGNED: '2027-01-01T00:00:00.000Z' } };
      expect(kindMuted(withOld, 'SHIFT_CHANGED', new Date('2030-01-01T00:00:00Z'))).toBe(true);
      expect(withKindMute(withOld, 'SHIFT_CHANGED', 'unmute', now)).toEqual({});
    });

    it('hesap bildirimleri sessize alınmış görünse de gelir; bozuk kayıt yok sayılır', () => {
      const pref = { ...base, mutedKinds: { INVITATION_ACCEPTED: null, 'bozuk tür': null, TASK_ASSIGNED: 'tarih değil', LEAVE_DECIDED: 5 } };
      expect(wantsInApp(pref, 'INVITATION_ACCEPTED', now)).toBe(true);
      expect(mutedKindMap(pref)).toEqual({ INVITATION_ACCEPTED: null });
      expect(wantsInApp({ ...base, mutedKinds: [] }, 'TASK_ASSIGNED', now)).toBe(true);
    });
  });
});

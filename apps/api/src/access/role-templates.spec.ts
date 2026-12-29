import { isScopeAllowed, PERMISSIONS } from './permissions';
import { ROLE_TEMPLATES } from './role-templates';
import { moduleOfPermission } from '../modules/modules';

describe('hazır roller', () => {
  it('her izin kayıtlı ve kapsamı izin verilenlerden', () => {
    for (const t of ROLE_TEMPLATES) {
      for (const [perm, scope] of t.permissions) {
        expect([t.key, perm, isScopeAllowed(perm, scope)]).toEqual([t.key, perm, true]);
      }
    }
  });

  it('hesap sahibi bütün izinleri hesap kapsamında taşır', () => {
    const owner = ROLE_TEMPLATES.find((t) => t.isOwner)!;
    expect(owner.permissions.map(([p]) => p).sort()).toEqual(PERMISSIONS.map((p) => p.key).sort());
    for (const [, scope] of owner.permissions.filter(([p]) => !['ATTENDANCE_SELF', 'LEAVE_REQUEST', 'COUNT_SUBMIT', 'BONUS_SELF'].includes(p))) {
      expect(scope).toBe('ACCOUNT');
    }
  });

  it('yalnızca bir sahip şablonu var ve adlar benzersiz', () => {
    expect(ROLE_TEMPLATES.filter((t) => t.isOwner)).toHaveLength(1);
    expect(new Set(ROLE_TEMPLATES.map((t) => t.name)).size).toBe(ROLE_TEMPLATES.length);
  });

  it('personel hesap düzeyinde hiçbir şey göremez', () => {
    const staff = ROLE_TEMPLATES.find((t) => t.key === 'STAFF')!;
    expect(staff.permissions.some(([, s]) => s === 'ACCOUNT' || s === 'BUSINESS')).toBe(false);
  });
});

describe('dış asistan bağlama izni', () => {
  it('asistan modülüne bağlıdır ve asistanı kullanan her hazır rolde aynı kapsamla vardır', () => {
    expect(moduleOfPermission('AI_CONNECT')).toBe('AI');
    for (const t of ROLE_TEMPLATES) {
      const scope = new Map(t.permissions);
      expect([t.key, scope.get('AI_CONNECT')]).toEqual([t.key, scope.get('AI_USE')]);
    }
  });
});

describe.each(['POS_VIEW_ALL_TICKETS', 'POS_VIEW_CLOSED_TICKETS', 'POS_VIEW_PAST_TICKETS'] as const)('adisyon görme izni %s', (key) => {
  it('satış yapan her hazır rolde aynı kapsamla vardır', () => {
    expect(moduleOfPermission(key)).toBe('POS');
    for (const t of ROLE_TEMPLATES) {
      const scope = new Map(t.permissions);
      expect([t.key, scope.get(key)]).toEqual([t.key, scope.get('POS_SELL')]);
    }
  });
});

describe('bölümler arası birleştirme izni', () => {
  it('masa birleştirebilen her hazır rolde aynı kapsamla vardır', () => {
    expect(moduleOfPermission('POS_MERGE_AREAS')).toBe('POS');
    for (const t of ROLE_TEMPLATES) {
      const scope = new Map(t.permissions);
      expect([t.key, scope.get('POS_MERGE_AREAS')]).toEqual([t.key, scope.get('POS_MERGE_TABLE')]);
    }
  });
});

describe('satış ekranı izin ayrıntısı (Kardo eşlemesi)', () => {
  it('adisyon iptali ve fiş yeniden yazdırma katalogda, POS modülüne bağlı', () => {
    for (const key of ['POS_TICKET_CANCEL', 'POS_REPRINT']) {
      expect(PERMISSIONS.some((p) => p.key === key)).toBe(true);
      expect(moduleOfPermission(key)).toBe('POS');
    }
  });

  it('kalem iptali olan hazır rolde adisyon iptali de var; satış yapan her hazır rolde fiş yeniden yazdırma var', () => {
    for (const t of ROLE_TEMPLATES.filter((x) => !x.isOwner)) {
      const keys = new Set(t.permissions.map(([p]) => p));
      if (keys.has('POS_VOID')) expect([t.key, keys.has('POS_TICKET_CANCEL')]).toEqual([t.key, true]);
      if (keys.has('POS_SELL')) expect([t.key, keys.has('POS_REPRINT')]).toEqual([t.key, true]);
    }
    // Vardiya sorumlusu ve personel adisyonu kendi başına iptal edemez (onayla yapar).
    for (const key of ['SHIFT_LEAD', 'STAFF']) {
      expect(ROLE_TEMPLATES.find((t) => t.key === key)!.permissions.some(([p]) => p === 'POS_TICKET_CANCEL')).toBe(false);
    }
  });
});

describe('rezervasyon izinleri', () => {
  it('Rezervasyon modülüne bağlı; göçteki eşlemeyle aynı dağılım', () => {
    // Göç: garson atayabilen rezervasyon alır, satış ekranını yöneten gelmeme geçmişini görür.
    for (const [key, source] of [['POS_RESERVATION', 'POS_ASSIGN_WAITER'], ['POS_GUEST_HISTORY', 'POS_MANAGE']] as const) {
      expect(moduleOfPermission(key)).toBe('RESERVATION');
      for (const t of ROLE_TEMPLATES) {
        const scope = new Map(t.permissions);
        expect([t.key, key, scope.get(key)]).toEqual([t.key, key, scope.get(source)]);
      }
    }
  });

  it('vardiya sorumlusu rezervasyonu yönetir ama gelmeme geçmişini görmez; personel ikisini de görmez', () => {
    const has = (key: string) => (['POS_RESERVATION', 'POS_GUEST_HISTORY'] as const).map((p) => ROLE_TEMPLATES.find((t) => t.key === key)!.permissions.some(([k]) => k === p));
    expect([has('SHIFT_LEAD'), has('STAFF'), has('BRANCH_MANAGER')]).toEqual([[true, false], [false, false], [true, true]]);
  });
});

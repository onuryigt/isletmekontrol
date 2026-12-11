import { describe, expect, it } from 'vitest';

import { ownerAccess, staffAccess } from '../test/fakeApi';
import { accountStatusText, homePath, isManager } from './permissions';

describe('yetkiye göre yönlendirme', () => {
  it('hesap sahibi ve yöneticiler panele, personel mobil görünüme gider', () => {
    expect(homePath(ownerAccess())).toBe('/panel');
    expect(homePath(staffAccess())).toBe('/m');
    const lead = staffAccess();
    lead.permissions.MEMBER_VIEW = 'BRANCH';
    expect(isManager(lead)).toBe(true);
    const shiftLead = staffAccess();
    shiftLead.permissions.TASK_MANAGE = 'BRANCH';
    expect(isManager(shiftLead)).toBe(true);
  });

  it('hesap durumunu açıklar', () => {
    const now = new Date('2026-12-11T10:00:00Z');
    expect(accountStatusText('TRIAL', '2026-12-20T10:00:00Z', now)).toBe('Denemenin bitmesine 9 gün var');
    expect(accountStatusText('TRIAL', '2026-12-01T10:00:00Z', now)).toBe('Deneme süresi bitti');
    expect(accountStatusText('READ_ONLY', null, now)).toContain('Salt okunur');
  });
});

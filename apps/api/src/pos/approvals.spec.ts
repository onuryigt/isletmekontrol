import { actionOfCommand, actionOfEvent, clampRequestedAt, decodeCursor, encodeCursor, localDate, median, previewRules, resolveRule, startOfLocalDay, suspiciousFlags } from './approvals';

describe('POS-4b onay kuralı çözümü (şube kuralı işletme kuralını ezer)', () => {
  const rules = [
    { action: 'TREAT', branchId: null, enabled: false, threshold: 0 },
    { action: 'TREAT', branchId: 'A', enabled: true, threshold: 0 },
    { action: 'DISCOUNT', branchId: null, enabled: true, threshold: 5_000 },
    { action: 'DISCOUNT', branchId: 'B', enabled: false, threshold: 0 },
  ];

  it('uzaktan ayardaki açık veya kapalı kural yalnız ilgili işlemi ezer', () => {
    const overrides = [{ action: 'TREAT', enabled: false, threshold: 0 }, { action: 'WASTE', enabled: true, threshold: 800 }];
    expect(resolveRule(rules, 'TREAT', 'A', overrides)).toEqual({ enabled: false, threshold: 0, scope: 'BRANCH' });
    expect(resolveRule(rules, 'WASTE', 'A', overrides)).toEqual({ enabled: true, threshold: 800, scope: 'BRANCH' });
    expect(resolveRule(rules, 'DISCOUNT', 'A', overrides)).toEqual({ enabled: true, threshold: 5_000, scope: 'BUSINESS' });
    expect(resolveRule(rules, 'TREAT', 'A', [])).toEqual({ enabled: true, threshold: 0, scope: 'BRANCH' });
  });

  it('şube kuralı varsa o geçer; yoksa işletme kuralı; hiçbiri yoksa null', () => {
    expect(resolveRule(rules, 'TREAT', 'A')).toMatchObject({ enabled: true, threshold: 0, scope: 'BRANCH' });
    expect(resolveRule(rules, 'TREAT', 'B')).toMatchObject({ enabled: false, scope: 'BUSINESS' });
    expect(resolveRule(rules, 'DISCOUNT', 'A')).toMatchObject({ enabled: true, threshold: 5_000, scope: 'BUSINESS' });
    // Şubede kapalı şube kuralı işletmenin açık kuralını ezer.
    expect(resolveRule(rules, 'DISCOUNT', 'B')).toMatchObject({ enabled: false, scope: 'BRANCH' });
    expect(resolveRule(rules, 'WASTE', 'A')).toBeNull();
  });
});

describe('karar süresi', () => {
  const now = new Date('2026-12-13T12:00:00Z');

  it('terminalin yolladığı istek zamanı [şimdi-2 sa, şimdi] aralığına kırpılır', () => {
    expect(clampRequestedAt('2026-12-13T11:59:30Z', now)).toEqual({ requestedAt: new Date('2026-12-13T11:59:30Z'), decisionMs: 30_000 });
    expect(clampRequestedAt('2026-12-13T08:00:00Z', now)).toEqual({ requestedAt: new Date('2026-12-13T10:00:00Z'), decisionMs: 2 * 3_600_000 });
    expect(clampRequestedAt('2026-12-13T12:05:00Z', now)).toEqual({ requestedAt: now, decisionMs: 0 });
  });

  it('yoksa ya da bozuksa boş', () => {
    expect(clampRequestedAt(undefined, now)).toBeNull();
    expect(clampRequestedAt('dün', now)).toBeNull();
  });

  it('medyan: tek ve çift sayıda; boşta null', () => {
    expect(median([5, 1, 3])).toBe(3);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(median([])).toBeNull();
  });
});

describe('olay → onay kuralı işlemi', () => {
  it('taslak kalem işlemleri ve tutarsız olaylar sayılmaz', () => {
    expect(actionOfEvent({ type: 'VOID_LINE', amount: 3_000, payload: { kind: 'VOID' } })).toBe('LINE_VOID');
    expect(actionOfEvent({ type: 'VOID_LINE', amount: null, payload: { kind: 'DRAFT' } })).toBeNull();
    expect(actionOfEvent({ type: 'VOID_LINE', amount: 3_000, payload: { kind: 'DRAFT' } })).toBeNull();
    expect(actionOfEvent({ type: 'WASTE_LINE', amount: 1_000, payload: {} })).toBe('WASTE');
    expect(actionOfEvent({ type: 'TREAT', amount: 2_000, payload: {} })).toBe('TREAT');
    expect(actionOfEvent({ type: 'DISCOUNT', amount: 500, payload: {} })).toBe('DISCOUNT');
    expect(actionOfEvent({ type: 'SERVICE_CHARGE', amount: 1_500, payload: { action: 'REMOVE' } })).toBe('DISCOUNT');
    expect(actionOfEvent({ type: 'PRICE_OVERRIDE', amount: 2_000, payload: {} })).toBe('PRICE_DROP');
    expect(actionOfEvent({ type: 'PRICE_OVERRIDE', amount: null, payload: {} })).toBeNull();
    expect(actionOfEvent({ type: 'CANCEL_TICKET', amount: 9_000, payload: {} })).toBe('TICKET_CANCEL');
    expect(actionOfEvent({ type: 'CANCEL_TICKET', amount: null, payload: {} })).toBeNull();
    expect(actionOfEvent({ type: 'UNTREAT', amount: null, payload: {} })).toBeNull();
    expect(actionOfEvent({ type: 'ADD_ITEM', amount: null, payload: {} })).toBeNull();
  });

  it('PIN hatası kaydındaki komut türü onay işlemine çevrilir', () => {
    expect(actionOfCommand('VOID_LINE')).toBe('LINE_VOID');
    expect(actionOfCommand('WASTE_LINE')).toBe('WASTE');
    expect(actionOfEvent({ type: 'UNTREAT', amount: 500, payload: {} })).toBe('TREAT');
    expect(actionOfEvent({ type: 'REMOVE_DISCOUNT', amount: 500, payload: {} })).toBe('DISCOUNT');
    expect(actionOfCommand('REMOVE_DISCOUNT')).toBe('DISCOUNT');
    expect(actionOfCommand('UNTREAT')).toBe('TREAT');
    expect(actionOfCommand('SERVICE_CHARGE')).toBe('DISCOUNT');
    expect(actionOfCommand('PRICE_OVERRIDE')).toBe('PRICE_DROP');
    expect(actionOfCommand('CANCEL_TICKET')).toBe('TICKET_CANCEL');
    expect(actionOfCommand('UNDO_MERGE')).toBe('MERGE');
    expect(actionOfCommand('LINE_VOID')).toBe('LINE_VOID');
  });
});

describe('"son 30 günde kaç işlem onaya düşerdi" önizlemesi', () => {
  const ev = (action: string, amount: number, actorId: string, branchId = 'A') => ({ action, amount, actorId, actorName: actorId.toUpperCase(), branchId });
  const events = [
    ev('TREAT', 2_000, 'ali'),
    ev('TREAT', 2_000, 'ali'),
    ev('TREAT', 30_000, 'can'),
    ev('TREAT', 9_000, 'veli', 'B'),
    ev('DISCOUNT', 1_000, 'ali'),
    ev('DISCOUNT', 12_000, 'can'),
    ev('DISCOUNT', 12_000, 'can', 'B'),
  ];
  const current = [
    { action: 'DISCOUNT', branchId: null, enabled: true, threshold: 10_000 },
    { action: 'DISCOUNT', branchId: 'B', enabled: false, threshold: 0 },
  ];

  it('işletme geneli taslak: mevcut kurallarla karşılaştırır; şube kuralı olan şube etkilenmez', () => {
    const r = previewRules({ events, current, proposed: [{ action: 'TREAT', enabled: true, threshold: 5_000 }, { action: 'DISCOUNT', enabled: true, threshold: 0 }], branchId: null, days: 30 });
    const treat = r.find((x) => x.action === 'TREAT')!;
    expect(treat.current).toMatchObject({ count: 0, amount: 0 });
    expect(treat.proposed).toMatchObject({ count: 2, amount: 39_000, perDay: 0.1 });
    expect(treat.proposed.topStaff).toEqual([
      { membershipId: 'can', name: 'CAN', count: 1, amount: 30_000 },
      { membershipId: 'veli', name: 'VELI', count: 1, amount: 9_000 },
    ]);
    const disc = r.find((x) => x.action === 'DISCOUNT')!;
    // B'nin kapalı şube kuralı yeni işletme kuralına rağmen geçer.
    expect(disc.current).toMatchObject({ count: 1, amount: 12_000 });
    expect(disc.proposed).toMatchObject({ count: 2, amount: 13_000 });
    expect(disc.delta).toEqual({ count: 1, amount: 1_000 });
  });

  it('önizlemede uzaktan şube eşiği hem kayıtlı hem taslak kuraldan önce gelir', () => {
    const overrides = new Map([['B', [{ action: 'DISCOUNT', enabled: true, threshold: 12_000 }]]]);
    const proposed = [{ action: 'DISCOUNT', enabled: false, threshold: 0 }];
    const [result] = previewRules({ events, current, proposed, overrides, branchId: 'B', days: 30 });
    expect(result.current.count).toBe(1);
    expect(result.proposed.count).toBe(1);
  });

  it('şube taslağı yalnız o şubenin olaylarını sayar ve şube kuralı olur', () => {
    const r = previewRules({ events, current, proposed: [{ action: 'DISCOUNT', enabled: true, threshold: 0 }], branchId: 'B', days: 30 });
    expect(r.map((x) => x.action)).toEqual(['DISCOUNT']);
    expect(r[0].current.count).toBe(0);
    expect(r[0].proposed).toMatchObject({ count: 1, amount: 12_000 });
  });

  it('kapalı kural hiçbir şeyi düşürmez; en çok 3 personel', () => {
    const many = ['a', 'b', 'c', 'd'].flatMap((p, i) => Array.from({ length: i + 1 }, () => ev('WASTE', 100, p)));
    const r = previewRules({ events: many, current: [], proposed: [{ action: 'WASTE', enabled: true, threshold: 0 }, { action: 'TREAT', enabled: false, threshold: 0 }], branchId: null, days: 30 });
    expect(r.find((x) => x.action === 'WASTE')!.proposed.topStaff.map((s) => s.membershipId)).toEqual(['d', 'c', 'b']);
    expect(r.find((x) => x.action === 'TREAT')!.proposed.count).toBe(0);
  });
});

describe('şüpheli işaretleri (işlem günlüğüyle aynı kurallar)', () => {
  it('iptal, büyük indirim, fiyat düşüşü, tekrarlanan iptal', () => {
    expect(suspiciousFlags({ type: 'CANCEL_TICKET', amount: 100, payload: {} }, 0)).toEqual(['CANCEL_SENT']);
    expect(suspiciousFlags({ type: 'DISCOUNT', amount: 100, payload: { percent: 30 } }, 0)).toEqual(['LARGE_DISCOUNT']);
    expect(suspiciousFlags({ type: 'DISCOUNT', amount: 100, payload: { percent: 29 } }, 0)).toEqual([]);
    expect(suspiciousFlags({ type: 'PRICE_OVERRIDE', amount: 100, payload: { from: 1000, to: 700 } }, 0)).toEqual(['PRICE_DROP']);
    expect(suspiciousFlags({ type: 'VOID_LINE', amount: 100, payload: {} }, 5)).toEqual(['REPEATED_VOID']);
    expect(suspiciousFlags({ type: 'VOID_LINE', amount: 100, payload: {} }, 4)).toEqual([]);
  });
});

describe('sayfa imleci', () => {
  it('gidiş-dönüş; bozuk imleç null', () => {
    const at = new Date('2026-12-13T10:00:00.123Z');
    expect(decodeCursor(encodeCursor(at, '7b1f6c1e-0000-4000-8000-000000000001'))).toEqual({ at, id: '7b1f6c1e-0000-4000-8000-000000000001' });
    expect(decodeCursor('bozuk')).toBeNull();
  });
});

describe('yerel gün', () => {
  it('İstanbul gününün başı UTC 21:00 (önceki gün)', () => {
    expect(startOfLocalDay('Europe/Istanbul', new Date('2026-12-13T10:00:00Z')).toISOString()).toBe('2026-12-12T21:00:00.000Z');
    expect(startOfLocalDay('Europe/Istanbul', new Date('2026-12-13T22:30:00Z')).toISOString()).toBe('2026-12-13T21:00:00.000Z');
    expect(localDate('Europe/Istanbul')(new Date('2026-12-13T22:30:00Z'))).toBe('2026-12-14');
  });
});

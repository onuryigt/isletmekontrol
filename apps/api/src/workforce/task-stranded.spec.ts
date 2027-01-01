import { awayReason, type DayFacts, type DayRecord, type DayShift, takeovers } from './task-stranded';

const at = (hm: string) => new Date(`2026-12-15T${hm}:00Z`);
const shift = (a: string, b: string, membershipId = 'p', branchId = 'b'): DayShift => ({ membershipId, branchId, startsAt: at(a), endsAt: at(b) });
const rec = (a: string, b: string | null, membershipId = 'p', branchId = 'b'): DayRecord => ({ membershipId, branchId, clockInAt: at(a), clockOutAt: b ? at(b) : null });
const facts = (now: string, x: Partial<DayFacts> = {}): DayFacts => ({ now: at(now), planned: true, clocked: true, graceMs: 5 * 60_000, known: [], ...x });
const why = (shifts: DayShift[], records: DayRecord[], now: string, due = '18:00', x: Partial<DayFacts> = {}, leave = false) => awayReason(shifts, records, leave ? { membershipId: 'p', until: '2026-12-17' } : undefined, at(due), facts(now, { known: records, ...x }))?.kind ?? null;

describe('sahibi bugün olmayan görev', () => {
  it('izinli, gelmemiş, çıkmış ve bugün vardiyasız ayrılır', () => {
    expect(why([shift('09:00', '17:00')], [], '10:00', '18:00', {}, true)).toBe('LEAVE');
    expect(why([shift('09:00', '17:00')], [], '10:00')).toBe('NO_SHOW');
    expect(why([shift('09:00', '13:00')], [rec('09:00', '13:02')], '14:00')).toBe('OUT');
    expect(why([], [rec('09:00', '13:02')], '14:00')).toBe('OUT');
    expect(why([], [], '10:00')).toBe('OFF');
  });
  it('içeride olan, molaya çıkan ve son zamandan önce gelecek olan yazılmaz', () => {
    expect(why([], [rec('09:00', null)], '10:00', '18:00', {}, true)).toBeNull();
    expect(why([shift('09:00', '17:00')], [rec('09:00', '12:00')], '12:20')).toBeNull();
    expect(why([shift('14:00', '22:00')], [], '10:00')).toBeNull();
    expect(why([shift('09:00', '17:00')], [], '09:03')).toBeNull();
    // Görev gecikmiş ama kişi bugün daha gelecek.
    expect(why([shift('14:00', '22:00')], [], '10:00', '08:00')).toBeNull();
  });
  it('çıkışını unutan gelmiş sayılır; saatlik izinli izni bitene dek beklenir', () => {
    expect(why([shift('09:00', '17:00')], [], '16:00', '18:00', { known: [rec('08:55', '08:55')] })).toBeNull();
    const hours = { from: at('08:00'), to: at('11:00'), until: '2026-12-15' };
    expect(why([shift('09:00', '17:00')], [], '10:30', '18:00', { hours })).toBeNull();
    expect(why([shift('09:00', '17:00')], [], '11:10', '18:00', { hours })).toBe('NO_SHOW');
    // İzin vardiyanın tamamını kaplıyorsa gelmesi beklenmez.
    expect(why([shift('09:00', '11:00')], [], '10:00', '18:00', { hours })).toBe('LEAVE');
    expect(why([shift('09:00', '11:00'), shift('15:00', '20:00')], [], '10:00', '18:00', { hours })).toBeNull();
  });
  it('planı ya da giriş çıkışı kullanmayan işletmede tahmin yürütülmez', () => {
    expect(why([], [], '10:00', '18:00', { planned: false })).toBeNull();
    expect(why([shift('09:00', '17:00')], [], '10:00', '18:00', { clocked: false })).toBeNull();
  });
  it('önce içeride olan, aynı rolde ve az işi olan önerilir; kimse yoksa son zamandan önce gelecek olan', () => {
    const people = ['a', 'b', 'c', 'd', 'p', 'z'].map((id) => ({ membershipId: id, personName: id, roleId: id === 'c' ? 'r2' : 'r1' }));
    const x = { ownerId: 'p', roleId: 'r1', branchId: 'b', dueAt: at('18:00'), now: at('10:00'), onLeave: new Set(['z']), load: new Map([['a', 3]]) };
    const records = [rec('09:00', null, 'a'), rec('09:00', null, 'b'), rec('09:00', null, 'c'), rec('09:00', null, 'd', 'öteki'), rec('09:00', null, 'z')];
    expect(takeovers(people, { ...x, shifts: [shift('12:00', '20:00', 'd')], records }).map((t) => [t.membershipId, t.presence, t.openTasks])).toEqual([['b', 'HERE', 0], ['a', 'HERE', 3], ['c', 'HERE', 0]]);
    expect(takeovers(people, { ...x, has: new Set(['b']), shifts: [], records }).map((t) => t.membershipId)).toEqual(['a', 'c']);
    expect(takeovers(people, { ...x, shifts: [shift('12:00', '20:00', 'd'), shift('19:00', '23:00', 'a')], records: [] })).toEqual([{ membershipId: 'd', personName: 'd', presence: 'COMING', startsAt: at('12:00'), openTasks: 0 }]);
  });
});

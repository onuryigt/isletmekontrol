import type { AttendanceMe, Shift } from '../src/api/types';
import { attendanceBranch } from '../src/lib/attendanceBranch';

const now = new Date('2026-12-01T21:05:00Z'); // 2 December in Istanbul
const branches = ['a','b'].map(id => ({ id, name:id, businessName:'Kafe', timezone:'Europe/Istanbul', requiresLocation:false, radiusM:null }));
const shift = (branchId:string, hour:number): Shift => ({
  branchId, id: branchId+hour, branchName:branchId, membershipId:'m', personName:'Ali', note:null,
  startsAt: new Date(+now + hour * 3600000).toISOString(),
  endsAt: new Date(+now + (hour + 2) * 3600000).toISOString(),
});
function choose(upcomingShifts: Shift[], suggestedBranchId?: string | null, manual = '') {
  const data: AttendanceMe = {open:null,recent:[],branches,upcomingShifts,suggestedBranchId};
  return attendanceBranch(data,manual,now)?.id;
}
it('gece yarısını aşan tek etkin vardiyayı, sonraki vardiyadan önce seçer',()=>{
  expect(choose([shift('b',-1),shift('a',3)])).toBe('b');
});
it('şube saatinde bugünkü tek şubeyi bulur, yarınki ve bitmiş vardiyayı seçmez',()=>{
  expect(choose([shift('a',5),shift('a',9),shift('b',25)])).toBe('a');
  expect(choose([shift('a',-2),shift('b',24)])).toBeUndefined();
});
it('birden çok olasılıkta, izin dışı şube veya sunucunun boş önerisinde seçim yapmaz',()=>{
  expect(choose([shift('a',0),shift('b',-1)])).toBeUndefined();
  expect(choose([shift('a',1),shift('b',8)])).toBeUndefined();
  expect(choose([shift('other',0)])).toBeUndefined();
  expect(choose([shift('a',0)],'other')).toBeUndefined();
  expect(choose([shift('a',0)],null)).toBeUndefined();
});
it('sunucunun geçici görevlendirmesini ve yetkili elle seçimi korur',()=>{
  expect(choose([shift('a',0)],'b')).toBe('b');
  expect(choose([shift('a',0)],'b','a')).toBe('a');
  expect(choose([],'b','other')).toBeUndefined();
});

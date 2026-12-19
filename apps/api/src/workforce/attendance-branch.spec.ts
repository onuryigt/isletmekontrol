import { attendanceBranch } from './attendance-branch';
const now = new Date('2026-12-18T22:00Z'); // İstanbul'da 19 Aralık 01.00
const at = (hours:number) => new Date(+now + hours*3600000);
const places = [{id:'a',timezone:'Europe/Istanbul'}, {id:'b',timezone:'Europe/Istanbul'}];
const shift = (branchId:string, start:number, end:number) => ({branchId, startsAt:at(start), endsAt:at(end)});
const pick = (...plans:ReturnType<typeof shift>[]) => attendanceBranch(places,plans,now);

it('tek şube, boş görev ve yetkisiz şube',()=>{
  expect(attendanceBranch([],[],now)).toBeNull();
  expect(attendanceBranch(places.slice(1),[],now)).toBe('b');
  expect(pick(shift('foreign',-1,3))).toBeNull();
  expect(pick()).toBeNull();
});
it('gece vardiyasına öncelik verir, bitiş anında sıradaki şubeye geçer',()=>{
  expect(pick(shift('a',4,5),shift('b',-4,1))).toBe('b');
  expect(pick(shift('a',4,5),shift('b',-4,0))).toBe('a');
  expect(pick(shift('a',0,3),shift('b',-2,1))).toBeNull();
});
it('şubenin yerel gününe bakar, aynı şubedeki iki vardiyada seçim istemez',()=>{
  expect(pick(shift('a',4,5),shift('a',7,8))).toBe('a');
  expect(pick(shift('b',4,5),shift('a',7,8))).toBeNull();
  expect(pick(shift('a',23,24))).toBeNull();
  expect(pick(shift('a',-3,-1))).toBeNull();
});

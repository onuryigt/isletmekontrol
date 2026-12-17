import 'reflect-metadata';
import { inRollout } from './pos-rollout.controller';

describe('Kasa yayın kademeleri', () => {
  it('pilot hesapları her aktif kademede içerir, duraklatma ve tanımsız kademede kapatır', () => {
    for (const stage of ['pilot','10','100']) expect(inRollout('id',stage,true)).toBe(true);
    expect(inRollout('id','pilot',false)).toBe(false);
    expect(inRollout('id','100',false)).toBe(true);
    for (const stage of ['paused','unknown']) expect(inRollout('id',stage,true)).toBe(false);
  });

  it('aynı hesabı her yenilemede aynı dilime yerleştirir', () => {
    const accounts = Array.from({length:10000},(_,i) => 'T-'+i);
    const included = accounts.filter(id => inRollout(id,'10',false));
    expect(included.length).toBeGreaterThan(800);
    expect(included.length).toBeLessThan(1200);
    expect(included).toEqual(accounts.filter(id => inRollout(id.toLowerCase(),'10',false)));
  });
});

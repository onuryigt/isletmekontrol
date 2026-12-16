import { describe, expect, it } from 'vitest';
import { editNote } from './editNote';

describe('editNote', () => {
  it('seçimi Türkçe metinle değiştirir ve UTF-16 imleci döndürür', () => {
    expect(editNote('Az şeker', 3, 8, 'sütlü')).toEqual({ value: 'Az sütlü', cursor: 8 });
  });
  it('birleşik karakteri ve aile emojisini tek adımda siler ve geçer', () => {
    const value = 'a' + 'e\u0301' + '👨‍👩‍👧‍👦' + 'b';
    const familyEnd = value.length - 1;
    expect(editNote(value, familyEnd, familyEnd, 'back')).toEqual({ value: 'ae\u0301b', cursor: 3 });
    expect(editNote(value, 3, 3, 'left').cursor).toBe(1);
    expect(editNote(value, 3, 3, 'right').cursor).toBe(familyEnd);
  });
  it('seçimi siler ve oklar seçimin uygun ucuna gider', () => {
    expect(editNote('abcde', 1, 4, 'back')).toEqual({ value: 'ae', cursor: 1 });
    expect(editNote('abcde', 1, 4, 'left').cursor).toBe(1);
    expect(editNote('abcde', 1, 4, 'right').cursor).toBe(4);
  });
  it('UTF-16 sınırında karakteri bölmez ve seçimin açtığı yeri kullanır', () => {
    expect(editNote('ab', 1, 1, '😀x', 4)).toEqual({ value: 'a😀b', cursor: 3 });
    expect(editNote('abcd', 1, 3, '😀x', 4)).toEqual({ value: 'a😀d', cursor: 3 });
    expect(editNote('ab', 1, 1, '😀', 3)).toEqual({ value: 'ab', cursor: 1 });
  });
  it('uçlarda güvenli çalışır ve aralıkları sınırlar', () => {
    expect(editNote('abc', 0, 0, 'back')).toEqual({ value: 'abc', cursor: 0 });
    expect(editNote('abc', 99, 99, 'right').cursor).toBe(3);
    expect(editNote('abc', -4, 99, '!')).toEqual({ value: '!', cursor: 1 });
  });
});

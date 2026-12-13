import { describe, expect, it } from 'vitest';

import { audienceCount } from '../pages/panel/AckDocumentEditor';
import { ackOptions } from '../test/ackFixtures';
import { BRANCH_ID, BUSINESS_ID, STAFF_ROLE } from '../test/fakeApi';
import { emptyAudience, fmtBytes, fmtWait, parseBody, shortHash } from './ackDocuments';

describe('belge onayı yardımcıları', () => {
  it('metni başlık, madde ve paragraflara ayırır; HTML yorumlanmaz', () => {
    expect(parseBody('# Giriş\nBirinci satır\nikinci satır\n\n- bir\n- iki\nSon paragraf <b>kalın</b>')).toEqual([
      { kind: 'heading', text: 'Giriş' },
      { kind: 'paragraph', text: 'Birinci satır\nikinci satır' },
      { kind: 'list', items: ['bir', 'iki'] },
      { kind: 'paragraph', text: 'Son paragraf <b>kalın</b>' },
    ]);
    expect(parseBody('')).toEqual([]);
    // "#etiket" ya da "-5" başlık ve madde sayılmaz.
    expect(parseBody('#etiket\n-5 derece')).toEqual([{ kind: 'paragraph', text: '#etiket\n-5 derece' }]);
  });

  it('boyut, bekleme süresi ve özet kısaltması', () => {
    expect(fmtBytes(900)).toBe('900 B');
    expect(fmtBytes(20_480)).toBe('20 KB');
    expect(fmtBytes(2_621_440)).toBe('2,5 MB');
    expect(fmtWait(320)).toBe('5 saat 20 dakika');
    expect(fmtWait(120)).toBe('2 saat');
    expect(fmtWait(45)).toBe('45 dakika');
    expect(shortHash('abcdef0123456789')).toBe('abcdef012345…');
    expect(shortHash(null)).toBe('');
  });

  it('hedef kitle önizlemesi sunucudaki kuralla aynı sayar', () => {
    const a = emptyAudience();
    expect(audienceCount(a, ackOptions)).toBe(0);
    // Herkes: hesap sahibi sayılmaz.
    expect(audienceCount({ ...a, all: true }, ackOptions)).toBe(2);
    // Adıyla seçilen hesap sahibi dahil olur.
    expect(audienceCount({ ...a, all: true, membershipIds: ['m-owner'] }, ackOptions)).toBe(3);
    expect(audienceCount({ ...a, branchIds: [BRANCH_ID] }, ackOptions)).toBe(2);
    expect(audienceCount({ ...a, businessIds: [BUSINESS_ID], roleIds: [STAFF_ROLE] }, ackOptions)).toBe(2);
    expect(audienceCount({ ...a, branchIds: ['baska-sube'] }, ackOptions)).toBe(0);
    expect(audienceCount({ ...a, roleIds: ['baska-rol'], membershipIds: ['m-ali'] }, ackOptions)).toBe(1);
  });
});

import { isRelevant, noteState, notifyAudience, RELATED_PATH_RE, slugify } from './release-notes';

describe('yenilikler', () => {
  it('Türkçe başlıktan adres parçası', () => {
    expect(slugify('Stok sayımı geldi!')).toBe('stok-sayimi-geldi');
    expect(slugify('Çğıöşü İŞ')).toBe('cgiosu-is');
    expect(slugify('  ---  ')).toBe('yenilik');
    expect(slugify('a'.repeat(100))).toHaveLength(70);
  });

  it('ilgili sayfa yalnızca panel içi yol', () => {
    expect(RELATED_PATH_RE.test('/panel/stok/genel')).toBe(true);
    expect(RELATED_PATH_RE.test('/panel/fisler?bas=2026-01-01')).toBe(true);
    expect(RELATED_PATH_RE.test('https://dis.site')).toBe(false);
    expect(RELATED_PATH_RE.test('/panel/<script>')).toBe(false);
  });

  it('durum, ilgi ve bildirim kitlesi', () => {
    const now = new Date('2026-12-10T10:00:00Z');
    expect(noteState({ publishedAt: null, archivedAt: null }, now)).toBe('DRAFT');
    expect(noteState({ publishedAt: new Date('2026-12-11T00:00:00Z'), archivedAt: null }, now)).toBe('SCHEDULED');
    expect(noteState({ publishedAt: new Date('2026-12-01T00:00:00Z'), archivedAt: null }, now)).toBe('PUBLISHED');
    expect(noteState({ publishedAt: now, archivedAt: now }, now)).toBe('ARCHIVED');
    expect(isRelevant(null, () => false)).toBe(true);
    expect(isRelevant('STOCK', (k) => k === 'STOCK')).toBe(true);
    expect(isRelevant('STOCK', () => false)).toBe(false);
    expect(notifyAudience({ breaking: true, scope: 'API', notify: false })).toBe('OWNERS');
    expect(notifyAudience({ breaking: false, scope: 'PANEL', notify: true })).toBe('PERMITTED');
    expect(notifyAudience({ breaking: false, scope: 'PANEL', notify: false })).toBeNull();
  });
});

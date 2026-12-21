/**
 * Seçim grubunun "geçici kapalı" durumu: koşulsuz zorunlu kapalı grup ürünü
 * satıştan düşürür; koşullu zorunlu kapalı grup yalnız koşulu seçilince
 * satışı reddeder.
 */
import { type CatalogGroup, type CatalogItem, pausedGroupBlocker, resolveSelection, SelectionError } from './selection';

const code = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    if (e instanceof SelectionError) return e.code;
    throw e;
  }
  return null;
};

const group = (id: string, extra: Partial<CatalogGroup> = {}): CatalogGroup => ({
  id,
  name: id,
  kind: 'OPTION',
  minSelect: 1,
  maxSelect: 1,
  allowRepeat: false,
  options: [{ id: `${id}-1`, name: `${id} 1`, priceDelta: 0, isDefault: false, active: true, saleKey: `k:${id}`, linked: false }],
  ...extra,
});
const closed = (id: string, extra: Partial<CatalogGroup> = {}) => group(id, { paused: true, options: group(id).options.map((o) => ({ ...o, active: false })), ...extra });
const item = (groups: CatalogGroup[]): CatalogItem => ({ id: 'i', name: 'Latte', kind: 'ITEM', price: 10000, taxRateBp: 1000, groups, slots: [] });

describe('seçim grubu geçici kapalı', () => {
  it('koşulsuz zorunlu kapalı grup ürünü kapatır ve adını söyler', () => {
    expect(pausedGroupBlocker([group('boy'), closed('süt')])).toBe('süt');
    expect(pausedGroupBlocker([group('boy')])).toBeNull();
  });

  it('kapalı porsiyon grubu en az seçimden bağımsız olarak zorunludur', () => {
    expect(pausedGroupBlocker([closed('boy', { kind: 'PORTION', minSelect: 0 })])).toBe('boy');
  });

  it('koşullu zorunlu kapalı grup ürünü kapatmaz', () => {
    expect(pausedGroupBlocker([group('tür'), closed('şurup', { showWhen: ['tür-1'] })])).toBeNull();
  });

  it('kapalı zorunlu grupla satış açıklamalı hatayla reddedilir', () => {
    const it = item([closed('Süt')]);
    expect(code(() => resolveSelection(it, {}))).toBe('POS_OPTION_PAUSED');
    try {
      resolveSelection(it, {});
    } catch (e) {
      expect((e as SelectionError).message).toBe('Latte şu an satılamıyor: "Süt" seçimi geçici kapalı.');
    }
    // Kapalı gruptan seçim gönderilirse seçenek seçilemez.
    expect(code(() => resolveSelection(it, { options: [{ optionId: 'Süt-1' }] }))).toBe('POS_OPTION_UNAVAILABLE');
  });

  it('koşullu kapalı grup koşul seçilmedikçe satışa engel değildir, seçilince reddeder', () => {
    const it = item([group('tür', { minSelect: 0, options: [{ id: 'buzlu', name: 'Buzlu', priceDelta: 0, isDefault: false, active: true, saleKey: 'k:b', linked: false }] }), closed('şurup', { showWhen: ['buzlu'] })]);
    expect(code(() => resolveSelection(it, { options: [] }))).toBeNull();
    expect(code(() => resolveSelection(it, { options: [{ optionId: 'buzlu' }] }))).toBe('POS_OPTION_PAUSED');
  });

  it('açık zorunlu grupta eksik seçim eski hatayı verir', () => {
    expect(code(() => resolveSelection(item([group('Süt')]), { options: [] }))).toBe('POS_OPTION_REQUIRED');
  });
});

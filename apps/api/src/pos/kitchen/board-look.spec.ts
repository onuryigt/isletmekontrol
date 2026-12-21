import { badgesOf, colorsOf, contrast, DEFAULT_BADGES, parseBadges, parseColors } from './board-look';

const code = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    return (e as { getResponse(): { code: string; message: string } }).getResponse();
  }
  return null;
};

describe('numaratör görünümü', () => {
  it('renkler: #RRGGBB, büyük harfe çevrilir; null tema renklerine döner', () => {
    expect(parseColors({ bg: '#101820', ink: '#f4f6f9', ready: '#69eda1' })).toEqual({ bg: '#101820', ink: '#F4F6F9', ready: '#69EDA1' });
    expect(parseColors(null)).toBeNull();
    expect(code(() => parseColors({ bg: 'red', ink: '#fff', ready: '#000' }))).toMatchObject({ code: 'POS_BOARD_LOOK_INVALID' });
    expect(code(() => parseColors('x'))).toMatchObject({ code: 'POS_BOARD_LOOK_INVALID' });
  });

  it('renkler: TV uzaktan okunsun diye yazı ve hazır rengi zemine karşı en az 3:1', () => {
    expect(code(() => parseColors({ bg: '#FFFFFF', ink: '#EEEEEE', ready: '#000000' }))?.message).toMatch(/Yazı rengi/);
    expect(code(() => parseColors({ bg: '#FFFFFF', ink: '#000000', ready: '#FFFF00' }))?.message).toMatch(/Hazır/);
    expect(contrast('#000000', '#FFFFFF')).toBeCloseTo(21, 0);
  });

  it('rozetler: eksikler varsayılanla dolar, boş etiket varsayılan ad olur', () => {
    const b = parseBadges({ placement: 'READY', items: { TAKEAWAY: { label: '  ', color: '#aa0000' }, DELIVERY: { enabled: false } } })!;
    expect(b.placement).toBe('READY');
    expect(b.items.TAKEAWAY).toEqual({ enabled: true, label: 'Gel-al', color: '#AA0000' });
    expect(b.items.DELIVERY).toEqual({ ...DEFAULT_BADGES.items.DELIVERY, enabled: false });
    expect(b.items.DINE_IN).toEqual(DEFAULT_BADGES.items.DINE_IN);
  });

  it('rozetler: geçersiz konum, bilinmeyen tür, uzun etiket, renk reddedilir', () => {
    for (const bad of [
      { placement: 'TOP' },
      { items: { QUICK: { enabled: true } } },
      { items: { TAKEAWAY: { label: 'x'.repeat(21) } } },
      { items: { TAKEAWAY: { color: 'blue' } } },
      { items: { TAKEAWAY: { enabled: 'evet' } } },
      { items: { TAKEAWAY: 3 } },
    ]) expect(code(() => parseBadges(bad))).toMatchObject({ code: 'POS_BOARD_LOOK_INVALID' });
  });

  it('saklanan değer bozuksa TV varsayılanla çizer (null ya da eski satır)', () => {
    expect(badgesOf(null)).toEqual(DEFAULT_BADGES);
    expect(badgesOf({ placement: 'X' })).toEqual(DEFAULT_BADGES);
    expect(colorsOf({ bg: 1 })).toBeNull();
  });
});

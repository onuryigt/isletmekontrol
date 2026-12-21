import { describe, expect, it } from 'vitest';
import { contrastRatio, POS_BOARD_COLORS } from '../design/tokens';
import { SOUNDS, SOUND_PATTERNS, soundLength, badgeFor, badgesOf, colorProblem, DEFAULT_BADGES, dominantFromPixels, MIN_CONTRAST, paletteOf, sampleColumns, suggestColors } from './boardLook';

it('palet: özel renk yoksa tema, geçersizse yine tema', () => {
  expect(paletteOf({ theme: 'LIGHT' })).toEqual({ bg: POS_BOARD_COLORS.LIGHT.bg, ink: POS_BOARD_COLORS.LIGHT.ink, ready: POS_BOARD_COLORS.LIGHT.ready });
  expect(paletteOf({ theme: 'LIGHT', colors: { bg: '#000000', ink: '#FFFFFF', ready: '#FFD166' } }).bg).toBe('#000000');
  expect(paletteOf({ theme: 'YOK', colors: { bg: 'kırmızı', ink: '#FFFFFF', ready: '#FFFFFF' } }).bg).toBe(POS_BOARD_COLORS.DARK.bg);
});

it('okunmayan renk çifti kaydetmeden önce yakalanır', () => {
  expect(colorProblem({ bg: '#FFFFFF', ink: '#000000', ready: '#0B6E3A' })).toBe('');
  expect(colorProblem({ bg: '#FFFFFF', ink: '#EEEEEE', ready: '#000000' })).toMatch(/Yazı/);
  expect(colorProblem({ bg: '#FFFFFF', ink: '#000000', ready: '#FFFF00' })).toMatch(/Hazır/);
  expect(colorProblem({ bg: '#FFF', ink: '#000000', ready: '#000000' })).toMatch(/#RRGGBB/);
});

it('logodan öneri her baskın renkte okunur palet verir', () => {
  for (const d of ['#0A2463', '#E63946', '#FFD166', '#2A9D8F', '#F1FAEE', '#111111']) {
    const c = suggestColors(d);
    expect(colorProblem(c)).toBe('');
    expect(contrastRatio(c.ready, c.bg)).toBeGreaterThanOrEqual(MIN_CONTRAST);
  }
  // Koyu marka rengi zemin olur.
  expect(suggestColors('#0A2463').bg).not.toBe('#101820');
});

it('baskın renk: saydam, beyaz, siyah ve gri pikseller sayılmaz', () => {
  const px = (r: number, g: number, b: number, a = 255) => [r, g, b, a];
  const data = [
    ...Array(10).fill(px(255, 255, 255)).flat(),
    ...Array(10).fill(px(0, 0, 0)).flat(),
    ...Array(10).fill(px(128, 128, 128)).flat(),
    ...Array(10).fill(px(200, 30, 30, 0)).flat(),
    ...Array(3).fill(px(20, 60, 200)).flat(),
    ...Array(2).fill(px(30, 160, 60)).flat(),
  ];
  expect(dominantFromPixels(data)).toBe('#143CC8');
  expect(dominantFromPixels(px(255, 255, 255))).toBeNull();
});

it('rozet: konuma ve açık/kapalıya göre', () => {
  const ready = { ticketId: 'a', number: '1', channel: 'TAKEAWAY' };
  expect(badgeFor(ready, 'ready', DEFAULT_BADGES)).toBeUndefined(); // varsayılan kapalı
  const all = badgesOf({ placement: 'ALL' });
  expect(badgeFor(ready, 'queued', all)?.label).toBe('Gel-al');
  const onlyReady = badgesOf({ placement: 'READY', items: { ...all.items, TAKEAWAY: { enabled: true, label: 'Al-götür', color: '#123456' } } });
  expect(badgeFor(ready, 'queued', onlyReady)).toBeUndefined();
  expect(badgeFor(ready, 'ready', onlyReady)?.label).toBe('Al-götür');
  expect(badgeFor({ ...ready, channel: 'QUICK' }, 'ready', all)).toBeUndefined();
  const off = badgesOf({ placement: 'ALL', items: { ...all.items, TAKEAWAY: { ...all.items.TAKEAWAY, enabled: false } } });
  expect(badgeFor(ready, 'ready', off)).toBeUndefined();
});

it('önizleme örnek verisi masa adı ve paket kipine uyar', () => {
  expect(sampleColumns({}).preparing.some(e => e.table)).toBe(false);
  expect(sampleColumns({ showTables: true }).preparing.find(e => e.channel === 'DINE_IN')?.table).toBeTruthy();
  expect(sampleColumns({ deliveryMode: 'STRIP' }).delivery?.[0].channel).toBe('DELIVERY');
  expect(sampleColumns({ deliveryMode: 'HIDDEN' }).ready.some(e => e.channel === 'DELIVERY')).toBe(false);
  expect(sampleColumns({}).ready.some(e => e.channel === 'DELIVERY')).toBe(true);
});

describe('k-cihaz: numaratör sesleri', () => {
  it('en az 8 ses var, her sesin deseni ve adı tanımlı, çalış süresi 2 sn altında', () => {
    const kinds = Object.keys(SOUNDS);
    expect(kinds.length).toBeGreaterThanOrEqual(8);
    expect(Object.keys(SOUND_PATTERNS).sort()).toEqual([...kinds].sort());
    for (const k of kinds) {
      const len = soundLength(k as keyof typeof SOUNDS);
      expect(len).toBeGreaterThan(0);
      expect(len).toBeLessThan(2);
    }
  });
});

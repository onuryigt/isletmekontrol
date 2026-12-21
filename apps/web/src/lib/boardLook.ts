/**
 * Numaratör görünümü (web, saf): tema + özel renkler, sipariş türü rozetleri,
 * "hazır" sesleri, logodan renk önerisi ve panel önizlemesi için örnek veri.
 * Sunucudaki karşılığı: apps/api/src/pos/kitchen/board-look.ts.
 */
import { contrastRatio, POS_BOARD_BADGE_COLORS, POS_BOARD_COLORS, POS_BOARD_SUGGEST } from '../design/tokens';
import { t as translate, tx } from '../i18n';

export interface BoardColors { bg: string; ink: string; ready: string }
export interface BoardBadge { enabled: boolean; label: string; color: string }
export type BadgeChannel = 'TAKEAWAY' | 'DINE_IN' | 'DELIVERY' | 'KIOSK';
export type BadgePlacement = 'ALL' | 'READY' | 'NONE';
export interface BoardBadges { placement: BadgePlacement; items: Record<BadgeChannel, BoardBadge> }
export type DeliveryMode = 'INLINE' | 'STRIP' | 'HIDDEN';
export type BoardSound = 'BELL' | 'CHIME' | 'DING' | 'TRIPLE' | 'DOORBELL' | 'MARIMBA' | 'ARPEGGIO' | 'FANFARE' | 'GONG' | 'SWEEP';

export interface BoardEntry { ticketId: string; number: string; channel?: string; table?: string; expiresAt?: string }
export interface BoardColumns { queued: BoardEntry[]; preparing: BoardEntry[]; ready: BoardEntry[]; delivery?: BoardEntry[] }
export interface BoardLook {
  theme: string;
  colors?: BoardColors | null;
  badges?: BoardBadges;
  showTables?: boolean;
  showLogo?: boolean;
  soundKind?: string;
  /** Ses düzeyi (%, 10–100) ve tekrar sayısı (1–3). */
  soundVolume?: number;
  soundRepeat?: number;
  deliveryMode?: string;
}

export const BADGE_CHANNELS: BadgeChannel[] = ['TAKEAWAY', 'DINE_IN', 'DELIVERY', 'KIOSK'];
export const DEFAULT_BADGES: BoardBadges = {
  placement: 'NONE',
  items: {
    TAKEAWAY: { enabled: true, label: tx('Gel-al'), color: POS_BOARD_BADGE_COLORS.TAKEAWAY },
    DINE_IN: { enabled: true, label: tx('Masada'), color: POS_BOARD_BADGE_COLORS.DINE_IN },
    DELIVERY: { enabled: true, label: tx('Paket'), color: POS_BOARD_BADGE_COLORS.DELIVERY },
    KIOSK: { enabled: true, label: tx('Kiosk'), color: POS_BOARD_BADGE_COLORS.KIOSK },
  },
};
export const BADGE_NAMES: Record<BadgeChannel, string> = { TAKEAWAY: tx('Gel-al'), DINE_IN: tx('Masalı'), DELIVERY: tx('Paket'), KIOSK: tx('Kiosk') };
export const PLACEMENTS: Record<BadgePlacement, string> = { NONE: tx('Rozet gösterme'), ALL: tx('Tüm sütunlarda'), READY: tx('Yalnız “Hazır”da') };
export const DELIVERY_MODES: Record<DeliveryMode, string> = { INLINE: tx('Diğer siparişlerle aynı sütunlarda'), STRIP: tx('Hazır olunca ayrı şeritte'), HIDDEN: tx('Gösterme') };
export const SOUNDS: Record<BoardSound, string> = {
  BELL: tx('Zil'), CHIME: tx('Çan (iki ton)'), DING: tx('Kısa “ding”'), TRIPLE: tx('Üç kısa bip'), DOORBELL: tx('Kapı zili (ding-dong)'), MARIMBA: tx('Marimba'),
  ARPEGGIO: tx('Yükselen üç nota'), FANFARE: tx('Kısa fanfar'), GONG: tx('Gong'), SWEEP: tx('Yükselen ıslık'),
};
export const SOUND_REPEATS: Record<string, string> = { 1: tx('Bir kez'), 2: tx('İki kez'), 3: tx('Üç kez') };
/** Uzaktan okunan büyük yazı için en az karşıtlık (WCAG, büyük metin). */
export const MIN_CONTRAST = 3;

const HEX = /^#[0-9a-fA-F]{6}$/;
export const isHex = (v: string) => HEX.test(v);

/** Tema renkleri; özel renk varsa onlar. */
export function paletteOf(look: Pick<BoardLook, 'theme' | 'colors'>): BoardColors {
  if (look.colors && isHex(look.colors.bg) && isHex(look.colors.ink) && isHex(look.colors.ready)) return look.colors;
  const t = POS_BOARD_COLORS[look.theme] ?? POS_BOARD_COLORS.DARK;
  return { bg: t.bg, ink: t.ink, ready: t.ready };
}

/** Kaydetmeden önce uyarı: okunmayan renk çifti (sunucu da reddeder). */
export function colorProblem(c: BoardColors): string {
  if (![c.bg, c.ink, c.ready].every(isHex)) return translate('Renkler #RRGGBB biçiminde olmalı.');
  if (contrastRatio(c.ink, c.bg) < MIN_CONTRAST) return translate('Yazı rengi zemin üzerinde okunmuyor.');
  if (contrastRatio(c.ready, c.bg) < MIN_CONTRAST) return translate('“Hazır” rengi zemin üzerinde okunmuyor.');
  return '';
}

/** Eksik/eski değeri tam rozet ayarına çevirir. */
export function badgesOf(b?: Partial<BoardBadges> | null): BoardBadges {
  const items = { ...DEFAULT_BADGES.items };
  for (const ch of BADGE_CHANNELS) if (b?.items?.[ch]) items[ch] = { ...DEFAULT_BADGES.items[ch], ...b.items[ch] };
  return { placement: b?.placement ?? DEFAULT_BADGES.placement, items };
}

/** Bu sütunda bu kaydın rozeti (yoksa undefined). */
export function badgeFor(entry: BoardEntry, column: 'queued' | 'preparing' | 'ready' | 'delivery', badges: BoardBadges): BoardBadge | undefined {
  if (badges.placement === 'NONE') return undefined;
  if (badges.placement === 'READY' && column !== 'ready' && column !== 'delivery') return undefined;
  const b = badges.items[entry.channel as BadgeChannel];
  return b?.enabled ? b : undefined;
}

// ---- Renk önerisi ----

const toHex = (r: number, g: number, b: number) => '#' + [r, g, b].map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('').toUpperCase();
const rgb = (hex: string) => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
function mix(hex: string, to: string, t: number) {
  const [a, b] = [rgb(hex), rgb(to)];
  return toHex(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t);
}
/** Rengi okunur olana dek zeminden uzaklaştırır (açığa ya da koyuya). */
function readableOn(color: string, bg: string): string {
  const { white, black } = POS_BOARD_SUGGEST;
  const toward = contrastRatio(white, bg) >= contrastRatio(black, bg) ? white : black;
  for (let t = 0; t <= 1.0001; t += 0.1) {
    const c = mix(color, toward, t);
    if (contrastRatio(c, bg) >= 4.5) return c;
  }
  return toward;
}

/**
 * Logonun baskın renginden okunur bir palet: koyu baskın renk zemin olur,
 * açık/canlı renk "hazır" vurgusu olur; her durumda karşıtlık sağlanır.
 */
export function suggestColors(dominant: string): BoardColors {
  if (!isHex(dominant)) return paletteOf({ theme: 'DARK' });
  const d = dominant.toUpperCase();
  const dark = contrastRatio(d, POS_BOARD_SUGGEST.white) >= 4.5;
  if (dark) {
    const bg = mix(d, POS_BOARD_SUGGEST.black, 0.35);
    return { bg, ink: POS_BOARD_SUGGEST.white, ready: readableOn(POS_BOARD_SUGGEST.ready, bg) };
  }
  const { bg, ink } = POS_BOARD_COLORS.DARK;
  return { bg, ink, ready: readableOn(d, bg) };
}

/** Pikselden baskın renk: saydam, neredeyse beyaz/siyah ve gri pikseller sayılmaz. */
export function dominantFromPixels(data: ArrayLike<number>): string | null {
  const buckets = new Map<string, { n: number; r: number; g: number; b: number }>();
  for (let i = 0; i + 3 < data.length; i += 4) {
    const [r, g, b, a] = [data[i], data[i + 1], data[i + 2], data[i + 3]];
    if (a < 128) continue;
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    if (max - min < 24 || max > 245 || max < 18) continue;
    const k = [r, g, b].map(v => v >> 5).join(',');
    const e = buckets.get(k) ?? { n: 0, r: 0, g: 0, b: 0 };
    e.n++; e.r += r; e.g += g; e.b += b;
    buckets.set(k, e);
  }
  let best: { n: number; r: number; g: number; b: number } | undefined;
  for (const e of buckets.values()) if (!best || e.n > best.n) best = e;
  return best ? toHex(best.r / best.n, best.g / best.n, best.b / best.n) : null;
}

/** Görselin baskın rengi (tarayıcıda, tuvalle). */
export async function dominantColor(src: string): Promise<string | null> {
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.src = src;
  await img.decode();
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size; canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.drawImage(img, 0, 0, size, size);
  return dominantFromPixels(ctx.getImageData(0, 0, size, size).data);
}

// ---- Sesler ----

let audio: AudioContext | undefined;
/**
 * Ses dosyası indirilmez: her ses Web Audio ile tarayıcıda üretilir.
 * Nota: [frekans Hz, başlangıç sn, süre sn, dalga, bitiş frekansı (kayma), düzey 0–1].
 */
type Note = [number, number, number, OscillatorType?, number?, number?];
export const SOUND_PATTERNS: Record<BoardSound, Note[]> = {
  BELL: [[880, 0, 0.5]],
  CHIME: [[660, 0, 0.35], [990, 0.3, 0.55]],
  DING: [[1320, 0, 0.25]],
  TRIPLE: [[880, 0, 0.12], [880, 0.18, 0.12], [880, 0.36, 0.12]],
  DOORBELL: [[784, 0, 0.45, 'triangle'], [622, 0.4, 0.7, 'triangle']],
  MARIMBA: [[523, 0, 0.18, 'triangle'], [659, 0.12, 0.18, 'triangle'], [784, 0.24, 0.35, 'triangle']],
  ARPEGGIO: [[587, 0, 0.16], [740, 0.14, 0.16], [880, 0.28, 0.16], [1175, 0.42, 0.4]],
  FANFARE: [[523, 0, 0.14, 'square', undefined, 0.5], [523, 0.16, 0.14, 'square', undefined, 0.5], [784, 0.32, 0.5, 'square', undefined, 0.5]],
  GONG: [[110, 0, 1.6, 'sine'], [220, 0, 1.2, 'sine', undefined, 0.5], [331, 0, 0.9, 'sine', undefined, 0.3]],
  SWEEP: [[600, 0, 0.45, 'sine', 1500]],
};
/** Tek çalışın süresi (sn): tekrarlar arasında kısa bir ara bırakılır. */
export const soundLength = (kind: BoardSound) => Math.max(...SOUND_PATTERNS[kind].map(([, at, dur]) => at + dur));

/** "Hazır" sesini çalar; tarayıcı bir dokunuştan önce sesi engelleyebilir. */
export function playBoardSound(kind?: string, volume = 80, repeat = 1) {
  if (typeof window === 'undefined' || !window.AudioContext) return;
  audio ??= new AudioContext();
  void audio.resume().catch(() => { });
  const k: BoardSound = (kind as BoardSound) in SOUND_PATTERNS ? kind as BoardSound : 'BELL';
  const level = 0.22 * Math.min(100, Math.max(10, volume)) / 100;
  const gap = soundLength(k) + 0.35;
  for (let r = 0; r < Math.min(3, Math.max(1, Math.round(repeat))); r++) {
    for (const [freq, at, dur, wave = 'sine', to, rel = 1] of SOUND_PATTERNS[k]) {
      const tone = audio.createOscillator();
      const gain = audio.createGain();
      const start = audio.currentTime + r * gap + at;
      tone.type = wave;
      tone.frequency.setValueAtTime(freq, start);
      if (to) tone.frequency.exponentialRampToValueAtTime(to, start + dur);
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, level * rel), start + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);
      tone.connect(gain).connect(audio.destination);
      tone.start(start);
      tone.stop(start + dur + 0.02);
    }
  }
}

/** Panel önizlemesi için örnek sütunlar (gerçek veri değildir). */
export function sampleColumns(look: Pick<BoardLook, 'showTables' | 'deliveryMode'>): BoardColumns {
  const e = (number: string, channel: string, table?: string): BoardEntry => ({ ticketId: number, number, channel, ...(look.showTables && table ? { table } : {}) });
  const cols: BoardColumns = {
    queued: [e('108', 'TAKEAWAY'), e('109', 'KIOSK')],
    preparing: [e('105', 'DINE_IN', translate('Bahçe 4')), e('106', 'TAKEAWAY')],
    ready: [e('103', 'TAKEAWAY'), e('102', 'DINE_IN', 'Salon 2')],
  };
  const paket = e('104', 'DELIVERY');
  if (look.deliveryMode === 'STRIP') cols.delivery = [paket];
  else if (look.deliveryMode !== 'HIDDEN') cols.ready.push(paket);
  return cols;
}

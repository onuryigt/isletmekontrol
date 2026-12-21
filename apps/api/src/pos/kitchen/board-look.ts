/**
 * Numaratör görünümü (saf): tema üstüne özel renkler, sipariş türü rozetleri
 * ve "hazır" sesi. Değerler JSON olarak saklanır; burada doğrulanır ve
 * eksikler varsayılanla doldurulur, böylece TV ekranı her zaman tam bir
 * görünüm alır.
 */
import { BadRequestException } from '@nestjs/common';
import { tmsg } from '../../i18n/msg';

/**
 * "Hazır" sesleri. Ses dosyası yoktur: TV tarayıcısı her sesi Web Audio ile
 * üretir (apps/web/src/lib/boardLook.ts). İlk dördü eski kayıtlardır; diğerleri
 * k-cihaz turunda eklendi (Kardo'da 7 seçenek).
 */
export const BOARD_SOUNDS = ['BELL', 'CHIME', 'DING', 'TRIPLE', 'DOORBELL', 'MARIMBA', 'ARPEGGIO', 'FANFARE', 'GONG', 'SWEEP'] as const;
export type BoardSound = (typeof BOARD_SOUNDS)[number];
/** Ses düzeyi (%) ve kaç kez çalınacağı: TV'de anons gürültülü salonda kaçmasın. */
export const BOARD_SOUND_VOLUME = { min: 10, max: 100, default: 80 } as const;
export const BOARD_SOUND_REPEAT = { min: 1, max: 3, default: 1 } as const;

/** Rozet hangi sütunlarda görünsün: tümünde, yalnız "Hazır"da, hiçbirinde. */
export const BADGE_PLACEMENTS = ['ALL', 'READY', 'NONE'] as const;
export type BadgePlacement = (typeof BADGE_PLACEMENTS)[number];

/** Rozet alabilen kanallar (hızlı satış rozetsiz). */
export const BADGE_CHANNELS = ['TAKEAWAY', 'DINE_IN', 'DELIVERY', 'KIOSK'] as const;
export type BadgeChannel = (typeof BADGE_CHANNELS)[number];

export interface BoardColors { bg: string; ink: string; ready: string }
export interface BoardBadge { enabled: boolean; label: string; color: string }
export interface BoardBadges { placement: BadgePlacement; items: Record<BadgeChannel, BoardBadge> }

export const DEFAULT_BADGES: BoardBadges = {
  placement: 'NONE',
  items: {
    TAKEAWAY: { enabled: true, label: 'Gel-al', color: '#E07A1F' },
    DINE_IN: { enabled: true, label: 'Masada', color: '#2E9E6B' },
    DELIVERY: { enabled: true, label: 'Paket', color: '#7C5CE0' },
    KIOSK: { enabled: true, label: 'Kiosk', color: '#2F7FD8' },
  },
};

const HEX = /^#[0-9a-fA-F]{6}$/;
const bad = (message: string) => new BadRequestException({ statusCode: 400, code: 'POS_BOARD_LOOK_INVALID', message });
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** sRGB göreli parlaklık (WCAG). */
export function luminance(hex: string): number {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}

export function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

/**
 * Özel renkler: üç renk de #RRGGBB olmalı; TV uzaktan okunacağı için yazı ve
 * "hazır" rengi zemine karşı en az 3:1 karşıtlık sağlamalı (büyük yazı, WCAG).
 * `null` tema renklerine döner.
 */
export function parseColors(input: unknown): BoardColors | null {
  if (input === null || input === undefined) return null;
  if (!isObj(input)) throw bad(tmsg('Renkler geçersiz.'));
  const out = {} as BoardColors;
  for (const k of ['bg', 'ink', 'ready'] as const) {
    const v = input[k];
    if (typeof v !== 'string' || !HEX.test(v)) throw bad(tmsg('Renkler #RRGGBB biçiminde olmalı.'));
    out[k] = v.toUpperCase();
  }
  if (contrast(out.bg, out.ink) < 3) throw bad(tmsg('Yazı rengi zemin üzerinde okunmuyor; daha koyu ya da daha açık bir renk seçin.'));
  if (contrast(out.bg, out.ready) < 3) throw bad(tmsg('"Hazır" rengi zemin üzerinde okunmuyor; daha koyu ya da daha açık bir renk seçin.'));
  return out;
}

/** Rozetler: eksik kanal varsayılanla dolar; etiket boşsa varsayılan ad kullanılır. */
export function parseBadges(input: unknown): BoardBadges | null {
  if (input === null || input === undefined) return null;
  if (!isObj(input)) throw bad(tmsg('Rozet ayarları geçersiz.'));
  const placement = input.placement ?? DEFAULT_BADGES.placement;
  if (!BADGE_PLACEMENTS.includes(placement as BadgePlacement)) throw bad(tmsg('Rozet konumu geçersiz.'));
  const items = isObj(input.items) ? input.items : {};
  for (const k of Object.keys(items)) if (!BADGE_CHANNELS.includes(k as BadgeChannel)) throw bad('Bilinmeyen sipariş türü: ' + k.slice(0, 20));
  const out = { placement: placement as BadgePlacement, items: {} as BoardBadges['items'] };
  for (const ch of BADGE_CHANNELS) {
    const d = DEFAULT_BADGES.items[ch];
    const v = items[ch];
    if (v !== undefined && !isObj(v)) throw bad(tmsg('Rozet ayarları geçersiz.'));
    const enabled = v?.enabled ?? d.enabled;
    const label = v?.label ?? d.label;
    const color = v?.color ?? d.color;
    if (typeof enabled !== 'boolean') throw bad(tmsg('Rozet açık/kapalı değeri geçersiz.'));
    if (typeof label !== 'string' || label.trim().length > 20) throw bad(tmsg('Rozet etiketi en çok 20 karakter olabilir.'));
    if (typeof color !== 'string' || !HEX.test(color)) throw bad(tmsg('Rozet rengi #RRGGBB biçiminde olmalı.'));
    out.items[ch] = { enabled, label: label.trim() || d.label, color: color.toUpperCase() };
  }
  return out;
}

/** Saklanan değeri (eski satırda null) TV için tam rozet ayarına çevirir. */
export function badgesOf(stored: unknown): BoardBadges {
  try {
    return parseBadges(stored) ?? DEFAULT_BADGES;
  } catch {
    return DEFAULT_BADGES;
  }
}

export function colorsOf(stored: unknown): BoardColors | null {
  try {
    return parseColors(stored);
  } catch {
    return null;
  }
}

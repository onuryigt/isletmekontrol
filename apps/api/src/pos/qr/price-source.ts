/**
 * Misafirin gördüğü menünün fiyatı hangi kanaldan alınır. Aynı kaynak menüde,
 * sepet hesabında ve adisyona yazılan satırda kullanılır; üçü ayrı fiyat veremez.
 */
import type { Settings } from '../delivery/settings';

/** BRANCH: kanal farkı olmadan şubenin fiyatı. Öbürleri o satış kanalının fiyatı. */
export const PRICE_SOURCES = ['QR_ORDER', 'BRANCH', 'DINE_IN', 'TAKEAWAY', 'DELIVERY'] as const;
export type PriceSource = (typeof PRICE_SOURCES)[number];

/** Kendi kaynağı seçilmemiş yüzey QR menünün kaynağını izler. */
export function priceSourceOf(cfg: Pick<Settings, 'qr' | 'kiosk' | 'app'>, surface: 'QR' | 'KIOSK' | 'APP'): PriceSource {
  const own = surface === 'KIOSK' ? cfg.kiosk?.priceSource : surface === 'APP' ? cfg.app?.priceSource : null;
  return own ?? cfg.qr.priceSource ?? 'QR_ORDER';
}

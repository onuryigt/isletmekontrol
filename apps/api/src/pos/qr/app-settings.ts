/** Üye uygulamasındaki gel-al menüsünün şube ayarı; QR menü ayarından bağımsız yazılır. */
import { isDeepStrictEqual } from 'node:util';
import { ForbiddenException } from '@nestjs/common';
import type { Access } from '../../access/access';
import { audit } from '../../audit/audit';
import type { Tx } from '../../db/prisma.service';
import { saveSettings, settings, type BranchScope, type Settings } from '../delivery/settings';
import { withAppDiscount } from './app-discount';
import type { AppSettings, AppSettingsDto } from './app-settings.dto';

const view = (app: AppSettings = {}) => ({ pickup: app.pickup ?? true, hideImages: app.hideImages ?? false, priceSource: app.priceSource ?? null, discounts: app.discounts ?? [] });

export async function readApp(tx: Tx, s: BranchScope) { return view((await settings(tx, s)).app); }

export async function writeApp(tx: Tx, s: BranchScope, access: Access, dto: AppSettingsDto) {
  const cfg = await settings(tx, s, true);
  const before = view(cfg.app);
  const { discount, ...rest } = dto;
  const next: Record<string, unknown> = { ...cfg.app };
  for (const [key, value] of Object.entries(rest)) {
    if (value === null) delete next[key];
    else if (value !== undefined) next[key] = value;
  }
  cfg.app = next as AppSettings;
  if (discount) cfg.app.discounts = await withAppDiscount(tx, s.businessId, cfg.app.discounts, discount);
  const after = view(cfg.app);
  const changed = (Object.keys(after) as (keyof typeof after)[]).filter((k) => !isDeepStrictEqual(after[k], before[k]));
  if (changed.length) {
    await saveSettings(tx, s, cfg);
    await audit(tx, access, { action: 'pos.app_menu_settings', entityType: 'Branch', entityId: s.branchId, meta: { changed, ...after, discounts: after.discounts.length } });
  }
  return after;
}

/** Şube uygulamadan gel-al alıyor mu: telefon siparişi açık, menü yayında ve uygulama anahtarı kapatılmamış. */
export const appPickupOpen = (cfg: Pick<Settings, 'branch' | 'qr' | 'app'>) => cfg.branch.phone && cfg.qr.published && cfg.app?.pickup !== false;

/** İşletmenin uygulamadan gel-al alan şubeleri. Menünün ürün listesi büyük olabilir; yalnız anahtarlar okunur. */
export async function appPickupBranches(tx: Tx, businessId: string) {
  const rows = await tx.$queryRaw<{ branch_id: string; settings: Pick<Settings, 'branch' | 'qr' | 'app'> }[]>`
    SELECT s.branch_id, jsonb_build_object('branch', s.settings->'branch', 'qr', jsonb_build_object('published', s.settings->'qr'->'published'), 'app', s.settings->'app') AS settings
    FROM pos_delivery_settings s JOIN branches b ON b.id = s.branch_id WHERE b.business_id = ${businessId}::uuid AND b.archived_at IS NULL`;
  return new Set(rows.filter((r) => appPickupOpen(r.settings)).map((r) => r.branch_id));
}

export function checkAppPickup(cfg: Settings) {
  if (!appPickupOpen(cfg)) throw new ForbiddenException({ statusCode: 403, code: 'APP_PICKUP_OFF', message: 'Bu şube uygulamadan gel-al siparişi almıyor.' });
}

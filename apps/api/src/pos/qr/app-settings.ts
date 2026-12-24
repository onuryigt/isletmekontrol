/** Üye uygulamasındaki gel-al menüsünün şube ayarı; QR menü ayarından bağımsız yazılır. */
import { isDeepStrictEqual } from 'node:util';
import { ForbiddenException } from '@nestjs/common';
import type { Access } from '../../access/access';
import { audit } from '../../audit/audit';
import type { Tx } from '../../db/prisma.service';
import { saveSettings, settings, type BranchScope, type Settings } from '../delivery/settings';
import type { AppSettings, AppSettingsDto } from './app-settings.dto';

const view = (app: AppSettings = {}) => ({ pickup: app.pickup ?? true, hideImages: app.hideImages ?? false, priceSource: app.priceSource ?? null });

export async function readApp(tx: Tx, s: BranchScope) { return view((await settings(tx, s)).app); }

export async function writeApp(tx: Tx, s: BranchScope, access: Access, dto: AppSettingsDto) {
  const cfg = await settings(tx, s, true);
  const before = view(cfg.app);
  const next: Record<string, unknown> = { ...cfg.app };
  for (const [key, value] of Object.entries(dto)) {
    if (value === null) delete next[key];
    else if (value !== undefined) next[key] = value;
  }
  cfg.app = next as AppSettings;
  const after = view(cfg.app);
  const changed = (Object.keys(after) as (keyof typeof after)[]).filter((k) => !isDeepStrictEqual(after[k], before[k]));
  if (changed.length) {
    await saveSettings(tx, s, cfg);
    await audit(tx, access, { action: 'pos.app_menu_settings', entityType: 'Branch', entityId: s.branchId, meta: { changed, ...after } });
  }
  return after;
}

/** Şube uygulamadan gel-al alıyor mu: telefon siparişi açık, menü yayında ve uygulama anahtarı kapatılmamış. */
export const appPickupOpen = (cfg: Pick<Settings, 'branch' | 'qr' | 'app'>) => cfg.branch.phone && cfg.qr.published && cfg.app?.pickup !== false;

export function checkAppPickup(cfg: Settings) {
  if (!appPickupOpen(cfg)) throw new ForbiddenException({ statusCode: 403, code: 'APP_PICKUP_OFF', message: 'Bu şube uygulamadan gel-al siparişi almıyor.' });
}

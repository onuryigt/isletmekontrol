/**
 * 54. aşamanın denetleyicileri ve servisleri tek yerde: app.module.ts
 * yalnızca bu iki listeyi yayar (paralel fazlarla çakışmayı azaltmak için).
 */
import { PermissionOverridesController } from '../access/permission-overrides.controller';
import { PermissionOverridesService } from '../access/permission-overrides';
import { AuditTrailController } from '../audit/audit.controller';
import { AuditTrailService } from '../audit/audit-trail.service';
import { PlatformSupportService } from '../support/platform-support.service';
import { PlatformSupportController, SupportController } from '../support/support.controller';
import { SupportService } from '../support/support.service';
import { ILETISIM_CONTROLLERS, ILETISIM_PROVIDERS } from '../iletisim/iletisim.controller';
import { HrScoreController } from '../reports/hr-score.controller';
import { HrScoreService } from '../reports/hr-score.service';
import { SettingsController } from '../settings/settings.controller';
import { SettingsService } from '../settings/settings.service';
import { AccountController } from './account.controller';
import { AccountFileStorage } from './account-files';
import { AccountService } from './account.service';
import { SessionsService } from './sessions.service';
import { TwoFactorController } from './two-factor.controller';
import { TwoFactorService } from './two-factor.service';

export const PHASE54_CONTROLLERS = [AccountController, SettingsController, PermissionOverridesController, AuditTrailController, SupportController, PlatformSupportController, HrScoreController, ...ILETISIM_CONTROLLERS, TwoFactorController];
export const PHASE54_PROVIDERS = [SessionsService, AccountService, AccountFileStorage, SettingsService, PermissionOverridesService, AuditTrailService, SupportService, PlatformSupportService, HrScoreService, ...ILETISIM_PROVIDERS, TwoFactorService];

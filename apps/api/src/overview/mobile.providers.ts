/**
 * 53. aşama (telefonda yönetici ekranları) uçları ve servisleri. Uygulama
 * modülüne tek satırla eklenir.
 */
import { MeAvatarController, MemberAvatarController } from '../auth/avatar.controller';
import { AvatarStorage } from '../auth/avatar-storage';
import { AvatarService } from '../auth/avatar.service';
import { WeeklySummaryScheduler } from '../notices/weekly-summary.scheduler';
import { WeeklySummaryService } from '../workforce/weekly-summary.service';
import { MobileHomeService } from './mobile-home.service';
import { MobileOverviewController, WeeklySummaryController } from './mobile.controller';

export const PHASE53_CONTROLLERS = [MeAvatarController, MemberAvatarController, MobileOverviewController, WeeklySummaryController];

export const PHASE53_PROVIDERS = [AvatarStorage, AvatarService, MobileHomeService, WeeklySummaryService, WeeklySummaryScheduler];

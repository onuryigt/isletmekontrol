/** Kapanış turu (k-egitim): eğitim modülü, yüz yüze oturum, eğitim ihtiyacı ve prim paylaşımı uçları. */
import { BonusSharesController } from '../bonus/bonus-share.controller';
import { BonusShareService } from '../bonus/bonus-share.service';
import { TRAINING_CONTROLLERS } from './training.controller';
import { TrainingFileStorage } from './training-files';
import { TrainingReminderScheduler } from './training-reminder.scheduler';
import { TRAINING_SESSION_CONTROLLERS } from './training-sessions.controller';
import { TrainingSessionService } from './training-sessions.service';
import { TrainingService } from './training.service';

export const KAPANIS_EGITIM_CONTROLLERS = [...TRAINING_CONTROLLERS, BonusSharesController, ...TRAINING_SESSION_CONTROLLERS];
export const KAPANIS_EGITIM_PROVIDERS = [TrainingService, TrainingFileStorage, BonusShareService, TrainingSessionService, TrainingReminderScheduler];

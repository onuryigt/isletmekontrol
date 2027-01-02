/** 55. aşama: sadakat (LOYALTY modülü). */
import { LoyaltySalesService } from './loyalty-sales.service';
import { LoyaltyController } from './loyalty.controller';
import { LoyaltyService } from './loyalty.service';
import { MemberActivityService } from './member-activity.service';
import { MemberReportService } from './member-report.service';
import { BranchProgramService } from './branch-program.service';

export const LOYALTY_CONTROLLERS = [LoyaltyController];
export const LOYALTY_PROVIDERS = [LoyaltyService, LoyaltySalesService, MemberReportService, MemberActivityService, BranchProgramService];

// k-mobil: müşteri uygulaması (telefona kurulan web uygulaması) ve panel yönetimi.
import { MobileAdminController, MobileAppController, MobileFilesController } from '../mobile-app/mobile-app.controller';
import { MobileAppService } from '../mobile-app/mobile-app.service';
import { mobilePayFromEnv, MOBILE_PAY_PROVIDER } from '../mobile-app/mobile-pay';
import { MOBILE_PUSH_SENDER, pushSenderFromEnv } from '../mobile-app/web-push';
(LOYALTY_CONTROLLERS as unknown[]).push(MobileFilesController, MobileAppController, MobileAdminController);
(LOYALTY_PROVIDERS as unknown[]).push(MobileAppService, { provide: MOBILE_PUSH_SENDER, useFactory: () => pushSenderFromEnv() }, { provide: MOBILE_PAY_PROVIDER, useFactory: () => mobilePayFromEnv() });
// k-mobil ikinci tur: hediye kataloğu, değerlendirme, sipariş bağı, şubeler, otomatik bildirim, raporlar, kuyruk zamanlayıcısı.
import { MobileExtrasAdminController, MobileExtrasAppController } from '../mobile-app/mobile-extras.controller';
import { MobileExtrasService } from '../mobile-app/mobile-extras.service';
import { MobileClock } from '../mobile-app/mobile-clock';
import { MobileCouponsService } from '../mobile-app/mobile-coupons.service';
import { MobileSuggestionsService } from '../mobile-app/mobile-suggestions.service';
(LOYALTY_CONTROLLERS as unknown[]).push(MobileExtrasAppController, MobileExtrasAdminController);
(LOYALTY_PROVIDERS as unknown[]).push(MobileExtrasService, MobileSuggestionsService, MobileCouponsService, MobileClock);
// k-mobil üçüncü geçiş: gel-al (paket altyapısı), uygulama ödemesinin adisyona işlenmesi, satış ekranında hediye kodu.
import { MobilePickupController, MobilePosGiftController } from '../mobile-app/mobile-pos.controller';
import { MobilePosService } from '../mobile-app/mobile-pos.service';
(LOYALTY_CONTROLLERS as unknown[]).push(MobilePickupController, MobilePosGiftController);
(LOYALTY_PROVIDERS as unknown[]).push(MobilePosService);
// Kartını göstermeyi unutan müşteri, dijital fişinden puanını alır.
import { ReceiptClaimController, ReceiptClaimService } from '../mobile-app/receipt-claim.controller';
(LOYALTY_CONTROLLERS as unknown[]).push(ReceiptClaimController);
(LOYALTY_PROVIDERS as unknown[]).push(ReceiptClaimService);
// k4-sadakat: sadakat üyesine doğum günü kutlaması (program anahtarı, üye izni, pano kartı, zamanlayıcı).
import { LoyaltyBirthdayController } from './loyalty-birthday.controller';
import { LoyaltyBirthdayScheduler } from './loyalty-birthday.scheduler';
import { LoyaltyBirthdayService } from './loyalty-birthday.service';
(LOYALTY_CONTROLLERS as unknown[]).push(LoyaltyBirthdayController);
(LOYALTY_PROVIDERS as unknown[]).push(LoyaltyBirthdayService, LoyaltyBirthdayScheduler);
// Karta ilk bakiye yüklemesinde hediye ürün ayarı.
import { FirstLoadGiftController, FirstLoadGiftService } from './first-load-gift.controller';
(LOYALTY_CONTROLLERS as unknown[]).push(FirstLoadGiftController);
(LOYALTY_PROVIDERS as unknown[]).push(FirstLoadGiftService);

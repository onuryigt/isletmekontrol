import { SetMetadata } from '@nestjs/common';

/** u-merkez G10: rol 2FA isterken kişi henüz açmadıysa da çalışan hesap uçları (panelin açılışı). */
export const ALLOW_WITHOUT_2FA_KEY = 'auth:allowWithoutTwoFactor';
export const AllowWithoutTwoFactor = () => SetMetadata(ALLOW_WITHOUT_2FA_KEY, true);

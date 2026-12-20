import { Injectable } from '@nestjs/common';

/**
 * "Kayıtta telefon numarasını SMS ile doğrula" anahtarı (firma paneli,
 * İletişim ayarları). SMS sağlayıcısından bağımsızdır: sağlayıcı açık olup
 * doğrulama kapalı olabilir (SMS bildirimleri gider, kayıt e-postayla
 * doğrulanır). Değer `platform_channels.phone_verification` sütunundan
 * `ChannelRuntime` tarafından okunur (açılışta ve 15 saniyede bir); varsayılan
 * kapalıdır.
 */
@Injectable()
export class PhoneVerificationSwitch {
  enabled = false;
}

import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../db/prisma.service';
import { MobileAppService } from './mobile-app.service';
import { MobileExtrasService } from './mobile-extras.service';

/**
 * Müşteri uygulaması zamanlayıcısı (dakikada bir): kuyruktaki kampanyaları parça parça gönderir,
 * süresi dolan hediye kodlarının puanını iade eder, otomatik bildirim kurallarını çalıştırır.
 * Testlerde kapalıdır; testler `tick` ile sınar.
 */
@Injectable()
export class MobileClock implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private running = false;
  constructor(private db: PrismaService, private app: MobileAppService, private extras: MobileExtrasService) {}
  onModuleInit() {
    if (process.env.NODE_ENV === 'test') return;
    this.timer = setInterval(() => void this.tick().catch(() => Logger.error('Uygulama zamanlayıcısı yeniden deneyecek.')), 60_000);
    this.timer.unref();
  }
  onModuleDestroy() { clearInterval(this.timer); }
  async tick(now = new Date()) {
    if (this.running) return { queued: 0, expired: 0, auto: 0 };
    this.running = true;
    const out = { queued: 0, expired: 0, auto: 0 };
    try {
      const accounts = await this.db.run({}, (tx) => tx.$queryRaw<{ id: string }[]>`SELECT mobile_due_accounts AS id FROM mobile_due_accounts()`);
      for (const { id } of accounts) {
        out.queued += await this.app.processQueue(id).catch(() => { Logger.error('Kampanya kuyruğu yeniden denenecek.'); return 0; });
        out.expired += await this.extras.expireRedemptions(id, now).catch(() => { Logger.error('Hediye kodu iadesi yeniden denenecek.'); return 0; });
        out.auto += await this.extras.runAutoRules(id, now).catch(() => { Logger.error('Otomatik bildirim yeniden denenecek.'); return 0; });
      }
    } finally { this.running = false; }
    return out;
  }
}

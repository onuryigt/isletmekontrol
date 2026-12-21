import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../../db/prisma.service';
import { NotificationsService } from '../../notifications/notifications.service';
import { escalateDue } from './complaint-extras';

/**
 * Süresi dolan şikâyetleri dakikada bir devreder (qr2). Okuma anındaki
 * değerlendirme de aynı işi yapar; ikisi aynı şikâyeti iki kez devretmez.
 * Testlerde kapalıdır; testler `tick` ya da okuma anıyla sınar.
 */
@Injectable()
export class ComplaintClock implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private running = false;
  constructor(private db: PrismaService, private notifications: NotificationsService) { }
  onModuleInit() {
    if (process.env.NODE_ENV === 'test') return;
    this.timer = setInterval(() => void this.tick().catch(() => Logger.error('Şikâyet devri zamanlayıcısı yeniden deneyecek.')), 60_000);
    this.timer.unref();
  }
  onModuleDestroy() { clearInterval(this.timer); }
  async tick(now = new Date()) {
    if (this.running) return 0;
    this.running = true;
    let total = 0;
    try {
      const accounts = await this.db.run({}, tx => tx.$queryRaw<{ id: string }[]>`SELECT pos_complaint_due_accounts AS id FROM pos_complaint_due_accounts()`);
      for (const { id } of accounts) {
        total += await this.db.run({ accountId: id }, tx => escalateDue(tx, id, now, (t, acc, n) => this.notifications.notify(t, acc, n)))
          .catch(() => { Logger.error('Hesabın şikâyet devri yeniden denenecek.'); return 0; });
      }
    } finally { this.running = false; }
    return total;
  }
}

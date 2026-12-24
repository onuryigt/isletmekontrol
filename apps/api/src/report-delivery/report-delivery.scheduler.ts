import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { PrismaService } from '../db/prisma.service';
import { AssistantBriefService } from './assistant-brief.service';
import { ReportFilesService } from './report-files.service';
import { ReportSubscriptionsService } from './report-subscriptions.service';

/** Abonelikler saat başında gider; dosya kuyruğu da bu sıklıkla toplanır. */
const MIN_INTERVAL_MINUTES = 5;

/**
 * Rapor dosyaları kuyruğu ve e-posta abonelikleri için zamanlayıcı.
 * Zamanlanmış bildirimlerle aynı ayarla açılır
 * (`SCHEDULED_NOTICES_INTERVAL_MINUTES`; verilmezse kapalı), en sık 5
 * dakikada bir denetler. Dosyalar istek anında da hazırlanır; zamanlayıcı
 * yalnız sunucu yeniden başlarken yarım kalanları ve süresi dolanları toplar.
 * İki sunucu aynı anda çalışsa da aynı dosya ya da aynı gönderim bir kez
 * yapılır (durum ve zaman damgası üzerinden iyimser kilit).
 */
@Injectable()
export class ReportDeliveryScheduler implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger('ReportDelivery');
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(
    private readonly db: PrismaService,
    private readonly files: ReportFilesService,
    private readonly subs: ReportSubscriptionsService,
    private readonly briefs: AssistantBriefService,
  ) {}

  onApplicationBootstrap() {
    const minutes = Number(process.env.SCHEDULED_NOTICES_INTERVAL_MINUTES ?? 0);
    if (!Number.isFinite(minutes) || minutes <= 0) return;
    const every = Math.max(minutes, MIN_INTERVAL_MINUTES);
    this.timer = setInterval(() => void this.tick(), every * 60_000);
    this.timer.unref();
  }

  onApplicationShutdown() {
    if (this.timer) clearInterval(this.timer);
  }

  async tick(now = new Date()) {
    if (this.running) return;
    this.running = true;
    try {
      const accounts = await this.db.run({}, (tx) =>
        tx.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT report_job_account_ids AS id FROM report_job_account_ids(${now}::timestamp)`),
      );
      // Önceki hesapların işi uzun sürdüyse sonrakinin saati geride kalmasın.
      const started = Date.now();
      let files = 0;
      let mails = 0;
      for (const { id } of accounts) {
        const at = new Date(now.getTime() + Date.now() - started);
        try {
          files += (await this.files.runAccount(id, at)).ready;
          mails += await this.subs.runAccount(id, at);
        } catch (e) {
          this.logger.error(`Rapor işleri çalışmadı (${id}): ${(e as Error).message}`);
        }
      }
      const briefs = await this.briefs.runDue(now);
      if (briefs) this.logger.log(briefs + ' asistan özeti oluşturuldu.');
      if (files || mails) this.logger.log(`${files} rapor dosyası hazırlandı, ${mails} rapor e-postası gönderildi.`);
    } catch (e) {
      this.logger.error(`Rapor zamanlayıcısı çalışmadı: ${(e as Error).message}`);
    } finally {
      this.running = false;
    }
  }
}

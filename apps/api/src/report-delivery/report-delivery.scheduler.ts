import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { PrismaService } from '../db/prisma.service';
import { MonthlyAdviceService } from '../ai/monthly-advice.service';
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
 * Dosyalar ile e-postalar ayrı yürür: uzun süren dosya, zamanı gelen
 * e-postayı bekletmez.
 * İki sunucu aynı anda çalışsa da aynı dosya ya da aynı gönderim bir kez
 * yapılır (durum ve zaman damgası üzerinden iyimser kilit).
 */
/** Önceki hesapların işi uzun sürdüyse sonrakinin saati geride kalmasın. */
function clockFrom(now: Date) {
  const started = Date.now();
  return () => new Date(now.getTime() + Date.now() - started);
}

@Injectable()
export class ReportDeliveryScheduler implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger('ReportDelivery');
  private timer?: NodeJS.Timeout;
  private filesRunning = false;
  private mailsRunning = false;
  private monthlyRunning = false;

  constructor(
    private readonly db: PrismaService,
    private readonly files: ReportFilesService,
    private readonly subs: ReportSubscriptionsService,
    private readonly briefs: AssistantBriefService,
    private readonly monthly: MonthlyAdviceService,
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
    await Promise.all([this.tickFiles(now), this.tickMails(now), this.tickMonthly(now)]);
  }

  private accounts(now: Date) {
    return this.db.run({}, (tx) =>
      tx.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT report_job_account_ids AS id FROM report_job_account_ids(${now}::timestamp)`),
    );
  }

  /** Ay sonu önerileri; yapay zekâ yanıtı uzun sürebilir, e-postaları bekletmez. */
  private async tickMonthly(now: Date) {
    if (this.monthlyRunning) return;
    this.monthlyRunning = true;
    try {
      const sent = await this.monthly.runDue(now);
      if (sent) this.logger.log(`${sent} aylık öneri hazırlandı.`);
    } catch (e) {
      this.logger.error(`Aylık öneriler hazırlanamadı: ${(e as Error).message}`);
    } finally {
      this.monthlyRunning = false;
    }
  }

  /** Yarım kalan ve süresi dolan rapor dosyaları. */
  private async tickFiles(now: Date) {
    if (this.filesRunning) return;
    this.filesRunning = true;
    try {
      let files = 0;
      const at = clockFrom(now);
      for (const { id } of await this.accounts(now)) {
        try {
          files += (await this.files.runAccount(id, at())).ready;
        } catch (e) {
          this.logger.error(`Rapor dosyaları işlenemedi (${id}): ${(e as Error).message}`);
        }
      }
      if (files) this.logger.log(`${files} rapor dosyası hazırlandı.`);
    } catch (e) {
      this.logger.error(`Rapor dosyası zamanlayıcısı çalışmadı: ${(e as Error).message}`);
    } finally {
      this.filesRunning = false;
    }
  }

  /** Zamanı gelen e-posta abonelikleri ve asistan özetleri. */
  private async tickMails(now: Date) {
    if (this.mailsRunning) return;
    this.mailsRunning = true;
    try {
      let mails = 0;
      const at = clockFrom(now);
      for (const { id } of await this.accounts(now)) {
        try {
          mails += await this.subs.runAccount(id, at());
        } catch (e) {
          this.logger.error(`Rapor e-postaları gönderilemedi (${id}): ${(e as Error).message}`);
        }
      }
      const briefs = await this.briefs.runDue(now);
      if (briefs) this.logger.log(briefs + ' asistan özeti oluşturuldu.');
      if (mails) this.logger.log(`${mails} rapor e-postası gönderildi.`);
    } catch (e) {
      this.logger.error(`Rapor zamanlayıcısı çalışmadı: ${(e as Error).message}`);
    } finally {
      this.mailsRunning = false;
    }
  }
}

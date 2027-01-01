import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';

import { PersonnelDocumentsService } from './personnel-documents.service';
import { StartersService } from './starters.service';

/**
 * Belge bitiş uyarıları (39. aşama). Her çalışmada, bitişine uyarı günü
 * kadar kalmış ya da süresi dolmuş belgeler için yöneticilere ve belgenin
 * sahibine bildirim gider; aynı belge ve bitiş tarihi için ikinci kez
 * gönderilmez. Aynı turda deneme süresi bitmek üzere olanlar da bildirilir.
 *
 * `PERSONNEL_DOCUMENT_CHECK_INTERVAL_MINUTES` verilmezse kapalıdır (testler
 * için). Önerilen: 360 (günde dört kez). Birden fazla sunucu varsa yalnızca
 * birinde açılmalı.
 */
@Injectable()
export class PersonnelDocumentScheduler implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger('PersonnelDocuments');
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(
    private readonly documents: PersonnelDocumentsService,
    private readonly starters: StartersService,
  ) {}

  onApplicationBootstrap() {
    const minutes = Number(process.env.PERSONNEL_DOCUMENT_CHECK_INTERVAL_MINUTES ?? 0);
    if (!Number.isFinite(minutes) || minutes <= 0) return;
    this.timer = setInterval(() => void this.tick(), minutes * 60_000);
    this.timer.unref();
    // Açılışta bir kez: sunucu günlerce kapalı kaldıysa uyarılar beklemesin.
    setTimeout(() => void this.tick(), 20_000).unref();
    this.logger.log(`Belge bitiş tarihleri her ${minutes} dakikada bir kontrol edilecek.`);
  }

  onApplicationShutdown() {
    if (this.timer) clearInterval(this.timer);
  }

  async tick() {
    if (this.running) return;
    this.running = true;
    try {
      const sent = await this.documents.notifyDue();
      if (sent) this.logger.log(`${sent} belge bitiş bildirimi gönderildi.`);
    } catch (e) {
      this.logger.error(`Belge bitiş kontrolü çalışmadı: ${(e as Error).message}`);
    }
    try {
      const sent = await this.starters.notifyDue();
      if (sent) this.logger.log(`${sent} deneme süresi bildirimi gönderildi.`);
    } catch (e) {
      this.logger.error(`Deneme süresi kontrolü çalışmadı: ${(e as Error).message}`);
    } finally {
      this.running = false;
    }
  }
}

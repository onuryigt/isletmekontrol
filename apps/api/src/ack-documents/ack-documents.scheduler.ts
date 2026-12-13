import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';

import { AckDocumentsService } from './ack-documents.service';

/**
 * Belge onayı bildirimleri (45. aşama): yayından sonra hedef kitleye giren
 * (yeni katılan, rolü ya da şubesi değişen) kişilere "onayınızı bekleyen
 * belge" bildirimi; son onay günü geçenlere ve yöneticilerine uyarı. Her
 * bildirim kişi ve sürüm başına bir kez gider (işaret tablosunun tekil anahtarı).
 *
 * `ACK_DOCUMENT_INTERVAL_MINUTES` verilmezse kapalıdır (testler için).
 * Önerilen: 30. Birden fazla sunucu varsa yalnızca birinde açılmalı.
 */
@Injectable()
export class AckDocumentsScheduler implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger('AckDocuments');
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(private readonly documents: AckDocumentsService) {}

  onApplicationBootstrap() {
    const minutes = Number(process.env.ACK_DOCUMENT_INTERVAL_MINUTES ?? 0);
    if (!Number.isFinite(minutes) || minutes <= 0) return;
    this.timer = setInterval(() => void this.tick(), minutes * 60_000);
    this.timer.unref();
    this.logger.log(`Belge onayı bildirimleri her ${minutes} dakikada bir kontrol edilecek.`);
  }

  onApplicationShutdown() {
    if (this.timer) clearInterval(this.timer);
  }

  async tick() {
    if (this.running) return;
    this.running = true;
    try {
      const r = await this.documents.sweepDue();
      if (r.assigned || r.overdue) this.logger.log(`Belge onayı: ${r.assigned} kişiye yeni belge, ${r.overdue} kişiye süre aşımı bildirildi.`);
    } catch (e) {
      this.logger.error(`Belge onayı bildirimleri çalışmadı: ${(e as Error).message}`);
    } finally {
      this.running = false;
    }
  }
}
